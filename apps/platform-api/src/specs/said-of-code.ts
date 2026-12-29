/**
 * What a program that read the code says of a rule, as one side of an open point: its words, and the place that it
 * read. A side is a text of its own once the point is made, so who reads the point later is not known here. Whoever sees
 * no code, a guest or somebody with a part of the project only, reads the words without the place (`docs/specs/guests.md`).
 */
import { cutText } from './cut-text.ts'

/** `concluded`: a sentence that says what it rests on, and no place. */
export type SaidFrom = { place: string } | { concluded: string }

const CONCLUDED = 'concluded: '

/** `head` without its end: `A second look at the code on 2026-12-23`. */
export function saidOfCode(head: string, words: string, from: SaidFrom, max: number): string {
  const [before, after] = [`${head} says: “`, `” (${'place' in from ? from.place : `${CONCLUDED}${from.concluded}`})`]
  return `${before}${cutText(words, max - before.length - after.length)}${after}`
}

/** The same for somebody who sees no code; every other text as it is. */
export function withoutPlace(says: string): string {
  if (!/^A (?:check against|second look at) the code (?:on \d{4}-\d{2}-\d{2} )?says: “/.test(says)) return says
  const end = says.lastIndexOf('” (')
  return end < 0 || says.startsWith(CONCLUDED, end + 3) ? says : says.slice(0, end + 1)
}
