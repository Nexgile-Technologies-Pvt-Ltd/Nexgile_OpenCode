import type { Time } from './json.ts'

/** One part of a document, with the place where it stands: "Returns > Exceptions" or "Page 4". */
export interface DocumentPart {
  place: string
  /** What the document quotes from elsewhere begins its lines with "> ". */
  text: string
}

/**
 * Why nothing of a document is in an answer:
 *
 * - `not_approved`: nobody has approved it for decisions
 * - `other_version`: another version of it was approved
 * - `other_case`: it was approved for other cases
 * - `not_now`: the days of its approval are over, or still to come
 * - `draft`: this person sees a draft, and the published version cannot be told
 * - `not_read`: its text could not be read, or not in time
 * - `no_room`: the answer has room for so many parts only, and others fit better. `parts` can hold it all the same
 */
export const LEFT_OUT = ['not_approved', 'other_version', 'other_case', 'not_now', 'draft', 'not_read', 'no_room'] as const
export type LeftOut = (typeof LEFT_OUT)[number]

/** A document that a read has found. */
export interface FoundDocument {
  /** The number that its system gives it. It stays the same when the document gets another name or a new version. */
  page: string
  title: string
  /** Where a person opens it. */
  address: string
  /** As its system counts, or `unknown`: then nobody can approve it. */
  version: string
  changedAt: Time | null
  /** Null: the answer has something of it. */
  why: LeftOut | null
  /** What of it fits the question best. Only in a read for a decision; otherwise empty. */
  parts: DocumentPart[]
  /** Where in it the texts stand that are in the answer: "Returns > Exceptions", "Page 4". Whoever opens the document begins to read there. It is not in the record. */
  places?: readonly string[]
  /** Its own system says that its owner has approved it for decisions, such as a knowledge base whose versions need that. Then no approval of a page counts for it. */
  approved?: Pick<DocumentApproval, 'owner' | 'until'>
}

/** The version of a document that its owner has approved. */
export interface ApprovedVersion {
  page: string
  version: string
}

/** What the owner of a document has said about it: it may be used for decisions. */
export interface DocumentApproval {
  /** A role of the area. */
  owner: string
  /** The last day on which it holds. */
  until: string
  /** For which cases, by the fields of the input of the step: `{ country: ['DE', 'AT'] }`. Empty: for every one. */
  holdsFor: Record<string, string[]>
}

/** A document as the gateway tells it: with what its owner has said. */
export interface SourceDocument extends FoundDocument {
  approval: DocumentApproval | null
}

/** A page whose text was in the answer of a read, and for which cases its owner had approved it then. Null: nobody had approved it. */
export interface SeenPage extends ApprovedVersion {
  holdsFor: DocumentApproval['holdsFor'] | null
}
