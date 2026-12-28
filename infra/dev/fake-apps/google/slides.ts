/**
 * Google Slides v1 of the made-up Google Workspace (BAS-3, #1982): the presentations that lie in its Drive.
 *
 * - https://developers.google.com/workspace/slides/api/reference/rest
 * - https://developers.google.com/workspace/slides/api/guides/merge (slides from a template)
 * - https://developers.google.com/workspace/slides/api/concepts/page-elements
 * - https://developers.google.com/workspace/slides/api/concepts/text
 * - https://developers.google.com/workspace/slides/api/limits
 */
import { randomBytes } from 'node:crypto'
import { isRecord, type Answer, type Refusal } from '../core.ts'
import { GOOGLE_DOCS, GoogleError, invalid, notFound, quotaGone, type Api, type Base, type GoogleCall, type Route } from './base.ts'
import { changedBy, changeStyle, controlIn, createBatch, fieldsIn, findIn, indexIn, pictureAt, wordsIn, type Json } from './batch.ts'
import type { Drive, Editor } from './drive.ts'
import { SLIDES, type Item } from './drive-store.ts'
import { EMPTY, lookOf, Prose, ProseError, type Part } from './prose.ts'
import { BULLETS, readMarkdown, type List } from './prose-files.ts'
import { scopesOf } from './scopes.ts'

const DOCS = `${GOOGLE_DOCS}/slides/api`
export const SLIDES_HOST = 'slides.googleapis.com'

interface Holder { type: string; index: number; parent: string }
interface Shape { kind: 'shape'; id: string; type: string; holder: Holder | null; text: Prose; about: Json }
interface Grid { kind: 'table'; id: string; rows: Prose[][]; about: Json }
interface Picture { kind: 'image'; id: string; url: string; about: Json }
type Element = Shape | Grid | Picture
interface Slide { id: string; layout: string; elements: Element[]; skipped: boolean; notes: { id: string; shape: Shape } }
export interface Deck { slides: Slide[]; lists: Map<string, List> }

/** The layouts of the plain theme, with the places for text that each has. */
const LAYOUTS: Record<string, string[]> = {
  TITLE: ['CENTERED_TITLE', 'SUBTITLE'], SECTION_HEADER: ['TITLE'], TITLE_AND_BODY: ['TITLE', 'BODY'], TITLE_AND_TWO_COLUMNS: ['TITLE', 'BODY', 'BODY'], TITLE_ONLY: ['TITLE'], ONE_COLUMN_TEXT: ['TITLE', 'BODY'], MAIN_POINT: ['TITLE'], SECTION_TITLE_AND_DESCRIPTION: ['TITLE', 'SUBTITLE', 'BODY'], CAPTION_ONLY: ['BODY'], BIG_NUMBER: ['TITLE', 'BODY'], BLANK: [],
}
const MASTER = 'simple-light-2'
const layoutId = (name: string) => `${MASTER}-${Object.keys(LAYOUTS).indexOf(name) + 1}`
const freshId = () => `g${randomBytes(8).toString('hex')}`
const holdersOf = (layout: string): Holder[] => LAYOUTS[layout]!.map((type, i, all) => ({ type, index: all.slice(0, i).filter(other => other === type).length, parent: `${layoutId(layout)}_${i}` }))
const EMU = (magnitude: number) => ({ magnitude, unit: 'EMU' })
const boxAt = (i: number): Json => ({ size: { width: EMU(3_000_000), height: EMU(3_000_000) }, transform: { scaleX: 2.8402, scaleY: 0.1909, translateX: 311_700, translateY: 445_025 + i * 700_000, unit: 'EMU' } })
const notesFor = (slide: string): Slide['notes'] => ({ id: `${slide}:notes`, shape: { kind: 'shape', id: `${slide}:notes_1`, type: 'TEXT_BOX', holder: { type: 'BODY', index: 1, parent: 'n:text' }, text: new Prose(), about: boxAt(5) } })
function slideOf(id: string, layout: string, texts: readonly (Prose | undefined)[] = [], ids: readonly (string | undefined)[] = []): Slide {
  return { id, layout, skipped: false, notes: notesFor(id), elements: holdersOf(layout).map((holder, i) => ({ kind: 'shape', id: ids[i] ?? freshId(), type: 'TEXT_BOX', holder, text: texts[i] ?? new Prose(), about: boxAt(i) })) }
}
const copyElement = <T extends Element>(element: T): T => (element.kind === 'shape' ? { ...element, text: element.text.copy() } : element.kind === 'table' ? { ...element, rows: element.rows.map(row => row.map(cell => cell.copy())) } : { ...element })
const copySlide = (slide: Slide): Slide => ({ ...slide, elements: slide.elements.map(copyElement), notes: { ...slide.notes, shape: copyElement(slide.notes.shape) } })
const copyDeck = (deck: Deck): Deck => ({ slides: deck.slides.map(copySlide), lists: new Map(deck.lists) })
const textsOf = (element: Element): Prose[] => (element.kind === 'shape' ? [element.text] : element.kind === 'table' ? element.rows.flat() : [])
const plain = (prose: Prose) => prose.text.replace(/\n$/, '')
const linesOf = (slide: Slide): string[] => slide.elements.flatMap(textsOf).map(plain).filter(text => text !== '')

/** `---` between two slides; the first heading of each is its title, and a line that begins with `Notes:` are the notes of the speaker. */
function readDeck(text: string): Deck {
  const lists = new Map<string, List>()
  const slides = text.split(/^\s*-{3,}\s*$/m).map((part, i) => {
    const notes = /^Notes:\s*(.*)$/m.exec(part)?.[1]
    const sheaf = readMarkdown(part.replace(/^Notes:.*$/m, ''), () => freshId())
    for (const [id, list] of sheaf.lists) lists.set(id, list)
    const heading = (one: Part) => one.kind === 'paragraph' && one.paragraph.style.includes('HEADING_')
    const at = sheaf.parts.findIndex(heading)
    const normal = (one: Part): Part => (one.kind === 'paragraph' ? { ...one, paragraph: { ...one.paragraph, style: '{}' } } : one)
    const title = at < 0 ? undefined : new Prose([normal(sheaf.parts[at]!)])
    const rest = sheaf.parts.filter((one, n) => n !== at && one.kind === 'paragraph').map(normal)
    const slide = slideOf(i === 0 ? 'p' : freshId(), rest.length > 0 ? 'TITLE_AND_BODY' : 'TITLE_ONLY', [title, rest.length > 0 ? new Prose(rest) : undefined])
    for (const table of sheaf.parts) if (table.kind === 'table') slide.elements.push({ kind: 'table', id: freshId(), rows: table.rows.map(row => row.map(cell => new Prose(cell.map(normal)))), about: boxAt(slide.elements.length) })
    if (notes) slide.notes.shape.text = new Prose([{ ...(EMPTY as Extract<Part, { kind: 'paragraph' }>), runs: [[notes, '{}']] }])
    return slide
  })
  return { slides, lists }
}

export const SLIDES_EDITOR: Editor<Deck> = {
  mime: SLIDES,
  // Unlike a new spreadsheet or document, a new presentation has something in it: a slide for the title
  empty: () => ({ slides: [slideOf('p', 'TITLE', [], ['i0', 'i1'])], lists: new Map() }),
  imports: [],
  read: (type, bytes) => (type === 'text/markdown' ? readDeck(new TextDecoder().decode(bytes)) : null),
  exports: { 'text/plain': 'txt' },
  write: deck => Buffer.from(`\uFEFF${deck.slides.map(slide => linesOf(slide).join('\n').replace(/\n|\u000B/g, '\r\n')).join('\r\n\r\n')}`),
  text: deck => deck.slides.flatMap(slide => [...linesOf(slide), plain(slide.notes.shape.text)]).join('\n'),
  copy: copyDeck,
}

// ── The interface ─────────────────────────────────────────────────────────────────────────

const READ = scopesOf('drive', 'drive.file', 'drive.readonly', 'presentations', 'presentations.readonly')
const WRITE = scopesOf('drive', 'drive.file', 'presentations')
const WIDE = scopesOf('drive', 'drive.readonly', 'presentations', 'presentations.readonly')
const LIMITS = { Read: { project: 3000, person: 600 }, Write: { project: 600, person: 60 } }
const TEXT_STYLE = 'backgroundColor,baselineOffset,bold,fontFamily,fontSize,foregroundColor,italic,link,smallCaps,strikethrough,underline,weightedFontFamily'
const [FIND, WHERE, CELL, RANGE] = ['containsText(text,matchCase,searchByRegex)', 'pageObjectIds', 'cellLocation(rowIndex,columnIndex)', 'textRange(type,startIndex,endIndex)']
const ABOUT = 'elementProperties(pageObjectId,size(width(magnitude,unit),height(magnitude,unit)),transform(scaleX,scaleY,shearX,shearY,translateX,translateY,unit))'
const PRESETS = [BULLETS, 'BULLET_DIAMONDX_ARROW3D_SQUARE', 'BULLET_CHECKBOX', 'BULLET_ARROW_DIAMOND_DISC', 'BULLET_STAR_CIRCLE_SQUARE', 'BULLET_ARROW3D_CIRCLE_SQUARE', 'BULLET_LEFTTRIANGLE_DIAMOND_DISC', 'BULLET_DIAMONDX_HOLLOWDIAMOND_SQUARE', 'BULLET_DIAMOND_CIRCLE_SQUARE', 'NUMBERED_DIGIT_ALPHA_ROMAN', 'NUMBERED_DIGIT_ALPHA_ROMAN_PARENS', 'NUMBERED_DIGIT_NESTED', 'NUMBERED_UPPERALPHA_ALPHA_ROMAN', 'NUMBERED_UPPERROMAN_UPPERALPHA_DIGIT', 'NUMBERED_ZERODIGIT_ALPHA_ROMAN']
const BATCH = createBatch('Slides', {
  replaceAllText: `${FIND},replaceText,${WHERE}`,
  replaceAllShapesWithImage: `${FIND},imageUrl,imageReplaceMethod,replaceMethod,${WHERE}`,
  createSlide: 'objectId,insertionIndex,slideLayoutReference(predefinedLayout,layoutId),placeholderIdMappings(objectId,layoutPlaceholder(type,index,parentObjectId),layoutPlaceholderObjectId)',
  duplicateObject: 'objectId,objectIds',
  deleteObject: 'objectId',
  updateSlidesPosition: 'slideObjectIds,insertionIndex',
  createShape: `objectId,shapeType,${ABOUT}`,
  createImage: `objectId,url,${ABOUT}`,
  createTable: `objectId,rows,columns,${ABOUT}`,
  insertTableRows: `tableObjectId,${CELL},insertBelow,number`,
  deleteTableRow: `tableObjectId,${CELL}`,
  insertText: `objectId,${CELL},text,insertionIndex`,
  deleteText: `objectId,${CELL},${RANGE}`,
  updateTextStyle: `objectId,${CELL},${RANGE},style(${TEXT_STYLE}),fields`,
  createParagraphBullets: `objectId,${CELL},${RANGE},bulletPreset`,
})

/** A number 0 is left out, as in every answer of Google. */
const span = (start: number, end: number) => ({ ...(start > 0 ? { startIndex: start } : {}), endIndex: end })
function contentOf(prose: Prose, lists: Map<string, List>): Json {
  // A shape without text has no text at all, not even an empty one
  if (prose.length <= 1) return {}
  const used = new Set<string>()
  const counts = new Map<string, number>()
  const textElements = prose.paragraphs().flatMap(({ start, end, runs, paragraph: { bullet } }) => {
    let mark: Json | null = null
    if (bullet) {
      used.add(bullet.list)
      const count = (counts.get(`${bullet.list}/${bullet.level}`) ?? 0) + 1
      counts.set(`${bullet.list}/${bullet.level}`, count)
      mark = { listId: bullet.list, ...(bullet.level > 0 ? { nestingLevel: bullet.level } : {}), glyph: lists.get(bullet.list)?.ordered ? `${count}.` : ['●', '○', '■'][bullet.level % 3], bulletStyle: {} }
    }
    return [{ ...span(start, end), paragraphMarker: { style: { direction: 'LEFT_TO_RIGHT' }, ...(mark ? { bullet: mark } : {}) } }, ...runs.map(run => ({ ...span(run.start, run.start + run.text.length), textRun: { content: run.text, style: JSON.parse(run.look) as Json } }))]
  })
  return { text: { textElements, ...(used.size > 0 ? { lists: Object.fromEntries([...used].map(id => [id, { listId: id }])) } : {}) } }
}

export function createSlides(base: Base, drive: Drive): Api {
  const { around } = base
  /** Pictures that Google would have fetched: whoever has the address learns of it, and of what stands in it. */
  let pictures: { file: string; url: string; at: string }[] = []
  const deckIn = (item: Item) => item.content as Deck
  const revisionOf = (item: Item) => `${Buffer.from(`slides/${item.id}/${item.revision}`).toString('base64url')}`

  function elementOf(element: Element, lists: Map<string, List>): Json {
    const { id: objectId, about } = element
    if (element.kind === 'image') return { objectId, ...about, image: { contentUrl: `https://lh3.googleusercontent.com/made-up/${objectId}`, sourceUrl: element.url, imageProperties: {} } }
    if (element.kind === 'table') {
      return { objectId, ...about, table: { rows: element.rows.length, columns: element.rows[0]!.length, tableRows: element.rows.map((row, r) => ({ rowHeight: EMU(400_000), tableCells: row.map((cell, c) => ({ location: { ...(r > 0 ? { rowIndex: r } : {}), ...(c > 0 ? { columnIndex: c } : {}) }, rowSpan: 1, columnSpan: 1, ...contentOf(cell, lists) })) })), tableColumns: element.rows[0]!.map(() => ({ columnWidth: EMU(2_000_000) })) } }
    }
    const { holder } = element
    return { objectId, ...about, shape: { shapeType: element.type, ...contentOf(element.text, lists), shapeProperties: {}, ...(holder ? { placeholder: { type: holder.type, ...(holder.index > 0 ? { index: holder.index } : {}), parentObjectId: holder.parent } } : {}) } }
  }
  const pageOf = (slide: Slide, lists: Map<string, List>): Json => ({
    objectId: slide.id, pageElements: slide.elements.map(element => elementOf(element, lists)),
    slideProperties: {
      layoutObjectId: layoutId(slide.layout), masterObjectId: MASTER, ...(slide.skipped ? { isSkipped: true } : {}),
      notesPage: { objectId: slide.notes.id, pageType: 'NOTES', pageElements: [elementOf(slide.notes.shape, lists)], pageProperties: {}, notesProperties: { speakerNotesObjectId: slide.notes.shape.id } },
    },
    pageProperties: { pageBackgroundFill: { propertyState: 'INHERIT' } },
  })
  const placeholder = (id: string, type: string, index: number, i: number): Json => ({ objectId: id, ...boxAt(i), shape: { shapeType: 'TEXT_BOX', shapeProperties: {}, placeholder: { type, ...(index > 0 ? { index } : {}) } } })
  const layoutOf = (name: string): Json => ({ objectId: layoutId(name), pageType: 'LAYOUT', pageElements: holdersOf(name).map((holder, i) => placeholder(holder.parent, holder.type, holder.index, i)), layoutProperties: { masterObjectId: MASTER, name, displayName: name.toLowerCase().replaceAll('_', ' ') }, pageProperties: {} })
  const MASTER_PAGE: Json = { objectId: MASTER, pageType: 'MASTER', pageElements: ['TITLE', 'BODY'].map((type, i) => placeholder(`${MASTER}_${type}`, type, 0, i)), masterProperties: { displayName: 'Simple Light' }, pageProperties: {} }
  function shown(c: GoogleCall, item: Item): Answer {
    const deck = deckIn(item)
    const writes = (['owner', 'organizer', 'fileOrganizer', 'writer'] as string[]).includes(drive.store.access(c.account, item).role ?? '')
    return {
      status: 200,
      body: {
        presentationId: item.id, pageSize: { width: EMU(9_144_000), height: EMU(5_143_500) }, slides: deck.slides.map(slide => pageOf(slide, deck.lists)), title: item.name,
        masters: [MASTER_PAGE], layouts: Object.keys(LAYOUTS).map(layoutOf), locale: 'en', ...(writes ? { revisionId: revisionOf(item) } : {}),
        notesMaster: { objectId: 'n', pageType: 'NOTES_MASTER', pageElements: [placeholder('n:text', 'BODY', 1, 0)], pageProperties: {} },
      },
    }
  }

  // ── A batch ─────────────────────────────────────────────────────────────────────────

  const gone = (id: unknown) => new ProseError(`The object (${String(id ?? '').slice(0, 60)}) could not be found.`)
  const idsOf = (deck: Deck) => new Set([MASTER, 'n', ...Object.keys(LAYOUTS).map(layoutId), ...deck.slides.flatMap(slide => [slide.id, slide.notes.id, slide.notes.shape.id, ...slide.elements.map(element => element.id)])])
  function newId(deck: Deck, given: unknown): string {
    if (given === undefined || given === '') return freshId()
    if (typeof given !== 'string' || !/^[a-zA-Z0-9_][a-zA-Z0-9_\-:]{4,49}$/.test(given)) throw new ProseError(`The object ID (${String(given).slice(0, 60)}) is invalid: 5 to 50 characters, beginning with a letter, a digit or an underscore.`)
    if (idsOf(deck).has(given)) throw new ProseError(`The object ID (${given}) should be unique among all pages and page elements in the presentation.`)
    return given
  }
  /** Several new ids in one request. */
  function once(ids: readonly unknown[]): void {
    const twice = ids.find((id, i) => id !== undefined && ids.indexOf(id) !== i)
    if (twice !== undefined) throw new ProseError(`The object ID (${String(twice).slice(0, 60)}) should be unique among all pages and page elements in the presentation.`)
  }
  /** The elements of the pages that a request names, or of all slides and their notes. */
  function wanted(deck: Deck, given: unknown, notes: boolean): { slide: Slide; element: Element }[] {
    const pages = deck.slides.flatMap(slide => [{ id: slide.id, slide, elements: slide.elements }, ...(notes ? [{ id: slide.notes.id, slide, elements: [slide.notes.shape as Element] }] : [])])
    if (Array.isArray(given) && given.length > 0) {
      const odd = given.find(id => !pages.some(page => page.id === id))
      if (odd !== undefined) throw new ProseError(`The page (${String(odd).slice(0, 60)}) could not be found.`)
    }
    return pages.filter(page => !Array.isArray(given) || given.length === 0 || given.includes(page.id)).flatMap(({ slide, elements }) => elements.map(element => ({ slide, element })))
  }
  const everyElement = (deck: Deck) => deck.slides.flatMap(slide => [...slide.elements, slide.notes.shape as Element])
  function textIn(deck: Deck, given: Json): Prose {
    const element = everyElement(deck).find(one => one.id === given.objectId)
    if (!element) throw gone(given.objectId)
    if (element.kind === 'image') throw new ProseError(`The object (${element.id}) does not allow text editing.`)
    if (element.kind === 'shape') {
      if (given.cellLocation !== undefined) throw new ProseError(`The object (${element.id}) is not a table, so cellLocation must not be set.`)
      return element.text
    }
    if (!isRecord(given.cellLocation)) throw new ProseError(`The object (${element.id}) is a table: cellLocation is needed.`)
    return cellIn(element, given.cellLocation).cell
  }
  function cellIn(table: Grid, location: unknown): { row: number; cell: Prose } {
    const place = isRecord(location) ? location : {}
    const [row, column] = [indexIn(place, 'rowIndex'), indexIn(place, 'columnIndex')]
    const cell = table.rows[row]?.[column]
    if (!cell) throw new ProseError(`The table has ${table.rows.length} rows and ${table.rows[0]!.length} columns: there is no cell (${row}, ${column}).`)
    return { row, cell }
  }
  function tableIn(deck: Deck, id: unknown): Grid {
    const table = everyElement(deck).find(one => one.id === id)
    if (!table) throw gone(id)
    if (table.kind !== 'table') throw new ProseError(`The object (${table.id}) is not a table.`)
    return table
  }
  /** "There is always an implicit newline character at the end of a shape's or table cell's text that cannot be deleted" */
  function rangeIn(prose: Prose, given: Json): { from: number; to: number } {
    const range = isRecord(given.textRange) ? given.textRange : {}
    const length = prose.length - 1
    const type = range.type ?? 'RANGE_TYPE_UNSPECIFIED'
    if (!['FIXED_RANGE', 'FROM_START_INDEX', 'ALL'].includes(String(type))) throw new ProseError('The type of the text range must be FIXED_RANGE, FROM_START_INDEX or ALL.')
    if ((type === 'ALL' && (range.startIndex !== undefined || range.endIndex !== undefined)) || (type === 'FROM_START_INDEX' && range.endIndex !== undefined)) throw new ProseError(`A range of the type ${String(type)} has no other index.`)
    if (type === 'FIXED_RANGE' && range.endIndex === undefined) throw new ProseError('A range of the type FIXED_RANGE needs an endIndex.')
    const [from, to] = [type === 'ALL' ? 0 : indexIn(range, 'startIndex'), type === 'FIXED_RANGE' ? indexIn(range, 'endIndex') : length]
    if (length === 0) throw new ProseError('The object has no text.')
    if (from < 0 || from >= length) throw new ProseError(`The start index (${from}) should be less than the existing text length (${length}).`)
    if (to > length) throw new ProseError(`The end index (${to}) should not be greater than the existing text length (${length}).`)
    if (from >= to) throw new ProseError(`The start index (${from}) should be less than the end index (${to}).`)
    return { from, to }
  }
  /** The page of a new element, and where it stands there. */
  function pageFor(deck: Deck, given: Json): { slide: Slide; about: Json } {
    const { pageObjectId, size, transform } = isRecord(given.elementProperties) ? given.elementProperties : {} as Json
    const slide = deck.slides.find(one => one.id === pageObjectId)
    if (!slide) throw new ProseError(pageObjectId === undefined ? 'elementProperties.pageObjectId is needed.' : `The page (${String(pageObjectId).slice(0, 60)}) could not be found.`)
    return { slide, about: { ...boxAt(slide.elements.length), ...(size === undefined ? {} : { size }), ...(transform === undefined ? {} : { transform }) } }
  }
  function one(item: Item, deck: Deck, seen: typeof pictures, kind: string, given: Json): Json {
    const fetched = (url: string) => {
      const problem = pictureAt(url)
      if (problem) throw new ProseError(problem)
      seen.push({ file: item.id, url, at: around.now().toISOString() })
    }
    switch (kind) {
      case 'replaceAllText': {
        const { text, exact } = findIn(given, 'Slides')
        return { replaceAllText: changedBy(wanted(deck, given.pageObjectIds, true).flatMap(({ element }) => textsOf(element)).reduce((sum, prose) => sum + prose.replaceAll(text, wordsIn(given, 'replaceText'), exact), 0)) }
      }
      case 'replaceAllShapesWithImage': {
        const { text, exact } = findIn(given, 'Slides')
        const same = (prose: Prose) => (exact ? prose.text.includes(text) : prose.text.toLowerCase().includes(text.toLowerCase()))
        const found = wanted(deck, given.pageObjectIds, false).filter(({ element }) => element.kind === 'shape' && same(element.text))
        fetched(wordsIn(given, 'imageUrl'))
        for (const { slide, element } of found) slide.elements[slide.elements.indexOf(element)] = { kind: 'image', id: freshId(), url: wordsIn(given, 'imageUrl'), about: element.about }
        return { replaceAllShapesWithImage: changedBy(found.length) }
      }
      case 'createSlide': {
        const reference = isRecord(given.slideLayoutReference) ? given.slideLayoutReference : {}
        const layout = reference.layoutId === undefined ? String(reference.predefinedLayout ?? 'BLANK') : Object.keys(LAYOUTS).find(name => layoutId(name) === reference.layoutId)
        if (layout === undefined || !LAYOUTS[layout]) throw new ProseError(`The layout (${String(reference.layoutId ?? reference.predefinedLayout).slice(0, 60)}) could not be found in the current master.`)
        const index = given.insertionIndex === undefined ? deck.slides.length : indexIn(given, 'insertionIndex')
        if (index < 0 || index > deck.slides.length) throw new ProseError(`The insertion index (${index}) should not be greater than the number of slides (${deck.slides.length}).`)
        const id = newId(deck, given.objectId)
        const mappings = Array.isArray(given.placeholderIdMappings) ? given.placeholderIdMappings.filter(isRecord) : []
        if (mappings.length > 0 && given.slideLayoutReference === undefined) throw new ProseError('placeholderIdMappings can only be used when slideLayoutReference is specified.')
        const holders = holdersOf(layout)
        const ids: (string | undefined)[] = holders.map(() => undefined)
        for (const mapping of mappings) {
          const like = isRecord(mapping.layoutPlaceholder) ? mapping.layoutPlaceholder : {}
          const at = holders.findIndex(holder => (mapping.layoutPlaceholderObjectId === undefined ? holder.type === like.type && holder.index === (like.index ?? 0) : holder.parent === mapping.layoutPlaceholderObjectId))
          if (at < 0) throw new ProseError(`The layout ${layout} has no placeholder ${JSON.stringify(mapping.layoutPlaceholderObjectId ?? like).slice(0, 80)}.`)
          ids[at] = newId(deck, mapping.objectId)
        }
        once([id, ...ids])
        deck.slides.splice(index, 0, slideOf(id, layout, [], ids))
        return { createSlide: { objectId: id } }
      }
      case 'duplicateObject': {
        const names = isRecord(given.objectIds) ? given.objectIds : {}
        const odd = Object.keys(names).find(id => !idsOf(deck).has(id))
        if (odd !== undefined) throw gone(odd)
        once(Object.values(names))
        const another = <T extends Element>(element: T): T => ({ ...copyElement(element), id: newId(deck, names[element.id]) })
        const at = deck.slides.findIndex(slide => slide.id === given.objectId)
        if (at >= 0) {
          const from = deck.slides[at]!
          const id = newId(deck, names[from.id])
          deck.slides.splice(at + 1, 0, { ...copySlide(from), id, elements: from.elements.map(another), notes: { id: `${id}:notes`, shape: { ...copyElement(from.notes.shape), id: `${id}:notes_1` } } })
          return { duplicateObject: { objectId: id } }
        }
        const slide = deck.slides.find(one => one.elements.some(element => element.id === given.objectId))
        if (!slide) throw gone(given.objectId)
        const made = another(slide.elements.find(element => element.id === given.objectId)!)
        slide.elements.push(made)
        return { duplicateObject: { objectId: made.id } }
      }
      case 'deleteObject': {
        const before = everyElement(deck).length
        deck.slides = deck.slides.filter(slide => slide.id !== given.objectId)
        for (const slide of deck.slides) slide.elements = slide.elements.filter(element => element.id !== given.objectId)
        if (everyElement(deck).length === before) throw gone(given.objectId)
        return {}
      }
      case 'updateSlidesPosition': {
        const ids = Array.isArray(given.slideObjectIds) ? given.slideObjectIds : []
        const places = ids.map(id => deck.slides.findIndex(slide => slide.id === id))
        if (ids.length === 0 || places.includes(-1)) throw gone(ids[places.indexOf(-1)])
        if (places.some((place, i) => i > 0 && place <= places[i - 1]!)) throw new ProseError('The slide object IDs should be in existing presentation order, without duplicates.')
        const index = indexIn(given, 'insertionIndex')
        if (index < 0 || index > deck.slides.length) throw new ProseError(`The insertion index (${index}) should not be greater than the number of slides (${deck.slides.length}).`)
        const moved = places.map(place => deck.slides[place]!)
        // "Based on the slide arrangement before the move takes place"
        deck.slides = [...deck.slides.slice(0, index).filter(slide => !moved.includes(slide)), ...moved, ...deck.slides.slice(index).filter(slide => !moved.includes(slide))]
        return {}
      }
      case 'createShape': {
        const { slide, about } = pageFor(deck, given)
        const type = wordsIn(given, 'shapeType')
        if (!/^[A-Z][A-Z0-9_]+$/.test(type) || type === 'TYPE_UNSPECIFIED') throw new ProseError('A shape type is needed.')
        const id = newId(deck, given.objectId)
        slide.elements.push({ kind: 'shape', id, type, holder: null, text: new Prose(), about })
        return { createShape: { objectId: id } }
      }
      case 'createImage': {
        const { slide, about } = pageFor(deck, given)
        const id = newId(deck, given.objectId)
        fetched(wordsIn(given, 'url'))
        slide.elements.push({ kind: 'image', id, url: wordsIn(given, 'url'), about })
        return { createImage: { objectId: id } }
      }
      case 'createTable': {
        const { slide, about } = pageFor(deck, given)
        const [rows, columns] = [indexIn(given, 'rows'), indexIn(given, 'columns')]
        if (rows < 1 || columns < 1) throw new ProseError('A table has at least one row and one column.')
        const id = newId(deck, given.objectId)
        slide.elements.push({ kind: 'table', id, rows: Array.from({ length: rows }, () => Array.from({ length: columns }, () => new Prose())), about })
        return { createTable: { objectId: id } }
      }
      case 'insertTableRows': {
        const table = tableIn(deck, given.tableObjectId)
        const { row } = cellIn(table, given.cellLocation)
        const number = given.number === undefined ? 1 : indexIn(given, 'number')
        if (number < 1 || number > 20) throw new ProseError('The number of rows to insert is 1 to 20.')
        table.rows.splice(row + (given.insertBelow === true ? 1 : 0), 0, ...Array.from({ length: number }, () => table.rows[0]!.map(() => new Prose())))
        return {}
      }
      case 'deleteTableRow': {
        const table = tableIn(deck, given.tableObjectId)
        table.rows.splice(cellIn(table, given.cellLocation).row, 1)
        // "If no rows remain in the table after this deletion, the whole table is deleted"
        if (table.rows.length === 0) for (const slide of deck.slides) slide.elements = slide.elements.filter(element => element !== table)
        return {}
      }
      case 'insertText': {
        const prose = textIn(deck, given)
        const index = indexIn(given, 'insertionIndex')
        if (index < 0 || index > prose.length - 1) throw new ProseError(`The insertion index (${index}) should not be greater than the existing text length (${prose.length - 1}).`)
        prose.insert(index, wordsIn(given, 'text'))
        return {}
      }
      case 'deleteText': {
        const prose = textIn(deck, given)
        const { from, to } = rangeIn(prose, given)
        prose.remove(from, to)
        return {}
      }
      case 'updateTextStyle': {
        const prose = textIn(deck, given)
        const { from, to } = rangeIn(prose, given)
        const style = isRecord(given.style) ? given.style : {}
        const fields = fieldsIn(given, TEXT_STYLE)
        const link = fields.includes('link') && isRecord(style.link)
        prose.style(from, to, look => lookOf({ ...changeStyle(look, style, fields), ...(link && !fields.includes('underline') ? { underline: true } : {}), ...(link && !fields.includes('foregroundColor') ? { foregroundColor: { opaqueColor: { themeColor: 'HYPERLINK' } } } : {}) }))
        return {}
      }
      default: {
        const prose = textIn(deck, given)
        const { from, to } = rangeIn(prose, given)
        // "Defaults to the BULLET_DISC_CIRCLE_SQUARE preset"
        const preset = given.bulletPreset === undefined ? BULLETS : String(given.bulletPreset)
        if (!PRESETS.includes(preset)) throw new ProseError(`The bullet preset (${preset.slice(0, 60)}) is not there.`)
        const id = freshId()
        deck.lists.set(id, { preset, ordered: preset.startsWith('NUMBERED') })
        prose.bullets(from, to, id)
        return {}
      }
    }
  }
  function batch(c: GoogleCall): Answer {
    const item = drive.open(c, c.at.id!, 'writer', SLIDES, WIDE)
    const control = controlIn(c.body.writeControl, ['requiredRevisionId'])
    const requests = BATCH.read(c.body.requests)
    if (control.requiredRevisionId !== undefined && control.requiredRevisionId !== revisionOf(item)) throw invalid('The required revision ID does not match the latest revision of the presentation.', { state: 'FAILED_PRECONDITION' })
    const deck = copyDeck(deckIn(item))
    const seen: typeof pictures = []
    const replies = BATCH.run(requests, (kind, given) => one(item, deck, seen, kind, given))
    pictures.push(...seen)
    item.content = deck
    drive.touch(item, c.account)
    return { status: 200, body: { presentationId: item.id, replies, writeControl: { requiredRevisionId: revisionOf(item) } } }
  }

  const open = (c: GoogleCall) => drive.open(c, c.at.id!, 'reader', SLIDES, WIDE)
  const routes: Route[] = [
    // "Other fields in the request, including any provided content, are ignored"
    { on: 'POST /v1/presentations', scopes: WRITE, body: ['presentationId', 'title', 'locale', 'pageSize', 'slides', 'layouts', 'masters', 'notesMaster', 'revisionId', 'comments', 'commentsViewMode'], run: c => shown(c, drive.create(c, SLIDES, typeof c.body.title === 'string' && c.body.title !== '' ? c.body.title : 'Untitled presentation')) },
    { on: 'GET /v1/presentations/{id}', scopes: READ, query: ['commentsViewMode'], run: c => shown(c, open(c)) },
    { on: 'POST /v1/presentations/{id}:batchUpdate', scopes: WRITE, body: ['requests', 'writeControl'], run: batch },
    { on: 'GET /v1/presentations/{id}/pages/{page}', scopes: READ, query: ['commentsViewMode'], run: c => {
      const deck = deckIn(open(c))
      const slide = deck.slides.find(one => one.id === c.at.page)
      const layout = Object.keys(LAYOUTS).find(name => layoutId(name) === c.at.page)
      if (!slide && !layout && c.at.page !== MASTER) throw notFound(`The page (${c.at.page!.slice(0, 60)}) could not be found.`)
      return { status: 200, body: slide ? pageOf(slide, deck.lists) : layout ? layoutOf(layout) : MASTER_PAGE }
    } },
    { on: 'GET /v1/presentations/{id}/pages/{page}/thumbnail', scopes: READ, query: ['thumbnailProperties.mimeType', 'thumbnailProperties.thumbnailSize'], run: () => {
      throw new GoogleError(501, 'notImplemented', 'The made-up Slides does not make pictures of slides.', { state: 'UNIMPLEMENTED' })
    } },
  ]

  return {
    name: 'slides',
    hosts: [SLIDES_HOST],
    errors: 'state',
    routes,
    commands: {},
    limit(c, route) {
      const what = route.on.startsWith('GET ') ? 'Read' : 'Write'
      const who = base.pay(`slides/${what}`, c, 1, LIMITS[what])
      return who === null ? null : quotaGone(`${what} requests per minute${who === 'person' ? ' per user' : ''}`)
    },
    state: () => ({
      presentations: [...drive.store.items.values()].filter(item => item.mime === SLIDES).map(item => ({ id: item.id, name: item.name, revision: item.revision, slides: deckIn(item).slides.map(slide => ({ id: slide.id, layout: slide.layout, texts: linesOf(slide), notes: plain(slide.notes.shape.text) })) })),
      pictures_fetched: pictures,
    }),
    reset() {
      pictures = []
    },
  }
}

export const SLIDES_FOLLOWS = ['reference/rest', 'guides/merge', 'concepts/page-elements', 'concepts/text', 'guides/batch', 'limits'].map(page => `${DOCS}/${page}`)
export const SLIDES_REFUSALS: readonly Refusal[] = [
  { what: 'A presentation that is not there, one that the person does not see, and a file of PowerPoint that lies in Drive', answer: '404 NOT_FOUND, 403 PERMISSION_DENIED, 400 FAILED_PRECONDITION', document: `${DOCS}/reference/rest/v1/presentations/get` },
  { what: 'An object that is not there, an id that is there already or that is too short', answer: '400 INVALID_ARGUMENT: The object (x) could not be found.', document: `${DOCS}/reference/rest/v1/presentations/request#CreateSlideRequest` },
  { what: 'Text beyond the end, a range without a type, deleting where there is no text', answer: '400 INVALID_ARGUMENT', document: `${DOCS}/reference/rest/v1/presentations/request#Range` },
  { what: 'A place of a template that is on no slide', answer: '200, and the reply is without `occurrencesChanged`', document: `${DOCS}/guides/merge` },
  { what: 'A picture that is not public, or whose address is longer than 2 kB', answer: '400 INVALID_ARGUMENT; those that Google would fetch stand in `state`', document: `${DOCS}/reference/rest/v1/presentations/request#CreateImageRequest` },
  { what: 'A batch in which one request is wrong', answer: '400 INVALID_ARGUMENT, and nothing of it is done', document: `${DOCS}/guides/batch` },
  { what: '`writeControl.requiredRevisionId` after somebody else changed the slides', answer: '400 FAILED_PRECONDITION', document: `${DOCS}/reference/rest/v1/presentations/batchUpdate#WriteControl` },
  { what: 'More than 600 reads or 60 writes a minute for one person, 3,000 and 600 for the project', answer: '429 RESOURCE_EXHAUSTED', document: `${DOCS}/limits` },
]
