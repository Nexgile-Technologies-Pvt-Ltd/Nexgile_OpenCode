/**
 * Checks of others, such as the content filter of a cloud vendor. Off until an area names one, because it sends texts to
 * another company. It gets the text after our own checks: values that the area hides are hidden from the vendor too.
 *
 * An outside check can hide more, mark, or refuse. It cannot let through what a rule here holds back.
 */

import type { ContentKind, ContentMarkKind, ContentPlace } from '../contracts/index.ts'

export interface OutsideCheckRequest {
  areaId: string
  place: ContentPlace
  /** All texts of one value, in their order. */
  texts: readonly string[]
  /** Fires when the time is over or the run was stopped. */
  signal: AbortSignal
}

export interface OutsideCheckAnswer {
  /** A text that must not go on. The words are for the record: never quote the text in them. */
  refuse?: { reason: string }
  marks?: ReadonlyArray<{ kind: ContentMarkKind; text: number }>
  /** Values to hide, by their place in one of the texts. */
  values?: ReadonlyArray<{ kind: ContentKind; text: number; start: number; end: number }>
}

export interface OutsideCheck {
  /** As the area and the record name it. */
  readonly name: string
  readonly places: ReadonlySet<ContentPlace>
  readonly timeoutMs: number
  /** Asked again after a restart, so it must not change anything. An error counts as "could not be reached". */
  check(request: OutsideCheckRequest): Promise<OutsideCheckAnswer>
}
