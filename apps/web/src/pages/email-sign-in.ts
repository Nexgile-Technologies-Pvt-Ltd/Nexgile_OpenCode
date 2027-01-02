/**
 * The rules of the sign-in by email (ADR 0013), apart from the form so they are unit-tested.
 *
 * `GET /api/v1/auth/methods` says which sign-ins the deployment offers. `POST /api/v1/auth/email/start` sends a code of
 * 8 digits to the address (the same answer for every address) and `POST /api/v1/auth/email/verify` takes it; a first
 * sign-in makes the account, so the sign-up page uses the same two calls. The code works only in the browser that
 * asked (a cookie the page never sees), for 10 minutes and 5 tries.
 *
 * The email's button opens `/sign-in#code=<code>`: the code sits in the fragment, so it reaches no server log; the
 * page reads it, takes it out of the address bar and signs in.
 */
import { EMAIL_SIGN_IN_CODE_LENGTH, EMAIL_SIGN_IN_CODE_PATTERN, EMAIL_SIGN_IN_CODE_REASONS, EMAIL_SIGN_IN_REFUSALS, type EmailSignInCodeReason, type EmailSignInRefusal, type PlatformClient, type SignInMethods } from '@nexgile/platform-client'
import { codeOf, detailNumber, detailString, invalidFields, reasonOf, retryAfterOf, statusOf, unexpected, type Unexpected } from '../shell/errors'
import { pendingLink } from '../shell/invite-token'
import { pageLanguage } from '../languages/app-language'
import { offerLanguages } from '../languages/offered'
import { safeReturnTo } from '../shell/return-to'

type Client = Pick<PlatformClient, 'call'>

/** What the page offers when the deployment cannot be asked (an older platform-api): the account sign-in, as before. */
export const FALLBACK_METHODS: SignInMethods = { email: false, account: true }

export async function loadSignInMethods(client: Client): Promise<SignInMethods> {
  try {
    const methods = await client.call('auth.methods', {})
    offerLanguages(methods.languages === true)
    return methods
  } catch {
    return FALLBACK_METHODS
  }
}

/** A plausible email address before asking the server (it checks again). */
export function looksLikeEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()) && value.trim().length <= 254
}

/** What was typed or pasted as a code: its digits, at most 8 (`1234 5678` and `1234-5678` are the same code). */
export function cleanCode(value: string): string {
  return value.replace(/[^0-9]/g, '').slice(0, EMAIL_SIGN_IN_CODE_LENGTH)
}

export function isCompleteCode(code: string): boolean {
  return EMAIL_SIGN_IN_CODE_PATTERN.test(code)
}

/** The code of a `#code=…` fragment (the email's button), or null. */
export function codeFromHash(hash: string): string | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash
  if (!text) return null
  let code: string | null
  try {
    code = new URLSearchParams(text).get('code')
  } catch {
    return null
  }
  return code !== null && isCompleteCode(code) ? code : null
}

/** The code of this page load's fragment; the fragment then leaves the address bar and the history entry. */
export function takeCodeFromHash(win: Pick<Window, 'location' | 'history'> = window): string | null {
  const code = codeFromHash(win.location.hash)
  if (code) win.history.replaceState(win.history.state, '', `${win.location.pathname}${win.location.search}`)
  return code
}

function refusalOf(error: unknown): EmailSignInRefusal | null {
  const refusal = detailString(error, 'error')
  return refusal !== undefined && (EMAIL_SIGN_IN_REFUSALS as readonly string[]).includes(refusal) ? (refusal as EmailSignInRefusal) : null
}

export type StartOutcome =
  | { kind: 'sent'; email: string; expiresInSeconds: number }
  /** The address belongs to an organisation that signs in through its own provider (PLT-18): go there. */
  | { kind: 'sso'; url: string }
  | { kind: 'invalidEmail' }
  | { kind: 'refused'; error: EmailSignInRefusal }
  | { kind: 'rateLimited'; seconds: number }
  /** The email could not be sent (503): trying again shortly is right. */
  | { kind: 'sendFailed' }
  | Unexpected

/** PLT-03's sign-in start with the address as its hint: the server routes it to the organisation's provider. */
function ssoStartUrl(returnTo: string, email: string): string {
  return `/api/v1/auth/sign-in?${new URLSearchParams({ returnTo: safeReturnTo(returnTo), loginHint: email }).toString()}`
}

/** What an error of `auth.email.start` means for the form. */
export function startProblem(error: unknown): Exclude<StartOutcome, { kind: 'sent' } | { kind: 'sso' }> {
  const code = codeOf(error)
  if (code === 'validation_failed' && (invalidFields(error).includes('email') || statusOf(error) === 0)) return { kind: 'invalidEmail' }
  if (code === 'sign_in_refused') {
    const refusal = refusalOf(error)
    if (refusal) return { kind: 'refused', error: refusal }
  }
  if (code === 'rate_limited') return { kind: 'rateLimited', seconds: retryAfterOf(error, 900) }
  if (code === 'unavailable') return { kind: 'sendFailed' }
  return unexpected(error)
}

/** When this tab last went to a company's sign-in (a time, no address). */
const COMPANY_SIGN_IN_KEY = 'nexgile.web.companySignInAt'
/** Whoever is back on the sign-in page this soon did not get in there. */
const COMPANY_SIGN_IN_RETRY_MS = 10 * 60_000

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function tabStorage(): StorageLike | null {
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}

/**
 * Whether this tab went to a company's sign-in a moment ago, and that it does now. The second time the form offers the
 * code as well: with a broken identity provider an owner has no other way in (the break-glass of PLT-18), and most
 * deployments have no account server beside the sign-in by email.
 */
export function companySignInAgain(store: StorageLike | null = tabStorage(), now = Date.now()): boolean {
  try {
    const before = Number(store?.getItem(COMPANY_SIGN_IN_KEY) ?? Number.NaN)
    store?.setItem(COMPANY_SIGN_IN_KEY, String(now))
    return before <= now && now - before < COMPANY_SIGN_IN_RETRY_MS
  } catch {
    return false
  }
}

/**
 * The address that this tab's code went to, until the code is over, and the page that asked for it. Whoever looks the code
 * up in the mail app of a phone often comes back to a tab that the phone has thrown away and loads again: without this it
 * began at the email again, and the next code threw the first one away.
 */
const CODE_SENT_KEY = 'nexgile.web.signInCodeSent'

export interface CodeSent {
  email: string
  /** How long the code still works. */
  minutes: number
}

const minutesOf = (ms: number): number => Math.max(1, Math.ceil(ms / 60_000))
/** A page for another sign-in (`returnTo`, `again`) does not go on with this code. */
const thisPage = (): string => `${window.location.pathname}${window.location.search}`

export function keepCodeSent(email: string, seconds: number, store: StorageLike | null = tabStorage(), at = thisPage(), now = Date.now()): CodeSent {
  try {
    store?.setItem(CODE_SENT_KEY, JSON.stringify({ email, at, until: now + seconds * 1_000 }))
  } catch {
    // a browser that keeps nothing: after a reload the page begins at the email
  }
  return { email, minutes: minutesOf(seconds * 1_000) }
}

export function forgetCodeSent(store: StorageLike | null = tabStorage()): void {
  try {
    store?.removeItem(CODE_SENT_KEY)
  } catch {
    // nothing was kept there
  }
}

export function codeSentBefore(store: StorageLike | null = tabStorage(), at = thisPage(), now = Date.now()): CodeSent | null {
  try {
    const kept = JSON.parse(store?.getItem(CODE_SENT_KEY) ?? 'null') as { email?: unknown; at?: unknown; until?: unknown } | null
    if (typeof kept?.email !== 'string' || !looksLikeEmail(kept.email) || kept.at !== at || typeof kept.until !== 'number') return null
    // the longest that a code lasts: a clock that was set back does not make it longer
    const left = kept.until - now
    return left > 0 && left <= 60 * 60_000 ? { email: kept.email, minutes: minutesOf(left) } : null
  } catch {
    return null
  }
}

/** The part of an address after the `@`, as people write it. */
export function domainOf(email: string): string {
  return email.trim().slice(email.trim().lastIndexOf('@') + 1).toLowerCase()
}

export type CompanyOutcome =
  | { kind: 'sso'; url: string }
  /** No organisation signs in the addresses of this domain itself. */
  | { kind: 'none' }
  | { kind: 'rateLimited'; seconds: number }
  | Unexpected

/** Whether the address belongs to an organisation with its own sign-in, for "Use company single sign-on". */
export async function findCompanySignIn(client: Client, email: string, returnTo: string): Promise<CompanyOutcome> {
  const address = email.trim()
  try {
    const { method } = await client.call('sso.auth.discover', { body: { email: address } })
    return method === 'sso' ? { kind: 'sso', url: ssoStartUrl(returnTo, address) } : { kind: 'none' }
  } catch (error) {
    return codeOf(error) === 'rate_limited' ? { kind: 'rateLimited', seconds: retryAfterOf(error, 60) } : unexpected(error)
  }
}

/**
 * Asks for a code for `email`. An address of an organisation that signs in through its own identity provider goes
 * there instead (discovery never names the organisation, and a discovery that fails sends the code), unless the person
 * asked for the code (`byCode`). Whoever comes from the link of an invitation or of a handed-over step names it (`link`): the
 * server then counts them apart from strangers, so that a company can sign in from one address (one-address.ts).
 */
export async function startEmailSignIn(client: Client, email: string, returnTo: string, { byCode = false, link = pendingLink() }: { byCode?: boolean; link?: string | null } = {}): Promise<StartOutcome> {
  const address = email.trim()
  const back = safeReturnTo(returnTo)
  try {
    if (!byCode && (await client.call('sso.auth.discover', { body: { email: address } })).method === 'sso') return { kind: 'sso', url: ssoStartUrl(back, address) }
  } catch {
    // discovery is a courtesy: the organisation's routes ask for its own sign-in anyway (`sso_required`)
  }
  try {
    const answer = await client.call('auth.email.start', { body: { email: address, ...(back === '/' ? {} : { returnTo: back }), ...(link ? { link } : {}), ...pageLanguage() } })
    return { kind: 'sent', email: address, expiresInSeconds: answer.expiresInSeconds }
  } catch (error) {
    return startProblem(error)
  }
}

export type VerifyOutcome =
  | { kind: 'signedIn'; returnTo: string }
  /** The code was not taken; `attemptsLeft` comes with `wrong`. */
  | { kind: 'code'; reason: EmailSignInCodeReason; attemptsLeft?: number }
  | { kind: 'refused'; error: EmailSignInRefusal }
  | { kind: 'rateLimited'; seconds: number }
  | Unexpected

/** What an error of `auth.email.verify` means for the form. */
export function verifyProblem(error: unknown): Exclude<VerifyOutcome, { kind: 'signedIn' }> {
  const code = codeOf(error)
  if (code === 'sign_in_code_invalid') {
    const reason = reasonOf(error)
    const known = reason !== undefined && (EMAIL_SIGN_IN_CODE_REASONS as readonly string[]).includes(reason) ? (reason as EmailSignInCodeReason) : 'wrong'
    const attemptsLeft = detailNumber(error, 'attemptsLeft')
    return known === 'wrong' && attemptsLeft !== undefined ? { kind: 'code', reason: known, attemptsLeft } : { kind: 'code', reason: known }
  }
  // The client checks the body before sending it: a code that is not 8 digits never reaches the server
  if (code === 'validation_failed') return { kind: 'code', reason: 'wrong' }
  if (code === 'sign_in_refused') {
    const refusal = refusalOf(error)
    if (refusal) return { kind: 'refused', error: refusal }
  }
  if (code === 'rate_limited') return { kind: 'rateLimited', seconds: retryAfterOf(error, 600) }
  return unexpected(error)
}

/** Signs in with the code; the answer's `returnTo` is the page the sign-in was started for. */
export async function verifyEmailCode(client: Client, code: string): Promise<VerifyOutcome> {
  try {
    const answer = await client.call('auth.email.verify', { body: { code } })
    return { kind: 'signedIn', returnTo: safeReturnTo(answer.returnTo) }
  } catch (error) {
    return verifyProblem(error)
  }
}

/** The message of a code that was not taken. */
export function codeProblemKey(reason: EmailSignInCodeReason, attemptsLeft: number | undefined): { key: string; count?: number } {
  if (reason === 'wrong') return attemptsLeft !== undefined && attemptsLeft > 0 ? { key: 'web.signIn.code.error.wrongLeft', count: attemptsLeft } : { key: 'web.signIn.code.error.wrong' }
  if (reason === 'expired') return { key: 'web.signIn.code.error.expired' }
  if (reason === 'attempts') return { key: 'web.signIn.code.error.attempts' }
  return { key: 'web.signIn.code.error.no_request' }
}

/** `/sign-in?error=<refusal>` for `returnTo`: the page shows the refusal's message (and the waitlist form for `not_in_beta`). */
export function refusalPath(error: EmailSignInRefusal, returnTo: string): string {
  const query = new URLSearchParams({ error })
  const back = safeReturnTo(returnTo)
  if (back !== '/') query.set('returnTo', back)
  return `/sign-in?${query.toString()}`
}
