/**
 * Tries a link that somebody draws against the data (GRF-2, docs/cloud/company-map-graph.md): which field holds the key of the other side, by which rule, and how many find a partner.
 *
 * Every question goes the way that one goes which this person types: their right to the source, closed tables, hidden columns, the limits and the record of questions. A source that is not
 * for them is answered as one that nobody has. What comes back are counts and the texts of a rule; no key leaves the memory of this process, and nothing is kept.
 */
import type { KeyReading } from '@nexgile/agent-spec/key-rules'
import { KeyReadingSchema } from '@nexgile/agent-spec/schema'
import { type Chosen, type Drawn, type DrawnEnd, type DrawnLink, type DrawnPlace, linkBetween, readingOf, type SideRule } from '@nexgile/agent-ontology/across'
import type { CompanyMapLinkTried, CompanyMapLinkTry, CompanyMapTriedLink } from '@nexgile/platform-client'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import type { DataEnv } from '../../data-connections/env.ts'
import { type PersonSource, type Reader, sourceOfPerson } from '../across/source.ts'
import { waysTo } from '../sources/ways.ts'

export const TRY_TITLE = 'The map tries a new link'
/** After so long nothing new is asked, and after so long the last question is stopped. The route answers within a minute. */
const ASKS_MS = 30_000
const STOPS_MS = 50_000

type Try = z.output<typeof CompanyMapLinkTry>
type Side = 'from' | 'to'
const no = (why: Extract<CompanyMapLinkTried, { ok: false }>['why'], source: string | null = null, because: string | null = null): CompanyMapLinkTried => ({ ok: false, why, source, because })

/** A rule names a field of a key by its column, and here by its place among them. */
function ruleFrom(said: Record<string, unknown> | undefined, columns: readonly string[], path: string): SideRule | undefined {
  if (said === undefined) return undefined
  const read = KeyReadingSchema.safeParse(said)
  if (!read.success) throw new ApiError('validation_failed', undefined, { details: read.error.issues.slice(0, 20).map((issue) => ({ path: [path, ...issue.path].join('.'), message: issue.message })) })
  const { by_field, ...rule } = read.data
  return { ...rule, ...(by_field && { by_field: Object.fromEntries(Object.entries(by_field).map(([name, one]) => [String(columns.indexOf(name)), one])) }) }
}

export async function tryLink(env: DataEnv, reader: Reader, { from, to, chosen }: Try, signal: AbortSignal): Promise<CompanyMapLinkTried> {
  const began = env.now()
  const stop = AbortSignal.any([signal, AbortSignal.timeout(STOPS_MS)])
  const rules = new Map(([['from', from], ['to', to]] as const).flatMap(([side, end]) => end.places.map((place, at) => [place, ruleFrom(place.rule, place.key, `body.${side}.places.${at}.rule`)] as const)))
  const wanted: Chosen | undefined = chosen && { holds: chosen.holds, place: chosen.place, columns: chosen.columns, ...(chosen.rule && { rule: ruleFrom(chosen.rule, chosen.columns, 'body.chosen.rule')! }) }

  const keys = [...new Set([...from.places, ...to.places].map(({ source }) => source))]
  const connections = await env.db.withOrg(reader.orgId, async (tx) => {
    const found = new Map<string, string>()
    for (const key of keys) {
      const ways = (await waysTo({ isDataOn: env.isOn, now: env.now }, tx, key, reader))?.ways.flatMap((way) => (way.kind === 'cowork' && way.connectionId !== null ? [{ id: way.connectionId, isReady: way.state === 'ready' }] : [])) ?? []
      // one that is not ready says itself why, when it is asked
      const way = ways.find(({ isReady }) => isReady) ?? ways[0]
      if (way) found.set(key, way.id)
    }
    return found
  }, { name: 'company_map.try_link' })
  const sources = new Map<string, PersonSource>()
  for (const key of keys) {
    const id = connections.get(key)
    if (id === undefined) continue
    // two names of one source are one source: a link inside of it needs no rule
    const known = [...sources.values()].find(({ connectionId }) => connectionId === id)
    sources.set(key, known ?? await sourceOfPerson(env, reader, id, { title: TRY_TITLE, signal: stop }))
  }

  const endOf = (end: Try['from']): DrawnEnd | CompanyMapLinkTried => {
    const places = end.places.map((place): DrawnPlace | 'no_way' | 'no_table' => {
      const source = sources.get(place.source)
      if (!source) return 'no_way'
      const named = source.tables.filter(({ schema, name }) => [name, `${schema}.${name}`].some((known) => known.toLowerCase() === place.table.toLowerCase()))
      const table = named[0]
      if (named.length !== 1 || !table) return 'no_table'
      const columns = new Map(table.columns.map(({ name }) => [name.toLowerCase(), name]))
      const there = (names: readonly string[]) => names.flatMap((name) => (table.columns.some((column) => column.name === name) ? [name] : columns.get(name.toLowerCase()) ?? []))
      const key = there(place.key)
      const rule = rules.get(place)
      return { source, table, columns: there(place.columns), key: key.length === place.key.length ? key : [], ...(rule && { rule }), ...(place.isFirst && { isFirst: true }) }
    })
    // the part that leads says which ones there are, so without it there is nothing to hold a key against
    const seen = places.filter((place) => typeof place !== 'string')
    const first = places[0]!
    return seen.length === 0 || (end.isThing && typeof first === 'string') ? no(typeof first === 'string' ? first : 'no_table', end.places[0]!.source) : { title: end.title, isThing: end.isThing, ...(end.isNew && { isNew: true }), places: seen }
  }
  const ends: Partial<Record<Side, DrawnEnd>> = {}
  for (const [side, end] of [['from', from], ['to', to]] as const) {
    const found = endOf(end)
    if ('ok' in found) return found
    ends[side] = found
  }
  // a place that this person may not ask is left out, so the places that they named are counted anew
  const placeOf = (side: Side, at: number): number => { const said = (side === 'from' ? from : to).places[at]; const source = said && sources.get(said.source); return ends[side]!.places.findIndex((one) => one.source === source && source !== undefined && [one.table.name, `${one.table.schema}.${one.table.name}`].some((name) => name.toLowerCase() === said!.table.toLowerCase())) }
  const backTo = (side: Side, at: number): number => (side === 'from' ? from : to).places.findIndex((_, index) => placeOf(side, index) === at)

  const drawn: Drawn = await linkBetween(ends as Record<Side, DrawnEnd>, { ...(wanted && { chosen: { ...wanted, place: placeOf(wanted.holds, wanted.place) } }), until: () => stop.aborted || env.now() - began > ASKS_MS })
  const shown = (link: DrawnLink): CompanyMapTriedLink => {
    const { key, reading } = readingOf(link.rule, link.columns)
    const its = ends[link.holds === 'from' ? 'to' : 'from']!.places[0]!
    return { ...link, place: backTo(link.holds, link.place), columns: typeof key === 'string' ? [key] : key, rule: { ...reading }, keyRule: { ...readingOf(link.keyRule, its.key).reading } }
  }
  return drawn.ok ? { ok: true, link: shown(drawn.link), others: drawn.others.map(shown) } : drawn.why === 'not_asked' ? no('not_asked', drawn.source, drawn.because) : no(drawn.why)
}
