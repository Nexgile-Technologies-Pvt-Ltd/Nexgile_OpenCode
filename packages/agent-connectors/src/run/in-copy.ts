/**
 * Whether the mailbox that got a mail stands only in its copy (docs/agents/only-in-copy.md). Such a mail is written to somebody else, and what it asks for is
 * theirs to do. Whoever does it here too does it twice.
 *
 * It is said only where it is sure: the mail has a copy, and the service says which addresses are those of the mailbox. A mail of a list, one that somebody
 * passes on by a rule and one that came as a blind copy name none of them, and nothing is said about those.
 */
import type { Json } from '../json.ts'
import type { FunctionParts } from './index.ts'

/** As two addresses are the same: "Service+orders@acme.test" comes into the mailbox of "service@acme.test". */
const same = (address: string): string => address.trim().toLowerCase().replace(/^([^+@]+)\+[^@]*(?=@)/, '$1')

export interface Addressed { from: string; to: readonly string[]; cc: readonly string[] }

/** Nobody has to know the addresses of the mailbox for the others. */
export const hasCopy = ({ from, to, cc }: Addressed): boolean => cc.length > 0 && to.some((one) => same(one) !== same(from))

/**
 * Null: it has a copy, and nobody can say which addresses are those of the mailbox. Somebody who writes to themselves and puts all others into the copy has
 * written to those.
 */
export function isInCopy(mail: Addressed, own: readonly string[] | null): boolean | null {
  if (!hasCopy(mail)) return false
  if (own === null || own.length === 0) return null
  const ours = new Set(own.map(same))
  const names = (all: readonly string[]): boolean => all.some((one) => ours.has(same(one)))
  return !ours.has(same(mail.from)) && !names(mail.to) && names(mail.cc)
}

/** What an agent has to know before it does what such a mail asks for. It names no address: what is noted here stands in the record. */
export function noteInCopy({ note }: Pick<FunctionParts, 'note'>, { inCopy }: { inCopy?: Json }): void {
  if (inCopy === true) note('This mailbox stands only in the copy of this mail: it is written to somebody else, and what it asks for is theirs to do. Do only what it asks of this mailbox itself.')
}
