/**
 * An inventory against the vendor's notes about an upgrade, and which of what was found and said counts (IMP-9 steps 3 and 5). It
 * finds names, and says nothing of what it does not find: a component without a name in the notes is "not named",
 * never safe.
 *
 * Browser-safe and free of Node imports.
 */
import { apiVersionState } from './api-versions.ts'
import { namesNoted } from './names.ts'
import type { InventoryPlatform } from './ways.ts'

/** A piece of the notes, as the knowledge files keep them. */
export interface NotesPassage {
  file: string
  ordinal: number
  heading: string
  text: string
}

export interface NotedAt {
  file: string
  ordinal: number
  /** As the notes write the name. */
  shown: string
  /** The passage says that it goes away. */
  goes: boolean
}

/** Places kept of one name. */
export const PLACES_OF_NAME = 5
/** Names kept of a component, those that go away first. */
export const NAMES_OF_OBJECT = 12

/** Every name the notes speak of, with where: the passages that say it goes away first. */
export function notedNames(platform: InventoryPlatform, passages: Iterable<NotesPassage>): Map<string, NotedAt[]> {
  const found = new Map<string, NotedAt[]>()
  for (const { file, ordinal, heading, text } of passages) {
    for (const { name, shown, goes } of namesNoted(platform, `${heading}\n${text}`)) {
      const places = found.get(name) ?? []
      places.push({ file, ordinal, shown, goes })
      found.set(name, places)
    }
  }
  for (const [name, places] of found) found.set(name, places.sort((a, b) => Number(b.goes) - Number(a.goes)).slice(0, PLACES_OF_NAME))
  return found
}

export interface FoundName extends NotedAt {
  name: string
}

/**
 * What the notes say of a component by its names; null when they name nothing of it. `touched`: something it uses goes away.
 * `maybe`: something it uses is spoken of.
 */
export function foundIn(uses: Iterable<string>, noted: ReadonlyMap<string, readonly NotedAt[]>): { verdict: 'touched' | 'maybe'; names: FoundName[] } | null {
  const names: FoundName[] = []
  for (const use of uses) for (const place of noted.get(use) ?? []) names.push({ ...place, name: use })
  if (names.length === 0) return null
  // the longer name says more: `ConnectApi.ChatterFeeds.postFeedElement` before `ConnectApi.ChatterFeeds`
  names.sort((a, b) => Number(b.goes) - Number(a.goes) || b.name.length - a.name.length || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.ordinal - b.ordinal))
  return { verdict: names[0]!.goes ? 'touched' : 'maybe', names: names.slice(0, NAMES_OF_OBJECT) }
}

// ── what counts ─────────────────────────────────────────────────────────────

export type NamedVerdict = 'touched' | 'maybe'
export type SaidVerdict = NamedVerdict | 'nothing_to_do'

const more = (a: NamedVerdict | null, b: NamedVerdict | null): NamedVerdict | null => (a === 'touched' || b === 'touched' ? 'touched' : (a ?? b))

/**
 * What a call to a version of Salesforce's API says, without a word of the notes: it does not answer any more, or Salesforce
 * has said until when.
 */
export function verdictOfCalls(calls: Iterable<{ version: number }>): NamedVerdict | null {
  let verdict: NamedVerdict | null = null
  for (const { version } of calls) {
    const { state } = apiVersionState(version)
    verdict = more(verdict, state === 'retired' ? 'touched' : state === 'ending' ? 'maybe' : null)
  }
  return verdict
}

/**
 * What counts of a component: what was found by name or version, and what somebody said of it.
 *
 * A person decides, until the component changes or the notes say something else of it: then "nothing to do" does not count any
 * more. The agent can only add to what was found, never take away.
 */
export function verdictOf(found: NamedVerdict | null, said: { verdict: SaidVerdict; agent: boolean; outdated: boolean } | null): SaidVerdict | null {
  if (!said) return found
  if (said.verdict === 'nothing_to_do') return said.outdated || said.agent ? found : 'nothing_to_do'
  return said.agent || said.outdated ? more(found, said.verdict) : said.verdict
}

/** What somebody spoke about: another text when the component or what the notes name of it is another one. */
export const saidAbout = (print: string, names: Iterable<Pick<FoundName, 'name' | 'goes'>>): string =>
  [print, ...[...new Set([...names].map(n => `${n.name}${n.goes ? ' goes' : ''}`))].sort()].join('\n')

/** One repository of an inventory. `listed`: all its files were listed, so that a component that is not there is not there. */
export interface ReadRepository {
  id: string
  name: string
  listed: boolean
}

/**
 * In which repositories a component can be called new, or gone: nothing is said of one that was not listed whole, which is then
 * named in `unknown`. One that was connected since is all new, and one that is not connected any more is all gone.
 */
export function comparableIn(now: readonly ReadRepository[], before: readonly ReadRepository[]): { newIn: string[]; goneIn: string[]; unknown: string[] } {
  const then = new Map(before.map(r => [r.id, r]))
  const today = new Map(now.map(r => [r.id, r]))
  return {
    newIn: now.filter(r => then.get(r.id)?.listed ?? true).map(r => r.id),
    goneIn: before.filter(r => today.get(r.id)?.listed ?? true).map(r => r.id),
    unknown: [...new Set([...now, ...before].filter(r => !r.listed).map(r => r.name))],
  }
}
