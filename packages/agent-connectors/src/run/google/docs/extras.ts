/** What stands around the text: headers, footers, notes at the foot, the ends of pages, and places with a name. */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../../../calls/fill.ts'
import type { Json } from '../../../json.ts'
import { isText } from '../../common.ts'
import type { AppFunction, FunctionParts } from '../../index.ts'
import type { Show, ShownPart } from '../../shown.ts'
import { allRead, keptOf } from './blocks.ts'
import { Draft, pieceOf, replaceIn, turnsAfter, unitsOf, whereOf } from './edit.ts'
import { changeDocument, type Plan, type Seen } from './engine.ts'
import { cellAround, Compared, showing } from './goes.ts'
import { blockShown, shownOf } from './markdown.ts'
import { Marks } from './marks.ts'
import { isOurMark, type NamedPlace, type Paragraph, paragraphsIn, type Part, partsIn, type Tab, THING, wordsOf } from './model.ts'
import { asAgreed, beforeOf, findOf, hitsOf, paragraphAt, placeOf, putIn, type Step, targetIn } from './text.ts'
import { blocksOf, type NewBlock, plain, placeAt, rangeAt, requestsFor, typed } from './write.ts'

// ── Headers and footers ──────────────────────────────────────────────────────

export type Edge = 'header' | 'footer'
const partOfPages = (tab: Tab, kind: Edge): Part | undefined => (kind === 'header' ? tab.headers : tab.footers).find(({ id }) => id === tab.usual[kind])
export const wordsOfPart = (part: Part): string => paragraphsIn(part.blocks).map(wordsOf).join('\n')
const hasMore = ({ blocks }: Part): string | null => [...keptOf(blocks, { tab: { lists: {} } as Tab }).lost][0] ?? null

/** Other content for the header or the footer of a tab, which is made when there is none. Nothing at all takes it away. */
export function writeEdge(seen: Seen, tab: Tab, kind: Edge, blocks: readonly NewBlock[]): Plan {
  const part = partOfPages(tab, kind)
  const id = tab.id
  const all = kind === 'header' ? tab.headers : tab.footers
  if (part === undefined) {
    if (blocks.length === 0) return { requests: [], output: { blocks: [], ...beforeOf([]) } }
    const made: Part = { kind, id: '', tab: id, blocks: allRead(blocks, 'into'), end: 0 }
    all.push(made)
    tab.usual[kind] = made.id
    const isFirst = seen.doc.tabs[0] === tab
    const make = { type: 'DEFAULT', ...(!isFirst && { sectionBreakLocation: { tabId: id, index: 0 } }) }
    const marks = new Marks(seen.doc)
    return {
      requests: [kind === 'header' ? { createHeader: make } : { createFooter: make }], then: { made: kind, requests: (number) => requestsFor(blocks, { tab: id, part: number }, 0, 'into') },
      output: { blocks: made.blocks.map((block) => marks.of(block)), ...beforeOf([{ do: 'take-part', kind, tab: id, words: wordsOfPart(made) }]) },
    }
  }
  const more = hasMore(part)
  if (more !== null) throw new BadInput(`The ${kind} holds more than text: ${more}. It would be lost. "replace-text" changes its words, which "read-document" shows with their marks.`)
  const kept = keptOf(part.blocks, { tab }).blocks
  if (blocks.length === 0) {
    all.splice(all.indexOf(part), 1)
    return { requests: [kind === 'header' ? { deleteHeader: { headerId: part.id, tabId: id } } : { deleteFooter: { footerId: part.id, tabId: id } }], output: { blocks: [], ...beforeOf([{ do: 'fill-part', kind, tab: id, words: null, blocks: kept }]) } }
  }
  const where = { tab: id, part: part.id }
  const end = part.end - 1
  const requests: Json[] = [...(end > 0 ? [{ deleteContentRange: { range: rangeAt(where, 0, end) } }] : []), ...plain(where, 0, 1), ...requestsFor(blocks, where, 0, 'into')]
  part.blocks = allRead(blocks, 'into')
  const marks = new Marks(seen.doc)
  return { requests, output: { blocks: part.blocks.map((block) => marks.of(block)), ...beforeOf([{ do: 'fill-part', kind, tab: id, words: wordsOfPart(part), blocks: kept }]) } }
}
const writeTo = (kind: Edge): AppFunction => (parts) => changeDocument(parts, (seen) => {
  const tab = seen.tab(parts.input.tab)
  const plan = writeEdge(seen, tab, kind, blocksOf(String(parts.input.text ?? '')))
  if ((kind === 'header' ? tab.headers : tab.footers).length > 1) parts.note(`Some pages have a ${kind} of their own, such as the first one. This changed the one of all others.`)
  return plan
})

// ── Notes at the foot ────────────────────────────────────────────────────────

const addFootnote: AppFunction = (parts) => changeDocument(parts, (seen): Plan => {
  const { input } = parts
  const blocks = blocksOf(String(input.text ?? '')).filter(({ kind }) => kind === 'paragraph')
  if (blocks.length === 0) throw new BadInput('"text" is empty.')
  const spot = seen.find(input.block)
  if (spot.part.kind !== 'body') throw new BadInput('Google takes a note at the foot only in the text itself, and not in a header, a footer or another note.')
  let [paragraph, from]: [Paragraph | null, number] = [spot.block.kind === 'paragraph' ? spot.block : null, 0]
  if (paragraph) from = unitsOf(paragraph).length
  if (isText(input.behind)) {
    const words = findOf(input.behind)
    const { hits } = hitsOf(seen, words, { spot })
    if (hits.length !== 1) throw new BadInput(hits.length === 0 ? `"${startOf(words, 100)}" does not stand in block ${spot.name}.` : `"${startOf(words, 100)}" stands ${hits.length} times in block ${spot.name}. Give more of the words before the note.`)
    paragraph = hits[0]!.paragraph
    from = hits[0]!.to
  } else if (!paragraph) throw new BadInput('In a table, say with "behind" after which words the note stands.')
  const units = unitsOf(paragraph!)
  const at = from > 0 ? units[from - 1]!.end : (units[0]?.at ?? paragraph!.end - 1)
  const { tab } = spot
  const requests: Json[] = [{ createFootnote: { location: placeAt(whereOf(spot), at) } }]
  // the number of the new one is that of its place among the others
  const nth = paragraphsIn(tab.body.blocks).flatMap(({ pieces }) => pieces.filter(({ kind }) => kind === 'note')).filter((piece) => piece.at < at).length
  const holder = spot.row ?? spot.block
  splitAt(paragraph!, from)
  const made: Part = { kind: 'note', id: '', tab: tab.id, blocks: allRead(blocks, 'into'), end: 0 }
  tab.notes.splice(nth, 0, made)
  const marks = new Marks(seen.doc)
  return {
    requests, then: { made: 'note', requests: (number) => requestsFor(blocks, { tab: tab.id, part: number }, 1, 'into') },
    output: { note: nth + 1, block: marks.of(holder), blocks: made.blocks.map((block) => marks.of(block)), ...beforeOf([{ do: 'take-note', at: placeOf(marks, holder, paragraph!), from }]) },
  }
})
/** Puts the sign of a note into what was read. */
function splitAt(paragraph: Paragraph, from: number): void {
  const before: Paragraph['pieces'] = []
  let left = from
  const rest = [...paragraph.pieces]
  while (rest.length > 0 && left > 0) {
    const piece = rest.shift()!
    const length = piece.isNew ? 0 : piece.kind === 'text' ? piece.text.length : 1
    if (length <= left) before.push(piece)
    else {
      before.push({ ...piece, text: piece.text.slice(0, left) })
      rest.unshift({ ...piece, text: piece.text.slice(left) })
    }
    left -= Math.min(length, left)
  }
  paragraph.pieces = [...before, { ...pieceOf('', {}), kind: 'note' }, ...rest]
}

// ── The end of a page ────────────────────────────────────────────────────────

const addPageBreak: AppFunction = (parts) => changeDocument(parts, (seen): Plan => {
  const target = targetIn(seen, parts.input)
  if ('beside' in target && (target.beside.part.kind !== 'body' || !target.beside.part.blocks.includes(target.beside.block))) throw new BadInput('A page can end only in the text itself, and not in a table, a header, a footer or a note.')
  return putIn(seen, target, [{ kind: 'page' }])
})

// ── Places with a name ───────────────────────────────────────────────────────

export const placesNamed = ({ tabs }: Seen['doc'], name?: string): Array<{ tab: Tab; place: NamedPlace }> => tabs.flatMap((tab) => tab.named.filter((one) => !isOurMark(one.name) && (name === undefined || one.name === name)).map((place) => ({ tab, place })))

const nameAPlace: AppFunction = (parts) => changeDocument(parts, (seen): Plan => {
  const { input } = parts
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim()
  if (name === '' || name.length > 256) throw new BadInput('The name has 1 to 256 letters.')
  if (isOurMark(name)) throw new BadInput('This name is taken.')
  if (placesNamed(seen.doc, name).length > 0) throw new BadInput(`The document has a place with the name "${name}" already.`)
  const spot = seen.find(input.block)
  let range: [number, number]
  if (isText(input.words)) {
    const words = findOf(input.words)
    const { hits } = hitsOf(seen, words, { spot })
    if (hits.length !== 1) throw new BadInput(hits.length === 0 ? `"${startOf(words, 100)}" does not stand in block ${spot.name}.` : `"${startOf(words, 100)}" stands ${hits.length} times in block ${spot.name}. Give more of the words around it.`)
    const units = unitsOf(hits[0]!.paragraph)
    range = [units[hits[0]!.from]!.at, units[hits[0]!.to - 1]!.end]
  } else range = [paragraphAt(seen, input.block).block.at, spot.block.end - 1]
  if (range[1] <= range[0]) throw new BadInput(`Block ${spot.name} is empty. A place needs at least one letter.`)
  return { requests: [{ createNamedRange: { name, range: rangeAt(whereOf(spot), ...range) } }], output: { name, block: seen.marks.of(spot.row ?? spot.block), ...beforeOf([{ do: 'take-name', name }]) } }
})

const otherPlaces = (seen: Seen, parts: Pick<FunctionParts, 'input' | 'note'>): Plan & { goes: ShownPart[] } => {
  const { input } = parts
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim()
  const found = placesNamed(seen.doc, name)
  if (found.length === 0) {
    const all = [...new Set(placesNamed(seen.doc).map(({ place }) => `"${place.name}"`))]
    throw new BadInput(`The document has no place with the name "${startOf(name, 100)}". ${all.length === 0 ? 'It has none at all. "name-a-place" makes one.' : `It has ${all.slice(0, 30).join(', ')}.`}`)
  }
  const text = typed(String(input.text ?? ''))
  const draft = new Draft()
  const compared = new Compared()
  const over: ShownPart[] = []
  const lost = new Set<string>()
  const done: Array<(marks: Marks) => Step> = []
  const holders: Array<{ of: (marks: Marks) => string; paragraph: Paragraph }> = []
  for (const { tab, place } of found) for (const range of place.ranges) {
    const part = partsIn(tab).find(({ id }) => id === range.part)
    const all = part ? paragraphsIn(part.blocks).filter((one) => one.at < range.to && one.end > range.from) : []
    const [first] = all
    if (!part || !first) continue
    if (all.length > 1) {
      // Google puts the text into the place of all of it
      if (place.ranges.length > 1) throw new BadInput(`The place "${name}" has several parts, each over more than one paragraph. A person has to fill it.`)
      if (all.some((one) => wordsOf(one).includes(THING))) throw new BadInput(`In the place "${name}" stands something that is no text, such as a picture, and it would be lost.`)
      lost.add(`the ${all.length} paragraphs that stood in "${name}"`)
      over.push({ before: all.map((one) => blockShown(one, tab)).join('\n'), text })
      draft.add({ tab, part }, range.from, range.to, [{ replaceNamedRangeContent: { namedRangeId: place.id, text } }])
      continue
    }
    const units = unitsOf(first)
    const from = units.findIndex(({ end }) => end > range.from)
    const to = units.findLastIndex(({ at }) => at < range.to) + 1
    if (from === -1 || to <= from) continue
    const holder = holderOf(seen, first)
    compared.add(first, tab, cellAround(part.blocks, first))
    const turn = replaceIn(draft, { tab, part }, first, from, to, text)
    holders.push({ of: (marks) => marks.of(holder), paragraph: first })
    if (turn) done.push((marks) => ({ do: 'words', at: placeOf(marks, holder, first), turns: turnsAfter([turn]) }))
  }
  if (text === '') parts.note('Nothing stands in this place now, and Google forgets the names of empty places.')
  const requests = draft.finish()
  const marks = new Marks(seen.doc)
  return {
    requests, goes: [...compared.parts(), ...over],
    output: { name, count: found.length, places: holders.map(({ of, paragraph }) => ({ block: of(marks), text: shownOf(paragraph) })), ...beforeOf(done.map((step) => step(marks)), lost) },
  }
}
const fillNamedPlace: AppFunction = (parts) => changeDocument(parts, (seen) => asAgreed(parts, otherPlaces(seen, parts)))
/** The block or the row that has a mark, for a paragraph that may stand in a cell. */
export function holderOf(seen: Pick<Seen, 'doc'>, paragraph: Paragraph) {
  for (const tab of seen.doc.tabs) for (const part of partsIn(tab)) for (const block of part.blocks) {
    if (block.kind === 'table') for (const row of block.rows) if (row.cells.some(({ blocks }) => paragraphsIn(blocks).includes(paragraph))) return row
  }
  return paragraph
}

export const RUN: Readonly<Record<string, AppFunction>> = { 'write-header': writeTo('header'), 'write-footer': writeTo('footer'), 'add-footnote': addFootnote, 'add-page-break': addPageBreak, 'name-a-place': nameAPlace, 'fill-named-place': fillNamedPlace }
export const SHOW: Readonly<Record<string, Show>> = { 'other-places': showing((seen, parts) => otherPlaces(seen, parts).goes) }
