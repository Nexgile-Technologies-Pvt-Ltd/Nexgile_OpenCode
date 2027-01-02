/**
 * What an action is about, when an agent has read the letters of several people in one answer: the one that says that somebody was hurt holds up what is done
 * for whoever wrote it, and not what is done for the others. Pure.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { Json } from '../contracts/index.ts'
import type { Letter } from '../person-requests/letters.ts'

const MOST = 1_000
/** A number of an order, a ticket or a customer that stands in the words themselves. A year is none. */
const NUMBER = /(?<![\p{L}\d])(?=[\p{L}\d/-]*\d{3})[\p{L}\d][\p{L}\d/-]{3,60}(?![\p{L}\d])/gu
const YEAR = /^(?:19|20)\d{2}$/u
const numbersIn = (text: string): string[] => [...text.matchAll(NUMBER)].map(([one]) => one.toLowerCase()).filter((one) => !YEAR.test(one)).slice(0, 20)
const MAIL = /[^\s@<>[\]",;]{1,64}@[^\s@<>[\]",;]+\.[^\s@<>[\]",;]{2,}/gu

/** Left out: no letter of anybody else stood beside it. */
export function amongOthers(one: NamedLetter, all: readonly NamedLetter[]): { names: string[]; others: string[] } | null {
  const others = all.filter(({ sender }) => sender !== one.sender)
  if (others.length === 0) return null
  const own = new Set(namesOf(one))
  const theirs = new Set(others.flatMap(namesOf))
  // the name of the mailbox stands at each of them
  return { names: [...own].filter((name) => !theirs.has(name)).slice(0, MOST), others: [...theirs].filter((name) => !own.has(name)).slice(0, MOST) }
}
export type NamedLetter = Pick<Letter, 'sender' | 'text'> & { names?: readonly string[] }
export const namesOf = ({ sender, text, names = [] }: NamedLetter): string[] => [...(sender === null ? [] : [sender.toLowerCase()]), ...names, ...numbersIn(text)]

/** What the input of an action names: addresses, numbers and ids, also in a text. */
export function namedByInput(input: Json): string[] {
  const names = new Set<string>()
  const walk = (one: Json, depth: number): void => {
    if (names.size >= MOST || depth === 0 || one === null || typeof one === 'boolean') return
    if (typeof one === 'number') names.add(String(one))
    else if (typeof one === 'string') {
      const text = startOf(one.trim(), 50_000)
      if (text !== '' && text.length <= 200 && !/\s/u.test(text)) names.add(text.toLowerCase())
      for (const [address] of text.matchAll(MAIL)) names.add(address.toLowerCase())
      for (const number of numbersIn(text)) names.add(number)
    } else for (const each of Object.values(one)) walk(each, depth - 1)
  }
  walk(input, 12)
  return [...names].slice(0, MOST)
}
