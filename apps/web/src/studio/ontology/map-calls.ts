/**
 * How the parts of a map talk to the place that keeps it (CMP-4). The business map of a Studio project and the company map are read, decided
 * and changed in the same way, with the same list, the same entry and the same form: what is different stands here and in `map-text.ts`.
 */
import type { StudioMapApprove, StudioMapDecide, StudioMapEntry, StudioMapKind } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import type { MapApprove, MapApproved, MapDecide, MapDecided, MapEntries, MapEntry, MapHistory, MapKey } from './map-entry'
import { askFor, type MapFilters } from './place'

/** `Filters`: what this map can be asked for. `Entry`: what it says of an entry. */
export interface MapCalls<Filters extends MapFilters = MapFilters, Entry extends MapEntry = MapEntry> {
  /** Names this map in what the browser keeps, such as words that somebody wrote and did not send. */
  readonly name: string
  list(filters: Filters, page: { limit: number; after?: string }): Promise<MapEntries>
  /** The entry as it is now. */
  get(key: MapKey, signal?: AbortSignal): Promise<Entry>
  decide(key: MapKey, body: MapDecide, idempotencyKey: string): Promise<MapDecided<Entry>>
  /** All of them or none. */
  approve(body: MapApprove, idempotencyKey: string): Promise<MapApproved>
  /** The decisions about an entry before this one. */
  history(key: MapKey, before: string, signal: AbortSignal): Promise<MapHistory>
}

export interface ProjectParams { orgId: string; projectId: string }

/** The map of a Studio project. It has no things and no words, and the page shows nothing that decides about its area. */
export function projectMap(client: StudioClient, { orgId, projectId }: ProjectParams): MapCalls<MapFilters, StudioMapEntry> {
  const params = { orgId, projectId }
  const of = ({ kind, id }: MapKey) => ({ ...params, kind: kind as StudioMapKind, entryId: id })
  return {
    name: projectId,
    list: (filters, page) => client.call('studio.map.list', { params, query: { ...askFor(filters), ...page } }),
    get: (key, signal) => client.call('studio.map.get', { params: of(key) }, signal && { signal }),
    decide: (key, body, idempotencyKey) => client.call('studio.map.decide', { params: of(key), body: body as StudioMapDecide }, { idempotencyKey }),
    approve: (body, idempotencyKey) => client.call('studio.map.approve', { params, body: body as StudioMapApprove }, { idempotencyKey }),
    history: (key, before, signal) => client.call('studio.map.history', { params: of(key), query: { before } }, { signal }),
  }
}
