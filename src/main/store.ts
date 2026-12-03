import { randomUUID } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fingerprint, mergeLibraries, newestFirst, parseLibrary } from '../shared/logic.ts'
import { AUTO_BACKUP, AUTO_SYNC, type DeletedNote, type Library, type MergeCount, type Note, type NotePatch, type Settings } from '../shared/types.ts'

export const FILE = 'notes.json'
const KEEP_BACKUPS = 14

export const defaultSettings = (): Settings => ({
  theme: 'system',
  sync: { filePath: null, autoSyncMinutes: 0, lastSyncedAt: null, error: null },
  github: { auth: null, login: null, owner: null, repo: 'quick-notes-backup', autoBackupMinutes: 0, lastBackupAt: null, lastBackupUrl: null, error: null },
})

/** Writes through a temporary file, so a crash mid-write never leaves half a file. */
export function writeAtomic(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, path)
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null), num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
export function cleanSettings(raw: any): Settings {
  const d = defaultSettings(), s = raw?.sync ?? {}, g = raw?.github ?? {}
  return {
    theme: ['system', 'light', 'dark'].includes(raw?.theme) ? raw.theme : 'system',
    sync: { filePath: str(s.filePath), autoSyncMinutes: (AUTO_SYNC as readonly number[]).includes(s.autoSyncMinutes) ? s.autoSyncMinutes : 0, lastSyncedAt: num(s.lastSyncedAt), error: str(s.error) },
    github: { auth: g.auth === 'gh' || g.auth === 'token' ? g.auth : null, login: str(g.login), owner: str(g.owner), repo: str(g.repo) ?? d.github.repo, autoBackupMinutes: (AUTO_BACKUP as readonly number[]).includes(g.autoBackupMinutes) ? g.autoBackupMinutes : 0, lastBackupAt: num(g.lastBackupAt), lastBackupUrl: str(g.lastBackupUrl), error: str(g.error) },
  }
}
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export class Store {
  notes: Note[] = []
  deleted: DeletedNote[] = []
  settings: Settings = defaultSettings()
  /** Notes deleted while the app has been open, so Undo can bring them back. */
  private trash = new Map<string, Note>()
  /** Called after any change to the notes. */
  onChange: () => void = () => {}
  readonly dir: string
  readonly file: string
  private readonly settingsFile: string
  constructor(dir: string) { this.dir = dir; this.file = join(dir, FILE); this.settingsFile = join(dir, 'settings.json') }

  load() {
    try { this.settings = cleanSettings(JSON.parse(readFileSync(this.settingsFile, 'utf8'))) } catch { this.settings = defaultSettings() }
    let raw: string
    try { raw = readFileSync(this.file, 'utf8') } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; throw e }
    let lib: Library | null = null
    try { lib = parseLibrary(JSON.parse(raw)) } catch { lib = null }
    if (!lib) {
      // Keep the unreadable file for a person to look at rather than writing over it.
      renameSync(this.file, `${this.file}.unreadable-${Date.now()}`)
      throw new Error('Your notes file could not be read, so it was set aside in the data folder.')
    }
    this.notes = lib.notes.sort(newestFirst)
    this.deleted = lib.deleted
  }
  library(): Library { return { notes: this.notes, deleted: this.deleted } }
  snapshot() { return JSON.stringify(this.library(), null, 2) }
  saveNotes() { writeAtomic(this.file, this.snapshot()) }
  saveSettings() { writeAtomic(this.settingsFile, JSON.stringify(this.settings, null, 2)) }
  private commit() { this.notes.sort(newestFirst); this.saveNotes(); this.onChange() }

  /** One copy a day, the last two weeks kept. */
  backup() {
    if (!existsSync(this.file)) return
    const dir = join(this.dir, 'backups'), name = `notes-${localDay()}.json`
    mkdirSync(dir, { recursive: true })
    if (!existsSync(join(dir, name))) copyFileSync(this.file, join(dir, name))
    for (const old of readdirSync(dir).filter((f) => /^notes-\d{4}-\d\d-\d\d\.json$/.test(f)).sort().slice(0, -KEEP_BACKUPS)) rmSync(join(dir, old))
  }

  note(id: string): Note {
    const n = this.notes.find((x) => x.id === id)
    if (!n) throw new Error('That note is gone. It may have been deleted on another Mac.')
    return n
  }
  create(): Note {
    const now = Date.now(), n: Note = { id: randomUUID(), title: '', titleExplicit: false, content: '', createdAt: now, updatedAt: now, pinned: false }
    this.notes.unshift(n)
    this.commit()
    return n
  }
  save(id: string, p: NotePatch): Note {
    const n = this.note(id)
    if (p.content !== undefined) n.content = String(p.content)
    if (p.titleExplicit !== undefined || p.title !== undefined) {
      const title = String(p.title ?? '').trim()
      n.titleExplicit = p.titleExplicit === true && !!title
      n.title = n.titleExplicit ? title : ''
    }
    n.updatedAt = Math.max(Date.now(), n.updatedAt + 1)
    this.commit()
    return n
  }
  /** Pinning leaves the edit time alone, so the note keeps its place among the dates (as in the Glaze version). */
  pin(id: string, pinned: boolean): Note {
    const n = this.note(id)
    n.pinned = pinned
    this.commit()
    return n
  }
  delete(id: string) {
    const i = this.notes.findIndex((n) => n.id === id)
    if (i < 0) return
    this.trash.set(id, this.notes.splice(i, 1)[0])
    this.deleted = [...this.deleted.filter((d) => d.id !== id), { id, deletedAt: Date.now() }]
    this.commit()
  }
  /** Brings back a note deleted while the app was open. It counts as an edit, so it beats the delete on other Macs too. */
  restore(id: string): Note {
    const n = this.trash.get(id)
    if (!n) throw new Error('That note can no longer be brought back')
    this.trash.delete(id)
    this.deleted = this.deleted.filter((d) => d.id !== id)
    n.updatedAt = Date.now()
    this.notes = [n, ...this.notes.filter((x) => x.id !== id)]
    this.commit()
    return n
  }

  /** Merges in another copy, as sync does. Returns whether anything here changed. */
  merge(other: Library): boolean {
    const before = fingerprint(this.library()), merged = mergeLibraries(this.library(), other)
    if (fingerprint(merged) === before) return false
    this.notes = merged.notes; this.deleted = merged.deleted
    this.commit()
    return true
  }
  /**
   * Adds the notes from a backup: new ones, and newer versions of ones here. Notes
   * deleted since the backup come back, because bringing them back is why people
   * import a backup. Deletions recorded in the backup are left out.
   */
  importNotes(notes: Note[]): MergeCount {
    let added = 0, updated = 0
    const now = Date.now()
    for (const incoming of notes) {
      const have = this.notes.find((n) => n.id === incoming.id)
      if (!have) {
        const wasDeleted = this.deleted.some((d) => d.id === incoming.id)
        this.deleted = this.deleted.filter((d) => d.id !== incoming.id)
        // An edit time after the delete keeps it from being deleted again by the next sync.
        this.notes.push(wasDeleted ? { ...incoming, updatedAt: Math.max(incoming.updatedAt, now) } : { ...incoming })
        added++
      } else if (incoming.updatedAt > have.updatedAt) { Object.assign(have, incoming); updated++ }
    }
    if (added || updated) this.commit()
    return { added, updated }
  }
}
