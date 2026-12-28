/**
 * Google Docs v1 of the made-up Google Workspace (BAS-3, #1982): the documents that lie in its Drive.
 *
 * - https://developers.google.com/workspace/docs/api/reference/rest
 * - https://developers.google.com/workspace/docs/api/how-tos/merge (a document from a template)
 * - https://developers.google.com/workspace/docs/api/how-tos/best-practices (collaborators, tabs)
 * - https://developers.google.com/workspace/docs/api/limits
 */
import { randomBytes } from 'node:crypto'
import { isRecord, type Answer, type Refusal } from '../core.ts'
import { GOOGLE_DOCS, GoogleError, invalid, maskOf, quotaGone, type Api, type Base, type GoogleCall, type Route } from './base.ts'
import type { Drive, Editor } from './drive.ts'
import { DOCUMENT, type Item } from './drive-store.ts'
import { cleaned, lookOf, PAGE_BREAK, Prose, ProseError, type Block, type Paragraph } from './prose.ts'
import { BULLETS, htmlOf, linked, markdownOf, plainOf, readMarkdown, readPlain, readWord, wordOf, type List, type Sheaf } from './prose-files.ts'
import { scopesOf } from './scopes.ts'

const DOCS = `${GOOGLE_DOCS}/docs/api`
export const DOCS_HOST = 'docs.googleapis.com'
const WORD = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
/** "Up to 1.02 million characters": https://support.google.com/drive/answer/37603 */
const MOST = 1_020_000

interface Tab { id: string; title: string; parent: string | null; emoji: string | null; body: Prose; headers: Map<string, Prose>; footers: Map<string, Prose>; lists: Map<string, List> }
export interface Paper { tabs: Tab[] }

const freshId = (start: string) => `${start}${randomBytes(6).toString('hex')}`
const emptyTab = (id: string, title: string, parent: string | null = null): Tab => ({ id, title, parent, emoji: null, body: new Prose(undefined, true), headers: new Map(), footers: new Map(), lists: new Map() })
const paperOf = (sheaf: Sheaf): Paper => {
  const tab = { ...emptyTab('t.0', 'Tab 1'), body: new Prose(sheaf.parts, true), lists: sheaf.lists }
  if (sheaf.header) tab.headers.set(freshId('kix.'), new Prose(sheaf.header))
  if (sheaf.footer) tab.footers.set(freshId('kix.'), new Prose(sheaf.footer))
  return { tabs: [tab] }
}
const copyOf = (all: Map<string, Prose>) => new Map([...all].map(([id, prose]) => [id, prose.copy()]))
const copyPaper = (paper: Paper): Paper => ({ tabs: paper.tabs.map(tab => ({ ...tab, body: tab.body.copy(), headers: copyOf(tab.headers), footers: copyOf(tab.footers), lists: new Map(tab.lists) })) })
const segments = (tab: Tab): Prose[] => [...tab.headers.values(), tab.body, ...tab.footers.values()]
export const textOf = (paper: Paper): string => paper.tabs.flatMap(segments).map(prose => prose.text).join('')

export const DOC_EDITOR: Editor<Paper> = {
  mime: DOCUMENT,
  empty: () => ({ tabs: [emptyTab('t.0', 'Tab 1')] }),
  imports: ['text/plain', 'text/markdown', WORD],
  read(type, bytes) {
    const idOf = () => freshId('kix.')
    const sheaf = type === WORD ? readWord(bytes, idOf) : type === 'text/markdown' ? readMarkdown(new TextDecoder().decode(bytes), idOf) : readPlain(new TextDecoder().decode(bytes))
    return sheaf && paperOf(sheaf)
  },
  exports: { [WORD]: 'docx', 'text/plain': 'txt', 'text/markdown': 'md', 'text/html': 'html' },
  write(paper, type, _now, name) {
    // All tabs one after the other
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
    // Google begins a text with a byte order mark and ends its lines as Windows does
    if (type === 'text/plain') return Buffer.from(`\uFEFF${written.map(plainOf).join('\r\n')}`)
    if (type === 'text/markdown') return Buffer.from(written.map(markdownOf).join('\n'))
    return Buffer.from(htmlOf({ ...first, body: others.reduce((all, other) => (all.append(other.body), all), first.body.copy()), lists: new Map(written.flatMap(one => [...one.lists])) }, name))
  },
  text: textOf,
  copy: copyPaper,
}

// ── The interface ─────────────────────────────────────────────────────────────────────────

const READ = scopesOf('documents', 'documents.readonly', 'drive', 'drive.file', 'drive.readonly')
const WRITE = scopesOf('documents', 'drive', 'drive.file')
const WIDE = scopesOf('documents', 'documents.readonly', 'drive', 'drive.readonly')
const LIMITS = { Read: { project: 3000, person: 300 }, Write: { project: 600, person: 60 } }
const SUGGESTIONS = ['DEFAULT_FOR_CURRENT_ACCESS', 'SUGGESTIONS_INLINE', 'PREVIEW_SUGGESTIONS_ACCEPTED', 'PREVIEW_WITHOUT_SUGGESTIONS']
const NAMED_STYLES = ['NORMAL_TEXT', 'TITLE', 'SUBTITLE', 'HEADING_1', 'HEADING_2', 'HEADING_3', 'HEADING_4', 'HEADING_5', 'HEADING_6']
const PRESETS = [BULLETS, 'BULLET_DIAMONDX_ARROW3D_SQUARE', 'BULLET_CHECKBOX', 'BULLET_ARROW_DIAMOND_DISC', 'BULLET_STAR_CIRCLE_SQUARE', 'BULLET_ARROW3D_CIRCLE_SQUARE', 'BULLET_LEFTTRIANGLE_DIAMOND_DISC', 'BULLET_DIAMONDX_HOLLOWDIAMOND_SQUARE', 'BULLET_DIAMOND_CIRCLE_SQUARE', 'NUMBERED_DECIMAL_ALPHA_ROMAN', 'NUMBERED_DECIMAL_ALPHA_ROMAN_PARENS', 'NUMBERED_DECIMAL_NESTED', 'NUMBERED_UPPERALPHA_ALPHA_ROMAN', 'NUMBERED_UPPERROMAN_UPPERALPHA_DECIMAL', 'NUMBERED_ZERODECIMAL_ALPHA_ROMAN']
const TEXT_STYLE = 'backgroundColor,baselineOffset,bold,fontSize,foregroundColor,italic,link,smallCaps,strikethrough,underline,weightedFontFamily'
const PARAGRAPH_STYLE = 'alignment,avoidWidowAndOrphan,borderBetween,borderBottom,borderLeft,borderRight,borderTop,direction,headingId,indentEnd,indentFirstLine,indentStart,keepLinesTogether,keepWithNext,lineSpacing,namedStyleType,pageBreakBefore,shading,spaceAbove,spaceBelow,spacingMode,tabStops'
const [PLACE, SPAN, END, TABS] = ['location(index,segmentId,tabId)', 'range(startIndex,endIndex,segmentId,tabId)', 'endOfSegmentLocation(segmentId,tabId)', 'tabsCriteria(tabIds)']
const IN_TABLE = 'tableCellLocation(tableStartLocation(index,segmentId,tabId),rowIndex,columnIndex)'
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
  addDocumentTab: 'tabProperties(tabId,title,parentTabId,index,iconEmoji,nestingLevel)',
  updateDocumentTabProperties: 'tabProperties(tabId,title,parentTabId,index,iconEmoji,nestingLevel),fields',
  deleteTab: 'tabId',
}
const NAMES = new Map(Object.entries(REQUESTS).map(([name, fields]) => [name, maskOf(fields)]))
type Names = ReturnType<typeof maskOf>
/** The first name in a request that is not known, with the place where it stands. */
function oddIn(value: unknown, names: Names, where: string): string | null {
  if (!isRecord(value)) return null
  for (const [name, held] of Object.entries(value)) {
    if (!names.has(name)) return `Invalid JSON payload received. Unknown name "${name.slice(0, 80)}" at '${where}': Cannot find field.`
    const below = names.get(name)
    const odd = below ? oddIn(held, below, `${where}.${name}`) : null
    if (odd) return odd
  }
  return null
}

type Json = Record<string, unknown>
const DIMENSION = (magnitude: number) => ({ magnitude, unit: 'PT' })
const SIZES: Record<string, number> = { NORMAL_TEXT: 11, TITLE: 26, SUBTITLE: 15, HEADING_1: 20, HEADING_2: 16, HEADING_3: 14, HEADING_4: 12, HEADING_5: 11, HEADING_6: 11 }
const NAMED = { styles: NAMED_STYLES.map(namedStyleType => ({ namedStyleType, textStyle: { fontSize: DIMENSION(SIZES[namedStyleType]!), ...(namedStyleType === 'NORMAL_TEXT' ? { weightedFontFamily: { fontFamily: 'Arial', weight: 400 } } : {}) }, paragraphStyle: { namedStyleType, ...(namedStyleType === 'NORMAL_TEXT' ? { alignment: 'START', direction: 'LEFT_TO_RIGHT', lineSpacing: 115 } : {}) } })) }
/** "A list has at most 9 levels of nesting" */
const levelsOf = ({ ordered }: List) => ({ listProperties: { nestingLevels: Array.from({ length: 9 }, (_, n) => ({ bulletAlignment: 'START', glyphFormat: ordered ? `%${n}.` : `%${n}`, ...(ordered ? { glyphType: ['DECIMAL', 'ALPHA', 'ROMAN'][n % 3] } : { glyphSymbol: ['●', '○', '■'][n % 3] }), indentFirstLine: DIMENSION(18 + 36 * n), indentStart: DIMENSION(36 * (n + 1)), startNumber: 1 })) } })
/** A number 0 is left out, as in every answer of Google. */
const span = ({ start, end }: { start: number; end: number }) => ({ ...(start > 0 ? { startIndex: start } : {}), endIndex: end })

function contentOf(blocks: readonly Block[]): Json[] {
  return blocks.map((block): Json => {
    if (block.kind === 'section') return { endIndex: block.end, sectionBreak: { sectionStyle: { columnSeparatorStyle: 'NONE', contentDirection: 'LEFT_TO_RIGHT', sectionType: 'CONTINUOUS' } } }
    if (block.kind === 'table') {
      return { ...span(block), table: { rows: block.rows.length, columns: block.rows[0]!.cells.length, tableRows: block.rows.map(row => ({ ...span(row), tableCells: row.cells.map(cell => ({ ...span(cell), content: contentOf(cell.blocks), tableCellStyle: { rowSpan: 1, columnSpan: 1 } })), tableRowStyle: { minRowHeight: { unit: 'PT' } } })), tableStyle: { tableColumnProperties: block.rows[0]!.cells.map(() => ({ widthType: 'EVENLY_DISTRIBUTED' })) } } }
    }
    const { bullet, style } = block.paragraph
    return {
      ...span(block),
      paragraph: {
        elements: block.runs.map(run => ({ ...span({ start: run.start, end: run.start + run.text.length }), ...(run.text === PAGE_BREAK ? { pageBreak: { textStyle: JSON.parse(run.look) as Json } } : { textRun: { content: run.text, textStyle: JSON.parse(run.look) as Json } }) })),
        paragraphStyle: { ...(JSON.parse(style) as Json), direction: 'LEFT_TO_RIGHT' },
        ...(bullet ? { bullet: { listId: bullet.list, ...(bullet.level > 0 ? { nestingLevel: bullet.level } : {}), textStyle: {} } } : {}),
      },
    }
  })
}
/** The content of a tab. In a document of before there were tabs the same names stand in the document itself. */
function inTab(tab: Tab): Json {
  const edges = (all: Map<string, Prose>, name: string) => Object.fromEntries([...all].map(([id, prose]) => [id, { [name]: id, content: contentOf(prose.blocks()) }]))
  const named = Map.groupBy(segments(tab).flatMap(prose => prose.named.map(range => ({ ...range, segment: [...tab.headers, ...tab.footers].find(([, one]) => one === prose)?.[0] }))), range => range.name)
  const [header, footer] = [[...tab.headers.keys()][0], [...tab.footers.keys()][0]]
  return {
    body: { content: contentOf(tab.body.blocks()) },
    ...(tab.headers.size > 0 ? { headers: edges(tab.headers, 'headerId') } : {}), ...(tab.footers.size > 0 ? { footers: edges(tab.footers, 'footerId') } : {}),
    documentStyle: { background: { color: {} }, ...(header ? { defaultHeaderId: header } : {}), ...(footer ? { defaultFooterId: footer } : {}), pageNumberStart: 1, marginTop: DIMENSION(72), marginBottom: DIMENSION(72), marginRight: DIMENSION(72), marginLeft: DIMENSION(72), pageSize: { height: DIMENSION(841.89), width: DIMENSION(595.276) } },
    namedStyles: NAMED,
    ...(tab.lists.size > 0 ? { lists: Object.fromEntries([...tab.lists].map(([id, list]) => [id, levelsOf(list)])) } : {}),
    ...(named.size > 0 ? { namedRanges: Object.fromEntries([...named].map(([name, ranges]) => [name, { name, namedRanges: ranges.map(({ id, from, to, segment }) => ({ namedRangeId: id, name, ranges: [{ ...(segment ? { segmentId: segment } : {}), ...span({ start: from, end: to }), tabId: tab.id }] })) }])) } : {}),
  }
}

export function createDocs(base: Base, drive: Drive): Api {
  const bad = (message: string) => invalid(message)
  const paperIn = (item: Item) => item.content as Paper
  /** Nobody can count on how it looks. */
  const revisionOf = (item: Item) => `ALm37B${Buffer.from(`${item.id}/${item.revision}`).toString('base64url')}`

  function shown(c: GoogleCall, item: Item): Answer {
    const { tabs } = paperIn(item)
    const flag = (name: string) => {
      const given = c.query.get(name)
      if (given !== null && given !== 'true' && given !== 'false') throw bad(`Invalid value at '${name}' (TYPE_BOOL), "${given.slice(0, 40)}"`)
      return given === 'true'
    }
    const writes = (['owner', 'organizer', 'fileOrganizer', 'writer'] as string[]).includes(drive.store.access(c.account, item).role ?? '')
    const view = c.query.get('suggestionsViewMode') ?? 'DEFAULT_FOR_CURRENT_ACCESS'
    if (!SUGGESTIONS.includes(view)) throw bad(`Invalid value at 'suggestions_view_mode' (type.googleapis.com/google.apps.docs.v1.SuggestionsViewMode), "${view.slice(0, 40)}"`)
    if (!writes && (view === 'SUGGESTIONS_INLINE' || view === 'PREVIEW_SUGGESTIONS_ACCEPTED')) throw new GoogleError(403, 'forbidden', 'The caller does not have permission')
    const below = (parent: string | null, level = 0): Json[] => tabs.filter(tab => tab.parent === parent).map((tab, index) => {
      const children = below(tab.id, level + 1)
      return { tabProperties: propertiesOf(tab, index, level), ...(children.length > 0 ? { childTabs: children } : {}), documentTab: inTab(tab) }
    })
    return {
      status: 200,
      body: {
        title: item.name,
        // "If includeTabsContent is not provided, the text fields will be populated with content from the first tab only"
        ...(flag('includeTabsContent') ? { tabs: below(null) } : inTab(tabs[0]!)),
        // "Only populated if the user has edit access to the document"
        ...(writes ? { revisionId: revisionOf(item) } : {}),
        suggestionsViewMode: view === 'DEFAULT_FOR_CURRENT_ACCESS' ? (writes ? 'SUGGESTIONS_INLINE' : 'PREVIEW_WITHOUT_SUGGESTIONS') : view,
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
    const prose = id === undefined || id === '' ? tab.body : typeof id === 'string' ? (tab.headers.get(id) ?? tab.footers.get(id)) : undefined
    if (!prose) throw new ProseError(`Segment with ID ${String(id).slice(0, 60)} was not found.`)
    return { tab, prose, body: prose === tab.body }
  }
  const indexIn = (given: Json, name: string): number => {
    const value = given[name] ?? 0
    if (typeof value !== 'number' || !Number.isInteger(value)) throw new ProseError(`${name} is a whole number.`)
    return value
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
  const wordsIn = (given: Json, name: string): string => {
    const value = given[name] ?? ''
    if (typeof value !== 'string') throw new ProseError(`${name} is a text.`)
    return value
  }
  /** The fields that change, of those that a style has. */
  function fieldsIn(given: Json, all: string): string[] {
    const fields = wordsIn(given, 'fields')
    if (fields === '') throw new ProseError('At least one field must be listed in \'fields\'. (Use \'*\' to indicate all fields.)')
    const known = all.split(',')
    if (fields === '*') return known
    const names = fields.split(',').map(field => field.trim().split('.')[0]!.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()))
    const odd = names.find(name => !known.includes(name))
    if (odd !== undefined) throw new ProseError(`Invalid field: ${odd.slice(0, 60)}`)
    return names
  }
  function changeStyle(before: string, style: Json, fields: readonly string[]): Json {
    return { ...(JSON.parse(before) as Json), ...Object.fromEntries(fields.map(field => [field, style[field]])) }
  }
  function one(paper: Paper, kind: string, given: Json): Json {
    switch (kind) {
      case 'replaceAllText': {
        const what = isRecord(given.containsText) ? given.containsText : {}
        const find = wordsIn(what, 'text')
        if (find === '') throw new ProseError('The search text must not be empty.')
        if (what.searchByRegex === true) throw new ProseError('The made-up Docs does not search by a pattern.')
        const changed = tabsIn(paper, given.tabsCriteria).flatMap(segments).reduce((sum, prose) => sum + prose.replaceAll(find, wordsIn(given, 'replaceText'), what.matchCase === true), 0)
        // A number 0 is left out: the answer to a text that is not there is an empty record
        return { replaceAllText: changed === 0 ? {} : { occurrencesChanged: changed } }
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
        prose.each(from, to, ({ style }, start) => ({ style, bullet: { list, level: Math.min(8, /^\t*/.exec(prose.signs.slice(start, start + 9))![0].length) } }))
        // "These leading tabs are removed by this request"
        prose.rewrite(here.flatMap(({ start }) => {
          const tabs = /^\t*/.exec(prose.signs.slice(start, start + 9))![0].length
          return tabs === 0 ? [] : [{ from: start, to: start + tabs, signs: '', looks: [], paragraphs: [] }]
        }))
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
  function batch(c: GoogleCall): Answer {
    const item = drive.open(c, c.at.id!, 'writer', DOCUMENT, WIDE)
    const { requests, writeControl } = c.body
    const control = isRecord(writeControl) ? writeControl : {}
    const odd = Object.keys(control).find(name => !['requiredRevisionId', 'targetRevisionId', 'writeMode'].includes(name))
    if (odd) throw bad(`Invalid JSON payload received. Unknown name "${odd.slice(0, 80)}" at 'write_control': Cannot find field.`)
    if (control.requiredRevisionId !== undefined && control.targetRevisionId !== undefined) throw bad('Invalid value at \'write_control\' (oneof), oneof field \'control\' is already set. Cannot set \'targetRevisionId\'')
    if (control.writeMode === 'SUGGEST') throw bad('The made-up Docs does not play suggestions.')
    if (!Array.isArray(requests) || requests.length === 0) throw bad('Must specify at least one request.')
    // "If the document was modified since the API read request, the write request isn't processed and it returns an error"
    if (control.requiredRevisionId !== undefined && control.requiredRevisionId !== revisionOf(item)) throw invalid('The required revision ID does not match the latest revision of the document.', { state: 'FAILED_PRECONDITION' })
    const paper = copyPaper(paperIn(item))
    const kinds = requests.map((request, i) => {
      const [kind, given] = isRecord(request) ? (Object.entries(request)[0] ?? []) : []
      if (!kind || Object.keys(request as object).length !== 1) throw bad(`Invalid requests[${i}]: No request set.`)
      const names = NAMES.get(kind)
      if (!names) throw bad(`Invalid requests[${i}].${kind.slice(0, 60)}: the made-up Docs does not play it. It plays ${[...NAMES.keys()].join(', ')}.`)
      if (!isRecord(given)) throw bad(`Invalid value at 'requests[${i}].${kind}'`)
      const unknown = oddIn(given, names, `requests[${i}].${kind}`)
      if (unknown) throw bad(unknown)
      return { kind, given }
    })
    // Google counts the places of the older revision through the changes of the others. Here only what needs no place goes on
    if (control.targetRevisionId !== undefined && control.targetRevisionId !== revisionOf(item) && kinds.some(({ given }) => given.range !== undefined || given.location !== undefined || given.tableCellLocation !== undefined)) throw bad('The made-up Docs does not carry places over from an older revision (targetRevisionId): read the document again.')
    const replies = kinds.map(({ kind, given }, i) => {
      try {
        return one(paper, kind, given)
      } catch (error) {
        // "If any request is not valid, then the entire request will fail and nothing will be applied"
        if (error instanceof ProseError) throw bad(`Invalid requests[${i}].${kind}: ${error.message}`)
        throw error
      }
    })
    if (paper.tabs.flatMap(segments).reduce((sum, prose) => sum + prose.length, 0) > MOST) throw bad(`A document has at most ${MOST} characters.`)
    item.content = paper
    drive.touch(item, c.account)
    return { status: 200, body: { replies, writeControl: { requiredRevisionId: revisionOf(item) }, documentId: item.id } }
  }

  const DOCUMENT_FIELDS = ['body', 'commentsViewMode', 'documentId', 'documentStyle', 'footers', 'footnotes', 'headers', 'inlineObjects', 'lists', 'namedRanges', 'namedStyles', 'positionedObjects', 'revisionId', 'suggestionsViewMode', 'tabs', 'title']
  const routes: Route[] = [
    // "Other fields in the request, including any provided content, are ignored"
    { on: 'POST /v1/documents', scopes: WRITE, body: DOCUMENT_FIELDS, run: c => shown(c, drive.create(c, DOCUMENT, typeof c.body.title === 'string' && c.body.title !== '' ? c.body.title : 'Untitled document')) },
    { on: 'GET /v1/documents/{id}', scopes: READ, query: ['includeTabsContent', 'suggestionsViewMode', 'commentsViewMode'], run: c => shown(c, drive.open(c, c.at.id!, 'reader', DOCUMENT, WIDE)) },
    { on: 'POST /v1/documents/{id}:batchUpdate', scopes: WRITE, body: ['requests', 'writeControl'], run: batch },
  ]

  return {
    name: 'docs',
    hosts: [DOCS_HOST],
    errors: 'state',
    routes,
    commands: {},
    limit(c, route) {
      const what = route.on.startsWith('GET ') ? 'Read' : 'Write'
      const who = base.pay(`docs/${what}`, c, 1, LIMITS[what])
      return who === null ? null : quotaGone(`${what} requests per minute${who === 'person' ? ' per user' : ''}`)
    },
    state: () => ({ documents: [...drive.store.items.values()].filter(item => item.mime === DOCUMENT).map(item => ({ id: item.id, name: item.name, revision: item.revision, text: textOf(paperIn(item)).slice(0, 20_000) })) }),
    reset() {},
  }
}

export const DOCS_FOLLOWS = ['reference/rest', 'concepts/structure', 'how-tos/merge', 'how-tos/tabs', 'how-tos/best-practices', 'limits'].map(page => `${DOCS}/${page}`)
export const DOCS_REFUSALS: readonly Refusal[] = [
  { what: 'A document that is not there, one that the person does not see, and a file of Word that lies in Drive', answer: '404 NOT_FOUND, 403 PERMISSION_DENIED, 400 FAILED_PRECONDITION', document: `${DOCS}/concepts/document` },
  { what: 'Reading without `includeTabsContent=true`: only the first tab, in the fields of before there were tabs', answer: '200', document: `${DOCS}/how-tos/tabs` },
  { what: 'A new document with content: only its title counts', answer: '200, and it is empty', document: `${DOCS}/reference/rest/v1/documents/create` },
  { what: 'A place that is not in a paragraph or beyond the end, an empty range, the last line end, half a table', answer: '400 INVALID_ARGUMENT: Invalid requests[0].insertText', document: `${DOCS}/reference/rest/v1/documents/request#DeleteContentRangeRequest` },
  { what: 'A batch in which one request is wrong', answer: '400 INVALID_ARGUMENT, and nothing of it is done', document: `${DOCS}/reference/rest/v1/documents/batchUpdate` },
  { what: 'A place of a template that is not in the document', answer: '200, and the reply is without `occurrencesChanged`', document: `${DOCS}/how-tos/merge` },
  { what: '`writeControl.requiredRevisionId` after somebody else changed the document', answer: '400 FAILED_PRECONDITION', document: `${DOCS}/how-tos/best-practices#establish_state_consistency_with_writecontrol` },
  { what: 'A tab, a header or a named range that is not there; a second header', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/how-tos/tabs` },
  { what: 'More than 300 reads or 60 writes a minute for one person, 3,000 and 600 for the project', answer: '429 RESOURCE_EXHAUSTED', document: `${DOCS}/limits` },
]
