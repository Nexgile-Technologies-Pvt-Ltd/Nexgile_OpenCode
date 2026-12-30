/**
 * The words of a hit: a passage has up to 4,000 characters, and a hit shows some hundred of them.
 *
 * SRC-14 (#917): a passage that is a table holds some dozen rows, and the one that a person or an agent asked for can be the
 * last. So a hit in a table shows its heading row and the rows that hold the most words of the question, not the first rows. Where the
 * heading row alone or the row is too long for that, each value of the row comes after its own heading, and of a row that is still too long
 * the place with the words is shown.
 *
 * #1223: of any other passage a hit shows the place that holds the most words of the question, which can be its last line.
 */
import { baseLetters } from '../text-search/accents.ts'
import { foldNumbers } from '../text-search/numbers.ts'
import { readQuestion, usualForms } from '../text-search/words.ts'
import { tableStart } from './chunker.ts'

/** `text` cut to at most `max` characters, at a space when there is one near the end, with an ellipsis. */
export function cutSnippet(text: string, max: number): string {
  const flat = text.trim()
  if (flat.length <= max) return flat
  if (max <= 1) return flat.slice(0, Math.max(0, max))
  const room = flat.slice(0, max - 1)
  const space = room.lastIndexOf(' ')
  return `${space > room.length * 0.6 ? room.slice(0, space) : room}…`
}

/** `1,200` and `1200` are the same word, and so are `Café` and `cafe`. */
const wordsIn = (text: string): string[] => foldNumbers(baseLetters(usualForms(text))).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** The start by which a long word also counts with another ending, as the search takes it: "limits", "limit". A number has none: `18365` is not `18299`. */
const stemOf = (word: string): string | null => (word.length >= 5 && !/\p{N}/u.test(word) ? word.slice(0, -2) : null)
const isWord = (word: string, held: string): boolean => {
  const stem = stemOf(word)
  return stem !== null && held.startsWith(stem)
}

/** How many words of a question a text holds, a long one with any ending ({@link stemOf}). */
function counterOf(question: string): (text: string) => number {
  const { words, runs } = readQuestion(question).marks
  const wanted = [...new Set(words.flatMap(wordsIn))]
  return (text) => {
    const held = new Set(wordsIn(text))
    const holds = (word: string) => held.has(word) || [...held].some((other) => isWord(word, other))
    return wanted.filter(holds).length + runs.filter((run) => text.includes(run)).length
  }
}

/** The cells of a table's row; `\|` is a character of a cell. */
const cellsOf = (row: string): string[] =>
  row
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())

/** Where the words of a question stand in a text, in order: {@link counterOf} says which words count. */
function placesOf(question: string, text: string): Array<{ word: string; from: number; to: number }> {
  const { words, runs } = readQuestion(question).marks
  const wanted = [...new Set(words.flatMap(wordsIn))]
  const out: Array<{ word: string; from: number; to: number }> = []
  for (const m of text.matchAll(/\d{1,3}([.,'’ \u00A0\u202F])\d{3}(?:\1\d{3})*(?![\p{L}\p{N}])|[\p{L}\p{N}]+/gu)) {
    const held = foldNumbers(baseLetters(m[0])).toLowerCase()
    const word = wanted.find((w) => w === held) ?? wanted.find((w) => isWord(w, held))
    if (word !== undefined) out.push({ word, from: m.index, to: m.index + m[0].length })
  }
  for (const run of new Set(runs)) for (let at = text.indexOf(run); at !== -1; at = text.indexOf(run, at + run.length)) out.push({ word: run, from: at, to: at + run.length })
  return out.sort((a, b) => a.from - b.from)
}

/** A sentence, a line or a word starts after this. */
const STARTS = [/(?:[.!?。！？]["'”’»)]*\s+|[。！？]|\n\s*)(?=\S)/gu, /\s+(?=\S)/gu]

/** The part of `text` with the most words of the question, with some words before it; null when its start holds as many. */
function aroundWords(text: string, max: number, question: string): string | null {
  const room = max - 2
  const places = placesOf(question, text)
  const wordsFrom = (first: number, end: number): Set<string> => {
    const held = new Set<string>()
    for (let i = first; i < places.length && places[i]!.to <= end; i++) held.add(places[i]!.word)
    return held
  }
  let best = -1
  let most = wordsFrom(0, cutSnippet(text, max).length - 1).size
  for (const [i, place] of places.entries()) {
    const held = wordsFrom(i, place.from + room).size
    if (held > most) [best, most] = [i, held]
  }
  if (best === -1) return null
  // the last of these words, so what is left of the room can stand before and after them
  const { from } = places[best]!
  let last = best
  for (const held = new Set([places[best]!.word]); held.size < most; ) held.add(places[++last]!.word)
  const spare = room - (places[last]!.to - from)
  let start = from
  for (const pattern of STARTS) {
    const earliest = Math.max(0, from - Math.floor(spare / 2))
    const found = [...text.slice(earliest, from).concat(text.slice(from, from + 1)).matchAll(pattern)].map((m) => earliest + m.index + m[0].length).find((at) => at <= from)
    if (found === undefined) continue
    start = found
    break
  }
  return `…${cutSnippet(text.slice(start), max - 1)}`
}

/** The passage `text` in at most `max` characters, for somebody who asked `question`. */
export function snippetOf(text: string, max: number, question: string): string {
  const cut = cutSnippet(text, max)
  const lines = text.trim().split('\n')
  const start = tableStart(lines)
  if (text.trim().length <= max) return cut
  if (start === -1) return aroundWords(text.trim(), max, question) ?? cut
  const after = lines.slice(start + 2)
  const end = after.findIndex((line) => !line.includes('|'))
  const rows = end === -1 ? after : after.slice(0, end)
  const count = counterOf(question)
  const held = rows.map(count)
  const most = Math.max(0, ...held)
  const best = held.indexOf(most)
  // What is shown anyway answers as well as any row: the text before the table, or a row near its start
  if (most === 0 || count(lines.slice(0, start).join('\n')) >= most) return cut
  if (lines.slice(0, start + 3 + best).join('\n').length < max) return cut

  const shown = lines.slice(start, start + 2)
  // room for the row, and for an ellipsis on a line of its own before and after it
  if ([...shown, rows[best]!].join('\n').length + 4 > max) {
    const headings = cellsOf(shown[0]!)
    const row = cellsOf(rows[best]!).flatMap((cell, i) => (cell ? [`${headings[i] ?? ''}: ${cell}`] : [])).join('; ')
    return aroundWords(row, max, question) ?? cutSnippet(row, max)
  }
  let last = -1
  for (const [i, row] of rows.entries()) {
    if (held[i] !== most) continue
    const next = [...(i > last + 1 ? ['…'] : []), row]
    if ([...shown, ...next].join('\n').length + 2 > max) break
    shown.push(...next)
    last = i
  }
  if (last < rows.length - 1) shown.push('…')
  return shown.join('\n')
}
