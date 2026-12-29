/**
 * LNG-2: where the words of a question are in a passage of a script written without spaces. `ts_headline` cannot say:
 * to PostgreSQL's parser "請求書を送る" is one word, so it would mark all of it or nothing. The words and runs asked for
 * (`readQuestion`'s `marks`) are looked up in the text itself, with its usual forms (`usualForms`), and accents and upper
 * and lower case read as the same, and the snippet is the text around the first of them.
 */

import { baseLetters } from './accents.ts'
import { usualForms } from './words.ts'

/** Characters of the text in one piece of the snippet. */
const PIECE_CHARS = 120
/** Characters shown before the first mark of a piece. */
const BEFORE_CHARS = 40
const PIECES = 2
/** What stands behind the character it belongs to: an accent or voicing mark of its own, or one that shows nothing (a soft hyphen). */
const BELONGS_BEFORE = /[\p{M}\uFF9E\uFF9F\u00AD\u200B\u2060\uFEFF]/u

interface Folded {
  text: string
  /** For each UTF-16 unit of `text`: where its character starts and ends in the original. */
  from: number[]
  to: number[]
}

/** The text in lower case, its usual forms and base letters, with the place of each character. */
function fold(text: string): Folded {
  const out: Folded = { text: '', from: [], to: [] }
  let at = 0
  while (at < text.length) {
    const char = String.fromCodePoint(text.codePointAt(at)!)
    let end = at + char.length
    // ｶﾞ is ガ, and "u" with two dots of its own is ü
    while (end < text.length && BELONGS_BEFORE.test(text[end]!)) end += 1
    const folded = baseLetters(usualForms(text.slice(at, end)).normalize('NFKC')).toLowerCase()
    for (let i = 0; i < folded.length; i++) {
      out.from.push(at)
      out.to.push(end)
    }
    out.text += folded
    at = end
  }
  return out
}

const LATIN = /[\p{Script=Latin}\p{N}]/u

/** The `[start, end)` places of the marks in `text`, in UTF-16 units, in order and without overlaps; marks that touch are one. */
export function findMarks(text: string, marks: { words: readonly string[]; runs: readonly string[] }): Array<[number, number]> {
  const folded = fold(text)
  const found: Array<[number, number]> = []
  const look = (needle: string, wholeWord: boolean) => {
    const wanted = fold(needle).text
    if (!wanted) return
    for (let at = folded.text.indexOf(wanted); at >= 0; at = folded.text.indexOf(wanted, at + wanted.length)) {
      const end = at + wanted.length
      if (wholeWord && (LATIN.test(folded.text[at - 1] ?? '') || LATIN.test(folded.text[end] ?? ''))) continue
      found.push([folded.from[at]!, folded.to[end - 1]!])
    }
  }
  for (const word of marks.words) look(word, true)
  for (const run of marks.runs) look(run, false)
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1])
  const merged: Array<[number, number]> = []
  for (const [start, end] of found) {
    const last = merged[merged.length - 1]
    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else merged.push([start, end])
  }
  return merged
}

const boundary = (text: string, at: number): number => (at > 0 && at < text.length && /[\uDC00-\uDFFF]/.test(text[at]!) ? at - 1 : at)

/** A letter or digit of a script that puts spaces between its words. */
const SPACED = /[\p{L}\p{N}]/u
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u
const inWord = (char: string | undefined): boolean => char !== undefined && SPACED.test(char) && !UNSPACED.test(char)

/**
 * Where a piece that would begin at `from` begins: at the next word when `from` is inside one ("# Requirements Document"
 * cut 40 characters before its mark read "equirements Document"), never past `mark`.
 */
function wordStart(text: string, from: number, mark: number): number {
  if (from <= 0 || !inWord(text[from - 1]) || !inWord(text[from])) return from
  let at = from
  while (at < mark && inWord(text[at])) at += 1
  while (at < mark && !inWord(text[at]) && !UNSPACED.test(text[at]!)) at += 1
  return at
}

/**
 * The text around the marks, at most `PIECES` pieces joined with " … ", with `start` and `end` written around each mark:
 * what `ts_headline` answers for other passages.
 */
export function markedSnippet(text: string, marks: { words: readonly string[]; runs: readonly string[] }, start: string, end: string): string {
  const places = findMarks(text, marks)
  const pieces: Array<{ from: number; to: number }> = []
  for (const [at, to] of places) {
    const last = pieces[pieces.length - 1]
    if (last && to <= last.to) continue
    if (last && at < last.to) {
      last.to = to
      continue
    }
    if (pieces.length === PIECES) break
    // from the start of its sentence when that is near, else a little before the mark
    const near = text.slice(Math.max(0, at - BEFORE_CHARS), at)
    const sentence = Math.max(...['。', '！', '？', '\n', '. '].map((s) => (near.lastIndexOf(s) < 0 ? -1 : near.lastIndexOf(s) + s.length)))
    const from = boundary(text, Math.max(last?.to ?? 0, sentence >= 0 ? at - near.length + sentence : wordStart(text, at - near.length, at)))
    pieces.push({ from, to: boundary(text, Math.max(to, Math.min(text.length, from + PIECE_CHARS))) })
  }
  if (pieces.length === 0) return text.slice(0, boundary(text, Math.min(text.length, PIECE_CHARS)))
  return pieces
    .map((piece) => {
      let out = ''
      let at = piece.from
      for (const [a, b] of places) {
        if (a < piece.from || b > piece.to) continue
        out += text.slice(at, a) + start + text.slice(a, b) + end
        at = b
      }
      return out + text.slice(at, piece.to)
    })
    .join(' … ')
}
