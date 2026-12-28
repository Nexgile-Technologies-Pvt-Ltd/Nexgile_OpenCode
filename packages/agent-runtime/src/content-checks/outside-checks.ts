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
  /** The labels that a model needs to look at them. */
  modelLabels: readonly string[]
  /** Fires when the time is over or the run was stopped. */
  signal: AbortSignal
}

export interface OutsideCheckAnswer {
  /** A text that must not go on. The words are for the record: never quote the text in them. */
  refuse?: { reason: string }
  /** `text`: -1 for all of them together. `by`: what the record calls it, instead of the name of the check. `raises`: whether the next action waits for a person, instead of what the area says for the kind. */
  marks?: ReadonlyArray<{ kind: ContentMarkKind; text: number; by?: string; raises?: boolean }>
  /** Values to hide, by their place in one of the texts. */
  values?: ReadonlyArray<{ kind: ContentKind; text: number; start: number; end: number }>
}

export interface OutsideCheck {
  /** As the area and the record name it. */
  readonly name: string
  readonly places: ReadonlySet<ContentPlace>
  /** Whether it has anything to do for this area in this place. Without it: always. */
  isFor?(areaId: string, place: ContentPlace): boolean
  /** It looks for what the area has written itself, so it is asked about the answer of an agent too. */
  readonly isOwn?: boolean
  /** Its answer refuses and hides nothing here, whatever the text is, also when it cannot be reached: it only marks. Without it: it may. */
  onlyMarks?(areaId: string, place: ContentPlace): boolean
  readonly timeoutMs: number
  /** Asked again after a restart, so it must not change anything. An error counts as "could not be reached". */
  check(request: OutsideCheckRequest): Promise<OutsideCheckAnswer>
}
