/**
 * A person's own name (`PATCH /api/v1/me`, ADR 0013), apart from the form so the rules are unit-tested. Someone who
 * signed up with their email address has no name until they give one, on `/welcome` or on the account page; the
 * people of their organisations read "Unnamed member" until then.
 */
import { DISPLAY_NAME_MAX_LENGTH, DisplayName, type PlatformClient, type WorkArea } from '@nexgile/platform-client'
import { codeOf, isHandledBySession, requestIdOf, retryAfterOf } from '../shell/errors'

type Client = Pick<PlatformClient, 'call'>

export type NameProblem = 'empty' | 'tooLong' | 'characters'

export const NAME_PROBLEM_KEYS = {
  empty: 'web.account.name.error.empty',
  tooLong: 'web.account.name.error.tooLong',
  characters: 'web.account.name.error.characters',
} as const satisfies Record<NameProblem, string>

/** What is wrong with a name before the server is asked (it checks again), or null. */
export function nameProblem(value: string): NameProblem | null {
  const name = value.trim()
  if (name.length === 0) return 'empty'
  if (name.length > DISPLAY_NAME_MAX_LENGTH) return 'tooLong'
  return DisplayName.safeParse(name).success ? null : 'characters'
}

export type SaveNameOutcome =
  | { kind: 'saved'; displayName: string }
  | { kind: 'invalid'; problem: NameProblem }
  | { kind: 'rateLimited'; seconds: number }
  /** The session ended or must be renewed: the shell shows that, the form nothing. */
  | { kind: 'session' }
  | { kind: 'unexpected'; requestId?: string }

/** Saves the trimmed name, and what the person mostly does where that was asked with it; a name the client refuses is not sent. */
export async function saveDisplayName(client: Client, value: string, workArea: WorkArea | null = null): Promise<SaveNameOutcome> {
  const problem = nameProblem(value)
  if (problem) return { kind: 'invalid', problem }
  try {
    const answer = await client.call('me.update', { body: { displayName: value.trim(), ...(workArea ? { workArea } : {}) } })
    return { kind: 'saved', displayName: answer.displayName ?? value.trim() }
  } catch (error) {
    if (isHandledBySession(error)) return { kind: 'session' }
    const code = codeOf(error)
    if (code === 'validation_failed') return { kind: 'invalid', problem: 'characters' }
    if (code === 'rate_limited') return { kind: 'rateLimited', seconds: retryAfterOf(error, 60) }
    const requestId = requestIdOf(error)
    return requestId ? { kind: 'unexpected', requestId } : { kind: 'unexpected' }
  }
}
