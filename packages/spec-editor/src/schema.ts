/**
 * The editor schema of a spec document: StarterKit's nodes and marks with the attributes Markdown
 * needs to come back as written, and the spec nodes (task lists, meta lines, fenced code, raw blocks,
 * front matter). The server (SPC-02) and the browser (SPC-03) build their schema from the same
 * {@link specEditorExtensions}, so a document one of them accepts the other accepts.
 */

import { type AnyExtension, Extension, getSchema, InputRule, Mark, markInputRule, mergeAttributes, Node, PasteRule, textblockTypeInputRule } from '@tiptap/core'
import Code from '@tiptap/extension-code'
import Image from '@tiptap/extension-image'
import Link from '@tiptap/extension-link'
import { DOMParser as PMDOMParser, Fragment, type Node as ProseMirrorNode, type Schema } from '@tiptap/pm/model'
import StarterKit from '@tiptap/starter-kit'
import { kindHasFrontMatter, kindIsSource, type SpecDocumentKind } from './kinds.ts'
import { isSafeHref, isSafeImageSrc } from './links.ts'
import { BLOCK_SUGGESTION_NODES, N, NODE_ATTRS, SOURCED_NODES, TASK_STATES } from './nodes.ts'
import { codeOfPre, languageOfPre, type PreElement } from './pasted-code.ts'
import { isTableAlign } from './tables.ts'

/** Attributes the Markdown keeps but the page never shows: not rendered to HTML, not copied to a split-off node. */
const hidden = (value: unknown) => ({ default: value, rendered: false, keepOnSplit: false })
/**
 * An attribute shown on the page as `data-<name>`, and read back from it with `read` (a copy or a cut in the editor is
 * HTML until it is pasted: a task keeps its box and its number). What `read` does not take, as in HTML from elsewhere,
 * is the default.
 */
const shown = (name: string, value: unknown, read: (written: string) => unknown) => ({
  default: value,
  keepOnSplit: false,
  renderHTML: (attrs: Record<string, unknown>) => (attrs[name] === null || attrs[name] === undefined ? {} : { [`data-${name.toLowerCase()}`]: String(attrs[name]) }),
  parseHTML: (el: unknown) => {
    const written = (el as PreElement).getAttribute?.(`data-${name.toLowerCase()}`)
    return written === null || written === undefined ? value : (read(written) ?? value)
  },
})
/** Text of one line that `pattern` matches whole, for `shown`. */
const text = (pattern: RegExp) => (written: string) => (pattern.test(written) ? written : undefined)
const INDENT = text(/^[ \t]{0,40}$/)

/** The source attributes on every sourced node, and the Markdown style attributes of StarterKit's nodes and marks. */
const SpecAttributes = Extension.create({
  name: 'specAttributes',
  addGlobalAttributes() {
    return [
      { types: [...SOURCED_NODES], attributes: { src: hidden(null), srcHash: hidden(null), gap: hidden(null), srcNext: hidden(null) } },
      { types: [N.heading], attributes: { setext: hidden(false) } },
      // A whole-block suggestion (SPC-04 marks on a block's text, plus this on the block): drawn as data attributes and
      // never read from HTML, so a paste cannot hide a block from the Markdown.
      {
        types: [...BLOCK_SUGGESTION_NODES, N.specTableRow],
        attributes: {
          suggestion: {
            default: null,
            keepOnSplit: false,
            renderHTML: (attrs: Record<string, unknown>) => {
              const s = typeof attrs.suggestion === 'string' ? /^(insert|delete):(.+)$/.exec(attrs.suggestion) : null
              return s ? { 'data-suggestion-block': s[1], 'data-suggestion-id': s[2] } : {}
            },
            parseHTML: () => null,
          },
        },
      },
      { types: [N.bulletList], attributes: { marker: hidden('-'), tight: hidden(true) } },
      { types: [N.orderedList], attributes: { delimiter: hidden('.'), tight: hidden(true) } },
      // An ordered list item's number as written (the grammar's criterion ids are what is written); null for a new item, which takes the next one.
      { types: [N.listItem], attributes: { number: hidden(null) } },
      { types: [N.hardBreak], attributes: { marker: hidden('\\') } },
      { types: [N.bold], attributes: { delim: hidden('**') } },
      { types: [N.italic], attributes: { delim: hidden('_') } },
    ]
  },
})

/** Blocks that stand at the top level of a document only (EDT-3's embeds: their Markdown is read there only). */
const TOP_LEVEL_GROUP = 'topLevelBlock'

/**
 * DSI-1: the text of an API contract. One block of code: Enter and Tab are characters, a paste is plain text, and the
 * only marks are those of suggestions, so that a proposed change stands in the text as in any other document.
 */
const SpecSource = Node.create({
  name: N.specSource,
  content: 'text*',
  marks: `${N.suggestionInsert} ${N.suggestionDelete}`,
  code: true,
  defining: true,
  isolating: true,
  addAttributes() {
    return Object.fromEntries(Object.entries(NODE_ATTRS[N.specSource]!).map(([name, value]) => [name, hidden(value)]))
  },
  parseHTML: () => [{ tag: 'pre', preserveWhitespace: 'full' as const }],
  renderHTML: ({ HTMLAttributes }) => ['pre', mergeAttributes(HTMLAttributes, { class: 'spec-source', dir: 'ltr' }), 0],
})

/** The text node of a contract's schema: StarterKit brings it to every other kind. */
const PlainText = Node.create({ name: N.text, group: 'inline' })

function documentNode(kind: SpecDocumentKind) {
  return Node.create({
    name: N.doc,
    topNode: true,
    content: kindIsSource(kind) ? N.specSource : kindHasFrontMatter(kind) ? `${N.frontMatter}? (block | ${TOP_LEVEL_GROUP})+` : `(block | ${TOP_LEVEL_GROUP})+`,
  })
}

/** Code spans may sit inside bold, italic, strike and links (TipTap's Code excludes every other mark). */
const SpecCode = Code.extend({ excludes: '', addPasteRules: () => [] })

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    specHighlight: {
      /** Highlights the selected text, or removes the highlight (EDT-5). */
      toggleHighlight: () => ReturnType
    }
  }
}

/**
 * `==text==` just typed, at the end of the text before the caret: the input rule that highlights it. The text neither
 * starts nor ends with a space, as the codec reads it (`== two ==` stays text).
 */
export const HIGHLIGHT_INPUT = /(?:^|\s)(==([^=\s](?:[^=]*[^=\s])?)==)$/

const between = (mark: string, not: string): RegExp => new RegExp(`(?:^|\\s)(${mark}([^${not}\\s](?:[^${not}]*[^${not}\\s])?)${mark})$`)

/**
 * What typed Markdown makes bold, italic or struck out: marks that touch the words, as in Markdown and as the codec reads
 * them. TipTap's own rules take a space beside a mark too, and "5 * 3 = 15 and 4 * 2 = 8" lost both its stars.
 */
export const TYPED_MARKS: Readonly<Record<string, readonly RegExp[]>> = {
  [N.bold]: [between('\\*\\*', '*'), between('__', '_')],
  [N.italic]: [between('\\*', '*'), between('_', '_')],
  [N.strike]: [between('~~', '~')],
}

/**
 * StarterKit with those rules. Its marks read nothing in a paste: Markdown as plain text is the smart paste's to read, and
 * in the HTML of a page stars and underscores are text (`__init__`, a sum).
 */
const SpecStarterKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) => {
      const rules = TYPED_MARKS[extension.name]
      if (!rules || !(extension instanceof Mark)) return extension
      return extension.extend({
        addInputRules() {
          return rules.map((find) => markInputRule({ find, type: this.type }))
        },
        addPasteRules: () => [],
      })
    })
  },
})

/**
 * A text highlight (EDT-5), drawn as `<mark>` and written `==text==` (the inline codec reads `==` like `~~`: a run of
 * exactly two that flanks the text). Mod+Shift+H toggles it; typing `==text==` makes one.
 */
const SpecHighlight = Mark.create({
  name: N.highlight,
  excludes: '',
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: ({ HTMLAttributes }) => ['mark', mergeAttributes(HTMLAttributes, { class: 'spec-highlight' }), 0],
  addCommands() {
    return { toggleHighlight: () => ({ commands }) => commands.toggleMark(this.name) }
  },
  addKeyboardShortcuts() {
    return { 'Mod-Shift-h': () => this.editor.commands.toggleHighlight() }
  },
  addInputRules() {
    return [markInputRule({ find: HIGHLIGHT_INPUT, type: this.type })]
  },
})

/**
 * Whether an address in pasted text becomes a link: one with its scheme, `www.` or an email address. A name with a dot
 * is a file more often than a site in these documents: `README.md`, `ThingUpdater.java` and `main.rs` stay text.
 */
export const isPastedAddress = (text: string): boolean => /^(?:[a-z][a-z0-9+.-]*:|www\.)/i.test(text) || /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(text)

/**
 * What ends an address in pasted text though no space stands there: the signs around it in code, JSON, HTML and a sentence, and a comma before the
 * next address. Without it `{"url":"https://a.test","name":"x"}` became a link that leads to `https://a.test","name":"x`.
 */
const AFTER_ADDRESS = /["<>`\u2018-\u201f\u00ab\u00bb\u2039\u203a\u3001\u3002\u3008-\u3011\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f]|(?<![\p{L}\p{N}])'|'(?![\p{L}\p{N}])|[,;](?=https?:\/\/|www\.|[^\s@,;/]+@)/giu

/** The same text, as long as it was, with a space for each of those signs. */
export const addressesApart = (text: string): string => text.replace(AFTER_ADDRESS, ' ')

/**
 * `[text](address)` just typed, at the end of the text before the caret: the input rule that makes it a link. The address
 * has no space, and its parentheses are in pairs, as in Markdown (`…/Pause_(contract)`); `![…](…)` is an image and stays text.
 */
export const LINK_INPUT = /(?<![!\\])\[([^[\]]*[^[\]\s][^[\]]*)\]\(((?:[^\s()<>]|\([^\s()<>]*\))+)\)$/

/** A link whose href is not safe (`javascript:`, `data:` …) is kept and written back, but drawn as text, never as `<a>`. */
const SpecLink = Link.extend({
  addInputRules() {
    return [
      new InputRule({
        find: LINK_INPUT,
        handler: ({ state, range, match }) => {
          const href = match[2] ?? ''
          if (!isSafeHref(href)) return null
          const { tr } = state
          // the last `)` is not in the document yet when it is typed on a keyboard; a composed one is
          const typed = match[0].length - (range.to - range.from)
          const labelEnd = range.to - (href.length + ']('.length + 1 - typed)
          // the words keep what they have (bold, code): only what stood around them goes
          tr.delete(labelEnd, range.to).delete(range.from, range.from + 1)
          tr.addMark(range.from, labelEnd - 1, this.type.create({ href }))
          tr.removeStoredMark(this.type)
        },
      }),
    ]
  },
  addPasteRules() {
    return (this.parent?.() ?? []).map(({ find, handler }) => new PasteRule({ find: typeof find === 'function' ? (text, event) => find(addressesApart(text), event) : find, handler }))
  },
  renderHTML({ HTMLAttributes }) {
    const href = typeof HTMLAttributes.href === 'string' ? HTMLAttributes.href : ''
    if (!isSafeHref(href)) return ['span', { class: 'spec-link-unsafe', 'data-href': href }, 0]
    return ['a', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes), 0]
  },
}).configure({ openOnClick: false, autolink: false, linkOnPaste: false, isAllowedUri: (url) => isSafeHref(url), shouldAutoLink: isPastedAddress })

/** An image draws only from `https:` and this project's attachments; any other source is shown as its alt text. */
const SpecImage = Image.extend({
  renderHTML({ HTMLAttributes }) {
    const src = typeof HTMLAttributes.src === 'string' ? HTMLAttributes.src : ''
    if (!isSafeImageSrc(src)) {
      return ['span', { class: 'spec-image-blocked', 'data-src': src, title: HTMLAttributes.title ?? null }, String(HTMLAttributes.alt ?? '')]
    }
    return ['img', mergeAttributes(this.options.HTMLAttributes, HTMLAttributes)]
  },
}).configure({ inline: true, allowBase64: false })

/** Before StarterKit's rules for `<ul>` and `<li>` (50), which would read a task list as a bullet list. */
const BEFORE_LISTS = 60

const SpecTaskList = Node.create({
  name: N.specTaskList,
  group: 'block',
  content: `(${N.specTaskItem} | ${N.specMetaLine} | ${N.specListLine} | ${N.specCodeBlock})+`,
  parseHTML: () => [{ tag: 'ul[data-type="spec-task-list"]', priority: BEFORE_LISTS }],
  renderHTML: ({ HTMLAttributes }) => ['ul', mergeAttributes(HTMLAttributes, { 'data-type': 'spec-task-list' }), 0],
})

const SpecTaskItem = Node.create({
  name: N.specTaskItem,
  content: 'inline*',
  defining: true,
  addAttributes() {
    return {
      state: shown('state', ' ', (written) => (TASK_STATES as readonly string[]).find((state) => state === written)),
      optional: shown('optional', false, (written) => written === 'true'),
      id: shown('id', null, text(/^\d{1,9}(?:\.\d{1,9}){0,9}$/)),
      // Whether a dot follows the id as written; null (a new task) writes `N.` and `N.M` as TASKS_PROMPT_GUIDE does.
      idDot: hidden(null),
      marker: hidden('-'),
      indent: shown('indent', '', INDENT),
    }
  },
  parseHTML: () => [{ tag: 'li[data-type="spec-task"]', priority: BEFORE_LISTS }],
  renderHTML: ({ HTMLAttributes }) => ['li', mergeAttributes(HTMLAttributes, { 'data-type': 'spec-task' }), 0],
})

const SpecMetaLine = Node.create({
  name: N.specMetaLine,
  atom: true,
  selectable: true,
  addAttributes() {
    return { key: shown('key', '', text(/^[A-Za-z][A-Za-z0-9 -]{0,39}$/)), value: shown('value', '', text(/^[^\r\n]*$/)), bullet: hidden('-'), indent: shown('indent', '', INDENT) }
  },
  parseHTML: () => [{ tag: 'li[data-type="spec-meta"]', priority: BEFORE_LISTS }],
  renderHTML: ({ node, HTMLAttributes }) => [
    'li',
    mergeAttributes(HTMLAttributes, { 'data-type': 'spec-meta' }),
    `${String(node.attrs.key)}: ${String(node.attrs.value)}`,
  ],
})

const SpecListLine = Node.create({
  name: N.specListLine,
  content: 'inline*',
  addAttributes() {
    return { marker: shown('marker', '-', text(/^(?:[-*+]|\d{1,9}[.)])$/)), indent: shown('indent', '', INDENT) }
  },
  parseHTML: () => [{ tag: 'li[data-type="spec-line"]', priority: BEFORE_LISTS }],
  renderHTML: ({ HTMLAttributes }) => ['li', mergeAttributes(HTMLAttributes, { 'data-type': 'spec-line' }), 0],
})

/** The start of a code block as it is typed: three backticks (or tildes), the language, then a space or Enter. */
export const CODE_INPUT = /^```([\w+#.-]{1,40})?[\s\n]$/
export const TILDE_CODE_INPUT = /^~~~([\w+#.-]{1,40})?[\s\n]$/

/** A fenced code block (Mermaid among them), its fence and info string as written. */
const SpecCodeBlock = Node.create({
  name: N.specCodeBlock,
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  addAttributes() {
    // the language of a block copied in the editor, or the one the classes of a page's `<pre>` name
    const info = { ...shown('info', '', String), parseHTML: (el: unknown) => (el as PreElement).getAttribute?.('data-info') ?? languageOfPre(el as PreElement) }
    return { fence: hidden('```'), info, indent: hidden(''), closed: hidden(true) }
  },
  parseHTML: () => [
    { tag: 'pre[data-type="spec-code"]', preserveWhitespace: 'full' },
    // the code of a page (EDT-5), after every rule of the schema's own `<pre>`
    {
      tag: 'pre',
      priority: 10,
      preserveWhitespace: 'full',
      getContent: (el, schema) => {
        const code = codeOfPre(el as unknown as PreElement)
        return code ? Fragment.from(schema.text(code)) : Fragment.empty
      },
    },
  ],
  renderHTML: ({ HTMLAttributes }) => ['pre', mergeAttributes(HTMLAttributes, { 'data-type': 'spec-code' }), ['code', 0]],
  // three backticks or tildes, a language if any, and a space or Enter: a paragraph that holds only that becomes a block
  addInputRules() {
    return [CODE_INPUT, TILDE_CODE_INPUT].map((find, i) => textblockTypeInputRule({ find, type: this.type, getAttributes: (match) => ({ info: match[1] ?? '', fence: i === 0 ? '```' : '~~~' }) }))
  },
})

/**
 * EDT-3: a prototype or a video of the document's attachments, a block of its own (`embeds.ts`). The page draws it
 * (the web app: an isolated frame or the browser's player, for this project's attachments only); this rendering is
 * the label as text. Read back from HTML by its two attributes, so a cut and paste in the editor moves it. It stands at
 * the top level only, as its Markdown is read there only.
 */
const SpecEmbed = Node.create({
  name: N.specEmbed,
  // never inside a list or a quote, where its line would read as a paragraph
  group: TOP_LEVEL_GROUP,
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      href: { default: '', keepOnSplit: false, renderHTML: (attrs: Record<string, unknown>) => ({ 'data-href': String(attrs.href ?? '') }), parseHTML: (el: { getAttribute(name: string): string | null }) => el.getAttribute('data-href') ?? '' },
      label: { default: '', keepOnSplit: false, renderHTML: (attrs: Record<string, unknown>) => ({ 'data-label': String(attrs.label ?? '') }), parseHTML: (el: { getAttribute(name: string): string | null }) => el.getAttribute('data-label') ?? '' },
    }
  },
  parseHTML: () => [{ tag: 'div[data-type="spec-embed"][data-href]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-type': 'spec-embed' }), String(node.attrs.label || node.attrs.href || '')],
})

/**
 * EDT-4: a GitHub-flavoured Markdown table (`tables.ts`), the roles prosemirror-tables reads (`tableRole`). A table
 * stands at the top level only, as its Markdown is read there only. Its first row is the header row (`th` cells): the
 * Markdown has no other kind of row.
 */
const TABLE_ROLES: Record<string, string> = {
  [N.specTable]: 'table',
  [N.specTableRow]: 'row',
  [N.specTableHeader]: 'header_cell',
  [N.specTableCell]: 'cell',
}

/** Gives each table node its `tableRole` (TipTap passes no unknown node field to the schema itself). */
const SpecTableRoles = Extension.create({
  name: 'specTableRoles',
  extendNodeSchema(extension) {
    const role = TABLE_ROLES[extension.name]
    return role ? { tableRole: role } : {}
  },
})

/**
 * Blocks whose keys and clicks keep the caret inside: Markdown kept as written and code. Where one ends or starts the
 * document (a new `tasks.md` ends with its instruction, an HTML comment), or stands next to another, the arrow keys and
 * a click beside it put the caret there, as at a table: typing makes a paragraph (`prosemirror-gapcursor`).
 *
 * Between the cells of a row there is no such place. A cell holds text, so ProseMirror would allow one there, and what is
 * typed would become one more cell of that row, and an empty column in all the others.
 */
const SpecGapCursors = Extension.create({
  name: 'specGapCursors',
  extendNodeSchema(extension) {
    if (extension.name === N.specTableRow) return { allowGapCursor: false }
    return extension.name === N.rawBlock || extension.name === N.specCodeBlock ? { createGapCursor: true } : {}
  },
})

const SpecTable = Node.create({
  name: N.specTable,
  group: TOP_LEVEL_GROUP,
  content: `${N.specTableRow}+`,
  isolating: true,
  parseHTML: () => [{ tag: 'table' }],
  renderHTML: ({ HTMLAttributes }) => ['table', mergeAttributes(HTMLAttributes, { 'data-type': 'spec-table' }), ['tbody', 0]],
})

const SpecTableRow = Node.create({
  name: N.specTableRow,
  content: `(${N.specTableHeader} | ${N.specTableCell})+`,
  parseHTML: () => [{ tag: 'tr' }],
  renderHTML: ({ HTMLAttributes }) => ['tr', HTMLAttributes, 0],
})

/** A column's alignment, drawn as `data-align` (the page's style sheet aligns the text; no inline style). */
const cellAlign = {
  default: null,
  keepOnSplit: false,
  renderHTML: (attrs: Record<string, unknown>) => (isTableAlign(attrs.align) ? { 'data-align': attrs.align } : {}),
  parseHTML: (element: { getAttribute(name: string): string | null; style?: { textAlign?: string } }) => {
    const align = element.getAttribute('data-align') ?? element.getAttribute('align') ?? element.style?.textAlign ?? null
    return isTableAlign(align) ? align : null
  },
}

/**
 * The attributes prosemirror-tables' commands read on every cell. Spans are always 1 (GFM has no merged cells; one
 * pasted from HTML is read as 1); `colwidth` is the width a person dragged a column to, kept in the shared document
 * (everyone in it sees it) but not in the Markdown: none is drawn as an attribute, written to the Markdown or hashed.
 */
const cellAttributes = () => ({
  align: cellAlign,
  colspan: { default: 1, rendered: false, keepOnSplit: false, parseHTML: () => 1 },
  rowspan: { default: 1, rendered: false, keepOnSplit: false, parseHTML: () => 1 },
  colwidth: { default: null, rendered: false, keepOnSplit: false, parseHTML: () => null },
})

/**
 * A pasted cell's content as one line of inline content: the paragraphs, lists and line breaks a spreadsheet's or a
 * document's HTML table often wraps a cell's text in become spaces, so the cell (and the row) stays one cell.
 */
function cellContentOf(dom: Parameters<PMDOMParser['parseSlice']>[0], schema: Schema): Fragment {
  const nodes: ProseMirrorNode[] = []
  let space = false
  const add = (node: ProseMirrorNode) => {
    if (space && nodes.length > 0) nodes.push(schema.text(' '))
    space = false
    nodes.push(node)
  }
  const visit = (fragment: Fragment) =>
    fragment.forEach((node) => {
      if (node.isText || node.type.name === N.image) add(node)
      else if (node.type.name === N.hardBreak) space = true
      else if (!node.isLeaf) {
        space = true
        visit(node.content)
        space = true
      }
    })
  visit(PMDOMParser.fromSchema(schema).parseSlice(dom).content)
  return Fragment.fromArray(nodes)
}

function tableCell(name: string, tag: 'th' | 'td') {
  return Node.create({
    name,
    // inline content on one line: never a line break, which the Markdown of a cell cannot hold
    content: `(${N.text} | ${N.image})*`,
    isolating: true,
    addAttributes: cellAttributes,
    parseHTML: () => [{ tag, getContent: (dom, schema) => cellContentOf(dom, schema) }],
    renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
  })
}

/** Markdown the schema does not model, as text: drawn as monospace text, never as HTML. */
const RawBlock = Node.create({
  name: N.rawBlock,
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  parseHTML: () => [{ tag: 'pre[data-type="raw-block"]', preserveWhitespace: 'full' }],
  renderHTML: ({ HTMLAttributes }) => ['pre', mergeAttributes(HTMLAttributes, { 'data-type': 'raw-block' }), ['code', 0]],
})

/** YAML front matter of steering and product documents, and the language of a requirements document (LNG-3), as text. */
const FrontMatter = Node.create({
  name: N.frontMatter,
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  parseHTML: () => [{ tag: 'pre[data-type="front-matter"]', preserveWhitespace: 'full' }],
  renderHTML: ({ HTMLAttributes }) => ['pre', mergeAttributes(HTMLAttributes, { 'data-type': 'front-matter' }), ['code', 0]],
})

/**
 * A suggestion's mark (SPC-04), drawn as `<ins>` or `<del>` with `data-suggestion-id`. It is never read from HTML: a
 * copy of marked text pastes as plain text, so a paste cannot add marks of a suggestion that has no record, or hide
 * its text from the Markdown.
 */
function suggestionMark(name: string, tag: 'ins' | 'del') {
  return Mark.create({
    name,
    inclusive: false,
    excludes: '',
    addAttributes() {
      return {
        suggestionId: {
          default: null,
          keepOnSplit: false,
          renderHTML: (attrs: Record<string, unknown>) => (typeof attrs.suggestionId === 'string' ? { 'data-suggestion-id': attrs.suggestionId } : {}),
          parseHTML: () => null,
        },
      }
    },
    parseHTML: () => [],
    renderHTML: ({ HTMLAttributes }) => [tag, HTMLAttributes, 0],
  })
}

/**
 * Ctrl+Z right after typed Markdown became what it stands for takes it back to the characters that were typed, as
 * Backspace does. The undo of the shared document knows nothing of an input rule: it took the whole run of typing away,
 * the words before the marks too.
 */
const SpecTypedMarkdownUndo = Extension.create({
  name: 'specTypedMarkdownUndo',
  // before the undo of the shared document, which is the key's own: Collaboration has 1000, and of two extensions with one
  // priority the one the page adds later is asked first
  priority: 1100,
  addKeyboardShortcuts() {
    return { 'Mod-z': () => this.editor.isEditable && this.editor.commands.undoInputRule() }
  },
})

/** The extensions of a spec document's editor: the same list on the server and in the browser. */
export function specEditorExtensions(kind: SpecDocumentKind): AnyExtension[] {
  if (kindIsSource(kind)) return [documentNode(kind), PlainText, SpecSource, suggestionMark(N.suggestionInsert, 'ins'), suggestionMark(N.suggestionDelete, 'del')]
  const extensions: AnyExtension[] = [
    documentNode(kind),
    SpecStarterKit.configure({
      document: false,
      codeBlock: false,
      code: false,
      link: false,
      underline: false,
      // Collaboration brings its own undo (SPC-03); a trailing empty paragraph is the editor's business, not the document's.
      undoRedo: false,
      trailingNode: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
    }),
    SpecCode,
    SpecLink,
    SpecImage,
    SpecTaskList,
    SpecTaskItem,
    SpecMetaLine,
    SpecListLine,
    SpecCodeBlock,
    SpecEmbed,
    SpecTable,
    SpecTableRow,
    tableCell(N.specTableHeader, 'th'),
    tableCell(N.specTableCell, 'td'),
    SpecTableRoles,
    SpecGapCursors,
    RawBlock,
    suggestionMark(N.suggestionInsert, 'ins'),
    suggestionMark(N.suggestionDelete, 'del'),
    // last of the marks, so the ranks of the marks before it (and the order ProseMirror keeps them in) do not change
    SpecHighlight,
    SpecAttributes,
    SpecTypedMarkdownUndo,
  ]
  if (kindHasFrontMatter(kind)) extensions.splice(1, 0, FrontMatter)
  return extensions
}

const schemas = new Map<SpecDocumentKind, Schema>()

/** The ProseMirror schema of a kind (built once). */
export function specSchema(kind: SpecDocumentKind): Schema {
  let schema = schemas.get(kind)
  if (!schema) {
    schema = getSchema(specEditorExtensions(kind))
    schemas.set(kind, schema)
  }
  return schema
}
