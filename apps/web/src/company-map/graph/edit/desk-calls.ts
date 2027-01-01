/** The entries as the forms read them, with what somebody has changed in the graph and not saved (GRF-2): a number can count over a thing that they have only just joined. */
import type { CompanyMapEntry, CompanyMapItem } from '@nexgile/platform-client'
import { keyOf, kindOf, idIn, type MapText, titleOf, usesIn } from '@nexgile/agent-ontology/edit'
import type { MapCalls } from '../../../studio/ontology/map-calls'
import type { CompanyMapCalls } from '../../map'
import type { CompanyFilters } from '../../place'
import { TriedLater } from '../../write/use-try'
import type { Desk } from './desk'

const NOT_IN_MAP = /^The map has no [a-z ]+ "(.+)"/

export function namesOf(desk: Desk, text: MapText): CompanyMapEntry['names'] {
  const { now } = desk.getSnapshot()
  return [...new Set(usesIn(text, now).map(({ to }) => to))].map((key) => {
    const other = now.get(key)
    return { kind: kindOf(key), id: idIn(key), title: other ? titleOf(other) : null, state: other ? (desk.of(key)?.state ?? 'draft') : null, counts: desk.of(key)?.counts ?? false }
  })
}
/** As much of an entry as a form and a sentence about it read. */
const asEntry = (desk: Desk, text: MapText) => {
  const key = keyOf(text)
  const { state = 'draft', counts = false, revision = 0 } = desk.of(key) ?? {}
  return { kind: text.kind, id: text.id, title: titleOf(text), content: text.content, area: text.area, sources: [...text.sources], names: namesOf(desk, text), state, counts, revision, may: { write: true, approve: false } }
}

export function deskCalls(calls: CompanyMapCalls, desk: Desk): Pick<CompanyMapCalls, 'get' | 'list' | 'tryIt'> {
  const changed = (): Map<string, MapText | null> => new Map(desk.getSnapshot().nets.map(({ key, after }) => [key, after]))
  return {
    async get(key, signal) {
      const text = changed().get(`${key.kind}/${key.id}`)
      if (text === undefined) return calls.get(key, signal)
      if (text === null) throw new Error('It goes out.')
      return asEntry(desk, text) as unknown as CompanyMapEntry
    },
    async list(filters: CompanyFilters, page): ReturnType<MapCalls<CompanyFilters>['list']> {
      const mine = changed()
      const found = await calls.list(filters, page)
      const words = filters.search.trim().toLowerCase()
      const own = [...mine.values()].filter((text): text is MapText => text !== null && (filters.kind === null || text.kind === filters.kind) && (words === '' || `${titleOf(text)} ${text.id}`.toLowerCase().includes(words)))
      return { ...found, entries: [...own.map((text) => asEntry(desk, text) as unknown as CompanyMapItem), ...found.entries.filter(({ kind, id }) => !mine.has(`${kind}/${id}`))] }
    },
    async tryIt(kind, id, content, signal) {
      const isKnown = id === null || desk.of(`${kind}/${id}`) !== undefined
      const { now } = desk.getSnapshot()
      const isOwn = ({ to }: { to: string }) => now.has(to) && desk.of(to) === undefined
      if (usesIn({ kind, id: id ?? '', content, area: null, sources: [] } as MapText, now).some(isOwn)) throw new TriedLater()
      const tried = await calls.tryIt(kind, isKnown ? id : null, content, signal)
      // the service does not know what this person has only just made
      const there = new Set([...now.keys()].map(idIn))
      return { ...tried, problems: tried.problems.filter(({ message }) => { const [, name] = NOT_IN_MAP.exec(message) ?? []; return name === undefined || !there.has(name) }) }
    },
  }
}
