/** The world of the threads from outside (test/helpers/threads-world.ts), called over HTTP with tokens, and a receiver for the calls to an address. */
import { COWORK_THREAD_ROUTES, CoworkThreadCallBody, FIRST_PARTY_CLIENT_ID, TERMINAL_OAUTH_SCOPES, type ApiTokenScope, type OAuthScope } from '@nexgile/platform-client'
import { issueTestGrant } from '../../../../../test/helpers/oauth.ts'
import { threadsWorld, type ThreadsWorld } from '../../../../../test/helpers/threads-world.ts'
import { BASE, type Person, type WorldApp } from '../../../../../test/helpers/two-orgs.ts'
import { insertToken } from '../../../../modules/api-tokens/store.ts'
import { TELL_JOB } from '../callbacks.ts'

type RouteId = keyof typeof COWORK_THREAD_ROUTES
export interface Token {
  id: string
  token: string
}
export type Who = Person | Token | null
export interface Got {
  status: number
  text: string
  body: any
  headers: Headers
}
/** A call that a receiver got. */
export interface Heard {
  url: string
  id: string
  headers: Record<string, string>
  text: string
  body: CoworkThreadCallBody
}

export interface ApiWorld extends ThreadsWorld {
  /** Where calls go; a test puts another one here, as a second copy of the platform. */
  app: WorldApp
  /** `orgs/<A>/threads<rest>`, or another part of the organisation. */
  path(rest?: string, of?: string, orgId?: string): string
  api(who: Who, method: string, path: string, body?: unknown, headers?: Record<string, string>, signal?: AbortSignal): Promise<Got>
  /** Calls a route, wants its status, and reads the answer with its schema. */
  get<Id extends RouteId>(id: Id, who: Who, o?: { threadId?: string; tokenId?: string; hostId?: string; askId?: string; door?: string; query?: string; body?: unknown; key?: string; status?: number }): Promise<any>
  token(kind: 'personal' | 'service', of: Person, scopes?: ApiTokenScope[], o?: { name?: string; role?: 'admin' | 'editor' | 'viewer'; orgId?: string; expiresAt?: Date }): Promise<Token>
  /** What the engine on somebody's computer has after `nexgile cloud login`: a token for `/api` of our own program (CLI-2). */
  terminal(of: Person, scopes?: OAuthScope[], clientId?: string): Promise<Token>
  /** Names the workspaces of a service token, as its administrator. */
  name(token: Token, by: Person, workspaceIds: string[]): Promise<void>
  /** Allows a host, as the owner; its secret. */
  host(host: string): Promise<{ id: string; secret: string }>
  heard: Heard[]
  /** What the receiver answers, one after the other; then 200. A function answers itself. */
  answers: Array<number | ((url: string) => Response | Promise<Response>)>
  /** Sends what is due of a thread. */
  tell(threadId: string): Promise<void>
  /** Signs everybody in again: the clock went on. */
  again(): Promise<void>
  /** Turns the switch of the feature for the organisation, as an operator does. `T.flags` turns it for the module of the threads alone. */
  turn(isOn: boolean): Promise<void>
}

/** What was called, by its name: without a proxy a call goes to the address that was looked up, and the name stands beside it. */
const byName = (url: string, host: string | undefined): string => (host ? url.replace(new URL(url).host, host) : url)

const isToken = (who: Who): who is Token => who !== null && !('cookie' in who)

export async function apiWorld(tag: string): Promise<ApiWorld> {
  const t = await threadsWorld(tag)
  const { w, A, P } = t
  for (const org of [A, t.c.orgB.id]) {
    await w.t.admin`
      insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.start_outside', ${{ enabled: true, allowOrgs: [org] }}::jsonb, now(), 'test')
      on conflict (key) do update set rules = jsonb_set(feature_flags.rules, '{allowOrgs}', (feature_flags.rules->'allowOrgs') || ${[org]}::jsonb)`
  }
  const app = w.app()
  // each app has switches of its own
  const refresh = async () => void (await Promise.all([w.deps.flags.reread(), app.deps.flags.reread()]))
  await refresh()
  const world = t as ApiWorld
  world.app = app
  world.heard = []
  world.answers = []
  world.path = (rest = '', of = 'threads', orgId = A) => `/api/v1/orgs/${orgId}/${of}${rest}`
  world.api = async (who, method, path, body, headers = {}, signal) => {
    if (!isToken(who)) return world.app.call(who, method, path, body, headers)
    const res = await world.app.fetch(`${BASE}${path}`, {
      method,
      headers: { authorization: `Bearer ${who.token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: typeof body === 'string' || body instanceof Uint8Array ? (body as string) : JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    })
    const text = await res.text()
    return { status: res.status, text, body: text ? JSON.parse(text) : {}, headers: res.headers }
  }
  world.get = async (id, who, o = {}) => {
    const route = COWORK_THREAD_ROUTES[id]
    const path = route.path.replace(':orgId', A).replace(':threadId', o.threadId ?? '').replace(':tokenId', o.tokenId ?? '').replace(':hostId', o.hostId ?? '').replace(':askId', encodeURIComponent(o.askId ?? '')).replace(':door', o.door ?? '')
    const got = await world.api(who, route.method, `${path}${o.query ? `?${o.query}` : ''}`, o.body, o.key ? { 'idempotency-key': o.key } : {})
    const status = o.status ?? ('status' in route ? route.status : 200)
    if (got.status !== status) throw new Error(`${id}: ${got.status} instead of ${status}: ${got.text.slice(0, 600)}`)
    return status >= 400 ? got.body.error : status === 204 ? undefined : route.response.parse(got.body)
  }
  world.token = async (kind, of, scopes = ['threads:read', 'threads:write'], o = {}) => {
    const at = new Date(w.clock.now)
    const { row, token } = await w.t.db.withOrg(o.orgId ?? A, (tx) =>
      insertToken(tx, { kind, userId: kind === 'personal' ? of.userId : null, name: o.name ?? 'build', scopes, serviceRole: kind === 'service' ? (o.role ?? 'editor') : null, createdBy: of.userId, createdAt: at, expiresAt: o.expiresAt ?? new Date(at.getTime() + 300 * 86_400_000) }),
    )
    return { id: row.id, token }
  }
  world.terminal = async (of, scopes = [...TERMINAL_OAUTH_SCOPES], clientId = FIRST_PARTY_CLIENT_ID) => {
    const { accessToken, grantId } = await issueTestGrant({ db: w.t.db, userId: of.userId, scopes, resources: ['/api'], clientId, now: new Date(w.clock.now) })
    return { id: grantId, token: accessToken }
  }
  world.name = async (token, by, workspaceIds) => void (await world.get('orgs.apiTokens.workspaces.set', by, { tokenId: token.id, body: { workspaceIds } }))
  world.host = async (host) => {
    const { host: made, secret } = await world.get('callbackHosts.add', P.owner, { body: { host } })
    return { id: made.id, secret }
  }
  t.callbacks.fetch = async (url, init) => {
    const headers = init.headers as Record<string, string>
    const text = String(init.body)
    world.heard.push({ url: byName(url, headers.Host), id: headers['webhook-id']!, headers, text, body: CoworkThreadCallBody.parse(JSON.parse(text)) })
    const next = world.answers.shift() ?? 200
    return typeof next === 'number' ? new Response('ok', { status: next }) : next(url)
  }
  t.callbacks.resolve = async () => ['93.184.216.34']
  world.tell = async (threadId) => {
    // a job never runs in the same moment in which it was put into the queue
    w.clock.now += 1
    const failed = (await t.jobs(TELL_JOB, threadId)).find(Boolean)
    if (failed) throw failed
  }
  world.again = async () => {
    for (const [name, person] of Object.entries(P) as Array<[keyof typeof P, Person]>) P[name] = await w.signIn(person.email)
  }
  world.turn = async (isOn) => {
    await w.t.admin`update feature_flags set rules = jsonb_set(rules, '{denyOrgs}', ${isOn ? [] : [A]}::jsonb) where key = 'cloud.start_outside'`
    await refresh()
  }
  const close = t.close.bind(t)
  world.close = async () => {
    await app.deps.threadFollowers.close()
    await close()
  }
  return world
}
