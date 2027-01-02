/**
 * What stands in the app store for this person (#1775, docs/agents/app-store.md), without React: the ready projects that come with Nexgile
 * and the projects of the organisation as one kind of thing, its addresses, and what a search and the filters find.
 */
import { findProjects, INDUSTRIES, READY, type Found, type Industry, type ReadyId } from '@nexgile/agent-spec/app-store'
import { startOfMaybe } from '@nexgile/agent-spec/cut'
import type { GroupsOn } from '@nexgile/agent-spec/new-parts'
import { STUDIO_STORE_AREAS, type StudioGivenProject, type StudioStoreArea, type StudioStoreEntry, type StudioStoreSummary, type StudioStoreVersion } from '@nexgile/platform-client'
import { holdsWords } from '../../shell/find-words'
import { studioGivenPath, studioReadyPath, studioStoreEntryPath, studioStorePath } from '../paths'

/** One that comes with Nexgile, one of the own organisation, or one that another organisation gave (LIB-4). */
export type From = { ready: ReadyId } | { entry: StudioStoreEntry; version: StudioStoreVersion } | { given: StudioGivenProject }

export interface OnShelf {
  key: string
  area: StudioStoreArea
  /** The industry that it was made for. Null: for every company. */
  industry: Industry | null
  title: string
  description: string
  /** Null while the page reads what is in the ready projects. */
  summary: StudioStoreSummary | null
  from: From
}

/** `on`: the new parts that are switched on. Those for one industry stand behind `studio.gaps.lib` (LIB-4), and one that begins with a new part behind its switch. */
export const readyOnShelf = (summaries: Readonly<Record<string, StudioStoreSummary>> | null, on: GroupsOn | 'all'): OnShelf[] =>
  READY.filter(({ industry, needs = [] }) => on === 'all' || ((industry === undefined || on.has('lib')) && needs.every((group) => on.has(group))))
    .map(({ id, area, industry = null, title, description }) => ({ key: id, area, industry, title, description, summary: summaries?.[id] ?? null, from: { ready: id } }))

export const versionOnShelf = (entry: StudioStoreEntry, version: StudioStoreVersion): OnShelf => {
  const { title, description, area, summary } = version
  return { key: entry.id, area, industry: null, title, description, summary, from: { entry, version } }
}

export const givenOnShelf = (given: StudioGivenProject): OnShelf => {
  const { id, title, description, area, industry, summary } = given
  return { key: id, area, industry, title, description, summary, from: { given } }
}

/** The projects of the organisation by what a person has to do with them. */
export interface OwnShelves {
  /** Approved, and in the store: everybody sees them. */
  there: OnShelf[]
  /** A version waits for a decision, or was refused. Only who put it in, and who approves, have these. */
  open: OnShelf[]
  /** Only who approves has these. */
  withdrawn: OnShelf[]
}

export function ownShelves(entries: readonly StudioStoreEntry[]): OwnShelves {
  const shelves: OwnShelves = { there: [], open: [], withdrawn: [] }
  for (const entry of entries) {
    if (entry.withdrawn) shelves.withdrawn.push(versionOnShelf(entry, (entry.newest ?? entry.open)!))
    else {
      if (entry.newest) shelves.there.push(versionOnShelf(entry, entry.newest))
      if (entry.open) shelves.open.push(versionOnShelf(entry, entry.open))
    }
  }
  // Who decides sees first what waits for it, and in the order in which it came
  shelves.open.sort((a, b) => rank(a) - rank(b) || at(a).localeCompare(at(b)))
  return shelves
}
const versionOf = ({ from }: OnShelf): StudioStoreVersion => (from as { version: StudioStoreVersion }).version
const rank = (one: OnShelf): number => (versionOf(one).state === 'waiting' ? 0 : 1)
const at = (one: OnShelf): string => versionOf(one).putInAt

// --- The address of the page ------------------------------------------------------------------------------------------------------------

/** Whose projects somebody wants to see. */
export const STORE_FROM = ['everybody', 'nexgile', 'own', 'others'] as const
export type StoreFrom = (typeof STORE_FROM)[number]

export interface Wanted {
  search: string
  area: StudioStoreArea | null
  industry: Industry | null
  /** Only what works without a business system. */
  alone: boolean
  whose: StoreFrom
}
export const NOTHING_WANTED: Wanted = { search: '', area: null, industry: null, alone: false, whose: 'everybody' }
export const isWanted = ({ search, area, industry, alone, whose }: Wanted): boolean => search.trim() !== '' || area !== null || industry !== null || alone || whose !== 'everybody'

export function wantedOf(query: string): Wanted {
  const params = new URLSearchParams(query)
  return {
    search: startOfMaybe(params.get('search'), 200) ?? '',
    area: STUDIO_STORE_AREAS.find((area) => area === params.get('area')) ?? null,
    industry: INDUSTRIES.find((industry) => industry === params.get('industry')) ?? null,
    alone: params.get('needs') === 'nothing',
    whose: STORE_FROM.find((whose) => whose === params.get('from')) ?? 'everybody',
  }
}
export const wantedPath = (orgSlug: string, { search, area, industry, alone, whose }: Wanted): string =>
  studioStorePath(orgSlug, { search: search.trim(), area, industry, needs: alone ? 'nothing' : null, from: whose === 'everybody' ? null : whose })

export const pathOf = (orgSlug: string, { from }: OnShelf): string =>
  'given' in from ? studioGivenPath(orgSlug, from.given.id) : 'ready' in from ? studioReadyPath(orgSlug, from.ready) : studioStoreEntryPath(orgSlug, from.entry.id, { version: from.version === from.entry.newest ? null : String(from.version.number) })

/** `nameOfArea` gives the words of an area, because a person searches for "law" too. */
export function findIn(shelf: readonly OnShelf[], { search, area, alone }: Pick<Wanted, 'search' | 'area' | 'alone'>, nameOfArea: (area: StudioStoreArea) => string): OnShelf[] {
  return shelf.filter((one) =>
    (area === null || one.area === area) && (!alone || one.summary?.needs.connections.length === 0) &&
    holdsWords(search, one.title, one.description, nameOfArea(one.area), ...(one.summary?.needs.connections.map(({ title }) => title) ?? [])))
}

/** What the words of a person find in everything that the filters leave, the best first (LIB-4). `wordsOf`: how people call it, beside its title and its description. The service looks through those of other organisations. */
export function findBest(shelf: readonly OnShelf[], { search, area, industry, alone, whose }: Wanted, wordsOf: (one: OnShelf) => string): Found<OnShelf> {
  const left = shelf.filter((one) =>
    (area === null || one.area === area) && (industry === null || one.industry === industry) && (!alone || one.summary?.needs.connections.length === 0) &&
    (whose === 'everybody' || (whose === 'nexgile' && 'ready' in one.from) || (whose === 'own' && 'entry' in one.from)))
  return findProjects(left, search, (one) => ({
    title: one.title, description: one.description, words: [wordsOf(one), ...(one.summary?.needs.connections.map(({ title }) => title) ?? [])].join(' '),
  }))
}
