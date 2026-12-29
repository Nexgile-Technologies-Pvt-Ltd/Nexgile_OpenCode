/**
 * Code on the clipboard (EDT-5): whether a code editor or a block of code of a page put it there, and in which language. The document's
 * editor (`smart-paste.ts`) and the fields that take Markdown (`page-markdown.ts`) ask it.
 */

/** Code read from the clipboard, and the language its source named (empty when none). */
export interface ClipboardCode {
  code: string
  language: string
}

/** What the paste handler reads of a clipboard (a `DataTransfer` has these). */
export interface ClipboardLike {
  types: readonly string[]
  getData(type: string): string
}

/** VS Code's language ids that a fence names otherwise. */
const LANGUAGE_ALIASES: Record<string, string> = {
  typescriptreact: 'tsx',
  javascriptreact: 'jsx',
  shellscript: 'sh',
  plaintext: '',
}

/** A fence's info string from a language name: letters, digits and `+#.-_` only, else none. */
export function fenceLanguage(language: string): string {
  const name = LANGUAGE_ALIASES[language.toLowerCase()] ?? language.toLowerCase()
  return /^[a-z0-9][a-z0-9+#._-]{0,31}$/.test(name) ? name : ''
}

/** Font families an editor's copied HTML uses for code. */
const MONOSPACE_FONT = /font-family\s*:[^;"]*\b(?:monospace|consolas|menlo|monaco|courier|jetbrains mono|fira code|source code pro|sf mono|cascadia|ubuntu mono|dejavu sans mono)\b/i

/**
 * Whether copied HTML is one block of code: its one root element (after the `<html>`, `<body>`, `<meta>` and
 * fragment comments a browser adds) is a `<pre>`, or an element styled with a monospace font. Returns the language a
 * `language-…` or `lang-…` class names, or null when the HTML is not code.
 */
export function codeOfHtml(html: string): { language: string } | null {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<\/?(?:html|body|meta)\b[^>]*>/gi, '')
    .trim()
  const root = /^<([a-z][a-z0-9-]*)\b([^>]*)>/i.exec(body)
  if (!root) return null
  const tag = root[1]!.toLowerCase()
  const attrs = root[2] ?? ''
  if (tag !== 'pre' && !MONOSPACE_FONT.test(attrs)) return null
  if (!rootSpansWhole(body, tag)) return null
  const language = /\bclass\s*=\s*["'][^"']*\b(?:language|lang)-([A-Za-z0-9+#._-]+)/.exec(body)?.[1] ?? ''
  return { language: fenceLanguage(language) }
}

/** Whether the element that opens `body` also closes at its end (nothing after it but white space). */
function rootSpansWhole(body: string, tag: string): boolean {
  const tags = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi')
  let depth = 0
  for (let match = tags.exec(body); match; match = tags.exec(body)) {
    depth += match[1] ? -1 : 1
    if (depth === 0) return body.slice(match.index + match[0].length).trim() === ''
  }
  return false
}

/** VS Code's language of a copy, from its `vscode-editor-data` (JSON with `mode`). */
function vscodeLanguage(data: string): string {
  try {
    const parsed = JSON.parse(data) as { mode?: unknown }
    return typeof parsed.mode === 'string' ? fenceLanguage(parsed.mode) : ''
  } catch {
    return ''
  }
}

/** Code on the clipboard (copied from a code editor), or null. */
export function codeFromClipboard(clipboard: ClipboardLike): ClipboardCode | null {
  const text = clipboard.getData('text/plain')
  if (!text.trim()) return null
  const code = text.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  if (clipboard.types.includes('vscode-editor-data')) return { code, language: vscodeLanguage(clipboard.getData('vscode-editor-data')) }
  const html = clipboard.types.includes('text/html') ? clipboard.getData('text/html') : ''
  const fromHtml = html ? codeOfHtml(html) : null
  return fromHtml ? { code, language: fromHtml.language } : null
}
