/** Which slides a text gives: each heading begins one, and what has no room on it goes on on the next one. */
import { type Block, plainWords, type Words } from './markdown.ts'
import { linesIn, roomOfColumns, rowsAsText } from './table-room.ts'

/** In points. */
export interface Box { x: number; y: number; width: number; height: number }
/** The body of a slide: where it stands, how large its letters are, and how much room stands before each paragraph. */
export interface SlideRoom extends Box {
  size: number
  before: number
  /** How wide its letters are beside those of Arial. */
  letters: number
  /** The room for the words of the title. */
  title: { width: number; height: number; size: number }
}

type Table = Extract<Block, { kind: 'table' }>
export interface TableOnSlide extends Table {
  box: Box
  widths: number[]
  /** Of the head and of each row. */
  heights: number[]
  size: number
}
/** `number`: of an entry of a list, wherever it stands. */
export interface Part { block: Block; number?: number; /** It goes on on the next slide. */ isCut?: true }
export interface Slide {
  layout: 'title' | 'obj' | 'titleOnly'
  title: Words[]
  body: Part[]
  /** How much smaller the letters of the body are, in hundredths. */
  scale?: number
  /** Where the body stands, when a table stands under it. */
  box?: Box
  table?: TableOnSlide
}

/** More of a program has room with smaller letters, and nobody reads it from the last row. */
export const CODE_SIZE = 14
const SIZES_OF_TABLE = [14, 12, 11, 10, 9, 8]
/** What a cell has around its words. */
export const MARGIN = { beside: (size: number) => (size >= 11 ? 7.2 : 4), above: 3.6 }
const LINE_HEIGHT = 1.2
/** How far a list stands inside, so that "12." has room before its words. */
export const indentOf = (size: number): number => Math.max(22.5, size * 1.125)

/** Nobody reads smaller ones from the last row. A template can have larger ones, and then a slide holds few lines: they become smaller before a text needs more slides. */
const SMALLEST = 18
const scalesOf = (size: number): number[] => [100, 90, 80, 70, 60].filter((scale) => scale === 100 || (size * scale) / 100 >= SMALLEST)

/** A title, and what belongs to it until the next one. */
interface Section { title: Words[]; level: number; blocks: Block[] }

export function slidesOf(blocks: readonly Block[], room: SlideRoom): Slide[] {
  const sections = sectionsOf(blocks)
  const slides: Slide[] = []
  for (const [index, { title, level, blocks: inside }] of sections.entries()) {
    const seen = inside.filter(({ kind }) => kind !== 'line')
    // a text that begins with its title and one or two sentences has a slide for them
    if (index === 0 && level === 1 && sections.length > 1 && seen.length <= 2 && seen.every(({ kind }) => kind === 'paragraph')) {
      slides.push({ layout: 'title', title, body: seen.map((block) => ({ block })) })
      continue
    }
    let plan: Slide[] = []
    for (const scale of scalesOf(room.size)) {
      plan = slidesOfSection(title, inside, room, scale)
      // what stands on one slide needs no smaller letters
      if (plan.filter(({ table }) => !table).length <= 1 && plan.every(({ body }) => body.every(({ isCut }) => !isCut))) break
    }
    slides.push(...(plan.length === 0 && title.length > 0 ? [{ layout: 'obj', title, body: [] } as Slide] : plan))
  }
  return slides.length > 0 ? slides : [{ layout: 'obj', title: [], body: [] }]
}

function sectionsOf(blocks: readonly Block[]): Section[] {
  const top = levelOfTitles(blocks)
  const sections: Section[] = [{ title: [], level: 0, blocks: [] }]
  for (const block of blocks) {
    if (block.kind === 'heading' && block.level <= top) sections.push({ title: block.words, level: block.level, blocks: [] })
    else if (top === 0 && block.kind === 'paragraph' && isLikeTitle(block)) sections.push({ title: block.words, level: 2, blocks: [] })
    else sections.at(-1)!.blocks.push(block)
  }
  return sections.filter(({ title, blocks: inside }) => title.length > 0 || inside.some(({ kind }) => kind !== 'line'))
}

const columnsOf = ({ head, rows, sides }: Table, room: SlideRoom) => roomOfColumns([head, ...rows], sides.length, room.width, SIZES_OF_TABLE, (size) => 2 * MARGIN.beside(size), room.letters)

function slidesOfSection(title: Words[], all: readonly Block[], room: SlideRoom, scale: number): Slide[] {
  const blocks = all.flatMap((block) => (block.kind === 'table' && columnsOf(block, room).isTorn ? rowsAsText(block) : [block]))
  const size = (room.size * scale) / 100
  const before = (room.before * scale) / 100
  const codeSize = Math.min(CODE_SIZE, size)
  const [wide, high] = [room.width - 14.4, room.height - 7.2]
  const heightOf = (block: Block): number => {
    if (block.kind === 'code') return linesIn([{ text: block.text, code: true }], (wide / codeSize) * 0.92) * codeSize * LINE_HEIGHT + before
    if (!('words' in block)) return 0
    const indent = block.kind === 'entry' ? indentOf(room.size) * (Math.min(block.depth, 8) + 1) : 0
    return linesIn(block.words, (wide - indent) / (size * room.letters), block.kind === 'heading') * size * LINE_HEIGHT + before
  }

  const slides: Slide[] = []
  const counts = new Map<number, number>()
  let body: Part[] = []
  let used = 0
  const end = () => {
    if (body.length > 0) slides.push({ layout: 'obj', title, body, ...(scale < 100 && { scale }) })
    ;[body, used] = [[], 0]
  }
  for (const [at, block] of blocks.entries()) {
    // in a text for slides, three strokes stand between two of them
    if (block.kind === 'line') {
      end()
      continue
    }
    if (block.kind === 'table') {
      // a sentence that says what the table shows stands above it
      const above = body.length > 0 && used <= high * 0.4 && body.every(({ block: { kind } }) => kind === 'paragraph' || kind === 'heading') ? used + 7.2 : 0
      const tables = tablesOf(block, room, above)
      if (above > 0 && tables[0]!.box.y > room.y) {
        slides.push({ layout: 'obj', title, body, ...(scale < 100 && { scale }), box: { x: room.x, y: room.y, width: room.width, height: above }, table: tables.shift()! })
        ;[body, used] = [[], 0]
      } else end()
      slides.push(...tables.map((table): Slide => ({ layout: 'titleOnly', title, body: [], table })))
      continue
    }
    let number: number | undefined
    if (block.kind === 'entry') counts.set(block.list, (number = (counts.get(block.list) ?? block.from - 1) + 1))
    const pieces = piecesOf(block, heightOf, high)
    for (const [index, piece] of pieces.entries()) {
      const need = heightOf(piece)
      if (used > 0 && used + need > high) end()
      // a heading does not stand alone at the foot of a slide
      const next = blocks[at + 1]
      if (piece.kind === 'heading' && used > 0 && next && next.kind !== 'table' && used + need + Math.min(heightOf(next), 2 * size * LINE_HEIGHT) > high) end()
      body.push({ block: piece, ...(index === 0 && number !== undefined && { number }), ...(pieces.length > 1 && { isCut: true }) })
      used += need
    }
  }
  end()
  return slides
}

/** The headings of the first two levels begin a slide. Where a text has only smaller ones, the largest of them do. 0: it has none at all. */
function levelOfTitles(blocks: readonly Block[]): number {
  const levels = blocks.flatMap((block) => (block.kind === 'heading' ? [block.level] : []))
  return levels.length === 0 ? 0 : Math.max(2, Math.min(...levels))
}
/** A line that is only bold, as models write one instead of a heading. */
const isLikeTitle = ({ words, quoted, depth }: Extract<Block, { kind: 'paragraph' }>): boolean => quoted === 0 && depth === 0 && words.every(({ bold, text }) => bold || text.trim() === '') && plainWords(words).length <= 80 && !/\n|[.!?]$/.test(plainWords(words).trim())

/** What is longer than a slide, in pieces that are not. */
function piecesOf(block: Block, heightOf: (block: Block) => number, high: number): Block[] {
  if (heightOf(block) <= high) return [block]
  if (block.kind === 'code') {
    const lines = block.text.split('\n')
    return halved(lines, (some) => ({ ...block, text: some.join('\n') }), heightOf, high)
  }
  if (!('words' in block)) return [block]
  // the next piece of an entry has no point of its own
  const [first, ...others] = halved(wordsApart(block.words), (some): Block => ({ ...block, words: joined(some) }), heightOf, high)
  return [first!, ...others.map((one): Block => (one.kind === 'entry' ? { kind: 'paragraph', words: one.words, quoted: 0, depth: one.depth + 1 } : one))]
}
/** As much as has room, and then the rest in the same way. */
function halved<T>(all: readonly T[], make: (some: readonly T[]) => Block, heightOf: (block: Block) => number, high: number): Block[] {
  const pieces: Block[] = []
  for (let from = 0; from < all.length;) {
    let [least, most] = [1, Math.min(all.length - from, 4_000)]
    while (least < most) {
      const middle = Math.ceil((least + most) / 2)
      if (heightOf(make(all.slice(from, from + middle))) <= high) least = middle
      else most = middle - 1
    }
    pieces.push(make(all.slice(from, from + least)))
    from += least
  }
  return pieces
}
/** Each word with its letters and the room behind it. A word without an end is cut. */
const wordsApart = (words: readonly Words[]): Words[] => words.flatMap(({ text, ...how }) => (text.match(/\S{1,60}\s*|\s+/g) ?? []).map((one) => ({ ...how, text: one })))
function joined(words: readonly Words[]): Words[] {
  const all: Words[] = []
  for (const { text, ...how } of words) {
    const last = all.at(-1)
    if (last && JSON.stringify({ ...last, text: '' }) === JSON.stringify({ ...how, text: '' })) last.text += text
    else all.push({ ...how, text })
  }
  return all
}

/** A table with more rows than a slide has room for, in several, each with its head. `above`: what stands over the first one on its slide. */
function tablesOf(table: Table, room: SlideRoom, above: number): TableOnSlide[] {
  const { head } = table
  const { widths, size } = columnsOf(table, room)
  const wide = widths.map((width) => (width - 2 * MARGIN.beside(size)) / (size * room.letters))
  const heightOf = (cells: readonly (readonly Words[])[], isBold = false) => Math.max(1, ...wide.map((width, column) => linesIn(cells[column] ?? [], width, isBold))) * size * LINE_HEIGHT + 2 * MARGIN.above + (size >= 12 ? 5 : 0)
  const ofHead = heightOf(head, true)
  const most = Math.max(4 * size, room.height - ofHead)
  const rows = table.rows.flatMap((cells) => rowsOf(cells, wide, size, most, heightOf))
  const tables: TableOnSlide[] = []
  let [some, heights, top] = [[] as Table['rows'], [ofHead], above]
  const end = () => {
    tables.push({ ...table, rows: some, widths, heights, size, box: { x: room.x, y: room.y + top, width: room.width, height: heights.reduce((sum, one) => sum + one, 0) } })
    ;[some, heights, top] = [[], [ofHead], 0]
  }
  const sum = () => heights.reduce((all, one) => all + one, 0)
  let used = ofHead
  for (const [index, cells] of rows.entries()) {
    const need = heightOf(cells)
    // under a sentence there has to be room for more than the head
    if (index === 0 && top > 0 && top + used + need > room.height) top = 0
    if (some.length > 0 && top + used + need > room.height) {
      end()
      used = sum()
    }
    some.push(cells)
    heights.push(need)
    used += need
  }
  end()
  return tables
}

/** A row that is higher than a slide goes on in the next ones. */
function rowsOf(cells: Table['rows'][number], wide: readonly number[], size: number, most: number, heightOf: (cells: Table['rows'][number]) => number): Table['rows'] {
  if (heightOf(cells) <= most) return [cells]
  const lines = Math.max(1, Math.floor((most - 2 * MARGIN.above - 5) / (size * LINE_HEIGHT)))
  const pieces = cells.map((words, column) => {
    const made = halved(wordsApart(words), (some) => ({ kind: 'paragraph', words: joined(some), quoted: 0, depth: 0 }), (block) => ('words' in block ? linesIn(block.words, wide[column]!) : 0), lines)
    return made.map((block) => ('words' in block ? block.words : []))
  })
  return Array.from({ length: Math.max(1, ...pieces.map((some) => some.length)) }, (_, at) => pieces.map((some) => some[at] ?? []))
}
