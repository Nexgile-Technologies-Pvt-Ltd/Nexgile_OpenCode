/**
 * The way through the company's sign-in service and back. What a sign-in has to remember (its state, its nonce, the secret of PKCE and
 * where the person wanted to go) lies encrypted in a cookie of the browser that began it: so any program of the installation can end what
 * another one began, and a link that somebody sends to a person signs them in nowhere.
 */
import { createHash, randomBytes } from 'node:crypto'
import { addSignIn, endSignIn, findSignIn, putPerson, setGroupRoles, sha256 } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { route, type RouteContext } from '../http/routes.ts'
import { errorWords } from '../log.ts'
import type { Settings } from '../settings.ts'
import { refreshPlace } from '../sign-in/checks.ts'
import { signInPage, type PageKind } from '../sign-in/pages.ts'
import { rolesFromSettings } from '../sign-in/roles.ts'
import { open, seal } from '../sign-in/sealed.ts'
import { ServiceDown, SignInRefused, type Identity } from '../sign-in/service.ts'
import { cookie, cookieName, cookiesFrom, newSessionToken, readCookie } from '../sign-in/session.ts'

/** How long somebody may take at the page of the sign-in service. */
export const ATTEMPT_MS = 15 * 60_000
/** Without a refresh token nobody can be asked for again, so the session is as long as a lost group may count. */
export const SHORT_SESSION_MS = 14 * 60_000
/** More attempts than this in one browser are given up: a page that sends it here again and again would fill its cookies. */
const MOST_ATTEMPTS = 5
const PLACE = 'sign-in attempt'

const Attempt = z.object({ state: z.string(), nonce: z.string(), verifier: z.string(), to: z.string(), at: z.number() })
type Attempt = z.output<typeof Attempt>

const random = (): string => randomBytes(32).toString('base64url')
/** Each attempt has a cookie of its own, so that two tabs can sign in at the same time. */
const attemptCookie = (address: Settings['address'], state: string): string => `${attemptCookies(address)}${state.slice(0, 12)}`
const attemptCookies = (address: Settings['address']): string => `${cookieName(address)}-try-`

/** `to` as a path below this Runtime, or its first page: nobody is sent to another site after the sign-in. */
export function pathAfterSignIn({ origin, path }: Settings['address'], to: string | undefined): string {
  const home = `${path}/`
  if (!to || !to.startsWith('/') || to.length > 2000) return home
  const url = URL.parse(`${origin}${path}${to}`)
  // two slashes at the start would be the name of another host
  return url && url.origin === origin && url.pathname.startsWith(home) && !url.pathname.startsWith('//') ? `${url.pathname}${url.search}${url.hash}` : home
}

type Context = Pick<RouteContext, 'runtime' | 'request' | 'requestId'>

const redirect = (to: string, cookies: string[]): Response => {
  const headers = new Headers({ location: to })
  for (const line of cookies) headers.append('set-cookie', line)
  return new Response(null, { status: 302, headers })
}

function page(kind: PageKind, { runtime, request, requestId }: Context, to: string, cookies: string[] = []): Response {
  const { address } = runtime.settings
  const wanted = to.slice(address.path.length)
  const headers = new Headers()
  for (const line of cookies) headers.append('set-cookie', line)
  return signInPage(kind, { request, requestId, again: `${address.path}/sign-in${wanted === '/' ? '' : `?to=${encodeURIComponent(wanted)}`}`, headers })
}

/** The page for what went wrong at the service, with a line in the log that says more. */
function pageForError(err: unknown, ctx: Context, to: string, cookies: string[] = []): Response {
  if (!(err instanceof ServiceDown) && !(err instanceof SignInRefused)) throw err
  const kind = err instanceof ServiceDown ? 'down' : err.code === 'denied' ? 'denied' : err.code === 'ended' ? 'ended' : 'wrong'
  // our own message: it says what does not fit, and has no token and no text of the service in it
  ctx.runtime.log.warn('sign_in_failed', { request: ctx.requestId, kind, reason: err.message, ...(err.cause ? errorWords(err.cause) : {}) })
  return page(kind, ctx, to, cookies)
}

/** Makes the person, their roles and their session, and gives its cookie. `issuer` is who knows them. Null: the person was turned off here. */
export async function beginSession({ runtime, request }: Context, issuer: string, person: Identity, lasts: number): Promise<string | null> {
  const { settings, store, clock, log } = runtime
  const at = clock.now()
  const id = Bun.randomUUIDv7()
  const token = newSessionToken()
  const before = readCookie(request, cookieName(settings.address))
  const found = await store.asAdministrator(async (tx) => {
    const row = await putPerson(tx, { id: Bun.randomUUIDv7(), issuer, subject: person.subject, email: person.email, name: person.name, at })
    if (row.deactivatedAt) return null
    // the browser forgets its old session now, so that one ends
    const old = before === null ? null : await findSignIn(tx, sha256(before), at)
    if (old) await endSignIn(tx, old.id, at)
    await setGroupRoles(tx, row.id, rolesFromSettings(settings.areas, person), at)
    const refreshToken = person.refreshToken === null ? null : seal(settings.encryptionKeys, refreshPlace(id), person.refreshToken)
    await addSignIn(tx, { id, personId: row.id, tokenHash: sha256(token), groups: person.groups, refreshToken, at, endsAt: new Date(at.getTime() + lasts) })
    return row
  }, 'sign_in')
  if (!found) return null
  if (person.groupsLeftOut) log.warn('groups_left_out', { person: found.id })
  log.info('signed_in', { person: found.id, signIn: id, canBeAskedAgain: person.refreshToken !== null })
  return cookie(settings.address, cookieName(settings.address), token, Math.floor(lasts / 1000))
}

export const signInRoutes = [
  route({
    id: 'sign_in.begin',
    method: 'GET',
    path: '/sign-in',
    who: { kind: 'anyone', why: 'it sends the browser to the sign-in service and does nothing else' },
    summary: 'Sends the browser to the sign-in service. `to` is the page to come back to, a path below this Runtime.',
    query: z.object({ to: z.string().max(2000).optional() }),
    answer: { own: 'The way to the sign-in service (302), or a page that says why nobody can sign in' },
    handle: async (ctx) => {
      const { settings, clock, signIn } = ctx.runtime
      const { address, encryptionKeys } = settings
      if (!signIn) return redirect(`${address.path}/sign-in/development${ctx.query.to === undefined ? '' : `?to=${encodeURIComponent(ctx.query.to)}`}`, [])
      const attempt: Attempt = { state: random(), nonce: random(), verifier: random(), to: pathAfterSignIn(address, ctx.query.to), at: clock.now().getTime() }
      let url: string
      try {
        url = await signIn.service.begin({ state: attempt.state, nonce: attempt.nonce, challenge: createHash('sha256').update(attempt.verifier).digest('base64url') })
      } catch (err) {
        return pageForError(err, ctx, attempt.to)
      }
      const value = Buffer.from(seal(encryptionKeys, PLACE, JSON.stringify(attempt))).toString('base64url')
      const old = cookiesFrom(ctx.request, attemptCookies(address))
      const givenUp = old.length < MOST_ATTEMPTS ? [] : old.map((name) => cookie(address, name, '', 0))
      return redirect(url, [...givenUp, cookie(address, attemptCookie(address, attempt.state), value, ATTEMPT_MS / 1000)])
    },
  }),
  route({
    id: 'sign_in.complete',
    method: 'GET',
    path: '/sign-in/callback',
    who: { kind: 'anyone', why: 'it takes only what the sign-in service gave to the same browser that began the sign-in' },
    summary: 'Where the sign-in service sends the browser back to. Register this address there.',
    query: z.object({ state: z.string().max(200).optional(), code: z.string().max(10_000).optional(), error: z.string().max(200).optional() }),
    answer: { own: 'The way to the page that the person wanted (302), or a page that says why they are not signed in' },
    handle: async (ctx) => {
      const { settings, clock, signIn } = ctx.runtime
      const { address, encryptionKeys } = settings
      const { state = '', code, error } = ctx.query
      const home = pathAfterSignIn(address, undefined)
      const name = attemptCookie(address, state)
      const kept = /^[A-Za-z0-9_-]{43}$/.test(state) ? readCookie(ctx.request, name) : null
      const text = kept === null ? null : open(encryptionKeys, PLACE, Buffer.from(kept, 'base64url'))
      const attempt = text === null ? null : Attempt.parse(JSON.parse(text))
      const over = [cookie(address, name, '', 0)]
      if (!signIn || !settings.signIn || !attempt || attempt.state !== state || clock.now().getTime() - attempt.at > ATTEMPT_MS) return page('ended', ctx, attempt?.to ?? home, kept === null ? [] : over)
      try {
        if (error !== undefined || code === undefined) {
          if (error === 'temporarily_unavailable' || error === 'server_error') throw new ServiceDown('The sign-in service sent the browser back and says that it cannot answer now.')
          // a wrong scope or client is a mistake of the settings; everything else is a no to this person
          throw error === 'invalid_scope' || error === 'unauthorized_client' || error === 'invalid_request' || error === 'unsupported_response_type'
            ? new SignInRefused('wrong_client', `The sign-in service refuses the request of this Runtime (${error}).`)
            : new SignInRefused('denied', 'The sign-in service sent the browser back without a sign-in.')
        }
        const person = await signIn.service.complete({ code, verifier: attempt.verifier, nonce: attempt.nonce })
        const session = await beginSession(ctx, settings.signIn.issuer, person, person.refreshToken === null ? SHORT_SESSION_MS : settings.signIn.sessionHours * 3_600_000)
        return session === null ? page('off', ctx, attempt.to, over) : redirect(attempt.to, [session, ...over])
      } catch (err) {
        return pageForError(err, ctx, attempt.to, over)
      }
    },
  }),
  route({
    id: 'sign_in.end',
    method: 'POST',
    path: '/sign-out',
    who: { kind: 'signed_in', people: true },
    summary: 'Ends the session of this browser at once. The session at the sign-in service goes on.',
    answer: { own: 'Nothing (204); the cookie of the session is gone' },
    handle: async ({ runtime, caller }) => {
      if (caller.kind !== 'person') throw new Error('Only people come here')
      await runtime.store.asAdministrator((tx) => endSignIn(tx, caller.signInId, runtime.clock.now()), 'sign_out')
      runtime.log.info('signed_out', { person: caller.id, signIn: caller.signInId })
      const { address } = runtime.settings
      return new Response(null, { status: 204, headers: { 'set-cookie': cookie(address, cookieName(address), '', 0) } })
    },
  }),
]
