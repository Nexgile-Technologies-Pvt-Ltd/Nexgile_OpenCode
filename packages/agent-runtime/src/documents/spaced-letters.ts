/**
 * Lines of a PDF page whose letters stand apart, as in many headings, letterheads and forms: "I N V O I C E  N O". PDFium guesses a space behind each
 * letter, and one between two words is then like all others: "I N V O I C E N O". Where the letters stand says which one is a real one.
 */
import type { SignsOfPage } from '@nexgile/file-readers/pdf-sign-letters'
import { type Letter, type LettersOfPage, lettersOf } from './right-to-left.ts'

/** Four letters alone, one after the other. */
const MAYBE_SPACED = /(?<!\S)\S(?: \S){3,}(?!\S)/
/** Where the letters almost touch, PDFium guesses no space: "V o g t" is "Vo g t". */
const MOST_IN_ONE = 3
const LEAST_ALONE = 4
/** Parts of the height of the letters. So much more room than between two letters is a space, and with more room between all of them these are cells of a table. */
const SPACE_FROM = 0.2
const MOST_ROOM = 0.45
const SAME_ROOM = 0.06

export const hasSpacedLetters = (text: string): boolean => MAYBE_SPACED.test(text)

/** `text`: the page as PDFium writes it. A line without such letters stays as it is there. */
export function closeLetters(pdfium: LettersOfPage, page: number, text: string, signs?: SignsOfPage): string {
  const lines = text.split('\r\n')
  const letters = lettersOf(pdfium, page, text, signs)
  if (letters.length !== lines.length) return text
  const spaced = lines.map((line, at) => (hasSpacedLetters(line) ? wordsOf(letters[at]!) : null))
  // a line of digits alone may be a row of a table. Not where the letters of the page stand as far from each other
  const rooms = spaced.flatMap((words) => (words ? runsOf(words).flatMap((run) => (hasLetter(run) ? roomIn(run) ?? [] : [])) : []))
  return lines.map((line, at) => {
    const words = spaced[at]
    return words ? runsOf(words).map((run) => together(run, rooms)).join(' ') : line
  }).join('\r\n')
}

/** What stands between two spaces. `isGuessed`: the space before it has no size, so PDFium has added it. */
interface Word {
  letters: Letter[]
  isGuessed: boolean
}

/** Null: the line is drawn upwards, or upside down. */
function wordsOf(line: readonly Letter[]): Word[] | null {
  const words: Word[] = []
  let space: 'none' | 'guessed' | 'drawn' = 'drawn'
  for (const letter of line) {
    if (letter.isTurned) return null
    if (letter.letter.trim() === '') {
      if (space !== 'drawn') space = letter.right > letter.left ? 'drawn' : 'guessed'
      continue
    }
    if (space === 'none') words.at(-1)!.letters.push(letter)
    else words.push({ letters: [letter], isGuessed: space === 'guessed' })
    space = 'none'
  }
  return words
}

/** Short words one after the other are one run, and any other word is one alone. */
function runsOf(words: readonly Word[]): Word[][] {
  const runs: Word[][] = []
  for (const word of words) {
    const last = runs.at(-1)
    if (last && isShort(last[0]!) && isShort(word)) last.push(word)
    else runs.push([word])
  }
  return runs
}
const isShort = ({ letters }: Word): boolean => letters.length <= MOST_IN_ONE
const written = ({ letters }: Word): string => letters.map(({ letter }) => letter).join('')

const hasLetter = (run: readonly Word[]): boolean => run.some((word) => /\p{L}/u.test(written(word)))

const heightOf = (run: readonly Word[]): number => run.reduce((most, { letters }) => letters.reduce((height, letter) => Math.max(height, letter.height), most), 0)
const gapsIn = (run: readonly Word[]): number[] => run.slice(1).map(({ letters }, at) => letters[0]!.left - run[at]!.letters.at(-1)!.right)

/** The room between two letters of a word, in parts of their height. Null: these are no letters of longer words. */
function roomIn(run: readonly Word[]): number | null {
  const alone = run.filter(({ letters }) => letters.length === 1).length
  const gaps = gapsIn(run).filter((_, at) => run[at + 1]!.isGuessed).sort((a, b) => a - b)
  if (alone < LEAST_ALONE || alone * 2 < run.length || gaps.length * 2 < run.length) return null
  // most gaps stand inside of a word, so one of the smaller ones does
  const room = gaps[Math.floor(gaps.length / 4)]! / heightOf(run)
  return room < MOST_ROOM ? room : null
}

/** `rooms`: those of all runs on the page that have a letter. */
function together(run: readonly Word[], rooms: readonly number[]): string {
  const room = roomIn(run)
  if (room === null || (!hasLetter(run) && !rooms.some((other) => Math.abs(other - room) < SAME_ROOM))) return run.map(written).join(' ')
  const [gaps, least] = [gapsIn(run), (room + SPACE_FROM) * heightOf(run)]
  return run.map((word, at) => `${at > 0 && (!word.isGuessed || gaps[at - 1]! > least) ? ' ' : ''}${written(word)}`).join('')
}
