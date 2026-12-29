/**
 * What a company has set up in a system, for whoever builds an agent and chooses instead of typing (`choices` of a description): its projects, the
 * states of one of them, its labels. Only to read, and nothing of a record and nobody's name stands in it.
 */
import { BadInput } from '../calls/fill.ts'
import { isText } from './common.ts'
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
export function eachOnce(all: ReadonlyArray<{ name: string; about?: string | null }>): Choice[] {
  const found = new Map<string, Choice>()
  for (const { name, about } of all) {
    const key = name.trim().toLowerCase()
    if (key !== '' && !found.has(key)) found.set(key, { value: name.trim(), title: name.trim(), ...(isText(about ?? undefined) && { about: about! }) })
  }
  return [...found.values()]
}

/**
 * For what an action finds by its name or by its number. The name, because people can read the package then; the number, where another one is called
 * the same or where the name reads like a number or an address.
 */
export function nameOrNumber(all: ReadonlyArray<{ id: string; name: string; about?: string | null }>): Choice[] {
  const times = new Map<string, number>()
  const key = (name: string) => name.trim().toLowerCase()
  for (const { name } of all) times.set(key(name), (times.get(key(name)) ?? 0) + 1)
  return all.map(({ id, name, about }) => {
    const isClear = times.get(key(name)) === 1 && key(name) !== '' && !/^\d+$|^[0-9a-f-]{16,}$|:\/\//i.test(name.trim())
    return { value: isClear ? name.trim() : id, title: name.trim() || id, ...(isText(about ?? undefined) && { about: about! }) }
  })
}

export type { Readers as ChoicesOf }
