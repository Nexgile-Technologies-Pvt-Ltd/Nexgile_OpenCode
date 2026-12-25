/**
 * What an approval is bound to, as digests.
 *
 * Each part of the subject has a digest of its own, so that a refusal can say what changed ("the amount") and not only that something did.
 * The digest of the whole is made from those of the parts, in a fixed order.
 */
import { createHash } from 'node:crypto'
import type { Json } from '../contracts/index.ts'
import { canonicalJson } from '../ledger/key.ts'
import type { ApprovalSubject, SubjectPart } from './types.ts'

export const SUBJECT_PARTS: ReadonlyArray<SubjectPart> = ['action', 'input', 'release', 'case', 'amount', 'seen']

export type SubjectDigests = Record<SubjectPart, string>

/** The SHA-256 of a value as one text for one value: the order of the keys of an object does not matter. */
export function digestOf(value: Json): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex')
}

/** The digests of the six parts. The name of the part goes in, so that the same value in two parts has two digests. */
export function subjectDigests(subject: ApprovalSubject): SubjectDigests {
  const values: Record<SubjectPart, Json> = {
    action: subject.actionId,
    input: subject.input,
    release: subject.scope.releaseDigest,
    case: subject.scope.caseId,
    amount: subject.amount === null ? null : { value: subject.amount.value, currency: subject.amount.currency },
    seen: subject.seen,
  }
  return Object.fromEntries(SUBJECT_PARTS.map(part => [part, digestOf([part, values[part]])])) as SubjectDigests
}

export function wholeDigest(parts: SubjectDigests): string {
  return digestOf(SUBJECT_PARTS.map(part => parts[part]))
}

/** `ApprovalRequest.digest`: the gateway makes it when it asks, and again when it uses the approval. */
export const approvalDigest = (subject: ApprovalSubject): string => wholeDigest(subjectDigests(subject))

/** The parts in which a request differs from the approved one, in the fixed order. Empty: the approval fits. */
export function changedParts(approved: SubjectDigests, now: SubjectDigests): SubjectPart[] {
  return SUBJECT_PARTS.filter(part => approved[part] !== now[part])
}
