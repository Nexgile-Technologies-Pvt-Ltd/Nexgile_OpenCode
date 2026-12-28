/**
 * The accounts of a person in the business systems of an area. For a connection with `sign_in: { person: ... }`, an agent that works for
 * somebody uses that person's own account, so the rights of the system hold. The person agrees on a page of the system's service, and can
 * take it back here. (docs/agents/person-access.md)
 */
import { z } from 'zod'
import { clientDocument, programKeysOf } from '@nexgile/agent-runtime/connectors/mcp'
import { clientAddress, CLIENT_PATH, CONNECT_PATH } from '../connectors-part.ts'
import { hasFeature } from '../features.ts'
import { HttpError } from '../http/errors.ts'
import { Time } from '../http/fields.ts'
import { route } from '../http/routes.ts'
import { Attempts, challengeOf, type Context, pathAfter, random, redirect } from '../sign-in/attempts.ts'
import { connectPage, type ConnectPage } from '../sign-in/connect-pages.ts'
import { sessionCaller } from '../sign-in/session.ts'
import { personOf } from './people.ts'

const attempts = new Attempts(
  { cookie: 'connect', place: 'connect attempt' },
  z.object({ state: z.string(), verifier: z.string(), area: z.string(), connection: z.string(), person: z.string(), to: z.string().nullable(), at: z.number() }),
)
/** A page of the console to come back to: a path below this Runtime. */
const To = z.object({ to: z.string().optional() })
const params = z.object({ area: z.string(), connection: z.string().max(200) })

/** The fields that a service reads (OAuth Client ID Metadata Document, RFC 7591). */
const ClientDocument = z.object({
  client_id: z.string(),
  client_name: z.string(),
  client_uri: z.string(),
  redirect_uris: z.array(z.string()),
  grant_types: z.array(z.string()),
  response_types: z.array(z.string()),
  token_endpoint_auth_method: z.string(),
  token_endpoint_auth_signing_alg: z.string(),
  jwks: z.object({ keys: z.array(z.object({ kty: z.string(), crv: z.string(), x: z.string(), y: z.string(), kid: z.string(), alg: z.string(), use: z.string() })) }),
})

interface About {
  area: string
  connection: string
  /** Null: the page that says that it is done. */
  to?: string | null
}

/** The page of this program that begins it, with the way back to it after a sign-in. */
export const connectPath = ({ area, connection, to }: About): string => `/connect?${new URLSearchParams({ area, connection, ...(to ? { to } : {}) })}`

function page(kind: ConnectPage, ctx: Context, about: About | null, more: { cookies?: string[]; formsTo?: string[]; connectedAt?: Date | null; reason?: string } = {}): Response {
  const { settings, log } = ctx.runtime
  const base = settings.address.path
  const headers = new Headers()
  for (const line of more.cookies ?? []) headers.append('set-cookie', line)
  if (more.reason !== undefined) log.warn('account_not_connected', { request: ctx.requestId, area: about?.area ?? null, connection: about?.connection ?? null, kind, reason: more.reason })
  return connectPage(kind, {
    request: ctx.request, requestId: ctx.requestId, headers, formsTo: more.formsTo, connectedAt: more.connectedAt ?? null,
    ...(about ? { connection: about.connection, again: `${base}${connectPath(about)}`, action: `${base}/api/v1/areas/${encodeURIComponent(about.area)}/my-connections/${encodeURIComponent(about.connection)}/connect${about.to ? `?${new URLSearchParams({ to: about.to })}` : ''}` } : {}),
  })
}

export const myConnectionRoutes = [
  route({
    id: 'my_connections.list',
    method: 'GET',
    path: '/api/v1/areas/:area/my-connections',
    who: { kind: 'any_role', people: true },
    summary: 'The business systems that agents use with the account of the person they work for, and whether you have connected yours.',
    answer: z.object({
      connections: z.array(
        z.object({
          connection: z.string(),
          /** `none`: never connected. `over`: it has ended, and work for you waits until you connect it again. `taken_back`: by you. */
          state: z.enum(['none', 'ready', 'over', 'taken_back']),
          /** When you agreed the last time. */
          connectedAt: Time.nullable(),
        }),
      ),
    }),
    handle: async ({ runtime, area, caller }) => ({ connections: await runtime.personAccess.list(area, personOf(caller).id) }),
  }),
  route({
    id: 'my_connections.connect',
    method: 'POST',
    path: '/api/v1/areas/:area/my-connections/:connection/connect',
    who: { kind: 'any_role', people: true },
    summary: 'Sends the browser to the sign-in service of the business system, where you agree. It is the target of a form, not of a script. `to` is the page to come back to, a path below this Runtime.',
    params,
    query: To,
    errors: ['not_found'],
    answer: { own: 'The way to the service', status: 303 },
    async handle(ctx) {
      const { runtime, area, params: { connection }, query, caller } = ctx
      const { id: person } = personOf(caller)
      const attempt = { state: random(), verifier: random(), area, connection, person, to: query.to === undefined ? null : pathAfter(runtime.settings.address, query.to), at: runtime.clock.now().getTime() }
      const url = await runtime.personAccess.begin(area, connection, { state: attempt.state, challenge: challengeOf(attempt.verifier) })
      if (url === null) throw new HttpError('not_found', 'There is no such connection in this area on which people use accounts of their own.')
      return redirect(url, attempts.keep(ctx, attempt), 303)
    },
  }),
  route({
    id: 'my_connections.take_back',
    method: 'DELETE',
    path: '/api/v1/areas/:area/my-connections/:connection',
    who: { kind: 'any_role', people: true },
    summary: 'Takes your access back. It is deleted here, and the next call for you is refused. What the business system keeps about it, you end there.',
    params,
    errors: ['not_found'],
    answer: null,
    async handle({ runtime, area, params: { connection }, caller }) {
      const { id } = personOf(caller)
      if (!(await runtime.personAccess.takeBack(area, connection, id))) throw new HttpError('not_found', 'You have not connected an account to this.')
      runtime.log.info('access_taken_back', { area, connection, person: id })
    },
  }),
  route({
    id: 'my_connections.page',
    method: 'GET',
    path: '/connect',
    who: { kind: 'anyone', why: 'it sends whoever is not signed in to the sign-in, and shows only a button to the others' },
    summary: 'The page on which a person begins to connect their account of a business system. Questions of runs lead here.',
    query: z.object({ area: z.string().max(200), connection: z.string().max(200), ...To.shape }),
    answer: { own: 'A page with a button', or: { 302: 'The way to the sign-in', 404: 'A page: there is no such connection' } },
    async handle(ctx) {
      const { runtime, request, query } = ctx
      const caller = await sessionCaller(runtime, request)
      if (!caller) return redirect(`${runtime.settings.address.path}/sign-in?${new URLSearchParams({ to: connectPath(query) })}`, [])
      const known = caller.areas.get(query.area)?.size ? (await runtime.personAccess.list(query.area, caller.id)).find(({ connection }) => connection === query.connection) : undefined
      if (!known) return page('unknown', ctx, null)
      const url = await runtime.personAccess.begin(query.area, query.connection, { state: '', challenge: '' })
      // a browser holds a form to this list on its whole way, and a service often sends people on to the sign-in of their company
      return page('begin', ctx, query, { formsTo: ["'self'", 'https:', ...(url?.startsWith('http:') ? [new URL(url).origin] : [])], connectedAt: known.state === 'ready' ? known.connectedAt : null })
    },
  }),
  route({
    id: 'oauth_client.document',
    method: 'GET',
    path: CLIENT_PATH,
    who: { kind: 'anyone', why: 'the sign-in service of an MCP server reads it to know this program, and it holds only an address and a public key' },
    summary: 'What this program is to the sign-in service of an MCP server: a client with this address as its name, the page that people come back to, and the public key with which it signs.',
    errors: ['not_found'],
    answer: { own: 'The document (OAuth Client ID Metadata Document)', json: { 200: ClientDocument } },
    handle: async ({ runtime: { settings } }) => {
      if (!settings.areas.some(({ id }) => hasFeature(settings, id, 'mcp'))) throw new HttpError('not_found', 'No area of this Runtime uses it.')
      const home = `${settings.address.origin}${settings.address.path}`
      return Response.json(ClientDocument.parse(clientDocument({ address: clientAddress(settings), home, redirectUri: `${home}${CONNECT_PATH}/callback`, keys: programKeysOf(settings.encryptionKeys) })))
    },
  }),
  route({
    id: 'my_connections.complete',
    method: 'GET',
    path: '/connect/callback',
    who: { kind: 'anyone', why: 'it takes only what the service gave to the same browser and the same person that began it' },
    summary: 'Where the sign-in service of a business system sends the browser back to. Register this address there.',
    query: z.object({ state: z.string().max(200).optional(), code: z.string().max(10_000).optional(), error: z.string().max(200).optional(), iss: z.string().max(2_000).optional() }),
    answer: { own: 'The way to the page that the person came from', status: 302, or: { 200: 'A page: the account is connected', 400: 'A page: this came too late, or twice', 403: 'A page: the person or the service said no', 404: 'A page: there is no such connection any more', 502: 'A page: the answer of the service cannot be used', 503: 'A page: the service does not answer' } },
    async handle(ctx) {
      const { runtime, request, query: { state = '', code, error, iss = null } } = ctx
      const { attempt, isOver, cookies } = attempts.take(ctx, state)
      // the attempt has the whole path, and the page that begins it wants what stands below the address of this Runtime
      const again = attempt && { ...attempt, to: attempt.to?.slice(runtime.settings.address.path.length) }
      if (!attempt || isOver) return page('ended', ctx, again, { cookies })
      const { area, connection, person, verifier, to } = attempt
      const caller = await sessionCaller(runtime, request)
      // somebody else has signed in to this browser meanwhile, or the person has no role any more
      if (caller?.id !== person || !caller.areas.get(area)?.size) return page('ended', ctx, again, { cookies })
      // from another service, its error says nothing about this one
      const foreign = await runtime.personAccess.problemOfAnswer(area, connection, iss)
      if (foreign !== null) return page('wrong', ctx, again, { cookies, reason: foreign })
      if (error !== undefined || code === undefined) {
        const isDown = error === 'temporarily_unavailable' || error === 'server_error'
        const isDenied = error === undefined || error === 'access_denied'
        return page(isDown ? 'down' : isDenied ? 'denied' : 'wrong', ctx, again, { cookies, ...(isDenied ? {} : { reason: `The service sent the browser back with ${/^[a-z_]{1,60}$/.test(error!) ? error : 'an error'}.` }) })
      }
      const result = await runtime.personAccess.complete(area, connection, person, { code, verifier, issuer: iss })
      if (result.kind === 'gone') return page('unknown', ctx, null, { cookies })
      if (result.kind !== 'connected') return page(result.kind, ctx, again, { cookies, reason: result.message })
      runtime.log.info('access_connected', { area, connection, person })
      return to === null ? page('done', ctx, attempt, { cookies }) : redirect(to, cookies)
    },
  }),
]
