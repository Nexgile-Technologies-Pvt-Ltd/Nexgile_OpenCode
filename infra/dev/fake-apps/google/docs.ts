/**
 * Google Docs v1 of the made-up Google Workspace (BAS-3, #1982): the documents that lie in its Drive.
 *
 * - https://developers.google.com/workspace/docs/api/reference/rest
 * - https://developers.google.com/workspace/docs/api/how-tos/merge (a document from a template)
 * - https://developers.google.com/workspace/docs/api/how-tos/best-practices (collaborators, tabs)
 * - https://developers.google.com/workspace/docs/api/how-tos/suggestions (comments and suggestions)
 * - https://developers.google.com/workspace/docs/api/how-tos/images
 * - https://developers.google.com/workspace/docs/api/limits
 */
import { randomBytes } from 'node:crypto'
import { BadCommand, isRecord, onlyFields, textIn, type Answer, type Command, type Input, type Refusal } from '../core.ts'
import { accountIn, type Account } from './accounts.ts'
import { GOOGLE_DOCS, GoogleError, invalid, quotaGone, type Api, type Base, type GoogleCall, type Route } from './base.ts'
import { changedBy, changeStyle, controlIn, createBatch, fieldsIn, findIn, indexIn, pictureAt, wordsIn, type Json } from './batch.ts'
import type { Drive, Editor } from './drive.ts'
import { DOCUMENT, type Item } from './drive-store.ts'
import { cleaned, lookOf, OBJECT, PAGE_BREAK, Prose, ProseError, type Block, type Look, type Moved, type Paragraph, type Run } from './prose.ts'
import { BULLETS, htmlOf, linked, markdownOf, pdfOf, plainOf, readMarkdown, readPlain, readWord, wordOf, type List, type Sheaf } from './prose-files.ts'
import { scopesOf } from './scopes.ts'

const DOCS = `${GOOGLE_DOCS}/docs/api`
export const DOCS_HOST = 'docs.googleapis.com'
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
/** "Up to 1.02 million characters": https://support.google.com/drive/answer/37603 */
const MOST = 1_020_000

/** `path`: where its bytes lie. Null: a drawing, which has no address. */
interface Picture { path: string | null; source: string | null; width: number; height: number; title: string; about: string }
interface Tab {
  id: string
  title: string
  parent: string | null
  emoji: string | null
  body: Prose
  headers: Map<string, Prose>
  footers: Map<string, Prose>
  /** The notes at the foot. */
  notes: Map<string, Prose>
  pictures: Map<string, Picture>
  lists: Map<string, List>
}
interface Post { id: string; by: Account; at: number; changed: number; text: string; action?: 'RESOLVE' | 'REOPEN' | 'ACCEPT' | 'REJECT'; assignee?: string }
interface Thread { id: string; anchor: string; quote: string; isDone: boolean; posts: Post[] }
interface Proposal { id: string; status: 'OPEN' | 'ACCEPTED' | 'REJECTED'; posts: Post[] }
export interface Paper { tabs: Tab[]; threads: Thread[]; proposals: Proposal[] }

const freshId = (start: string) => `${start}${randomBytes(6).toString('hex')}`
const emptyTab = (id: string, title: string, parent: string | null = null): Tab => ({ id, title, parent, emoji: null, body: new Prose(undefined, true), headers: new Map(), footers: new Map(), notes: new Map(), pictures: new Map(), lists: new Map() })
/** Where Google keeps the bytes of pictures. "A URI to the image with a default lifetime of 30 minutes", and whoever has it gets them. */
export const PICTURES_HOST = 'lh7-rt.googleusercontent.com'
const keptPictures = new Map<string, Uint8Array>()
/** PNG, GIF and JPEG say in their first bytes how large they are. */
function sizeOf(bytes: Uint8Array): { width: number; height: number } | null {
  const all = Buffer.from(bytes)
  if (all.subarray(1, 4).toString() === 'PNG' && all.length >= 24) return { width: all.readUInt32BE(16), height: all.readUInt32BE(20) }
  if (all.subarray(0, 3).toString() === 'GIF' && all.length >= 10) return { width: all.readUInt16LE(6), height: all.readUInt16LE(8) }
  if (all[0] !== 0xFF || all[1] !== 0xD8) return null
  for (let at = 2; at + 9 < all.length && all[at] === 0xFF; at += 2 + all.readUInt16BE(at + 2)) if (all[at + 1]! >= 0xC0 && all[at + 1]! <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(all[at + 1]!)) return { width: all.readUInt16BE(at + 7), height: all.readUInt16BE(at + 5) }
  return null
}
/** 96 pixels are 72 points, and nothing is wider than the text of a page. */
function keepPicture(bytes: Uint8Array, source: string | null = null): Picture | null {
  const size = sizeOf(bytes)
  if (!size || size.width === 0 || size.height === 0) return null
  const path = `/docsz/AD_4nX${randomBytes(24).toString('base64url')}`
  keptPictures.set(path, bytes)
  const scale = Math.min(0.75, 451 / size.width)
  return { path, source, width: size.width * scale, height: size.height * scale, title: '', about: '' }
}
const paperOf = (sheaf: Sheaf): Paper => {
  const tab = { ...emptyTab('t.0', 'Tab 1'), body: new Prose(sheaf.parts, true), lists: sheaf.lists }
  for (const [id, bytes] of sheaf.pictures ?? []) tab.pictures.set(id, keepPicture(bytes) ?? { path: null, source: null, width: 72, height: 72, title: '', about: '' })
  if (sheaf.header) tab.headers.set(freshId('kix.'), new Prose(sheaf.header))
  if (sheaf.footer) tab.footers.set(freshId('kix.'), new Prose(sheaf.footer))
  return { tabs: [tab], threads: [], proposals: [] }
}
const copyOf = (all: Map<string, Prose>) => new Map([...all].map(([id, prose]) => [id, prose.copy()]))
const copyPaper = (paper: Paper): Paper => ({
  tabs: paper.tabs.map(tab => ({ ...tab, body: tab.body.copy(), headers: copyOf(tab.headers), footers: copyOf(tab.footers), notes: copyOf(tab.notes), pictures: new Map([...tab.pictures].map(([id, picture]) => [id, { ...picture }])), lists: new Map(tab.lists) })),
  threads: paper.threads.map(thread => ({ ...thread, posts: thread.posts.map(post => ({ ...post })) })),
  proposals: paper.proposals.map(proposal => ({ ...proposal, posts: proposal.posts.map(post => ({ ...post })) })),
})
/** The parts of a tab with their numbers. The text itself has none. */
const parted = (tab: Tab): [id: string, prose: Prose][] => [...tab.headers, ['', tab.body], ...tab.footers, ...tab.notes]
const segments = (tab: Tab): Prose[] => parted(tab).map(([, prose]) => prose)
export const textOf = (paper: Paper): string => paper.tabs.flatMap(segments).map(prose => prose.text).join('')

type Hidden = { _image?: string; _note?: string; _chip?: Json; _in?: string[]; _out?: string[]; _look?: Record<string, Json> }
const hidden = (look: Look): Hidden => (look.includes('"_') ? (JSON.parse(look) as Hidden) : {})
/** All suggestions taken over, or none of them. `only`: this one. */
function settled(paper: Paper, isTaken: boolean, only?: string): Paper {
  const meant = (ids: readonly string[] | undefined) => ids !== undefined && (only === undefined ? ids.length > 0 : ids.includes(only))
  for (const prose of paper.tabs.flatMap(segments)) {
    if (!prose.hasHidden()) continue
    prose.takeOut(look => meant(isTaken ? hidden(look)._out : hidden(look)._in))
    prose.mark(0, prose.length, look => {
      const { _in, _out, _look, ...rest } = JSON.parse(look) as Hidden & Json
      const left = (ids: string[] | undefined) => (only === undefined || ids === undefined ? undefined : ids.filter(id => id !== only))
      const styles = Object.entries(_look ?? {})
      const changed = isTaken ? Object.assign({}, ...styles.filter(([id]) => meant([id])).map(([, style]) => style)) as Json : {}
      const others = only === undefined ? [] : styles.filter(([id]) => id !== only)
      const [ins, outs] = [left(_in), left(_out)]
      return lookOf({ ...rest, ...changed, ...(ins?.length ? { _in: ins } : {}), ...(outs?.length ? { _out: outs } : {}), ...(others.length > 0 ? { _look: Object.fromEntries(others) } : {}) })
    })
  }
  return paper
}

export const DOC_EDITOR: Editor<Paper> = {
  mime: DOCUMENT,
  empty: () => ({ tabs: [emptyTab('t.0', 'Tab 1')], threads: [], proposals: [] }),
  imports: ['text/plain', 'text/markdown', WORD],
  read(type, bytes) {
    const idOf = () => freshId('kix.')
    const sheaf = type === WORD ? readWord(bytes, idOf) : type === 'text/markdown' ? readMarkdown(new TextDecoder().decode(bytes), idOf) : readPlain(new TextDecoder().decode(bytes))
    return sheaf && paperOf(sheaf)
  },
  exports: { [WORD]: 'docx', 'application/pdf': 'pdf', 'text/plain': 'txt', 'text/markdown': 'md', 'text/html': 'html' },
  write(whole, type, _now, name) {
    // What was only suggested is not in a file. All tabs one after the other
    const paper = settled(copyPaper(whole), false)
    const written = paper.tabs.map(tab => ({ body: tab.body, lists: tab.lists, header: [...tab.headers.values()][0] ?? null, footer: [...tab.footers.values()][0] ?? null }))
    const [first, ...others] = written as [(typeof written)[0], ...typeof written]
    if (type === WORD) {
      const body = first.body.copy()
      const lists = new Map(first.lists)
      for (const other of others) {
        for (const [id, list] of other.lists) lists.set(id, list)
        body.append(other.body)
      }
      return wordOf({ ...first, body, lists })
    }
    if (type === 'application/pdf') return pdfOf({ ...first, body: others.reduce((all, other) => (all.append(other.body), all), first.body.copy()), lists: new Map(written.flatMap(one => [...one.lists])) }, name)
    // Google begins a text with a byte order mark and ends its lines as Windows does
    if (type === 'text/plain') return Buffer.from(`\uFEFF${written.map(plainOf).join('\r\n')}`)
    if (type === 'text/markdown') return Buffer.from(written.map(markdownOf).join('\n'))
    return Buffer.from(htmlOf({ ...first, body: others.reduce((all, other) => (all.append(other.body), all), first.body.copy()), lists: new Map(written.flatMap(one => [...one.lists])) }, name))
  },
  text: textOf,
  // Nobody asks here for a copy with its comments and suggestions: `copyComments`, `includeSuggestions`
  copy: paper => {
    const { tabs } = settled(copyPaper(paper), false)
    for (const prose of tabs.flatMap(segments)) prose.anchors = []
    return { tabs, threads: [], proposals: [] }
  },
}

// ── The interface ─────────────────────────────────────────────────────────────────────────

const READ = scopesOf('documents', 'documents.readonly', 'drive', 'drive.file', 'drive.readonly')
const WRITE = scopesOf('documents', 'drive', 'drive.file')
const WIDE = scopesOf('documents', 'documents.readonly', 'drive', 'drive.readonly')
const LIMITS = { Read: { project: 3000, person: 300 }, Write: { project: 600, person: 60 } }
const SUGGESTIONS = ['DEFAULT_FOR_CURRENT_ACCESS', 'SUGGESTIONS_INLINE', 'PREVIEW_SUGGESTIONS_ACCEPTED', 'PREVIEW_WITHOUT_SUGGESTIONS']
const COMMENTS = ['COMMENTS_VIEW_MODE_UNSPECIFIED', 'COMMENTS_VIEW_MODE_DEFAULT_FOR_CURRENT_ACCESS', 'COMMENTS_VIEW_MODE_OMITTED', 'COMMENTS_VIEW_MODE_INCLUDED']
const NAMED_STYLES = ['NORMAL_TEXT', 'TITLE', 'SUBTITLE', 'HEADING_1', 'HEADING_2', 'HEADING_3', 'HEADING_4', 'HEADING_5', 'HEADING_6']
const PRESETS = [BULLETS, 'BULLET_DIAMONDX_ARROW3D_SQUARE', 'BULLET_CHECKBOX', 'BULLET_ARROW_DIAMOND_DISC', 'BULLET_STAR_CIRCLE_SQUARE', 'BULLET_ARROW3D_CIRCLE_SQUARE', 'BULLET_LEFTTRIANGLE_DIAMOND_DISC', 'BULLET_DIAMONDX_HOLLOWDIAMOND_SQUARE', 'BULLET_DIAMOND_CIRCLE_SQUARE', 'NUMBERED_DECIMAL_ALPHA_ROMAN', 'NUMBERED_DECIMAL_ALPHA_ROMAN_PARENS', 'NUMBERED_DECIMAL_NESTED', 'NUMBERED_UPPERALPHA_ALPHA_ROMAN', 'NUMBERED_UPPERROMAN_UPPERALPHA_DECIMAL', 'NUMBERED_ZERODECIMAL_ALPHA_ROMAN']
const TEXT_STYLE = 'backgroundColor,baselineOffset,bold,fontSize,foregroundColor,italic,link,smallCaps,strikethrough,underline,weightedFontFamily'
const PARAGRAPH_STYLE = 'alignment,avoidWidowAndOrphan,borderBetween,borderBottom,borderLeft,borderRight,borderTop,direction,headingId,indentEnd,indentFirstLine,indentStart,keepLinesTogether,keepWithNext,lineSpacing,namedStyleType,pageBreakBefore,shading,spaceAbove,spaceBelow,spacingMode,tabStops'
const [PLACE, SPAN, END, TABS] = ['location(index,segmentId,tabId)', 'range(startIndex,endIndex,segmentId,tabId)', 'endOfSegmentLocation(segmentId,tabId)', 'tabsCriteria(tabIds)']
const IN_TABLE = 'tableCellLocation(tableStartLocation(index,segmentId,tabId),rowIndex,columnIndex)'
const TABLE_AT = 'tableStartLocation(index,segmentId,tabId)'
const CELLS = `tableRange(${IN_TABLE},rowSpan,columnSpan)`
const CELL_STYLE = 'backgroundColor,borderBottom,borderLeft,borderRight,borderTop,contentAlignment,paddingBottom,paddingLeft,paddingRight,paddingTop'
/** Whoever may only comment, may still do this. */
const BESIDE = ['insertComment', 'addCommentReply', 'deleteComment', 'deleteCommentReply', 'updateCommentPost', 'deleteSuggestion', 'rejectSuggestion']
const NEVER_SUGGESTED = ['addDocumentTab', 'createNamedRange', 'deleteFooter', 'deleteHeader', 'deleteNamedRange', 'deleteTab', 'updateDocumentTabProperties', 'updateTableColumnProperties']
/** "This field cannot be empty, and must not exceed 2048 UTF-8 code units" */
const LONGEST_POST = 2048
/** What a batch may ask for here, and the names that each request knows. */
const REQUESTS: Record<string, string> = {
  replaceAllText: `containsText(text,matchCase,searchByRegex),replaceText,${TABS}`,
  insertText: `${PLACE},${END},text`,
  deleteContentRange: SPAN,
  updateTextStyle: `${SPAN},textStyle(${TEXT_STYLE}),fields`,
  updateParagraphStyle: `${SPAN},paragraphStyle(${PARAGRAPH_STYLE}),fields`,
  createParagraphBullets: `${SPAN},bulletPreset`,
  deleteParagraphBullets: SPAN,
  insertPageBreak: `${PLACE},${END}`,
  insertTable: `${PLACE},${END},rows,columns`,
  insertTableRow: `${IN_TABLE},insertBelow`,
  insertTableColumn: `${IN_TABLE},insertRight`,
  deleteTableRow: IN_TABLE,
  deleteTableColumn: IN_TABLE,
  createNamedRange: `name,${SPAN}`,
  deleteNamedRange: `name,namedRangeId,${TABS}`,
  replaceNamedRangeContent: `namedRangeName,namedRangeId,text,${TABS}`,
  createHeader: 'type,sectionBreakLocation(index,segmentId,tabId)',
  createFooter: 'type,sectionBreakLocation(index,segmentId,tabId)',
  deleteHeader: 'headerId,tabId',
  deleteFooter: 'footerId,tabId',
  createFootnote: `${PLACE},${END}`,
  insertInlineImage: `${PLACE},${END},uri,objectSize(width(magnitude,unit),height(magnitude,unit))`,
  replaceImage: 'imageObjectId,uri,imageReplaceMethod,tabId',
  updateTableCellStyle: `${CELLS},${TABLE_AT},tableCellStyle(${CELL_STYLE}),fields`,
  updateTableRowStyle: `${TABLE_AT},rowIndices,tableRowStyle(minRowHeight(magnitude,unit),preventOverflow,tableHeader),fields`,
  updateTableColumnProperties: `${TABLE_AT},columnIndices,tableColumnProperties(width(magnitude,unit),widthType),fields`,
  pinTableHeaderRows: `${TABLE_AT},pinnedHeaderRowsCount`,
  mergeTableCells: CELLS,
  insertComment: `content,${SPAN},assigneeEmailAddress`,
  addCommentReply: 'commentId,suggestionId,post(content,commentAction,assigneeEmail)',
  deleteComment: 'commentId',
  deleteCommentReply: 'commentId,suggestionId,postId',
  updateCommentPost: 'commentId,suggestionId,postId,content',
  acceptSuggestion: 'suggestionId',
  rejectSuggestion: 'suggestionId',
  deleteSuggestion: 'suggestionId',
  addDocumentTab: 'tabProperties(tabId,title,parentTabId,index,iconEmoji,nestingLevel)',
  updateDocumentTabProperties: 'tabProperties(tabId,title,parentTabId,index,iconEmoji,nestingLevel),fields',
  deleteTab: 'tabId',
}
const BATCH = createBatch('Docs', REQUESTS)

const DIMENSION = (magnitude: number) => ({ magnitude, unit: 'PT' })
const SIZES: Record<string, number> = { NORMAL_TEXT: 11, TITLE: 26, SUBTITLE: 15, HEADING_1: 20, HEADING_2: 16, HEADING_3: 14, HEADING_4: 12, HEADING_5: 11, HEADING_6: 11 }
const NAMED = { styles: NAMED_STYLES.map(namedStyleType => ({ namedStyleType, textStyle: { fontSize: DIMENSION(SIZES[namedStyleType]!), ...(namedStyleType === 'NORMAL_TEXT' ? { weightedFontFamily: { fontFamily: 'Arial', weight: 400 } } : {}) }, paragraphStyle: { namedStyleType, ...(namedStyleType === 'NORMAL_TEXT' ? { alignment: 'START', direction: 'LEFT_TO_RIGHT', lineSpacing: 115 } : {}) } })) }
/** "A list has at most 9 levels of nesting" */
/** A list of things to do has no sign: "glyphType" is not known there. */
const levelsOf = ({ ordered, preset }: List) => ({ listProperties: { nestingLevels: Array.from({ length: 9 }, (_, n) => ({ bulletAlignment: 'START', glyphFormat: ordered ? `%${n}.` : `%${n}`, ...(ordered ? { glyphType: ['DECIMAL', 'ALPHA', 'ROMAN'][n % 3] } : preset === 'BULLET_CHECKBOX' ? { glyphType: 'GLYPH_TYPE_UNSPECIFIED' } : { glyphSymbol: ['●', '○', '■'][n % 3] }), indentFirstLine: DIMENSION(18 + 36 * n), indentStart: DIMENSION(36 * (n + 1)), startNumber: 1 })) } })
/** A number 0 is left out, as in every answer of Google. */
const span = ({ start, end }: { start: number; end: number }) => ({ ...(start > 0 ? { startIndex: start } : {}), endIndex: end })

const styleIn = (look: Look): Json => Object.fromEntries(Object.entries(JSON.parse(look) as Json).filter(([name]) => !name.startsWith('_')))
const suggestedIn = ({ _in, _out }: Hidden): Json => ({ ...(_in ? { suggestedInsertionIds: _in } : {}), ...(_out ? { suggestedDeletionIds: _out } : {}) })
function elementOf(run: Run, notes: readonly string[]): Json {
  const held = hidden(run.look)
  const textStyle = styleIn(run.look)
  const suggested = {
    ...suggestedIn(held),
    ...(held._look ? { suggestedTextStyleChanges: Object.fromEntries(Object.entries(held._look).map(([id, style]) => [id, { textStyle: { ...textStyle, ...style }, textStyleSuggestionState: Object.fromEntries(Object.keys(style).map(name => [`${name}Suggested`, true])) }])) } : {}),
  }
  const about = { textStyle, ...suggested }
  if (run.text === PAGE_BREAK) return { pageBreak: about }
  if (run.text !== OBJECT) return { textRun: { content: run.text, ...about } }
  if (held._image !== undefined) return { inlineObjectElement: { inlineObjectId: held._image, ...about } }
  if (held._note !== undefined) return { footnoteReference: { footnoteId: held._note, footnoteNumber: String(notes.indexOf(held._note) + 1), ...about } }
  // A person, a date, a link to a file, a line, a formula
  const [[kind, what]] = Object.entries(held._chip ?? { equation: {} }) as [[string, Json]]
  return { [kind]: { ...what, ...(kind === 'equation' ? suggested : about) } }
}
function contentOf(blocks: readonly Block[], notes: readonly string[] = []): Json[] {
  return blocks.map((block): Json => {
    if (block.kind === 'section') return { endIndex: block.end, sectionBreak: { sectionStyle: { columnSeparatorStyle: 'NONE', contentDirection: 'LEFT_TO_RIGHT', sectionType: 'CONTINUOUS' } } }
    if (block.kind === 'table') {
      const { columns } = JSON.parse(block.style) as { columns?: Json[] }
      return {
        ...span(block),
        table: {
          rows: block.rows.length, columns: block.rows[0]!.cells.length,
          tableRows: block.rows.map(row => ({
            ...span(row),
            tableCells: row.cells.map(cell => ({ ...span(cell), content: contentOf(cell.blocks, notes), tableCellStyle: { rowSpan: 1, columnSpan: 1, ...styleIn(cell.style) } })),
            tableRowStyle: { minRowHeight: { unit: 'PT' }, ...styleIn(row.style) },
          })),
          tableStyle: { tableColumnProperties: columns ?? block.rows[0]!.cells.map(() => ({ widthType: 'EVENLY_DISTRIBUTED' })) },
        },
      }
    }
    const { bullet, style } = block.paragraph
    return {
      ...span(block),
      paragraph: {
        elements: block.runs.map(run => ({ ...span({ start: run.start, end: run.start + run.text.length }), ...elementOf(run, notes) })),
        paragraphStyle: { direction: 'LEFT_TO_RIGHT', ...(JSON.parse(style) as Json) },
        ...(bullet ? { bullet: { listId: bullet.list, ...(bullet.level > 0 ? { nestingLevel: bullet.level } : {}), textStyle: {} } } : {}),
      },
    }
  })
}
/** The notes in the order of their numbers in the text, and the pictures that stand in it. */
const heldIn = (tab: Tab) => {
  const looks = segments(tab).flatMap(prose => prose.paragraphs().flatMap(({ runs }) => runs.filter(run => run.text === OBJECT).map(run => hidden(run.look))))
  return { notes: looks.flatMap(({ _note }) => (_note === undefined ? [] : [_note])), pictures: looks.flatMap(({ _image }) => (_image === undefined ? [] : [_image])) }
}

/** The content of a tab. In a document of before there were tabs the same names stand in the document itself. */
function inTab(tab: Tab, addressOf: (path: string) => string, withComments: boolean): Json {
  const { notes, pictures } = heldIn(tab)
  const edges = (all: [string, Prose][], name: string) => Object.fromEntries(all.map(([id, prose]) => [id, { [name]: id, content: contentOf(prose.blocks(), notes) }]))
  const placed = (of: 'named' | 'anchors') => parted(tab).flatMap(([segment, prose]) => prose[of].map(range => ({ ...range, where: { ...(segment ? { segmentId: segment } : {}), ...span({ start: range.from, end: range.to }), tabId: tab.id } })))
  const named = Map.groupBy(placed('named'), range => range.name)
  const anchors = placed('anchors')
  const [header, footer] = [[...tab.headers.keys()][0], [...tab.footers.keys()][0]]
  const shownNotes = [...tab.notes].filter(([id]) => notes.includes(id))
  return {
    body: { content: contentOf(tab.body.blocks(), notes) },
    ...(tab.headers.size > 0 ? { headers: edges([...tab.headers], 'headerId') } : {}), ...(tab.footers.size > 0 ? { footers: edges([...tab.footers], 'footerId') } : {}), ...(shownNotes.length > 0 ? { footnotes: edges(shownNotes, 'footnoteId') } : {}),
    documentStyle: { background: { color: {} }, ...(header ? { defaultHeaderId: header } : {}), ...(footer ? { defaultFooterId: footer } : {}), pageNumberStart: 1, marginTop: DIMENSION(72), marginBottom: DIMENSION(72), marginRight: DIMENSION(72), marginLeft: DIMENSION(72), pageSize: { height: DIMENSION(841.89), width: DIMENSION(595.276) } },
    namedStyles: NAMED,
    ...(tab.lists.size > 0 ? { lists: Object.fromEntries([...tab.lists].map(([id, list]) => [id, levelsOf(list)])) } : {}),
    ...(named.size > 0 ? { namedRanges: Object.fromEntries([...named].map(([name, ranges]) => [name, { name, namedRanges: ranges.map(({ id, where }) => ({ namedRangeId: id, name, ranges: [where] })) }])) } : {}),
    ...(pictures.length > 0 ? {
      inlineObjects: Object.fromEntries(pictures.map(id => {
        const { path, source, width, height, title, about } = tab.pictures.get(id)!
        const embeddedObject = { ...(title ? { title } : {}), ...(about ? { description: about } : {}), size: { width: DIMENSION(width), height: DIMENSION(height) }, ...(path === null ? { embeddedDrawingProperties: {} } : { imageProperties: { contentUri: addressOf(path), ...(source ? { sourceUri: source } : {}), cropProperties: {} } }) }
        return [id, { objectId: id, inlineObjectProperties: { embeddedObject } }]
      })),
    } : {}),
    ...(withComments && anchors.length > 0 ? { commentAnchors: Object.fromEntries([...Map.groupBy(anchors, range => range.id)].map(([id, ranges]) => [id, { anchorId: id, ranges: ranges.map(({ where }) => where) }])) } : {}),
  }
}

export interface Docs extends Api {
  /** The bytes behind the address of a picture. Null: they are gone after 30 minutes, or never were there. */
  picture(path: string, search: string): Uint8Array | null
}
export function createDocs(base: Base, drive: Drive): Docs {
  const { around } = base
  const bad = (message: string) => invalid(message)
  const paperIn = (item: Item) => item.content as Paper
  /** Nobody can count on how it looks. */
  const revisionOf = (item: Item) => `ALm37B${Buffer.from(`${item.id}/${item.revision}`).toString('base64url')}`

  /** `path` with a key that ends after 30 minutes. */
  const addressOf = (path: string) => `${around.at(PICTURES_HOST)}${path}?key=${(around.now().getTime() + 30 * 60_000).toString(36)}`
  const keptAt = (address: string): Uint8Array | null | undefined => {
    const url = URL.canParse(address) ? new URL(address) : null
    const path = url && [...keptPictures.keys()].find(one => url.pathname.endsWith(one))
    if (!url || !path) return undefined
    return parseInt(url.searchParams.get('key') ?? '', 36) > around.now().getTime() ? keptPictures.get(path)! : null
  }
  const mayDo = (account: Account, item: Item) => {
    const role = drive.store.access(account, item).role ?? ''
    return { writes: ['owner', 'organizer', 'fileOrganizer', 'writer'].includes(role), comments: role === 'commenter' }
  }
  const authorOf = (account: Account, me: Account) => ({ ...(account.id === me.id ? { me: true } : {}), displayName: account.name, user: `users/${account.id}` })
  const postOf = (post: Post, me: Account, kind: 'commentAction' | 'suggestionAction'): Json => ({
    postId: post.id, ...(post.text ? { content: post.text, contentHtml: post.text.replace(/[&<>]/g, sign => `&#${sign.charCodeAt(0)};`) } : {}), author: authorOf(post.by, me),
    createTime: new Date(post.at).toISOString(), updateTime: new Date(post.changed).toISOString(), ...(post.action ? { [kind]: post.action } : {}), ...(post.assignee ? { assigneeEmail: post.assignee } : {}),
  })
  const threadOf = (thread: Thread, me: Account): Json => ({
    commentId: thread.id, anchorId: thread.anchor, headPost: postOf(thread.posts[0]!, me, 'commentAction'), plainTextQuote: thread.quote, status: thread.isDone ? 'RESOLVED' : 'OPEN',
    ...(thread.posts.length > 1 ? { replies: thread.posts.slice(1).map(post => postOf(post, me, 'commentAction')) } : {}),
  })
  const proposalOf = (paper: Paper, { id, status, posts }: Proposal, me: Account): Json => {
    const said = (name: '_in' | '_out') => paper.tabs.flatMap(segments).flatMap(prose => prose.paragraphs().flatMap(({ runs }) => runs)).filter(run => hidden(run.look)[name]?.includes(id)).map(run => run.text.replaceAll('\n', ' ')).join('').trim()
    const [added, gone] = [said('_in'), said('_out')]
    const summary = [added && `Add: “${added}”`, gone && `Delete: “${gone}”`].filter(Boolean).join(', ')
    return { suggestionId: id, headPost: postOf(posts[0]!, me, 'suggestionAction'), ...(summary ? { summaryText: summary } : {}), status, ...(posts.length > 1 ? { replies: posts.slice(1).map(post => postOf(post, me, 'suggestionAction')) } : {}) }
  }

  function shown(c: GoogleCall, item: Item): Answer {
    const flag = (name: string) => {
      const given = c.query.get(name)
      if (given !== null && given !== 'true' && given !== 'false') throw bad(`Invalid value at '${name}' (TYPE_BOOL), "${given.slice(0, 40)}"`)
      return given === 'true'
    }
    const { writes, comments } = mayDo(c.account, item)
    const view = c.query.get('suggestionsViewMode') ?? 'DEFAULT_FOR_CURRENT_ACCESS'
    if (!SUGGESTIONS.includes(view)) throw bad(`Invalid value at 'suggestions_view_mode' (type.googleapis.com/google.apps.docs.v1.SuggestionsViewMode), "${view.slice(0, 40)}"`)
    if (!writes && !comments && (view === 'SUGGESTIONS_INLINE' || view === 'PREVIEW_SUGGESTIONS_ACCEPTED')) throw new GoogleError(403, 'forbidden', 'The caller does not have permission')
    const mode = view === 'DEFAULT_FOR_CURRENT_ACCESS' ? (writes || comments ? 'SUGGESTIONS_INLINE' : 'PREVIEW_WITHOUT_SUGGESTIONS') : view
    // "If you set comments_view_mode to any value, you must also set include_tabs_content to true or use a field mask that references the Document.tabs field"
    const wanted = c.query.get('commentsViewMode') ?? 'COMMENTS_VIEW_MODE_OMITTED'
    if (!COMMENTS.includes(wanted)) throw bad(`Invalid value at 'comments_view_mode' (type.googleapis.com/google.apps.docs.v1.CommentsViewMode), "${wanted.slice(0, 60)}"`)
    const inTabs = flag('includeTabsContent') || /(?:^|[,(])\s*tabs\b/.test(c.query.get('fields') ?? '')
    if (c.query.has('commentsViewMode') && !inTabs) throw bad('comments_view_mode requires include_tabs_content to be true.')
    if (wanted === 'COMMENTS_VIEW_MODE_INCLUDED' && view !== 'SUGGESTIONS_INLINE') throw bad('COMMENTS_VIEW_MODE_INCLUDED requires suggestions_view_mode to be SUGGESTIONS_INLINE.')
    if (wanted === 'COMMENTS_VIEW_MODE_DEFAULT_FOR_CURRENT_ACCESS' && !['SUGGESTIONS_INLINE', 'DEFAULT_FOR_CURRENT_ACCESS'].includes(view)) throw bad('COMMENTS_VIEW_MODE_DEFAULT_FOR_CURRENT_ACCESS requires suggestions_view_mode to be SUGGESTIONS_INLINE or DEFAULT_FOR_CURRENT_ACCESS.')
    const withComments = (wanted === 'COMMENTS_VIEW_MODE_INCLUDED' || wanted === 'COMMENTS_VIEW_MODE_DEFAULT_FOR_CURRENT_ACCESS') && (writes || comments)
    const paper = mode === 'SUGGESTIONS_INLINE' ? paperIn(item) : settled(copyPaper(paperIn(item)), mode === 'PREVIEW_SUGGESTIONS_ACCEPTED')
    const { tabs, threads, proposals } = paper
    const below = (parent: string | null, level = 0): Json[] => tabs.filter(tab => tab.parent === parent).map((tab, index) => {
      const children = below(tab.id, level + 1)
      return { tabProperties: propertiesOf(tab, index, level), ...(children.length > 0 ? { childTabs: children } : {}), documentTab: inTab(tab, addressOf, withComments) }
    })
    return {
      status: 200,
      body: {
        title: item.name,
        // "If includeTabsContent is not provided, the text fields will be populated with content from the first tab only"
        ...(inTabs ? { tabs: below(null) } : inTab(tabs[0]!, addressOf, false)),
        // "Only populated if the user has edit access to the document"
        ...(writes ? { revisionId: revisionOf(item) } : {}),
        suggestionsViewMode: mode,
        ...(withComments ? { commentsViewMode: 'COMMENTS_VIEW_MODE_INCLUDED', ...(threads.length > 0 ? { comments: threads.map(thread => threadOf(thread, c.account)) } : {}), ...(proposals.length > 0 ? { suggestions: proposals.map(one => proposalOf(paper, one, c.account)) } : {}) } : {}),
        documentId: item.id,
      },
    }
  }
  const propertiesOf = (tab: Tab, index: number, level: number) => ({ tabId: tab.id, title: tab.title, ...(tab.parent ? { parentTabId: tab.parent } : {}), index, ...(level > 0 ? { nestingLevel: level } : {}), ...(tab.emoji ? { iconEmoji: tab.emoji } : {}) })

  // ── A batch ─────────────────────────────────────────────────────────────────────────

  function tabIn(paper: Paper, id: unknown): Tab {
    // "When omitted, the request is applied to the first tab"
    const tab = id === undefined || id === '' ? paper.tabs[0] : paper.tabs.find(one => one.id === id)
    if (!tab) throw new ProseError(`The tab with ID ${String(id).slice(0, 60)} does not exist in the document.`)
    return tab
  }
  function tabsIn(paper: Paper, given: unknown): Tab[] {
    if (given === undefined) return paper.tabs
    const ids = isRecord(given) ? given.tabIds : undefined
    if (!Array.isArray(ids) || ids.length === 0) throw new ProseError('tabsCriteria.tabIds must name at least one tab.')
    return ids.map(id => tabIn(paper, id))
  }
  function segmentIn(paper: Paper, given: Json): { tab: Tab; prose: Prose; body: boolean } {
    const tab = tabIn(paper, given.tabId)
    const id = given.segmentId
    const prose = id === undefined || id === '' ? tab.body : typeof id === 'string' ? (tab.headers.get(id) ?? tab.footers.get(id) ?? tab.notes.get(id)) : undefined
    if (!prose) throw new ProseError(`Segment with ID ${String(id).slice(0, 60)} was not found.`)
    return { tab, prose, body: prose === tab.body }
  }
  /** `location`, or the end of a segment. */
  function placeIn(paper: Paper, given: Json) {
    const { location, endOfSegmentLocation } = given
    if (isRecord(location) === isRecord(endOfSegmentLocation)) throw new ProseError('The insertion location must be specified: location or endOfSegmentLocation.')
    const found = segmentIn(paper, (location ?? endOfSegmentLocation) as Json)
    return { ...found, index: isRecord(location) ? indexIn(location, 'index') : found.prose.length - 1 }
  }
  function rangeIn(paper: Paper, given: Json) {
    if (!isRecord(given.range)) throw new ProseError('A range is needed.')
    if (given.range.endIndex === undefined) throw new ProseError('The end index of the range is needed.')
    return { ...segmentIn(paper, given.range), from: indexIn(given.range, 'startIndex'), to: indexIn(given.range, 'endIndex') }
  }
  function cellIn(paper: Paper, given: Json) {
    const place = given.tableCellLocation
    if (!isRecord(place) || !isRecord(place.tableStartLocation)) throw new ProseError('tableCellLocation with tableStartLocation is needed.')
    return { prose: segmentIn(paper, place.tableStartLocation).prose, start: indexIn(place.tableStartLocation, 'index'), row: indexIn(place, 'rowIndex'), column: indexIn(place, 'columnIndex') }
  }
  /** Where a table begins, and which of its cells are meant. */
  function tableIn(paper: Paper, given: Json) {
    if (!isRecord(given.tableStartLocation)) throw new ProseError('tableStartLocation is needed.')
    return { prose: segmentIn(paper, given.tableStartLocation).prose, start: indexIn(given.tableStartLocation, 'index') }
  }
  function cellsIn(paper: Paper, given: Json) {
    if (isRecord(given.tableRange) === isRecord(given.tableStartLocation)) throw new ProseError('Either tableRange or tableStartLocation must be given.')
    if (!isRecord(given.tableRange)) return { ...tableIn(paper, given), row: 0, column: 0, rows: Infinity, columns: Infinity }
    const [rows, columns] = [indexIn(given.tableRange, 'rowSpan'), indexIn(given.tableRange, 'columnSpan')]
    if (rows < 1 || columns < 1) throw new ProseError('rowSpan and columnSpan are at least 1.')
    return { ...cellIn(paper, given.tableRange), rows, columns }
  }
  const linesIn = (given: Json, name: string): number[] | null => {
    const all = given[name]
    if (all === undefined || (Array.isArray(all) && all.length === 0)) return null
    if (!Array.isArray(all) || all.some(n => typeof n !== 'number' || !Number.isInteger(n) || n < 0)) throw new ProseError(`${name} is a list of numbers from 0.`)
    return all as number[]
  }
  /** "The image is fetched once at insertion time", by Google itself */
  function pictureFrom(address: string): Picture {
    const kept = keptAt(address)
    const problem = kept === undefined ? pictureAt(address) : kept === null ? 'There was a problem retrieving the image. The provided image should be publicly accessible, within size limit, and in supported formats.' : null
    if (problem !== null) throw new ProseError(problem)
    if (!kept) return { path: '/docsz/elsewhere', source: address, width: 225, height: 150, title: '', about: '' }
    const picture = keepPicture(kept, address)
    if (!picture) throw new ProseError('There was a problem retrieving the image. The provided image should be publicly accessible, within size limit, and in supported formats.')
    if (kept.byteLength >= 50 * 1024 * 1024) throw new ProseError('The image is too large: less than 50 MB.')
    return picture
  }
  const placeOfPost = (paper: Paper, given: Json): { posts: Post[]; thread: Thread | null } => {
    if ((given.commentId === undefined) === (given.suggestionId === undefined)) throw new ProseError('Exactly one of commentId and suggestionId must be given.')
    const thread = paper.threads.find(one => one.id === given.commentId) ?? null
    const found = thread ?? paper.proposals.find(one => one.id === given.suggestionId)
    if (!found) throw new ProseError(`The ${given.commentId === undefined ? 'suggestion' : 'comment'} with ID ${String(given.commentId ?? given.suggestionId).slice(0, 60)} was not found.`)
    return { posts: found.posts, thread }
  }
  const postText = (text: string, isNeeded: boolean): string => {
    if (isNeeded && text.trim() === '') throw new ProseError('The content of a post must not be empty.')
    if (text.length > LONGEST_POST) throw new ProseError(`The content of a post must not exceed ${LONGEST_POST} UTF-8 code units.`)
    return text
  }
  const newPost = (by: Account, text: string): Post => ({ id: freshId('AAAB'), by, at: around.now().getTime(), changed: around.now().getTime(), text })
  const proposalIn = (paper: Paper, given: Json): Proposal => {
    const proposal = paper.proposals.find(one => one.id === given.suggestionId)
    if (!proposal || proposal.status !== 'OPEN') throw new ProseError(`The suggestion with ID ${String(given.suggestionId).slice(0, 60)} was not found.`)
    return proposal
  }
  /** An edit that is only suggested. What touches one of the same person and the same batch belongs to it. */
  function suggest(paper: Paper, kind: string, given: Json, by: Account, batch: Set<string>): { created: string[]; updated: string[] } {
    if (NEVER_SUGGESTED.includes(kind)) throw new ProseError('This request is not supported in suggest mode.')
    const place = kind === 'insertText' ? placeIn(paper, given) : kind === 'deleteContentRange' || kind === 'updateTextStyle' ? rangeIn(paper, given) : null
    if (!place) throw new ProseError(`The made-up Docs does not play ${kind} as a suggestion. It plays insertText, deleteContentRange and updateTextStyle.`)
    const { prose } = place
    const [from, to] = 'index' in place ? [place.index, place.index] : [place.from, place.to]
    const near = new Set<string>()
    const looks = prose.looksIn(Math.max(0, from - 1), Math.min(prose.length, to + 1)).map(hidden)
    for (const { _in, _out } of looks) for (const id of [...(_in ?? []), ...(_out ?? [])]) if (batch.has(id)) near.add(id)
    const [known] = near
    const id = known ?? freshId('suggest.')
    if (known === undefined) {
      paper.proposals.push({ id, status: 'OPEN', posts: [newPost(by, '')] })
      batch.add(id)
    }
    if (kind === 'insertText') {
      const before = prose.length
      one(paper, kind, given, by)
      prose.mark(from, from + prose.length - before, look => lookOf({ ...(JSON.parse(look) as Json), _in: [id] }))
    } else if (kind === 'deleteContentRange') {
      // It has to be a range that somebody could delete
      prose.copy().remove(from, to)
      prose.mark(from, to, look => lookOf({ ...(JSON.parse(look) as Json), _out: [...new Set([...(hidden(look)._out ?? []), id])] }))
      // What the same person only suggested goes away at once
      prose.takeOut(look => (hidden(look)._out?.includes(id) ?? false) && (hidden(look)._in ?? []).some(mine => paper.proposals.some(one => one.id === mine && one.posts[0]!.by.id === by.id)))
    } else {
      const style = isRecord(given.textStyle) ? given.textStyle : {}
      const fields = fieldsIn(given, TEXT_STYLE)
      prose.mark(from, to, (look, sign) => (sign === '\u0010' || sign === '\u0012' || sign === '\u001C' || sign === '\u0011' ? look : lookOf({ ...(JSON.parse(look) as Json), _look: { ...hidden(look)._look, [id]: Object.fromEntries(fields.map(name => [name, style[name] ?? false])) } })))
    }
    return known === undefined ? { created: [id], updated: [] } : { created: [], updated: [id] }
  }
  function one(paper: Paper, kind: string, given: Json, by: Account): Json {
    switch (kind) {
      case 'replaceAllText': {
        const { text, exact } = findIn(given, 'Docs')
        return { replaceAllText: changedBy(tabsIn(paper, given.tabsCriteria).flatMap(segments).reduce((sum, prose) => sum + prose.replaceAll(text, wordsIn(given, 'replaceText'), exact), 0)) }
      }
      case 'insertText': {
        const { prose, index } = placeIn(paper, given)
        if (wordsIn(given, 'text') === '') throw new ProseError('The text to insert must not be empty.')
        prose.insert(index, wordsIn(given, 'text'))
        return {}
      }
      case 'deleteContentRange': {
        const { prose, from, to } = rangeIn(paper, given)
        prose.remove(from, to)
        return {}
      }
      case 'updateTextStyle': {
        const { prose, from, to } = rangeIn(paper, given)
        const style = isRecord(given.textStyle) ? given.textStyle : {}
        const fields = fieldsIn(given, TEXT_STYLE)
        const link = fields.includes('link') && isRecord(style.link) && typeof style.link.url === 'string' ? linked(style.link.url) : null
        prose.style(from, to, look => lookOf({ ...changeStyle(look, style, fields), ...(link && !fields.includes('underline') ? { underline: true } : {}), ...(link && !fields.includes('foregroundColor') ? { foregroundColor: link.foregroundColor } : {}) }))
        return {}
      }
      case 'updateParagraphStyle': {
        const { prose, from, to } = rangeIn(paper, given)
        const style = isRecord(given.paragraphStyle) ? given.paragraphStyle : {}
        const fields = fieldsIn(given, PARAGRAPH_STYLE)
        if (fields.includes('namedStyleType') && style.namedStyleType !== undefined && !NAMED_STYLES.includes(String(style.namedStyleType))) throw new ProseError(`Invalid value for namedStyleType: ${String(style.namedStyleType).slice(0, 40)}`)
        const readOnly = given.fields === '*' ? undefined : fields.find(field => field === 'headingId' || field === 'tabStops')
        if (readOnly) throw new ProseError(`The field ${readOnly} is read-only.`)
        prose.each(from, to, ({ style: before, bullet }) => {
          const { headingId, ...after } = changeStyle(before, style, fields)
          const name = String(after.namedStyleType ?? 'NORMAL_TEXT')
          return { style: lookOf({ ...after, namedStyleType: name, ...(name.startsWith('HEADING_') ? { headingId: headingId ?? freshId('h.') } : {}) }), bullet }
        })
        return {}
      }
      case 'createParagraphBullets': {
        const { tab, prose, from, to } = rangeIn(paper, given)
        const preset = given.bulletPreset
        if (typeof preset !== 'string' || !PRESETS.includes(preset)) throw new ProseError('A bullet preset is needed.')
        const here = prose.paragraphs(from, to)
        const before = here[0] && prose.paragraphs(0, here[0].start).at(-1)
        const near = before?.paragraph.bullet && tab.lists.get(before.paragraph.bullet.list)?.preset === preset ? before.paragraph.bullet.list : null
        const list = near ?? freshId('kix.')
        tab.lists.set(list, { preset, ordered: preset.startsWith('NUMBERED') })
        prose.bullets(from, to, list)
        return {}
      }
      case 'deleteParagraphBullets': {
        const { prose, from, to } = rangeIn(paper, given)
        prose.each(from, to, ({ style, bullet }): Paragraph => ({ style: bullet ? lookOf({ ...(JSON.parse(style) as Json), indentStart: DIMENSION(36 * (bullet.level + 1)) }) : style, bullet: null }))
        return {}
      }
      case 'insertPageBreak': {
        const { prose, body, index } = placeIn(paper, given)
        if (!body || prose.tables().some(table => index > table.start && index < table.end)) throw new ProseError('Page breaks can only be inserted inside the body, and not in a table.')
        prose.insertPageBreak(index)
        return {}
      }
      case 'insertTable': {
        const { prose, index } = placeIn(paper, given)
        const [rows, columns] = [indexIn(given, 'rows'), indexIn(given, 'columns')]
        if (rows < 1 || columns < 1 || columns > 20) throw new ProseError('A table has at least one row, and 1 to 20 columns.')
        prose.insertTable(index, rows, columns)
        return {}
      }
      case 'insertTableRow': {
        const { prose, start, row, column } = cellIn(paper, given)
        prose.addRow(start, row, column, given.insertBelow === true)
        return {}
      }
      case 'insertTableColumn': {
        const { prose, start, row, column } = cellIn(paper, given)
        prose.addColumn(start, row, column, given.insertRight === true)
        return {}
      }
      case 'deleteTableRow': {
        const { prose, start, row, column } = cellIn(paper, given)
        prose.removeRow(start, row, column)
        return {}
      }
      case 'deleteTableColumn': {
        const { prose, start, row, column } = cellIn(paper, given)
        prose.removeColumn(start, row, column)
        return {}
      }
      case 'createNamedRange': {
        const { prose, from, to } = rangeIn(paper, given)
        const name = wordsIn(given, 'name')
        if (name.length < 1 || name.length > 256) throw new ProseError('The name of a named range has 1 to 256 characters.')
        if (from >= to || to > prose.length) throw new ProseError(`Index ${to} must be less than the end index of the referenced segment, ${prose.length}.`)
        const id = freshId('kix.')
        prose.named.push({ id, name, from, to })
        return { createNamedRange: { namedRangeId: id } }
      }
      case 'deleteNamedRange':
      case 'replaceNamedRangeContent': {
        const [id, name] = [given.namedRangeId, kind === 'deleteNamedRange' ? given.name : given.namedRangeName]
        if ((id === undefined) === (name === undefined)) throw new ProseError('Either the name or the ID of the named range must be given.')
        const all = tabsIn(paper, given.tabsCriteria).flatMap(segments)
        if (id !== undefined && !all.some(prose => prose.named.some(range => range.id === id))) throw new ProseError(`The named range with ID ${String(id).slice(0, 60)} does not exist.`)
        const wanted = (range: { id: string; name: string }) => (id === undefined ? range.name === name : range.id === id)
        for (const prose of all) {
          if (kind === 'deleteNamedRange') prose.named = prose.named.filter(range => !wanted(range))
          else for (const { id: one } of prose.named.filter(wanted)) {
            const range = prose.named.find(other => other.id === one)
            if (range) prose.put(range, cleaned(wordsIn(given, 'text')))
          }
        }
        return {}
      }
      case 'createHeader':
      case 'createFooter': {
        const tab = tabIn(paper, isRecord(given.sectionBreakLocation) ? given.sectionBreakLocation.tabId : undefined)
        const [all, name] = kind === 'createHeader' ? [tab.headers, 'header'] as const : [tab.footers, 'footer'] as const
        if (given.type !== 'DEFAULT') throw new ProseError(`The type of the ${name} must be DEFAULT.`)
        if (all.size > 0) throw new ProseError(`Default ${name} already exists. ID: ${[...all.keys()][0]}.`)
        const id = freshId('kix.')
        all.set(id, new Prose())
        return { [kind]: { [`${name}Id`]: id } }
      }
      case 'deleteHeader':
      case 'deleteFooter': {
        const tab = tabIn(paper, given.tabId)
        const [all, name] = kind === 'deleteHeader' ? [tab.headers, 'header'] as const : [tab.footers, 'footer'] as const
        const id = given[`${name}Id`]
        if (typeof id !== 'string' || !all.delete(id)) throw new ProseError(`The ${name} with ID ${String(id).slice(0, 60)} does not exist.`)
        return {}
      }
      case 'createFootnote': {
        const { tab, prose, body, index } = placeIn(paper, given)
        if (!body) throw new ProseError('Footnotes can only be inserted in the body.')
        const id = freshId('kix.')
        prose.insertObject(index, { _note: id })
        // "The new Footnote segment will contain a space followed by a newline character"
        tab.notes.set(id, new Prose([{ kind: 'paragraph', runs: [[' ', '{}']], paragraph: { style: '{"namedStyleType":"NORMAL_TEXT"}', bullet: null } }]))
        return { createFootnote: { footnoteId: id } }
      }
      case 'insertInlineImage': {
        const { tab, prose, index } = placeIn(paper, given)
        if ([...tab.notes.values()].includes(prose)) throw new ProseError('Inline images cannot be inserted inside a footnote.')
        const picture = pictureFrom(wordsIn(given, 'uri'))
        const size = isRecord(given.objectSize) ? given.objectSize : {}
        const [width, height] = (['width', 'height'] as const).map(name => (isRecord(size[name]) && typeof size[name].magnitude === 'number' && size[name].magnitude > 0 ? size[name].magnitude : null))
        const scale = width && height ? null : width ? width / picture.width : height ? height / picture.height : 1
        const id = freshId('kix.')
        tab.pictures.set(id, { ...picture, width: scale === null ? width! : picture.width * scale, height: scale === null ? height! : picture.height * scale })
        prose.insertObject(index, { _image: id })
        return { insertInlineImage: { objectId: id } }
      }
      case 'replaceImage': {
        const tab = tabIn(paper, given.tabId)
        const old = tab.pictures.get(String(given.imageObjectId))
        if (!old || !heldIn(tab).pictures.includes(String(given.imageObjectId))) throw new ProseError(`The image with ID ${String(given.imageObjectId).slice(0, 60)} does not exist.`)
        if (old.path === null) throw new ProseError(`The object with ID ${String(given.imageObjectId).slice(0, 60)} is not an image.`)
        if (given.imageReplaceMethod !== undefined && given.imageReplaceMethod !== 'CENTER_CROP') throw new ProseError('imageReplaceMethod is CENTER_CROP.')
        const { path, source } = pictureFrom(wordsIn(given, 'uri'))
        tab.pictures.set(String(given.imageObjectId), { ...old, path, source })
        return {}
      }
      case 'updateTableCellStyle': {
        const { prose, start, row, column, rows, columns } = cellsIn(paper, given)
        const style = isRecord(given.tableCellStyle) ? given.tableCellStyle : {}
        const fields = fieldsIn(given, CELL_STYLE)
        prose.styleTable(start, (r, c) => c !== null && r >= row && r < row + rows && c >= column && c < column + columns, look => lookOf(changeStyle(look, style, fields)))
        return {}
      }
      case 'updateTableRowStyle': {
        const { prose, start } = tableIn(paper, given)
        const rows = linesIn(given, 'rowIndices')
        const style = isRecord(given.tableRowStyle) ? given.tableRowStyle : {}
        const fields = fieldsIn(given, 'minRowHeight,preventOverflow,tableHeader')
        if (fields.includes('tableHeader') && given.fields !== '*') throw new ProseError('The field tableHeader is read-only: use pinTableHeaderRows.')
        prose.styleTable(start, (r, c) => c === null && (rows === null || rows.includes(r)), look => lookOf(changeStyle(look, style, fields)))
        return {}
      }
      case 'updateTableColumnProperties': {
        const { prose, start } = tableIn(paper, given)
        const wanted = linesIn(given, 'columnIndices')
        const style = isRecord(given.tableColumnProperties) ? given.tableColumnProperties : {}
        const fields = fieldsIn(given, 'width,widthType')
        if (isRecord(style.width) && typeof style.width.magnitude === 'number' && style.width.magnitude < 5) throw new ProseError('The width of a column is at least 5 points.')
        prose.columns(start, all => all.forEach((column, n) => { if (wanted === null || wanted.includes(n)) all[n] = { ...column, ...Object.fromEntries(fields.map(field => [field, style[field]])) } }))
        return {}
      }
      case 'pinTableHeaderRows': {
        const { prose, start } = tableIn(paper, given)
        const count = indexIn(given, 'pinnedHeaderRowsCount')
        prose.styleTable(start, (_, c) => c === null, look => lookOf({ ...(JSON.parse(look) as Json), tableHeader: undefined }))
        prose.styleTable(start, (r, c) => c === null && r < count, look => lookOf({ ...(JSON.parse(look) as Json), tableHeader: true }))
        return {}
      }
      case 'mergeTableCells': {
        const { prose, start, row, column, rows, columns } = cellsIn(paper, given)
        if (!isRecord(given.tableRange)) throw new ProseError('tableRange is needed.')
        prose.merge(start, row, column, rows, columns)
        return {}
      }
      case 'insertComment': {
        const { prose, from, to } = rangeIn(paper, given)
        if (from >= to || to > prose.length) throw new ProseError(`Index ${to} must be less than the end index of the referenced segment, ${prose.length}.`)
        const thread: Thread = { id: freshId('AAAB'), anchor: freshId('kix.'), quote: prose.signs.slice(from, to).replace(/[\u000C\u000E\u0010\u0011\u0012\u001C\uE907]/g, '').trim(), isDone: false, posts: [newPost(by, postText(wordsIn(given, 'content'), true))] }
        const assignee = wordsIn(given, 'assigneeEmailAddress')
        if (assignee) {
          if (!/^[^\s@]+@[^\s@]+$/.test(assignee)) throw new ProseError('The assignee is an email address.')
          thread.posts[0]!.assignee = assignee
        }
        prose.anchors.push({ id: thread.anchor, name: '', from, to })
        paper.threads.push(thread)
        return { insertComment: { commentThread: threadOf(thread, by) } }
      }
      case 'addCommentReply': {
        const { posts, thread } = placeOfPost(paper, given)
        const post = isRecord(given.post) ? given.post : {}
        const action = post.commentAction
        if (action !== undefined && action !== 'RESOLVE' && action !== 'REOPEN' && action !== 'NO_COMMENT_ACTION_CHANGE') throw new ProseError(`Invalid commentAction: ${String(action).slice(0, 40)}`)
        const acts = action === 'RESOLVE' || action === 'REOPEN'
        if (acts && !thread) throw new ProseError('commentAction is only for a comment.')
        const made: Post = { ...newPost(by, postText(wordsIn(post, 'content'), !acts)), ...(acts ? { action } : {}) }
        if (post.assigneeEmail !== undefined) {
          if (!thread?.posts[0]!.assignee) throw new ProseError('The head post of this thread has no assignee.')
          made.assignee = wordsIn(post, 'assigneeEmail')
        }
        posts.push(made)
        if (thread && acts) thread.isDone = action === 'RESOLVE'
        return { addCommentReply: { post: postOf(made, by, 'commentAction') } }
      }
      case 'deleteComment': {
        const thread = placeOfPost(paper, { commentId: given.commentId ?? '' }).thread!
        if (thread.posts[0]!.by.id !== by.id) throw new ProseError('Only the author of the head post can delete the comment.')
        paper.threads = paper.threads.filter(one => one !== thread)
        for (const prose of paper.tabs.flatMap(segments)) prose.anchors = prose.anchors.filter(range => range.id !== thread.anchor)
        return {}
      }
      case 'deleteCommentReply':
      case 'updateCommentPost': {
        const { posts, thread } = placeOfPost(paper, given)
        const at = posts.findIndex(post => post.id === given.postId)
        if (at < 0) throw new ProseError(`The post with ID ${String(given.postId).slice(0, 60)} was not found.`)
        if (posts[at]!.by.id !== by.id) throw new ProseError('The requesting user is not the author of the post.')
        if (at === 0 && (kind === 'deleteCommentReply' || !thread)) throw new ProseError('The head post cannot be changed like this.')
        if (kind === 'updateCommentPost') Object.assign(posts[at]!, { text: postText(wordsIn(given, 'content'), true), changed: around.now().getTime() })
        else if (posts[at]!.action || posts[at]!.assignee) throw new ProseError('A reply with an action or an assignee cannot be deleted.')
        else posts.splice(at, 1)
        return {}
      }
      case 'acceptSuggestion':
      case 'rejectSuggestion':
      case 'deleteSuggestion': {
        const proposal = proposalIn(paper, given)
        const isOwn = proposal.posts[0]!.by.id === by.id
        if (kind === 'deleteSuggestion' && !isOwn) throw new GoogleError(403, 'forbidden', 'Only the author of the suggestion can delete it.')
        settled(paper, kind === 'acceptSuggestion', proposal.id)
        if (kind === 'deleteSuggestion') paper.proposals = paper.proposals.filter(one => one !== proposal)
        else {
          proposal.status = kind === 'acceptSuggestion' ? 'ACCEPTED' : 'REJECTED'
          proposal.posts.push({ ...newPost(by, ''), action: kind === 'acceptSuggestion' ? 'ACCEPT' : 'REJECT' })
        }
        return {}
      }
      case 'addDocumentTab': {
        const wanted = isRecord(given.tabProperties) ? given.tabProperties : {}
        const parent = wanted.parentTabId === undefined ? null : tabIn(paper, wanted.parentTabId).id
        let level = 0
        for (let up = parent; up !== null; up = tabIn(paper, up).parent) level++
        if (level > 2) throw new ProseError('Tabs can be nested up to three levels.')
        const tab = { ...emptyTab(freshId('t.'), wordsIn(wanted, 'title') || `Tab ${paper.tabs.length + 1}`, parent), emoji: typeof wanted.iconEmoji === 'string' ? wanted.iconEmoji : null }
        const beside = paper.tabs.filter(one => one.parent === parent)
        const index = wanted.index === undefined ? beside.length : indexIn(wanted, 'index')
        if (index < 0 || index > beside.length) throw new ProseError(`The index of a tab is 0 to ${beside.length} here.`)
        paper.tabs.splice(index === beside.length ? paper.tabs.length : paper.tabs.indexOf(beside[index]!), 0, tab)
        return { addDocumentTab: { tabProperties: propertiesOf(tab, index, level) } }
      }
      case 'updateDocumentTabProperties': {
        const wanted = isRecord(given.tabProperties) ? given.tabProperties : {}
        if (wanted.tabId === undefined) throw new ProseError('The ID of the tab is needed.')
        const tab = tabIn(paper, wanted.tabId)
        const fields = fieldsIn(given, 'title,iconEmoji')
        if (fields.includes('title')) tab.title = wordsIn(wanted, 'title')
        if (fields.includes('iconEmoji')) tab.emoji = typeof wanted.iconEmoji === 'string' ? wanted.iconEmoji : null
        return {}
      }
      default: {
        // deleteTab: "If the tab has child tabs, they are deleted as well"
        if (given.tabId === undefined) throw new ProseError('The ID of the tab is needed.')
        const gone = new Set([tabIn(paper, given.tabId).id])
        for (const tab of [...paper.tabs, ...paper.tabs]) if (tab.parent && gone.has(tab.parent)) gone.add(tab.id)
        if (gone.size === paper.tabs.length) throw new ProseError('A document must have at least one tab.')
        paper.tabs = paper.tabs.filter(tab => !gone.has(tab.id))
        return {}
      }
    }
  }
  /** What each revision has changed, so that a batch for an older one finds its places again: the last 100 of each document. */
  const history = new WeakMap<Item, { from: string; to: string; paper: Paper; moves: Map<string, readonly Moved[][]> }[]>()
  function save(item: Item, paper: Paper, by: Account): void {
    const from = revisionOf(item)
    const before = paperIn(item)
    item.content = paper
    drive.touch(item, by)
    const moves = new Map(paper.tabs.flatMap(tab => parted(tab).map(([id, prose]) => [`${tab.id}/${id}`, prose.moves] as const)))
    history.set(item, [...(history.get(item) ?? []), { from, to: revisionOf(item), paper: before, moves }].slice(-100))
  }
  /** A person who types while the app works. */
  let typing: { item: Item; by: Account; at: string; text: string; before: 'reads' | 'writes'; times: number }[] = []
  let tooOld = 0
  let commentsFail = 0
  function typed(item: Item, by: Account, at: string, text: string): void {
    const paper = copyPaper(paperIn(item))
    const all = paper.tabs.flatMap(segments)
    if (at === 'start' || at === 'end') all.find(prose => prose.section)!.insert(at === 'start' ? 1 : paper.tabs[0]!.body.length - 1, text)
    else {
      const prose = all.find(one => one.signs.includes(at))
      if (!prose) throw new BadCommand(`the document does not hold ${JSON.stringify(at.slice(0, 60))}`)
      prose.insert(prose.signs.indexOf(at) + at.length, text)
    }
    save(item, paper, by)
  }
  function whileTyping(item: Item, before: 'reads' | 'writes'): void {
    for (const one of typing) if (one.item === item && one.before === before && one.times-- > 0) typed(item, one.by, one.at, one.text)
    typing = typing.filter(one => one.times > 0)
  }
  const place = (index: number, moves: readonly Moved[][], isEnd: boolean): number => moves.reduce((at, edits) => {
    let by = 0
    for (const { from, to, put } of edits) {
      if (at < from || (at === from && (isEnd || to > from))) break
      if (at < to) return from + by + (isEnd ? put : 0)
      by += put - (to - from)
    }
    return at + by
  }, index)
  /** The same changes as they are after others: each place is moved by what the others did before it. */
  const after = (moves: readonly Moved[][], others: readonly Moved[][]): Moved[][] => {
    let around = [...others]
    return moves.map(edits => {
      const moved = edits.map(edit => ({ from: place(edit.from, around, false), to: Math.max(place(edit.from, around, false), place(edit.to, around, true)), put: edit.put }))
      around = around.map(other => other.map(edit => ({ from: place(edit.from, [edits], false), to: Math.max(place(edit.from, [edits], false), place(edit.to, [edits], true)), put: edit.put })))
      return moved
    })
  }
  /**
   * "If collaborator changes have occurred after the document was read using the API, the changes produced by this write request are applied against
   * the collaborator changes": the places of the requests count in the older revision, and are moved with the text.
   */
  function merged(item: Item, target: string, requests: readonly { kind: string; given: Json }[], by: Account): { paper: Paper; run: (kind: string, given: Json) => Json } {
    const all = history.get(item) ?? []
    const at = all.findIndex(one => one.from === target)
    if (at < 0 || all.at(-1)!.to !== revisionOf(item)) throw invalid('The target revision ID is too far behind the latest revision of the document.', { state: 'FAILED_PRECONDITION' })
    const [paper, old] = [copyPaper(paperIn(item)), copyPaper(all[at]!.paper)]
    const others = new Map<string, Moved[][]>()
    for (const { moves } of all.slice(at)) for (const [id, some] of moves) others.set(id, [...(others.get(id) ?? []), ...some])
    if (requests.some(({ kind }) => /DocumentTab|deleteTab/.test(kind))) throw bad('The made-up Docs does not move the changes of tabs to a newer revision.')
    return {
      paper,
      run(kind, given) {
        const lengths = new Map(old.tabs.flatMap(tab => parted(tab).map(([id, prose]) => [`${tab.id}/${id}`, prose.moves.length] as const)))
        const shift = (value: unknown): unknown => {
          if (!isRecord(value)) return value
          const moves = others.get(`${tabIn(old, value.tabId).id}/${typeof value.segmentId === 'string' ? value.segmentId : ''}`) ?? []
          return Object.fromEntries(Object.entries(value).map(([name, held]) => [name, (name === 'index' || name === 'startIndex') && typeof held === 'number' ? place(held, moves, false) : name === 'endIndex' && typeof held === 'number' ? place(held, moves, true) : name === 'tableStartLocation' || name === 'tableCellLocation' ? shift(held) : held]))
        }
        const placed = Object.fromEntries(Object.entries(given).map(([name, value]) => [name, ['location', 'range', 'tableStartLocation', 'tableCellLocation', 'tableRange'].includes(name) ? shift(value) : value]))
        const reply = one(paper, kind, placed, by)
        one(old, kind, given, by)
        for (const [id, prose] of old.tabs.flatMap(tab => parted(tab).map(([part, prose]) => [`${tab.id}/${part}`, prose] as const))) {
          const own = prose.moves.slice(lengths.get(id) ?? 0)
          if (own.length > 0 && others.has(id)) others.set(id, after(others.get(id)!, own))
        }
        return reply
      },
    }
  }
  function batch(c: GoogleCall): Answer {
    const { mode, beside, requests, control } = askedIn(c)
    // Nobody finds written whether a commenter may use this method. The editor lets them comment and suggest
    const item = drive.open(c, c.at.id!, mode === 'SUGGEST' || beside ? 'commenter' : 'writer', DOCUMENT, WIDE)
    whileTyping(item, 'writes')
    if (tooOld > 0 && tooOld-- > 0) typed(item, item.owner ?? c.account, 'end', '.')
    const isLatest = (revision: unknown) => revision === revisionOf(item)
    // "If the document was modified since the API read request, the write request isn't processed and it returns an error"
    if (control.requiredRevisionId !== undefined && !isLatest(control.requiredRevisionId)) throw invalid('The required revision ID does not match the latest revision of the document.', { state: 'FAILED_PRECONDITION' })
    const isOld = control.targetRevisionId !== undefined && !isLatest(control.targetRevisionId)
    if (isOld && tooOld > 0) throw invalid('The target revision ID is too far behind the latest revision of the document.', { state: 'FAILED_PRECONDITION' })
    // What names no place has to be moved nowhere
    const names = requests.some(({ given }) => ['range', 'location', 'tableCellLocation', 'tableStartLocation', 'tableRange'].some(name => given[name] !== undefined))
    const { paper, run } = isOld && names && mode === 'EDIT' ? merged(item, String(control.targetRevisionId), requests, c.account) : { paper: copyPaper(paperIn(item)), run: null }
    if (isOld && mode === 'SUGGEST') throw bad('The made-up Docs does not move suggestions to a newer revision.')
    const mine = new Set<string>()
    const suggested: { created: string[]; updated: string[] }[] = []
    const replies = BATCH.run(requests, (kind, given) => {
      if (mode !== 'SUGGEST' || BESIDE.includes(kind)) return run ? run(kind, given) : one(paper, kind, given, c.account)
      suggested.push(suggest(paper, kind, given, c.account, mine))
      return {}
    })
    if (paper.tabs.flatMap(segments).reduce((sum, prose) => sum + prose.length, 0) > MOST) throw bad(`A document has at most ${MOST} characters.`)
    // "The document model changes might be successfully committed, but the associated comments or suggestions might fail to save"
    const concernsPeople = mode === 'SUGGEST' || requests.some(({ kind }) => BESIDE.includes(kind) || kind === 'acceptSuggestion')
    const isLost = concernsPeople && commentsFail > 0 && commentsFail-- > 0
    if (isLost) {
      const before = copyPaper(paperIn(item))
      ;[paper.threads, paper.proposals] = [before.threads, before.proposals]
      for (const prose of paper.tabs.flatMap(segments)) prose.anchors = prose.anchors.filter(range => before.threads.some(thread => thread.anchor === range.id))
      if (mode === 'SUGGEST') paper.tabs = before.tabs
    }
    // A comment is no change of the text: the revision stays
    if (requests.every(({ kind }) => BESIDE.includes(kind) && !kind.endsWith('Suggestion'))) item.content = paper
    else save(item, paper, c.account)
    return {
      status: 200,
      body: {
        replies: isLost ? replies.map(() => ({})) : replies, ...(mayDo(c.account, item).writes ? { writeControl: { requiredRevisionId: revisionOf(item) } } : {}), documentId: item.id,
        commentUpdateState: !concernsPeople ? 'NO_UPDATES_REQUESTED' : isLost ? 'ALL_FAILED_UNKNOWN_REASON' : 'ALL_SAVED',
        ...(mode === 'SUGGEST' && !isLost ? { suggestionResponses: suggested.map(({ created, updated }) => ({ ...(created.length > 0 ? { createdSuggestionIds: created } : {}), ...(updated.length > 0 ? { updatedSummarySuggestionIds: updated } : {}) })) } : {}),
      },
    }
  }
  function askedIn(c: { body: Json }) {
    const control = controlIn(c.body.writeControl, ['requiredRevisionId', 'targetRevisionId', 'writeMode'])
    if (control.requiredRevisionId !== undefined && control.targetRevisionId !== undefined) throw bad('Invalid value at \'write_control\' (oneof), oneof field \'control\' is already set. Cannot set \'targetRevisionId\'')
    const mode = control.writeMode ?? 'EDIT'
    if (mode !== 'EDIT' && mode !== 'SUGGEST' && mode !== 'WRITE_MODE_UNSPECIFIED') throw bad(`Invalid value at 'write_control.write_mode' (type.googleapis.com/google.apps.docs.v1.WriteControl.WriteMode), "${String(mode).slice(0, 40)}"`)
    const requests = BATCH.read(c.body.requests)
    return { control, requests, mode: mode === 'SUGGEST' ? 'SUGGEST' as const : 'EDIT' as const, beside: requests.every(({ kind }) => BESIDE.includes(kind)) }
  }

  const DOCUMENT_FIELDS = ['body', 'commentsViewMode', 'documentId', 'documentStyle', 'footers', 'footnotes', 'headers', 'inlineObjects', 'lists', 'namedRanges', 'namedStyles', 'positionedObjects', 'revisionId', 'suggestionsViewMode', 'tabs', 'title']
  const routes: Route[] = [
    // "Other fields in the request, including any provided content, are ignored"
    { on: 'POST /v1/documents', scopes: WRITE, body: DOCUMENT_FIELDS, run: c => shown(c, drive.create(c, DOCUMENT, typeof c.body.title === 'string' && c.body.title !== '' ? c.body.title : 'Untitled document')) },
    { on: 'GET /v1/documents/{id}', scopes: READ, query: ['includeTabsContent', 'suggestionsViewMode', 'commentsViewMode'], run: c => {
      const item = drive.open(c, c.at.id!, 'reader', DOCUMENT, WIDE)
      whileTyping(item, 'reads')
      return shown(c, item)
    } },
    { on: 'POST /v1/documents/{id}:batchUpdate', scopes: WRITE, body: ['requests', 'writeControl'], run: batch },
  ]

  const itemIn = (input: Input): Item => {
    const wanted = textIn(input, 'document')
    const item = drive.store.items.get(wanted) ?? [...drive.store.items.values()].find(one => one.name === wanted && one.mime === DOCUMENT)
    if (!item || item.mime !== DOCUMENT) throw new BadCommand(`there is no document ${JSON.stringify(wanted.slice(0, 60))}`)
    return item
  }
  const personIn = (input: Input, item: Item): Account => (input.by === undefined ? (item.owner ?? accountIn('mia')) : accountIn(input.by))
  const timesIn = (input: Input): number => {
    const times = input.times ?? 1
    if (typeof times !== 'number' || !Number.isInteger(times) || times < 0 || times > 1000) throw new BadCommand('times is a number from 0 to 1000')
    return times
  }
  /** A line of a person that the interface refuses is a mistake of the test. */
  const tried = <T>(run: () => T): T => {
    try {
      return run()
    } catch (error) {
      if (error instanceof ProseError || error instanceof GoogleError) throw new BadCommand(error.message)
      throw error
    }
  }
  const CHIPS: Record<string, (words: string) => Json> = {
    person: words => ({ person: { personId: freshId('kix.'), personProperties: { name: words, email: `${words.toLowerCase().replace(/[^a-z]+/g, '.')}@acme.test` } } }),
    date: words => ({ dateElement: { dateId: freshId('kix.'), dateElementProperties: { timestamp: `${words}T12:00:00Z`, displayText: words, dateFormat: 'DATE_FORMAT_ISO8601' } } }),
    file: words => ({ richLink: { richLinkId: freshId('kix.'), richLinkProperties: { title: words, uri: `https://docs.google.com/document/d/${freshId('1')}/edit`, mimeType: DOCUMENT } } }),
    line: () => ({ horizontalRule: {} }),
    formula: () => ({ equation: {} }),
  }
  const commands: Record<string, Command> = {
    type_in_document: {
      takes: '{ "document": "<id or name>", "text": " today", "at"?: "start" | "end" | "<words of the document>", "by"?: "eddie", "before"?: "reads" | "writes", "times"?: 3 }: a person types, behind these words. With "before": each time that the app reads or writes the document, just before it, so many times',
      run(input) {
        onlyFields(input, 'document', 'text', 'at', 'by', 'before', 'times')
        const item = itemIn(input)
        const [by, at, text] = [personIn(input, item), textIn(input, 'at', 'end'), textIn(input, 'text')]
        if (input.before === undefined) tried(() => typed(item, by, at, text))
        else if (input.before !== 'reads' && input.before !== 'writes') throw new BadCommand('before is "reads" or "writes"')
        else typing.push({ item, by, at, text, before: input.before, times: timesIn(input) })
        return { id: item.id, revision: item.revision }
      },
    },
    change_document: {
      takes: '{ "document": "<id or name>", "requests": [{ "insertComment": { … } }], "by"?: "eddie", "suggest"?: true }: a person changes, comments or suggests, in the words of documents.batchUpdate',
      run(input) {
        onlyFields(input, 'document', 'requests', 'by', 'suggest')
        const item = itemIn(input)
        const by = personIn(input, item)
        return tried(() => {
          const { requests } = askedIn({ body: { requests: input.requests } })
          const paper = copyPaper(paperIn(item))
          const mine = new Set<string>()
          const replies = BATCH.run(requests, (kind, given) => (input.suggest === true ? { suggestion: suggest(paper, kind, given, by, mine) } : one(paper, kind, given, by)))
          save(item, paper, by)
          return { id: item.id, replies }
        })
      },
    },
    put_in_document: {
      takes: `{ "document": "<id or name>", "what": ${[...Object.keys(CHIPS), 'picture', 'drawing'].map(name => `"${name}"`).join(' | ')}, "at"?: "start" | "end" | "<words of the document>", "words"?: "Kim Example", "base64"?: "<a picture>" }: a person puts something in that is no text`,
      run(input) {
        onlyFields(input, 'document', 'what', 'at', 'words', 'base64')
        const item = itemIn(input)
        const [what, at, words] = [textIn(input, 'what'), textIn(input, 'at', 'end'), textIn(input, 'words', '')]
        const paper = copyPaper(paperIn(item))
        const tab = paper.tabs.find(one => at === 'start' || at === 'end' || parted(one).some(([, prose]) => prose.signs.includes(at)))
        if (!tab) throw new BadCommand(`the document does not hold ${JSON.stringify(at.slice(0, 60))}`)
        const prose = at === 'start' || at === 'end' ? tab.body : segments(tab).find(one => one.signs.includes(at))!
        const index = at === 'start' ? 1 : at === 'end' ? prose.length - 1 : prose.signs.indexOf(at) + at.length
        let held: Json
        if (what === 'picture' || what === 'drawing') {
          const picture = what === 'drawing' ? { path: null, source: null, width: 200, height: 100, title: words, about: '' } : keepPicture(Buffer.from(textIn(input, 'base64'), 'base64'))
          if (!picture) throw new BadCommand('these bytes are no PNG, JPEG or GIF')
          const id = freshId('kix.')
          tab.pictures.set(id, { ...picture, title: words })
          held = { _image: id }
        } else {
          if (!Object.hasOwn(CHIPS, what)) throw new BadCommand(`what is one of ${[...Object.keys(CHIPS), 'picture', 'drawing'].join(', ')}`)
          held = { _chip: CHIPS[what]!(words) }
        }
        tried(() => prose.insertObject(index, held))
        save(item, paper, item.owner ?? accountIn('mia'))
        return { id: item.id }
      },
    },
    docs_answer: {
      takes: '{ "too_old"?: 3, "comments_fail"?: 1 }: the next so many batches find a document that somebody has just changed, whatever revision they name; or their comments and suggestions are not saved',
      run(input) {
        onlyFields(input, 'too_old', 'comments_fail')
        if (input.too_old !== undefined) tooOld = timesIn({ times: input.too_old })
        if (input.comments_fail !== undefined) commentsFail = timesIn({ times: input.comments_fail })
        return { too_old: tooOld, comments_fail: commentsFail }
      },
    },
  }

  return {
    name: 'docs',
    hosts: [DOCS_HOST],
    errors: 'state',
    routes,
    commands,
    limit(c, route) {
      const what = route.on.startsWith('GET ') ? 'Read' : 'Write'
      const who = base.pay(`docs/${what}`, c, 1, LIMITS[what])
      return who === null ? null : quotaGone(`${what} requests per minute${who === 'person' ? ' per user' : ''}`)
    },
    state: () => ({ documents: [...drive.store.items.values()].filter(item => item.mime === DOCUMENT).map(item => ({ id: item.id, name: item.name, revision: item.revision, text: textOf(paperIn(item)).slice(0, 20_000) })) }),
    reset() {
      typing = []
      ;[tooOld, commentsFail] = [0, 0]
    },
    picture: (path, search) => keptAt(`https://${PICTURES_HOST}${path}${search}`) ?? null,
  }
}

export const DOCS_FOLLOWS = ['reference/rest', 'concepts/structure', 'how-tos/merge', 'how-tos/tabs', 'how-tos/best-practices', 'how-tos/suggestions', 'how-tos/images', 'limits'].map(page => `${DOCS}/${page}`)
export const DOCS_REFUSALS: readonly Refusal[] = [
  { what: 'A document that is not there, one that the person does not see, and a file of Word that lies in Drive', answer: '404 NOT_FOUND, 403 PERMISSION_DENIED, 400 FAILED_PRECONDITION', document: `${DOCS}/concepts/document` },
  { what: 'Reading without `includeTabsContent=true`: only the first tab, in the fields of before there were tabs', answer: '200', document: `${DOCS}/how-tos/tabs` },
  { what: 'A new document with content: only its title counts', answer: '200, and it is empty', document: `${DOCS}/reference/rest/v1/documents/create` },
  { what: 'A place that is not in a paragraph or beyond the end, an empty range, the last line end, half a table', answer: '400 INVALID_ARGUMENT: Invalid requests[0].insertText', document: `${DOCS}/reference/rest/v1/documents/request#DeleteContentRangeRequest` },
  { what: 'A batch in which one request is wrong', answer: '400 INVALID_ARGUMENT, and nothing of it is done', document: `${DOCS}/reference/rest/v1/documents/batchUpdate` },
  { what: 'A place of a template that is not in the document', answer: '200, and the reply is without `occurrencesChanged`', document: `${DOCS}/how-tos/merge` },
  { what: '`writeControl.requiredRevisionId` after somebody else changed the document', answer: '400 FAILED_PRECONDITION', document: `${DOCS}/how-tos/best-practices#establish-state-consistency` },
  { what: '`writeControl.targetRevisionId` of an older revision', answer: '200, and the places move with what others changed. Too far behind: 400 FAILED_PRECONDITION', document: `${DOCS}/how-tos/best-practices#establish-state-consistency` },
  { what: '`commentsViewMode` without the tabs, or beside a view without suggestions', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/how-tos/suggestions` },
  { what: 'Making a named range, a header or a tab only as a suggestion', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/how-tos/suggestions#unsupported_requests_in_suggest_mode` },
  { what: 'Deleting the comment or the suggestion of somebody else', answer: '400 INVALID_ARGUMENT, 403 PERMISSION_DENIED', document: `${DOCS}/reference/rest/v1/documents/request#DeleteCommentRequest` },
  { what: 'Comments and suggestions that could not be saved', answer: '200 with `commentUpdateState: ALL_FAILED_UNKNOWN_REASON`', document: `${DOCS}/how-tos/suggestions#comment_and_suggestion_update_status` },
  { what: 'A picture that is not on the open internet, whose address ended, or that is no PNG, JPEG or GIF', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/how-tos/images` },
  { what: 'A note at the foot, or a page break, in a header, a footer or a note', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/reference/rest/v1/documents/request#CreateFootnoteRequest` },
  { what: 'A tab, a header or a named range that is not there; a second header', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/how-tos/tabs` },
  { what: 'More than 300 reads or 60 writes a minute for one person, 3,000 and 600 for the project', answer: '429 RESOURCE_EXHAUSTED', document: `${DOCS}/limits` },
]
