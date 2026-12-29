/**
 * ACC-2 on PostgreSQL: `GET /api/v1/orgs/:orgId/spec-projects/:projectId/agent-readiness`, whether the project's agent
 * has an AI connection it can use, as each person sees it. The refusals it explains (409 `agent_not_ready` on a job or
 * a question, an automation's job ending `refused` / `no_ai_connection`) are in jobs.integration.ts and
 * chat.integration.ts.
 *
 * Covers: each reason in turn (none, one gone, one not shared with the agent's workspace, the kill switch), a failing
 * connection that stays ready, `canFix` and the connection's error for organisation owners and admins only (not for a
 * project Admin who is an organisation editor), refusals (signed out 401, no project role 404, another organisation
 * 404, a project that is not there or archived 404), and no key data in any answer.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { setDefaultAiConnection, shareAiConnection, type SharedAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { guestRows } from '../../../../test/helpers/guests.ts'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { addMember, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../../store.ts'

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
let projectId = ''
let bareProjectId = ''
let specId = ''
let connection: SharedAiConnection
const apps: WorldApp[] = []
const P = {} as Record<'owner' | 'admin' | 'editor' | 'viewer' | 'projectAdmin' | 'noRole' | 'outsider', Person>

const path = (project = projectId, org = A) => `/api/v1/orgs/${org}/spec-projects/${project}/agent-readiness`
const read = (who: Person | null, project = projectId, org = A, app: WorldApp = w): Promise<Answer> => app.call(who, 'GET', path(project, org))

function freshApp(options?: Parameters<OrgsWorld['app']>[0]): WorldApp {
  const a = w.app(options)
  apps.push(a)
  return a
}

/** A stopped workspace row of A (no runner), for a connection shared with selected workspaces. */
async function aWorkspace(): Promise<string> {
  const id = Bun.randomUUIDv7()
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${id}, ${A}, ${`rdy-ws-${Date.now().toString(36)}-${id.slice(-6)}`}, ${P.owner.userId}, 'interactive', 'stopped', 'stopped', ${now}, 'fake', ${now})`
  return id
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'rdy')
  A = c.orgA.id
  B = c.orgB.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  P.projectAdmin = await w.signIn(`rdy-padmin-${Date.now().toString(36)}@a.test`)
  P.noRole = await w.signIn(`rdy-norole-${Date.now().toString(36)}@a.test`)
  await addMember(w, A, P.projectAdmin, 'editor')
  await addMember(w, A, P.noRole, 'editor')
  const sctx: SpecsContext = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS }, now: () => w.clock.now }
  const actor = { userId: P.owner.userId, source: 'person' as const }
  await w.t.db.withOrg(
    A,
    async (tx) => {
      const project = await createProject(tx, sctx, actor, { name: 'Agent readiness', key: 'RDY', description: 'ACC-2', visibility: 'private' })
      projectId = project.id
      await putMember(tx, sctx, actor, project.id, P.editor.userId, 'editor')
      await putMember(tx, sctx, actor, project.id, P.viewer.userId, 'viewer')
      await putMember(tx, sctx, actor, project.id, P.projectAdmin.userId, 'admin')
      specId = (await createSpec(tx, sctx, actor, project.id, { name: 'Session timeout', type: 'feature', markdown: { requirements: '# Requirements Document\n\nSessions end.\n' } })).spec.id
      bareProjectId = (await createProject(tx, sctx, actor, { name: 'Archived', key: 'ARC', description: 'ACC-2', visibility: 'private' })).id
    },
    { userId: P.owner.userId },
  )
}, 120_000)

afterAll(async () => {
  await w?.close()
})

describe('the reasons, in order', () => {
  test('before any AI connection: no_default_connection, for every role that sees the project', async () => {
    for (const who of [P.owner, P.admin, P.editor, P.viewer, P.projectAdmin]) {
      const res = await read(who)
      expect([res.status, res.headers.get('cache-control')]).toEqual([200, 'no-store'])
      expect(res.body).toMatchObject({ ready: false, reason: 'no_default_connection', connection: null })
    }
  })

  test('a connection that is not the default does not count', async () => {
    await shareAiConnection(w, P.owner, A, { asDefault: false })
    expect((await read(P.editor)).body).toMatchObject({ ready: false, reason: 'no_default_connection' })
  })

  test('the default connection shared with all workspaces: ready, with its name, before the project has an agent workspace', async () => {
    connection = await shareAiConnection(w, P.admin, A, { name: 'Team DeepSeek' })
    const [{ ws }] = (await w.t.admin`select agent_workspace_id as ws from spec_projects where id = ${projectId}`) as Array<{ ws: string | null }>
    expect(ws).toBeNull()
    for (const who of [P.owner, P.editor, P.viewer]) {
      expect((await read(who)).body).toEqual({ ready: true, reason: null, canFix: who === P.owner, connection: { name: 'Team DeepSeek', lastError: null } })
    }
  })

  test("shared with selected workspaces: connection_not_shared until it names the project's agent workspace", async () => {
    const other = await aWorkspace()
    const selected = await shareAiConnection(w, P.owner, A, { name: 'Selected only', workspaceScope: 'selected', workspaceIds: [other] })
    try {
      expect((await read(P.editor)).body).toEqual({ ready: false, reason: 'connection_not_shared', canFix: false, connection: { name: 'Selected only', lastError: null } })
      // the project's agent workspace, as the dispatcher records it on the first job
      const agentWs = await aWorkspace()
      await w.t.admin`update spec_projects set agent_workspace_id = ${agentWs} where id = ${projectId}`
      expect((await read(P.editor)).body).toMatchObject({ ready: false, reason: 'connection_not_shared' })
      const patched = await w.call(P.owner, 'PATCH', `/api/v1/orgs/${A}/ai-connections/${selected.id}`, { expectedVersion: selected.version, workspaceIds: [other, agentWs] })
      expect(patched.status).toBe(200)
      expect((await read(P.editor)).body).toMatchObject({ ready: true, reason: null, connection: { name: 'Selected only' } })
    } finally {
      await w.t.admin`update spec_projects set agent_workspace_id = null where id = ${projectId}`
      await setDefaultAiConnection(w, P.owner, A, connection.slug)
    }
  })

  test('the default connection deleted: no_default_connection again; another default: ready', async () => {
    const doomed = await shareAiConnection(w, P.owner, A, { name: 'Doomed' })
    expect((await read(P.editor)).body).toMatchObject({ ready: true, connection: { name: 'Doomed' } })
    const del = await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/ai-connections/${doomed.id}`)
    expect(del.status).toBeLessThan(300)
    const after = (await read(P.editor)).body
    expect(after).toMatchObject({ ready: false, reason: 'no_default_connection', connection: null })
    await setDefaultAiConnection(w, P.owner, A, connection.slug)
    expect((await read(P.editor)).body).toMatchObject({ ready: true, connection: { name: 'Team DeepSeek' } })
  })

  test('the kill switch specs.agent_drafting off: feature_disabled, even with a connection', async () => {
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.agent_drafting', { enabled: false }]])), logger: w.deps.logger })
    await flags.start()
    try {
      const off = freshApp({ deps: { flags } })
      expect((await read(P.owner, projectId, A, off)).body).toMatchObject({ ready: false, reason: 'feature_disabled', canFix: true, connection: { name: 'Team DeepSeek' } })
    } finally {
      flags.stop?.()
    }
  })
})

describe('who sees what', () => {
  test("a failing connection stays ready; its last error only for organisation owners and admins", async () => {
    const at = new Date(w.clock.now)
    await w.t.admin`update org_ai_connections set last_error_code = 'rate_limited', last_error_at = ${at} where id = ${connection.id}`
    try {
      for (const who of [P.owner, P.admin]) {
        expect((await read(who)).body).toEqual({ ready: true, reason: null, canFix: true, connection: { name: 'Team DeepSeek', lastError: { code: 'rate_limited', at: at.toISOString() } } })
      }
      // a project Admin who is an organisation editor cannot change the organisation's connections
      for (const who of [P.editor, P.viewer, P.projectAdmin]) {
        expect((await read(who)).body).toEqual({ ready: true, reason: null, canFix: false, connection: { name: 'Team DeepSeek', lastError: null } })
      }
    } finally {
      await w.t.admin`update org_ai_connections set last_error_code = null, last_error_at = null where id = ${connection.id}`
    }
  })

  test('a refused key stops the agent (connection_failing, a job is 409) until the key is replaced, which clears the error', async () => {
    const at = new Date(w.clock.now)
    await w.t.admin`update org_ai_connections set last_error_code = 'invalid_api_key', last_error_at = ${at} where id = ${connection.id}`
    expect((await read(P.owner)).body).toEqual({ ready: false, reason: 'connection_failing', canFix: true, connection: { name: 'Team DeepSeek', lastError: { code: 'invalid_api_key', at: at.toISOString() } } })
    expect((await read(P.editor)).body).toEqual({ ready: false, reason: 'connection_failing', canFix: false, connection: { name: 'Team DeepSeek', lastError: null } })
    const job = await w.call(P.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectId}/agent-jobs`, { kind: 'draft', target: 'requirements', specId })
    expect([job.status, job.body.error?.code, job.body.error?.details]).toEqual([409, 'agent_not_ready', { reason: 'connection_failing' }])
    expect(await w.t.admin`select id from agent_jobs where project_id = ${projectId}`).toHaveLength(0)
    // a rate limit after it replaces it: the agent goes on
    await w.t.admin`update org_ai_connections set last_error_code = 'rate_limited', last_error_at = ${new Date(w.clock.now + 1000)} where id = ${connection.id}`
    expect((await read(P.editor)).body).toMatchObject({ ready: true, reason: null })
    await w.t.admin`update org_ai_connections set last_error_code = 'invalid_api_key', last_error_at = ${new Date(w.clock.now + 2000)} where id = ${connection.id}`
    expect((await read(P.editor)).body).toMatchObject({ ready: false, reason: 'connection_failing' })
    const rotated = await w.call(P.owner, 'PUT', `/api/v1/orgs/${A}/ai-connections/${connection.id}/key`, { apiKey: guardedValue() })
    expect(rotated.status).toBe(200)
    expect((await read(P.editor)).body).toMatchObject({ ready: true, reason: null })
  })

  test('a refused key that nobody replaces stops the agent for 15 minutes, and a model that one person chose does not stop it (#1300)', async () => {
    const reported = (code: string, minutesAgo: number, workspaceId: string | null = null) =>
      w.t.admin`update org_ai_connections set last_error_code = ${code}, last_error_at = now() - ${`${minutesAgo} minutes`}::interval, last_error_workspace_id = ${workspaceId} where id = ${connection.id}`
    try {
      await reported('invalid_api_key', 14)
      expect((await read(P.editor)).body).toMatchObject({ ready: false, reason: 'connection_failing' })
      await reported('invalid_api_key', 16)
      expect((await read(P.editor)).body).toMatchObject({ ready: true, reason: null })
      // the admins go on reading what was reported
      expect((await read(P.owner)).body).toMatchObject({ ready: true, connection: { lastError: { code: 'invalid_api_key' } } })
      const workspace = await aWorkspace()
      await reported('invalid_model', 1, workspace)
      expect((await read(P.editor)).body).toMatchObject({ ready: true, reason: null })
      // the same from a workspace of the Specs agent
      await w.t.admin`update workspaces set kind = 'specs_agent', spec_project_id = ${bareProjectId} where id = ${workspace}`
      expect((await read(P.editor)).body).toMatchObject({ ready: false, reason: 'connection_failing' })
    } finally {
      await w.t.admin`update org_ai_connections set last_error_code = null, last_error_at = null, last_error_workspace_id = null where id = ${connection.id}`
    }
  })

  test('a model of a server of their own that nobody entered a price for: withoutPrice, until a price is there; never to a guest', async () => {
    const own = async (details: Record<string, { inputPrice?: number; outputPrice?: number }>) =>
      w.t.admin`update org_ai_connections set preset_id = 'custom', base_url = 'https://models.shop.test/v1', model_details = ${details}::jsonb where id = ${connection.id}`
    const [before] = (await w.t.admin`select preset_id, base_url, model_details from org_ai_connections where id = ${connection.id}`) as Array<{ preset_id: string; base_url: string | null; model_details: unknown }>
    try {
      await own({})
      for (const who of [P.owner, P.editor, P.viewer]) expect((await read(who)).body).toMatchObject({ ready: true, withoutPrice: true })
      // not while something else is missing: then that is said first
      await w.t.admin`update org_ai_policies set default_connection_slug = null where org_id = ${A}`
      expect(Object.keys((await read(P.owner)).body)).not.toContain('withoutPrice')
      await w.t.admin`update org_ai_policies set default_connection_slug = ${connection.slug} where org_id = ${A}`
      for (const price of [{ inputPrice: 0.5 }, { outputPrice: 2 }, { inputPrice: 0, outputPrice: 0 }]) {
        await own({ 'deepseek-chat': price })
        expect(Object.keys((await read(P.viewer)).body)).not.toContain('withoutPrice')
      }
      // the price of another model is none of this one
      await own({ 'another-model': { inputPrice: 1 } })
      expect((await read(P.viewer)).body.withoutPrice).toBe(true)
      const guest = await w.signIn(`rdy-guest-${Date.now().toString(36)}@client.test`)
      await guestRows(w.t.admin, { orgId: A, projectId, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
      await w.t.admin`insert into org_guest_settings (org_id, enabled, ai_enabled, ai_answers, updated_at) values (${A}, true, true, 2, now()) on conflict (org_id) do update set enabled = true, ai_enabled = true, ai_answers = 2`
      expect((await read(guest)).body).toEqual({ ready: true, reason: null, canFix: false, connection: null })
    } finally {
      await w.t.admin`update org_ai_connections set preset_id = ${before!.preset_id}, base_url = ${before!.base_url}, model_details = ${before!.model_details}::jsonb where id = ${connection.id}`
    }
  })

  test('no answer carries key data: only ready, reason, canFix and the connection name and error', async () => {
    const list = await w.call(P.owner, 'GET', `/api/v1/orgs/${A}/ai-connections`)
    const last4 = (list.body.items as Array<{ id: string; keyLast4: string }>).find((x) => x.id === connection.id)!.keyLast4
    expect(last4).toHaveLength(4)
    for (const who of [P.owner, P.admin, P.editor, P.viewer]) {
      const res = await read(who)
      expect(Object.keys(res.body).sort()).toEqual(['canFix', 'connection', 'ready', 'reason'])
      expect(Object.keys(res.body.connection).sort()).toEqual(['lastError', 'name'])
      expect(res.text).not.toContain(last4)
      expect(res.text).not.toContain(connection.slug)
    }
  })
})

describe('refusals', () => {
  test('signed out: 401', async () => {
    expect((await read(null)).status).toBe(401)
  })

  test('an organisation member with no role on the private project: 404, as for a project that is not there', async () => {
    const res = await read(P.noRole)
    expect([res.status, res.body.error.code]).toEqual([404, 'not_found'])
    expect((await read(P.owner, crypto.randomUUID())).status).toBe(404)
  })

  test("another organisation: 404 on A's path and under its own", async () => {
    expect((await read(P.outsider)).status).toBe(404)
    const own = await read(P.outsider, projectId, B)
    expect(own.status).toBe(404)
  })

  test('an archived project: 404', async () => {
    const del = await w.call(P.owner, 'DELETE', `/api/v1/orgs/${A}/spec-projects/${bareProjectId}`)
    expect(del.status).toBe(202)
    expect((await read(P.owner, bareProjectId)).status).toBe(404)
  })

  test('a malformed project id: 400', async () => {
    expect((await read(P.owner, 'not-a-uuid')).status).toBe(400)
  })
})
