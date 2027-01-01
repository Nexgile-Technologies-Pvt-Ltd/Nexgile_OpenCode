/**
 * What the database tests of the sources share that people sign in to themselves (CTL-7): the made-up ticket desk, where each person sees
 * their own tickets, a workspace that three people share, and its runner, which has nothing but its own credential.
 */
import type { ChoosePersonSourceBody, MySource, WorkspacePersonSource } from '@nexgile/platform-client'
import { PERSON_SOURCE_CALL_PATH, PERSON_SOURCE_CALL_TYPE, PERSON_SOURCE_NO_HEADER, type PersonSourceFor, type ReportedSource, type RunnerPersonSources, type RunnerPersonSourceStates } from '@nexgile/platform-client/internal'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { dbAuthorizer } from '../../../authz/authorize.ts'
import { A, log, P, w } from '../../../knowledge/__tests__/sync-world.ts'
import { clearGit, closeGitWorld, openGitWorld, workspaceWith } from '../../../relay/__tests__/git-world.ts'
import { MemoryRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { app, call, flip, ok, switchboard } from '../../../relay/__tests__/relay-world.ts'
import { type DeskPerson, TicketDesk } from '../../../../../../infra/dev/fake-oauth-mcp/tickets.ts'
import { type CallRules, madeUpAt } from '../development.ts'
import { registerPersonSourceHooks } from '../hooks.ts'
import { PersonSources, type PersonSourcesDeps } from '../service.ts'

export { A, B, log, P, w } from '../../../knowledge/__tests__/sync-world.ts'
export { bootstrapTokenOf } from '../../../relay/__tests__/git-world.ts'
export { app, call, flip, ok } from '../../../relay/__tests__/relay-world.ts'

export const FLAG = 'cloud.personal_sign_ins'
export let desk: TicketDesk
export let deskUrl = ''
export let sources: PersonSources
export let limits: MemoryRateLimitStore
let server: import('node:http').Server
/** Changed by a test: how addresses are called. */
let unhook = () => {}
export const calling: { rules: CallRules | null } = { rules: null }

export const partsOf = (over: Partial<PersonSourcesDeps> = {}): PersonSourcesDeps => ({
  db: w.t.db,
  auditSink: w.deps.auditSink,
  flags: switchboard,
  publicUrl: w.config.publicUrl,
  callbackPath: '/api/v1/oauth/source-callback',
  logger: log.logger,
  now: () => w.clock.now,
  encryptForOrg: (tx, c, plain) => w.deps.keys.encryptForOrg(tx, c, plain),
  decryptForOrg: (tx, c, value) => w.deps.keys.decryptForOrg(tx, c, value),
  builtIn: () => null,
  rules: {
    rules: (url) => (calling.rules ?? madeUpAt(deskUrl)).rules(url),
    isDevelopment: (url) => (calling.rules ?? madeUpAt(deskUrl)).isDevelopment(url),
    pageOf: () => undefined,
  },
  ...over,
})

export async function openWorld(slug: string): Promise<void> {
  const { createServer } = await import('node:http')
  desk = new TicketDesk(() => w.clock.now)
  server = createServer((req, res) => void desk.answer(req, res, new URL(req.url ?? '/', `http://${req.headers.host}`)).then((is) => { if (!is) res.writeHead(404).end() }, () => res.writeHead(500).end()))
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  deskUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`
  await openGitWorld(slug, {}, () => ({
    personSources: (sources = new PersonSources(partsOf())),
    rateLimitStore: (limits = new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 })),
    // the rights in a workspace are read from its rows, and not from the test's own list
    authorizer: dbAuthorizer(w.t.db),
  }))
  unhook = registerPersonSourceHooks(sources)
}
export async function closeWorld(): Promise<void> {
  unhook()
  await sources?.told()
  await closeGitWorld()
  server?.closeAllConnections()
  await new Promise((done) => server?.close(done))
}
export async function clear(): Promise<void> {
  await sources.told()
  await clearGit()
  for (const table of ['person_source_places', 'person_sources']) await w.t.admin.unsafe(`delete from ${table}`)
  desk.reset()
  calling.rules = null
  log.lines.length = 0
  await flip(FLAG, true)
}

// ── the sources of a workspace ───────────────────────────────────────────────

export const MCP = (over: Partial<ReportedSource> = {}): ReportedSource => ({ slug: 'tickets', name: 'Ticket desk', kind: 'mcp', address: `${deskUrl}/tickets/mcp`, way: { by: 'oauth' }, ...over })
export const API = (over: Partial<ReportedSource> = {}): ReportedSource => ({ slug: 'tickets-api', name: 'Tickets, the API', kind: 'api', address: `${deskUrl}/tickets/api/`, way: { by: 'oauth' }, ...over })
export const KEYED = (over: Partial<ReportedSource> = {}): ReportedSource => ({ slug: 'tickets-key', name: 'Tickets with a key', kind: 'api', address: `${deskUrl}/tickets/api`, way: { by: 'headers', names: ['X-Tickets-Key'] }, test: '/me', ...over })

export interface Shared {
  id: string
  session: string
}
let n = 0
/** A workspace of the owner in which Adam and Eddie write too, Victor looks on, and its runner. All of them were there a moment ago. */
export async function shared(...all: ReportedSource[]): Promise<Shared> {
  const [installation] = await w.t.admin<{ id: string }[]>`select id from git_installations where org_id = ${A} limit 1`
  const installationId = installation?.id ?? crypto.randomUUID()
  if (!installation) await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection) values (${installationId}, ${A}, 'github', '7001', 'plant', 'Organization', 'all')`
  const repository = crypto.randomUUID()
  n++
  await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, clone_url, html_url, private, synced_at) values (${repository}, ${A}, ${installationId}, 'github', ${String(80_000 + n)}, ${`plant/desk-${n}`}, 'main', ${`https://github.com/plant/desk-${n}.git`}, ${`https://github.com/plant/desk-${n}`}, true, now())`
  const { id, session } = await workspaceWith([repository])
  for (const [who, role] of [[P.admin, 'editor'], [P.editor, 'editor'], [P.viewer, 'viewer']] as const) {
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role) values (${id}, ${A}, ${who.userId}, ${role}) on conflict do nothing`
    await isThere(id, who)
  }
  if (all.length > 0) await report(session, ...all)
  return { id, session }
}
/** Their page of the workspace is open. */
export async function isThere(workspaceId: string, who: Person, closedAt: Date | null = null): Promise<void> {
  const now = new Date(w.clock.now)
  await w.t.admin`delete from gateway_connections where workspace_id = ${workspaceId} and user_id = ${who.userId}`
  await w.t.admin`insert into gateway_connections (id, org_id, workspace_id, user_id, session_id, instance_id, opened_at, last_seen_at, closed_at) values (${crypto.randomUUID()}, ${A}, ${workspaceId}, ${who.userId}, ${crypto.randomUUID()}, 'test', ${now}, ${now}, ${closedAt})`
}

// ── the runner ───────────────────────────────────────────────────────────────

const runner = (session: string, route: string, body: object) =>
  app.request(`/internal/v1/runner/${route}`, { listener: 'internal', method: 'POST', headers: { authorization: `Bearer ${session}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const said = async <T>(res: Response): Promise<T> => {
  if (res.status !== 200) throw new Error(`answered ${res.status} ${await res.text()}`)
  return (await res.json()) as T
}
export const tryReport = (session: string, body: object) => runner(session, 'person-sources', body)
export const report = async (session: string, ...all: ReportedSource[]) => said<RunnerPersonSources>(await tryReport(session, { sources: all }))
export const askStates = (session: string, body: object) => runner(session, 'person-sources/states', body)
export const states = async (session: string, whom: PersonSourceFor, ...ids: string[]) => said<RunnerPersonSourceStates>(await askStates(session, { for: whom, ids }))

export interface Asked {
  source: string
  for: PersonSourceFor
  method?: string
  path?: string
  headers?: Record<string, string>
  body?: string
}
/** A call as the runner makes it. */
export const ask = (session: string, { body = '', ...call }: Asked, on = app): Promise<Response> =>
  Promise.resolve(
    on.request(PERSON_SOURCE_CALL_PATH, {
      listener: 'internal',
      method: 'POST',
      headers: { authorization: `Bearer ${session}`, 'content-type': PERSON_SOURCE_CALL_TYPE },
      body: `${JSON.stringify({ method: 'GET', path: '', headers: {}, ...call })}\n${body}`,
    }),
  )
/** Why it was not made; null: it was. */
export const noOf = (res: Response): string | null => res.headers.get(PERSON_SOURCE_NO_HEADER)

/** What an MCP client in the workspace does, for one person at one source. */
export class Talk {
  session: string | null = null
  private id = 0
  constructor(readonly runner: string, readonly source: string, readonly whom: PersonSourceFor, readonly on = app) {}
  async say(method: string, params: object = {}, more: Partial<Asked> = {}): Promise<Response> {
    const res = await ask(this.runner, {
      source: this.source, for: this.whom, method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', ...(method.startsWith('notifications/') ? {} : { id: ++this.id }), method, params }),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(this.session ? { 'mcp-session-id': this.session } : {}) }, ...more,
    }, this.on)
    if (method === 'initialize') this.session = res.headers.get('mcp-session-id')
    return res
  }
  /** The text of a tool's answer. A session that is over begins anew, as a client does it. */
  async use(name: string, input: object = {}): Promise<string> {
    if (!this.session) await this.begin()
    let res = await this.say('tools/call', { name, arguments: input })
    if (res.status === 404 && noOf(res) === null) {
      await this.begin()
      res = await this.say('tools/call', { name, arguments: input })
    }
    if (res.status !== 200) throw new Error(noOf(res) ?? `answered ${res.status} ${await res.text()}`)
    const body = (await res.json()) as { result?: { content: Array<{ text: string }> }; error?: { message: string } }
    if (!body.result) throw new Error(body.error?.message)
    return body.result.content[0]!.text
  }
  private async begin(): Promise<void> {
    this.session = null
    const res = await this.say('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })
    if (res.status !== 200) throw new Error(noOf(res) ?? `answered ${res.status} ${await res.text()}`)
  }
}
export const whyNot = (work: Promise<unknown>): Promise<string> => work.then(() => 'it worked', (err: Error) => err.message)

// ── people ───────────────────────────────────────────────────────────────────

export const at = (workspace: Shared, slug: string) => `/workspaces/${workspace.id}/person-sources/${slug}`
export const look = async (workspace: Shared, slug: string, who: Person = P.owner): Promise<WorkspacePersonSource | null> => ok(await call('GET', at(workspace, slug), undefined, who)).source
/** An administrator's choice; the id of the source. */
export async function choose(workspace: Shared, slug: string, body: Partial<ChoosePersonSourceBody> = {}, who: Person = P.owner): Promise<string> {
  const now = await look(workspace, slug, who)
  const { source } = ok(await call('PUT', at(workspace, slug), { mode: 'own', version: now?.source?.version ?? null, ...body }, who)) as { source: WorkspacePersonSource }
  return source.source?.id ?? ''
}
export const me = (who: Person | null, method: string, path = '', body?: unknown) => app.call(who, method, `/api/v1/me/source-sign-ins${path}`, body)
export const mine = async (who: Person): Promise<MySource[]> => ok(await me(who, 'GET')).items
export const beginIn = async (who: Person, source: string, orgId = A): Promise<string> => ok(await me(who, 'POST', `/${orgId}/${source}`, {})).url
/** What the person does on the page of the service: where it sends them. */
export async function choosesThere(page: string, as: DeskPerson | 'nobody'): Promise<URL> {
  const res = await fetch(`${page}&who=${as}`, { redirect: 'manual' })
  if (res.status !== 302) throw new Error(`the desk answered ${res.status} ${await res.text()}`)
  return new URL(res.headers.get('location')!)
}
/** Where the way back leads: `result` and `source`. */
export async function comesBack(who: Person | null, to: URL): Promise<Record<string, string>> {
  const res = await app.call(who, 'GET', `${to.pathname}${to.search}`)
  if (res.status !== 303) throw new Error(`answered ${res.status} ${res.text}`)
  return Object.fromEntries(new URL(res.headers.get('location')!, 'https://app.test').searchParams)
}
export async function signIn(who: Person, source: string, as: DeskPerson): Promise<Record<string, string>> {
  return comesBack(who, await choosesThere(await beginIn(who, source), as))
}
export const audits = () => w.t.admin<{ action: string; actor_type: string; actor_id: string | null; target_id: string; details: any }[]>`select action, actor_type, actor_id, target_id, details from audit_events where org_id = ${A} and action like 'person_source.%' order by id`
