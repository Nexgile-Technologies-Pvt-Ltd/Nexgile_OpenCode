/**
 * The lines of a PDF page from the pieces of text that it draws (QAL, #1865). A PDF has no spaces, cells or lines of its own: it says where
 * each piece stands. So the gap before a piece says whether a word goes on, another one begins, or the next column:
 *
 * - no gap, or a hair's breadth: the piece goes on with the word before it, as where the page changes to bold;
 * - a gap: a space; a wide one, as between two cells of a table or before the page number in a contents list: `WIDE`;
 * - a small digit above or below the line is one there too, `10²`, `H₂O`, `the shop¹`: neither `102` nor a line of its own;
 * - `REQ-` and `001` below it are one number again;
 * - the bullets of Word's fonts for signs are `•`;
 * - a piece that begins after the last one ended, a little higher or lower than it, stands in the same row: a cell or a box to tick
 *   in another font (#2498);
 * - a line that ends a sentence, with more room below it than between the lines of a paragraph, ends its paragraph: an empty line;
 * - a line of Arabic or Hebrew that is drawn from left to right is read from right to left.
 *
 * The pieces are read in the order in which the page draws them, as before: that is how a page with two columns stays readable.
 */

import { STRUCK_END, STRUCK_START, withoutMarks } from './marks.ts'
import type { PdfLetter } from './pdf-on-top.ts'
import type { Placed } from './pdf-placed.ts'

/** A piece of text as pdf.js gives it. */
export interface PdfWords {
  str: string
  /** How far it goes, in the page's units. */
  width: number
  /** Its size and direction (0 to 3), and where it begins (4 and 5). */
  transform: number[]
  /** How pdf.js calls its font. */
  fontName?: string
}

/** Between two cells of a row; `CONTENTS_LINE` in `packages/spec-model/src/outline.ts` knows a contents list by it. */
const WIDE = '   '
/** Parts of the letters' size: a gap from here on is a space, between two single letters, which may only be spaced out, and between two cells. */
const SPACE_FROM = 0.15
const SPACED_LETTERS = 0.3
const WIDE_FROM = 1.5
/** So much higher or lower a cell of a row may stand, whose text has another font or size than the one before it. */
const ROW_OFF = 0.35
/** Chinese and Japanese have no spaces between their words, so a smaller gap says nothing. */
const UNSPACED = 1

const WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3001-\u303f\uff01-\uff60]/u
const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}]/gu
const LETTERS = /\p{L}/gu
/** `REQ-` at the end of a line and its digits in the next: a number broken in a narrow column. */
const BROKEN_NUMBER = /(?<![\p{L}\p{N}-])(\p{Lu}{1,8}-) *\n(?=\d{1,6}(?![\p{L}\p{N}]))/gu
/** What Word's fonts for signs (Symbol, Wingdings) draw as a bullet has a letter of nobody's alphabet in the file. */
const SIGN_BULLET = /^[\uf020-\uf0ff](?=\s*\S)/gmu
const RAISED = '⁰¹²³⁴⁵⁶⁷⁸⁹'
const LOWERED = '₀₁₂₃₄₅₆₇₈₉'

interface Piece {
  str: string
  /** Along its line and across it, whichever way the page is turned. */
  from: number
  to: number
  across: number
  size: number
  direction: number
  /** It is no text of the page, and has the spaces around it in itself. */
  isOnTop?: true
}

function pieceOf({ str, width, transform }: PdfWords): Piece {
  const [a = 0, b = 0, c = 0, d = 0, x = 0, y = 0] = transform
  const length = Math.hypot(a, b) || 1
  const [cos, sin] = [a / length, b / length]
  const from = x * cos + y * sin
  return { str, from, to: from + (width || 0), across: y * cos - x * sin, size: Math.hypot(c, d) || length, direction: Math.round((Math.atan2(sin, cos) * 180) / Math.PI) }
}

const count = (text: string, letters: RegExp) => text.match(letters)?.length ?? 0
/** The gap between two pieces, whichever stands first; below 0 where they lie on each other. */
const gapOf = (a: Piece, b: Piece) => Math.max(b.from - a.to, a.from - b.to)

/** What stands between two pieces of a line, whose marks of struck-through text say nothing here. */
function between(one: Piece, other: Piece): string {
  if (one.isOnTop || other.isOnTop) return ''
  const [a, b] = [one, other].map((piece) => ({ ...piece, str: withoutMarks(piece.str) })) as [Piece, Piece]
  if (a.str === '' || b.str === '') return ''
  const gap = gapOf(a, b) / Math.max(a.size, b.size)
  if (gap >= WIDE_FROM) return WIDE
  if (/\s$/.test(a.str) || /^\s/.test(b.str)) return ''
  const [last, first] = [[...a.str].at(-1)!, [...b.str][0]!]
  const least = WITHOUT_SPACES.test(last) && WITHOUT_SPACES.test(first) ? UNSPACED : [...a.str].length === 1 && [...b.str].length === 1 ? SPACED_LETTERS : SPACE_FROM
  return gap >= least ? ' ' : ''
}

/** Where a small piece stands beside the letters of its line: 1 above it, -1 below it, 0 for one that is no such piece. */
function beside(line: Piece, piece: Piece): 1 | 0 | -1 {
  const off = (piece.across - line.across) / line.size
  if (piece.size > line.size * 0.9 || Math.abs(off) < 0.05 || Math.abs(off) > 0.7) return 0
  return off > 0 ? 1 : -1
}

const small = (text: string, side: 1 | -1) => text.replace(/\d/g, (digit) => (side === 1 ? RAISED : LOWERED)[Number(digit)]!)

/** Pieces one after the other, with what stands between them. */
const written = (pieces: readonly Piece[]): string => pieces.reduce((text, piece, i) => `${text}${i === 0 ? '' : between(pieces[i - 1]!, piece)}${piece.str}`, '')

/** The pieces of a line in the order in which it is read. */
function inReadingOrder(line: Piece[]): Piece[] {
  const text = line.map((piece) => piece.str).join('')
  const isBackwards = count(text, RIGHT_TO_LEFT) * 2 > count(text, LETTERS) && line.slice(1).every((piece, i) => piece.from >= line[i]!.from)
  if (!isBackwards) return line
  const out: Piece[] = []
  // words and numbers written from left to right stay so among themselves, and are one piece of the line
  let run: Piece[] = []
  const close = () => {
    const words = run.findLastIndex((piece) => piece.str.trim() !== '') + 1
    const [last, first] = [run[0], run[words - 1]]
    if (first && last) out.push({ ...first, to: last.to, str: written(run.slice(0, words).reverse()) })
    out.push(...run.slice(words))
    run = []
  }
  for (const piece of [...line].reverse()) {
    const isRightToLeft = count(piece.str, RIGHT_TO_LEFT) > 0
    if (isRightToLeft || (run.length === 0 && piece.str.trim() === '')) {
      close()
      out.push(piece)
    } else run.push(piece)
  }
  close()
  return out
}

/** The room below the last line of a paragraph: so many times that between two of its lines, which is so many sizes of its letters where the page has none to measure. */
const MORE_ROOM = 1.25
const USUAL_STEP = 1.3
const SENTENCE_ENDS = /[.;:!?\u3002\uff1b\uff1a\uff01\uff1f]["'\u201d\u2019\u00bb)\]]*\s*$/
/** What begins a line that goes on with the one above it, or an entry of its list. */
const GOES_ON = /^\s*(?:\p{Ll}(?!\))|[\u2022\u25aa\u25ab\u25cf\u25cb\u25e6\u2023\u2043\u27a2\uf020-\uf0ff*\u2013\u2014-])/u

/** Two struck-through pieces that stand side by side are one passage. */
const STRUCK_TWICE = new RegExp(`${STRUCK_END}([^\\S\\n]*)${STRUCK_START}`, 'g')

/** The lines of a page, in the order in which each is read, as one text with an empty line below each paragraph. */
function inParagraphs(lines: readonly Piece[][]): string {
  const marked = lines.map((line) => written(line).replace(STRUCK_TWICE, '$1'))
  const texts = marked.map(withoutMarks)
  const steps = lines.map((line, i) => {
    const next = lines[i + 1]?.[0]
    const step = next && next.direction === line[0]!.direction ? line[0]!.across - next.across : 0
    return step > 0 && step < line[0]!.size * 5 ? step : null
  })
  const inside = steps.filter((step, i): step is number => step !== null && texts[i]!.trim() !== '' && !SENTENCE_ENDS.test(texts[i]!) && GOES_ON.test(texts[i + 1]!)).sort((a, b) => a - b)
  const usual = inside.length > 1 ? inside[Math.floor(inside.length / 2)]! : null
  return texts.reduce((text, line, i) => {
    if (i === 0) return marked[0]!
    const step = steps[i - 1] ?? null
    const isEnd = step !== null && line.trim() !== '' && step > MORE_ROOM * (usual ?? USUAL_STEP * lines[i - 1]![0]!.size) && SENTENCE_ENDS.test(texts[i - 1]!) && !GOES_ON.test(line)
    return `${text}\n${isEnd ? '\n' : ''}${marked[i]}`
  }, '')
}

/** What stands on top of a page comes into its lines. `direction`: in degrees, that of a text which stands upright when the page is shown. */
export interface ComesIn {
  direction: number
  place(letters: readonly PdfLetter[]): Placed[]
}

/** The text of a page: a new line where the pieces stand at another height, and what the gaps between them say. */
export function linesOf(items: readonly PdfWords[], comesIn?: ComesIn): string {
  const lines: Piece[][] = []
  /** The piece that says where the line stands: the last one that is not small beside it. */
  let main: Piece | null = null
  for (const item of items) {
    const piece = pieceOf(item)
    const line = lines.at(-1)
    const last = line?.at(-1)
    if (line && last && main && piece.direction === main.direction) {
      // the same words drawn twice at one place, to look bold
      if (piece.str === last.str && piece.str.trim() !== '' && Math.abs(piece.from - last.from) < last.size * 0.1 && Math.abs(piece.across - last.across) < last.size * 0.1) continue
      if (Math.abs(piece.across - main.across) < main.size * 0.05) {
        line.push(piece)
        main = piece
        continue
      }
      const side = beside(main, piece)
      const gap = gapOf(last, piece) / main.size
      if (side !== 0 && gap > -0.2 && gap < SPACE_FROM * 2) {
        line.push({ ...piece, str: small(piece.str, side) })
        continue
      }
      if (Math.abs(piece.across - main.across) < Math.min(main.size, piece.size) * ROW_OFF && piece.from > last.to + last.size * SPACE_FROM) {
        line.push(piece)
        main = piece
        continue
      }
    }
    lines.push([piece])
    main = piece
  }
  const read = lines.map(inReadingOrder)
  return inParagraphs(comesIn ? withOnTop(read, comesIn) : read).replace(BROKEN_NUMBER, '$1').replace(SIGN_BULLET, '•')
}

const NO_SPACE_BEFORE = /^[\p{P}\s]/u

/** A PDF says how wide a piece is, and not how wide each of its letters, so all of them are taken to be the same. */
function withOnTop(lines: readonly Piece[][], { direction, place }: ComesIn): Piece[][] {
  const letters: PdfLetter[] = []
  /** The piece of each letter, and where it stands in that. */
  const from: Array<{ piece: Piece; offset: number }> = []
  for (const [line, pieces] of lines.entries()) {
    for (const piece of pieces) {
      const isUpright = (((piece.direction - direction) % 360) + 360) % 360 === 0
      const width = (piece.to - piece.from) / Math.max(1, piece.str.length)
      for (let offset = 0; offset < piece.str.length; offset++) {
        // what stands across the page has no place beside the others
        letters.push({ letter: piece.str[offset]!, line, left: piece.from + offset * width, right: piece.from + (isUpright ? offset + 1 : offset) * width, bottom: piece.across - 0.2 * piece.size, top: piece.across + 0.8 * piece.size })
        from.push({ piece, offset })
      }
    }
  }
  const into = new Map<Piece, Array<{ at: number; text: string; isBefore: boolean }>>()
  const behind = new Map<number, Map<number, string>>()
  for (const placed of place(letters)) {
    if ('line' in placed) {
      const rows = behind.get(placed.line) ?? new Map<number, string>()
      behind.set(placed.line, rows.set(placed.row, rows.has(placed.row) ? `${rows.get(placed.row)} ${placed.text}` : placed.text))
      continue
    }
    const isBefore = 'before' in placed
    const { piece, offset } = from[isBefore ? placed.before : placed.after]!
    into.set(piece, [...(into.get(piece) ?? []), { at: isBefore ? offset : offset + 1, text: placed.text, isBefore }])
  }
  const ownLines = (line: number): Piece[][] => [...(behind.get(line)?.values() ?? [])].map((text) => {
    const beside = (lines[line]?.[0] ?? lines.flat()[0])!
    return [{ ...beside, across: beside.across - 0.6 * beside.size, str: text, isOnTop: true as const }]
  })
  return [...ownLines(-1), ...lines.flatMap((pieces, line) => [pieces.flatMap((piece, i) => cutAt(piece, into.get(piece) ?? [], pieces[i - 1], pieces[i + 1])), ...ownLines(line)])]
}

/** A piece with what comes into it, as pieces of their own. `before`, `after`: those beside it in its line. */
function cutAt(piece: Piece, comes: ReadonlyArray<{ at: number; text: string; isBefore: boolean }>, before: Piece | undefined, after: Piece | undefined): Piece[] {
  if (comes.length === 0) return [piece]
  const at = (offset: number): number => piece.from + ((piece.to - piece.from) * offset) / Math.max(1, piece.str.length)
  const out: Piece[] = []
  let [done, sign] = [0, '']
  const upTo = (offset: number): void => {
    if (offset <= done) return
    out.push({ ...piece, str: sign + piece.str.slice(done, offset), from: at(done), to: at(offset) })
    done = offset
    sign = ''
  }
  for (const { at: offset, text, isBefore } of [...comes].sort((a, b) => a.at - b.at || Number(a.isBefore) - Number(b.isBefore))) {
    upTo(offset)
    // a mark belongs to its words, so that the room before them counts as it did
    if (text === STRUCK_START) sign = text
    else if (text === STRUCK_END) out.findLast((one) => !one.isOnTop)!.str += text
    else {
      const last = (out.at(-1) ?? before)?.str ?? ''
      const next = piece.str.slice(offset) || (after?.str ?? '')
      out.push({ ...piece, str: `${last === '' || /\s$/.test(last) ? '' : ' '}${text}${isBefore || !(next === '' || NO_SPACE_BEFORE.test(next)) ? ' ' : ''}`, from: at(offset), to: at(offset), isOnTop: true })
    }
  }
  upTo(piece.str.length)
  return out
}
