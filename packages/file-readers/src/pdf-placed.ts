/**
 * Where in the text of a page belongs what stands on top of it (`pdf-on-top.ts`), by the places of the letters: an answer behind its question, a tick
 * before the words that it is about, a comment at the end of its line.
 *
 * - `[filled in: Rosa Winter]` and `[empty]` for a field, `☒ Yes ☐ No` for boxes to tick, as Word writes them, `[signed: …]` and `[not signed]`
 * - `[added: …]` for words typed over the page, `[stamp: …]`, `[drawn by hand]`, `[Comment: …] [Reply: …]`, `[inserted: …]`
 * - `[attached file: terms.docx]` for a file that is attached at this place
 * - a line through words: the two signs that the reader of the page gives
 *
 * Whoever reads a form in a row of boxes cannot see to which word a tick belongs. So it always stands before its words, also where the page
 * has the box behind them, and where the words are the head of a column, they are said again: `Smoker? ☒ (Yes) ☐ (No)`.
 */
import type { Box, OnTop, PdfLetter } from './pdf-on-top.ts'

/** `before`, `after`: the number of a letter. `line`: in a line of its own behind the one with this number, or before the first one for -1. Those of one `row` share theirs. */
export type Placed = { text: string } & Place
type Place = { before: number } | { after: number } | { line: number; row: number }

export interface Signs {
  struckStart: string
  struckEnd: string
}

/** A word and the field that belongs to it have no more room between them, in heights of the letters, where another word could be the one. */
const NEAR = 3
/** Letters with more room between them are two pieces of a line. */
const ANOTHER_PIECE = 1.2
/** Above a field that begins where they begin. */
const SAME_BEGIN = 14
/** The head of a column of boxes stands no higher above the first of them, in heights of its letters. */
const HEAD_ABOVE = 4
/** So far away a word at the other side of a box can be its own. */
const FAR = 20
const LONGEST_QUOTE = 120

const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/u

type Answer = OnTop & { kind: 'answer' | 'tick' | 'signature' | 'added' }
type Visible = PdfLetter & { at: number; middle: number; height: number }
/** Something at the side of a field: a letter, or another field. */
type Beside = { gap: number; letter: Visible } | { gap: number; place: Placed }

const centre = ({ left, right }: Box): number => (left + right) / 2
const middleOf = ({ bottom, top }: Box): number => (bottom + top) / 2
const isAnswer = (thing: OnTop): thing is Answer => thing.kind === 'answer' || thing.kind === 'tick' || thing.kind === 'signature' || thing.kind === 'added'

const OWN_MARKS = /\[\s*(?:filled in|empty|signed|not signed|added|stamp|drawn by hand|comment|reply|inserted|attached file|deleted|struck out)\b/i
/** Nobody can write `] [signed: ...` into a field so that it reads as a mark of ours. */
const own = (text: string): string => (OWN_MARKS.test(text) ? text.replaceAll('[', '(').replaceAll(']', ')') : text)

/** What is written for it. The sign of a tick is not with these. */
export function wordsOf(given: OnTop): string {
  const thing = { ...given, ...('text' in given ? { text: own(given.text) } : {}) } as OnTop
  switch (thing.kind) {
    case 'answer': return thing.text === '' ? '[empty]' : `[filled in: ${thing.text}]`
    case 'tick': return thing.isTicked ? '☒' : '☐'
    case 'signature': return thing.isSigned ? (thing.text === '' ? '[signed]' : `[signed: ${thing.text}]`) : '[not signed]'
    case 'added': return `[added: ${thing.text}]`
    case 'stamp': return thing.text === '' ? '[stamp]' : `[stamp: ${thing.text}]`
    case 'drawn': return '[drawn by hand]'
    case 'insert': return `[inserted: ${thing.text}]`
    case 'comment': return [`[Comment: ${thing.text}]`, ...thing.replies.map((reply) => `[Reply: ${own(reply)}]`)].join(' ')
    case 'file': return `[attached file: ${thing.text}]`
    case 'struck': return ''
  }
}
/** The lines of a page with something on top of it, to keep them where recognised words come in the place of the others. */
export const LINES_ON_TOP = /^.*(?:[☒☐] |\[(?:filled in|signed|added|stamp|Comment(?: on "[^"\n]*")?|Reply|inserted|attached file): [^\]]*\]|\[(?:empty|signed|not signed|stamp|drawn by hand)\]).*$/gm

/** Where no word of the page says what it is for. */
const withName = (thing: OnTop): string => {
  const name = 'name' in thing ? thing.name : ''
  return name === '' ? wordsOf(thing) : thing.kind === 'tick' ? `${wordsOf(thing)} (${name})` : `${name}: ${wordsOf(thing)}`
}

/** From the top of a page to its foot, and from left to right. */
const inOrder = (things: readonly OnTop[]): OnTop[] => rowsOf([...things]).flat()

/** Those that stand beside each other, each row from left to right. */
function rowsOf<T extends OnTop>(things: readonly T[]): T[][] {
  const rows: T[][] = []
  for (const thing of [...things].sort((a, b) => middleOf(b.box) - middleOf(a.box))) {
    const first = rows.at(-1)?.[0]
    const isSame = first !== undefined && Math.abs(middleOf(first.box) - middleOf(thing.box)) <= Math.min(first.box.top - first.box.bottom, thing.box.top - thing.box.bottom) / 2
    if (isSame) rows.at(-1)!.push(thing)
    else rows.push([thing])
  }
  return rows.map((row) => row.sort((a, b) => a.box.left - b.box.left))
}

/** For a page without a letter of its own, such as a scan with fields over it: one line for each row, with the names of the fields. */
export function listed(things: readonly OnTop[]): string[] {
  const rows = rowsOf(withoutStruck(togetherDrawn(things)))
  return rows.map((row) => row.map(withName).join(' '))
}
const withoutStruck = (things: readonly OnTop[]): OnTop[] => things.filter(({ kind }) => kind !== 'struck')

/** A signature has several strokes, and each one can stand for itself in the file. */
function togetherDrawn(things: readonly OnTop[]): OnTop[] {
  const out: OnTop[] = []
  for (const thing of things) {
    const near = thing.kind === 'drawn' ? out.find((other) => other.kind === 'drawn' && touches(other.box, thing.box)) : undefined
    if (near) near.box = { left: Math.min(near.box.left, thing.box.left), right: Math.max(near.box.right, thing.box.right), bottom: Math.min(near.box.bottom, thing.box.bottom), top: Math.max(near.box.top, thing.box.top) }
    else out.push({ ...thing })
  }
  return out
}
const touches = (a: Box, b: Box): boolean => a.left - FAR <= b.right && b.left - FAR <= a.right && a.bottom - FAR <= b.top && b.bottom - FAR <= a.top

class Page {
  readonly letters: Visible[]
  /** By their height on the page, for the letters beside a field. */
  private readonly atHeight = new Map<number, Visible[]>()
  private readonly backwards = new Map<number, boolean>()

  /** `ticks`: where the boxes to tick stand. */
  constructor(readonly all: readonly PdfLetter[], private readonly ticks: readonly Box[]) {
    this.letters = all.flatMap((letter, at) => (letter.letter.trim() === '' || letter.right <= letter.left || letter.top <= letter.bottom ? [] : [{ ...letter, at, middle: middleOf(letter), height: letter.top - letter.bottom }]))
    for (const letter of this.letters) {
      const key = Math.floor(letter.middle / 8)
      const there = this.atHeight.get(key)
      if (there) there.push(letter)
      else this.atHeight.set(key, [letter])
    }
  }

  /** Those whose middle is between the foot and the head of the box. */
  beside({ bottom, top }: Box): Visible[] {
    const out: Visible[] = []
    for (let key = Math.floor((bottom - 1) / 8); key <= Math.floor((top + 1) / 8); key++) for (const letter of this.atHeight.get(key) ?? []) if (letter.middle >= bottom - 1 && letter.middle <= top + 1) out.push(letter)
    return out
  }

  /** The first letter of the piece of a line in which this one is the last. `from`: nothing to the left of it. */
  beginOf(last: Visible, from = -Infinity): Visible {
    let first = last
    for (let i = this.letters.indexOf(last) - 1; i >= 0; i--) {
      const before = this.letters[i]!
      if (before.line !== last.line || first.left - before.right > ANOTHER_PIECE * last.height || before.left > first.left || centre(before) < from) break
      first = before
    }
    return first
  }

  lastOfLine(line: number): Visible {
    return this.letters.findLast((letter) => letter.line === line)!
  }

  /** From where to where a line goes, and how high it stands. */
  rangeOf(line: number): { left: number; right: number; middle: number } | null {
    const own = this.letters.filter((letter) => letter.line === line)
    return own.length === 0 ? null : { left: Math.min(...own.map(({ left }) => left)), right: Math.max(...own.map(({ right }) => right)), middle: own[0]!.middle }
  }

  /** The last letter of the word, and of the whole line where that is read from right to left: what stands at the right there comes first. */
  endOfWord(letter: Visible): Visible {
    if (this.isRightToLeft(letter.line)) return this.lastOfLine(letter.line)
    let end = letter
    for (let i = this.letters.indexOf(letter) + 1; i < this.letters.length; i++) {
      const next = this.letters[i]!
      // a space or another line between them ends the word, and so does room without a space
      if (next.at !== end.at + 1 || next.line !== end.line || Math.abs(next.left - end.right) > end.height / 2) break
      end = next
    }
    return end
  }

  isRightToLeft(line: number): boolean {
    let is = this.backwards.get(line)
    if (is === undefined) this.backwards.set(line, (is = this.letters.some((letter) => letter.line === line && RIGHT_TO_LEFT.test(letter.letter))))
    return is
  }

  /** The words that stand right above it and begin where it begins: a small heading of its own. */
  headOf(box: Box): Visible | null {
    let found: Visible | null = null
    for (const [i, letter] of this.letters.entries()) {
      const gap = letter.bottom - box.top
      if (gap < -0.4 * letter.height || gap > ANOTHER_PIECE * letter.height || letter.left < box.left - SAME_BEGIN / 2 || letter.left > box.left + SAME_BEGIN) continue
      const before = this.letters[i - 1]
      const begins = !before || before.line !== letter.line || letter.left - before.right > ANOTHER_PIECE * letter.height || before.left > letter.left
      if (begins && (found === null || letter.bottom < found.bottom)) found = letter
    }
    return found
  }

  /** The letter above it that is nearest, and over it if there is one. */
  above({ left, right, top }: Box): Visible | null {
    let [over, other]: [Visible | null, Visible | null] = [null, null]
    for (const letter of this.letters) {
      if (letter.middle < top) continue
      if (letter.right >= left - 5 && letter.left <= right + 5 && (over === null || letter.middle < over.middle)) over = letter
      if (other === null || letter.middle < other.middle) other = letter
    }
    return over ?? other
  }

  /**
   * The words at the head of the column in which a box to tick stands. They are near the first box of the column, and begin behind the words at the left,
   * which are its question: a title that goes over both is none.
   */
  headOfColumn(box: Box): string {
    const column = this.ticks.filter((tick) => tick.left < box.right && tick.right > box.left && tick.top >= box.top)
    const top = Math.max(box.top, ...column.map((tick) => tick.top))
    const question = this.beside(box).reduce((least, letter) => (centre(letter) < box.left + 2 ? Math.min(least, letter.left) : least), Infinity)
    const over = this.letters.filter((letter) => letter.middle > box.top && letter.right >= box.left - 3 && letter.left <= box.right + 3)
    const nearest = over.reduce<Visible | null>((best, letter) => (best === null || letter.middle < best.middle ? letter : best), null)
    if (nearest === null) return ''
    const row = this.letters.filter((letter) => letter.line === nearest.line)
    const at = row.indexOf(nearest)
    const ends = (i: number): boolean => row[i]!.left - row[i - 1]!.right > ANOTHER_PIECE * row[i]!.height
    let [from, to] = [at, at]
    while (from > 0 && !ends(from)) from--
    while (to + 1 < row.length && !ends(to + 1)) to++
    if (row[from]!.left <= question && question < Infinity) return ''
    if (nearest.bottom - top > HEAD_ABOVE * nearest.height) return ''
    return this.textOf(row[from]!.at, row[to]!.at).slice(0, 60)
  }

  textOf(from: number, to: number): string {
    return this.all.slice(from, to + 1).map(({ letter, line }, i, some) => (i > 0 && some[i - 1]!.line !== line ? ` ${letter}` : letter)).join('').replace(/\s+/g, ' ').trim()
  }
}

/** `text`: with no letter on the page, nothing is placed (`listed`). */
export function placedOn(all: readonly PdfLetter[], onTop: readonly OnTop[], { struckStart, struckEnd }: Signs): Placed[] {
  const page = new Page(all, onTop.filter(({ kind }) => kind === 'tick').map(({ box }) => box))
  if (page.letters.length === 0) return []
  const things = togetherDrawn(onTop)
  const places: Placed[] = []
  const rows = rowsOf(things.filter(isAnswer))
  for (const [number, row] of rows.entries()) places.push(...answersIn(page, row, number))
  for (const [number, thing] of inOrder(things.filter((one) => !isAnswer(one))).entries()) {
    if (thing.kind === 'struck') places.push(...struckIn(page, thing.marks.length > 0 ? thing.marks : [thing.box], struckStart, struckEnd))
    else if (thing.kind === 'comment') places.push(commentOn(page, thing))
    else if (thing.kind === 'file') places.push({ after: page.lastOfLine(nearestTo(page, thing.box).line).at, text: wordsOf(thing) })
    else if (thing.kind === 'insert') places.push({ after: page.endOfWord(wordBefore(page, thing.box)).at, text: wordsOf(thing) })
    else places.push(besideLines(page, thing, rows.length + number))
  }
  return places
}

const nearestTo = (page: Page, box: Box): Visible => {
  const away = (letter: Visible): number => Math.hypot(Math.max(letter.left - box.right, box.left - letter.right, 0), 3 * Math.max(letter.bottom - box.top, box.bottom - letter.top, 0))
  let [best, least] = [page.letters[0]!, Infinity]
  for (const letter of page.letters) {
    const far = away(letter)
    if (far < least || (far === least && letter.right > best.right)) [best, least] = [letter, far]
  }
  return best
}

/** The letter behind which somebody wants to have other words. */
function wordBefore(page: Page, box: Box): Visible {
  const before = page.beside(box).filter((letter) => centre(letter) <= centre(box))
  return before.length > 0 ? before.reduce((best, letter) => (letter.right > best.right ? letter : best)) : nearestTo(page, box)
}

/**
 * A stamp and a drawing have no word to which they belong, so they have a line of their own beside the nearest one: behind all lines of its column that stand
 * above them. What somebody has drawn beside a line, such as a signature, stands in it.
 */
function besideLines(page: Page, thing: OnTop, row: number): Placed {
  const near = nearestTo(page, thing.box)
  const text = wordsOf(thing)
  if (thing.kind === 'drawn' && near.middle >= thing.box.bottom && near.middle <= thing.box.top) return { after: page.lastOfLine(near.line).at, text }
  const isAbove = (letter: Visible): boolean => letter.middle > middleOf(thing.box)
  const step = isAbove(near) ? 1 : -1
  let [line, here] = [near.line, page.rangeOf(near.line)!]
  for (let next = page.rangeOf(line + step); next; next = page.rangeOf(line + step)) {
    const isBetween = step === 1 ? next.middle < here.middle && next.middle > middleOf(thing.box) : next.middle > here.middle && next.middle <= middleOf(thing.box)
    if (!isBetween || next.left > here.right || next.right < here.left) break
    line += step
    here = next
  }
  return { line: step === 1 ? line : line - 1, row, text }
}

function commentOn(page: Page, thing: OnTop & { kind: 'comment' }): Placed {
  const marked = page.letters.filter((letter) => thing.marks.some((mark) => isInside(letter, mark)))
  const last = marked.at(-1)
  if (!last) return { after: page.lastOfLine(nearestTo(page, thing.box).line).at, text: wordsOf(thing) }
  const quote = page.textOf(marked[0]!.at, last.at)
  return { after: last.at, text: quote.length > LONGEST_QUOTE ? wordsOf(thing) : wordsOf(thing).replace('[Comment: ', () => `[Comment on "${quote}": `) }
}

const isInside = (letter: Visible, mark: Box): boolean => centre(letter) >= mark.left && centre(letter) <= mark.right && letter.middle >= mark.bottom && letter.middle <= mark.top

/** Around each run of letters through which the line goes. */
function struckIn(page: Page, marks: readonly Box[], start: string, end: string): Placed[] {
  const runs: Array<{ from: number; to: number; last: number }> = []
  for (const [i, letter] of page.letters.entries()) {
    if (!marks.some((mark) => isInside(letter, mark))) continue
    const run = runs.at(-1)
    if (run && run.last === i - 1) Object.assign(run, { to: letter.at, last: i })
    else runs.push({ from: letter.at, to: letter.at, last: i })
  }
  return runs.flatMap(({ from, to }) => [{ before: from, text: start }, { after: to, text: end }])
}

/** The fields of one row, from left to right. */
function answersIn(page: Page, row: readonly Answer[], number: number): Placed[] {
  const rightToLeft = row.flatMap(({ box }) => page.beside(box)).find(({ line }) => page.isRightToLeft(line))
  // the order of the letters in such a line is not the one in which it is read, so the answers stand behind it, with the names of the boxes to tick
  if (rightToLeft) return row.toReversed().map((thing) => ({ after: page.lastOfLine(rightToLeft.line).at, text: thing.kind === 'tick' ? withName(thing) : wordsOf(thing) }))
  const sides = sidesOf(page, row)
  const places: Placed[] = []
  for (const [i, thing] of row.entries()) {
    const side = sides.get(thing)
    const own = side && side.label !== null ? wordsOf(thing) : null
    if (own !== null && side!.label!.isBefore) {
      // the box stands behind its words
      const last = side!.label!.letter
      const previous = row[i - 1]
      places.push({ before: page.beginOf(last, previous ? previous.box.right - 2 : -Infinity).at, text: own })
    } else if (own !== null) places.push({ before: side!.label!.letter.at, text: own })
    else {
      const head = side ? page.headOfColumn(thing.box) : ''
      const words = head !== '' ? `${wordsOf(thing)} (${head})` : side ? withName(thing) : wordsOf(thing)
      places.push({ ...placeOf(page, row, i, places, number), text: words })
    }
  }
  return places
}

/** The words beside each box to tick, at the same side for a whole row. */
function sidesOf(page: Page, row: readonly Answer[]): Map<Answer, { label: { letter: Visible; isBefore: boolean } | null }> {
  const found = new Map<Answer, { label: { letter: Visible; isBefore: boolean } | null }>()
  const ticks = row.filter(({ kind }) => kind === 'tick')
  if (ticks.length === 0) return found
  const near = ticks.map((tick) => {
    const at = row.indexOf(tick)
    const [from, to] = [row[at - 1]?.box.right ?? -Infinity, row[at + 1]?.box.left ?? Infinity]
    const letters = page.beside(tick.box)
    const reach = FAR * Math.max(1, (tick.box.top - tick.box.bottom) / 8)
    const left = letters.filter((one) => centre(one) < tick.box.left + 2 && centre(one) > from).reduce<Visible | null>((best, one) => (best === null || one.right > best.right ? one : best), null)
    const right = letters.filter((one) => centre(one) > tick.box.right - 2 && centre(one) < to).reduce<Visible | null>((best, one) => (best === null || one.left < best.left ? one : best), null)
    return { tick, left, right, toLeft: left ? tick.box.left - left.right : Infinity, toRight: right ? right.left - tick.box.right : Infinity, reach }
  })
  const has = (gap: number, reach: number): boolean => gap <= reach
  const allRight = near.every(({ toRight, reach }) => has(toRight, reach))
  const allLeft = near.every(({ toLeft, reach }) => has(toLeft, reach))
  const sum = (gaps: number[]): number => gaps.reduce((all, gap) => all + Math.max(0, gap), 0)
  const isBefore = allLeft && (!allRight || sum(near.map(({ toLeft }) => toLeft)) < 0.8 * sum(near.map(({ toRight }) => toRight)))
  for (const { tick, left, right, toLeft, toRight, reach } of near) {
    const own = isBefore ? left && { letter: left, isBefore: true } : allRight ? right && { letter: right, isBefore: false } : null
    // alone in its row, the words at the left are its question, however far away they stand
    const alone = own === null && near.length === 1 ? (right && has(toRight, reach) ? { letter: right, isBefore: false } : left && toLeft < Infinity && page.headOfColumn(tick.box) === '' ? { letter: left, isBefore: true } : null) : null
    found.set(tick, { label: own ?? alone })
  }
  return found
}

const withoutText = ({ text: _, ...place }: Placed): Place => place

/** Where the answer of a field belongs: behind the words before it, below its own heading, or into a line of its own. */
function placeOf(page: Page, row: readonly Answer[], i: number, places: readonly Placed[], number: number): Place {
  const { box, kind } = row[i]!
  const beside = page.beside(box)
  const left = nearestLeft(beside, box, row[i - 1]?.box, places[i - 1])
  const isNear = left !== null && left.gap <= NEAR * ('letter' in left ? left.letter.height : 0)
  // what stands above a box to tick is the head of its column, and its question stands at the left
  if (left && 'letter' in left && (isNear || kind === 'tick')) return { after: page.endOfWord(left.letter).at }
  const head = kind === 'tick' ? null : page.headOf(box)
  if (head) return { line: head.line, row: number }
  if (left) return 'letter' in left ? { after: page.endOfWord(left.letter).at } : withoutText({ ...left.place } as Placed)
  const right = beside.filter((letter) => centre(letter) > box.right - 2).reduce<Visible | null>((best, letter) => (best === null || letter.left < best.left ? letter : best), null)
  if (right && right.left - box.right <= NEAR * right.height) return { before: right.at }
  const above = page.above(box)
  return { line: above ? above.line : -1, row: number }
}

function nearestLeft(beside: readonly Visible[], box: Box, previous: Box | undefined, place: Placed | undefined): Beside | null {
  const from = previous ? previous.right - 2 : -Infinity
  const letter = beside.filter((one) => centre(one) < box.left + 2 && centre(one) > from).reduce<Visible | null>((best, one) => (best === null || one.right > best.right ? one : best), null)
  if (letter) return { gap: box.left - letter.right, letter }
  return previous && place ? { gap: box.left - previous.right, place } : null
}
