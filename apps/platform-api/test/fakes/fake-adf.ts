/**
 * What Atlassian's cloud takes as a document of Jira or Confluence: which node may stand in which, what each one needs, and which marks go together.
 * Its services answer a document that is not so with 400 and a word that names no place, so a mistake is found here and not over there.
 *
 * Read from the schema at http://go.atlassian.com/adf-json-schema on 28 December 2026.
 */
interface Node { type?: unknown; text?: unknown; attrs?: Record<string, unknown>; content?: unknown; marks?: Array<{ type?: unknown; attrs?: Record<string, unknown> }>; [other: string]: unknown }

const INLINE = ['text', 'date', 'emoji', 'hardBreak', 'inlineCard', 'mention', 'placeholder', 'status', 'inlineExtension', 'mediaInline']
const LISTS = ['bulletList', 'orderedList', 'taskList']
const USUAL = ['paragraph', 'heading', 'codeBlock', 'rule', 'blockquote', 'panel', 'table', 'mediaSingle', 'mediaGroup', 'decisionList', 'blockCard', 'embedCard', 'extension', ...LISTS]
/** By the type of a node: what may stand in it, and whether something has to. */
const HOLDS: Readonly<Record<string, readonly [children: readonly string[], least: 0 | 1]>> = {
  doc: [[...USUAL, 'expand', 'bodiedExtension', 'layoutSection'], 0],
  paragraph: [INLINE, 0], heading: [INLINE, 0], taskItem: [INLINE, 0], decisionItem: [INLINE, 0], caption: [INLINE, 0],
  codeBlock: [['text'], 0],
  blockquote: [['paragraph', 'bulletList', 'orderedList', 'codeBlock', 'mediaSingle', 'mediaGroup', 'extension'], 1],
  panel: [['paragraph', 'heading', ...LISTS, 'blockCard', 'mediaGroup', 'mediaSingle', 'codeBlock', 'rule', 'decisionList', 'extension'], 1],
  bulletList: [['listItem'], 1], orderedList: [['listItem'], 1],
  listItem: [['paragraph', 'mediaSingle', 'codeBlock', ...LISTS, 'extension'], 1],
  taskList: [['taskItem', 'blockTaskItem', 'taskList'], 1], blockTaskItem: [['paragraph', 'extension'], 1], decisionList: [['decisionItem'], 1],
  table: [['tableRow'], 1], tableRow: [['tableCell', 'tableHeader'], 1],
  tableCell: [[...USUAL.filter((one) => one !== 'table'), 'nestedExpand'], 1], tableHeader: [[...USUAL.filter((one) => one !== 'table'), 'nestedExpand'], 1],
  expand: [[...USUAL, 'nestedExpand'], 1], nestedExpand: [['paragraph', 'heading', ...LISTS, 'mediaSingle', 'mediaGroup', 'codeBlock', 'rule', 'panel', 'blockquote', 'decisionList', 'extension'], 1],
  bodiedExtension: [USUAL, 1], layoutSection: [['layoutColumn'], 1], layoutColumn: [[...USUAL, 'expand', 'bodiedExtension'], 1],
  mediaSingle: [['media', 'caption'], 1], mediaGroup: [['media'], 1],
}
const NEEDS: Readonly<Record<string, readonly string[]>> = {
  heading: ['level'], panel: ['panelType'], taskList: ['localId'], taskItem: ['localId', 'state'], blockTaskItem: ['localId', 'state'], decisionList: ['localId'], decisionItem: ['localId', 'state'],
  date: ['timestamp'], emoji: ['shortName'], mention: ['id'], status: ['text', 'color'], media: ['type'], mediaInline: ['id', 'collection'], extension: ['extensionKey', 'extensionType'], inlineExtension: ['extensionKey', 'extensionType'], bodiedExtension: ['extensionKey', 'extensionType'], placeholder: ['text'],
}
const LEAVES = ['text', 'hardBreak', 'rule', 'media', 'date', 'emoji', 'mention', 'status', 'inlineCard', 'blockCard', 'embedCard', 'placeholder', 'extension', 'inlineExtension', 'mediaInline']
const TEXT_MARKS = ['strong', 'em', 'strike', 'underline', 'code', 'link', 'subsup', 'textColor', 'backgroundColor', 'annotation']
const BESIDE_CODE = ['code', 'link', 'annotation']
const OF_BLOCKS: Readonly<Record<string, readonly string[]>> = { paragraph: ['alignment', 'indentation', 'fontSize'], heading: ['alignment', 'indentation'], codeBlock: ['breakout'], expand: ['breakout'], layoutSection: ['breakout'], table: ['fragment'], media: ['link', 'annotation', 'border'], mediaInline: ['link', 'annotation', 'border'] }

/** What is wrong with a document, with its place. Null: nothing. */
export function adfProblem(value: unknown): string | null {
  const doc = value as Node | null
  if (typeof doc !== 'object' || doc === null || doc.type !== 'doc') return 'the document is no "doc"'
  if (doc.version !== 1) return 'the "version" of the document is not 1'
  if (!Array.isArray(doc.content)) return 'the document has no "content"'
  return inside(doc, 'doc')
}

function inside(node: Node, at: string): string | null {
  const type = String(node.type)
  const held = HOLDS[type]
  if (!held) return LEAVES.includes(type) ? leaf(node, type, at) : `${at}: there is no node "${type}"`
  const [children, least] = held
  for (const name of NEEDS[type] ?? []) if (node.attrs?.[name] === undefined || node.attrs[name] === null) return `${at}: "${type}" needs "${name}"`
  if (type === 'heading' && !(Number.isInteger(node.attrs!.level) && Number(node.attrs!.level) >= 1 && Number(node.attrs!.level) <= 6)) return `${at}: a heading has a level from 1 to 6`
  if (type === 'taskItem' && !['TODO', 'DONE'].includes(String(node.attrs!.state))) return `${at}: the state of a task is TODO or DONE`
  const content = node.content ?? []
  if (!Array.isArray(content)) return `${at}: "content" is no list`
  if (content.length < least) return `${at}: a "${type}" needs something in it`
  const wrongMark = (node.marks ?? []).find((mark) => !(OF_BLOCKS[type] ?? []).includes(String(mark.type)))
  if (wrongMark) return `${at}: "${type}" has no mark "${String(wrongMark.type)}"`
  for (const [index, one] of (content as Node[]).entries()) {
    const place = `${at} > ${type}[${index}]`
    if (!children.includes(String(one?.type))) return `${place}: "${String(one?.type)}" may not stand in "${type}"`
    if (type === 'codeBlock' && one.marks?.length) return `${place}: a text in a block of code has no marks`
    const wrong = inside(one, place)
    if (wrong) return wrong
  }
  return null
}

function leaf(node: Node, type: string, at: string): string | null {
  for (const name of NEEDS[type] ?? []) if (node.attrs?.[name] === undefined) return `${at}: "${type}" needs "${name}"`
  if (node.content !== undefined) return `${at}: nothing may stand in a "${type}"`
  if (type !== 'text') return null
  if (typeof node.text !== 'string' || node.text === '') return `${at}: a text needs at least one sign`
  const marks = (node.marks ?? []).map((mark) => String(mark.type))
  if (new Set(marks).size !== marks.length) return `${at}: the same mark stands there twice`
  const wrong = marks.find((mark) => !TEXT_MARKS.includes(mark) || (marks.includes('code') && !BESIDE_CODE.includes(mark)))
  if (wrong) return `${at}: the mark "${wrong}" may not stand there${marks.includes('code') ? ' beside "code"' : ''}`
  const link = node.marks?.find((mark) => mark.type === 'link')
  return link && typeof link.attrs?.href !== 'string' ? `${at}: a link needs "href"` : null
}
