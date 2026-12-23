/** RPO-9 (#983): why a request to a Git server was not done, or its answer is not passed on. */
import type { RelayRefusal } from '@nexgile/platform-client/schemas/relay'
import { HostNotListed } from '../hosts.ts'
import { NoAnswer } from '../network.ts'

/** What Nexgile hears; `apps/platform-api/src/relay/git-errors.ts` has the words that people read. */
export type GitFailureWord = RelayRefusal | 'unreachable' | 'address_unknown' | 'credential_refused' | 'wrong_answer' | 'too_long' | 'cut'

export class GitFailure extends Error {
  override readonly name = 'GitFailure'
  constructor(
    readonly word: GitFailureWord,
    /** For the relay's own log. */
    readonly why: string | null = null,
  ) {
    super(`A request to a Git server: ${word}.`)
  }
}

/** Null: it is none that a request to a server can end with. */
export function failureOf(err: unknown): GitFailure | null {
  if (err instanceof GitFailure) return err
  if (err instanceof HostNotListed) return new GitFailure('host_not_listed')
  if (err instanceof NoAnswer) return new GitFailure(err.word)
  return null
}
