/**
 * SGN-10 through a real Bun server and the co-editing service: a guest with a role on a whole project, and everything that ends by
 * itself (docs/specs/guests.md, docs/adr/0028-guests-of-a-project.md).
 *
 * - what a Viewer, a Commenter and an Editor from outside do in the project, and that nothing else of the organisation is there;
 * - with the last day over, every way in is closed by the job of the next minute: pages, live document, events, API token, connected
 *   tool; and what they looked after waits for somebody, as it does from the moment a guest deletes their account;
 * - 14 days and 1 day before it, who gave the access is asked; an extension is in the audit log with who gave it;
 * - the review: what nobody confirmed is paused, and one click gives the same rights back;
 * - the last day of a member; the switch; the agent's allowance.
 *
 * The walk through every route is test/guest-project-routes.integration.ts. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { GUEST_LIMITS, GuestOrgs, MEMBERSHIP_DAYS_MAX, ProjectGuests, SpecActivityPage, type GuestEntry, type GuestProjectRole, type SpecActivityEntry } from '@nexgile/platform-client'
import { createCollabProvider, yjsAdapter, type CollabProvider, type CollabSocket } from '@nexgile/spec-editor'
import * as Y from 'yjs'
import { guestInvitationRows, guestRows } from '../../../../test/helpers/guests.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, BASE, uniqueEmail, type Answer, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { adminRestoreUser } from '../../../admin/restore.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { tellLeft } from '../../../handover/service.ts'
import { registerApiTokenHooks } from '../../../modules/api-tokens/hooks.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import type { SpecsVerb } from '../../activity.ts'
import { VERBS_FOR_GUESTS } from '../../activity-for-guests.ts'
import { areaWorld, type AreaWorld } from '../../areas/__tests__/world.ts'
import { startCollab, type CollabService } from '../../collab/index.ts'
import { registerCollabRightsHooks } from '../../collab/rights.ts'
import { createProject, putMember } from '../../store.ts'
import { expireGuests, guestExpiryEnv, type EndingCounts } from '../expiry.ts'

setDefaultTimeout(60_000)

const DAY = 86_400_000
const ORIGIN = new URL(BASE).origin
let s: AreaWorld
let app: WorldApp
let servers: RunningServers
let service: CollabService
let stopTokens: (() => void) | undefined
/** A second project of the organisation, whose name no guest of the first may ever read. */
let other: { id: string; key: string }
const providers: CollabProvider[] = []

beforeAll(async () => {
  s = await areaWorld()
  app = s.w.app({ config: { port: 0, internalPort: 0 } })
  const webSockets = new WebSocketRouteRegistry()
  service = await startCollab({
    db: s.w.t.db,
    config: { ...app.config.specsCollab, allowedOrigins: [ORIGIN], groupCommitMs: 20, roomUnloadMs: 200, materializeDebounceMs: 50, materializeMaxMs: 300 },
    logger: app.deps.logger,
    authenticator: app.deps.authenticator,
    audit: app.deps.auditSink,
    now: () => s.w.clock.now,
    webSockets,
    flags: s.w.deps.flags,
  })
  // as main.ts does: with a member gone their tokens stop and their documents close
  registerCollabRightsHooks()
  stopTokens = registerApiTokenHooks({ auditSink: s.w.deps.auditSink, logger: s.w.deps.logger })
  servers = startServers({ deps: app.deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets })
  other = await s.w.t.db.withOrg(
    s.A,
    async (tx) => {
      const by = { userId: s.P.owner.userId, source: 'person' as const }
      const p = await createProject(tx, s.sctx, by, { name: 'Blueprint of the vault', key: 'VAULT', visibility: 'private', description: 'Elsewhere' })
      await putMember(tx, s.sctx, by, p.id, s.P.whole.userId, 'editor')
      return { id: p.id, key: 'VAULT' }
    },
    { userId: s.P.owner.userId },
  )
}, 120_000)

afterEach(() => {
  for (const p of providers.splice(0)) p.destroy()
})
afterAll(async () => {
  stopTokens?.()
  await service?.close()
  servers?.forceClose()
  await s?.w.close()
}, 60_000)

const call = (who: Person, method: string, path: string, body?: unknown, via: Pick<WorldApp, 'call'> = s.w) => via.call(who, method, path, body)
const errorOf = (a: Answer) => ({ status: a.status, code: a.body?.error?.code, reason: a.body?.error?.details?.reason })
const dayFrom = (days: number, from = s.w.clock.now) => new Date(from + days * DAY).toISOString().slice(0, 10)
const tokenOf = (url: string) => new URL(url).hash.replace('#token=', '')
const invite = (email: string, body: Record<string, unknown> = {}, by = s.P.lead, via?: Pick<WorldApp, 'call'>) =>
  call(by, 'POST', s.of('/guests'), { email, role: 'editor', wholeProject: true, endsOn: dayFrom(60), ...body }, via)
const accept = (who: Person, url: string) => call(who, 'POST', '/api/v1/guest-invitations/accept', { token: tokenOf(url) })

/** Somebody from outside with a role on the project, who accepted. */
async function newGuest(role: GuestProjectRole = 'editor', body: Record<string, unknown> = {}, name = 'Gina Guest'): Promise<Person> {
  const who = await s.w.signIn(uniqueEmail('guest', 'client.test'))
  await s.w.t.admin`update users set display_name = ${name} where id = ${who.userId}`
  const made = await invite(who.email, { role, ...body })
  expect({ status: made.status, text: made.status === 201 ? '' : made.text }).toEqual({ status: 201, text: '' })
  expect((await accept(who, made.body.acceptUrl)).status).toBe(200)
  return who
}
const listed = async (by = s.P.lead) => ProjectGuests.parse((await call(by, 'GET', s.of('/guests'))).body).items
const entryOf = async (who: Person): Promise<GuestEntry | undefined> => (await listed()).find((g) => g.userId === who.userId)
const grantOf = async (who: Person) => (await entryOf(who))!.grants.find((g) => g.wholeProject)!
/** The job of one minute, at `now`. */
const minute = (now = s.w.clock.now): Promise<EndingCounts> => expireGuests({ ...guestExpiryEnv(s.w.deps), now: () => now })
const audits = async (action: string, who?: Person) =>
  ((await s.w.t.admin`select actor_type as "actorType", actor_id::text as actor, details from audit_events where org_id = ${s.A} and action = ${action} order by id`) as Array<{ actorType: string; actor: string | null; details: Record<string, unknown> }>).filter((e) => !who || e.actor === who.userId)
/** What somebody was notified of, the payload of each. */
const told = async (type: string, who: Person) =>
  ((await s.w.t.admin`select payload from notifications where type = ${type} and user_id = ${who.userId} order by created_at, id`) as Array<{ payload: Record<string, unknown> }>).map((n) => n.payload)

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(check: () => boolean | Promise<boolean>, what: string, ms = 8000): Promise<void> {
  const at = Date.now()
  while (!(await check())) {
    if (Date.now() - at > ms) throw new Error(`timed out waiting for ${what}`)
    await tick(10)
  }
}
const textOf = (p: CollabProvider) => yjsAdapter.toMarkdown(p.doc(), 'requirements')
async function open(who: Person, documentId: string): Promise<CollabProvider> {
  const p = createCollabProvider({
    documentId,
    doc: new Y.Doc(),
    kind: 'requirements',
    getTicket: async () => {
      const res = await call(who, 'POST', s.org(`/documents/${documentId}/collab-ticket`))
      if (res.status !== 201) throw Object.assign(new Error(`ticket ${res.status}`), { status: res.status })
      return res.body
    },
    createSocket: (url) => new WebSocket(url.replace('ws://localhost:8080', `ws://127.0.0.1:${servers.public.port}`), { headers: { origin: ORIGIN, cookie: who.cookie } } as unknown as string[]) as unknown as CollabSocket,
    backoff: { minMs: 50, maxMs: 200 },
  })
  providers.push(p)
  await until(() => ['synced', 'read-only'].includes(p.status()) && textOf(p).trim() !== '', 'the live document')
  return p
}
/** The project's events, as an open page reads them. */
async function events(who: Person): Promise<{ status: number; done: boolean }> {
  const res = await s.w.fetch(`${BASE}${s.of('/events')}`, { headers: { cookie: who.cookie, accept: 'text/event-stream' } })
  const out = { status: res.status, done: false }
  if (res.status !== 200 || !res.body) return { ...out, done: true }
  const reader = (res.body as ReadableStream<Uint8Array>).getReader()
  void (async () => {
    while (!(await reader.read()).done);
  })().catch(() => undefined).finally(() => (out.done = true))
  return out
}
const withToken = async (token: string, path: string) => (await s.w.fetch(`${BASE}${path}`, { headers: { authorization: `Bearer ${token}` } })).status
/** The projects a connected tool finds; the status of the refusal when it is not let in. */
async function toolProjects(token: string): Promise<string[] | string> {
  const client = new Client({ name: 'claude-code', version: '1' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => s.w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
    const res = (await client.callTool({ name: 'list_projects', arguments: {} })) as { structuredContent?: { items?: Array<{ key: string }>; projects?: Array<{ key: string }> } }
    return (res.structuredContent?.items ?? res.structuredContent?.projects ?? []).map((p) => p.key)
  } catch (err) {
    return String(err)
  } finally {
    await client.close().catch(() => undefined)
  }
}
/** What a tool answers through the MCP endpoint: its error, or that it answered. */
async function toolSays(token: string, name: string, args: Record<string, unknown>): Promise<string> {
  const client = new Client({ name: 'claude-code', version: '1' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => s.w.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }))
    const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text?: string }> }
    return res.isError ? (res.content[0]?.text ?? '') : 'answered'
  } finally {
    await client.close().catch(() => undefined)
  }
}
const flagsOff = async (key: string) => {
  const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([[key, { enabled: false }]])), logger: s.w.deps.logger })
  await flags.start()
  return s.w.app({ deps: { flags } })
}

describe('a role on the whole project', () => {
  test('is a Viewer, a Commenter or an Editor, until a day that must be named and is at most a year away', async () => {
    const email = uniqueEmail('new', 'client.test')
    const refused: Array<[Record<string, unknown>, number, string]> = [
      [{ endsOn: undefined }, 400, 'validation_failed'],
      [{ endsOn: dayFrom(-1) }, 400, 'validation_failed'],
      [{ endsOn: dayFrom(GUEST_LIMITS.maxDays + 1) }, 400, 'validation_failed'],
      [{ role: 'approver' }, 400, 'validation_failed'],
      [{ role: 'owner' }, 400, 'validation_failed'],
      [{ specId: s.shipping.specId }, 400, 'validation_failed'],
      [{ documentIds: [s.features.shipping] }, 400, 'validation_failed'],
      [{ withArea: true }, 400, 'validation_failed'],
    ]
    for (const [body, status, code] of refused) expect({ body, ...errorOf(await invite(email, body)) }).toEqual({ body, status, code, reason: undefined })
    // an Editor's role is on a project only
    expect((await call(s.P.lead, 'POST', s.of('/guests'), { email, role: 'editor', specId: s.shipping.specId })).status).toBe(400)
    // who may not manage the project's people gives nobody a role on it
    for (const [who, status] of [[s.P.com, 404], [s.P.nora, 404], [s.P.outsider, 404]] as const) expect((await invite(email, {}, who)).status).toBe(status)
    expect(await listed()).toEqual([])
  })

  test('the invitation names the project to the invited address only, and leads to it', async () => {
    const who = await s.w.signIn(uniqueEmail('guest', 'client.test'))
    const made = await invite(who.email, { message: 'Welcome aboard' })
    const look = async (by: Person) => (await call(by, 'POST', '/api/v1/guest-invitations/lookup', { token: tokenOf(made.body.acceptUrl) })).body
    expect(await look(who)).toMatchObject({ wholeProject: true, role: 'editor', endsOn: dayFrom(60), emailMatches: true, titles: ['Shop'], message: 'Welcome aboard' })
    expect(await look(s.P.outsider)).toMatchObject({ emailMatches: false, titles: [], message: null })
    // before a sign-in: who asks, and of which organisation, but neither the project, the message nor the address (QAL-1)
    const sender = () => s.w.call(null, 'POST', '/api/v1/invitations/sender', { token: tokenOf(made.body.acceptUrl) })
    const [named] = (await s.w.t.admin`select o.name as "orgName", u.display_name as "inviterName" from organizations o, users u where o.id = ${s.A} and u.id = ${s.P.lead.userId}`) as Array<Record<string, string>>
    expect((await sender()).body).toEqual(named)
    expect((await accept(who, made.body.acceptUrl)).body).toMatchObject({ projectKey: 'SHOP', documentId: null })
    expect(errorOf(await sender()).status).toBe(404)
    const [org] = GuestOrgs.parse((await call(who, 'GET', '/api/v1/me/guest-orgs')).body).items
    expect(org).toMatchObject({ orgId: s.A, projects: [{ key: 'SHOP', name: 'Shop', role: 'editor', endsOn: dayFrom(60) }] })
    // the organisation had another URL name before, and the links with it are in their emails
    expect(org).not.toHaveProperty('formerSlugs')
    const before = `before-${Date.now().toString(36)}`
    await s.w.t.admin`insert into org_slugs (slug, org_id, released_at) values (${before}, ${s.A}, now())`
    const told = async (by: Person) => GuestOrgs.parse((await call(by, 'GET', '/api/v1/me/guest-orgs')).body).items.map((o) => o.formerSlugs)
    expect(await told(who)).toEqual([[before]])
    expect(await told(s.P.outsider)).toEqual([])
    await s.w.t.admin`delete from org_slugs where slug = ${before}`
    // somebody who is a guest already gets the next role at once
    const again = await invite(who.email, { role: 'viewer' })
    expect([again.status, again.body.result]).toEqual([201, 'added'])
    expect((await entryOf(who))!.grants.map((g) => [g.wholeProject, g.role])).toEqual([[true, 'viewer']])
  })

  test('each role does what its name says', async () => {
    const [vic, com, ed] = [await newGuest('viewer'), await newGuest('commenter'), await newGuest('editor')]
    const doc = s.pricing.docs.requirements!
    const thread = (who: Person) => call(who, 'POST', s.org(`/documents/${doc}/comment-threads`), { anchor: { type: 'document' }, body: 'Seen' })
    const item = (who: Person) => call(who, 'POST', s.of('/work-items'), { title: 'By a guest' })
    const spec = (who: Person) => call(who, 'POST', s.of('/specs'), { name: `Of ${who.userId.slice(-6)}`, type: 'feature', flow: 'requirements-first' })
    const status = async (who: Person) => [(await call(who, 'GET', s.of())).status, (await call(who, 'GET', s.org(`/documents/${doc}`))).status, (await thread(who)).status, (await item(who)).status, (await spec(who)).status]
    expect([await status(vic), await status(com), await status(ed)]).toEqual([
      [200, 200, 403, 403, 403],
      [200, 200, 201, 403, 403],
      [200, 200, 201, 201, 201],
    ])
    expect((await call(ed, 'GET', s.of())).body).toMatchObject({ key: 'SHOP', guest: true })
    // nobody approves for a whole project, not on the pages of single documents either
    for (const who of [vic, com, ed]) {
      const tried = [await call(who, 'POST', s.org(`/guest/documents/${doc}/approve`), { revision: 1 }), await call(who, 'GET', s.org(`/guest/documents/${doc}`)), await call(who, 'GET', s.org('/guest/documents'))]
      expect(tried.map((a) => a.status)).toEqual([404, 404, 200])
      expect(tried[2]!.body.items).toEqual([])
    }
    expect((await s.w.t.admin`select 1 from spec_phase_approvals where org_id = ${s.A}`).length).toBe(0)
    // an Editor types in the live document, and the others read along
    const [whole, live, along] = [await open(s.P.whole, doc), await open(ed, doc), await open(com, doc)]
    expect([live.status(), along.status()]).toEqual(['synced', 'read-only'])
    yjsAdapter.edit(live.doc(), 'requirements', (tr) => tr.insertText(' and a guest wrote it', Math.max(1, tr.doc.content.size - 2)), 'typing')
    await until(() => textOf(whole).includes('and a guest wrote it') && textOf(along).includes('and a guest wrote it'), 'the text at the others')
  })

  // #1777: their pages offered each of these, and the answer was "not found"
  test('an Editor settles open points, changes several test cases, links bugs to work, and writes the first product documents', async () => {
    const [ed, com] = [await newGuest(), await newGuest('commenter')]
    const made = async (path: string, body: unknown) => {
      const answer = await call(ed, 'POST', s.of(path), body)
      expect({ path, status: answer.status, text: answer.status === 201 ? '' : answer.text }).toEqual({ path, status: 201, text: '' })
      return answer.body
    }
    const { point } = await made('/open-points', { kind: 'assumption', title: 'Prices are net' })
    const { testCase } = await made('/test-cases', { title: 'A price of 0', steps: [{ action: 'Send 0', expected: 'Refused' }] })
    const { bug } = await made('/test-bugs', { title: 'Zero is taken', description: 'It is stored' })
    const at = s.of(`/open-points/${point.number}`)
    const tries = (who: Person) =>
      Promise.all([
        call(who, 'GET', `${at}/rests-on-it`),
        call(who, 'POST', s.of('/test-cases/bulk'), { ids: [testCase.id], status: 'active' }),
        call(who, 'POST', s.org(`/test-bugs/${bug.id}/work-items`), { create: true }),
        call(who, 'POST', `${at}/decisions`, { outcome: 'confirmed', decision: 'They are net', reason: 'The shop says so', updatedAt: point.updatedAt }),
      ])
    // a Commenter reads what rests on it, and is refused the rest by their role
    expect((await tries(com)).map((a) => a.status)).toEqual([200, 403, 403, 403])
    const [rests, bulk, linked, decided] = await tries(ed)
    expect([rests!.status, bulk!.body?.changed, linked!.status, decided!.body?.point?.state ?? decided!.text]).toEqual([200, 1, 201, 'confirmed'])
    expect((await call(ed, 'POST', s.of('/documents/starter-set'), {})).status).toBeLessThan(300)
    // a run by the agent is on a machine of the organisation, and stays its members'
    const { run } = await made('/test-runs', { name: 'By hand', caseIds: [testCase.id] })
    expect((await call(ed, 'GET', s.org(`/test-runs/${run.id}/agent-run`))).status).toBe(404)
  })

  test('an Editor reads the API contracts of a spec: the page offers no change that they would be refused, and names no repository', async () => {
    const ed = await newGuest()
    const contracts = s.org(`/specs/${s.pricing.specId}/contracts`)
    const made = await call(s.P.whole, 'POST', contracts, { name: 'orders.yaml' })
    expect(made.status).toBe(201)
    const [inst, repo, link, at] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date(s.w.clock.now)]
    await s.w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
      values (${inst}, ${s.A}, 'github', '810001', 'acme-guests', 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${s.P.owner.userId}, ${at}, ${at})`
    await s.w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
      values (${repo}, ${s.A}, ${inst}, 'github', '960001', 'acme-guests/shop', 'main', true, 'https://github.com/acme-guests/shop', 'https://github.com/acme-guests/shop.git', ${at}, ${at})`
    await s.w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id) values (${link}, ${s.A}, ${s.project.id}, ${repo})`
    await s.w.t.admin`update spec_documents set repository_id = ${link}, repository_path = 'services/orders.yaml' where id = ${made.body.id}`
    const read = async (who: Person) => {
      const { items, mayEdit } = (await call(who, 'GET', contracts)).body
      return { mayEdit, items: items.map((i: { name: string; repository: unknown }) => [i.name, i.repository]) }
    }
    expect(await read(s.P.whole)).toEqual({ mayEdit: true, items: [['orders.yaml', { repositoryId: link, path: 'services/orders.yaml' }]] })
    expect(await read(ed)).toEqual({ mayEdit: false, items: [['orders.yaml', null]] })
    const one = s.org(`/contracts/${made.body.id}`)
    for (const [method, path, body] of [['POST', contracts, { name: 'mine.yaml' }], ['PATCH', one, { name: 'mine.yaml' }], ['DELETE', one, undefined], ['GET', `${one}/compare?base=repository`, undefined]] as const)
      expect({ method, path, status: (await call(ed, method, path, body)).status }).toEqual({ method, path, status: 404 })
  })

  test('an Editor reads where the approvals of a spec stand, and is offered none of what only members do, whatever the spec lets Editors do', async () => {
    const [ed, spec] = [await newGuest(), `/specs/${s.pricing.specId}`]
    const policy = (approverRoles: string[]) => call(s.P.lead, 'PATCH', s.org(`${spec}/approval-policy`), { approverRoles })
    expect((await policy(['owner', 'admin', 'editor'])).status).toBe(200)
    const read = async (who: Person) => {
      const { mayManagePolicy, mayRequestReview, phases } = (await call(who, 'GET', s.org(`${spec}/approvals`))).body
      return { mayManagePolicy, mayRequestReview, mayApprove: phases.map((one: { mayApprove: boolean }) => one.mayApprove).includes(true), mayReopen: phases.map((one: { mayReopen: boolean }) => one.mayReopen).includes(true) }
    }
    expect(await read(s.P.whole)).toMatchObject({ mayManagePolicy: false, mayRequestReview: true, mayApprove: true })
    expect(await read(ed)).toEqual({ mayManagePolicy: false, mayRequestReview: false, mayApprove: false, mayReopen: false })
    expect((await call(ed, 'POST', s.org(`${spec}/phases/requirements/review-requests`), { userIds: [s.P.whole.userId] })).status).toBe(404)
    expect((await policy(['owner', 'admin'])).status).toBe(200)
  })

  test('the file of a design document that an Editor makes stands where a member’s does, though they are shown no repository', async () => {
    const project = await s.w.t.db.withOrg(s.A, (tx) => createProject(tx, s.sctx, { userId: s.P.owner.userId, source: 'person' }, { name: 'With code', key: 'CODE', visibility: 'private', description: '' }), { userId: s.P.owner.userId })
    const [git, connected] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    const installation = Bun.randomUUIDv7()
    await s.w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type) values (${installation}, ${s.A}, 'github', ${`i-${installation}`}, 'acme', 'Organization')`
    await s.w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${git}, ${s.A}, ${installation}, 'github', ${`r-${git}`}, 'acme/shop', 'main', true, 'https://git.test/acme/shop', 'https://git.test/acme/shop.git', now())`
    await s.w.t.admin`insert into spec_project_repositories (id, org_id, project_id, git_repository_id, specs_root, steering_root) values (${connected}, ${s.A}, ${project.id}, ${git}, 'docs/specs', 'docs/guides')`
    const ed = await s.w.signIn(uniqueEmail('design', 'client.test'))
    await guestRows(s.w.t.admin, { orgId: s.A, projectId: project.id, by: s.P.owner.userId, userId: ed.userId, email: ed.email, role: 'editor', now: s.w.clock.now })
    const of = `/spec-projects/${project.id}`
    const make = (who: Person, body: Record<string, unknown>) => call(who, 'POST', s.org(`${of}/documents`), { title: 'Text', ...body })
    expect((await call(ed, 'GET', s.org(`${of}/repositories`))).status).toBe(404)
    const place = async (answer: Awaited<ReturnType<typeof make>>) => {
      expect([answer.status, answer.status === 201 ? '' : answer.text]).toEqual([201, ''])
      return ((await s.w.t.admin`select repository_id::text as repository, export_path as path from spec_documents where id = ${answer.body.id}`) as Array<{ repository: string; path: string }>)[0]
    }
    const made = await make(ed, { kind: 'system_design', name: 'cart', scope: 'service' })
    expect(await place(made)).toEqual({ repository: connected, path: 'docs/guides/design-cart.md' })
    expect(await place(await make(s.P.owner, { kind: 'system_design', name: 'till', scope: 'service' }))).toEqual({ repository: connected, path: 'docs/guides/design-till.md' })
    // two documents would write one file, in the folder that the guest does not see
    expect((await make(ed, { kind: 'product', name: 'design-cart' })).status).toBe(409)
    expect((await make(ed, { kind: 'system_design', name: 'again', scope: 'service', exportPath: 'docs/guides/design-cart.md' })).status).toBe(409)
    // the file of a design that has a repository can be moved by them, and stays in that one
    expect((await call(ed, 'PATCH', s.org(`/documents/${made.body.id}`), { exportPath: 'docs/guides/cart.md' })).status).toBe(200)
    expect(await place(made)).toEqual({ repository: connected, path: 'docs/guides/cart.md' })
  })

  test('the organisation’s rules for personal data are told to who writes for it, a guest too; nobody else outside', async () => {
    const [com, stranger] = [await newGuest('commenter'), await s.w.signIn(uniqueEmail('nobody', 'client.test'))]
    const one = await s.w.signIn(uniqueEmail('reader', 'client.test'))
    await guestRows(s.w.t.admin, { orgId: s.A, projectId: s.project.id, documentId: s.shipping.docs.requirements!, by: s.P.lead.userId, userId: one.userId, email: one.email, role: 'commenter', now: s.w.clock.now })
    const path = s.org('/settings/personal-data')
    const before = (await call(s.P.owner, 'GET', path)).body.policy
    const policy = { ...before, iban: 'refuse', email: 'mask' }
    expect((await call(s.P.owner, 'PUT', path, { policy })).status).toBe(200)
    try {
      for (const who of [com, one]) expect((await call(who, 'GET', path)).body).toEqual({ policy, checking: true })
      expect([(await call(stranger, 'GET', path)).status, (await call(com, 'PUT', path, { policy: before })).status, (await call(one, 'PUT', path, { policy: before })).status]).toEqual([404, 404, 404])
    } finally {
      await call(s.P.owner, 'PUT', path, { policy: before })
    }
  })

  test('an Editor from outside sees no other project, member, setting or connection of the organisation', async () => {
    const ed = await newGuest()
    for (const path of ['', '/members', '/invitations', '/guests', '/guest-settings', '/audit', '/api-tokens', '/workspaces', `/spec-projects/${other.id}`, `/spec-projects/${other.id}/specs`, `/spec-projects/${other.id}/members`])
      expect({ path, status: (await call(ed, 'GET', s.org(path))).status }).toEqual({ path, status: 404 })
    expect((await call(ed, 'GET', s.org('/spec-projects'))).body.items.map((p: { key: string }) => p.key)).toEqual(['SHOP'])
    // of their own project neither its people's list to manage, its guests nor its settings
    for (const [method, path, body] of [
      ['GET', '/guests', undefined],
      ['POST', '/guests', { email: uniqueEmail('friend', 'client.test'), role: 'viewer', wholeProject: true, endsOn: dayFrom(3) }],
      ['PUT', `/members/${s.P.nora.userId}`, { role: 'viewer' }],
      ['PATCH', '', { name: 'Taken over' }],
      ['DELETE', '', undefined],
    ] as const)
      expect({ method, path, status: (await call(ed, method, s.of(path), body)).status }).toEqual({ method, path, status: 404 })
    // what they search and list says nothing of it either
    for (const path of [s.org('/specs-search?q=vault'), s.of('/work-items'), s.of('/activity'), s.of('')]) expect({ path, vault: (await call(ed, 'GET', path)).text.toLowerCase().includes('vault') }).toEqual({ path, vault: false })
  })

  test('the activity tells them what happened in the places that are theirs and what they did, and nothing of other guests, the feedback or the roadmap', async () => {
    const [ed, viewer] = [await newGuest(), await newGuest('viewer', {}, 'Vera Guest')]
    const feed = async (who: Person, query = '') => SpecActivityPage.parse((await call(who, 'GET', s.of(`/activity${query}`))).body)
    const verbsOf = async (who: Person, query = '') => (await feed(who, query)).items.map((e) => e.verb)
    const made = async (path: string, body: unknown, by = s.P.lead) => {
      const res = await call(by, 'POST', s.of(path), body)
      expect({ path, status: res.status, text: res.status === 201 ? '' : res.text }).toEqual({ path, status: 201, text: '' })
      return res.body
    }
    await made('/work-items', { title: 'Before' })
    await made('/feedback', { title: 'Too slow', body: 'It takes long.' })
    await made('/phases', { name: 'Autumn' })
    await invite(uniqueEmail('friend', 'client.test'), { role: 'viewer' })
    await made('/work-items', { title: 'By the guest' }, ed)
    await made('/specs', { name: 'Told to guests', type: 'feature' })

    const [told, all] = [await verbsOf(viewer, '?limit=100'), await verbsOf(s.P.whole, '?limit=100')]
    // a member reads all of it; a guest the same without what is not theirs, in the same order
    expect(all.slice(0, 6)).toEqual(['specs.spec.created', 'specs.work_item.created', 'specs.guest.invited', 'specs.phase.created', 'specs.feedback.created', 'specs.work_item.created'])
    expect(told.slice(0, 3)).toEqual(['specs.spec.created', 'specs.work_item.created', 'specs.work_item.created'])
    expect(told).toEqual(all.filter((verb) => VERBS_FOR_GUESTS.includes(verb as SpecsVerb)).slice(0, told.length))
    expect(told.filter((verb) => /guest|feedback|repository|tracker|automation|member|settings/.test(verb))).toEqual([])

    // page by page nothing is left out and nothing comes twice, though rows between are not theirs
    const ids: string[] = []
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page: { items: SpecActivityEntry[]; nextCursor: string | null } = await feed(viewer, `?limit=2${cursor ? `&cursor=${cursor}` : ''}`)
      ids.push(...page.items.map((e) => e.id))
      cursor = page.nextCursor
    }
    expect(ids.slice(0, told.length)).toEqual((await feed(viewer, '?limit=100')).items.map((e) => e.id))
    expect(new Set(ids).size).toBe(ids.length)

    // what they did themselves is told to them, whatever it is about, and to no other guest
    await made('/views', { name: 'Mine', kind: 'table', query: {}, shared: true }, ed)
    const own = (await feed(ed, '?limit=100')).items.filter((e) => !VERBS_FOR_GUESTS.includes(e.verb as SpecsVerb))
    expect(own.map((e) => [e.verb, e.actorUserId])).toEqual([['specs.view.created', ed.userId]])
    expect((await feed(viewer, '?limit=100')).items.some((e) => own.some((mine) => mine.id === e.id))).toBe(false)
  })

  test('is one of 50 for a project, and a guest of the plan like any other', async () => {
    const rows = async () => Number(((await s.w.t.admin`select count(*)::int as n from org_guest_grants where project_id = ${s.project.id} and spec_id is null and document_id is null and ended_at is null`) as Array<{ n: number }>)[0]!.n)
    const missing = GUEST_LIMITS.perProject - (await rows())
    const filled: string[] = []
    for (let i = 0; i < missing; i++)
      filled.push((await guestInvitationRows(s.w.t.admin, { orgId: s.A, projectId: s.project.id, email: uniqueEmail(`fill${i}`, 'client.test'), by: s.P.lead.userId, role: 'viewer', now: s.w.clock.now })).invitationId)
    const res = await invite(uniqueEmail('last', 'client.test'))
    expect([res.status, res.body.error?.code, res.body.error?.details]).toEqual([422, 'limit_reached', expect.objectContaining({ limit: 'guests_per_project', max: GUEST_LIMITS.perProject })])
    for (const id of filled) expect((await call(s.P.lead, 'DELETE', s.of(`/guest-invitations/${id}`))).status).toBe(204)
  })

  test('is not given while the switch is off, and lets nobody in', async () => {
    const ed = await newGuest()
    const off = await flagsOff('specs.project_guests')
    expect(errorOf(await invite(uniqueEmail('new', 'client.test'), {}, s.P.lead, off))).toEqual({ status: 403, code: 'feature_disabled', reason: undefined })
    expect((await call(ed, 'GET', s.of(), undefined, off)).status).toBe(404)
    // a document is given as before
    expect((await call(s.P.lead, 'POST', s.of('/guests'), { email: uniqueEmail('reader', 'client.test'), role: 'viewer', documentIds: [s.features.shipping] }, off)).status).toBe(201)
    expect((await call(ed, 'GET', s.of())).status).toBe(200)
  })
})

describe('a connected tool of a guest', () => {
  test('a tool that is made for members says so, and not that the guest is "no longer a member"', async () => {
    const guest = await newGuest('editor')
    const token = (await issueTestGrant({ db: s.w.t.db, userId: guest.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(s.w.clock.now) })).accessToken
    expect(await toolSays(token, 'list_work_items', { project: 'SHOP' })).toBe('answered')
    expect(await toolSays(token, 'list_open_points', { project: 'SHOP' })).toMatch(/^forbidden: You are a guest of [a-z0-9-]+: this tool is for its members only\.$/)
  })
})

describe('the last day', () => {
  test('with it over, every way in is closed by the next minute, and what they looked after waits for somebody', async () => {
    const ed = await newGuest('editor', { endsOn: dayFrom(0) }, 'Edda Extern')
    const stays = await newGuest('viewer', { endsOn: dayFrom(30) })
    const made = await call(ed, 'POST', s.org('/me/api-tokens'), { name: 'Script', scopes: ['specs:read', 'specs:write'], expiresInDays: 90 })
    expect(made.status).toBe(201)
    const token = made.body.token as string
    const tool = (await issueTestGrant({ db: s.w.t.db, userId: ed.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(s.w.clock.now) })).accessToken
    const item = await call(ed, 'POST', s.of('/work-items'), { title: 'Theirs', assigneeId: ed.userId })
    expect({ status: item.status, text: item.status === 201 ? '' : item.text }).toEqual({ status: 201, text: '' })
    const doc = s.shipping.docs.requirements!
    const [mine, hers] = [await open(ed, doc), await open(stays, doc)]
    const page = await events(ed)
    expect([page.status, await withToken(token, s.of('/test-cases')), await toolProjects(tool)]).toEqual([200, 200, ['SHOP']])

    // the whole of the last day they work
    const start = s.w.clock.now
    const over = Date.parse(`${dayFrom(1)}T00:00:00Z`)
    s.w.clock.now = over - 1000
    expect((await minute()).ended).toBe(0)
    expect((await call(ed, 'GET', s.of())).status).toBe(200)
    // the next one has begun, by less than a minute
    s.w.clock.now = over + 59_000
    expect((await minute()).ended).toBe(1)
    await until(() => mine.status() === 'denied' && page.done, 'the page to close', 5000)
    expect([(await call(ed, 'GET', s.of())).status, (await call(ed, 'POST', s.org(`/documents/${doc}/collab-ticket`))).status, (await events(ed)).status]).toEqual([404, 404, 404])
    expect(await withToken(token, s.of('/test-cases'))).toBe(401)
    expect(await toolProjects(tool)).not.toContain('SHOP')
    expect((await call(ed, 'POST', s.org('/me/api-tokens'), { name: 'Again', scopes: ['specs:read'] })).status).toBe(404)
    expect(GuestOrgs.parse((await call(ed, 'GET', '/api/v1/me/guest-orgs')).body).items).toEqual([])
    // the day that passed renews her connection too, and it may be under way just now
    await until(() => hers.status() === 'read-only', 'the page of the one who stays', 5000)
    expect((await call(stays, 'GET', s.of())).status).toBe(200)
    // SGN-9: the project says that somebody has to take it over
    const left = await call(s.P.lead, 'GET', s.of('/handover'))
    expect(left.body.items.map((p: { userId: string }) => p.userId)).toContain(ed.userId)
    expect((await audits('specs.guest.access_ended')).at(-1)).toMatchObject({ actorType: 'system', details: { reason: 'expired' } })
    expect((await audits('api_token.revoked')).at(-1)).toMatchObject({ actorType: 'system', details: { reason: 'member_removed' } })
    s.w.clock.now = start
  })

  test('a guest who deletes their account leaves what they looked after at once; told once, also when their last day comes; and it is theirs again when support brings them back', async () => {
    const hand = async () => ((await call(s.P.lead, 'GET', s.of('/handover'))).body.items as Array<{ userId: string; name: string; count: number }>).filter((p) => p.userId === ed.userId)
    const told = async () => (await s.w.t.admin`select payload->>'count' as count from notifications where org_id = ${s.A} and user_id = ${s.P.lead.userId} and type = 'handover.left' and payload->>'personName' = 'Gone Guest'`).length
    const tell = async () => {
      const jobs = (await s.w.t.admin`select id, payload from jobs where kind = 'handover.left' and org_id = ${s.A} and status = 'queued'`) as Array<{ id: string; payload: { at: string } }>
      for (const j of jobs) {
        await s.w.t.db.withOrg(s.A, (tx) => tellLeft(tx, s.w.deps.notifier, new Date(j.payload.at)))
        await s.w.t.admin`delete from jobs where id = ${j.id}`
      }
    }
    const ed = await newGuest('editor', { endsOn: dayFrom(5) }, 'Gone Guest')
    const items = await Promise.all(['One', 'Two'].map((title) => call(ed, 'POST', s.of('/work-items'), { title, assigneeId: ed.userId })))
    expect(items.map((i) => i.status)).toEqual([201, 201])
    expect(await hand()).toEqual([])

    expect((await call(ed, 'DELETE', '/api/v1/me')).status).toBe(202)
    expect(await hand()).toMatchObject([{ userId: ed.userId, name: 'Gone Guest', count: 2 }])
    await tell()
    expect(await told()).toBe(1)
    // nobody can give them more, and the list of the guests says why
    expect((await call(s.P.lead, 'GET', s.of('/members'))).body.guests.map((g: { userId: string }) => g.userId)).not.toContain(ed.userId)
    expect(await entryOf(ed)).toMatchObject({ accountDeleted: true })

    // brought back by support: theirs again
    expect((await adminRestoreUser({ ...s.w.deps, db: s.w.t.db } as never, ed.email, { reason: 'SUP-1', operator: 'ops@nexgile.test' })).kind).toBe('restored')
    expect(await hand()).toEqual([])
    expect((await entryOf(ed))!.accountDeleted).toBeUndefined()

    // deleted again, and their last day comes before the account is gone for good: that is nothing new
    const again = await s.w.signIn(ed.email)
    expect((await call(again, 'DELETE', '/api/v1/me')).status).toBe(202)
    await tell()
    const before = await told()
    expect((await minute(s.w.clock.now + 6 * DAY)).ended).toBeGreaterThan(0)
    await tell()
    expect([await told(), (await hand())[0]?.count]).toEqual([before, 2])
  })

  test('taken back by a person it ends at once, tokens too', async () => {
    const ed = await newGuest()
    const token = (await call(ed, 'POST', s.org('/me/api-tokens'), { name: 'Script', scopes: ['specs:read'] })).body.token as string
    const live = await open(ed, s.shipping.docs.requirements!)
    expect((await call(s.P.lead, 'DELETE', s.of(`/guest-grants/${(await grantOf(ed)).id}`))).status).toBe(204)
    await until(() => live.status() === 'denied', 'the page to close', 5000)
    expect([await withToken(token, s.of('/test-cases')), (await call(ed, 'GET', s.of())).status]).toEqual([401, 404])
  })

  test('14 days and 1 day before it, whoever gave the access is asked; once each', async () => {
    const guest = await newGuest('viewer', { endsOn: dayFrom(40) }, 'Asta Asked')
    const end = Date.parse(`${dayFrom(41)}T00:00:00Z`)
    const mine = async (who = s.P.lead) => (await told('guest.access_ending', who)).filter((p) => p.guestName === 'Asta Asked').map((p) => [p.days, p.endsOn])
    await minute(end - 14 * DAY - 60_000)
    expect(await mine()).toEqual([])
    await minute(end - 14 * DAY)
    await minute(end - 14 * DAY + 60_000)
    expect(await mine()).toEqual([[14, dayFrom(40)]])
    await minute(end - DAY)
    await minute(end - DAY + 60_000)
    expect(await mine()).toEqual([[14, dayFrom(40)], [1, dayFrom(40)]])
    expect([await mine(s.P.owner), await mine(s.P.whole), await told('guest.access_ending', guest)]).toEqual([[], [], []])
    // no answer: it ends
    expect((await minute(end)).ended).toBeGreaterThanOrEqual(1)
    expect(await entryOf(guest)).toBeUndefined()
  })

  test('who may not manage the project any more is not asked: its Owners and Admins are', async () => {
    const gone = await s.w.signIn(uniqueEmail('gone'))
    await addMember(s.w, s.A, gone, 'editor')
    await call(s.P.lead, 'PUT', s.of(`/members/${gone.userId}`), { role: 'admin' })
    const who = uniqueEmail('guest', 'client.test')
    const person = await s.w.signIn(who)
    await s.w.t.admin`update users set display_name = 'Nils Nobody' where id = ${person.userId}`
    const made = await invite(who, { role: 'viewer', endsOn: dayFrom(20) }, gone)
    expect((await accept(person, made.body.acceptUrl)).status).toBe(200)
    await call(s.P.lead, 'PUT', s.of(`/members/${gone.userId}`), { role: 'viewer' })
    await minute(s.w.clock.now + 8 * DAY)
    const about = async (p: Person) => (await told('guest.access_ending', p)).filter((x) => x.guestName === 'Nils Nobody').length
    expect([await about(gone), await about(s.P.lead)]).toEqual([0, 1])
  })

  test('an extension is in the audit log with who gave it, and asks again before the new end', async () => {
    const guest = await newGuest('commenter', { endsOn: dayFrom(10) }, 'Exa Tended')
    const grant = await grantOf(guest)
    const res = await call(s.P.owner, 'PATCH', s.of(`/guest-grants/${grant.id}`), { endsOn: dayFrom(100) })
    expect([res.status, (await grantOf(guest)).endsOn]).toEqual([200, dayFrom(100)])
    expect((await audits('specs.guest.access_changed', s.P.owner)).at(-1)).toMatchObject({ actorType: 'user', details: { grant_id: grant.id, from: 'commenter', to: 'commenter', ended_on_before: dayFrom(10), ends_on: dayFrom(100) } })
    await minute(s.w.clock.now + 11 * DAY)
    expect((await call(guest, 'GET', s.of())).status).toBe(200)
    await minute(Date.parse(`${dayFrom(101)}T00:00:00Z`) - 14 * DAY)
    expect((await told('guest.access_ending', s.P.lead)).filter((p) => p.guestName === 'Exa Tended').map((p) => p.endsOn)).toEqual([dayFrom(100)])
    for (const endsOn of [dayFrom(-1), dayFrom(GUEST_LIMITS.maxDays + 1), 'soon']) expect((await call(s.P.lead, 'PATCH', s.of(`/guest-grants/${grant.id}`), { endsOn })).status).toBe(400)
    expect((await call(guest, 'PATCH', s.of(`/guest-grants/${grant.id}`), { endsOn: dayFrom(200) })).status).toBe(404)
  })
})

describe('the review', () => {
  /** The rules of the organisation, with this review. */
  const rules = (body: Record<string, unknown>, who = s.P.owner) => call(who, 'PUT', s.org('/guest-settings'), { enabled: true, allowedDomains: [], allowWithSso: false, ...body })
  /** So many months from now, as the database counts them: three months after the 31st of January is the 30th of April, not the 1st of May. */
  const months = (n: number) => {
    const at = new Date(s.w.clock.now)
    const day = at.getUTCDate()
    at.setUTCMonth(at.getUTCMonth() + n)
    if (at.getUTCDate() !== day) at.setUTCDate(0)
    return at.getTime()
  }

  test('after three months the Owners are asked; 14 days later what nobody confirmed is paused, and one click gives the same back', async () => {
    const [ed, vic] = [await newGuest('editor', { endsOn: dayFrom(300) }), await newGuest('viewer', { endsOn: dayFrom(300) })]
    const soon = await newGuest('viewer', { endsOn: dayFrom(100) })
    const asked = async () => (await told('guest.review_due', s.P.lead)).length
    const before = await asked()
    await minute(months(3) - DAY)
    expect([await asked(), (await grantOf(ed)).confirmBy]).toEqual([before, undefined])
    const at = months(3) + DAY
    await minute(at)
    await minute(at + 60_000)
    expect(await asked()).toBe(before + 1)
    const by = new Date(at + GUEST_LIMITS.reviewDays * DAY).toISOString().slice(0, 10)
    expect([(await grantOf(ed)).confirmBy, (await grantOf(vic)).confirmBy, (await grantOf(soon)).confirmBy]).toEqual([by, by, undefined])
    // one of them is confirmed in time
    const ok = await call(s.P.lead, 'POST', s.of('/guest-grants/confirm'), { grantIds: [(await grantOf(vic)).id] })
    expect([ok.status, ok.body]).toEqual([200, { confirmed: 1, resumed: 0 }])
    expect((await grantOf(vic)).confirmBy).toBeUndefined()

    const token = (await call(ed, 'POST', s.org('/me/api-tokens'), { name: 'Script', scopes: ['specs:read'] })).body.token as string
    const live = await open(ed, s.shipping.docs.requirements!)
    // through the whole of the last day nothing happens
    await minute(Date.parse(`${by}T00:00:00Z`) + DAY - 1000)
    expect((await call(ed, 'GET', s.of())).status).toBe(200)
    expect((await minute(Date.parse(`${by}T00:00:00Z`) + DAY + 1000)).paused).toBeGreaterThanOrEqual(1)
    await until(() => live.status() === 'denied', 'the page to close', 5000)
    expect([(await call(ed, 'GET', s.of())).status, await withToken(token, s.of('/test-cases')), (await call(vic, 'GET', s.of())).status]).toEqual([404, 404, 200])
    // paused, not deleted: the same grant with its role and its day
    const paused = await grantOf(ed)
    expect(paused).toMatchObject({ role: 'editor', endsOn: dayFrom(300), pausedAt: expect.any(String) })
    expect((await told('guest.access_paused', s.P.lead)).at(-1)).toMatchObject({ projectKey: 'SHOP' })
    expect((await audits('specs.guest.access_paused')).at(-1)).toMatchObject({ actorType: 'system', details: { grant_id: paused.id } })
    const back = await call(s.P.lead, 'POST', s.of('/guest-grants/confirm'), { grantIds: [paused.id] })
    expect(back.body).toEqual({ confirmed: 1, resumed: 1 })
    expect(await grantOf(ed)).toEqual({ ...paused, pausedAt: undefined } as never)
    expect([(await call(ed, 'POST', s.of('/work-items'), { title: 'Back again' })).status, await withToken(token, s.of('/test-cases'))]).toEqual([201, 200])
    expect((await audits('specs.guest.access_confirmed', s.P.lead)).at(-1)).toMatchObject({ details: { grants: 1, resumed: 1 } })
  })

  test('only who manages the people of the project confirms, and only what is there', async () => {
    const guest = await newGuest('viewer', { endsOn: dayFrom(300) })
    const grant = await grantOf(guest)
    const confirm = (who: Person, grantIds: string[]) => call(who, 'POST', s.of('/guest-grants/confirm'), { grantIds })
    expect((await confirm(s.P.owner, [grant.id])).status).toBe(200)
    expect([(await confirm(s.P.nora, [grant.id])).status, (await confirm(guest, [grant.id])).status, (await confirm(s.P.outsider, [grant.id])).status, (await confirm(s.P.sue, [grant.id])).status]).toEqual([404, 404, 404, 404])
    expect((await confirm(s.P.whole, [grant.id])).status).toBe(403)
    expect((await confirm(s.P.lead, [])).status).toBe(400)
    expect((await confirm(s.P.lead, [grant.id, grant.id])).status).toBe(400)
    expect((await confirm(s.P.lead, [crypto.randomUUID()])).status).toBe(404)
  })

  test('how often is a setting of the organisation: every month, or never', async () => {
    expect((await rules({ reviewMonths: 13 })).status).toBe(400)
    expect((await rules({ reviewMonths: 1 }, s.P.lead)).status).toBe(403)
    expect((await rules({ reviewMonths: 1 })).body).toMatchObject({ reviewMonths: 1 })
    const guest = await newGuest('viewer', { endsOn: dayFrom(300) })
    expect((await rules({ reviewMonths: 0 })).status).toBe(200)
    await minute(months(4))
    expect((await grantOf(guest)).confirmBy).toBeUndefined()
    expect((await rules({ reviewMonths: 1 })).status).toBe(200)
    await minute(months(1) + DAY)
    expect((await grantOf(guest)).confirmBy).toBeDefined()
    // what is asked is no longer asked once nobody has to answer
    expect((await rules({})).body).toMatchObject({ reviewMonths: 1 })
    await rules({ reviewMonths: 3 })
  })
})

describe('the last day of a member', () => {
  const end = (who: Person, userId: string, body: unknown, via?: Pick<WorldApp, 'call'>) => call(who, 'PATCH', s.org(`/members/${userId}`), body, via)
  async function newMember(name: string): Promise<Person> {
    const who = await s.w.signIn(uniqueEmail('temp'))
    await addMember(s.w, s.A, who, 'editor')
    await s.w.t.admin`update users set display_name = ${name} where id = ${who.userId}`
    return who
  }

  test('is set by whoever may change the role, never an Owner’s, at most a year away; the audit log says who', async () => {
    const temp = await newMember('Tessa Temp')
    expect([(await end(s.P.owner, temp.userId, { endsOn: dayFrom(30) })).body.endsOn]).toEqual([dayFrom(30)])
    expect((await audits('member.end_changed', s.P.owner)).at(-1)).toMatchObject({ actorType: 'user', details: { from: null, to: dayFrom(30) } })
    for (const endsOn of [dayFrom(-1), dayFrom(MEMBERSHIP_DAYS_MAX + 2), 'soon']) expect({ endsOn, status: (await end(s.P.owner, temp.userId, { endsOn })).status }).toEqual({ endsOn, status: 400 })
    expect((await end(s.P.owner, temp.userId, {})).status).toBe(400)
    expect((await end(s.P.lead, temp.userId, { endsOn: dayFrom(5) })).status).toBe(403)
    expect((await end(s.P.owner, s.P.owner.userId, { endsOn: dayFrom(5) })).status).toBeGreaterThanOrEqual(400)
    expect((await end(s.P.outsider, temp.userId, { endsOn: dayFrom(5) })).status).toBe(404)
    const off = await flagsOff('specs.project_guests')
    expect(errorOf(await end(s.P.owner, temp.userId, { endsOn: dayFrom(40) }, off))).toMatchObject({ status: 403, code: 'feature_disabled' })
    // to have none is no news for the switch
    expect((await end(s.P.owner, temp.userId, { endsOn: null }, off)).body.endsOn ?? null).toBeNull()
  })

  test('who set it is asked 14 days and 1 day before; then they leave as if somebody had removed them', async () => {
    const temp = await newMember('Tom Temp')
    await call(s.P.lead, 'PUT', s.of(`/members/${temp.userId}`), { role: 'editor' })
    const token = (await call(temp, 'POST', s.org('/me/api-tokens'), { name: 'Script', scopes: ['specs:read'] })).body.token as string
    expect((await end(s.P.owner, temp.userId, { endsOn: dayFrom(20) })).status).toBe(200)
    expect(await withToken(token, s.of('/test-cases'))).toBe(200)
    const over = Date.parse(`${dayFrom(21)}T00:00:00Z`)
    const asked = async () => (await told('member.access_ending', s.P.owner)).filter((p) => p.memberName === 'Tom Temp').map((p) => p.days)
    await minute(over - 14 * DAY)
    await minute(over - 14 * DAY + 60_000)
    await minute(over - DAY)
    expect(await asked()).toEqual([14, 1])
    expect((await told('member.access_ending', s.P.admin)).filter((p) => p.memberName === 'Tom Temp')).toEqual([])
    const live = await open(temp, s.shipping.docs.requirements!)
    expect((await minute(over + 1000)).members).toBe(1)
    await until(() => live.status() === 'denied', 'the page to close', 5000)
    expect([(await call(temp, 'GET', s.org())).status, await withToken(token, s.of('/test-cases'))]).toEqual([404, 401])
    expect((await audits('member.removed')).at(-1)).toMatchObject({ actorType: 'system', details: { reason: 'last_day' } })
  })
})
