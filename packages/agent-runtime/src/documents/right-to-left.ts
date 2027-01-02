/**
 * The lines of a PDF page in Arabic, Hebrew and the other scripts that are read from right to left. A PDF says where each letter stands, and PDFium
 * writes the words of such a line from left to right: "the last word first". So the letters of the line are put where a reader finds them:
 *
 * - from right to left, but a number and words of another script inside from left to right, as every program shows them (Unicode, UAX 9)
 * - several letters in one sign, such as "لا", in the order in which they are spoken
 * - a bracket opens in front of a word, on whichever side it is drawn
 * - without the strokes that only make a word longer until the line is full
 *
 * In a line of another script, only the words from right to left are turned.
 */
import type { SignsOfPage } from '@nexgile/file-readers/pdf-sign-letters'

/** What is used of PDFium: a page of text is a number, and it writes what it says of a letter into its memory. */
export interface LettersOfPage {
  _FPDFText_LoadPage(page: number): number
  _FPDFText_ClosePage(text: number): void
  _FPDFText_CountChars(text: number): number
  _FPDFText_GetUnicode(text: number, index: number): number
  _FPDFText_GetLooseCharBox(text: number, index: number, box: number): number
  _FPDFText_GetCharOrigin(text: number, index: number, x: number, y: number): number
  _FPDFText_GetCharAngle(text: number, index: number): number
  wasmExports: { malloc(size: number): number; free(at: number): void }
  HEAPU8: Uint8Array
}

const RIGHT_TO_LEFT = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}]/u
const EVERY = new RegExp(`(?=\\p{L})${RIGHT_TO_LEFT.source}`, 'gu')
const LETTER = /\p{L}/gu
/** Two parts of a line with more room between them, by the height of the letters, are two cells of a table. */
const CELL_FROM = 1.2
/** Letters that are not higher or lower than this stand on one line. */
const SAME_BASE = 0.1
/** A mark alone can be so much higher than its letter. */
const MARK_BASE = 0.7
/** So much room is a space, in a file that draws none. */
const SPACE_FROM = 0.13
/** The letters of an italic font have an angle too. A line that is drawn upwards or upside down stays as PDFium reads it. */
const MOST_ANGLE = 0.6

const MOST_LETTERS = 100_000

/** One sign of the page, which can have several letters. `r`, `l`: letters of a script from right to left, or the other way; `n`: digits; `m`: a mark on a letter. */
interface Sign {
  text: string
  kind: 'r' | 'l' | 'n' | 'm' | 'space' | 'other'
  left: number
  right: number
  height: number
}

export const hasRightToLeft = (text: string): boolean => RIGHT_TO_LEFT.test(text)

/** `text`: the page as PDFium writes it. A line that has nothing from right to left stays as it is there. */
export function readRightToLeft(pdfium: LettersOfPage, page: number, text: string, signs?: SignsOfPage): string {
  const lines = text.split('\r\n')
  const letters = lettersOf(pdfium, page, text, signs)
  if (letters.length !== lines.length) return text
  const counts = lines.map(countOf)
  const whole = counts.reduce((sum, one) => ({ right: sum.right + one.right, all: sum.all + one.all }), { right: 0, all: 0 })
  const isPage = isMostly(whole)
  const read: string[] = []
  for (let at = 0; at < lines.length; at++) {
    const start = at
    for (let own = roomOf(letters[at]!); at + 1 < lines.length && (isPage || hasRightToLeft(`${lines[at]!}${lines[at + 1]!}`)); at++) {
      const next = roomOf(letters[at + 1]!)
      if (!own || !next || !isOneLine(own, next, isPage)) break
      own = both(own, next)
    }
    const line = lines.slice(start, at + 1).join(' ')
    const signs = letters.slice(start, at + 1).flatMap((one, i) => (i === 0 ? one : [END, ...one]))
    // digits and a full stop that stand alone in a line are read as the lines around them
    const isOurs = hasRightToLeft(line) || (isPage && !/\p{L}/u.test(line))
    if (!isOurs || signs.some(({ isTurned }) => isTurned)) {
      read.push(...lines.slice(start, at + 1))
      continue
    }
    const [own, seen] = [countOf(line), together(signs)]
    const others = { right: whole.right - own.right, all: whole.all - own.all }
    read.push(lineOf(seen, others.right > 0 && isMostly(others) ? true : (sideOf(seen) ?? isMostly(own))))
  }
  return read.join('\r\n')
}

const countOf = (text: string): { right: number; all: number } => ({ right: text.match(EVERY)?.length ?? 0, all: text.match(LETTER)?.length ?? 0 })
const isMostly = ({ right, all }: { right: number; all: number }): boolean => right > 0 && right * 2 >= all
/** Whether a line goes from right to left whose first and last letters are both of such a script, or both of none. Null: one of them is. */
function sideOf(signs: readonly Sign[]): boolean | null {
  const [first, last] = [signs.find(isStrong), signs.findLast(isStrong)]
  return first?.kind === last?.kind ? first?.kind !== 'l' : null
}
const isStrong = ({ kind }: Sign): boolean => kind === 'r' || kind === 'l'

/** One letter as PDFium tells it. `base`: how high the line is on which it stands. `isTurned`: it is drawn upwards, or upside down. */
export interface Letter {
  letter: string
  left: number
  right: number
  height: number
  base: number
  isTurned: boolean
}
const END: Letter = { letter: ' ', left: 0, right: 0, height: 0, base: 0, isTurned: false }

/** The letters of each line, as PDFium has put them. `written`: the page as PDFium writes it. `signs`: what a person sees in place of some of them. */
export function lettersOf(pdfium: LettersOfPage, page: number, written: string, signs?: SignsOfPage): Letter[][] {
  // no page of a book has so many letters, and only a file that was made to do harm
  if (written.length > MOST_LETTERS) return []
  const text = pdfium._FPDFText_LoadPage(page)
  const at = pdfium.wasmExports.malloc(32)
  try {
    const lines: Letter[][] = [[]]
    for (let index = 0, count = pdfium._FPDFText_CountChars(text); index < count; index++) {
      const code = pdfium._FPDFText_GetUnicode(text, index)
      if (code === 10) lines.push([])
      if (code === 10 || code === 13 || code === 0) continue
      pdfium._FPDFText_GetLooseCharBox(text, index, at)
      pdfium._FPDFText_GetCharOrigin(text, index, at + 16, at + 24)
      const box = new DataView(pdfium.HEAPU8.buffer, at, 32)
      const [side, top, right, bottom] = [0, 4, 8, 12].map((from) => box.getFloat32(from, true)) as [number, number, number, number]
      const angle = pdfium._FPDFText_GetCharAngle(text, index)
      const letter = signs?.get(index) ?? (code >= 0xd800 && code < 0xe000 ? String.fromCharCode(code) : String.fromCodePoint(code))
      // of some fonts the box is as wide as what is drawn, and the letter begins before that
      const left = Math.min(side, box.getFloat64(16, true))
      lines.at(-1)!.push({ letter, left, right, height: top - bottom, base: box.getFloat64(24, true), isTurned: letter.trim() !== '' && Math.min(angle, 2 * Math.PI - angle) > MOST_ANGLE })
    }
    return lines
  } finally {
    pdfium.wasmExports.free(at)
    pdfium._FPDFText_ClosePage(text)
  }
}

/** Where the letters of a line stand. `isMark`: it has nothing but marks. */
interface Room {
  left: number
  right: number
  height: number
  base: number
  isMark: boolean
}
function roomOf(line: readonly Letter[]): Room | null {
  let room: Room | null = null
  for (const { letter, left, right, height, base } of line) {
    if (right <= left || letter.trim() === '') continue
    const own = { left, right, height, base, isMark: /\p{M}/u.test(letter) }
    room = room ? both(room, own) : own
  }
  return room
}
/** What a mark says of the height is nothing for the line. */
const both = (one: Room, other: Room): Room => (one.isMark === other.isMark
  ? { ...other, left: Math.min(one.left, other.left), right: Math.max(one.right, other.right), height: Math.max(one.height, other.height) }
  : one.isMark ? other : one)

/** PDFium begins a line where a mark stands higher than the letters, also inside of a word, and between two cells. `isAnywhere`: however far the two are from each other. */
function isOneLine(line: Room, next: Room, isAnywhere: boolean): boolean {
  const isMark = line.isMark || next.isMark
  if (Math.abs(line.base - next.base) > line.height * (isMark ? MARK_BASE : SAME_BASE)) return false
  return (isAnywhere && !isMark) || (next.left - line.right < line.height * CELL_FROM && line.left - next.right < line.height * CELL_FROM)
}

/** Letters at one place are one sign. PDFium turns the letters of a word from right to left, and those of such a sign with them. */
function together(letters: readonly Letter[]): Sign[] {
  const signs: Array<Omit<Sign, 'kind'> & { letters: string[]; isFirst: boolean }> = []
  let isFirst = true
  const isMarkAt = (at: number, { left, right }: { left: number; right: number }): boolean => letters[at] !== undefined && letters[at].left === left && letters[at].right === right && /\p{M}/u.test(letters[at].letter)
  for (const [at, { letter, left, right, height }] of letters.entries()) {
    const box = { left, right, height }
    const last = signs.at(-1)
    const isSpace = letter.trim() === ''
    // a mark that has a sign of its own is "a mark on a space" for Unicode
    if (isSpace && (isMarkAt(at - 1, box) || isMarkAt(at + 1, box))) continue
    if (!isSpace && !isFirst && last!.left === box.left && last!.right === box.right && box.right > box.left) last!.letters.push(letter)
    // PDFium adds a space without a size where the next letter does not stand beside the last one, and here that is any word
    else if (!isSpace || box.right > box.left) signs.push({ ...box, letters: [letter], text: '', isFirst })
    isFirst = isSpace
  }
  // where the letters of a word stand says in which order PDFium wrote them, and a word that is one sign was written as most others of its line
  const steps = signs.map((sign, at) => {
    const next = signs[at + 1]
    return !next || next.isFirst || !isRight(sign.letters) || !isRight(next.letters) ? 0 : Math.sign(middle(next) - middle(sign))
  })
  const usual = steps.reduce<number>((sum, step) => sum + step, 0)
  return signs.map(({ letters, isFirst: _, ...sign }, at) => {
    const isTurned = letters.length > 1 && (steps[at] || steps[at - 1] || usual || -1) < 0 && isRight(letters)
    const text = inOrder((isTurned ? letters.reverse() : letters).join(''))
    return { ...sign, text, kind: kindOf(text) }
  }).sort((a, b) => middle(a) - middle(b))
}
const isRight = (letters: readonly string[]): boolean => letters.some(hasRightToLeft)
const middle = ({ left, right }: { left: number; right: number }): number => (left + right) / 2
/** Nothing is joined to an alef, so in one sign the lam always comes first. */
const inOrder = (text: string): string => text.replace(/^([اأإآٱ])ل$/u, 'ل$1')

function kindOf(text: string): Sign['kind'] {
  if (text.trim() === '') return 'space'
  if (/^\p{M}+$/u.test(text)) return 'm'
  if (/\p{Nd}/u.test(text)) return 'n'
  if (!/[\p{L}\p{M}]/u.test(text)) return 'other'
  return hasRightToLeft(text) || /^ـ+$/.test(text) ? 'r' : 'l'
}
/** A line as it is read. `isRightToLeft`: it begins on the right side. */
function lineOf(signs: readonly Sign[], isRightToLeft: boolean): string {
  const line = withSpaces(withMarks(signs))
  let read: Sign[] = []
  if (isRightToLeft) read = turned(line)
  else {
    for (let at = 0; at < line.length; ) {
      const end = line[at]!.kind === 'r' ? endOf(line, at, (kind) => kind === 'r', (kind) => kind === 'l') : at
      read.push(...(line[at]!.kind === 'r' ? turned(line.slice(at, end + 1)) : [line[at]!]))
      at = end + 1
    }
  }
  const text = read.map((sign) => sign.text).join('').replace(/\s+/g, ' ').trim()
  return withBrackets(text).replace(/ـ+/g, (stroke, at: number) => (/\p{L}\p{M}{0,3}$/u.test(text.slice(Math.max(0, at - 4), at)) && /^\p{M}{0,3}\p{L}/u.test(text.slice(at + stroke.length, at + stroke.length + 4)) ? '' : stroke))
}

/** A mark stands behind the letter that it is drawn on. */
function withMarks(signs: readonly Sign[]): Sign[] {
  const line = signs.filter(({ kind }) => kind !== 'm').map((sign) => ({ ...sign }))
  const letters = line.filter(({ kind }) => kind === 'r' || kind === 'l')
  if (letters.length === 0) return [...signs]
  const rooms = new Map<Sign, { left: number; right: number }>()
  let at = 0
  // both stand from left to right
  for (const mark of signs) {
    if (mark.kind !== 'm') continue
    while (at + 1 < letters.length && Math.abs(middle(letters[at + 1]!) - middle(mark)) <= Math.abs(middle(letters[at]!) - middle(mark))) at++
    const letter = letters[at]!
    // some programs give a part of the letter's room to the mark, and that must not change which one is the nearest to the next mark
    rooms.set(letter, { left: Math.min(rooms.get(letter)?.left ?? letter.left, mark.left), right: Math.max(rooms.get(letter)?.right ?? letter.right, mark.right) })
    letter.text += mark.text
  }
  for (const [letter, room] of rooms) Object.assign(letter, room)
  return line
}

/** With a space where the file draws none, and a wide one between two cells. */
function withSpaces(line: readonly Sign[]): Sign[] {
  const height = line.reduce((most, sign) => Math.max(most, sign.height), 0)
  const drawn = line.filter(({ kind }) => kind === 'space').map(({ left, right }) => right - left).sort((a, b) => a - b)
  const usual = drawn[Math.floor(drawn.length / 2)]
  let [end, isDrawn, isMarked] = [-Infinity, false, false]
  return line.flatMap((sign) => {
    if (sign.kind === 'space') {
      isDrawn = true
      return []
    }
    const from = end
    const room = sign.left - from
    // some programs leave room beside a letter with a mark, and only what is as wide as the other spaces of the line is one
    const isNextToMark = isMarked || /\p{M}/u.test(sign.text)
    const hasSpace = from !== -Infinity && (isDrawn || (usual !== undefined && isNextToMark ? Math.abs(room - usual) < usual / 8 : room > height * SPACE_FROM))
    ;[end, isDrawn, isMarked] = [Math.max(end, sign.right), false, /\p{M}/u.test(sign.text)]
    return hasSpace ? [{ text: ' ', kind: 'space', left: from, right: Math.max(from, sign.left), height }, sign] : [sign]
  })
}

const isCell = ({ kind, left, right, height }: Sign): boolean => kind === 'space' && right - left > height * CELL_FROM

/** The last sign of a run that begins at `start`: up to there every one that `ends` it stands, and between them none that `breaks` it. */
function endOf(line: readonly Sign[], start: number, ends: (kind: Sign['kind']) => boolean, breaks: (kind: Sign['kind']) => boolean): number {
  let end = start
  for (let at = start + 1; at < line.length && !breaks(line[at]!.kind) && !isCell(line[at]!); at++) if (ends(line[at]!.kind)) end = at
  return end
}

/** From the right end to the left one. What is written from left to right inside keeps its order. */
function turned(line: readonly Sign[]): Sign[] {
  const runs: Sign[][] = []
  /** Up to here there are numbers only. */
  let numbers = -1
  for (let at = 0; at < line.length; ) {
    const { kind } = line[at]!
    let end = at
    if (kind === 'l' || (kind === 'n' && at > numbers)) {
      end = endOf(line, at, (one) => one === 'l' || one === 'n', (one) => one === 'r')
      if (!line.slice(at, end + 1).some((sign) => sign.kind === 'l')) numbers = end
    }
    if (at <= numbers && kind === 'n') end = endOfNumber(line, at)
    // a sign in front of a number belongs to it, and so does a percent sign on either side. The "1-" of a list stands at the right end
    const run = line.slice(at, end + 1)
    const before = runs.at(-1)?.[0]
    const isListed = end === line.length - 1 && line.some((sign) => sign.kind === 'r')
    if (kind === 'n' && !isListed && before && runs.at(-1)!.length === 1 && /^[+\-−٪%]$/.test(before.text) && (line[at - 2]?.kind ?? 'space') === 'space') {
      runs.pop()
      runs.push(/[٪%]/.test(before.text) ? [...run, before] : [before, ...run])
    } else runs.push(run)
    at = end + 1
    if (kind === 'n' && /^[٪%]$/.test(line[at]?.text ?? '')) runs.at(-1)!.push(line[at++]!)
  }
  return runs.reverse().flat()
}

/** Of a number with its points and strokes, "1,250.00" or "2026/03/04", or of a phone number, whose groups stand in their order behind a "+" or "00". */
function endOfNumber(line: readonly Sign[], start: number): number {
  const isPhone = line[start - 1]?.text === '+' || (line[start]!.text === '0' && line[start + 1]?.text === '0')
  let end = start
  for (let at = start + 1; at < line.length; at++) {
    const { kind, text } = line[at]!
    if (kind === 'n') end = at
    else if (at !== end + 1 || !(isPhone ? /^[-./ ()]$/ : /^[.,:/٫٬’'\-]$/).test(text)) break
  }
  return end
}

const OTHER_SIDE: Readonly<Record<string, string>> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '«': '»', '»': '«' }
/** A bracket between a space and a word opens, and one between a word and a space closes. */
const withBrackets = (text: string): string =>
  text.replace(/(?<=^|[\s()[\]{}])[)\]}»](?=[\p{L}\p{N}])|(?<=[\p{L}\p{M}\p{N}.%!?؟)\]])[([{«](?=$|[\s.,:;،؛؟!?()[\]{}])/gu, (bracket) => OTHER_SIDE[bracket]!)
