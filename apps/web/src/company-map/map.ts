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

export function companyMap(client: MapClient, orgId: string): CompanyMapCalls {
  const params = { orgId }
  const of = ({ kind, id }: MapKey) => ({ orgId, kind: kind as CompanyMapKind, entryId: id })
  return {
    name: `company.${orgId}`,
    list: (filters, page) => client.call('companyMap.list', { params, query: { ...queryOf(filters), ...page } }),
    get: (key, signal) => client.call('companyMap.get', { params: of(key) }, signal && { signal }),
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
