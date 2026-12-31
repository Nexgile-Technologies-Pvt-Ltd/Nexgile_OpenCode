/**
 * What stands in a document of Google: its JSON, read into tabs, parts and blocks, each with the place where it stands.
 *
 * - https://developers.google.com/workspace/docs/api/concepts/structure
 * - https://developers.google.com/workspace/docs/api/how-tos/tabs
 * - https://developers.google.com/workspace/docs/api/how-tos/suggestions
 *
 * A place is counted in UTF-16 code units, as a text in JavaScript is, and it also counts what somebody has only suggested.
 */
import type { Json, JsonObject } from '../../../json.ts'

/** Some letters with one look, or one thing that is no text. */
export interface Piece {
  kind: 'text' | 'picture' | 'note' | 'page' | 'column' | 'line' | 'person' | 'link' | 'date' | 'other'
  /** Of a text its letters, with the line end of the paragraph. Of something else what a person sees there. */
  text: string
  at: number
  end: number
  look: JsonObject
  /** The number of the picture or the note over there, the address of the person or of the file. */
  id: string
  /** Somebody has suggested to put it in, or to take it away. */
  isNew: boolean
  isGone: boolean
  /** The numbers of these suggestions. */
  proposals: string[]
}
export interface Paragraph { kind: 'paragraph'; at: number; end: number; pieces: Piece[]; style: JsonObject; bullet: { list: string; level: number } | null }
export interface Cell { at: number; end: number; blocks: Block[]; style: JsonObject }
export interface Row { at: number; end: number; cells: Cell[]; style: JsonObject }
export interface Table { kind: 'table'; at: number; end: number; rows: Row[]; columns: JsonObject[] }
/** A table of contents, which Google writes itself. */
export interface Contents { kind: 'contents'; at: number; end: number; text: string }
export type Block = Paragraph | Table | Contents

/** The text itself, a header, a footer or a note at the foot. Each counts its places from its own beginning. */
export interface Part { kind: 'body' | 'header' | 'footer' | 'note'; /** Empty for the text itself. */ id: string; tab: string; blocks: Block[]; end: number }
export type ListKind = 'bullets' | 'numbers' | 'boxes'
export interface NamedPlace { id: string; name: string; ranges: Array<{ part: string; from: number; to: number }> }
export interface Tab {
  id: string
  title: string
  level: number
  body: Part
  headers: Part[]
  footers: Part[]
  /** Those of every page that has none of its own. Empty: there is none. */
  usual: { header: string; footer: string }
  /** In the order of their numbers in the text. */
  notes: Part[]
  lists: Record<string, { kind: ListKind; starts: number[] }>
  /** The pictures, by their numbers. `address`: null for a drawing. */
  pictures: Map<string, { title: string; address: string | null; width: number; height: number }>
  named: NamedPlace[]
  /** Where the comments stand. */
  anchors: Map<string, Array<{ part: string; from: number; to: number }>>
}
export interface Post { id: string; text: string; by: string | null; isMine: boolean; at: string | null; action: string | null; for: string | null }
export interface Thread { id: string; anchor: string; quote: string; isDone: boolean; posts: Post[] }
export interface Proposal { id: string; status: string; about: string; posts: Post[] }
export interface Doc {
  id: string
  title: string
  /** Null: this account may not change it. */
  revision: string | null
  tabs: Tab[]
  comments: Thread[]
  proposals: Proposal[]
}

type Raw = Record<string, Json | undefined>
const all = (value: Json | undefined): Raw[] => (Array.isArray(value) ? (value as unknown as Raw[]) : [])
const one = (value: Json | undefined): Raw => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})
const text = (value: Json | undefined): string => (typeof value === 'string' ? value : '')
const number = (value: Json | undefined): number => (typeof value === 'number' ? value : 0)
const textsOf = (value: Json | undefined): string[] => (Array.isArray(value) ? value.filter((one) => typeof one === 'string') : [])
const isAny = (value: Json | undefined): boolean => Array.isArray(value) && value.length > 0

/** Stands in the words of a paragraph for one thing that is no text. Nobody types it. */
export const THING = '\ufffc'

function pieceOf(raw: Raw): Piece {
  const [at, end] = [number(raw.startIndex), number(raw.endIndex)]
  const made = (kind: Piece['kind'], held: Json | undefined, words = '', id = ''): Piece => {
    const { textStyle, suggestedInsertionIds, suggestedDeletionIds } = one(held)
    const [put, taken] = [textsOf(suggestedInsertionIds), textsOf(suggestedDeletionIds)]
    return { kind, text: words, at, end, look: one(textStyle) as JsonObject, id, isNew: put.length > 0, isGone: taken.length > 0, proposals: [...put, ...taken] }
  }
  // what is no text stands in a run of text as one sign of its own
  if (raw.textRun !== undefined) return made('text', raw.textRun, text(one(raw.textRun).content).replaceAll('\ue907', THING))
  if (raw.inlineObjectElement !== undefined) return made('picture', raw.inlineObjectElement, '', text(one(raw.inlineObjectElement).inlineObjectId))
  if (raw.footnoteReference !== undefined) return made('note', raw.footnoteReference, text(one(raw.footnoteReference).footnoteNumber), text(one(raw.footnoteReference).footnoteId))
  if (raw.pageBreak !== undefined) return made('page', raw.pageBreak)
  if (raw.columnBreak !== undefined) return made('column', raw.columnBreak)
  if (raw.horizontalRule !== undefined) return made('line', raw.horizontalRule)
  if (raw.person !== undefined) {
    const { name, email } = one(one(raw.person).personProperties)
    return made('person', raw.person, text(name) || text(email), text(email))
  }
  if (raw.richLink !== undefined) {
    const { title, uri } = one(one(raw.richLink).richLinkProperties)
    return made('link', raw.richLink, text(title) || text(uri), text(uri))
  }
  if (raw.dateElement !== undefined) return made('date', raw.dateElement, text(one(one(raw.dateElement).dateElementProperties).displayText))
  const [name = 'other', held] = Object.entries(raw).find(([key]) => key !== 'startIndex' && key !== 'endIndex') ?? []
  return made('other', held, { equation: 'formula', autoText: 'page number', dropdown: 'choice' }[name] ?? 'something else')
}

function blocksOf(content: Json | undefined): Block[] {
  return all(content).flatMap((raw): Block[] => {
    const [at, end] = [number(raw.startIndex), number(raw.endIndex)]
    if (raw.paragraph !== undefined) {
      const { elements, paragraphStyle, bullet } = one(raw.paragraph)
      const pieces = all(elements).map(pieceOf)
      // a paragraph that is only suggested is none yet
      if (pieces.length > 0 && pieces.every(({ isNew }) => isNew)) return []
      return [{ kind: 'paragraph', at, end, pieces, style: one(paragraphStyle) as JsonObject, bullet: bullet === undefined ? null : { list: text(one(bullet).listId), level: number(one(bullet).nestingLevel) } }]
    }
    if (raw.table !== undefined) {
      const { tableRows, tableStyle, suggestedInsertionIds } = one(raw.table)
      if (isAny(suggestedInsertionIds)) return []
      const rows = all(tableRows).filter((row) => !isAny(row.suggestedInsertionIds)).map((row): Row => ({
        at: number(row.startIndex), end: number(row.endIndex), style: one(row.tableRowStyle) as JsonObject,
        cells: all(row.tableCells).filter((cell) => !isAny(cell.suggestedInsertionIds)).map((cell): Cell => ({ at: number(cell.startIndex), end: number(cell.endIndex), blocks: blocksOf(cell.content), style: one(cell.tableCellStyle) as JsonObject })),
      }))
      return [{ kind: 'table', at, end, rows, columns: all(one(tableStyle).tableColumnProperties) as JsonObject[] }]
    }
    if (raw.tableOfContents !== undefined) return [{ kind: 'contents', at, end, text: blocksOf(one(raw.tableOfContents).content).map((block) => (block.kind === 'paragraph' ? wordsOf(block) : '')).join('\n') }]
    // the break between two sections shows nothing
    return []
  })
}

/** The words of a paragraph as people see them, without the line end: what is only suggested is not there yet. */
export const wordsOf = ({ pieces }: Pick<Paragraph, 'pieces'>): string => pieces.filter(({ isNew }) => !isNew).map((piece) => (piece.kind === 'text' ? piece.text : THING)).join('').replace(/\n$/, '')
/** All paragraphs, those in the cells of tables too, in the order of their places. */
export const paragraphsIn = (blocks: readonly Block[]): Paragraph[] => blocks.flatMap((block) => (block.kind === 'paragraph' ? [block] : block.kind === 'table' ? block.rows.flatMap(({ cells }) => cells.flatMap((cell) => paragraphsIn(cell.blocks))) : []))
export const partsIn = (tab: Tab): Part[] => [tab.body, ...tab.headers, ...tab.footers, ...tab.notes]
/** The words of a cell, one paragraph below the other. A table in it does not count. */
export const wordsInCell = ({ blocks }: Pick<Cell, 'blocks'>): string => blocks.flatMap((block) => (block.kind === 'paragraph' ? [wordsOf(block)] : [])).join('\n')

const NUMBERS = ['DECIMAL', 'ZERO_DECIMAL', 'UPPER_ALPHA', 'ALPHA', 'UPPER_ROMAN', 'ROMAN']
function listOf(raw: Raw): { kind: ListKind; starts: number[] } {
  const levels = all(one(raw.listProperties).nestingLevels)
  const [first = {}] = levels
  // a list of things to do has neither a sign nor a number: Google does not say what is ticked
  return { kind: NUMBERS.includes(text(first.glyphType)) ? 'numbers' : text(first.glyphSymbol) !== '' ? 'bullets' : 'boxes', starts: levels.map(({ startNumber }) => number(startNumber) || 1) }
}
const rangeOf = (raw: Raw) => ({ part: text(raw.segmentId), from: number(raw.startIndex), to: number(raw.endIndex) })

function tabOf(raw: Raw, level: number): Tab {
  const { tabId, title } = one(raw.tabProperties)
  const tab = one(raw.documentTab)
  const id = text(tabId)
  const part = (kind: Part['kind'], of: string, content: Json | undefined): Part => {
    const blocks = blocksOf(content)
    return { kind, id: of, tab: id, blocks, end: number(all(content).at(-1)?.endIndex) }
  }
  const parts = (kind: Part['kind'], held: Json | undefined): Part[] => Object.entries(one(held)).map(([of, value]) => part(kind, of, one(value).content))
  const body = part('body', '', one(tab.body).content)
  const numbered = paragraphsIn(body.blocks).flatMap(({ pieces }) => pieces.filter(({ kind }) => kind === 'note').map((piece) => piece.id))
  const { defaultHeaderId, defaultFooterId } = one(tab.documentStyle)
  return {
    id, title: text(title), level, usual: { header: text(defaultHeaderId), footer: text(defaultFooterId) }, body, headers: parts('header', tab.headers), footers: parts('footer', tab.footers),
    notes: parts('note', tab.footnotes).filter((note) => numbered.includes(note.id)).sort((a, b) => numbered.indexOf(a.id) - numbered.indexOf(b.id)),
    lists: Object.fromEntries(Object.entries(one(tab.lists)).map(([list, value]) => [list, listOf(one(value))])),
    pictures: new Map(Object.entries(one(tab.inlineObjects)).map(([picture, value]) => {
      const { title: named, description, imageProperties, size } = one(one(one(value).inlineObjectProperties).embeddedObject)
      const points = (side: string): number => number(one(one(size)[side]).magnitude)
      return [picture, { title: [text(named), text(description)].filter((words) => words !== '').join(': '), address: text(one(imageProperties).contentUri) || null, width: points('width'), height: points('height') }]
    })),
    named: Object.values(one(tab.namedRanges)).flatMap((value) => all(one(value).namedRanges)).map((range) => ({ id: text(range.namedRangeId), name: text(range.name), ranges: all(range.ranges).map(rangeOf) })),
    anchors: new Map(Object.entries(one(tab.commentAnchors)).map(([anchor, value]) => [anchor, all(one(value).ranges).map(rangeOf)])),
  }
}
const tabsOf = (value: Json | undefined, level = 0): Tab[] => all(value).flatMap((raw) => [tabOf(raw, level), ...tabsOf(raw.childTabs, level + 1)])

function postOf(raw: Raw): Post {
  const { me, displayName } = one(raw.author)
  const action = text(raw.commentAction) || text(raw.suggestionAction)
  return { id: text(raw.postId), text: raw.deleted === true ? '' : text(raw.content), by: text(displayName) || null, isMine: me === true, at: text(raw.createTime) || null, action: action === '' || /_(?:UNSPECIFIED|CHANGE)$/.test(action) ? null : action, for: text(raw.assigneeEmail) || null }
}
const postsOf = (raw: Raw): Post[] => [postOf(one(raw.headPost)), ...all(raw.replies).map(postOf)]

/** `value`: the answer to `documents.get` with its tabs. */
export function docOf(value: JsonObject): Doc {
  if (typeof value.documentId !== 'string' || !Array.isArray(value.tabs) || value.tabs.length === 0) throw new TypeError('This is no document.')
  return {
    id: text(value.documentId), title: text(value.title), revision: text(value.revisionId) || null, tabs: tabsOf(value.tabs),
    comments: all(value.comments).map((raw) => ({ id: text(raw.commentId), anchor: text(raw.anchorId), quote: text(raw.plainTextQuote), isDone: raw.status === 'RESOLVED', posts: postsOf(raw) })),
    proposals: all(value.suggestions).map((raw) => ({ id: text(raw.suggestionId), status: text(raw.status), about: text(raw.summaryText), posts: postsOf(raw) })),
  }
}

/** Each change leaves a range with a name of this kind behind, so that whoever comes back after a lost answer finds it. */
export const MARK = 'nexgile_call'
export const isOurMark = (name: string): boolean => name.startsWith(`${MARK} `)
