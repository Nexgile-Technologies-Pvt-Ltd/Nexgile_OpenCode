/**
 * CWK-1 on PostgreSQL through platform-api's routes: what a Cowork workspace knows of Specs by itself, and what its access may do.
 *
 * Covers: the projects a runner is told of (by repository, person, order; none for a workspace without one, for a person who
 * cannot open them, for a person of another organisation, all of a person's in the workspace of their own chats, for one who is not there, for an archived project; one that is
 * connected or taken away while the workspace lives), the access (15 minutes, bound to the workspace, only when asked for, its
 * token in no log line and no audit row), calls with it on `/mcp` as the person (reading an item with its requirement and its
 * design, the history says "Cowork", the project's skills, a Viewer who may read and not take the item), what ends it at the
 * next call (removed from the project, from the workspace, the organisation's setting, the kill switch), another organisation's
 * things (not found, also for a person of both), a person who was given one spec only, two people at once, the organisation's setting (roles, audit), bad input
 * (400, 401, 413) and the rate limit. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { RunnerSpecsAccess, SPECS_ACCESS_TTL_SECONDS } from '@nexgile/platform-client/internal'
import { auditRows } from '../../../test/helpers/audit-rows.ts'
import { guestRows } from '../../../test/helpers/guests.ts'
import { issueTestGrant } from '../../../test/helpers/oauth.ts'
import { authHeaders } from '../../../test/helpers/sign-in.ts'
import { addMember, BASE, createOrg, orgsWorld, uniqueEmail, type Answer, type OrgRef, type OrgsWorld, type Person, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import type { RunnerPrincipal } from '../../http/context.ts'
import { ApiError } from '../../http/errors.ts'
import { COWORK_CLIENT_ID, ensureCoworkClient } from '../../modules/oauth/cowork.ts'
import { listGrants } from '../../modules/oauth/grants.ts'
import type { RunnerControl } from '../../modules/runners/control.ts'
import { insertEvent, PERSONAL_CREATED } from '../../modules/runners/store.ts'
import { archiveProject, connectRepository, createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, removeMember, type SpecsContext } from '../../specs/store.ts'
import { putShare } from '../../specs/shares.ts'
import { createWorkItem } from '../../specs/work-items/service.ts'
import { COWORK_PRESENCE_HOURS, COWORK_SPECS_FLAG } from '../access.ts'

setDefaultTimeout(60_000)

const HOUR = 3_600_000
const run = Date.now().toString(36)
const REQUIREMENTS = `# Requirements Document: Checkout

## Requirements

### Requirement 1: Old baskets

**User Story:** As a shopper, I want my old basket back, so that I need not search again.

#### Acceptance Criteria

1. WHEN a basket is older than 30 days THE SYSTEM SHALL empty it
`
const DESIGN = '# Design Document: Checkout\n\n## Overview\n\nThe basket sweeper runs every night.\n'

let w: OrgsWorld
let app: WorldApp
let acme: OrgRef
let globex: OrgRef
let sctx: SpecsContext
const P = {} as Record<'olivia' | 'eddie' | 'mia' | 'victor' | 'nora' | 'gus' | 'both', Person>
const REPO = {} as Record<'shop' | 'tools' | 'bare' | 'far', string>
const PROJECT = {} as Record<'shop' | 'back' | 'secret' | 'far', { id: string; key: string }>
let item = ''
let farItem = ''

beforeAll(async () => {
  w = await orgsWorld()
  await ensureCoworkClient(w.t.db)
  for (const name of ['olivia', 'eddie', 'mia', 'victor', 'nora', 'gus', 'both'] as const) P[name] = await w.signIn(uniqueEmail(`cwk1-${name}`, 'cwk.test'))
  acme = await createOrg(w, P.olivia, 'Acme CWK', `acme-cwk-${run}`)
  globex = await createOrg(w, P.gus, 'Globex CWK', `globex-cwk-${run}`)
  for (const p of [P.eddie, P.mia, P.victor, P.nora, P.both]) await addMember(w, acme.id, p, 'editor')
  await addMember(w, globex.id, P.both, 'editor')
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  for (const [key, name] of [['shop', 'shop'], ['tools', 'tools'], ['bare', 'bare']] as const) REPO[key] = await repository(acme, P.olivia, name)
  REPO.far = await repository(globex, P.gus, 'far')
  PROJECT.shop = await project(acme, P.olivia, 'SHOP', 'Storefront checkout', [REPO.shop])
  // the same repository in a second project, which only Eddie has a role on besides its owner
  PROJECT.back = await project(acme, P.olivia, 'BACK', 'Back office', [REPO.shop, REPO.tools])
  PROJECT.secret = await project(acme, P.olivia, 'SECR', 'Secret plans', [REPO.tools])
  PROJECT.far = await project(globex, P.gus, 'FAR', 'Far away', [REPO.far])
  await member(PROJECT.shop, P.eddie, 'editor')
  await member(PROJECT.back, P.eddie, 'editor')
  await member(PROJECT.shop, P.mia, 'editor')
  await member(PROJECT.shop, P.victor, 'viewer')
  await member(PROJECT.shop, P.both, 'editor')
  item = await specWithItem(acme, P.olivia, PROJECT.shop)
  farItem = await specWithItem(globex, P.gus, PROJECT.far)
  app = runnerApp()
}, 120_000)

afterAll(async () => {
  // no access is in a log line, an answer kept by the platform or an audit row
  const text = [...(w?.lines ?? []), ...(app?.lines ?? [])].join('\n')
  const audit = ((await w.t.admin`select details::text as t from audit_events`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  expect([/ngat_[A-Za-z0-9_-]{20,}/.test(text), /ngat_[A-Za-z0-9_-]{20,}/.test(audit)]).toEqual([false, false])
  await w?.close()
}, 60_000)

// ---- helpers ----

async function repository(org: OrgRef, by: Person, name: string): Promise<string> {
  const [id, inst] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const at = new Date(w.clock.now)
  const full = `cwk-${run}/${name}`
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${inst}, ${org.id}, 'github', ${`cwk-${run}-${name}`}, ${`cwk-${run}-${name}`}, 'organization', 'selected', ${{ metadata: 'read' }}::jsonb, ${by.userId}, ${at}, ${at})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
    values (${id}, ${org.id}, ${inst}, 'github', ${`cwk-repo-${id}`}, ${full}, 'main', true, ${`https://github.com/${full}`}, ${`https://github.com/${full}.git`}, ${at}, ${at})`
  return id
}

const actorOf = (p: Person) => ({ userId: p.userId, source: 'person' as const })
const inOrg = <T>(org: OrgRef, p: Person, fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(org.id, fn, { userId: p.userId })

async function project(org: OrgRef, owner: Person, key: string, name: string, repositories: string[]): Promise<{ id: string; key: string }> {
  return inOrg(org, owner, async (tx) => {
    w.clock.now += 1000
    const made = await createProject(tx, sctx, actorOf(owner), { name, key, description: '', visibility: 'private' })
    for (const id of repositories) await connectRepository(tx, sctx, actorOf(owner), made.id, { gitRepositoryId: id })
    return { id: made.id, key: made.key }
  })
}
const member = (p: { id: string }, who: Person, role: 'editor' | 'viewer') => inOrg(acme, P.olivia, (tx) => putMember(tx, sctx, actorOf(P.olivia), p.id, who.userId, role))

async function specWithItem(org: OrgRef, owner: Person, p: { id: string; key: string }): Promise<string> {
  return inOrg(org, owner, async (tx) => {
    const { spec } = await createSpec(tx, sctx, actorOf(owner), p.id, { name: 'Checkout', type: 'feature', markdown: { requirements: REQUIREMENTS, design: DESIGN } })
    const made = await createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, actorOf(owner), p.id, { title: 'Empty old baskets', specId: spec.id, status: 'ready' })
    return `${p.key}-${made.number}`
  })
}

interface Presence {
  role?: 'editor' | 'viewer'
  /** Connected now, `n` hours ago, or never. */
  seen?: 'now' | 'never' | number
}

let workspaces = 0
/** A running workspace of `owner` with these repositories, and other people on its list. */
async function workspace(org: OrgRef, owner: Person, repositories: string[], others: Array<[Person, Presence?]> = []): Promise<string> {
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${org.id}, ${`cwk1-${++workspaces}`}, ${owner.userId}, 'interactive', 'running', 'running', ${now}, 'fake', ${now})`
  await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${org.id}, ${owner.userId}, 'owner', ${owner.userId}, ${now})`
  let position = 0
  for (const repo of repositories) await w.t.admin`insert into workspace_repositories (workspace_id, org_id, repository_id, position) values (${id}, ${org.id}, ${repo}, ${position++})`
  for (const [p, presence = {}] of others) {
    await w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by, created_at) values (${id}, ${org.id}, ${p.userId}, ${presence.role ?? 'editor'}, ${owner.userId}, ${now})`
    await connection(org, id, p, presence.seen ?? 'now')
  }
  return id
}

/** The workspace that Cowork makes for a person's own chats: known by the event of its creation. */
async function ownWorkspace(org: OrgRef, owner: Person, repositories: string[] = [], others: Array<[Person, Presence?]> = []): Promise<string> {
  const id = await workspace(org, owner, repositories, others)
  await w.t.db.withOrg(org.id, (tx) => insertEvent(tx, id, null, 'pending', PERSONAL_CREATED, { type: 'user', id: owner.userId }, new Date(w.clock.now)))
  return id
}

async function connection(org: OrgRef, workspaceId: string, p: Person, seen: Presence['seen']): Promise<void> {
  if (seen === 'never') return
  const at = new Date(w.clock.now - (typeof seen === 'number' ? seen * HOUR : 0))
  await w.t.admin`
    insert into gateway_connections (id, org_id, workspace_id, user_id, session_id, instance_id, opened_at, last_seen_at, closed_at, close_code)
    values (${crypto.randomUUID()}, ${org.id}, ${workspaceId}, ${p.userId}, ${Bun.randomUUIDv7()}, 'cwk1', ${at}, ${at}, ${seen === 'now' ? null : at}, ${seen === 'now' ? null : 1000})`
}

const instances = new Map<string, string>()
/** An app whose runners sign in as `runner-session:<orgId>:<workspaceId>` (PLT-15's own tokens are checked in runner-control tests). */
function runnerApp(): WorldApp {
  const real = w.deps.runnerControl
  const runnerControl = new Proxy(real, {
    get(target, key) {
      if (key !== 'authenticator') return Reflect.get(target, key)
      return {
        async authenticate({ request }: { request: Request }) {
          const m = /^Bearer runner-session:([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(request.headers.get('authorization') ?? '')
          if (!m) throw new ApiError('unauthenticated', 'The runner credential was refused.', { details: { reason: 'token_invalid' } })
          const key = `${m[1]}:${m[2]}`
          if (!instances.has(key)) instances.set(key, Bun.randomUUIDv7())
          return { kind: 'runner', runnerInstanceId: instances.get(key)!, orgId: m[1]!, workspaceId: m[2]!, homeWorkspaceId: m[2]!, credentialId: `c-${key}`, credential: 'session' } satisfies RunnerPrincipal
        },
      }
    },
  }) as RunnerControl
  return w.app({ deps: { runnerControl } })
}

const post = (org: OrgRef, workspaceId: string, body: string, headers: Record<string, string> = {}) =>
  app.request('/internal/v1/runner/specs-access', {
    listener: 'internal',
    method: 'POST',
    headers: { authorization: `Bearer runner-session:${org.id}:${workspaceId}`, 'content-type': 'application/json', ...headers },
    body,
  })

async function ask(org: OrgRef, workspaceId: string, who: { userId: string }, call = false): Promise<RunnerSpecsAccess> {
  const res = await post(org, workspaceId, JSON.stringify({ userId: who.userId, call }))
  const text = await res.text()
  if (res.status !== 200) throw new Error(`specs-access answered ${res.status} ${text.slice(0, 300)}`)
  expect(res.headers.get('cache-control')).toBe('no-store')
  return RunnerSpecsAccess.parse(JSON.parse(text))
}
const keysOf = (a: RunnerSpecsAccess) => a.projects.map((p) => p.key)
const NOTHING: RunnerSpecsAccess = { state: 'none', offBy: null, projects: [], access: null }

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

/** What the workspace's session gets with an access, as the MCP client of the engine calls it. */
async function session(token: string): Promise<Client> {
  const client = new Client({ name: 'nexgile-code', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  )
  await client.listTools()
  return client
}
const use = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as ToolResult
const codeOf = (r: ToolResult): string | null => (r.isError ? r.structuredContent.code : null)

async function withSession<T>(org: OrgRef, workspaceId: string, who: Person, fn: (c: Client, token: string) => Promise<T>): Promise<T> {
  const { access } = await ask(org, workspaceId, who, true)
  const client = await session(access!.token)
  try {
    return await fn(client, access!.token)
  } finally {
    await client.close()
  }
}

async function setKillSwitch(on: boolean): Promise<void> {
  await changeFlag(w.t.db, COWORK_SPECS_FLAG, () => ({ enabled: true, ...(on ? {} : { denyOrgs: [acme.id] }) }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: 'CWK-1 test' })
  await app.deps.flags.refresh()
}
const setting = (who: Person, enabled?: boolean): Promise<Answer> =>
  enabled === undefined ? app.call(who, 'GET', `/api/v1/orgs/${acme.id}/settings/cowork-specs`) : app.call(who, 'PUT', `/api/v1/orgs/${acme.id}/settings/cowork-specs`, { enabled })

// ---- what a workspace knows ----

describe('the projects a workspace knows', () => {
  test('those that its repositories belong to and that the person can open, with their page and repositories; no access unless it is asked for', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.eddie], [P.mia], [P.victor, { role: 'viewer' }]])
    const forEddie = await ask(acme, ws, P.eddie)
    expect(forEddie).toEqual({
      state: 'on',
      offBy: null,
      projects: [
        { id: PROJECT.shop.id, key: 'SHOP', name: 'Storefront checkout', path: `/o/${acme.slug}/specs/SHOP`, repositories: [`cwk-${run}/shop`] },
        { id: PROJECT.back.id, key: 'BACK', name: 'Back office', path: `/o/${acme.slug}/specs/BACK`, repositories: [`cwk-${run}/shop`] },
      ],
      access: null,
    })
    // Mia has no role in the second project: it is not named, and nothing says that there is one
    expect(keysOf(await ask(acme, ws, P.mia))).toEqual(['SHOP'])
    expect(JSON.stringify(await ask(acme, ws, P.mia))).not.toMatch(/BACK|Back office/)
    expect(keysOf(await ask(acme, ws, P.victor))).toEqual(['SHOP'])
  })

  test('several repositories: the projects in their order, one that has two of them once, each with its own', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.tools, REPO.shop], [[P.eddie]])
    const mine = await ask(acme, ws, P.olivia)
    expect(mine.projects.map((p) => [p.key, p.repositories])).toEqual([
      ['BACK', [`cwk-${run}/tools`, `cwk-${run}/shop`]],
      ['SECR', [`cwk-${run}/tools`]],
      ['SHOP', [`cwk-${run}/shop`]],
    ])
    expect(keysOf(await ask(acme, ws, P.eddie))).toEqual(['BACK', 'SHOP'])
  })

  test('nothing for a workspace without a project, and the same nothing for a person who cannot open one, who is not on the list, or is of another organisation', async () => {
    const bare = await workspace(acme, P.olivia, [REPO.bare])
    const none = await workspace(acme, P.olivia, [])
    const shop = await workspace(acme, P.olivia, [REPO.shop], [[P.nora]])
    for (const call of [false, true]) {
      expect(await ask(acme, bare, P.olivia, call)).toEqual(NOTHING)
      expect(await ask(acme, none, P.olivia, call)).toEqual(NOTHING)
      // Nora is in the workspace and in no project
      expect(await ask(acme, shop, P.nora, call)).toEqual(NOTHING)
      // Eddie may open the project and is not in the workspace
      expect(await ask(acme, shop, P.eddie, call)).toEqual(NOTHING)
      expect(await ask(acme, shop, P.gus, call)).toEqual(NOTHING)
      expect(await ask(acme, shop, { userId: Bun.randomUUIDv7() }, call)).toEqual(NOTHING)
    }
    // a runner of Globex that names Acme's workspace finds nothing there either
    expect(await ask(globex, shop, P.gus, true)).toEqual(NOTHING)
    expect(await ask(globex, shop, P.olivia, true)).toEqual(NOTHING)
  })

  test("the workspace of a person's own chats has no repository: it knows each project that they can open, the last worked on first, and no other", async () => {
    const forOlivia = await ownWorkspace(acme, P.olivia)
    const before = await ask(acme, forOlivia, P.olivia)
    expect([before.state, [...keysOf(before)].sort()]).toEqual(['on', ['BACK', 'SECR', 'SHOP']])
    expect(before.projects.find((p) => p.key === 'SHOP')).toEqual({ id: PROJECT.shop.id, key: 'SHOP', name: 'Storefront checkout', path: `/o/${acme.slug}/specs/SHOP`, repositories: [] })
    expect(before.projects.every((p) => p.repositories.length === 0)).toBe(true)
    // whichever was worked on last comes first
    for (const p of [PROJECT.secret, PROJECT.shop]) {
      w.clock.now += 1000
      await inOrg(acme, P.olivia, (tx) => createSpec(tx, sctx, actorOf(P.olivia), p.id, { name: `Worked on ${p.key}`, type: 'feature', markdown: { requirements: REQUIREMENTS } }))
      expect(keysOf(await ask(acme, forOlivia, P.olivia))[0]).toBe(p.key)
    }
    // Mia has a role in one project, Nora in none, and neither is told of more
    const [forMia, forNora] = [await ownWorkspace(acme, P.mia), await ownWorkspace(acme, P.nora)]
    expect(keysOf(await ask(acme, forMia, P.mia))).toEqual(['SHOP'])
    for (const call of [false, true]) expect(await ask(acme, forNora, P.nora, call)).toEqual(NOTHING)
    // a session there reads as the person, and only what they may
    await withSession(acme, forMia, P.mia, async (c) => {
      expect(codeOf(await use(c, 'get_work_item', { item }))).toBeNull()
      expect(codeOf(await use(c, 'list_work_items', { project: 'BACK' }))).toBe('not_found')
    })
    // nobody else gets anything there, not even somebody who came onto its list some other way
    const visited = await ownWorkspace(acme, P.both, [], [[P.eddie]])
    expect(keysOf(await ask(acme, visited, P.both))).toEqual(['SHOP'])
    expect(await ask(acme, visited, P.eddie, true)).toEqual(NOTHING)
    expect(await ask(acme, forMia, P.olivia, true)).toEqual(NOTHING)
  })

  test("a workspace of one's own chats with a repository goes by it while that has a project; an archived project is not among one's own", async () => {
    const eddies = await ownWorkspace(acme, P.eddie, [REPO.tools])
    expect((await ask(acme, eddies, P.eddie)).projects.map((p) => [p.key, p.repositories])).toEqual([['BACK', [`cwk-${run}/tools`]]])
    // one whose repository has no project goes by the person again
    const liv = await w.signIn(uniqueEmail('cwk1-liv', 'cwk.test'))
    await addMember(w, acme.id, liv, 'editor')
    const old = await project(acme, liv, 'OLDL', 'Old and gone', [])
    const livs = await ownWorkspace(acme, liv, [REPO.bare])
    expect(keysOf(await ask(acme, livs, liv))).toEqual(['OLDL'])
    await inOrg(acme, liv, (tx) => archiveProject(tx, sctx, actorOf(liv), old.id))
    expect(await ask(acme, livs, liv)).toEqual(NOTHING)
  })

  test('nothing for a person who was given one spec only: a member it is shared with, and a guest of the organisation', async () => {
    const { documents } = await inOrg(acme, P.olivia, async (tx) => {
      const { spec, documents } = await createSpec(tx, sctx, actorOf(P.olivia), PROJECT.back.id, { name: 'Shared alone', type: 'feature', markdown: { requirements: REQUIREMENTS } })
      return { spec, documents }
    })
    const requirements = documents.find((d) => d.kind === 'requirements')!
    const other = await w.signIn(uniqueEmail('cwk1-shared', 'cwk.test'))
    await addMember(w, acme.id, other, 'editor')
    await inOrg(acme, P.olivia, (tx) => putShare(tx, sctx, actorOf(P.olivia), requirements.id, other.userId, 'commenter'))
    // A guest is no member, so nobody can put them on a workspace's list; this row is there to see that it would give nothing
    const guest = await guestRows(w.t.admin, { orgId: acme.id, projectId: PROJECT.back.id, specId: requirements.specId!, email: uniqueEmail('cwk1-guest', 'guest.test'), by: P.olivia.userId, now: w.clock.now })
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[other]])
    for (const who of [other, { userId: guest.userId }]) {
      expect(await ask(acme, ws, who)).toEqual(NOTHING)
      expect(await ask(acme, ws, who, true)).toEqual(NOTHING)
    }
  })

  test('a project connected while the workspace lives is there at the next question; one that is archived, and a repository that was taken away, are not', async () => {
    const repo = await repository(acme, P.olivia, 'late')
    const ws = await workspace(acme, P.olivia, [repo])
    expect(await ask(acme, ws, P.olivia)).toEqual(NOTHING)
    const late = await project(acme, P.olivia, 'LATE', 'Late project', [repo])
    expect(keysOf(await ask(acme, ws, P.olivia))).toEqual(['LATE'])
    await w.t.admin`update repositories set removed_at = now() where id = ${repo}`
    expect(await ask(acme, ws, P.olivia)).toEqual(NOTHING)
    await w.t.admin`update repositories set removed_at = null where id = ${repo}`
    await inOrg(acme, P.olivia, (tx) => archiveProject(tx, sctx, actorOf(P.olivia), late.id))
    expect(await ask(acme, ws, P.olivia, true)).toEqual(NOTHING)
  })

  test('a runner may ask only for somebody who is there: the owner, who was connected in the last 24 hours, or who has a cloud run there', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.eddie, { seen: 'never' }], [P.mia, { seen: COWORK_PRESENCE_HOURS - 1 }], [P.victor, { role: 'viewer', seen: COWORK_PRESENCE_HOURS + 1 }]])
    expect((await ask(acme, ws, P.olivia, true)).access).not.toBeNull()
    expect((await ask(acme, ws, P.mia, true)).access).not.toBeNull()
    expect(await ask(acme, ws, P.eddie, true)).toEqual(NOTHING)
    expect(await ask(acme, ws, P.victor, true)).toEqual(NOTHING)
    // Eddie connects, and is known from then on; another workspace's connection says nothing about this one
    const elsewhere = await workspace(acme, P.olivia, [REPO.shop], [[P.eddie]])
    expect(await ask(acme, ws, P.eddie)).toEqual(NOTHING)
    expect(keysOf(await ask(acme, elsewhere, P.eddie))).toEqual(['SHOP', 'BACK'])
    await connection(acme, ws, P.eddie, 'now')
    expect(keysOf(await ask(acme, ws, P.eddie))).toEqual(['SHOP', 'BACK'])
  })

  test("a cloud run's person counts while it runs and for 24 hours after, without a browser", async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.eddie, { seen: 'never' }]])
    const [row] = (await w.t.admin`select id, project_id as "projectId" from work_items where org_id = ${acme.id} and project_id = ${PROJECT.shop.id} limit 1`) as Array<{ id: string; projectId: string }>
    const id = Bun.randomUUIDv7()
    const at = new Date(w.clock.now)
    await w.t.admin`
      insert into work_item_runs (id, org_id, project_id, work_item_id, requested_by, source, workspace_id, repository_id, status, budget_usd, created_at)
      values (${id}, ${acme.id}, ${row!.projectId}, ${row!.id}, ${P.eddie.userId}, 'person', ${ws}, ${REPO.shop}, 'running', 5, ${at})`
    expect(keysOf(await ask(acme, ws, P.eddie))).toEqual(['SHOP', 'BACK'])
    await w.t.admin`update work_item_runs set status = 'finished', finished_at = ${new Date(at.getTime() - 25 * HOUR)}, created_at = ${new Date(at.getTime() - 26 * HOUR)} where id = ${id}`
    expect(await ask(acme, ws, P.eddie)).toEqual(NOTHING)
  })
})

// ---- the access ----

describe('the access of a session', () => {
  test('lives 15 minutes, is bound to its workspace, cannot be renewed, and is not one of the person\'s connected apps', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.eddie]])
    const { access } = await ask(acme, ws, P.eddie, true)
    expect(access!.url).toBe(app.deps.config.specsAgent.mcpUrl)
    expect(new Date(access!.expiresAt).getTime() - w.clock.now).toBe(SPECS_ACCESS_TTL_SECONDS * 1000)
    expect(SPECS_ACCESS_TTL_SECONDS).toBeLessThanOrEqual(3600)
    const rows = (await w.t.admin`
      select t.kind, t.resource, t.scopes, t.cowork_org_id::text as org, t.cowork_workspace_id::text as ws from oauth_tokens t join oauth_grants g on g.id = t.grant_id
      where g.client_id = ${COWORK_CLIENT_ID} and g.user_id = ${P.eddie.userId}`) as Array<{ kind: string; ws: string }>
    // access tokens only: nothing that could make another one
    expect([...new Set(rows.map((r) => r.kind))]).toEqual(['access'])
    expect(rows.filter((r) => r.ws === ws)).toEqual([{ kind: 'access', resource: '/mcp', scopes: ['specs:read', 'specs:write'], org: acme.id, ws }] as never)
    const connected = await listGrants(w.t.db, P.eddie.userId, new Date(w.clock.now))
    expect(connected.grants.map((g) => g.client.id)).not.toContain(COWORK_CLIENT_ID)

    // not for the REST API, and over after its time
    const asBearer = () => ({ authorization: `Bearer ${access!.token}` })
    expect((await app.call(null, 'GET', `/api/v1/orgs/${acme.id}/specs/projects`, undefined, asBearer())).status).toBe(401)
    const ping = () => app.fetch(`${BASE}/mcp`, { method: 'POST', headers: { ...asBearer(), 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) })
    expect((await ping()).status).toBe(200)
    const now = w.clock.now
    w.clock.now += SPECS_ACCESS_TTL_SECONDS * 1000 + 1
    try {
      expect((await ping()).status).toBe(401)
    } finally {
      w.clock.now = now
    }
  })

  test('nobody signs in as this client: the authorization endpoint does not know it', async () => {
    const res = await app.fetch(`${BASE}/api/v1/oauth/authorize?response_type=code&client_id=${COWORK_CLIENT_ID}&redirect_uri=${encodeURIComponent('urn:nexgile:cowork')}&code_challenge=${'a'.repeat(43)}&code_challenge_method=S256&resource=${encodeURIComponent(`${BASE}/mcp`)}`)
    // the web app's error page, never the client's address
    expect([res.status, res.headers.get('location')]).toEqual([302, expect.stringContaining('unknown_client')])
    expect(res.headers.get('location')).not.toContain('urn:')
  })

  test('"build SHOP-1" in the first session: the item, its requirement and its design are read, and the item is taken by the person through Cowork', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.eddie]])
    await withSession(acme, ws, P.eddie, async (c) => {
      const read = await use(c, 'get_work_item', { item })
      expect([codeOf(read), read.structuredContent.title, read.structuredContent.status]).toEqual([null, 'Empty old baskets', 'ready'])
      const documents = read.structuredContent.spec.documents as Array<{ id: string; kind: string }>
      const text = async (kind: string) => (await use(c, 'read_spec_document', { document: documents.find((d) => d.kind === kind)!.id })).structuredContent.markdown as string
      expect(await text('requirements')).toContain('older than 30 days')
      expect(await text('design')).toContain('basket sweeper')
      const taken = await use(c, 'update_work_item_status', { item, status: 'in_progress', expectedVersion: read.structuredContent.version, requestId: 'shop-1-claim' })
      expect(codeOf(taken)).toBeNull()
      // the same request twice changes nothing more
      expect((await use(c, 'update_work_item_status', { item, status: 'in_progress', expectedVersion: read.structuredContent.version, requestId: 'shop-1-claim' })).structuredContent).toEqual(taken.structuredContent)
      const [event] = (await w.t.admin`select actor_user_id::text as "userId", source, to_jsonb(e) as row from work_item_events e where org_id = ${acme.id} order by at desc, id desc limit 1`) as Array<{ userId: string; source: string; row: Record<string, unknown> }>
      expect([event!.userId, event!.source, JSON.stringify(event!.row)]).toEqual([P.eddie.userId, 'mcp', expect.stringContaining('"Cowork"')])
    })
    const calls = (await auditRows(w.t.admin, acme.id, 'mcp.tool_called')).filter((r) => (r.details as { clientId?: string }).clientId === COWORK_CLIENT_ID)
    expect(calls.length).toBeGreaterThanOrEqual(4)
  })

  test("a session has a coding agent's tools and the project's skills, and none of the tools of the chat", async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.eddie], [P.nora]])
    await withSession(acme, ws, P.eddie, async (c) => {
      const names = (await c.listTools()).tools.map((t) => t.name)
      for (const wanted of ['get_work_item', 'list_work_items', 'search_specs', 'link_pull_request', 'list_skills', 'read_skill']) expect(names).toContain(wanted)
      for (const chat of ['propose_document', 'ask_questions', 'open_repository', 'search_web', 'set_workflow_state', 'record_test_result', 'read_chat_attachment']) expect(names).not.toContain(chat)
      // it sees one organisation, so no tool asks which
      expect((await c.listTools()).tools.filter((t) => 'organisation' in (t.inputSchema.properties ?? {}))).toEqual([])
      const skills = await use(c, 'list_skills', { project: 'SHOP' })
      expect(codeOf(skills)).toBeNull()
      const first = skills.structuredContent.skills[0] as { name: string }
      expect((await use(c, 'read_skill', { project: 'SHOP', skill: first.name })).structuredContent.instructions.length).toBeGreaterThan(100)
      expect(codeOf(await use(c, 'propose_document', {}))).toBe('forbidden')
    })
  })

  test('a Viewer reads the item and may not take it', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.victor, { role: 'viewer' }]])
    await withSession(acme, ws, P.victor, async (c) => {
      const read = await use(c, 'get_work_item', { item })
      expect(codeOf(read)).toBeNull()
      const taken = await use(c, 'update_work_item_status', { item, status: 'in_review', note: 'done', expectedVersion: read.structuredContent.version, requestId: 'shop-1-viewer' })
      expect(codeOf(taken)).toBe('forbidden')
      expect(codeOf(await use(c, 'add_comment', { item, body: 'A viewer may comment or not as in the web app.', requestId: 'shop-1-viewer-note' }))).toBe('forbidden')
    })
  })

  test('two people in one workspace at once: each reads as themselves', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.eddie], [P.mia]])
    await Promise.all([
      withSession(acme, ws, P.eddie, async (c) => {
        expect(((await use(c, 'list_projects')).structuredContent.projects as Array<{ key: string }>).map((p) => p.key).sort()).toEqual(['BACK', 'SHOP'])
        expect((await use(c, 'whoami')).structuredContent.user.id).toBe(P.eddie.userId)
      }),
      withSession(acme, ws, P.mia, async (c) => {
        expect(((await use(c, 'list_projects')).structuredContent.projects as Array<{ key: string }>).map((p) => p.key)).toEqual(['SHOP'])
        expect((await use(c, 'whoami')).structuredContent.user.id).toBe(P.mia.userId)
      }),
    ])
  })
})

// ---- another organisation ----

describe('another organisation', () => {
  test("Gus of Globex cannot get an access in Acme's workspace, and Globex's own workspace does not read Acme's item", async () => {
    const shop = await workspace(acme, P.olivia, [REPO.shop])
    expect(await ask(acme, shop, P.gus, true)).toEqual(NOTHING)
    const far = await workspace(globex, P.gus, [REPO.far])
    await withSession(globex, far, P.gus, async (c) => {
      expect(codeOf(await use(c, 'get_work_item', { item: farItem }))).toBeNull()
      expect(codeOf(await use(c, 'get_work_item', { item }))).toBe('not_found')
      expect(codeOf(await use(c, 'get_work_item', { item, organisation: acme.slug }))).toBe('not_found')
    })
  })

  test("a person of both organisations reads only the workspace's: the other one is not there, whoever asks", async () => {
    const far = await workspace(globex, P.gus, [REPO.far], [[P.both]])
    await inOrg(globex, P.gus, (tx) => putMember(tx, sctx, actorOf(P.gus), PROJECT.far.id, P.both.userId, 'editor'))
    await withSession(globex, far, P.both, async (c) => {
      expect((await use(c, 'whoami')).structuredContent.organisations.map((o: { slug: string }) => o.slug)).toEqual([globex.slug])
      expect(codeOf(await use(c, 'get_work_item', { item }))).toBe('not_found')
      expect(codeOf(await use(c, 'search_specs', { query: 'basket', organisation: acme.slug }))).toBe('not_found')
    })
  })
})

// ---- what ends it ----

describe('what ends the access of a session that runs', () => {
  test('removed from the project: the next call finds nothing, and so does the next question', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.nora]])
    await member(PROJECT.shop, P.nora, 'editor')
    await withSession(acme, ws, P.nora, async (c) => {
      expect(codeOf(await use(c, 'get_work_item', { item }))).toBeNull()
      await inOrg(acme, P.olivia, (tx) => removeMember(tx, sctx, actorOf(P.olivia), PROJECT.shop.id, P.nora.userId))
      expect(codeOf(await use(c, 'get_work_item', { item }))).toBe('not_found')
      expect((await use(c, 'list_projects')).structuredContent.projects).toEqual([])
    })
    expect(await ask(acme, ws, P.nora, true)).toEqual(NOTHING)
  })

  test('a lower role counts at the next call', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.nora]])
    await member(PROJECT.shop, P.nora, 'editor')
    await withSession(acme, ws, P.nora, async (c) => {
      expect(codeOf(await use(c, 'add_comment', { item, body: 'As an editor.', requestId: 'nora-comment-1' }))).toBeNull()
      await member(PROJECT.shop, P.nora, 'viewer')
      expect(codeOf(await use(c, 'add_comment', { item, body: 'As a viewer.', requestId: 'nora-comment-2' }))).toBe('forbidden')
    })
    await inOrg(acme, P.olivia, (tx) => removeMember(tx, sctx, actorOf(P.olivia), PROJECT.shop.id, P.nora.userId))
  })

  test('taken off the workspace, or out of the organisation: the next call is refused', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.eddie]])
    await withSession(acme, ws, P.eddie, async (c) => {
      await w.t.admin`delete from workspace_access where workspace_id = ${ws} and user_id = ${P.eddie.userId}`
      const refused = await use(c, 'get_work_item', { item })
      expect([codeOf(refused), refused.content[0]!.text]).toEqual(['feature_disabled', expect.stringContaining('no longer in this workspace')])
    })
    const leaver = await w.signIn(uniqueEmail('cwk1-leaver', 'cwk.test'))
    await addMember(w, acme.id, leaver, 'editor')
    await member(PROJECT.shop, leaver, 'editor')
    const other = await workspace(acme, P.olivia, [REPO.shop], [[leaver]])
    await withSession(acme, other, leaver, async (c) => {
      expect(codeOf(await use(c, 'get_work_item', { item }))).toBeNull()
      expect((await app.call(P.olivia, 'DELETE', `/api/v1/orgs/${acme.id}/members/${leaver.userId}`)).status).toBeLessThan(300)
      expect(codeOf(await use(c, 'get_work_item', { item }))).toBe('feature_disabled')
    })
  })

  test('the organisation switches it off: the next call is refused, no new access is given, and other apps read on', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.eddie]])
    await withSession(acme, ws, P.eddie, async (c) => {
      expect((await setting(P.olivia, false)).body).toEqual({ enabled: false })
      try {
        const refused = await use(c, 'get_work_item', { item })
        expect([codeOf(refused), refused.content[0]!.text]).toEqual(['feature_disabled', expect.stringContaining('This organisation turned the specs in Cowork off')])
        expect(await ask(acme, ws, P.eddie, true)).toEqual({ state: 'off', offBy: 'organisation', projects: [], access: null })
        // somebody who has no project here is not told that there is something to switch
        const bare = await workspace(acme, P.olivia, [REPO.shop], [[P.nora]])
        expect(await ask(acme, bare, P.nora, true)).toEqual(NOTHING)
      } finally {
        expect((await setting(P.olivia, true)).body).toEqual({ enabled: true })
      }
      expect(codeOf(await use(c, 'get_work_item', { item }))).toBeNull()
    })
    expect(keysOf(await ask(acme, ws, P.eddie))).toEqual(['SHOP', 'BACK'])
  })

  test('the kill switch for one organisation: refused at the next call there, and the other organisation works on', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop], [[P.eddie]])
    const far = await workspace(globex, P.gus, [REPO.far])
    await withSession(acme, ws, P.eddie, async (c) => {
      await setKillSwitch(false)
      try {
        const refused = await use(c, 'get_work_item', { item })
        expect([codeOf(refused), refused.content[0]!.text]).toEqual(['feature_disabled', expect.stringContaining('turned off for now')])
        expect(await ask(acme, ws, P.eddie, true)).toEqual({ state: 'off', offBy: 'operator', projects: [], access: null })
        expect((await ask(globex, far, P.gus, true)).state).toBe('on')
      } finally {
        await setKillSwitch(true)
      }
      expect(codeOf(await use(c, 'get_work_item', { item }))).toBeNull()
    })
  })
})

// ---- an app on somebody's own computer ----

describe('the projects of a folder on a computer', () => {
  test('an app finds them by the repositories of each project: only those the person can open, and not where the organisation or the kill switch says no', async () => {
    const appOf = async (who: Person) => session((await issueTestGrant({ db: w.t.db, userId: who.userId, scopes: ['specs:read'], resources: ['/mcp'], now: new Date(w.clock.now) })).accessToken)
    const listed = async (c: Client, input: Record<string, unknown> = { repositories: true }) =>
      ((await use(c, 'list_projects', input)).structuredContent.projects as Array<{ key: string; repositories?: string[]; inCowork?: false }>).map(({ key, repositories, inCowork }) => ({ key, repositories, inCowork }))
    const [eddie, mia, both] = [await appOf(P.eddie), await appOf(P.mia), await appOf(P.both)]
    const shop = `cwk-${run}/shop`
    try {
      expect(await listed(eddie)).toEqual([{ key: 'BACK', repositories: [shop, `cwk-${run}/tools`], inCowork: undefined }, { key: 'SHOP', repositories: [shop], inCowork: undefined }])
      expect(await listed(mia)).toEqual([{ key: 'SHOP', repositories: [shop], inCowork: undefined }])
      // Not asked for, not said
      expect(await listed(mia, {})).toEqual([{ key: 'SHOP', repositories: undefined, inCowork: undefined }])
      const text = (await use(mia, 'list_projects', { repositories: true })).content[0]!.text
      expect(text).toContain(`: ${shop}`)
      expect((await setting(P.olivia, false)).status).toBe(200)
      try {
        // the projects are still there for the person, and the app is told not to offer them
        expect(await listed(mia)).toEqual([{ key: 'SHOP', repositories: [shop], inCowork: false }])
        expect(await listed(both, { organisation: acme.slug, repositories: true })).toEqual([{ key: 'SHOP', repositories: [shop], inCowork: false }])
        expect(await listed(mia, {})).toEqual([{ key: 'SHOP', repositories: undefined, inCowork: undefined }])
      } finally {
        await setting(P.olivia, true)
      }
      await setKillSwitch(false)
      try {
        expect((await listed(eddie)).map((p) => p.inCowork)).toEqual([false, false])
      } finally {
        await setKillSwitch(true)
      }
      const wrong = await use(eddie, 'list_projects', { repositories: 'yes' })
      expect([wrong.isError, codeOf(wrong)]).toEqual([true, 'invalid_input'])
    } finally {
      await Promise.all([eddie.close(), mia.close(), both.close()])
    }
  })
})

// ---- the organisation's setting, and bad input ----

describe("the organisation's setting", () => {
  test('on in a new organisation; everybody reads it, an Owner switches it, others may not; audited once per change', async () => {
    expect((await setting(P.eddie)).body).toEqual({ enabled: true })
    expect((await setting(P.eddie, false)).status).toBe(403)
    expect((await setting(P.gus)).status).toBe(404)
    expect((await setting(P.gus, false)).status).toBe(404)
    const before = (await auditRows(w.t.admin, acme.id, 'org.cowork_specs_changed')).length
    expect((await setting(P.olivia, true)).status).toBe(200)
    expect((await setting(P.olivia, false)).status).toBe(200)
    expect((await setting(P.olivia, false)).status).toBe(200)
    // the web search's setting beside it stays as it was
    expect((await app.call(P.eddie, 'GET', `/api/v1/orgs/${acme.id}/settings/specs-web-search`)).body).toEqual({ enabled: true })
    expect((await setting(P.olivia, true)).status).toBe(200)
    const rows = await auditRows(w.t.admin, acme.id, 'org.cowork_specs_changed')
    expect(rows.slice(before).map((r) => r.details)).toEqual([{ enabled: false }, { enabled: true }])
    expect((await app.call(P.olivia, 'PUT', `/api/v1/orgs/${acme.id}/settings/cowork-specs`, { enabled: 'no' })).status).toBe(400)
    expect((await app.request(`/api/v1/orgs/${acme.id}/settings/cowork-specs`, { method: 'PUT', headers: { ...authHeaders(P.olivia, new URL(BASE).origin), 'content-type': 'application/json' }, body: '{' })).status).toBe(400)
  })
})

describe('a runner that asks wrongly', () => {
  test('no credential 401; no JSON or a wrong person 400; too much 413; more than 600 an hour 429', async () => {
    const ws = await workspace(acme, P.olivia, [REPO.shop])
    expect((await app.request('/internal/v1/runner/specs-access', { listener: 'internal', method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: P.olivia.userId }) })).status).toBe(401)
    expect((await post(acme, ws, '{')).status).toBe(400)
    for (const body of [{}, { userId: 'olivia' }, { userId: P.olivia.userId, call: 'yes' }, { userId: P.olivia.userId, workspaceId: ws }]) expect((await post(acme, ws, JSON.stringify(body))).status).toBe(400)
    expect((await post(acme, ws, JSON.stringify({ userId: P.olivia.userId, call: 'x'.repeat(1024 * 1024) }))).status).toBe(413)
    const busy = await workspace(acme, P.olivia, [])
    const statuses = new Map<number, number>()
    for (let i = 0; i < 601; i++) {
      const { status } = await post(acme, busy, JSON.stringify({ userId: P.olivia.userId }))
      statuses.set(status, (statuses.get(status) ?? 0) + 1)
    }
    expect([...statuses]).toEqual([[200, 600], [429, 1]])
  })
})
