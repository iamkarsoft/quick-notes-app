import type { DeletedNote, Library, Note } from './types.ts'

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

// ── Reading files ─────────────────────────────────────────────────────
export function isNote(v: unknown): v is Note {
  const n = v as Record<string, unknown>
  return !!n && typeof n === 'object' && typeof n.id === 'string' && !!n.id && typeof n.title === 'string' && typeof n.content === 'string' && typeof n.createdAt === 'number' && typeof n.updatedAt === 'number'
}
export const isDeleted = (v: unknown): v is DeletedNote => !!v && typeof v === 'object' && typeof (v as DeletedNote).id === 'string' && typeof (v as DeletedNote).deletedAt === 'number'

/** Notes from notes.json, a sync file or a backup, or null when it is none of those. Unknown fields are kept. */
export function parseLibrary(raw: unknown): Library | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray((raw as Library).notes)) return null
  const r = raw as Library
  const notes = r.notes.filter(isNote).map((n) => ({ ...n, titleExplicit: n.titleExplicit === true, ...(n.pinned !== undefined ? { pinned: n.pinned === true } : {}) }))
  return { notes, deleted: Array.isArray(r.deleted) ? r.deleted.filter(isDeleted).map((d) => ({ id: d.id, deletedAt: d.deletedAt })) : [] }
}

// ── Sync ──────────────────────────────────────────────────────────────
export const newestFirst = (a: Note, b: Note) => b.updatedAt - a.updatedAt

/**
 * Both sides together: the newest edit of each note wins, and a note deleted on
 * either side goes, unless it was edited after the delete. The same rules as the
 * Glaze version, so both can share one sync file.
 */
export function mergeLibraries(local: Library, remote: Library): Library {
  const byId = new Map<string, Note>()
  for (const n of local.notes) byId.set(n.id, n)
  for (const n of remote.notes) { const have = byId.get(n.id); if (!have || n.updatedAt > have.updatedAt) byId.set(n.id, n) }
  const gone = new Map<string, number>()
  for (const d of [...local.deleted, ...remote.deleted]) gone.set(d.id, Math.max(gone.get(d.id) ?? 0, d.deletedAt))
  const notes = [...byId.values()].filter((n) => { const at = gone.get(n.id); return at === undefined || n.updatedAt > at }).sort(newestFirst)
  const alive = new Set(notes.map((n) => n.id))
  return { notes, deleted: [...gone].filter(([id]) => !alive.has(id)).map(([id, deletedAt]) => ({ id, deletedAt })) }
}

/** A cheap fingerprint, to tell whether a merge changed anything. */
export const fingerprint = (l: Library) => JSON.stringify([l.notes.map((n) => [n.id, n.updatedAt, !!n.pinned]).sort(), l.deleted.map((d) => [d.id, d.deletedAt]).sort()])

// ── Dates ─────────────────────────────────────────────────────────────
const DAY = 86400000
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
function bucket(ts: number, now: Date) {
  const today = startOfDay(now)
  if (ts >= today) return { key: 'today', title: 'Today' }
  if (ts >= today - DAY) return { key: 'yesterday', title: 'Yesterday' }
  if (ts >= today - 7 * DAY) return { key: '7d', title: 'Previous 7 Days' }
  if (ts >= today - 30 * DAY) return { key: '30d', title: 'Previous 30 Days' }
  const d = new Date(ts)
  return d.getFullYear() === now.getFullYear() ? { key: `m${d.getMonth()}`, title: d.toLocaleDateString(undefined, { month: 'long' }) } : { key: `y${d.getFullYear()}`, title: String(d.getFullYear()) }
}
export interface NoteGroup { key: string; title: string; notes: Note[] }
/** Pinned first, then Today, Yesterday, Previous 7 Days, Previous 30 Days, earlier months and years. */
export function groupNotes(notes: Note[], now = new Date()): NoteGroup[] {
  const sorted = [...notes].sort(newestFirst), groups: NoteGroup[] = [], byKey = new Map<string, NoteGroup>()
  const pinned = sorted.filter((n) => n.pinned)
  if (pinned.length) groups.push({ key: 'pinned', title: 'Pinned', notes: pinned })
  for (const n of sorted) {
    if (n.pinned) continue
    const b = bucket(n.updatedAt, now)
    let g = byKey.get(b.key)
    if (!g) { g = { ...b, notes: [] }; byKey.set(b.key, g); groups.push(g) }
    g.notes.push(n)
  }
  return groups
}
/** Like Notes: the time today, "Yesterday", the weekday this week, otherwise a short date. */
export function rowDate(ts: number, now = new Date()): string {
  const today = startOfDay(now), d = new Date(ts)
  if (ts >= today) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (ts >= today - DAY) return 'Yesterday'
  if (ts >= today - 6 * DAY) return d.toLocaleDateString(undefined, { weekday: 'long' })
  return d.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric', year: '2-digit' })
}
/** "October 27, 2026 at 6:24 PM", above the note. */
export const noteStamp = (ts: number) => { const d = new Date(ts); return `${d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })} at ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` }
export const dateTime = (ts: number) => { const d = new Date(ts); return `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} at ${d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` }
export function relative(ts: number, now = Date.now()) {
  const m = 60000, h = 60 * m, delta = now - ts
  if (delta < m) return 'Just now'
  if (delta < h) return `${Math.floor(delta / m)}m ago`
  if (delta < DAY) return `${Math.floor(delta / h)}h ago`
  if (delta < 7 * DAY) return `${Math.floor(delta / DAY)}d ago`
  return new Date(ts).toLocaleDateString()
}
export const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`)
export const displayTitle = (t: string) => t.trim() || 'Untitled'
