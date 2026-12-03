import type { Editor } from '@tiptap/react'
import { create } from 'zustand'
import { newestFirst, plural } from '../shared/logic.ts'
import type { MenuItem, Note, NotePatch, Push, Rpc, Settings, Status } from '../shared/types.ts'

declare global { interface Window { qn: { call(m: string, a: unknown[]): Promise<{ ok: true; value: any } | { ok: false; error: string }>; onPush(fn: (e: Push) => void): () => void } } }
export async function call<K extends keyof Rpc>(m: K, ...a: Parameters<Rpc[K]>): Promise<Awaited<ReturnType<Rpc[K]>>> {
  const r = await window.qn.call(m, a)
  if (!r.ok) throw new Error(r.error)
  return r.value
}

// Small preferences for this Mac only. Storage can be missing, so every use is guarded.
const pref = { get(k: string) { try { return localStorage.getItem(`qn:${k}`) } catch { return null } }, set(k: string, v: string) { try { localStorage.setItem(`qn:${k}`, v) } catch { /* not kept */ } } }

interface State {
  ready: boolean
  notes: Note[]
  settings: Settings | null
  status: Status | null
  activeId: string | null
  search: string
  preview: boolean
  titleVisible: boolean
  sidebar: boolean
  sidebarWidth: number
  palette: boolean
  /** The Link box, with the text it applies to. */
  link: { href: string; from: number; to: number } | null
  /** The cursor is in a checklist, for the toolbar's Checklist button. */
  inTask: boolean
  toast: { text: string; n: number; bad?: boolean; undo?: () => void } | null
}
export const useStore = create<State>(() => ({
  ready: false, notes: [], settings: null, status: null, activeId: pref.get('active'), search: '',
  preview: pref.get('preview') === '1', titleVisible: pref.get('title') !== '0', sidebar: pref.get('sidebar') !== '0',
  sidebarWidth: Math.min(420, Math.max(220, Number(pref.get('sidebarWidth')) || 280)), palette: false, link: null, inTask: false, toast: null,
}))
const { setState: set, getState: get } = useStore

let tn = 0
export const toast = (text: string, o: { bad?: boolean; undo?: () => void } = {}) => set({ toast: { text, n: ++tn, ...o } })
export const fail = (e: unknown) => toast(e instanceof Error ? e.message : String(e), { bad: true })
export const menu = (items: MenuItem[], e?: { clientX: number; clientY: number }) => call('menu', items, e ? { x: e.clientX, y: e.clientY } : undefined)
export const setPref = (k: 'preview' | 'title' | 'sidebar', v: boolean) => { set(k === 'preview' ? { preview: v } : k === 'title' ? { titleVisible: v } : { sidebar: v }); pref.set(k, v ? '1' : '0') }
export const setSidebarWidth = (w: number) => { const width = Math.round(Math.min(420, Math.max(220, w))); set({ sidebarWidth: width }); pref.set('sidebarWidth', String(width)) }

/** The open note's editor, for the toolbar and the Format menu. */
export const live: { editor: Editor | null; focus: string | null } = { editor: null, focus: null }

// ── Saving ────────────────────────────────────────────────────────────
// Edits show straight away and are saved once typing pauses.
const SAVE_DELAY = 400
let pending: { id: string; patch: NotePatch } | null = null, timer: ReturnType<typeof setTimeout> | null = null
const apply = (n: Note, p: NotePatch): Note => {
  const out = { ...n }
  if (p.content !== undefined) out.content = p.content
  if (p.title !== undefined || p.titleExplicit !== undefined) { const t = (p.title ?? '').trim(); out.titleExplicit = !!p.titleExplicit && !!t; out.title = out.titleExplicit ? t : '' }
  return out
}
// Read through a function, since a save can finish after more typing has started.
const current = () => pending
export const hasPending = (id: string) => pending?.id === id
export function edit(id: string, patch: NotePatch) {
  if (pending && pending.id !== id) void flush()
  pending = { id, patch: { ...(pending?.id === id ? pending.patch : {}), ...patch } }
  set({ notes: get().notes.map((n) => (n.id === id ? apply(n, patch) : n)) })
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void flush(), SAVE_DELAY)
}
export async function flush() {
  if (timer) { clearTimeout(timer); timer = null }
  const p = pending
  if (!p) return
  pending = null
  try {
    const saved = await call('note.save', p.id, p.patch)
    // Anything typed while this was saving stays on top of the saved copy.
    const now = current()
    const shown = now?.id === saved.id ? apply(saved, now.patch) : saved
    set({ notes: get().notes.map((n) => (n.id === saved.id ? shown : n)).sort(newestFirst) })
  } catch (e) { fail(e) }
}
addEventListener('blur', () => void flush())

// ── Notes ─────────────────────────────────────────────────────────────
export function select(id: string) {
  if (id === get().activeId) return
  void flush()
  set({ activeId: id }); pref.set('active', id)
}
export async function newNote() {
  await flush()
  try {
    const n = await call('note.create')
    // Its editor puts the cursor in once it appears.
    live.focus = n.id
    set({ notes: [n, ...get().notes.filter((x) => x.id !== n.id)], activeId: n.id, search: '', preview: false }); pref.set('active', n.id); pref.set('preview', '0')
  } catch (e) { fail(e) }
}
export async function removeNote(id: string) {
  await flush()
  const before = get().notes, i = before.findIndex((n) => n.id === id)
  if (i < 0) return
  try { await call('note.delete', id) } catch (e) { return fail(e) }
  const rest = before.filter((n) => n.id !== id)
  set({ notes: rest })
  if (get().activeId === id) { const next = rest[Math.min(i, rest.length - 1)]; set({ activeId: next?.id ?? null }); if (next) pref.set('active', next.id) }
  // There is always a note to type into.
  if (!rest.length) await newNote()
  toast('Note deleted', { undo: () => call('note.restore', id).then((n) => { set({ notes: [n, ...get().notes.filter((x) => x.id !== n.id)].sort(newestFirst), activeId: n.id }); pref.set('active', n.id) }, fail) })
}
export async function togglePin(n: Note) {
  try { const s = await call('note.pin', n.id, !n.pinned); set({ notes: get().notes.map((x) => (x.id === s.id ? { ...x, pinned: s.pinned } : x)) }) } catch (e) { fail(e) }
}

// ── Sync and backup ───────────────────────────────────────────────────
export async function syncNow() {
  if (!get().settings?.sync.filePath) { await call('settings.open'); toast('Choose a sync file first'); return }
  await flush()
  try { const n = await call('sync.now'); toast(`Synced ${plural(n, 'note')}`) } catch (e) { fail(e) }
}
export async function backupNow() {
  const g = get().settings?.github
  if (!g?.auth) { await call('settings.open'); toast('Set up GitHub backup first'); return }
  await flush()
  try { const r = await call('gh.backup'); toast(r.committed ? `Backed up ${plural(r.count, 'note')} to ${r.repo}` : `${r.repo} is already up to date`) } catch (e) { fail(e) }
}
const counted = (r: { added: number; updated: number }) => (r.added || r.updated ? [r.added && `${plural(r.added, 'new note')}`, r.updated && `${plural(r.updated, 'newer version')}`].filter(Boolean).join(' and ') : '')
export const importFile = () => call('import').then((r) => { if (r) toast(counted(r) ? `Imported ${counted(r)}` : 'Nothing new to import') }, fail)
export const exportFile = () => flush().then(() => call('export')).then((p) => { if (p) toast(`Saved ${p.split('/').pop()}`) }, fail)
export const importGlaze = () => call('glaze.import').then((r) => toast(`${counted(r) ? `Imported ${counted(r)}` : 'Nothing new'} from Glaze${r.settings ? ', with your settings' : ''}`), fail)

export function boot() {
  window.qn.onPush((e) => {
    if (e.t === 'notes') {
      // Notes changed elsewhere (sync, import). A note being typed in keeps what was typed.
      const p = pending
      set({ notes: e.notes.map((n) => (p && n.id === p.id ? apply(n, p.patch) : n)) })
    } else if (e.t === 'settings') set({ settings: e.settings })
    else if (e.t === 'status') set({ status: e.status })
    else if (e.t === 'toast') toast(e.text, { bad: e.bad })
    else if (e.t === 'menu') menuHandlers[e.a]?.()
    else if (e.t === 'flush') void flush().finally(() => call('quit.ready'))
  })
  return call('load').then(async (r) => {
    set({ notes: r.notes, settings: r.settings, status: r.status, ready: true })
    if (location.hash !== '#settings' && !r.notes.length) await newNote()
  }, fail)
}
export const menuHandlers: Record<string, () => void> = {}
