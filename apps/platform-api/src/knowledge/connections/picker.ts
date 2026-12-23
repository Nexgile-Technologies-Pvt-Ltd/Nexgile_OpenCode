/**
 * SRC-4.2 (#902): how a person finds what a source shall read. Each kind of document system has one picker
 * (`pickerOf` of connectors/registry.ts); the rest of choosing (choose.ts), the count and the page in the web app are the
 * same for all of them.
 */
import type { KnowledgePlaceReason, KnowledgePlaces, KnowledgePlacesQuery, KnowledgeSourceChoiceBody } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { Json } from '../connectors/connection-reader.ts'
import type { ConnectionConfig } from './kinds.ts'
import type { ConnectionDeps } from './service.ts'

/** What a picker calls with: the connection's address, and the answer to a path (null: not there, or not for us). */
export interface PickerCalls {
  connections: ConnectionDeps
  at: { orgId: string; connectionId: string }
  signal: AbortSignal
  config: ConnectionConfig
  get(path: string): Promise<Json | null>
  /** An answer collects no further page of a list after this moment. */
  until: number
}

export interface Chosen {
  /** `knowledge_sources.settings`, in the shape the kind's connector reads. */
  settings: Record<string, unknown>
  /** What the source is called when nobody says otherwise. */
  name: string
  /** `knowledge_sources.top_folder`: only what is below this folder of the listing belongs to the source. */
  topFolder?: string | null
  /** `knowledge_sources.place`: the place as a person knows it, where the settings do not say it. */
  place?: { id: string; names: string[]; url: string | null }
}

export type Choice = KnowledgeSourceChoiceBody['choice']

/** The choice of a person is not one the source can have; `field` is the part of the choice it is about. */
export class PlaceRefused extends Error {
  override readonly name = 'PlaceRefused'
  constructor(
    readonly field: 'space' | 'page' | 'place',
    readonly reason: KnowledgePlaceReason,
  ) {
    super(`knowledge place refused: ${reason}`)
  }
}

/** What was asked for is not in this kind of document system. */
export const otherKind = (path: string) => new ApiError('validation_failed', undefined, { details: [{ path, message: 'is not for this kind of connection' }] })

export interface SourcePicker {
  places(query: KnowledgePlacesQuery): Promise<KnowledgePlaces>
  /** Looks the choice up there; throws `PlaceRefused`. */
  choose(choice: Choice): Promise<Chosen>
}
