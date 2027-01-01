/** The way through the company's sign-in service and back (`src/sign-in/attempts.ts`), and the end of a session. */
import { addSignIn, endSignIn, findSignIn, putPerson, sha256 } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { route } from '../http/routes.ts'
import { errorWords } from '../log.ts'
import { Attempts, challengeOf, type Context, pathAfter, random, redirect } from '../sign-in/attempts.ts'
import { refreshPlace } from '../sign-in/checks.ts'
import { findFormerPerson } from '../sign-in/former.ts'
import { signInPage, type PageKind } from '../sign-in/pages.ts'
import { giveSettingsRoles, rolesFromSettings } from '../sign-in/roles.ts'
import { seal } from '../sign-in/sealed.ts'
import { ServiceDown, SignInRefused, type Identity } from '../sign-in/service.ts'
import { cookie, cookieName, newSessionToken, readCookie } from '../sign-in/session.ts'

/** Without a refresh token nobody can be asked for again, so the session is as long as a lost group may count. */
export const SHORT_SESSION_MS = 14 * 60_000

const attempts = new Attempts({ cookie: 'try', place: 'sign-in attempt' }, z.object({ state: z.string(), nonce: z.string(), verifier: z.string(), to: z.string(), at: z.number() }))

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

/** Makes the person, their roles and their session, and gives its cookie. `issuer` is who knows them. `off`: the person was turned off here. `full`: the whole Runtime has no place for another person. */
export async function beginSession({ runtime, request }: Context, issuer: string, person: Identity, lasts: number): Promise<{ cookie: string } | { not: 'off' | 'full' }> {
  const { settings, store, clock, log, whole } = runtime
  const at = clock.now()
  const id = Bun.randomUUIDv7()
  const token = newSessionToken()
  const before = readCookie(request, cookieName(settings.address))
  const roles = rolesFromSettings(settings.areas, person)
  if (settings.signIn) await findFormerPerson(runtime, settings.signIn, person)
  const found = await store.asAdministrator(async (tx) => {
    // whoever looks after the Runtime comes in at any time: they put it right
    if (whole && !(await whole.hasPlaceFor(tx, { issuer, subject: person.subject })) && !roles.some(({ role }) => role === 'administrator')) return 'full'
    const row = await putPerson(tx, { id: Bun.randomUUIDv7(), issuer, subject: person.subject, email: person.email, name: person.name, ...(person.directoryId !== undefined && { directoryId: person.directoryId }), at })
    if (row.deactivatedAt) return 'off'
    // the browser forgets its old session now, so that one ends
    const old = before === null ? null : await findSignIn(tx, sha256(before), at)
    if (old) await endSignIn(tx, old.id, at)
    const { kept } = await giveSettingsRoles(tx, clock, row.id, roles, at)
    const refreshToken = person.refreshToken === null ? null : seal(settings.encryptionKeys, refreshPlace(id), person.refreshToken)
    await addSignIn(tx, { id, personId: row.id, tokenHash: sha256(token), groups: person.groups, refreshToken, at, endsAt: new Date(at.getTime() + lasts) })
    return { ...row, kept }
  }, 'sign_in')
  if (typeof found === 'string') {
    // no name: the page has the number of the request, and whoever asks for help says it
    if (found === 'full') log.warn('whole_no_place_for_person')
    return { not: found }
  }
  if (person.groupsLeftOut) log.warn('groups_left_out', { person: found.id })
  // nobody else says it: they are in no list of the Console, because they have no role
  for (const { area, role, before } of found.kept) log.warn('address_of_who_left', { person: found.id, area, role, before })
  // how many, and not which: null is for a service that does not name them, which nobody sees otherwise
  log.info('signed_in', { person: found.id, signIn: id, groups: person.namesGroups ? person.groups.length : null, canBeAskedAgain: person.refreshToken !== null })
  return { cookie: cookie(settings.address, cookieName(settings.address), token, Math.floor(lasts / 1000)) }
}

export const signInRoutes = [
  route({
    id: 'sign_in.begin',
    method: 'GET',
    path: '/sign-in',
    who: { kind: 'anyone', why: 'it sends the browser to the sign-in service and does nothing else' },
    summary: 'Sends the browser to the sign-in service. `to` is the page to come back to, a path below this Runtime. With `again=1` the service asks who it is, also when somebody is signed in there.',
    query: z.object({ to: z.string().optional(), again: z.literal('1').optional() }),
    answer: { own: 'The way to the sign-in service', status: 302, or: { 403: 'A page: nobody signs in here', 503: 'A page: the sign-in service does not answer' } },
    handle: async (ctx) => {
      const { settings, clock, signIn } = ctx.runtime
      if (!signIn) return redirect(`${settings.address.path}/sign-in/development${ctx.query.to === undefined ? '' : `?to=${encodeURIComponent(ctx.query.to)}`}`, [])
      const attempt = { state: random(), nonce: random(), verifier: random(), to: pathAfter(settings.address, ctx.query.to), at: clock.now().getTime() }
      let url: string
      try {
        url = await signIn.service.begin({ state: attempt.state, nonce: attempt.nonce, challenge: challengeOf(attempt.verifier), again: ctx.query.again === '1' })
      } catch (err) {
        return pageForError(err, ctx, attempt.to)
      }
      return redirect(url, attempts.keep(ctx, attempt))
    },
  }),
  route({
    id: 'sign_in.complete',
    method: 'GET',
    path: '/sign-in/callback',
    who: { kind: 'anyone', why: 'it takes only what the sign-in service gave to the same browser that began the sign-in' },
    summary: 'Where the sign-in service sends the browser back to. Register this address there.',
    query: z.object({ state: z.string().max(200).optional(), code: z.string().max(10_000).optional(), error: z.string().max(200).optional() }),
    answer: { own: 'The way to the page that the person wanted', status: 302, or: { 400: 'A page: this came too late, or twice', 403: 'A page: the service or the Runtime does not let this person in', 502: 'A page: the answer of the service cannot be used', 503: 'A page: the sign-in service does not answer' } },
    handle: async (ctx) => {
      const { settings, signIn } = ctx.runtime
      const { state = '', code, error } = ctx.query
      const { attempt, isOver, cookies: over } = attempts.take(ctx, state)
      if (!signIn || !settings.signIn || !attempt || isOver) return page('ended', ctx, attempt?.to ?? pathAfter(settings.address, undefined), over)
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
        return 'not' in session ? page(session.not, ctx, attempt.to, over) : redirect(attempt.to, [session.cookie, ...over])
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
    answer: { own: 'Nothing; the cookie of the session is gone', status: 204 },
    errors: ['forbidden'],
    handle: async ({ runtime, caller }) => {
      if (caller.kind !== 'person') throw new Error('Only people come here')
      await runtime.store.asAdministrator((tx) => endSignIn(tx, caller.signInId, runtime.clock.now()), 'sign_out')
      runtime.log.info('signed_out', { person: caller.id, signIn: caller.signInId })
      const { address } = runtime.settings
      return new Response(null, { status: 204, headers: { 'set-cookie': cookie(address, cookieName(address), '', 0) } })
    },
  }),
]
