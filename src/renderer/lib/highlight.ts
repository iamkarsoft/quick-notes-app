import { common, createLowlight } from "lowlight";

/** A document that never loads anything, so parsing a note does not fetch or decode its images. */
export const inert = document.implementation.createHTMLDocument("");

/** Shared highlighter: highlight.js "common" languages (js/ts, php, css, html/xml, json, sql, bash, python, …). */
export const lowlight = createLowlight(common);

interface HastNode {
  type: string;
  value?: string;
  properties?: { className?: string[] };
  children?: HastNode[];
}

function escapeText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function hastToHtml(nodes: HastNode[]): string {
  return nodes
    .map((node) => {
      if (node.type === "text") return escapeText(node.value ?? "");
      const inner = hastToHtml(node.children ?? []);
      if (node.type !== "element") return inner;
      const cls = (node.properties?.className ?? []).join(" ");
      return `<span class="${cls}">${inner}</span>`;
    })
    .join("");
}

/** Adds highlight.js token spans to every `pre > code` (language from `language-*`, else auto-detected). */
export function highlightCodeBlocks(html: string): string {
  if (!html.includes("<pre")) return html;
  const container = inert.createElement("div");
  container.innerHTML = html;
  for (const code of Array.from(container.querySelectorAll("pre > code"))) {
    const text = code.textContent ?? "";
    const lang = Array.from(code.classList)
      .find((c) => c.startsWith("language-"))
      ?.slice("language-".length);
    const tree = lang && lowlight.registered(lang) ? lowlight.highlight(lang, text) : lowlight.highlightAuto(text);
    code.innerHTML = hastToHtml(tree.children as unknown as HastNode[]);
    code.classList.add("hljs");
  }
  return container.innerHTML;
}

const LIGHT = `
  .hljs-keyword, .hljs-doctag, .hljs-template-tag, .hljs-template-variable, .hljs-type.hljs-keyword { color: #cf222e; }
  .hljs-string, .hljs-regexp, .hljs-meta .hljs-string { color: #0a3069; }
  .hljs-number, .hljs-literal, .hljs-attr, .hljs-attribute, .hljs-symbol, .hljs-property, .hljs-meta, .hljs-selector-attr, .hljs-selector-class, .hljs-selector-id { color: #0550ae; }
  .hljs-title, .hljs-title.function_, .hljs-title.class_, .hljs-section { color: #8250df; }
  .hljs-built_in, .hljs-type, .hljs-variable, .hljs-params, .hljs-variable.language_ { color: #953800; }
  .hljs-tag, .hljs-name, .hljs-selector-tag, .hljs-addition, .hljs-bullet { color: #116329; }
  .hljs-comment, .hljs-quote { color: #6e7781; font-style: italic; }
  .hljs-deletion { color: #82071e; }
  .hljs-emphasis { font-style: italic; }
  .hljs-strong { font-weight: 600; }
`;

const DARK = `
  .hljs-keyword, .hljs-doctag, .hljs-template-tag, .hljs-template-variable, .hljs-type.hljs-keyword { color: #ff7b72; }
  .hljs-string, .hljs-regexp, .hljs-meta .hljs-string { color: #a5d6ff; }
  .hljs-number, .hljs-literal, .hljs-attr, .hljs-attribute, .hljs-symbol, .hljs-property, .hljs-meta, .hljs-selector-attr, .hljs-selector-class, .hljs-selector-id { color: #79c0ff; }
  .hljs-title, .hljs-title.function_, .hljs-title.class_, .hljs-section { color: #d2a8ff; }
  .hljs-built_in, .hljs-type, .hljs-variable, .hljs-params, .hljs-variable.language_ { color: #ffa657; }
  .hljs-tag, .hljs-name, .hljs-selector-tag, .hljs-addition, .hljs-bullet { color: #7ee787; }
  .hljs-comment, .hljs-quote { color: #8b949e; font-style: italic; }
  .hljs-deletion { color: #ffa198; }
`;

function scoped(css: string, prefix: string): string {
  return css.replace(/(^|,|\n)\s*(\.hljs-[^,{]+)/g, (_m, sep: string, sel: string) => `${sep} ${prefix} ${sel.trim()}`);
}

/**
 * Token colors, light and dark. In the app the dark palette follows the appearance
 * chosen in Settings; in a page opened in the browser it follows the system.
 */
export const HIGHLIGHT_CSS = `${scoped(LIGHT, "pre")}\n@media (prefers-color-scheme: dark) {${scoped(DARK, "pre")}}`;
export const EXPORT_HIGHLIGHT_CSS = HIGHLIGHT_CSS;

let injected = false;
export function ensureHighlightStyles(): void {
  if (injected || typeof document === "undefined") return;
  injected = true;
  const style = document.createElement("style");
  style.dataset.quickNotes = "highlight";
  style.textContent = HIGHLIGHT_CSS;
  document.head.appendChild(style);
}
