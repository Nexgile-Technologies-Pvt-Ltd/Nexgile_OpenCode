/**
 * The way to the sign-in service of a business system and back, for a person who connects their own account (`my-connections.ts`) and for an
 * administrator who connects the account of an area (`area-accounts.ts`). A small page with one button begins it, and one address, which is
 * registered at the service, ends it.
 */
import { calledTo, type Lacking } from '@nexgile/agent-runtime/connectors'
import { getConnection } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { hasFeature } from '../features.ts'
import type { PersonCaller } from '../http/caller.ts'
import { route } from '../http/routes.ts'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'
import { Attempts, challengeOf, type Context, pathAfter, random, redirect } from '../sign-in/attempts.ts'
import { connectPage, type ConnectPage, type Whose } from '../sign-in/connect-pages.ts'
import { sessionCaller } from '../sign-in/session.ts'

const attempts = new Attempts(
  { cookie: 'connect', place: 'connect attempt' },
  // without `whose`: begun by a program from before accounts of areas, during an upgrade
  z.object({ state: z.string(), verifier: z.string(), whose: z.enum(['person', 'area']).default('person'), area: z.string(), connection: z.string(), person: z.string(), to: z.string().nullable(), at: z.number() }),
)
/** What Microsoft says when only an administrator may agree. Only its number is read: the page shows no words out of an address. https://learn.microsoft.com/entra/identity-platform/reference-error-codes */
const ADMIN_FIRST = /^AADSTS9009[45]\b/
/** A page of the console to come back to: a path below this Runtime. */
export const To = z.object({ to: z.string().optional() })
export const ConnectionPath = z.object({ area: z.string(), connection: z.string().max(200) })

interface About {
  whose: Whose
  area: string
  connection: string
  /** Null: the page that says that it is done. */
  to?: string | null
}

/** The page of this program that begins it, with the way back to it after a sign-in. */
export const connectPath = ({ whose, area, connection, to }: About): string => `/connect?${new URLSearchParams({ area, connection, ...(whose === 'area' ? { for: whose } : {}), ...(to ? { to } : {}) })}`

/** Where the button of the page leads. */
const actionOf = ({ whose, area, connection, to }: About): string =>
  `/api/v1/areas/${encodeURIComponent(area)}/${whose === 'area' ? 'connections' : 'my-connections'}/${encodeURIComponent(connection)}/connect${to ? `?${new URLSearchParams({ to })}` : ''}`

interface More {
  cookies?: string[]
  formsTo?: string[]
  connectedAt?: Date | null
  lacks?: Lacking | null
  reason?: string
}
async function page(kind: ConnectPage, ctx: Context, whose: Whose, about: About | null, more: More = {}): Promise<Response> {
  const { settings, log, store } = ctx.runtime
  const base = settings.address.path
  const headers = new Headers()
  for (const line of more.cookies ?? []) headers.append('set-cookie', line)
  if (more.reason !== undefined) log.warn('account_not_connected', { request: ctx.requestId, area: about?.area ?? null, connection: about?.connection ?? null, for: whose, kind, reason: more.reason })
  const row = about && (await store.inArea(about.area, (tx) => getConnection(tx, about.connection), 'connect.page'))
  return connectPage(kind, {
    request: ctx.request, requestId: ctx.requestId, headers, whose, formsTo: more.formsTo, connectedAt: more.connectedAt ?? null, lacks: more.lacks ?? null,
    ...(about ? { area: settings.areas.find(({ id }) => id === about.area)?.name ?? about.area, connection: calledTo(about.connection, row?.settings ?? {}), again: `${base}${connectPath(about)}`, action: `${base}${actionOf(about)}` } : {}),
  })
}

const accessOf = (runtime: Runtime, whose: Whose): Runtime['personAccess'] | Runtime['areaAccess'] => (whose === 'area' ? runtime.areaAccess : runtime.personAccess)

/** Whether this person may connect it now: anybody with a role for themselves, and an administrator for the area. */
function mayConnect({ settings }: Runtime, whose: Whose, area: string, caller: PersonCaller): boolean {
  const roles = caller.areas.get(area)
  return whose === 'area' ? (roles?.has('administrator') ?? false) && hasFeature(settings, area, 'connections') : (roles?.size ?? 0) > 0
}

/** The way to the service, with what the browser has to remember until it comes back. Null: nobody connects an account to this. */
export async function beginConnecting(ctx: Context, { person, to, ...about }: Omit<About, 'to'> & { person: string; to: string | undefined }): Promise<Response | null> {
  const { runtime } = ctx
  const attempt = { ...about, person, state: random(), verifier: random(), to: to === undefined ? null : pathAfter(runtime.settings.address, to), at: runtime.clock.now().getTime() }
  const url = await accessOf(runtime, about.whose).begin(about.area, about.connection, { state: attempt.state, challenge: challengeOf(attempt.verifier) })
  return url === null ? null : redirect(url, attempts.keep(ctx, attempt), 303)
}

/** How it stands now, for the page with the button. Null: there is no such connection for this person. */
async function standingOf(runtime: Runtime, { whose, area, connection }: About, caller: PersonCaller): Promise<{ connectedAt: Date | null } | null> {
  if (!mayConnect(runtime, whose, area, caller)) return null
  const known = (await (whose === 'area' ? runtime.areaAccess.list(area) : runtime.personAccess.list(area, caller.id))).find((one) => one.connection === connection)
  return known ? { connectedAt: known.state === 'ready' ? known.connectedAt : null } : null
}

export const connectRoutes = [
  route({
    id: 'my_connections.page',
    method: 'GET',
    path: '/connect',
    who: { kind: 'anyone', why: 'it sends whoever is not signed in to the sign-in, and shows only a button to the others' },
    summary: 'The page on which a person begins to connect their account of a business system, and with `for=area` an administrator the account of the area. Questions of runs lead here.',
    query: z.object({ area: z.string().max(200), connection: z.string().max(200), for: z.enum(['area']).optional(), ...To.shape }),
    answer: { own: 'A page with a button', type: 'text/html', or: { 302: 'The way to the sign-in', 404: 'A page: there is no such connection' } },
    async handle(ctx) {
      const { runtime, request, query: { for: whose = 'person', ...query } } = ctx
      const about: About = { whose, ...query }
      const caller = await sessionCaller(runtime, request)
      if (!caller) return redirect(`${runtime.settings.address.path}/sign-in?${new URLSearchParams({ to: connectPath(about) })}`, [])
      const standing = await standingOf(runtime, about, caller)
      if (!standing) return page('unknown', ctx, whose, null)
      const url = await accessOf(runtime, whose).begin(query.area, query.connection, { state: '', challenge: '' })
      // a browser holds a form to this list on its whole way, and a service often sends people on to the sign-in of their company
      return page('begin', ctx, whose, about, { formsTo: ["'self'", 'https:', ...(url?.startsWith('http:') ? [new URL(url).origin] : [])], connectedAt: standing.connectedAt })
    },
  }),
  route({
    id: 'my_connections.complete',
    method: 'GET',
    path: '/connect/callback',
    who: { kind: 'anyone', why: 'it takes only what the service gave to the same browser and the same person that began it' },
    summary: 'Where the sign-in service of a business system sends the browser back to. Register this address there.',
    query: z.object({ state: z.string().max(200).optional(), code: z.string().max(10_000).optional(), error: z.string().max(200).optional(), iss: z.string().max(2_000).optional() }),
    answer: { own: 'The way to the page that the person came from', status: 302, or: { 200: 'A page: the account is connected', 400: 'A page: this came too late, or twice', 403: 'A page: the person or the service said no, or the account may not do enough', 404: 'A page: there is no such connection any more', 502: 'A page: the answer of the service cannot be used', 503: 'A page: the service does not answer' } },
    async handle(ctx) {
      const { runtime, request, query: { state = '', code, error, iss = null } } = ctx
      const { attempt, isOver, cookies } = attempts.take(ctx, state)
      const whose = attempt?.whose ?? 'person'
      // the attempt has the whole path, and the page that begins it wants what stands below the address of this Runtime
      const again = attempt && { ...attempt, to: attempt.to?.slice(runtime.settings.address.path.length) }
      if (!attempt || isOver) return page('ended', ctx, whose, again, { cookies })
      const { area, connection, person, verifier, to } = attempt
      const caller = await sessionCaller(runtime, request)
      // somebody else has signed in to this browser meanwhile, or the person has lost the role that it takes
      if (caller?.id !== person || !mayConnect(runtime, whose, area, caller)) return page('ended', ctx, whose, again, { cookies })
      const access = accessOf(runtime, whose)
      // from another service, its error says nothing about this one
      const foreign = await access.problemOfAnswer(area, connection, iss)
      if (foreign !== null) return page('wrong', ctx, whose, again, { cookies, reason: foreign })
      if (error !== undefined || code === undefined) {
        if (ADMIN_FIRST.test(new URL(request.url).searchParams.get('error_description') ?? '')) return page('admin', ctx, whose, again, { cookies })
        const isDown = error === 'temporarily_unavailable' || error === 'server_error'
        const isDenied = error === undefined || error === 'access_denied'
        return page(isDown ? 'down' : isDenied ? 'denied' : 'wrong', ctx, whose, again, { cookies, ...(isDenied ? {} : { reason: `The service sent the browser back with ${/^[a-z_]{1,60}$/.test(error!) ? error : 'an error'}.` }) })
      }
      const result = await access.complete(area, connection, person, { code, verifier, issuer: iss })
      if (result.kind === 'gone') return page('unknown', ctx, whose, null, { cookies })
      if (result.kind === 'lacks') return page('lacks', ctx, whose, again, { cookies, reason: result.message, lacks: result.lacks })
      if (result.kind !== 'connected') return page(result.kind, ctx, whose, again, { cookies, reason: result.message })
      runtime.log.info('access_connected', { area, connection, person, for: whose })
      const lacks = whose === 'area' ? await afterConnecting(runtime, area, connection) : null
      return to === null ? page('done', ctx, whose, attempt, { cookies, lacks }) : redirect(to, cookies)
    },
  }),
]

/** Whose account it is and what it may do is asked at once, so that the administrator reads it now and not when the first run fails. */
async function afterConnecting(runtime: Runtime, area: string, connection: string): Promise<Lacking | null> {
  try {
    // what waited for this account is asked for now
    await runtime.appAsker.hurryConnection(area, connection)
    return (await runtime.readyConnections.look(area, connection, AbortSignal.timeout(LOOK_MS)))?.lacks ?? null
  } catch (error) {
    // the account is connected all the same, and the watch asks again
    runtime.log.warn('account_not_looked_at', { area, connection, ...errorWords(error) })
    return null
  }
}
/** The browser of the administrator waits for this. */
const LOOK_MS = 10_000
