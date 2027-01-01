/**
 * What a company has set up in a system, for whoever builds an agent and chooses instead of typing (`choices` of a description): its projects, the
 * states of one of them, its labels. Only to read, and nothing of a record and nobody's name stands in it.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { BadInput } from '../calls/fill.ts'
import { inAnswer, isText, withId } from './common.ts'
import type { Choice, ChoiceReader } from './index.ts'

/** So many are read of one kind. Nobody looks through more of them, and the page has a search. */
export const MOST_CHOICES = 2_000

type Readers = Readonly<Record<string, ChoiceReader>>
type Parts = Parameters<ChoiceReader>[0]

/** Which one of another choice it is within. A place that the description calls "needed" is always there. */
export function withinOne({ within }: Pick<Parts, 'within'>, name: string): string {
  const value = within[name]
  if (!isText(value)) throw new BadInput(`Say of which ${name} it is.`)
  return value.trim()
}
export const mayBeWithin = ({ within }: Pick<Parts, 'within'>, name: string): string | null => (isText(within[name]) ? within[name].trim() : null)

/** Names, each once: a system that takes a name takes it in any letters. */
export function eachOnce(all: ReadonlyArray<{ name: string | null | undefined; about?: string | null }>): Choice[] {
  const found = new Map<string, Choice>()
  for (const { name = null, about } of all) {
    if (!isText(name)) continue
    const key = name.trim().toLowerCase()
    if (!found.has(key)) found.set(key, { value: name.trim(), title: name.trim(), ...(isText(about ?? undefined) && { about: about! }) })
  }
  return [...found.values()]
}

/**
 * For what an action finds by its name or by its number. The name, because people can read the package then; the number, where another one is called
 * the same or where the name reads like a number or an address.
 */
export function nameOrNumber(all: ReadonlyArray<{ id: string | null | undefined; name: string; about?: string | null }>): Choice[] {
  const times = new Map<string, number>()
  const key = (name: string) => name.trim().toLowerCase()
  for (const { name } of all) times.set(key(name), (times.get(key(name)) ?? 0) + 1)
  return all.map(({ id, name, about }) => {
    const isClear = times.get(key(name)) === 1 && key(name) !== '' && !/^\d+$|^[0-9a-f-]{16,}$|:\/\//i.test(name.trim())
    // where the name says it, nobody misses the number
    const number = () => inAnswer(id, 'the number of a choice')
    return { value: isClear ? name.trim() : number(), title: name.trim() || number(), ...(isText(about ?? undefined) && { about: about! }) }
  })
}

/** A text without its marks: "Müller" and "muller" are one. */
export const folded = (text: string): string => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** The one that somebody means by its number, or by its name in any letters. */
export function meant<T extends { id: string | null; name: string }>(all: readonly T[], value: string, what: string, system: string): T {
  const text = value.trim()
  const byNumber = all.find(({ id }) => id === text) ?? all.find(({ id }) => id?.toLowerCase() === text.toLowerCase())
  const named = all.filter(({ name }) => isText(name))
  const found = byNumber ? [byNumber] : named.filter(({ name }) => folded(name) === folded(text))
  if (found.length === 1) return withId(found[0]!, `the number of "${startOf(text, 100)}"`)
  if (found.length > 1) throw new BadInput(`${system} has ${found.length} ${what} with the name "${startOf(text, 100)}". Name one by its number.`)
  throw new BadInput(`There is no "${startOf(text, 100)}" among the ${what}. There ${named.length === 0 ? 'are none' : `is ${named.slice(0, 20).map(({ name }) => `"${name}"`).join(', ')}`}.`)
}

export type { Readers as ChoicesOf }
