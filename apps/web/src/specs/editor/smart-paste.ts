/**
 * Smart paste in Editing (EDT-5):
 *
 * - **Markdown as plain text** (no HTML on the clipboard: a text editor, a terminal, a raw file) that holds Markdown
 *   (a heading, a list or task line, a fence, a quote, a table, or bold, code, a link or a highlight) becomes what the
 *   same Markdown is in a document, read by SPC-15's codec (`blocksOfPastedMarkdown`). Other plain text pastes as
 *   ProseMirror pastes it.
 * - **Code from an editor** (VS Code's `vscode-editor-data` on the clipboard, or HTML whose one root is a `<pre>` or
 *   a monospace element, as JetBrains IDEs and VS Code copy) becomes a fenced block with its language when the
 *   clipboard names one; code of one line becomes inline code.
 * - **Paste without formatting**: Ctrl+Shift+V (Cmd+Shift+V on macOS) pastes the clipboard's plain text, never read
 *   as Markdown or code. Where the browser pastes on that key itself, ProseMirror already reads the text only; where it
 *   does not (Chrome on macOS), the text is read with the Clipboard API and pasted through the editor's own paste
 *   (`view.pasteText`), so the size guard and Suggesting still apply.
 * - **HTML of a page or a document** keeps its own formatting; what the schema has no mark for (raised and lowered
 *   text, a task list's boxes) and what is no list to a browser (Word's) is put right first (`pasted-html.ts`).
 *
 * No paste rule of TipTap reads a pasted text again (the schema has none for `**bold**` and the like, and both paste
 * without its `uiEvent: 'paste'`): a plain paste keeps `**` as typed, and a Markdown paste was read by the codec already
 * (an escaped `\*\*` in it is text).
 *
 * Suggesting keeps its own paste (SPC-04: a paste is typed text there), so this plugin does nothing while it runs, and
 * nothing in a code block, raw block or front matter (ProseMirror pastes text there), or in a table (EDT-4: SPC-15's
 * table editing pastes there). A paste the guard refuses for its
 * size (`pasteGuardPlugin`, before this plugin) never reaches it.
 */
import { blocksOfPastedMarkdown, N } from '@nexgile/spec-editor'
import { Fragment, Slice, type Node as ProseMirrorNode, type Schema } from '@tiptap/pm/model'
import { Plugin, PluginKey, Selection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { isInTable } from '@tiptap/pm/tables'
import type { EditorView } from '@tiptap/pm/view'
import { suggestWriterKey } from '../suggestions/suggest-plugin'
import { suggestRemoteKey } from '../suggestions/suggest-remote'
import { readablePaste } from './pasted-html'

/** Block-level Markdown at the start of a line. */
const BLOCK_LINES: readonly RegExp[] = [
  /^ {0,3}#{1,6}[ \t]+\S/, // ATX heading
  /^ {0,3}[-*+][ \t]+\S/, // bullet item, task line
  /^ {0,3}\d{1,9}[.)][ \t]+\S/, // ordered item
  /^ {0,3}>/, // quote
  /^ {0,3}(?:```|~~~)/, // fence
  /^ {0,3}\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/, // table delimiter row
]

/**
 * Inline Markdown that plain text rarely holds by chance: bold, italics (`*x*`, and `_x_` outside a word, so
 * `snake_case` is not), code spans, links, highlights, strike.
 */
const INLINE_MARKDOWN = /\*\*[^*\s](?:[^*\n]*[^*\s])?\*\*|__[^_\s](?:[^_\n]*[^_\s])?__|(?<![*\w])\*[^*\s](?:[^*\n]*[^*\s])?\*(?![*\w])|(?<![_\w])_[^_\s](?:[^_\n]*[^_\s])?_(?![_\w])|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|==[^=\s](?:[^=\n]*[^=\s])?==|~~[^~\s](?:[^~\n]*[^~\s])?~~/

/** Whether plain text is Markdown worth reading as such. */
export function looksLikeMarkdown(text: string): boolean {
  if (!text.trim()) return false
  for (const line of text.split(/\r\n?|\n/)) if (BLOCK_LINES.some(pattern => pattern.test(line))) return true
  return INLINE_MARKDOWN.test(text)
}

/** The blocks open at an edge that is a paragraph, so its text joins the paragraph the caret is in. */
function pasteSlice(nodes: readonly ProseMirrorNode[]): Slice {
  const fragment = Fragment.fromArray([...nodes])
  const open = (node: ProseMirrorNode | null) => (node?.type.name === N.paragraph ? 1 : 0)
  return new Slice(fragment, open(fragment.firstChild), open(fragment.lastChild))
}

/** Pasted Markdown as a slice of the schema, or null when it cannot be read (too large, or not the schema's). */
export function markdownSlice(text: string, schema: Schema): Slice | null {
  try {
    const nodes = blocksOfPastedMarkdown(text).map(block => schema.nodeFromJSON(block))
    if (nodes.length === 0) return null
    for (const node of nodes) node.check()
    return pasteSlice(nodes)
  } catch {
    return null
  }
}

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

/** Code as a slice: a fenced block, or inline code for one line. */
export function codeSlice(code: ClipboardCode, schema: Schema): Slice {
  if (!code.code.includes('\n')) return new Slice(Fragment.from(schema.text(code.code, [schema.marks[N.code]!.create()])), 0, 0)
  const block = schema.nodes[N.specCodeBlock]!.create({ info: code.language }, schema.text(code.code))
  return new Slice(Fragment.from(block), 0, 0)
}

/**
 * Whether a paste here is the editor's own: Suggesting runs, the caret is in text that is code, or it is in a table
 * (EDT-4: cells copied from a table paste over the cells, anything else as one line of the cell's text). A selection
 * that only begins or ends in one of these replaces it with other blocks, so it takes the paste as any text does (a
 * template whose last block is a diagram, marked whole).
 */
function pasteIsNotOurs(state: EditorState): boolean {
  if (suggestWriterKey.get(state) || suggestRemoteKey.get(state)) return true
  const { $from, $to } = state.selection
  if ($from.sameParent($to) && $from.parent.type.spec.code === true) return true
  if (!isInTable(state)) return false
  for (let depth = $from.sharedDepth($to.pos); depth > 0; depth--) if ($from.node(depth).type.spec.tableRole) return true
  return false
}

/**
 * The slice a smart paste puts in place of the selection, or null to leave the paste to ProseMirror. Code first:
 * VS Code also puts its text on the clipboard as plain text, and code is often valid Markdown.
 */
export function smartPasteSlice(clipboard: ClipboardLike, schema: Schema): Slice | null {
  const code = codeFromClipboard(clipboard)
  // Markdown copied from a code editor is the document's text, not code to show
  if (code && code.language === 'markdown') return markdownSlice(code.code, schema)
  if (code) return codeSlice(code, schema)
  // HTML of a page or a document pastes as ProseMirror reads it (its own formatting)
  if (clipboard.types.includes('text/html') && clipboard.getData('text/html').trim()) return null
  const text = clipboard.getData('text/plain')
  return looksLikeMarkdown(text) ? markdownSlice(text, schema) : null
}

/**
 * Reads pasted HTML before every other plugin does (`pasted-html.ts`): a box drawn as a picture is not a picture to
 * upload. It works for each paste: in Suggesting, in a table and in a block of code too.
 */
export const pastedHtmlPlugin = (): Plugin => new Plugin({ key: new PluginKey('specPastedHtml'), props: { transformPastedHTML: readablePaste } })

/**
 * The slice in place of the selection. Tasks pasted on a task line that holds nothing (Enter just opened it) take the
 * line's place: left beside them it would be an empty task with a number that one of them has. Blocks pasted over a
 * section, from the start of its heading into another block, take the heading's place too: ProseMirror would keep it,
 * empty, above them.
 */
export function pasteTransaction(state: EditorState, slice: Slice): Transaction {
  const { $from, $to, empty } = state.selection
  const pasted = slice.content.childCount === 1 ? slice.content.firstChild! : null
  if (empty && pasted?.type.name === N.specTaskList && $from.parent.type.name === N.specTaskItem && $from.parent.content.size === 0) {
    const next = $from.node(-1).maybeChild($from.index(-1) + 1)
    if (!next || next.type.name === N.specTaskItem) {
      const tr = state.tr.replaceWith($from.before(), $from.after(), pasted.content)
      return tr.setSelection(Selection.near(tr.doc.resolve($from.before() + pasted.content.size), -1))
    }
  }
  const tr = state.tr.replaceSelection(slice)
  if (slice.openStart === 0 && $from.parent.type.name === N.heading && $from.parentOffset === 0 && !$from.sameParent($to)) {
    const heading = tr.doc.nodeAt($from.before())
    if (heading?.type.name === N.heading && heading.content.size === 0) tr.delete($from.before(), $from.before() + heading.nodeSize)
  }
  return tr
}

export const smartPasteKey = new PluginKey('specSmartPaste')

/** Ctrl+Shift+V, or Cmd+Shift+V on macOS. */
function isPlainPasteKey(event: KeyboardEvent): boolean {
  return event.shiftKey && !event.altKey && (event.ctrlKey || event.metaKey) && (event.key === 'V' || event.key === 'v' || event.code === 'KeyV')
}

export interface SmartPasteOptions {
  /** Reads the clipboard's text when the browser did not paste on Ctrl+Shift+V itself (tests give their own). */
  readClipboardText?: () => Promise<string>
  /** How long to wait for the browser's own paste after Ctrl+Shift+V before reading the clipboard (ms). */
  fallbackDelayMs?: number
  /** Pasted Markdown had pictures (`![…](address)`), which only their addresses came with: they are not in what was pasted. */
  onPicturesLeftOut?: () => void
}

/** How many pictures a slice holds. */
function picturesIn(slice: Slice): number {
  let count = 0
  slice.content.descendants(node => {
    if (node.type.name === N.image) count += 1
  })
  return count
}

/** The plugin; see the file's comment. */
export function smartPastePlugin(options: SmartPasteOptions = {}): Plugin {
  const readText = options.readClipboardText ?? (() => (typeof navigator !== 'undefined' && navigator.clipboard?.readText ? navigator.clipboard.readText() : Promise.reject(new Error('no clipboard'))))
  const delay = options.fallbackDelayMs ?? 60
  // As ProseMirror decides a paste is plain: Shift is held, and the last key is not Insert (Shift+Insert pastes as usual).
  let shift = false
  let lastKey = ''
  // A paste event after Ctrl+Shift+V: the browser pasted itself.
  let pastedSincePlainKey = true
  // The fallback's own paste of the clipboard's text, which is plain
  let pastingPlain = false
  let timer: ReturnType<typeof setTimeout> | undefined
  return new Plugin({
    key: smartPasteKey,
    view: () => ({ destroy: () => clearTimeout(timer) }),
    props: {
      handleDOMEvents: {
        keydown: (view, event) => {
          shift = event.shiftKey || event.key === 'Shift'
          lastKey = event.key
          if (isPlainPasteKey(event) && view.editable) {
            pastedSincePlainKey = false
            clearTimeout(timer)
            timer = setTimeout(() => {
              if (pastedSincePlainKey || view.isDestroyed || !view.editable) return
              pastedSincePlainKey = true
              readText()
                .then(text => {
                  if (!text || view.isDestroyed || !view.editable) return
                  pastingPlain = true
                  try {
                    view.pasteText(text)
                  } finally {
                    pastingPlain = false
                  }
                })
                .catch(() => undefined)
            }, delay)
          }
          return false
        },
        keyup: (_view, event) => {
          if (event.key === 'Shift') shift = false
          return false
        },
        paste: () => {
          pastedSincePlainKey = true
          return false
        },
      },
      handlePaste(view: EditorView, event: ClipboardEvent, plainSlice: Slice) {
        if (!view.editable || pasteIsNotOurs(view.state)) return false
        // paste without formatting: ProseMirror has read the text only; it goes in as it is, paste rules left out
        if (pastingPlain || (shift && lastKey !== 'Insert')) {
          view.dispatch(view.state.tr.replaceSelection(plainSlice).scrollIntoView().setMeta('paste', true))
          return true
        }
        const clipboard = event.clipboardData
        if (!clipboard) return false
        let slice = smartPasteSlice({ types: Array.from(clipboard.types ?? []), getData: type => clipboard.getData(type) }, view.state.schema)
        if (!slice) return false
        const pictures = picturesIn(slice)
        // the page's own transforms of a paste (images taken out) apply as to any paste
        view.someProp('transformPasted', f => {
          slice = f(slice!, view, false)
        })
        view.dispatch(pasteTransaction(view.state, slice).scrollIntoView().setMeta('paste', true))
        if (picturesIn(slice) < pictures) options.onPicturesLeftOut?.()
        return true
      },
    },
  })
}
