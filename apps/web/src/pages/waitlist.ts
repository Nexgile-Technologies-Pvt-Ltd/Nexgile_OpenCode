/**
 * The beta waitlist form's rules (OPS-16 step 5), apart from the form so they are unit-tested.
 *
 * `POST /api/v1/waitlist` (`waitlist.join`, public) answers 202 `{ status: 'received' }` whether
 * the address is new or already listed, so the form says the same thanks for both. The client
 * checks the body against the route's schema before sending it (an email of at most 254
 * characters, name and company at most 200, the use case at most 2,000), so a field the server
 * would refuse is named without a request; a 400 from the server is read the same way. 429 waits;
 * anything else is `web.common.unexpected` with the request id.
 */
import { WAITLIST_LIMITS, type PlatformClient, type WaitlistEntryInput } from '@nexgile/platform-client'
import { codeOf, invalidFields, requestIdOf, retryAfterOf } from '../shell/errors'

export const WAITLIST_FIELDS = ['email', 'name', 'company', 'useCase'] as const
export type WaitlistField = (typeof WAITLIST_FIELDS)[number]

export type WaitlistInput = Record<WaitlistField, string>

export type WaitlistOutcome =
  | { kind: 'received' }
  | { kind: 'invalid'; fields: WaitlistField[] }
  | { kind: 'rateLimited'; seconds: number }
  | { kind: 'unexpected'; requestId?: string }

/** The body: every value trimmed, the optional fields left out when empty. */
export function waitlistBody(input: WaitlistInput): WaitlistEntryInput {
  const body: WaitlistEntryInput = { email: input.email.trim() }
  for (const field of ['name', 'company', 'useCase'] as const) {
    const value = input[field].trim()
    if (value) body[field] = value
  }
  return body
}

/** The longest value each field takes (the route schema's limits). */
export function maxLengthOf(field: WaitlistField): number {
  return WAITLIST_LIMITS[field]
}

/** What an error of `waitlist.join` means for the form. */
export function waitlistProblem(error: unknown): Exclude<WaitlistOutcome, { kind: 'received' }> {
  const code = codeOf(error)
  if (code === 'validation_failed') {
    const named = invalidFields(error).filter((f): f is WaitlistField => (WAITLIST_FIELDS as readonly string[]).includes(f))
    return { kind: 'invalid', fields: named.length > 0 ? [...new Set(named)] : ['email'] }
  }
  if (code === 'rate_limited') return { kind: 'rateLimited', seconds: retryAfterOf(error, 3600) }
  const requestId = requestIdOf(error)
  return requestId ? { kind: 'unexpected', requestId } : { kind: 'unexpected' }
}

/** Sends the form once. */
export async function joinWaitlist(client: Pick<PlatformClient, 'call'>, input: WaitlistInput): Promise<WaitlistOutcome> {
  try {
    await client.call('waitlist.join', { body: waitlistBody(input) })
    return { kind: 'received' }
  } catch (error) {
    return waitlistProblem(error)
  }
}

/** The message under an invalid field. */
export function fieldErrorKey(field: WaitlistField): string {
  return field === 'email' ? 'web.waitlist.error.email' : 'web.waitlist.error.tooLong'
}
