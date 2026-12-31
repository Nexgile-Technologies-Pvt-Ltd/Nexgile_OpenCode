/** What the database tests of the browser's sign-ins share (SHW-9): workspaces whose runners ask as a real one does, and the people who share, look and end. */
import type { BrowserSignIn, BrowserSignInList, BrowserSignInOffer, ShareBrowserSignInBody } from '@nexgile/platform-client'
import type { RunnerSharedAccount, RunnerSignInAnswer, RunnerSignInKept, RunnerSignInOffer, RunnerSignInOffered, RunnerSignInOpen, RunnerSignInsEnded, RunnerTestAccount } from '@nexgile/platform-client/internal'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { dbAuthorizer } from '../../../authz/authorize.ts'
import type { AppDeps } from '../../../http/deps.ts'
import { MemoryRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { A, log, P, w } from '../../../knowledge/__tests__/sync-world.ts'
import { clearGit, closeGitWorld, openGitWorld, workspaceWith } from '../../../relay/__tests__/git-world.ts'
import { app, besides, call, flip, ok, type Reply, switchboard } from '../../../relay/__tests__/relay-world.ts'
import { registerBrowserSignInHooks } from '../hooks.ts'
import { BrowserSignIns, type BrowserSignInsDeps } from '../service.ts'

export { A, B, log, P, w } from '../../../knowledge/__tests__/sync-world.ts'
export { app, call, flip, ok } from '../../../relay/__tests__/relay-world.ts'

export const FLAG = 'cloud.org_sign_ins'
export const PLACE = { environment: 'staging', address: 'https://staging.shop.test', kind: 'staging' } as const
export type Where = { environment: string; address: string }
export const MINUTE = 60_000
export const DAY = 86_400_000

/** Environments whose sign-in could not be made new three times, as the Owners and Admins would hear of them. */
export let signIns: BrowserSignIns
let unhook = () => {}
const partsOf = (over: Partial<BrowserSignInsDeps> = {}): BrowserSignInsDeps => ({
  db: w.t.db,
  auditSink: w.deps.auditSink,
  flags: switchboard,
  encryptForOrg: (tx, c, plain) => w.deps.keys.encryptForOrg(tx, c, plain),
  decryptForOrg: (tx, c, value) => w.deps.keys.decryptForOrg(tx, c, value),
  logger: log.logger,
  now: () => w.clock.now,
  notifier: { notify: (tx, n) => w.deps.notifier.notify(tx, n) },
  ...over,
})
const limits = () => new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 })

export async function openWorld(slug: string): Promise<void> {
  await openGitWorld(slug, {}, () => ({
    browserSignIns: (signIns = new BrowserSignIns(partsOf())),
    rateLimitStore: limits(),
    // the rights in a workspace are read from its rows, and not from the test's own list
    authorizer: dbAuthorizer(w.t.db),
  }))
  unhook = registerBrowserSignInHooks(signIns)
}
export async function closeWorld(): Promise<void> {
  unhook()
  await closeGitWorld()
}
export async function clear(): Promise<void> {
  await clearGit()
  for (const table of ['browser_sign_ins', 'browser_sign_in_offers', 'browser_production_places']) await w.t.admin.unsafe(`delete from ${table}`)
  await w.t.admin`delete from notifications where type = 'browser.sign_in_stopped'`
  log.lines.length = 0
  await flip(FLAG, true)
}
/** A second copy of the service beside the first, over the same rows. */
export const copyOfService = (over: Partial<AppDeps> = {}) => besides({ browserSignIns: new BrowserSignIns(partsOf()), authorizer: dbAuthorizer(w.t.db), rateLimitStore: limits(), ...over })

// ── a workspace and its runner ─────────────────────────────────────────────

export interface Space {
  id: string
  name: string
  session: string
}
let n = 0
/** A workspace of the owner in which Adam and Eddie work too, and Victor looks on. */
export async function space(): Promise<Space> {
  const [installation] = await w.t.admin<{ id: string }[]>`select id from git_installations where org_id = ${A} limit 1`
  const installationId = installation?.id ?? crypto.randomUUID()
  if (!installation) await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection) values (${installationId}, ${A}, 'github', '9001', 'shop', 'Organization', 'all')`
  const repository = crypto.randomUUID()
  n++
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, clone_url, html_url, private, synced_at)
    values (${repository}, ${A}, ${installationId}, 'github', ${`90${n}`}, ${`shop/web-${n}`}, 'main', ${`https://github.com/shop/web-${n}.git`}, ${`https://github.com/shop/web-${n}`}, true, now())`
  const { id, session } = await workspaceWith([repository])
  for (const [who, role] of [[P.admin, 'editor'], [P.editor, 'editor'], [P.viewer, 'viewer']] as const) {
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role) values (${id}, ${A}, ${who.userId}, ${role}) on conflict do nothing`
  }
  const [row] = await w.t.admin<{ name: string }[]>`select name from workspaces where id = ${id}`
  return { id, session, name: row!.name }
}

export async function asks(at: Space, route: string, body: object, of: Pick<typeof app, 'request'> = app): Promise<Reply> {
  // a runner takes a new session before its own ends (24 hours): here it stays the same one
  await w.t.admin`update runner_credentials set expires_at = ${new Date(w.clock.now + DAY)} where org_id = ${A} and workspace_id = ${at.id} and kind = 'session'`
  const res = await of.request(`/internal/v1/runner/${route}`, { listener: 'internal', method: 'POST', headers: { authorization: `Bearer ${at.session}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const text = await res.text()
  return { status: res.status, text, body: text.startsWith('{') ? JSON.parse(text) : null }
}
const on = (where: Where) => ({ kind: PLACE.kind, production: [], ...where })

export const buyer = (over: Partial<RunnerTestAccount> = {}): RunnerTestAccount => ({ name: 'buyer', user: 'buyer@shop.test', password: 'a-secret-pass-word', ...over })
/** Cookies and storage as a browser writes them. `value`: to know them by. */
export const stateOf = (value: string): string => JSON.stringify({ cookies: [{ name: 'session', value, domain: 'staging.shop.test', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' }], origins: [] })

export const offerBody = (over: Partial<RunnerSignInOffer> = {}): RunnerSignInOffer => ({ ...on(PLACE), person: P.admin.userId, sites: ['staging.shop.test'], state: stateOf('one'), accounts: [], account: null, ...over })
export const offer = async (at: Space, over: Partial<RunnerSignInOffer> = {}): Promise<RunnerSignInOffered> => ok(await asks(at, 'browser-sign-ins/offer', offerBody(over)))

const opened = (where: Where, over: Partial<RunnerSignInOpen>): RunnerSignInOpen => ({ ...on(where), refused: null, renews: true, ...over })
export const opens = async (at: Space, where: Where = PLACE, over: Partial<RunnerSignInOpen> = {}, of?: Pick<typeof app, 'request'>): Promise<RunnerSignInAnswer> => ok(await asks(at, 'browser-sign-ins/open', opened(where, over), of))
export const renewed = async (at: Space, id: string, turn: string, result: 'one' | (string & {}) | { failed: 'no_form' | 'not_let_in' | 'asks_more' | 'not_open' }): Promise<RunnerSignInKept> =>
  ok(await asks(at, 'browser-sign-ins/renewed', { id, turn, result: typeof result === 'string' ? { is: 'done', state: stateOf(result) } : { is: 'failed', why: result.failed } }))
export const ended = async (at: Space, ...ids: string[]): Promise<string[]> => (ok(await asks(at, 'browser-sign-ins/held', { ids })) as RunnerSignInsEnded).ended
export const account = async (at: Space, name: string, where: Where = PLACE): Promise<RunnerSharedAccount['account']> => (ok(await asks(at, 'browser-sign-ins/account', { ...on(where), account: name })) as RunnerSharedAccount).account
/** What a runner says every 20 seconds. */
const BEAT = { state: 'ready', busy: false, busyReasons: [], idleSince: null, activeClients: 0, busySessions: 0, lastActivityAt: null, uptimeSeconds: 5, nextWakeAt: null, watchedPullRequests: [], githubTriggers: [], diskFull: false, credentialKeyId: null, version: '1.0.0' }
export async function beat(at: Space): Promise<string | undefined> {
  return (ok(await asks(at, 'heartbeat', BEAT)) as { browserSignInsVersion?: string }).browserSignInsVersion
}
/** The value of the cookie that an answer has. */
export const cookieIn = (answer: RunnerSignInAnswer): string => (answer.is === 'there' ? (JSON.parse(answer.state) as { cookies: [{ value: string }] }).cookies[0].value : `is ${answer.is}`)

// ── the people ─────────────────────────────────────────────────────────────

const PATH = '/browser-sign-ins'
export const lookAt = async (offerId: string, who: Person = P.admin): Promise<BrowserSignInOffer> => ok(await call('GET', `${PATH}/offers/${offerId}`, undefined, who)).offer
export const tryShare = (body: Partial<ShareBrowserSignInBody> & { offerId: string }, who: Person | null = P.admin, orgId = A) => call('POST', PATH, { days: 7, account: null, replaces: null, ...body }, who, orgId)
export const share = async (body: Partial<ShareBrowserSignInBody> & { offerId: string }, who: Person = P.admin): Promise<BrowserSignIn> => ok(await tryShare(body, who)).signIn
export const list = async (query = '', who: Person = P.admin): Promise<BrowserSignInList> => ok(await call('GET', `${PATH}${query}`, undefined, who))
export const tryEnd = (id: string, who: Person | null = P.admin, orgId = A) => call('DELETE', `${PATH}/${id}`, undefined, who, orgId)
export const end = async (id: string, who?: Person): Promise<BrowserSignIn> => ok(await tryEnd(id, who)).signIn
export const tryRenew = (id: string, version: number, who: Person | null = P.admin, orgId = A) => call('POST', `${PATH}/${id}/renew`, { version }, who, orgId)

/** Shared by Adam from this workspace, with the test account `buyer` when `withAccount`. */
export async function sharedFrom(at: Space, { withAccount = false, state = 'one', ...over }: { withAccount?: boolean; state?: string; days?: 1 | 7 | 30 } & Partial<Where> = {}): Promise<BrowserSignIn> {
  const { days, ...where } = over
  const { id } = await offer(at, { ...where, state: stateOf(state), accounts: withAccount ? [buyer()] : [], account: withAccount ? 'buyer' : null })
  const { replaces } = await lookAt(id)
  return share({ offerId: id, account: withAccount ? 'buyer' : null, replaces: replaces?.version ?? null, ...(days && { days }) })
}

/** What the audit log says of one of them, the first first. */
export const audits = async (id: string): Promise<Array<{ action: string; by: string | null; details: any }>> =>
  [...(await w.t.admin<{ action: string; by: string | null; details: any }[]>`select action, actor_id as by, details from audit_events where org_id = ${A} and target_id = ${id} order by occurred_at, id`)]
/** Who was told that a sign-in needs a person, and why. */
export const told = async (): Promise<Array<{ user: string; payload: { name: string; environment: string; why: string } }>> =>
  [...(await w.t.admin<{ user: string; payload: any }[]>`select user_id as user, payload from notifications where type = 'browser.sign_in_stopped' order by created_at, user_id`)]
export const toldAll = (why: string) => [P.owner.userId, P.admin.userId].sort().map((user) => ({ user, payload: { name: 'staging.shop.test', environment: 'staging', why } }))
