/**
 * What one network address may do at the sign-in.
 *
 * Everybody in an office comes from one address, and so do the people of a company that sends its traffic through a proxy
 * or a VPN. On the first morning three hundred of them sign in from it. So the limits per address, which stop somebody who
 * makes accounts or sends codes in bulk, are for people nobody waits for. Whom an organisation here waits for (its
 * confirmed domain, an invitation, a step of its setup) counts on its own, against a bound that only a flood reaches: how
 * many of them there are is bounded by who has the mailbox, and by the organisation's seats.
 *
 * A person is waited for only where that says nothing to a stranger: once the address is confirmed (a new account), or for
 * the code before it, by a confirmed domain, or by the token of the link that the person holds.
 */
import type { Tx } from '@nexgile/db'
import type { SignInError } from '@nexgile/platform-client'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { isExpectedIn } from '../company/store.ts'
import { isPublicEmailDomain } from '../sso/public-email-domains.ts'
import { networkOf } from '../../http/middleware/client-ip.ts'

/**
 * OPS-13: new accounts one address may make in an hour (the bound is 10 an hour or stricter) of people nobody waits for.
 * Counted only when a first sign-in is about to make one; past it the sign-in ends with `signup_limited`.
 */
export const ACCOUNTS_PER_IP_HOUR = 10
/** The same of people whom an organisation here waits for. */
export const EXPECTED_ACCOUNTS_PER_IP_HOUR = 2_000

/**
 * What stops everybody behind one address for ten minutes is kept for what looks like an attack: a sign-in code whose five
 * tries were all wrong, and a callback that no sign-in of this browser began or whose answer was forged. A typing mistake, a
 * code that ran out, a cancelled sign-in or a person who may not come in locks nobody else out.
 */
export const FAILED_CALLBACK_LIMIT = 30
export const EXHAUSTED_CODES_LIMIT = 10
export const FAILED_CALLBACK_WINDOW_SECONDS = 600
const NO_ATTACK: readonly SignInError[] = ['provider_unavailable', 'not_in_beta', 'signup_closed', 'signup_limited', 'seats_full', 'denied', 'account_exists', 'user_disabled', 'account_suspended', 'domain_not_allowed', 'attribute_missing']
export const looksLikeAttack = (error: SignInError): boolean => !NO_ATTACK.includes(error)

/**
 * Sign-in requests of one address in a minute, on every route of the sign-in: a guard against a flood, before anything is
 * read. What a stranger may do in that time is counted by the routes themselves (`STARTS_PER_IP_MINUTE` and above).
 */
export const SIGN_IN_ROUTE_LIMIT = { key: 'ip', limit: 300, windowSeconds: 60 } as const
/** Sign-ins that one address begins in a minute, for people nobody waits for (OPS-13: 20 a minute or stricter). */
export const STARTS_PER_IP_MINUTE = 20

/** Requests that take the token of an invitation or a handed-over step: a signed-in person makes them, and nobody guesses 32 random bytes. */
export const LINK_USE_LIMITS = [
  { key: 'user', limit: 20, windowSeconds: 600 },
  { key: 'ip', limit: 2_000, windowSeconds: 600 },
] as const

/** Requests of one address that ask who sent a link, without a session: a company opens many from one address, and nobody guesses 32 random bytes. */
export const LINK_SENDER_LIMIT = { key: 'ip', limit: 60, windowSeconds: 60 } as const

type Deps = Pick<AppDeps, 'db' | 'rateLimitStore' | 'metrics' | 'now'>

/** The domain of a normalised address when it can belong to a company: not the one of a public mail provider. */
export function companyDomain(email: string): string | null {
  const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase()
  return domain && !isPublicEmailDomain(domain) ? domain : null
}

/**
 * `mayCreateAccount` of a sign-in: whether this network address may make one more account. `person` is their confirmed
 * email address, null without one, or `byCompany` when the identity provider of an organisation let them in.
 */
export function mayCreateAccount(deps: Deps, ctx: RequestContext, person: string | null | 'byCompany'): (tx: Tx) => Promise<boolean> {
  return async (tx) => {
    const expected = person === 'byCompany' || (person !== null && (await isExpectedIn(tx, { email: person, domain: companyDomain(person) }, new Date(deps.now()))))
    const quota = expected
      ? await deps.rateLimitStore.hit(`auth.accounts.expected:${networkOf(ctx.clientIp)}`, EXPECTED_ACCOUNTS_PER_IP_HOUR, 3600)
      : await deps.rateLimitStore.hit(`auth.accounts:${networkOf(ctx.clientIp)}`, ACCOUNTS_PER_IP_HOUR, 3600)
    if (!quota.allowed) {
      deps.metrics.rateLimitRefusals.inc({ route: 'auth.accounts' })
      ctx.log.warn('New accounts from this address are over their limit', { event: 'rate_limited', reason: expected ? 'auth.accounts.expected' : 'auth.accounts' })
    }
    return quota.allowed
  }
}
