/**
 * SRC-4.2 (#902): how a person finds what a source shall read. Each kind of document system has one picker
 * (`pickerOf` of connectors/registry.ts); the rest of choosing (choose.ts), the count and the page in the web app are the
 * same for all of them.
 */
import type { ConfluenceChoice, KnowledgePlaceReason, KnowledgePlaces, KnowledgePlacesQuery } from '@nexgile/platform-client'
import type { Json } from '../connectors/connection-reader.ts'
import type { ConnectionConfig } from './kinds.ts'

/** What a picker calls with: the connection's address, and the answer to a path (null: not there, or not for us). */
export interface PickerCalls {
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
}

/** The choice of a person is not one the source can have; `field` is the part of the choice it is about. */
export class PlaceRefused extends Error {
  override readonly name = 'PlaceRefused'
  constructor(
    readonly field: 'space' | 'page',
    readonly reason: KnowledgePlaceReason,
  ) {
    super(`knowledge place refused: ${reason}`)
  }
}

export interface SourcePicker {
  places(query: KnowledgePlacesQuery): Promise<KnowledgePlaces>
  /** Looks the choice up there; throws `PlaceRefused`. */
  choose(choice: ConfluenceChoice): Promise<Chosen>
}
