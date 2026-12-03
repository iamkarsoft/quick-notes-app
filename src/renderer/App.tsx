import { useEffect, useMemo, useRef, useState } from 'react'
import { displayTitle, groupNotes, noteStamp, plural, relative, rowDate } from '../shared/logic.ts'
import type { MenuItem, Note } from '../shared/types.ts'
import { format, formatItems, history, NoteBody, setLink } from './Editor.tsx'
import { buildStandaloneHtml, htmlToMarkdown, renderNotePreview } from './lib/markdown.ts'
import { matches, summarize } from './lib/text.ts'
import { backupNow, boot, call, edit, exportFile, fail, flush, importFile, importGlaze, live, menu, menuHandlers, newNote, removeNote, select, setPref, setSidebarWidth, syncNow, toast, togglePin, useStore } from './store.ts'
import { Icon, Modal, Toast, Tool } from './ui.tsx'

export function App() {
  const { ready, notes, activeId, sidebar, sidebarWidth, search, palette, link } = useStore()
  useEffect(() => { boot() }, [])
  // The open note: the one chosen last time, or else the newest.
  const active = notes.find((n) => n.id === activeId) ?? notes[0] ?? null
  useEffect(() => { if (active && active.id !== activeId) useStore.setState({ activeId: active.id }) }, [active, activeId])
  const shown = useMemo(() => (search.trim() ? notes.filter((n) => matches(n, search)) : notes), [notes, search])

  useEffect(() => {
    const s = useStore.getState, act = () => notes.find((n) => n.id === s().activeId) ?? null
    Object.assign(menuHandlers, {
      new: () => void newNote(),
      palette: () => useStore.setState({ palette: true }),
      'copy-note': () => { const n = act(); if (n) copyNote(n) },
      browser: () => { const n = act(); if (n) openInBrowser(n) },
      sync: () => void syncNow(),
      github: () => void backupNow(),
      import: () => void importFile(),
      export: () => void exportFile(),
      delete: () => { const n = act(); if (n) void removeNote(n.id) },
      undo: () => history('undo'),
      redo: () => history('redo'),
      find: () => { setPref('sidebar', true); requestAnimationFrame(() => document.getElementById('search')?.focus()) },
      preview: () => void flush().then(() => setPref('preview', !s().preview)),
      title: () => setPref('title', !s().titleVisible),
      sidebar: () => setPref('sidebar', !s().sidebar),
    })
    for (const f of ['h1', 'h2', 'h3', 'p', 'bold', 'italic', 'underline', 'strike', 'code', 'task', 'bullet', 'ordered', 'quote', 'codeblock', 'link']) menuHandlers[`f:${f}`] = () => format(f)
  }, [notes])

  if (!ready) return null
  return <div className="app">
    {sidebar && <>
      <Sidebar notes={shown} total={notes.length} active={active} width={sidebarWidth} />
      <Resizer />
    </>}
    <main><Pane note={active} /></main>
    {palette && <Palette notes={notes} active={active} />}
    {link && <LinkDialog href={link.href} />}
    <Toast />
  </div>
}

function Resizer() {
  return <div className="resizer" role="separator" aria-orientation="vertical" aria-label="Resize sidebar" onMouseDown={(e) => {
    e.preventDefault()
    const startX = e.clientX, start = useStore.getState().sidebarWidth
    const move = (m: MouseEvent) => setSidebarWidth(start + m.clientX - startX)
    const up = () => { removeEventListener('mousemove', move); removeEventListener('mouseup', up); document.body.classList.remove('resizing') }
    addEventListener('mousemove', move); addEventListener('mouseup', up); document.body.classList.add('resizing')
  }} />
}

// ── Sidebar ───────────────────────────────────────────────────────────
function Sidebar({ notes, total, active, width }: { notes: Note[]; total: number; active: Note | null; width: number }) {
  const { search, status, settings } = useStore()
  const groups = useMemo(() => groupNotes(notes), [notes])
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { list.current?.querySelector('.entry.on')?.scrollIntoView({ block: 'nearest' }) }, [active?.id])
  async function rowMenu(n: Note, e: React.MouseEvent) {
    e.preventDefault()
    const a = await menu([{ id: 'pin', label: n.pinned ? 'Unpin Note' : 'Pin Note' }, '-', { id: 'delete', label: 'Delete Note' }], e)
    if (a === 'pin') void togglePin(n)
    else if (a === 'delete') void removeNote(n.id)
  }
  const syncError = settings?.sync.error
  return <aside className="side" style={{ width }}>
    <div className="drag">
      <Tool icon="sync" label={status?.syncBusy ? 'Syncing…' : syncError ? `Sync Now · ${syncError}` : 'Sync Now'} spin={status?.syncBusy} className={syncError ? 'warn' : ''} disabled={status?.syncBusy} onClick={() => void syncNow()} />
      <Tool icon="github" label={status?.githubBusy ? 'Backing up…' : 'Back Up to GitHub'} disabled={status?.githubBusy} onClick={() => void backupNow()} />
      <Tool icon="sidebar" label="Hide Sidebar" onClick={() => setPref('sidebar', false)} />
    </div>
    <div className="field small search"><Icon n="search" s={13} /><input id="search" type="search" placeholder="Search" aria-label="Search notes" value={search} onChange={(e) => useStore.setState({ search: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') useStore.setState({ search: '' }) }} spellCheck={false} />
      {search && <button className="tool small" aria-label="Clear search" onClick={() => useStore.setState({ search: '' })}><Icon n="x" s={12} /></button>}</div>
    {status?.glaze && !useStore.getState().notes.some((n) => n.content || n.title) && <div className="offer"><b>Coming from the Glaze version?</b><small className="muted">Bring your notes over. The Glaze app is only read.</small><button className="primary" onClick={() => void importGlaze()}>Import from Glaze</button></div>}
    <div className="heading"><b>All Notes</b><small>{plural(total, 'note')}</small></div>
    <div className="list" ref={list} role="list">
      {groups.map((g) => <section key={g.key} className="group" aria-label={g.title}>
        <h3>{g.title}</h3>
        {g.notes.map((n) => { const s = summarize(n); return <button key={n.id} role="listitem" className={`entry ${n.id === active?.id ? 'on' : ''}`} onClick={() => select(n.id)} onContextMenu={(e) => rowMenu(n, e)} aria-current={n.id === active?.id}>
          <span className="t">{s.title}</span>
          <span className="u"><span className="d">{rowDate(n.updatedAt)}</span>{s.preview || 'No additional text'}</span>
        </button> })}
      </section>)}
      {!notes.length && <p className="none">{search.trim() ? 'No matching notes' : 'No notes'}</p>}
    </div>
  </aside>
}

// ── Note pane ─────────────────────────────────────────────────────────
function Pane({ note }: { note: Note | null }) {
  const { preview, titleVisible, sidebar, status, inTask } = useStore()
  async function formatMenu(e: React.MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect(), a = await menu(formatItems() as MenuItem[], { clientX: r.left, clientY: r.bottom + 4 })
    if (a) format(a)
  }
  async function more(e: React.MouseEvent) {
    if (!note) return
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const a = await menu([
      { id: 'pin', label: note.pinned ? 'Unpin Note' : 'Pin Note' }, { id: 'title', label: 'Show Title', checked: titleVisible, accelerator: 'Shift+Command+T' }, '-',
      { id: 'copy', label: 'Copy Note' }, { id: 'browser', label: 'Open in Browser' }, { id: 'sync', label: status?.syncBusy ? 'Syncing…' : 'Sync Now', enabled: !status?.syncBusy }, '-',
      { id: 'delete', label: 'Delete Note' },
    ], { clientX: r.right - 200, clientY: r.bottom + 4 })
    if (a === 'pin') void togglePin(note)
    else if (a === 'title') setPref('title', !titleVisible)
    else if (a === 'copy') copyNote(note)
    else if (a === 'browser') openInBrowser(note)
    else if (a === 'sync') void syncNow()
    else if (a === 'delete') void removeNote(note.id)
  }
  return <div className="pane">
    <header className={`bar ${sidebar ? '' : 'inset'}`}>
      {!sidebar && <Tool icon="sidebar" label="Show Sidebar" onClick={() => setPref('sidebar', true)} />}
      <Tool icon="compose" label="New Note (⌘N)" onClick={() => void newNote()} />
      <div className="grow drag-space" />
      <Tool icon="format" label="Format" disabled={!note || preview} onClick={formatMenu} />
      <Tool icon="checklist" label="Checklist (⇧⌘L)" pressed={!!note && !preview && inTask} disabled={!note || preview} onClick={() => format('task')} />
      <Tool icon={preview ? 'pencil' : 'eye'} label={preview ? 'Edit (⇧⌘P)' : 'Preview (⇧⌘P)'} pressed={preview} disabled={!note} onClick={() => void flush().then(() => setPref('preview', !preview))} />
      <Tool icon="more" label="More" disabled={!note} onClick={more} />
    </header>
    <div className="scroll">
      {note ? <div className="sheet" key={note.id}>
        <div className="stamp">{noteStamp(note.updatedAt)}</div>
        {titleVisible && <Title note={note} />}
        <NoteBody note={note} />
      </div> : <p className="muted pad">Start writing…</p>}
    </div>
  </div>
}

/** The title above the note. Click to rename; Enter or clicking away keeps it, Escape cancels, an empty title clears it. */
function Title({ note }: { note: Note }) {
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState('')
  const commit = (v: string | null) => {
    setEditing(false)
    if (v === null) return
    const t = v.trim()
    if (t !== (note.titleExplicit ? note.title : '')) edit(note.id, { title: t, titleExplicit: !!t })
  }
  if (!editing) return <button type="button" className={`title ${note.titleExplicit ? '' : 'placeholder'}`} title="Click to rename" onClick={() => { setDraft(note.titleExplicit ? note.title : ''); setEditing(true) }}>{displayTitle(note.titleExplicit ? note.title : '')}</button>
  return <input className="title" aria-label="Title" value={draft} placeholder="Untitled" autoFocus onFocus={(e) => e.currentTarget.select()} onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(draft)}
    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(draft) } else if (e.key === 'Escape') { e.preventDefault(); commit(null) } }} />
}

// ── Copy and Open in Browser ──────────────────────────────────────────
const exportTitle = (n: Note) => summarize(n).title
function copyNote(n: Note) {
  // Rich text for apps that take it, Markdown for the rest.
  call('copy', htmlToMarkdown(n.content), renderNotePreview(n.content)).then(() => toast('Note copied'), fail)
}
function openInBrowser(n: Note) {
  call('note.browser', exportTitle(n), buildStandaloneHtml(exportTitle(n), renderNotePreview(n.content))).catch(fail)
}

// ── ⌘P palette ────────────────────────────────────────────────────────
function Palette({ notes, active }: { notes: Note[]; active: Note | null }) {
  const { titleVisible, preview } = useStore()
  const [q, setQ] = useState(''), [i, setI] = useState(0)
  const close = () => useStore.setState({ palette: false })
  type Row = { key: string; icon: string; label: string; sub?: string; kbd?: string; run(): void; note?: Note }
  const actions: Row[] = [
    { key: 'new', icon: 'newNote', label: 'New Note', kbd: '⌘N', run: () => void newNote() },
    { key: 'title', icon: titleVisible ? 'eyeOff' : 'eye', label: titleVisible ? 'Hide Title' : 'Show Title', kbd: '⇧⌘T', run: () => setPref('title', !titleVisible) },
    { key: 'preview', icon: preview ? 'pencil' : 'eye', label: preview ? 'Edit Note' : 'Preview Note', kbd: '⇧⌘P', run: () => void flush().then(() => setPref('preview', !preview)) },
    ...(active ? [{ key: 'delete', icon: 'trash', label: 'Delete Current Note', run: () => void removeNote(active.id) }] : []),
  ]
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  const rows = [
    ...actions.filter((a) => words.every((w) => a.label.toLowerCase().includes(w))),
    ...notes.filter((n) => matches(n, q)).map((n): Row => ({ key: n.id, icon: 'note', label: summarize(n).title + (n.id === active?.id ? ' · Open' : ''), sub: relative(n.updatedAt), note: n, run: () => select(n.id) })),
  ]
  const at = Math.min(i, rows.length - 1)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [at])
  const go = (r: Row) => { close(); r.run() }
  return <div className="veil" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
    <div className="palette" role="dialog" aria-label="Go to note">
      <div className="field"><Icon n="search" s={14} /><input autoFocus placeholder="Search notes…" aria-label="Search notes and actions" value={q} onChange={(e) => { setQ(e.target.value); setI(0) }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setI(Math.min(at + 1, rows.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setI(Math.max(at - 1, 0)) }
          else if (e.key === 'Enter') { e.preventDefault(); if (rows[at]) go(rows[at]) }
          else if (e.key === 'Escape') { e.preventDefault(); close() }
        }} /></div>
      <div className="opts" ref={list} role="listbox" aria-label="Results">
        {rows.map((r, k) => <div key={r.key} role="option" aria-selected={k === at} className={`opt ${k === at ? 'on' : ''}`} onMouseMove={() => setI(k)} onClick={() => go(r)}>
          <Icon n={r.icon} s={15} />
          <span className="text"><span className="t">{r.label}</span>{r.sub && <span className="u">{r.sub}</span>}</span>
          {r.kbd && <kbd>{r.kbd}</kbd>}
          {r.note && <button type="button" className="tool small" aria-label={`Delete ${displayTitle(summarize(r.note).title)}`} title="Delete" onClick={(e) => { e.stopPropagation(); close(); void removeNote(r.note!.id) }}><Icon n="trash" s={13} /></button>}
        </div>)}
        {!rows.length && <p className="none">No notes found</p>}
      </div>
    </div>
  </div>
}

function LinkDialog({ href }: { href: string }) {
  const [v, setV] = useState(href || 'https://')
  return <Modal title={href ? 'Edit Link' : 'Add Link'} submit={v.trim() ? 'Save' : 'Remove Link'} onClose={() => { useStore.setState({ link: null }); live.editor?.commands.focus() }} onSubmit={() => setLink(v)}>
    <label className="stack">Link address<input autoFocus value={v} onChange={(e) => setV(e.target.value)} onFocus={(e) => e.currentTarget.select()} spellCheck={false} /></label>
    <p className="muted small">Leave it empty to remove the link.</p>
  </Modal>
}
