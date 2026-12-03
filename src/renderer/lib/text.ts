import type { Note } from '../../shared/types.ts'
import { inert } from './highlight.ts'

/** Plain-text lines of a note, one per block, blank lines dropped. */
export function plainLines(html: string): string[] {
  if (!html) return []
  const div = inert.createElement('div')
  div.innerHTML = html.replace(/<\/(p|h[1-6]|li|div|blockquote|pre)>|<br\s*\/?>/gi, '$&\n')
  return (div.textContent ?? '').replace(/ /g, ' ').split('\n').map((l) => l.trim()).filter(Boolean)
}

export interface Summary { title: string; preview: string; text: string }
const cache = new Map<string, { content: string; title: string; s: Summary }>()
/**
 * What the sidebar shows: the typed title, or else the note's first line (only
 * shown, never saved as the title), and the rest of the text after it.
 */
export function summarize(n: Note): Summary {
  const hit = cache.get(n.id)
  if (hit && hit.content === n.content && hit.title === n.title) return hit.s
  const lines = plainLines(n.content), title = n.titleExplicit ? n.title.trim() : ''
  const s: Summary = title
    ? { title, preview: lines.join(' '), text: `${title}\n${lines.join('\n')}` }
    : { title: lines[0]?.slice(0, 80) || 'New Note', preview: lines.slice(1).join(' '), text: lines.join('\n') }
  cache.set(n.id, { content: n.content, title: n.title, s })
  return s
}

/** Every word of the search somewhere in the note. */
export function matches(n: Note, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const text = summarize(n).text.toLowerCase()
  return words.every((w) => text.includes(w))
}
