/**
 * The way through another service and back. What it has to remember (its state, the secret of PKCE and where the person wanted to go) lies
 * encrypted in a cookie of the browser that began it: so any program of the installation can end what another one began, and a link that
 * somebody sends to a person does nothing for them.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { z } from 'zod'
import type { RouteContext } from '../http/routes.ts'
import type { Settings } from '../settings.ts'
import { open, seal } from './sealed.ts'
import { cookie, cookieName, cookiesFrom, readCookie } from './session.ts'

/** How long somebody may take at the page of the other service. */
export const ATTEMPT_MS = 15 * 60_000
/** So long the browser knows where the person wanted to go. Whoever comes back too late has to begin again, and still gets there. */
const KEPT_SECONDS = 24 * 60 * 60
/**
 * With more signs than this in one browser, the oldest attempts are given up: a page that sends it here again and again would fill its
 * cookies. nginx refuses a request with 8,192 signs of them, and there are two kinds of attempts and the session.
 */
const MOST_SIGNS = 3500
/** A longer address stays behind without its question, such as the search of a list. */
const LONGEST_WAY = 2000

export type Context = Pick<RouteContext, 'runtime' | 'request' | 'requestId'>

export const random = (): string => randomBytes(32).toString('base64url')
/** What the service gets of the secret of PKCE (RFC 7636). */
export const challengeOf = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url')

export const redirect = (to: string, cookies: string[], status: 302 | 303 = 302): Response => {
  const headers = new Headers({ location: to })
  for (const line of cookies) headers.append('set-cookie', line)
  return new Response(null, { status, headers })
}

/** `to` as a path below this Runtime, or its first page: nobody is sent to another site after it. */
export function pathAfter({ origin, path }: Settings['address'], to: string | undefined): string {
  const home = `${path}/`
  const url = to?.startsWith('/') ? URL.parse(`${origin}${path}${to}`) : null
  // two slashes at the start would be the name of another host
  if (!url || url.origin !== origin || !url.pathname.startsWith(home) || url.pathname.startsWith('//')) return home
  // as the browser writes it: a letter of another script has nine signs there
  return [`${url.pathname}${url.search}${url.hash}`, url.pathname].find((way) => way.length <= LONGEST_WAY) ?? home
}

export class Attempts<T extends { state: string; at: number }> {
  /** `place` says what is encrypted: an attempt of one kind does not open as another. */
  constructor(
    private readonly kind: { cookie: string; place: string },
    private readonly schema: z.ZodType<T>,
  ) {}

  /** The cookies that remember it. Each attempt has one of its own, so that two tabs can do it at the same time. */
  keep({ runtime: { settings }, request }: Context, attempt: T): string[] {
    const { address, encryptionKeys } = settings
    const value = Buffer.from(seal(encryptionKeys, this.kind.place, JSON.stringify(attempt))).toString('base64url')
    // a browser sends the oldest first
    const old = cookiesFrom(request, this.start(address))
    const givenUp: string[] = []
    while (old.length > 0 && old.reduce((sum, { signs }) => sum + signs, value.length) > MOST_SIGNS) givenUp.push(cookie(address, old.shift()!.name, '', 0))
    return [...givenUp, cookie(address, this.nameOf(address, attempt.state), value, KEPT_SECONDS)]
  }

  /** What was kept for the state that came back, and the cookies that forget it. `isOver`: it is not of this browser, or too old. */
  take({ runtime: { settings, clock }, request }: Context, state: string): { attempt: T | null; isOver: boolean; cookies: string[] } {
    const { address, encryptionKeys } = settings
    const name = this.nameOf(address, state)
    const kept = /^[A-Za-z0-9_-]{43}$/.test(state) ? readCookie(request, name) : null
    if (kept === null) return { attempt: null, isOver: true, cookies: [] }
    const text = open(encryptionKeys, this.kind.place, Buffer.from(kept, 'base64url'))
    const attempt = text === null ? null : this.schema.parse(JSON.parse(text))
    return { attempt, isOver: !attempt || attempt.state !== state || clock.now().getTime() - attempt.at > ATTEMPT_MS, cookies: [cookie(address, name, '', 0)] }
  }

  private start(address: Settings['address']): string {
    return `${cookieName(address)}-${this.kind.cookie}-`
  }

  private nameOf(address: Settings['address'], state: string): string {
    return `${this.start(address)}${state.slice(0, 12)}`
  }
}
