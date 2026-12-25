/**
 * Names and attributes of the spec document's nodes and marks: one table that the schema
 * (`schema.ts`), the codec and the CRDT adapter's update check all read, so they cannot disagree.
 */

/** Node and mark names. The StarterKit names are kept (`bold`, `italic`), so TipTap commands work on them. */
export const N = {
  doc: 'doc',
  paragraph: 'paragraph',
  heading: 'heading',
  blockquote: 'blockquote',
  bulletList: 'bulletList',
  orderedList: 'orderedList',
  listItem: 'listItem',
  horizontalRule: 'horizontalRule',
  hardBreak: 'hardBreak',
  text: 'text',
  image: 'image',
  specTaskList: 'specTaskList',
  specTaskItem: 'specTaskItem',
  specMetaLine: 'specMetaLine',
  specListLine: 'specListLine',
  specCodeBlock: 'specCodeBlock',
  specEmbed: 'specEmbed',
  /** EDT-4: a GitHub-flavoured Markdown table, its rows, and its header and body cells (`tables.ts`). */
  specTable: 'specTable',
  specTableRow: 'specTableRow',
  specTableHeader: 'specTableHeader',
  specTableCell: 'specTableCell',
  rawBlock: 'rawBlock',
  frontMatter: 'frontMatter',
  /** DSI-1: the whole text of an API contract (`source-text.ts`). */
  specSource: 'specSource',
  link: 'link',
  bold: 'bold',
  italic: 'italic',
  strike: 'strike',
  /** EDT-5: a text highlight, written `==text==`. */
  highlight: 'highlight',
  code: 'code',
  suggestionInsert: 'suggestionInsert',
  suggestionDelete: 'suggestionDelete',
} as const

export type NodeName = (typeof N)[keyof typeof N]

/** A mark as it appears in the editor's JSON. */
export interface MarkJSON {
  type: string
  attrs?: Record<string, unknown>
}

/** Marks from the outermost to the innermost when written: `[**_x_**](u)`. Suggestion marks are never written. */
export const MARK_ORDER: readonly string[] = [N.link, N.bold, N.italic, N.strike, N.highlight, N.code, N.suggestionInsert, N.suggestionDelete]

/**
 * The attributes that keep a node's Markdown as it was written (the lossless rule, README):
 * - `src`: the node's text as written, without the line ending of its last line;
 * - `srcHash`: the hash of the node's canonical form when `src` was taken (`fingerprint.ts`);
 * - `gap`: what followed the node up to the next node of its container (its line ending and any blank lines),
 *   or, for the last node of the document, the rest of the text;
 * - `srcNext`: the hash of the node that followed it then (`$end` when it was the last one).
 * The serializer writes `src` while the node still hashes to `srcHash`, and `gap` while the pair is unchanged.
 */
export const SOURCE_ATTRS = ['src', 'srcHash', 'gap', 'srcNext'] as const

export type SourceAttr = (typeof SOURCE_ATTRS)[number]

export const END_OF_DOCUMENT = '$end'
/**
 * The `srcHash` (without a `src`) of a list that goes on with the list before it: items a suggestion added at its end.
 * The two are written without a blank line between them, as the one list that they are in the Markdown.
 */
export const GOES_ON = '$goes-on'

/** Nodes that carry the source attributes: every top-level block, every item of a top-level list, every task line. */
export const SOURCED_NODES: readonly string[] = [
  N.paragraph,
  N.heading,
  N.blockquote,
  N.bulletList,
  N.orderedList,
  N.listItem,
  N.horizontalRule,
  N.specTaskList,
  N.specTaskItem,
  N.specMetaLine,
  N.specListLine,
  N.specCodeBlock,
  N.specEmbed,
  N.specTable,
  N.rawBlock,
  N.frontMatter,
]

/**
 * The top-level blocks a whole-block suggestion (SAG-01's agent jobs) can stand on: its `suggestion` attribute is
 * `insert:<id>` or `delete:<id>` (`blockSuggestionOf`). Front matter is never one. A row of a table has the attribute
 * too: a table that gets a row more or less is not suggested anew (`block-changes.ts`).
 */
export const BLOCK_SUGGESTION_NODES: readonly string[] = [
  N.paragraph,
  N.heading,
  N.blockquote,
  N.bulletList,
  N.orderedList,
  N.horizontalRule,
  N.specTaskList,
  N.specCodeBlock,
  N.specEmbed,
  N.specTable,
  N.rawBlock,
]

/**
 * Each node's own attributes and their defaults, the source attributes left out. Hashes read
 * attributes through this table, so a default the editor fills in hashes like one left out.
 */
export const NODE_ATTRS: Record<string, Record<string, unknown>> = {
  [N.doc]: {},
  [N.paragraph]: {},
  [N.heading]: { level: 1, setext: false },
  [N.blockquote]: {},
  [N.bulletList]: { marker: '-', tight: true },
  [N.orderedList]: { start: 1, delimiter: '.', tight: true },
  [N.listItem]: { number: null },
  [N.horizontalRule]: {},
  [N.hardBreak]: { marker: '\\' },
  [N.text]: {},
  [N.image]: { src: '', alt: '', title: null },
  [N.specTaskList]: {},
  [N.specTaskItem]: { state: ' ', optional: false, id: null, idDot: null, marker: '-', indent: '' },
  [N.specMetaLine]: { key: '', value: '', bullet: '-', indent: '' },
  [N.specListLine]: { marker: '-', indent: '' },
  [N.specCodeBlock]: { fence: '```', info: '', indent: '', closed: true },
  // EDT-3: a prototype or a video of the document's attachments, `[label](href){embed}` (`embeds.ts`)
  [N.specEmbed]: { href: '', label: '' },
  // EDT-4: a column's alignment is on each of its cells (`left`, `center`, `right` or null); the Markdown keeps the
  // header cell's. Column widths (`colwidth`) and spans are the editor's alone: not written, not hashed.
  [N.specTable]: {},
  [N.specTableRow]: {},
  [N.specTableHeader]: { align: null },
  [N.specTableCell]: { align: null },
  [N.rawBlock]: {},
  [N.frontMatter]: {},
  // DSI-1: what the text of the block leaves out: a byte order mark, and the line endings (`source-text.ts`)
  [N.specSource]: { bom: false, eol: '\n', written: null, writtenHash: null },
}

/** Each mark's own attributes and their defaults; others the editor may add (a link's `target`) are not part of the Markdown. */
export const MARK_ATTRS: Record<string, Record<string, unknown>> = {
  [N.link]: { href: '', title: null },
  [N.bold]: { delim: '**' },
  [N.italic]: { delim: '_' },
  [N.strike]: {},
  [N.highlight]: {},
  [N.code]: {},
  [N.suggestionInsert]: { suggestionId: null },
  [N.suggestionDelete]: { suggestionId: null },
}

/** The states a task line's box can hold, as written: pending, queued, in progress, done. */
export const TASK_STATES = [' ', '~', '-', 'x', 'X'] as const

export type TaskStateChar = (typeof TASK_STATES)[number]
