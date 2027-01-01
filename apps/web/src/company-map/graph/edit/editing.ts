/** What the graph needs to let somebody change the map (GRF-2): the routes, and what the forms of an entry ask for. */
import type { COMPANY_MAP_GRAPH_ROUTES, COMPANY_MAP_VERSION_ROUTES, CompanyMapKind, CompanyMapUses, PlatformClient } from '@nexgile/platform-client'
import { COMPANY_MAP_KINDS, COMPANY_MAP_VERSION_LIMITS } from '@nexgile/platform-client'
import { idIn, kindOf } from '@nexgile/agent-ontology/edit'
import type { Place } from '@nexgile/agent-picture/map'
import type { StudioClient } from '../../../studio/home-store'
import { isGroup, isText } from '../../../studio/unsent'
import { companyMap, type CompanyMapCalls, type MapClient } from '../../map'
import type { EditCalls } from './desk'

export interface GraphEditing extends EditCalls {
  /** The entries one by one, for their forms. */
  calls: CompanyMapCalls
  client: StudioClient
  orgId: string
  /** Who works with these entries. */
  uses(keys: readonly string[], signal: AbortSignal): Promise<CompanyMapUses>
  /** The number of the version that counts now. 0: there is none yet. Null: nobody knows it here. */
  lastVersion(signal: AbortSignal): Promise<number | null>
}
type EditClient = Pick<PlatformClient<typeof COMPANY_MAP_GRAPH_ROUTES & typeof COMPANY_MAP_VERSION_ROUTES>, 'call'> & MapClient & StudioClient

export function platformEditing(client: EditClient, orgId: string): GraphEditing {
  const params = { orgId }
  const calls = companyMap(client, orgId)
  return {
    name: calls.name, calls, client, orgId,
    texts: async (keys, signal) => (await client.call('companyMapGraph.texts', { params, query: { of: keys.join(',') } }, signal && { signal })).entries,
    tryLink: (body, signal) => client.call('companyMapGraph.tryLink', { params, body }, signal && { signal }),
    save: (body, idempotencyKey) => client.call('companyMapGraph.save', { params, body }, { idempotencyKey }),
    uses: (keys, signal) => client.call('companyMapVersions.uses', { params, query: { entries: keys.slice(0, COMPANY_MAP_VERSION_LIMITS.asked).join(',') } }, { signal }),
    lastVersion: async (signal) => (await client.call('companyMapVersions.list', { params, query: { limit: 1 } }, { signal })).versions[0]?.version.number ?? 0,
  }
}

/** What somebody is about to do. It is there again after a reload, with what they wrote in it. */
export type Doing =
  | { is: 'new'; kind: CompanyMapKind; place: Place | null; first: Record<string, unknown> | null }
  | { is: 'name' | 'change' | 'split' | 'out'; key: string }
  | { is: 'link'; from: string; to: string }
  | { is: 'join'; into: string; from: string }
  /** What somebody else has changed too. */
  | { is: 'compare' }

const isKey = (value: unknown): value is string => isText(value) && /^[a-z]+\/./.test(value)
export function isDoing(kept: unknown): kept is Doing {
  if (!isGroup(kept)) return false
  const { is, kind, place, first } = kept
  if (is === 'new') return (COMPANY_MAP_KINDS as readonly unknown[]).includes(kind) && (place === null || (isGroup(place) && typeof place.x === 'number' && typeof place.y === 'number')) && (first === null || isGroup(first))
  if (is === 'link') return isKey(kept.from) && isKey(kept.to)
  if (is === 'join') return isKey(kept.into) && isKey(kept.from)
  if (is === 'compare') return true
  return (is === 'name' || is === 'change' || is === 'split' || is === 'out') && isKey(kept.key)
}

/** What somebody can do with an entry of the graph. */
export type Act = 'name' | 'change' | 'link' | 'join' | 'split' | 'out'
/** A link and a join are between things and objects. */
export const isEnd = (key: string): boolean => kindOf(key) === 'thing' || kindOf(key) === 'object'
export const keyText = (key: string): { kind: CompanyMapKind; id: string } => ({ kind: kindOf(key), id: idIn(key) })
