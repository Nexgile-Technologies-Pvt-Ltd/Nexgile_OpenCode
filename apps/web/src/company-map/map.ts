/** The company map, as the parts of Studio's map read and decide about it (CMP-4, docs/cloud/company-map.md). */
import { COMPANY_MAP_KINDS, type COMPANY_MAP_ROUTES, type CompanyMapCreate, type CompanyMapDecide, type CompanyMapDecided, type CompanyMapEntry, type CompanyMapKind, type CompanyMapQuery, type PlatformClient } from '@nexgile/platform-client'
import type { MapCalls } from '../studio/ontology/map-calls'
import type { MapKey, MapKind } from '../studio/ontology/map-entry'
import { askFor } from '../studio/ontology/place'
import type { CompanyFilters } from './place'
import type { TryIt } from './write/use-try'

export type MapClient = Pick<PlatformClient<typeof COMPANY_MAP_ROUTES>, 'call'>
export interface CompanyKey { kind: CompanyMapKind; id: string }

/** The company map has no variant: what is different for a region is a part of a project. */
export const isCompanyKind = (kind: MapKind | string | null): kind is CompanyMapKind => (COMPANY_MAP_KINDS as readonly (string | null)[]).includes(kind)

const queryOf = ({ kind, ...filters }: CompanyFilters): CompanyMapQuery => {
  const { kind: _ofProject, ...asked } = askFor({ ...filters, kind: null })
  return {
    ...asked,
    ...(isCompanyKind(kind) && { kind }),
    ...(filters.area && { area: filters.area }),
    ...(filters.draft && { draft: filters.draft, ...(filters.group && { group: filters.group }) }),
  }
}

export interface CompanyMapCalls extends MapCalls<CompanyFilters, CompanyMapEntry> {
  create(body: CompanyMapCreate, idempotencyKey: string): Promise<CompanyMapDecided>
  /** What the checks say of a content that is not saved. */
  tryIt: TryIt
}

/** An answer that was asked for before its page is there is at most this old. */
export const AHEAD_MS = 10_000
/** What `entries-ahead.ts` asked for while the code of the page was on its way, each answer for the first who wants it. */
const ahead = new WeakMap<MapClient, Map<string, { answer: Promise<unknown>; at: number }>>()
const keyOf = (route: string, input: unknown): string => `${route} ${JSON.stringify(input)}`

/** The questions of the tab Entries, asked now. Whoever reads the same through `companyMap` takes the answer. */
export function askAhead(client: MapClient, orgId: string, { filters, limit, entry }: { filters: CompanyFilters; limit: number; entry: MapKey | null }, now = Date.now()): void {
  const mine = new Map<string, { answer: Promise<unknown>; at: number }>()
  ahead.set(client, mine)
  const ask = <I>(route: string, input: I, call: (input: I) => Promise<unknown>) => {
    const answer = call(input)
    mine.set(keyOf(route, input), { answer, at: now })
    // the page asks again by itself, and says what is wrong
    answer.catch(() => mine.delete(keyOf(route, input)))
  }
  ask('companyMap.list', { params: { orgId }, query: { ...queryOf(filters), limit } }, (input) => client.call('companyMap.list', input))
  if (entry) ask('companyMap.get', { params: { orgId, kind: entry.kind as CompanyMapKind, entryId: entry.id } }, (input) => client.call('companyMap.get', input))
}
/** Something changed meanwhile, or somebody else is there. */
export const forgetAhead = (client: MapClient): void => void ahead.delete(client)
/** Null: nobody asked for it, or it is a while ago. */
function takeAhead<T>(client: MapClient, route: string, input: unknown, now = Date.now()): Promise<T> | null {
  const mine = ahead.get(client)
  const found = mine?.get(keyOf(route, input))
  mine?.delete(keyOf(route, input))
  return found && now - found.at < AHEAD_MS ? (found.answer as Promise<T>) : null
}

export function companyMap(client: MapClient, orgId: string): CompanyMapCalls {
  const params = { orgId }
  const of = ({ kind, id }: MapKey) => ({ orgId, kind: kind as CompanyMapKind, entryId: id })
  return {
    name: `company.${orgId}`,
    list: (filters, page) => {
      const input = { params, query: { ...queryOf(filters), ...page } }
      const ask = () => client.call('companyMap.list', input)
      return takeAhead<Awaited<ReturnType<typeof ask>>>(client, 'companyMap.list', input)?.catch(ask) ?? ask()
    },
    get: (key, signal) => {
      const input = { params: of(key) }
      const ask = () => client.call('companyMap.get', input, signal && { signal })
      return takeAhead<Awaited<ReturnType<typeof ask>>>(client, 'companyMap.get', input)?.catch(ask) ?? ask()
    },
    decide: async (key, body, idempotencyKey) => {
      const { entry, version } = await client.call('companyMap.decide', { params: of(key), body: body as CompanyMapDecide }, { idempotencyKey })
      return { entry, version: version?.number ?? null }
    },
    approve: async ({ entries, lead, note }, idempotencyKey) => {
      const { decided, version } = await client.call('companyMap.decideMany', { params, body: { decision: 'approve', entries: entries as (CompanyKey & { seen: string; revision: number })[], ...(lead && { lead: lead as CompanyKey }), ...(note !== undefined && { note }) } }, { idempotencyKey })
      return { approved: decided, version: version?.number ?? null }
    },
    create: (body, idempotencyKey) => client.call('companyMap.create', { params, body }, { idempotencyKey }),
    tryIt: (kind, id, content, signal) => client.call('companyMap.try', { params, body: { kind, ...(id !== null && { id }), content } }, { signal }),
    history: (key, before, signal) => client.call('companyMap.history', { params: of(key), query: { before } }, { signal }),
  }
}
