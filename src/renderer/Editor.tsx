import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight'
import Image from '@tiptap/extension-image'
import Placeholder from '@tiptap/extension-placeholder'
import TaskItem from '@tiptap/extension-task-item'
import TaskList from '@tiptap/extension-task-list'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Note } from '../shared/types.ts'
import { ensureHighlightStyles, lowlight } from './lib/highlight.ts'
import { imageFileToDataUrl, imageFilesFrom } from './lib/images.ts'
import { looksLikeMarkdown, markdownToHtml, renderNotePreview, toggleTaskItemAt } from './lib/markdown.ts'
import { call, edit, fail, hasPending, live, useStore } from './store.ts'
import { Icon } from './ui.tsx'

ensureHighlightStyles()

/** The same editor setup as the Glaze version, so notes look and save the same. */
const extensions = [
  StarterKit.configure({ heading: { levels: [1, 2, 3] }, codeBlock: false, link: { openOnClick: false, autolink: true } }),
  Placeholder.configure({ placeholder: 'Start writing…' }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Image.configure({ allowBase64: true }),
  CodeBlockLowlight.configure({ lowlight }),
]

export function NoteBody({ note }: { note: Note }) {
  const preview = useStore((s) => s.preview)
  return preview ? <Preview note={note} /> : <EditorView note={note} />
}

function EditorView({ note }: { note: Note }) {
  const id = note.id
  // Paste and drop handlers are made once, so they reach the editor through a ref.
  const ref = useRef<Editor | null>(null)
  async function insertImages(files: File[], at?: number) {
    let pos = at
    for (const file of files) {
      try {
        const src = await imageFileToDataUrl(file), chain = ref.current?.chain().focus()
        if (!chain) return
        const node = { type: 'image', attrs: { src, alt: file.name || null } }
        ;(pos === undefined ? chain.insertContent(node) : chain.insertContentAt(pos, node)).run()
        pos = undefined
      } catch (e) { fail(`The image could not be added: ${(e as Error).message ?? e}`) }
    }
  }
  const editor = useEditor({
    extensions,
    content: note.content || '',
    editorProps: {
      attributes: { class: 'note-content', spellcheck: 'true', 'aria-label': 'Note' },
      handlePaste: (_view, e) => {
        const images = imageFilesFrom(e.clipboardData?.files)
        if (images.length) { e.preventDefault(); void insertImages(images); return true }
        // Markdown pasted as plain text would arrive as literal "#" and "**", so it is turned into real formatting.
        const text = e.clipboardData?.getData('text/plain')
        if (!text || !looksLikeMarkdown(text)) return false
        e.preventDefault()
        ref.current?.chain().focus().insertContent(markdownToHtml(text)).run()
        return true
      },
      handleDrop: (view, e, _slice, moved) => {
        if (moved) return false
        const images = imageFilesFrom(e.dataTransfer?.files)
        if (!images.length) return false
        e.preventDefault()
        void insertImages(images, view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos)
        return true
      },
      // ⌘-click opens a link in the browser.
      handleClick: (_view, _pos, e) => {
        const a = (e.target as HTMLElement).closest?.('a')
        if (!a || !e.metaKey) return false
        const href = a.getAttribute('href') ?? ''
        if (/^https:\/\//i.test(href)) call('open', href).catch(fail)
        return true
      },
    },
    onUpdate: ({ editor: ed }) => edit(id, { content: ed.getHTML() }),
  }, [id])
  ref.current = editor
  useEffect(() => {
    live.editor = editor
    const track = () => { const t = editor.isActive('taskList'); if (useStore.getState().inTask !== t) useStore.setState({ inTask: t }) }
    track(); editor.on('transaction', track)
    if (live.focus === id) { live.focus = null; editor.commands.focus('end') }
    return () => { editor.off('transaction', track); if (live.editor === editor) live.editor = null }
  }, [editor])
  // A newer copy from another Mac replaces what is shown, unless there are edits here not saved yet.
  useEffect(() => {
    if (!editor || editor.isDestroyed || hasPending(id) || editor.getHTML() === note.content) return
    editor.commands.setContent(note.content || '', { emitUpdate: false })
  }, [editor, id, note.content])

  const surface = useRef<HTMLDivElement>(null)
  return <div ref={surface} className="surface editor" onClick={(e) => { if (e.target === e.currentTarget) editor?.commands.focus('end') }}>
    <EditorContent editor={editor} />
    <CodeCopy container={surface} />
  </div>
}

/**
 * The note rendered as Markdown. Read only, except that checkboxes can be ticked,
 * so a checklist can be worked through without leaving the preview.
 */
function Preview({ note }: { note: Note }) {
  const html = useMemo(() => renderNotePreview(note.content || ''), [note.content])
  const box = useRef<HTMLDivElement>(null)
  return <div ref={box} className="surface">
    <div className="preview" aria-label="Preview" onClick={(e) => {
      const t = e.target as HTMLElement
      if (t.tagName !== 'INPUT' || t.getAttribute('type') !== 'checkbox') return
      const i = t.getAttribute('data-task-index')
      if (i === null) return
      e.preventDefault()
      edit(note.id, { content: toggleTaskItemAt(note.content, Number(i)) })
    }} dangerouslySetInnerHTML={{ __html: html || '<p class="muted">Nothing to preview yet.</p>' }} />
    <CodeCopy container={box} />
  </div>
}

/** A copy button that floats next to code under the pointer: at the end of inline code, or in the corner of a code block. */
function CodeCopy({ container }: { container: RefObject<HTMLElement | null> }) {
  const [at, setAt] = useState<{ el: HTMLElement; top: number; left: number } | null>(null), [copied, setCopied] = useState(false)
  useEffect(() => {
    const box = container.current
    if (!box) return
    let hide: ReturnType<typeof setTimeout> | undefined
    // A moment's grace, so the pointer can cross from the code to the button.
    const later = () => { clearTimeout(hide); hide = setTimeout(() => setAt(null), 300) }
    const over = (e: MouseEvent) => {
      const el = e.target as Element | null
      if (!el) return
      if (el.closest('[data-code-copy]')) { clearTimeout(hide); return }
      const code = el.closest('pre') ?? el.closest('code')
      if (!(code instanceof HTMLElement) || !box.contains(code)) return later()
      clearTimeout(hide)
      const b = box.getBoundingClientRect(), SIZE = 24
      if (code.tagName === 'PRE') { const r = code.getBoundingClientRect(); setAt({ el: code, top: r.top - b.top + 6, left: r.right - b.left - SIZE - 6 }) }
      else { const rs = code.getClientRects(), r = rs[rs.length - 1] ?? code.getBoundingClientRect(); setAt({ el: code, top: r.top - b.top + r.height / 2 - SIZE / 2, left: r.right - b.left + 4 }) }
      setCopied(false)
    }
    box.addEventListener('mouseover', over); box.addEventListener('mouseleave', later)
    return () => { box.removeEventListener('mouseover', over); box.removeEventListener('mouseleave', later); clearTimeout(hide) }
  }, [container])
  if (!at) return null
  return <div data-code-copy contentEditable={false} className="code-copy" style={{ top: at.top, left: at.left }}>
    <button type="button" aria-label={copied ? 'Copied' : 'Copy code'} title={copied ? 'Copied' : 'Copy code'} onMouseDown={(e) => e.preventDefault()}
      onClick={() => call('copy', at.el.textContent ?? '').then(() => setCopied(true), fail)}><Icon n={copied ? 'check' : 'copy'} s={13} /></button>
  </div>
}

// ── Formatting ────────────────────────────────────────────────────────
const inField = () => { const a = document.activeElement; return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement }
/** Runs a Format menu command on the open note. */
export function format(cmd: string) {
  const ed = live.editor
  if (!ed || ed.isDestroyed || useStore.getState().preview || inField()) return
  if (cmd === 'link') { const { from, to } = ed.state.selection; useStore.setState({ link: { href: (ed.getAttributes('link').href as string | undefined) ?? '', from, to } }); return }
  const c = ed.chain().focus()
  const run: Record<string, () => typeof c> = {
    h1: () => c.toggleHeading({ level: 1 }), h2: () => c.toggleHeading({ level: 2 }), h3: () => c.toggleHeading({ level: 3 }), p: () => c.setParagraph(),
    bold: () => c.toggleBold(), italic: () => c.toggleItalic(), underline: () => c.toggleUnderline(), strike: () => c.toggleStrike(), code: () => c.toggleCode(),
    task: () => c.toggleTaskList(), bullet: () => c.toggleBulletList(), ordered: () => c.toggleOrderedList(), quote: () => c.toggleBlockquote(), codeblock: () => c.toggleCodeBlock(),
  }
  run[cmd]?.().run()
}
export function setLink(href: string) {
  const ed = live.editor, at = useStore.getState().link
  useStore.setState({ link: null })
  if (!ed || ed.isDestroyed || !at) return
  // The selection is put back first: focusing the Link box can lose it.
  const url = href.trim(), c = ed.chain().focus().setTextSelection({ from: at.from, to: at.to }).extendMarkRange('link')
  if (!url) c.unsetLink().run()
  else c.setLink({ href: /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}` }).run()
}
/** Undo and Redo from the Edit menu: the editor's own history, or the text field's. */
export function history(which: 'undo' | 'redo') {
  const ed = live.editor
  if (inField() || !ed || ed.isDestroyed || useStore.getState().preview) { document.execCommand(which); return }
  if (which === 'undo') ed.commands.undo(); else ed.commands.redo()
}
/** The Format menu, with ticks on what is in use where the cursor is. */
export function formatItems() {
  const ed = live.editor, on = (name: string, attrs?: Record<string, unknown>) => !!ed && !ed.isDestroyed && ed.isActive(name, attrs)
  return [
    { id: 'h1', label: 'Title', checked: on('heading', { level: 1 }) }, { id: 'h2', label: 'Heading', checked: on('heading', { level: 2 }) }, { id: 'h3', label: 'Subheading', checked: on('heading', { level: 3 }) },
    { id: 'p', label: 'Body', checked: !!ed && !on('heading') && !on('codeBlock') }, '-' as const,
    { id: 'bold', label: 'Bold', accelerator: 'Command+B', checked: on('bold') }, { id: 'italic', label: 'Italic', accelerator: 'Command+I', checked: on('italic') },
    { id: 'underline', label: 'Underline', accelerator: 'Command+U', checked: on('underline') }, { id: 'strike', label: 'Strikethrough', accelerator: 'Shift+Command+X', checked: on('strike') },
    { id: 'code', label: 'Code', accelerator: 'Command+E', checked: on('code') }, '-' as const,
    { id: 'bullet', label: 'Bulleted List', checked: on('bulletList') }, { id: 'ordered', label: 'Numbered List', checked: on('orderedList') },
    { id: 'quote', label: 'Block Quote', checked: on('blockquote') }, { id: 'codeblock', label: 'Code Block', checked: on('codeBlock') }, '-' as const,
    { id: 'link', label: 'Link…', accelerator: 'Command+K' },
  ]
}
