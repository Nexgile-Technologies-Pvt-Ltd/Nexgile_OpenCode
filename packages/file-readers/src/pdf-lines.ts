/**
 * The lines of a PDF page from the pieces of text that it draws (QAL, #1865). A PDF has no spaces, cells or lines of its own: it says where
 * each piece stands. So the gap before a piece says whether a word goes on, another one begins, or the next column:
 *
 * - no gap, or a hair's breadth: the piece goes on with the word before it, as where the page changes to bold;
 * - a gap: a space; a wide one, as between two cells of a table or before the page number in a contents list: `WIDE`;
 * - a small digit above or below the line is one there too, `10²`, `H₂O`, `the shop¹`: neither `102` nor a line of its own;
 * - `REQ-` and `001` below it are one number again;
 * - the bullets of Word's fonts for signs are `•`;
 * - a line of Arabic or Hebrew that is drawn from left to right is read from right to left.
 *
 * The pieces are read in the order in which the page draws them, as before: that is how a page with two columns stays readable.
 */

/** A piece of text as pdf.js gives it. */
export interface PdfWords {
  str: string
  /** How far it goes, in the page's units. */
  width: number
  /** Its size and direction (0 to 3), and where it begins (4 and 5). */
  transform: number[]
}

/** Between two cells of a row; `CONTENTS_LINE` in `packages/spec-model/src/outline.ts` knows a contents list by it. */
const WIDE = '   '
/** Parts of the letters' size: a gap from here on is a space, between two single letters, which may only be spaced out, and between two cells. */
const SPACE_FROM = 0.15
const SPACED_LETTERS = 0.3
const WIDE_FROM = 1.5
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

/** What stands between two pieces of a line. */
function between(a: Piece, b: Piece): string {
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

/** The text of a page: a new line where the pieces stand at another height, and what the gaps between them say. */
export function linesOf(items: readonly PdfWords[]): string {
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
    }
    lines.push([piece])
    main = piece
  }
  return lines.map((line) => written(inReadingOrder(line))).join('\n').replace(BROKEN_NUMBER, '$1').replace(SIGN_BULLET, '•')
}
