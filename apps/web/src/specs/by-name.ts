/**
 * A list that somebody chooses from stands by name, as they look for an entry. The server gives specs with the last changed first: right
 * for a page that says what is new, and no order at all among 200 choices. People have their own, with their address (`people-order.ts`).
 */
import i18n from 'i18next'
import { collator, formatDate, formatDateTime } from '../format'
import { apart } from '../shell/display'

/** One for all: `localeCompare` with options makes a new one for each pair, 70 ms instead of 5 for a list of 2,000. */
export const NAMES = collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * Two names as a person looks for them: "Step 2" before "Step 10", capitals and accents beside each other; what has no name comes last.
 * The service puts its lists in the same order (`text-search/name-order.ts` of platform-api), so that no list turns around in the page.
 */
export function compareNames(a: string | null | undefined, b: string | null | undefined): number {
  const [one, other] = [a?.trim(), b?.trim()]
  if (!one || !other) return Number(!one) - Number(!other)
  return NAMES.compare(one, other)
}

/** `entries` by name (`compareNames`). What has the same name keeps its order. */
export const byName = <T,>(entries: readonly T[], nameOf: (entry: T) => string | null | undefined): T[] => [...entries].sort((a, b) => compareNames(nameOf(a), nameOf(b)))

export const byTitle = <T extends { title: string }>(entries: readonly T[]): T[] => byName(entries, (entry) => entry.title)

/** The same name to somebody who reads it, however it was typed. */
export const asRead = (name: string): string => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * What tells the entries of one name apart, for each entry whose name another one has too: the first of `tells` in which no other of
 * that name says the same, else the last. Where even that says the same (two colleagues who were added in one go), they are numbered in
 * the order of their keys, so that a list never has one line twice and each list has the same number for the same one. `keyOf`: an entry
 * that stands there twice is no twin of itself.
 */
export function tellTwins<T>(entries: Iterable<T>, nameOf: (entry: T) => string | null | undefined, tells: ReadonlyArray<(entry: T) => string>, keyOf: (entry: T) => unknown = (entry) => entry): Map<T, string> {
  const alike = Map.groupBy([...entries].filter((entry) => nameOf(entry)?.trim()), (entry) => asRead(nameOf(entry)!))
  const told = new Map<T, string>()
  for (const same of alike.values()) {
    if (new Set(same.map(keyOf)).size < 2) continue
    for (const entry of same) {
      const tell = tells.find((say) => same.every((other) => keyOf(other) === keyOf(entry) || asRead(say(other)) !== asRead(say(entry)))) ?? tells.at(-1)!
      told.set(entry, tell(entry))
    }
    for (const alsoSame of Map.groupBy(same, (entry) => asRead(told.get(entry)!)).values()) {
      const keys = [...new Set(alsoSame.map(keyOf))]
      if (keys.length < 2) continue
      if (keys.every((key) => typeof key === 'string')) keys.sort()
      for (const entry of alsoSame) told.set(entry, [told.get(entry), keys.indexOf(keyOf(entry)) + 1].filter(Boolean).join(' · '))
    }
  }
  return told
}

/** "Basket (basket-2)"; a name alone where nothing is known that tells it apart. */
export const nameAndTell = (name: string, tell: string | null | undefined): string => (tell ? `${apart(name)} (${apart(tell)})` : name)

/** "Checkout: Requirements": a part of something by both names, as a sentence or a list says it. Neither changes places with the other one, nor with what follows. */
export const nameInWhole = (whole: string | null | undefined, part: string): string => (whole ? `${apart(whole)}: ${apart(part)}` : part)

/** The names of `entries` by their id, where two of one name are told apart. */
export function namesApart<T extends { id: string }>(entries: readonly T[], nameOf: (entry: T) => string, ...tells: ReadonlyArray<(entry: T) => string>): ReadonlyMap<string, string> {
  const told = tellTwins(entries, nameOf, tells, (entry) => entry.id)
  return new Map(entries.map((entry) => [entry.id, told.has(entry) ? nameAndTell(nameOf(entry), told.get(entry)!) : nameOf(entry)]))
}

/** Two documents, or two features, of one title: by the short name that stands in their address and that an agent uses, "Basket (basket-2)". */
export const documentsApart = (documents: readonly { id: string; title: string; name: string }[]): ReadonlyMap<string, string> => namesApart(documents, (d) => d.title || d.name, (d) => d.name)

/** Two projects of one name: by their key, "Storefront checkout (SHOPB)". */
export const projectsApart = (projects: readonly { id: string; name: string; key: string }[]): ReadonlyMap<string, string> => namesApart(projects, (p) => p.name, (p) => p.key)

const DAY_KEYS = { created: 'specs.sameName.created', changed: 'specs.sameName.changed', since: 'specs.sameName.since' } as const
/** What has nothing but its name, by a day: "Before the release (created Dec 29, 2026)", and by the minute where the day is the same too. */
export function datesApart<T extends { id: string }>(entries: readonly T[], nameOf: (entry: T) => string, what: keyof typeof DAY_KEYS, dayOf: (entry: T) => string): ReadonlyMap<string, string> {
  const by = (format: (at: string) => string) => (entry: T) => i18n.t(DAY_KEYS[what], { date: format(dayOf(entry)) })
  return namesApart(entries, nameOf, by((at) => formatDate(at)), by((at) => formatDateTime(at)))
}

/** The same entries, those of one name with the name that tells them apart. */
export const withNames = <T extends { id: string; name: string }>(entries: readonly T[], names: ReadonlyMap<string, string>): T[] =>
  entries.map((entry) => (names.get(entry.id) === entry.name ? entry : { ...entry, name: names.get(entry.id) ?? entry.name }))
