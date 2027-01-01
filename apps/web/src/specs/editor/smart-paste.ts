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
 * - **A section or items pasted in an item of a list** come beside the item, not in it (`pasteBesideItem`), whichever of
 *   these they were.
 * - **HTML of a page or a document** keeps its own formatting; what the schema has no mark for (raised and lowered
 *   text, a task list's boxes) and what is no list to a browser (Word's) is put right first (`pasted-page.ts`: what nobody
 *   saw, joined cells, the pages of Word on the web, Confluence and Slack; `pasted-html.ts`: the rest).
 * - **Plain text of a PDF or a mail** has its broken sentences joined and its bullets read (`pasted-lines.ts`), and lines
 *   pasted in an item of a list are its next items.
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
import { blocksOfPastedMarkdown, deleteAcrossTasks, N } from '@nexgile/spec-editor'
import { Fragment, Slice, type Node as ProseMirrorNode, type ResolvedPos, type Schema } from '@tiptap/pm/model'
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { isInTable } from '@tiptap/pm/tables'
import type { EditorView } from '@tiptap/pm/view'
import { isSuggesting } from '../suggestions/suggest-remote'
import { codeFromClipboard, type ClipboardCode, type ClipboardLike } from './pasted-code'
import { clipboardOf, OUR_PAGE } from './our-page'
import { readablePaste } from './pasted-html'
import { readableLines } from './pasted-lines'
import { tidyPage } from './pasted-page'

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
  if (isSuggesting(state)) return true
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
  const text = readableLines(clipboard.getData('text/plain'))
  return looksLikeMarkdown(text) ? markdownSlice(text, schema) : null
}

/**
 * Reads what is pasted before every other plugin does (`pasted-page.ts`, `pasted-html.ts`, `pasted-lines.ts`): a box
 * drawn as a picture is not a picture to upload. It works for each paste: in Suggesting, in a table and in a block of
 * code too. A part of a document of ours is read as the editor wrote it (`copy-out.ts`). `onHiddenLeftOut`: the program
 * had text there that it hides, which stays out.
 */
export function pastedHtmlPlugin(onHiddenLeftOut?: () => void): Plugin {
  // of the paste that is read now: ProseMirror hands over the page only
  let ours = { page: '', html: '' }
  return new Plugin({
    key: new PluginKey('specPastedHtml'),
    props: {
      handleDOMEvents: {
        paste(_view, { clipboardData }) {
          ours = { page: clipboardData?.getData('text/html') ?? '', html: clipboardData?.getData(OUR_PAGE) ?? '' }
          return false
        },
      },
      transformPastedHTML(html, view) {
        if (ours.html && html === ours.page) return ours.html
        const page = tidyPage(html, placeOf(view.state))
        if (page.leftOut) onHiddenLeftOut?.()
        return readablePaste(page.html)
      },
      // `plain`: with Ctrl+Shift+V, or in code
      transformPastedText: (text, plain) => (plain ? text : readableLines(text)),
    },
  })
}

const LISTS: ReadonlySet<string> = new Set([N.bulletList, N.orderedList])

/** The depths of the lists whose items hold the caret's text, outermost first. */
function listsAround($caret: ResolvedPos): number[] {
  const depths: number[] = []
  for (let depth = $caret.depth - 2; depth > 0; depth -= 2) {
    if (!LISTS.has($caret.node(depth).type.name) || $caret.node(depth + 1).type.name !== N.listItem) break
    depths.unshift(depth)
  }
  return depths
}

/** Where the caret is, as far as a pasted column asks: in a list of this kind, in a table, or null. */
function placeOf(state: EditorState): 'ul' | 'ol' | 'table' | null {
  if (isInTable(state)) return 'table'
  if (isSuggesting(state)) return null
  const { $from } = state.selection
  const list = listsAround($from).at(-1)
  return list === undefined ? null : $from.node(list).type.name === N.orderedList ? 'ol' : 'ul'
}

/**
 * The blocks of a page or an office document are whole: a heading, a list or a table at its edge does not run into the text around the caret,
 * only a paragraph does (as with pasted Markdown). A single block pastes as the browser gives it (some words of a heading are words), and so
 * does what an editor like this one copied, which says itself where its blocks are cut.
 */
function wholeBlocks(slice: Slice, html: string): Slice {
  const { content } = slice
  if (html.includes('data-pm-slice') || content.childCount === 0) return slice
  if (content.childCount === 1 && !(LISTS.has(content.firstChild!.type.name) && content.firstChild!.childCount > 1)) return slice
  const blocks: ProseMirrorNode[] = []
  content.forEach(block => blocks.push(block))
  if (blocks.some(block => !block.isBlock)) return slice
  const whole = pasteSlice(blocks)
  try {
    for (const block of blocks) block.check()
  } catch {
    return slice
  }
  return whole.openStart === slice.openStart && whole.openEnd === slice.openEnd ? slice : whole
}

/** Lines of plain text as items of the list the caret is in, or null: one line, a text with paragraphs, or no list there. */
function itemsOfLines(state: EditorState, text: string, slice: Slice): Slice | null {
  const { $from } = state.selection
  const list = listsAround($from).at(-1)
  if (list === undefined || /\S[ \t]*\n[ \t]*\n\s*\S/.test(text.replace(/\r\n?/g, '\n'))) return null
  const lines: ProseMirrorNode[] = []
  slice.content.forEach(block => {
    if (block.content.size > 0) lines.push(block)
  })
  if (lines.length < 2 || lines.some(line => line.type.name !== N.paragraph)) return null
  const item = state.schema.nodes[N.listItem]!
  return new Slice(Fragment.from($from.node(list).type.create(null, lines.map(line => item.create(null, line)))), 0, 0)
}

/**
 * Puts `blocks` beside the node at `depth` (a list, or an item of one) that the caret is in: behind it from the end of
 * its text, before it from the start, else between its two halves. Behind the text of an item that goes on below (a
 * list of its own), they come after the whole item. An item that holds nothing gives its place. The caret comes behind
 * the last text put in. False, and nothing changed, when they cannot stand there.
 */
function insertBeside(tr: Transaction, depth: number, blocks: Fragment): boolean {
  const { $from } = tr.selection
  const cut = $from.parentOffset > 0 && $from.parentOffset < $from.parent.content.size
  // half an item of a list inside another has no place outside the outer one
  if (cut && depth < $from.depth - 2) return false
  const index = $from.index(depth - 1)
  if (!$from.node(depth - 1).canReplace(index, index, blocks)) return false
  const emptyItem = $from.parent.content.size === 0 && $from.node(-1).childCount === 1 ? $from.before(-1) : null
  let at = $from.pos
  for (let $at = $from; $at.depth >= depth; $at = tr.doc.resolve(at)) {
    const { parent, parentOffset } = $at
    if (parentOffset === parent.content.size || (parent.type.name === N.listItem && parentOffset > 0 && !cut)) at = $at.after()
    else if (parentOffset === 0) at = $at.before()
    else {
      tr.split(at)
      at += 1
    }
  }
  tr.insert(at, blocks)
  const end = at + blocks.size
  tr.setSelection(Selection.near(tr.doc.resolve(end), -1))
  // the rest of a list that was cut goes on with a pasted one of its kind
  const $end = tr.doc.resolve(end)
  if ($end.nodeBefore && $end.nodeBefore.type === $end.nodeAfter?.type && LISTS.has($end.nodeBefore.type.name)) tr.join(end)
  if (emptyItem !== null) {
    const $empty = tr.doc.resolve(emptyItem)
    if ($empty.parent.childCount === 1) tr.delete($empty.before(), $empty.after())
    else tr.delete(emptyItem, emptyItem + $empty.nodeAfter!.nodeSize)
  }
  return true
}

/**
 * Blocks pasted in an item of a list that are no part of the item, where ProseMirror would put them in it:
 *
 * - **a section** (a heading, and what is under it) comes after the list, or between its halves. In the item it was no
 *   section: a requirement pasted behind the last criterion of another did not count as one, and neither did its criteria.
 *   So does a block that no item can hold, such as a table, with what is under it;
 * - **items of a list of the same kind** come after the item, as items of its list, not as a list inside it.
 *
 * The first block of a slice that is open there (text copied from the middle of a page) joins the text the caret is in,
 * as anywhere. So does the text behind the caret with the last block, where that one is open and more than the section was
 * pasted; else it comes below it. Null when the paste is neither.
 */
export function pasteBesideItem(state: EditorState, slice: Slice): Transaction | null {
  const tr = state.tr
  if (!state.selection.empty) tr.deleteSelection()
  const { $from } = tr.selection
  const list = listsAround($from).at(-1)
  if (list === undefined) return null
  const blocks: ProseMirrorNode[] = []
  slice.content.forEach(block => blocks.push(block))
  const joins = slice.openStart > 0 && $from.parent.content.size > 0
  const inItem = $from.node(list + 1).type.contentMatch.matchType($from.parent.type)
  const section = blocks.findIndex((block, i) => (block.type.name === N.heading || !inItem?.matchType(block.type)) && !(i === 0 && joins))
  const above = section < 0 ? blocks : blocks.slice(0, section)
  const items = slice.openStart === 0 && above.length === 1 && above[0]!.type === $from.node(list).type ? above[0]!.content : null
  if (section < 0 && !items) return null
  // what stands behind the caret comes behind all of it: beside the lists above the section it would stand before the section
  const rest = section > 0 ? $from.parent.content.cut($from.parentOffset) : Fragment.empty
  const below = rest.size > 0 ? $from.node(-1).content.cut($from.after() - $from.start(-1)) : Fragment.empty
  if (rest.size > 0) tr.delete($from.after(), $from.end(-1)).delete($from.pos, $from.end())
  if (items) {
    if (!insertBeside(tr, list + 1, items)) return null
  } else if (above.length > 0) {
    tr.replaceSelection(new Slice(Fragment.fromArray(above), slice.openStart, above.at(-1)!.type.name === N.paragraph ? 1 : 0))
  }
  if (section < 0) return tr
  const outer = listsAround(tr.selection.$from)[0]
  if (outer === undefined || !insertBeside(tr, outer, Fragment.fromArray(blocks.slice(section)))) return null
  return rest.size > 0 ? putBehind(tr, rest, below, slice.openEnd > 0) : tr
}

/**
 * Puts `rest`, the second half of a text, behind what was just pasted: in its last text (`joins`), else in a paragraph under it; and under that the
 * blocks that stood below it in its item. The caret stays before it.
 */
function putBehind(tr: Transaction, rest: Fragment, below: Fragment, joins: boolean): Transaction {
  const { $from, from } = tr.selection
  const { parent } = $from
  const { schema } = tr.doc.type
  if (joins && parent.isTextblock) {
    const words = parent.type.spec.code ? schema.text(rest.textBetween(0, rest.size, undefined, ' ')) : null
    tr.insert(from, words ?? Fragment.fromArray(rest.content.map(node => node.mark(parent.type.allowedMarks(node.marks)))))
  } else tr.insert($from.after(1), schema.nodes[N.paragraph]!.create(null, rest))
  if (below.size > 0) {
    const $text = tr.doc.resolve(joins ? from : $from.after(1) + 1)
    const index = $text.index(-1) + 1
    tr.insert($text.node(-1).canReplace(index, index, below) ? $text.after() : $text.after(1), below)
  }
  return tr.setSelection(TextSelection.create(tr.doc, from))
}

/** The lines of a plan below its line `index` that belong to the same task: its requirements and details, up to the next task. */
function linesBelow(plan: ProseMirrorNode, index: number): ProseMirrorNode[] {
  const lines: ProseMirrorNode[] = []
  for (let i = index + 1; i < plan.childCount && plan.child(i).type.name !== N.specTaskItem; i += 1) lines.push(plan.child(i))
  return lines
}

const lineOfPlan = (line: ProseMirrorNode): string => `${line.type.name} ${line.attrs.key ?? ''} ${line.attrs.value ?? ''} ${line.textContent}`

/**
 * Tasks pasted in a plan. What stands below a task (its requirements, its details) stays with it: behind the pasted tasks it became the last
 * one's, so a task had the requirements of another. Whole tasks (Markdown) stand beside the task the caret is in, before it from the start of
 * its text; a task that holds nothing gives its place. Tasks copied from their text on join the text at the caret, as anywhere; a line that the
 * first of them brings along is not there twice, so a plan that was cut and pasted back is what it was. Where the caret is in the middle of a text,
 * its second half comes behind what was pasted, and what stands below goes with it; so it does when no other task comes with the first. Null when
 * the paste is another one.
 */
export function pasteInPlan(state: EditorState, slice: Slice): Transaction | null {
  const { $from, $to, from, to, empty } = state.selection
  const pasted = slice.content.childCount === 1 ? slice.content.firstChild! : null
  const isTask = $from.parent.type.name === N.specTaskItem
  if (pasted?.type.name !== N.specTaskList || $from.depth === 0 || $from.node(-1).type.name !== N.specTaskList) return null
  const isWhole = slice.openStart === 0
  if (isWhole ? !isTask && $from.parent.type.name !== N.specListLine : !isTask || pasted.childCount < 2) return null
  const tr = state.tr
  if (!empty) {
    const caret = $from.sameParent($to) ? from : deleteAcrossTasks(tr, from, to)
    if (caret === null) return null
    if ($from.sameParent($to)) tr.delete(from, to)
    tr.setSelection(TextSelection.create(tr.doc, caret))
  }
  const { $from: $at } = tr.selection
  const own = linesBelow($at.node(-1), $at.index(-1))
  const behind = $at.after() + Fragment.fromArray(own).size
  const line = $at.before()
  if (isWhole && !(isTask && $at.parent.content.size === 0)) {
    const place = isTask && $at.parentOffset === 0 ? line : behind
    tr.insert(place, pasted.content)
    return tr.setSelection(Selection.near(tr.doc.resolve(place + pasted.content.size), -1))
  }
  if (own.length === 0 && !isWhole) return null
  const brought = linesBelow(pasted, 0)
  if (!isWhole && ($at.parentOffset < $at.parent.content.size || brought.length === pasted.childCount - 1)) {
    const said = brought.map(lineOfPlan)
    return tr.replaceWith($at.after(), behind, own.filter(one => !said.includes(lineOfPlan(one)))).replaceSelection(slice)
  }
  tr.delete($at.after(), behind)
  if (isWhole) tr.replaceWith(line, $at.after(), pasted.content).setSelection(Selection.near(tr.doc.resolve(line + pasted.content.size), -1))
  else tr.replaceSelection(slice)
  const $task = tr.doc.resolve(line)
  const said = linesBelow($task.parent, $task.index()).map(lineOfPlan)
  return tr.insert(line + $task.nodeAfter!.nodeSize, own.filter(one => !said.includes(lineOfPlan(one))))
}

/**
 * Tasks pasted in a quote come behind it, or between its halves: no quote holds tasks in Markdown, where their boxes and numbers were words. The
 * text of the first one, copied from its middle on, joins the quote; what stood behind the caret joins the last one, as anywhere. Null when the
 * paste is another one.
 */
export function pasteTasksInQuote(state: EditorState, slice: Slice): Transaction | null {
  const tr = state.tr
  if (!state.selection.empty) tr.deleteSelection()
  const { $from } = tr.selection
  const blocks: ProseMirrorNode[] = []
  slice.content.forEach(block => blocks.push(block))
  const first = blocks.findIndex(block => block.type.name === N.specTaskList)
  if (first < 0 || $from.depth < 2 || $from.node(1).type.name !== N.blockquote) return null
  const rest = slice.openEnd > 0 ? $from.parent.content.cut($from.parentOffset) : Fragment.empty
  if (rest.size > 0) tr.delete($from.pos, $from.end())
  const joins = first === 0 && slice.openStart > 0
  const behind = blocks.slice(first)
  if (first > 0) tr.replaceSelection(new Slice(Fragment.fromArray(blocks.slice(0, first)), slice.openStart, blocks[first - 1]!.type.name === N.paragraph ? 1 : 0))
  else if (joins) {
    const [plan, text] = [behind[0]!, behind[0]!.firstChild!]
    if (text.isTextblock) tr.insert(tr.selection.from, text.content)
    if (plan.childCount > 1) behind[0] = plan.copy(plan.content.cut(text.nodeSize))
    else behind.shift()
  }
  if (behind.length > 0 && !insertBeside(tr, 1, Fragment.fromArray(behind))) return null
  return rest.size > 0 ? putBehind(tr, rest, Fragment.empty, true) : tr
}

/**
 * The slice in place of the selection. Blocks pasted over a section, from the start of its heading into another block, take the heading's
 * place too: ProseMirror would keep it, empty, above them. A section or items pasted in an item of a list come beside it (`pasteBesideItem`),
 * tasks beside the one the caret is in (`pasteInPlan`), and behind a quote (`pasteTasksInQuote`).
 */
export function pasteTransaction(state: EditorState, slice: Slice): Transaction {
  const { $from, $to } = state.selection
  const beside = pasteInPlan(state, slice) ?? pasteBesideItem(state, slice) ?? pasteTasksInQuote(state, slice)
  if (beside) return beside
  const tr = state.tr.replaceSelection(slice)
  if (slice.openStart === 0 && $from.parent.type.name === N.heading && $from.parentOffset === 0 && !$from.sameParent($to)) {
    const heading = tr.doc.nodeAt($from.before())
    if (heading?.type.name === N.heading && heading.content.size === 0) tr.delete($from.before(), $from.before() + heading.nodeSize)
  }
  return tr
}

/**
 * After a paste: the list the caret is at the end of goes on with the one of its kind directly below it, and so do the lists around it. Read from
 * Markdown they are one. A heading and half a list that were cut and pasted back left two, and the numbers of the criteria began again at 1. An item
 * there that lost its text to the cut, and only holds what stood below it, gives that to the item before it.
 */
export function joinListsBelow(state: EditorState): Transaction | null {
  const { $from } = state.selection
  const tr = state.tr
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const list = $from.node(depth)
    if (!(LISTS.has(list.type.name) || list.type.name === N.specTaskList) || $from.index(depth) < list.childCount - 1) continue
    const end = $from.after(depth)
    const below = state.doc.resolve(end).nodeAfter
    if (below?.type !== list.type || below.attrs.marker !== list.attrs.marker || below.attrs.delimiter !== list.attrs.delimiter) continue
    const between = tr.mapping.map(end) - 1
    tr.join(between + 1)
    const item = below.firstChild!
    if (item.type.name !== N.listItem || item.childCount < 2 || !item.firstChild!.isTextblock || item.firstChild!.content.size > 0) continue
    tr.join(between).delete(between - 1, between - 1 + item.firstChild!.nodeSize)
    const { nodeBefore, nodeAfter } = tr.doc.resolve(between - 1)
    if (nodeBefore && LISTS.has(nodeBefore.type.name) && nodeBefore.type === nodeAfter?.type) tr.join(between - 1)
  }
  return tr.docChanged ? tr : null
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
    appendTransaction: (transactions, _before, state) => (!isSuggesting(state) && transactions.some(tr => tr.docChanged && tr.getMeta('paste') === true) ? joinListsBelow(state) : null),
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
        if (!event.clipboardData) return false
        const clipboard = clipboardOf(event.clipboardData)
        let slice = smartPasteSlice(clipboard, view.state.schema)
        if (!slice) {
          // a page's own formatting: ProseMirror pastes it, but for what does not belong in the item the caret is in
          const html = clipboard.types.includes('text/html') ? clipboard.getData('text/html') : ''
          const whole = html.trim() ? wholeBlocks(plainSlice, html) : (itemsOfLines(view.state, clipboard.getData('text/plain'), plainSlice) ?? plainSlice)
          const tr = whole === plainSlice ? (pasteInPlan(view.state, plainSlice) ?? pasteBesideItem(view.state, plainSlice)) : pasteTransaction(view.state, whole)
          if (tr) view.dispatch(tr.scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'))
          return tr !== null
        }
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
