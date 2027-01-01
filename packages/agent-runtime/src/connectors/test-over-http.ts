/**
 * The test of a connection over HTTP (CNX-1, #2009). First somebody knocks without a sign-in: that shows the way there and the certificate, and what the
 * system says to a stranger. Then the same with the sign-in. Only when a stranger is refused and the account is not, the secret is proven.
 */
import { type ConnectionTest, notTested, type OldOne, type Said, saidNo, saidYes, SYSTEM_AWAY, TestSheet, withOldOne } from '../contracts/index.ts'
import type { Fetch } from '../http/index.ts'
import type { OldSecret } from '../secrets/index.ts'
import { CallFailure, networkFailure, NO_PERSON_ACCESS, notLetOut, proxyRefused, SIGN_IN_NEEDED } from './failure.ts'
import { type Trust, trustFailure, trusting } from './http/sign-ins/certificate.ts'

/** For one of the two looks. Somebody waits in front of the page. */
export const TEST_MS = 15_000
const KNOCK_MS = 10_000

/** What the system says to somebody without a sign-in. `status: null`: the line broke, which a system does that wants a certificate first. */
export interface Door {
  status: number | null
}

export interface Found {
  signIn: Said
  canRead: Said
  version?: string | null
  warnings?: string[]
}

/** Which of two secrets is tried, and always that one alone. */
export type Uses = 'new' | 'old'

/** What the test of one kind of connection adds. */
export interface OverHttp {
  /** `the system "ledger"`, for the middle of a sentence. */
  system: string
  /** What is asked for without a sign-in. */
  address: string
  fetch: Fetch
  ca?: string
  /** The hosts that `ca` can speak for, where that is not simply the one of the address. None: this connection takes no `ca`. */
  trusted_at?: readonly string[]
  /** The Runtime shows a certificate on the line. */
  shows?: boolean
  /** Each person signs in with an account of their own, and nobody has said for whom the test is. */
  lacksPerson?: boolean
  look(uses: Uses, door: Door): Promise<Found>
  /** Null: no other secret goes on beside the new one. */
  old(): Promise<{ until: Date | null } | null>
}

/** These say that the system, or the service that gives access to it, does not take the secret, or that there is none. */
const NO_TO_THE_SIGN_IN = new Set([SIGN_IN_NEEDED, 'no_login', 'no_secret', 'bad_secret', 'sign_in_not_possible'])
/** These say how the way there is. */
const NO_WAY_THERE = new Set(['not_reachable', 'proxy_refused', 'host_refused', SYSTEM_AWAY, 'timeout'])

export async function testOverHttp({ system, address, fetch, ca, trusted_at, shows = false, lacksPerson = false, look, old }: OverHttp, signal?: AbortSignal): Promise<ConnectionTest> {
  const sheet = new TestSheet()
  sheet.set('no_write', notTested('What an agent may change is said by its release: the actions it has, their limits, and who agrees. A test changes nothing.'))
  const begin = performance.now()
  const knocked = await knock(address, { fetch: trusting(fetch, { url: address, ca, trusted_at }), system, trust: { ca, trusted_at }, signal })
  const ms = Math.max(1, Math.round(performance.now() - begin))
  const answers = saidYes(`The server answers in ${ms} ms.`, { ms })
  if (knocked instanceof CallFailure && knocked.code === 'not_trusted') {
    sheet.set('reached', answers)
    sheet.set('certificate', saidNo(knocked))
    return sheet.result()
  }
  // a system that wants to see a certificate breaks the line of a stranger, and only the certificate itself shows more
  if (knocked instanceof CallFailure && !(shows && knocked.code === 'connection_lost')) {
    sheet.set('reached', saidNo(knocked))
    return sheet.result()
  }
  sheet.set('reached', answers)
  sheet.set('certificate', address.startsWith('https:') ? saidYes('The certificate is right.') : notTested('The connection is not encrypted, so there is no certificate.'))

  const door: Door = { status: knocked instanceof CallFailure ? null : knocked }
  const { signIn, canRead, version, warnings } = lacksPerson ? aboutSignIn({ code: NO_PERSON_ACCESS, message: '' })! : await look('new', door)
  if (canRead.state === 'no' && NO_WAY_THERE.has(canRead.code!)) sheet.set('reached', { ...canRead, state: 'no' })
  sheet.set('can_read', canRead)
  let before: OldOne | null = null
  if (signIn.state === 'no') {
    const other = await old()
    if (other) before = { works: (await look('old', door)).signIn.state !== 'no', until: other.until }
  }
  sheet.set('sign_in', before ? withOldOne(signIn, before) : signIn)
  return sheet.result({ version, warnings, old: before })
}

/** The status of the answer, whatever it is: everything that answers is there. */
async function knock(address: string, { fetch, system, trust, signal }: { fetch: Fetch; system: string; trust: Omit<Trust, 'url'>; signal: AbortSignal | undefined }): Promise<number | CallFailure> {
  const time = AbortSignal.timeout(KNOCK_MS)
  try {
    const response = await fetch(address, { method: 'GET', redirect: 'manual', keepalive: false, headers: { accept: '*/*', 'user-agent': 'Nexgile-Agents' }, signal: signal ? AbortSignal.any([signal, time]) : time })
    await response.body?.cancel()
    return notLetOut(response, system) ?? (response.status === 407 ? proxyRefused(response.headers, system) : response.status)
  } catch (error) {
    signal?.throwIfAborted()
    if (time.aborted) return new CallFailure('not_known', 'timeout', `${system} did not answer within ${KNOCK_MS / 1000} seconds.`, true)
    return trustFailure(networkFailure(error, system), trust)
  }
}

type Failure = Pick<CallFailure, 'code' | 'message'>

/** What stands in the place of a rejection that says why a connection cannot be used. */
export async function orFailure<T>(asked: Promise<T>): Promise<T | CallFailure> {
  try {
    return await asked
  } catch (error) {
    if (error instanceof CallFailure) return error
    throw error
  }
}

/** The secret that goes on beside the new one, or null. */
export async function oldOf(asked: Promise<{ old?: OldSecret | null } | null>): Promise<{ until: Date | null } | null> {
  const found = await orFailure(asked)
  return found instanceof CallFailure || !found?.old ? null : { until: found.old.until ?? null }
}

/** What a failure of the look says when it is about the sign-in, whatever the kind of the connection. Null: it is about something else. */
export function aboutSignIn(failure: Failure): Found | null {
  const canRead = notTested('Can it read? Not tested yet.')
  if (failure.code === NO_PERSON_ACCESS) return { signIn: notTested('Each person signs in here with an account of their own. Connect yours under "My connections", and test it again.', failure.code), canRead }
  return NO_TO_THE_SIGN_IN.has(failure.code) ? { signIn: saidNo(failure), canRead } : null
}

/**
 * What an answer other than a no to the sign-in says about it. A stranger who gets the same shows that nobody looked at the secret. `isIn`: the answer was a
 * good one. `more`: what somebody can do to find out.
 */
export function signInAt(door: Door, { isIn, more = '' }: { isIn: boolean; more?: string }): Said {
  if (door.status === null || door.status === 401 || (door.status === 403 && isIn)) return saidYes('The server takes the account.')
  if (door.status === 403) return notTested(`The server refuses the account and a stranger in the same way, so nobody knows whether the secret is right.${more}`, NOT_PROVEN)
  return notTested(`The server answers a stranger, too, so nobody knows whether the secret is right.${more}`, NOT_PROVEN)
}
/** The system answers, and its answer says nothing about the secret. */
export const NOT_PROVEN = 'not_proven'
