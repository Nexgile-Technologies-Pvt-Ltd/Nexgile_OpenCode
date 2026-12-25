/** Finds words in all files of a package (STU-6), as somebody types them: no pattern, over one line. */
import { decode, type PackageFiles } from '@nexgile/agent-spec/files'

export interface Found {
  file: string
  line: number
  /** Where in the line, in the units of a JavaScript text. */
  at: number
  length: number
  /** The line around the words, and where they stand in it. `isCut`: it begins further to the left. */
  text: string
  start: number
  isCut: boolean
}
export interface FoundWords {
  /** At most `MOST_FOUND`, in the order of the files and lines. */
  places: Found[]
  count: number
  files: number
}

export const MOST_FOUND = 500
/** So much of the line is shown before the words, because the list is narrow, and so much behind them. */
const AROUND = { before: 16, behind: 120 }

const texts = new WeakMap<Uint8Array, { text: string; small: string }>()
/** The text of a file stays while its bytes do, because the next letter of the search asks for all of them again. */
function textIn(bytes: Uint8Array): { text: string; small: string } {
  const known = texts.get(bytes)
  if (known) return known
  const read = decode(bytes)
  const text = read.ok ? read.file.text : ''
  const made = { text, small: smallOf(text) }
  texts.set(bytes, made)
  return made
}
/** In small letters, letter by letter, so that each one stays at its place: "İ" would become two. */
const smallOf = (text: string): string => {
  const small = text.toLowerCase()
  return small.length === text.length ? small : [...text].map((letter) => (letter.toLowerCase().length === letter.length ? letter.toLowerCase() : letter)).join('')
}

export function findWords(files: PackageFiles, words: string, sameCase: boolean): FoundWords {
  const found: FoundWords = { places: [], count: 0, files: 0 }
  if (words === '') return found
  const wanted = sameCase ? words : smallOf(words)
  for (const file of [...files.keys()].sort()) {
    const { text, small } = textIn(files.get(file)!)
    const inText = sameCase ? text : small
    let at = inText.indexOf(wanted)
    if (at < 0) continue
    found.files++
    let [line, start] = [1, 0]
    for (; at >= 0; at = inText.indexOf(wanted, at + wanted.length)) {
      found.count++
      if (found.places.length >= MOST_FOUND) continue
      for (let next = text.indexOf('\n', start); next >= 0 && next < at; next = text.indexOf('\n', start)) [line, start] = [line + 1, next + 1]
      const end = text.indexOf('\n', at) < 0 ? text.length : text.indexOf('\n', at)
      const first = start + text.slice(start, at).search(/\S|$/)
      const from = Math.max(first, at - AROUND.before)
      found.places.push({ file, line, at: at - start, length: wanted.length, text: text.slice(from, Math.min(end, at + wanted.length + AROUND.behind)), start: at - from, isCut: from > first })
    }
  }
  return found
}
