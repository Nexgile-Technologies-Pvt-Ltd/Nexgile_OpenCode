/** Texts that are longer than the place where they stand: shortened, or cut into pieces. */
import { startOf } from '../cut/index.ts'
import { eachStruck, written, writtenLength } from './struck.ts'

/** To the end of a word, when one ends in its second half. */
export function shortened(text: string, most: number): string {
  if (text.length <= most) return text
  const begin = startOf(text, most - 1)
  const end = begin.lastIndexOf(' ')
  return `${(end > most / 2 ? begin.slice(0, end) : begin).trimEnd()}…`
}

/** Texts that have so many letters together: what the short ones do not need, the long ones have. */
export function fitted(texts: readonly string[], room: number): string[] {
  const all = [...texts]
  let left = room
  for (const [done, { text, at }] of texts.map((text, at) => ({ text, at })).sort((a, b) => a.text.length - b.text.length).entries()) {
    all[at] = shortened(text, Math.max(1, Math.floor(left / (texts.length - done))))
    left -= all[at].length
  }
  return all
}

/** What a text says. One that is longer than `room` is cut at the ends of lines and sentences, or anywhere when there are none. */
export function cutText(text: string, room: number): string[] {
  if (writtenLength(text) <= room) return [written(text)]
  const pieces: string[] = []
  let rest = text
  while (rest.length > room || writtenLength(rest) > room) {
    const marks = writtenLength(rest.slice(0, room)) - room
    const most = Math.max(Math.floor(room / 2), room - Math.max(0, marks))
    const first = rest.slice(0, most)
    const ends = [...first.matchAll(/(?:\n|[.!?](?=\uE001?\s)|[。！？؟])\uE001?/g)].map(({ 0: { length }, index }) => index + length)
    const space = first.lastIndexOf(' ')
    let end = ends.findLast((at) => at > most / 3) ?? (space > most / 3 ? space : most)
    // the two halves of one sign stay together
    if (/[\uD800-\uDBFF]/.test(rest[end - 1]!)) end--
    pieces.push(rest.slice(0, end).trimEnd())
    // a line of code that comes next keeps its spaces
    rest = rest[end - 1] === '\n' ? rest.slice(end).trimEnd() : rest.slice(end).trim()
  }
  return eachStruck(rest === '' ? pieces : [...pieces, rest]).map(written)
}
