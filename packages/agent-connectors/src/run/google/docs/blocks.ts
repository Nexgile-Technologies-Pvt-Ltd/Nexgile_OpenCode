/** Whole blocks: where new ones go, how some go away, and what is kept of them so that they can come back. */
import { BadInput } from '../../../calls/fill.ts'
import type { JsonObject } from '../../../json.ts'
import type { Json } from '../../../json.ts'
import { isSameJson } from '../../asking.ts'
import { type Draft, pieceOf, type Place, whereOf } from './edit.ts'
import type { Spot } from './marks.ts'
import { type Block, type Cell, type Paragraph, type Row, THING, wordsOf } from './model.ts'
import { type Beside, EMPTY, type NewBlock, type NewParagraph, PARAGRAPH_FIELDS, plain, rangeAt, requestsFor, type Run, styleOf, styleParagraph, styleText, TEXT_FIELDS, type Where, withoutPages } from './write.ts'

/** Where new blocks go: beside one that is there, or to the beginning or the end of a part. `line`: they take the place of the empty line that stands there. */
export type Target = { beside: Pick<Spot, 'tab' | 'part' | 'beside' | 'block'>; side: 'above' | 'below'; line?: boolean } | { place: Place; side: 'start' | 'end' }

const isEmpty = (block: Block | undefined): block is Paragraph => block?.kind === 'paragraph' && wordsOf(block) === ''

/** Puts new blocks in. Gives them as they are read afterwards, for their marks. */
export function putBlocks(draft: Draft, target: Target, blocks: readonly NewBlock[]): Block[] {
  if (blocks.length === 0) return []
  const place: Place = 'place' in target ? target.place : target.beside
  const all = ('place' in target ? target.place.part.blocks : target.beside.beside) as Block[]
  const nth = 'place' in target ? (target.side === 'start' ? 0 : all.length) : all.indexOf(target.beside.block) + (target.side === 'below' ? 1 : 0)
  let made: Block[] = []
  const add = (index: number, beside: Beside, to: number, at: number, { gone = 0, isTight = false, more = [] as Json[] } = {}) => {
    made = allRead(blocks, beside, isTight)
    draft.add(place, index, to, [...requestsFor(blocks, whereOf(place), index, beside, { isTight }), ...more], () => void all.splice(at, gone, ...made))
  }
  const [before, after] = [all[nth - 1], all[nth]]
  // when somebody has written into it since, it is theirs, and the blocks go beside it
  const held = 'beside' in target && target.line ? [target.side === 'above' ? before : after, target.beside.block].find(isFree) : undefined
  // an empty line at the end is not left behind
  if (held) add(held.at, 'into', held.end, all.indexOf(held), { gone: 1 })
  else if (after === undefined && isFree(before)) add(before.at, 'into', before.end, nth - 1, { gone: 1 })
  else if (all.length === 1 && isFree(after)) add(after.at, 'into', after.end, 0, { gone: 1 })
  else {
    const isClose = before !== undefined && after !== undefined && before.end === after.at
    const goesAbove = after?.kind === 'paragraph' && (isClose || ('beside' in target && target.side === 'above') || before?.kind !== 'paragraph')
    // a table that comes first ends the line above it, and needs no empty one
    if (goesAbove && !(isClose && blocks[0]!.kind === 'table' && before.kind === 'paragraph')) add(after.at, 'above', after.at, nth)
    else if (before?.kind === 'paragraph') add(before.end - 1, 'below', before.end - 1, nth, { isTight: isClose && after.kind === 'paragraph', more: ownEnd(whereOf(place), before, lastLook(before)) })
    else throw new BadInput(after === undefined ? 'Google keeps no line below this table, so nothing can be put there.' : 'Google keeps no line between these two, so nothing can be put there. Say a block of text beside which it has to stand.')
  }
  return made
}
/** The sign that ends a paragraph takes over the look of what comes in or goes away beside it. It keeps its own: `now`, or nobody knows which one it has. */
function ownEnd(where: Where, paragraph: Paragraph, now: JsonObject | null): Json[] {
  const end = own(paragraph.pieces.at(-1)?.look ?? {}, TEXT_FIELDS)
  return now !== null && isSameJson(end, own(now, TEXT_FIELDS)) ? [] : [styleText(where, paragraph.end - 1, paragraph.end, end, TEXT_FIELDS)]
}
/** Of the last word of a paragraph: what is typed behind it looks like it. */
function lastLook({ pieces }: Paragraph): JsonObject | null {
  const last = pieces.findLast(({ kind, text }) => kind !== 'text' || text.replace(/\n$/, '') !== '')
  return last?.kind === 'text' ? last.look : null
}
const hasThings = ({ pieces }: Paragraph): boolean => pieces.some(({ kind, isNew }) => kind !== 'text' && !isNew)

const runPiece = ({ text, look, style }: Run) => pieceOf(text, style ?? styleOf(look))
const pageRead = (): Block => ({ kind: 'paragraph', at: 0, end: 0, pieces: [{ ...pieceOf('', {}), kind: 'page' }, pieceOf('\n', {})], style: {}, bullet: null })
/** All of them, with the lines that Google puts between them. */
export function allRead(blocks: readonly NewBlock[], beside: Beside, isTight = false): Block[] {
  const { all, pages } = withoutPages(blocks, beside)
  const read = [...all, null].flatMap((block, nth): Block[] => [...pages.filter((page) => page === nth).map(pageRead), ...(block ? [asRead(block)] : [])])
  // a table ends the line above it. Where there is none, Google makes an empty one, and it never stands at the end
  const [isFirst, isLast] = [all[0]?.kind === 'table' && beside !== 'below', all.at(-1)?.kind === 'table' && beside !== 'above' && !isTight]
  return [...(isFirst ? [asRead(EMPTY)] : []), ...read, ...(isLast ? [asRead(EMPTY)] : [])]
}
export function asRead(block: NewBlock): Block {
  if (block.kind === 'page') return pageRead()
  if (block.kind === 'paragraph') return { kind: 'paragraph', at: 0, end: 0, pieces: [...(block.picture ? [{ ...pieceOf('', {}), kind: 'picture' as const }] : []), ...block.runs.map(runPiece), pieceOf('\n', block.end ?? {})], style: block.style, bullet: block.bullet && { list: '', level: block.bullet.level } }
  return {
    kind: 'table', at: 0, end: 0, columns: (block.rows[0] ?? []).map(() => ({})),
    rows: block.rows.map((row, nth): Row => ({ at: 0, end: 0, style: block.hasHead && nth === 0 ? { tableHeader: true } : {}, cells: row.map((cell): Cell => ({ at: 0, end: 0, style: {}, blocks: cell.map(asRead) })) })),
  }
}

/** Blocks that go together. `line`: the empty one that Google keeps in their place. `isJoined`: the line above has taken over their end. */
export interface Gone { blocks: Block[]; beside: readonly Block[]; last: Block | undefined; next: Block | undefined; line: Paragraph | null; isJoined: boolean }
/** An empty line, as it looked. */
export interface Line { style: JsonObject; end: JsonObject }
export const lineOf = ({ style, pieces }: Paragraph): Line => ({ style: own(style), end: own(pieces.at(-1)?.look ?? {}, TEXT_FIELDS) })
/** Whether nothing stands in this block, so that new ones take its place at the end of a text. */
export const isFree = (block: Block | undefined): block is Paragraph => isEmpty(block) && block.bullet === null && !hasThings(block)
/** Takes whole blocks away. `line`: the empty one whose place they have taken, which stands there again afterwards. */
export function takeBlocks(draft: Draft, spots: readonly Spot[], back?: Line): Gone[] {
  const groups: Gone[] = []
  for (const some of Map.groupBy(new Set(spots.map((spot) => spot)), ({ beside }) => beside).values()) {
    const all = some[0]!.beside as Block[]
    const gone = new Set(some.map(({ block }) => block))
    const { tab, part } = some[0]!
    const where = whereOf({ tab, part })
    for (let nth = 0; nth < all.length; nth++) {
      if (!gone.has(all[nth]!)) continue
      const from = nth
      while (gone.has(all[nth + 1]!) && all[nth + 1]!.at === all[nth]!.end) nth++
      const group = all.slice(from, nth + 1)
      const [first, last] = [group[0]!, group.at(-1)!]
      const [before, after] = [all[from - 1], all[nth + 1]]
      const how: Gone = { blocks: group, beside: all, last: before, next: after, line: null, isJoined: false }
      groups.push(how)
      const remove = (at: number, to: number): Json[] => (to > at ? [{ deleteContentRange: { range: rangeAt(where, at, to) } }] : [])
      // the line right before a table, a new section or the end of the text cannot go away
      const isHeld = last.kind === 'paragraph' && (after === undefined || after.kind !== 'paragraph' || after.at !== last.end)
      const isBack = back !== undefined && last.kind === 'paragraph' && last === some.at(-1)!.block
      if (!isHeld && !isBack) draft.add({ tab, part }, first.at, last.end, remove(first.at, last.end), () => cut(all, group))
      else if (!isBack && before?.kind === 'paragraph' && before.end === first.at && before.bullet === null) {
        how.isJoined = true
        // the line above becomes the last one. It takes over the end of this one, and gets back how it looked
        draft.add({ tab, part }, first.at - 1, last.end, [...remove(first.at - 1, last.end - 1), { deleteParagraphBullets: { range: rangeAt(where, before.at, before.end) } }, styleParagraph(where, before.at, before.end, own(before.style), PARAGRAPH_FIELDS), ...ownEnd(where, before, last.pieces.at(-1)?.look ?? {})], () => cut(all, group))
      } else {
        const line = (how.line = asRead(EMPTY) as Paragraph)
        draft.add({ tab, part }, first.at, last.end, [...remove(first.at, last.end - 1), ...plain(where, first.at, first.at + 1), ...(isBack ? [styleParagraph(where, first.at, first.at + 1, back.style, PARAGRAPH_FIELDS), styleText(where, first.at, first.at + 1, back.end, TEXT_FIELDS)] : [])], () => cut(all, group, line))
      }
    }
  }
  return groups
}
const cut = (all: Block[], group: readonly Block[], ...put: Block[]) => void all.splice(all.indexOf(group[0]!), group.length, ...put)
export const own = (style: JsonObject, fields = PARAGRAPH_FIELDS): JsonObject => Object.fromEntries(Object.entries(style).filter(([name]) => fields.split(',').includes(name)))

/** What stood there, as it can be written once more. `lost`: what only people can put back. */
export function keptOf(blocks: readonly Block[], spot: Pick<Spot, 'tab'>): { blocks: NewBlock[]; lost: Set<string> } {
  const lost = new Set<string>()
  const kept = (block: Block): NewBlock[] => {
    if (block.kind === 'contents') {
      lost.add('a table of contents')
      return []
    }
    if (block.kind === 'table') {
      const width = Math.max(...block.rows.map(({ cells }) => cells.length))
      if (block.rows.some(({ cells }) => cells.length !== width || cells.some(({ style }) => Number(style.rowSpan ?? 1) > 1 || Number(style.columnSpan ?? 1) > 1))) lost.add('that cells are joined')
      const row = (cells: readonly Cell[]) => Array.from({ length: width }, (_, nth) => cells[nth])
      const isPlain = block.rows.every(({ cells }) => cells.every(({ style }) => Object.keys(style).length === 0)) && block.columns.every(({ widthType }) => widthType !== 'FIXED_WIDTH')
      return [{
        kind: 'table', hasHead: block.rows[0]?.style.tableHeader === true,
        rows: block.rows.map(({ cells }) => row(cells).map((cell) => (cell ? cell.blocks.flatMap(kept) : []))),
        ...(!isPlain && { looks: { cells: block.rows.map(({ cells }) => row(cells).map((cell) => cell?.style ?? {})), columns: block.columns } }),
      }]
    }
    return keptParagraph(block, spot, lost)
  }
  return { blocks: blocks.flatMap(kept), lost }
}
const NAMES: Readonly<Record<string, string>> = { picture: 'a picture', note: 'a note at the foot', person: 'that a name is a person', link: 'that a link shows its file', date: 'that a day is a date', column: 'the end of a column', line: 'a line', other: 'something that only Google can write' }
export function keptParagraph(block: Paragraph, { tab }: Pick<Spot, 'tab'>, lost: Set<string>): NewBlock[] {
  const kind = block.bullet && (tab.lists[block.bullet.list]?.kind ?? 'bullets')
  const end = own(block.pieces.at(-1)?.look ?? {}, TEXT_FIELDS)
  const like = (runs: Run[]): NewParagraph => ({ kind: 'paragraph', runs, ...(Object.keys(end).length > 0 && { end }), style: own(block.style), bullet: block.bullet && { kind: kind!, level: block.bullet.level, chain: 0 } })
  const all: NewBlock[] = []
  let runs: Run[] = []
  for (const piece of block.pieces.filter(({ isNew }) => !isNew)) {
    if (piece.kind === 'page') {
      if (runs.length > 0) all.push(like(runs))
      all.push({ kind: 'page' })
      runs = []
      continue
    }
    if (piece.kind !== 'text') lost.add(NAMES[piece.kind]!)
    const text = piece.kind === 'person' || piece.kind === 'link' || piece.kind === 'date' ? piece.text : piece.kind === 'text' ? piece.text.replace(/\n$/, '').replaceAll(THING, '') : ''
    if (text !== '') runs.push({ text, look: {}, style: piece.look })
  }
  // behind the end of a page stands nothing but the end of its line
  return all.length > 0 && runs.length === 0 ? all : [...all, like(runs)]
}
