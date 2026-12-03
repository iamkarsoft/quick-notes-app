/**
 * Markdown conversion helpers.
 *
 * Notes are stored as HTML (Tiptap's getHTML()). Tiptap parses some Markdown
 * (headings, bold, lists) into HTML tags, but leaves unsupported Markdown
 * (tables, horizontal rules) as literal text inside <p> tags. In preview mode
 * we unwrap <p> tags to newlines (keeping other HTML tags intact) and parse the
 * result as Markdown with marked (GFM enabled). This way both Tiptap's rendered
 * HTML and the user's literal Markdown (tables, etc.) display correctly.
 */

import { marked } from "marked";

import { EXPORT_HIGHLIGHT_CSS, highlightCodeBlocks, inert } from "./highlight.ts";

// Enable GitHub Flavored Markdown (tables, strikethrough, task lists, autolinks).
marked.setOptions({ gfm: true, breaks: false, async: false });

const isList = (el: Element) => el.tagName === "UL" || el.tagName === "OL";

/** An item's own content (task items wrap it in a <div>) and its nested sub-lists, kept apart. */
function splitListItem(li: Element): { html: string; text: string; nested: Element[] } {
  const root = li.querySelector(":scope > div") ?? li;
  const parts: string[] = [];
  const nested: Element[] = [];
  let text = "";
  for (const child of Array.from(root.childNodes)) {
    if (child instanceof Element) {
      if (isList(child)) {
        nested.push(child);
        continue;
      }
      if (child.tagName === "LABEL") continue;
      parts.push(child.tagName === "P" ? child.innerHTML : child.outerHTML);
    } else {
      parts.push(child.textContent ?? "");
    }
    text += child.textContent ?? "";
  }
  const html = parts.join(" ").replace(/<br\s*\/?>/gi, " ").replace(/\s+/g, " ").trim();
  return { html, text: text.trim(), nested };
}

/** GFM lines for a list, with sub-lists indented under their parent item. */
function listToMarkdown(list: Element, depth: number): string[] {
  const ordered = list.tagName === "OL";
  let n = Number(list.getAttribute("start") ?? "1") || 1;
  const indent = "    ".repeat(depth);
  const lines: string[] = [];
  for (const li of Array.from(list.children)) {
    if (li.tagName !== "LI") continue;
    const { html, nested } = splitListItem(li);
    const checked = li.getAttribute("data-checked");
    const box = checked === null ? "" : checked === "true" ? "[x] " : "[ ] ";
    lines.push(`${indent}${ordered ? `${n++}.` : "-"} ${box}${html}`);
    for (const sub of nested) lines.push(...listToMarkdown(sub, depth + 1));
  }
  return lines;
}

/**
 * Convert Tiptap HTML into a Markdown/HTML hybrid string for `marked`.
 *
 * Lists (including nested lists and task lists) are rebuilt as indented GFM list
 * lines from the DOM — regex matching can't pair nested </li> tags, which used to
 * flatten sub-items. Paragraphs are unwrapped so literal Markdown inside them
 * (tables, rules) parses; other inline HTML is kept as-is.
 */
export function htmlToMarkdown(html: string): string {
  if (!html) return "";
  const container = inert.createElement("div");
  container.innerHTML = html;
  // Code blocks become fenced Markdown, swapped in after entity decoding below so
  // their text (e.g. "<div>" or "&lt;") reaches marked exactly as written.
  const codeBlocks: string[] = [];
  for (const pre of Array.from(container.querySelectorAll("pre"))) {
    const code = pre.querySelector("code");
    const lang =
      Array.from(code?.classList ?? [])
        .find((c) => c.startsWith("language-"))
        ?.slice("language-".length) ?? "";
    const body = (pre.textContent ?? "").replace(/\n$/, "");
    const longestRun = Math.max(2, ...(body.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(longestRun + 1);
    codeBlocks.push(`${fence}${lang}\n${body}\n${fence}`);
    pre.replaceWith(inert.createTextNode(`@@QN_CODE_${codeBlocks.length - 1}@@`));
  }
  const blocks: string[] = [];
  for (const list of Array.from(container.querySelectorAll("ul, ol"))) {
    if (list.parentElement?.closest("ul, ol")) continue;
    blocks.push(listToMarkdown(list, 0).join("\n"));
    list.replaceWith(inert.createTextNode(`@@QN_LIST_${blocks.length - 1}@@`));
  }
  let text = container.innerHTML.replace(/@@QN_LIST_(\d+)@@/g, (_m, i: string) => `\n\n${blocks[Number(i)]}\n\n`);
  // Unwrap <p> tags: keep inner content, add double newline for paragraph breaks.
  text = text.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, "$1\n\n");
  // Ensure block elements that Tiptap doesn't close with newlines get them.
  text = text.replace(/<\/(h[1-6]|blockquote|pre)>/gi, "$&\n\n");
  // <br> → single newline.
  text = text.replace(/<br\s*\/?>/gi, "\n");
  // Decode common HTML entities.
  text = text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ");
  // Collapse 3+ newlines to 2.
  text = text.replace(/\n{3,}/g, "\n\n").trim();
  text = text.replace(/@@QN_CODE_(\d+)@@/g, (_m, i: string) => `\n\n${codeBlocks[Number(i)]}\n\n`).trim();
  // Collapse blank lines between consecutive table rows so GFM tables parse.
  // | row |\n\n| row | → | row |\n| row | (repeat for all consecutive rows).
  for (let i = 0; i < 10; i++) {
    const before = text;
    text = text.replace(/^(\|[^\n]*)\n\n(\|)/gm, "$1\n$2");
    if (text === before) break;
  }
  return text;
}

/** Convert Markdown text into styled HTML. */
export function markdownToHtml(markdown: string): string {
  if (!markdown) return "";
  return marked.parse(markdown) as string;
}

// Fenced code blocks and tables are strong, unambiguous signals on their own.
const STRONG_MARKDOWN_SIGNALS = [/^#{1,6}\s+\S/m, /^```/m, /^\s*\|.*\|\s*$/m];
// Lists/quotes/bold are common in ordinary prose too, so require two signals
// (or one signal plus multiple lines) before treating pasted text as Markdown.
const WEAK_MARKDOWN_SIGNALS = [/^\s*[-*+]\s+\S/m, /^\s*\d+\.\s+\S/m, /^\s*>\s?\S/m, /\*\*[^*\n]+\*\*/];

/** Heuristic: does pasted plain text look like it was written in Markdown? */
export function looksLikeMarkdown(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (STRONG_MARKDOWN_SIGNALS.some((re) => re.test(trimmed))) return true;
  const weakMatches = WEAK_MARKDOWN_SIGNALS.filter((re) => re.test(trimmed)).length;
  return weakMatches >= 2 || (weakMatches >= 1 && trimmed.includes("\n"));
}

/** Full pipeline: Tiptap HTML → Markdown/HTML hybrid → rendered HTML. */
/**
 * Full pipeline, plus: strip the `disabled` attribute marked puts on GFM task
 * list checkboxes and tag each one with `data-task-index` (in document order)
 * so the preview can make them interactively clickable — see `toggleTaskItemAt`.
 */
export function renderNotePreview(html: string): string {
  const rendered = highlightCodeBlocks(markdownToHtml(htmlToMarkdown(html)));
  let index = -1;
  return rendered.replace(/<input([^>]*\btype="checkbox"[^>]*)>/gi, (_match, attrs: string) => {
    index += 1;
    const enabled = attrs.replace(/\s*disabled(="[^"]*")?/gi, "");
    return `<input${enabled} data-task-index="${index}">`;
  });
}

/**
 * Flip the checked state of the Nth (0-based, document order) checkbox in the
 * note's stored HTML. Two sources produce a checkbox in `renderNotePreview`'s
 * output, and both are handled here in the same document-order pass so the
 * indices line up:
 *  - a genuine Tiptap task item (`<li data-checked="true|false">`) — always
 *    renders a checkbox, so its `data-checked` attribute is flipped directly.
 *  - a plain `<li>` whose text is literal Markdown checkbox syntax
 *    ("[ ] text" / "[x] text", e.g. from pasted/typed Markdown that never
 *    became a real Tiptap task item) — only counts if its text starts with
 *    that marker, matching what `htmlToMarkdown` hands to `marked`.
 */
export function toggleTaskItemAt(html: string, targetIndex: number): string {
  const container = inert.createElement("div");
  container.innerHTML = html;
  let count = -1;
  for (const li of Array.from(container.querySelectorAll("li"))) {
    const checked = li.getAttribute("data-checked");
    if (checked !== null) {
      count += 1;
      if (count !== targetIndex) continue;
      li.setAttribute("data-checked", checked === "true" ? "false" : "true");
      return container.innerHTML;
    }
    const bracket = /^\[( |x|X)\]/.exec(splitListItem(li).text);
    if (!bracket) continue;
    count += 1;
    if (count !== targetIndex) continue;
    const walker = inert.createTreeWalker(li, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (/\[( |x|X)\]/.test(node.textContent ?? "")) {
        node.textContent = (node.textContent ?? "").replace(/\[( |x|X)\]/, bracket[1].toLowerCase() === "x" ? "[ ]" : "[x]");
        break;
      }
    }
    return container.innerHTML;
  }
  return html;
}

/** Escape a string for safe embedding in an HTML document. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Standalone HTML document for opening in a browser. */
export function buildStandaloneHtml(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif;
    max-width: 760px;
    margin: 0 auto;
    padding: 40px 24px 80px;
    line-height: 1.6;
    color: #1a1a1a;
    background: #fff;
  }
  @media (prefers-color-scheme: dark) {
    body { color: #e8e8e8; background: #1e1e1e; }
    a { color: #4aa8ff; }
    code, pre { background: rgba(255,255,255,0.08); }
    blockquote { border-color: rgba(255,255,255,0.25); color: rgba(255,255,255,0.7); }
  }
  h1 { font-size: 1.8rem; font-weight: 600; margin: 0.8em 0 0.4em; }
  h2 { font-size: 1.4rem; font-weight: 600; margin: 0.7em 0 0.35em; }
  h3 { font-size: 1.15rem; font-weight: 600; margin: 0.6em 0 0.3em; }
  p { margin: 0.5em 0; }
  a { color: #0a6fff; text-decoration: underline; text-underline-offset: 2px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; background: rgba(0,0,0,0.06); border-radius: 4px; padding: 0.1em 0.35em; }
  pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.85em; background: rgba(0,0,0,0.05); border-radius: 8px; padding: 0.75em 1em; overflow-x: auto; }
  pre code { background: transparent; padding: 0; }
  blockquote { border-left: 3px solid rgba(0,0,0,0.2); margin: 0.6em 0; padding-left: 1em; color: rgba(0,0,0,0.65); }
  ul, ol { padding-left: 1.4em; }
  ul { list-style: disc; }
  ol { list-style: decimal; }
  li { margin: 0.2em 0; }
  hr { border: none; border-top: 1px solid rgba(0,0,0,0.15); margin: 1.2em 0; }
  table { border-collapse: collapse; width: 100%; margin: 0.8em 0; }
  th, td { border: 1px solid rgba(0,0,0,0.2); padding: 0.4em 0.7em; text-align: left; }
  @media (prefers-color-scheme: dark) { th, td { border-color: rgba(255,255,255,0.2); } }
  input[type="checkbox"] { margin-right: 0.4em; }
  ${EXPORT_HIGHLIGHT_CSS}
  img { display: block; max-width: 100%; height: auto; border-radius: 8px; margin: 0.6em 0; }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}
