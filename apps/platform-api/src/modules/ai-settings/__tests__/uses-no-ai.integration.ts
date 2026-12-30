/**
 * An organisation that may not use AI (docs/cloud/organisation-ai.md, "An organisation that uses no AI"): one switch, said once. No agent
 * works, nobody is asked to connect a provider, no key leaves the store, and the connections are there again on the day it changes its mind.
 * Run by `bun run test:platform uses-no-ai`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { AiPolicyAnswer, FLAG_KEYS } from '@nexgile/platform-client'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { addMember, BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService } from '../../../flags/flags.ts'
import { FLAGS, type FlagDefinition } from '../../../flags/registry.ts'
import { dbFlagSource } from '../../../flags/store.ts'
import { MemoryEmailProvider } from '../../../notifications/email/providers/memory.ts'
import { createEmailSender } from '../../../notifications/email/sender.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember } from '../../../specs/store.ts'
import { AiSettingsService } from '../service.ts'

setDefaultTimeout(60_000)
let w: OrgsWorld
/** Two instances of the service, each with its own memory of the flags. */
let app: WorldApp
let other: WorldApp
const services: FlagService[] = []

async function instance(): Promise<WorldApp> {
  const flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: createCapturingLogger({ env: 'test', version: 'test' }).logger, refreshMs: 3_600_000 })
  await flags.start()
  services.push(flags)
  return w.app({ deps: { flags } })
}

beforeAll(async () => {
  w = await orgsWorld()
  app = await instance()
  other = await instance()
}, 120_000)
afterAll(async () => {
  for (const flags of services) await flags.stop()
  await w?.close()
})

const NEEDS_AI = (FLAGS as readonly FlagDefinition[]).filter((flag) => flag.needsAi).map((flag) => flag.key)
const say = (at: WorldApp, who: Person, org: string, usesAi: unknown) => at.call(who, 'PUT', `/api/v1/orgs/${org}/ai-use`, { usesAi })
const policyOf = async (who: Person, org: string) => AiPolicyAnswer.parse((await app.call(who, 'GET', `/api/v1/orgs/${org}/ai-policy`)).body)
const flagsOf = async (at: WorldApp, who: Person, org: string) => (await at.call(who, 'GET', `/api/v1/orgs/${org}/flags`)).body.flags as Record<string, boolean>
const audited = async (org: string) =>
  ((await w.t.admin`select actor_id, details from audit_events where org_id = ${org} and action = 'ai_use.updated' order by occurred_at, seq`) as Array<{ actor_id: string; details: object }>).map((row) => [row.actor_id, row.details])

/** What was said travels to every instance by a notification: each asks again until it is there, at most 2 seconds. */
async function heard(at: WorldApp, who: Person, org: string, usesAi: boolean): Promise<Record<string, boolean>> {
  for (let i = 0; ; i++) {
    const flags = await flagsOf(at, who, org)
    if (flags['cloud.ai'] === usesAi || i === 100) return flags
    await Bun.sleep(20)
  }
}

/** Both organisations, each with a connection for everybody and a project of the editor. */
async function world(name: string) {
  const c = await twoOrgs(w, name)
  const projects: string[] = []
  for (const side of ['A', 'B'] as const) {
    const [org, owner, editor] = [side === 'A' ? c.orgA.id : c.orgB.id, c.members[side].owner, c.members[side].editor]
    await shareAiConnection(app, owner, org, { name: `Models of ${side}` })
    projects.push(
      await w.t.db.withOrg(
        org,
        async (tx) => {
          const [sctx, who] = [{ audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: owner.userId, source: 'person' as const }]
          const project = await createProject(tx, sctx, who, { name: `${name} ${side}`, key: `N${side}`, description: '', visibility: 'private' })
          await putMember(tx, sctx, who, project.id, editor.userId, 'editor')
          return project.id
        },
        { userId: owner.userId },
      ),
    )
  }
  return { A: c.orgA.id, B: c.orgB.id, slug: c.orgA.slug, of: c.members, projectA: projects[0]!, projectB: projects[1]! }
}

test('said once: every feature that needs a model is off for that organisation on every instance, and on for the others', async () => {
  const { A, B, of } = await world('nai1')
  const before = await policyOf(of.A.viewer, A)
  expect(before.usesAi).toBe(true)
  const on = await flagsOf(app, of.A.editor, A)
  expect(NEEDS_AI.filter((key) => !on[key]).every((key) => !(FLAGS as readonly FlagDefinition[]).find((flag) => flag.key === key)!.defaultOn)).toBe(true)

  const said = await say(app, of.A.admin, A, false)
  expect([said.status, said.headers.get('cache-control'), AiPolicyAnswer.parse(said.body)]).toEqual([200, 'no-store', { ...before, usesAi: false }])
  for (const at of [app, other]) {
    const flags = await heard(at, of.A.editor, A, false)
    expect(NEEDS_AI.filter((key) => flags[key])).toEqual([])
    // what people use, and what our own servers do, stays
    expect(FLAG_KEYS.filter((key) => key !== 'cloud.ai' && !NEEDS_AI.includes(key) && flags[key] !== on[key])).toEqual([])
    expect((await flagsOf(at, of.B.editor, B))['specs.agent_chat']).toBe(true)
  }
  // the first page of the app hears it with the person
  expect((await app.call(of.A.editor, 'GET', '/api/v1/me')).body.productFlags[A]).toMatchObject({ 'specs.enabled': true, 'cloud.cowork.direct': false })

  // said again, it is no second change; taken back, everything is as it was, with the connection
  expect((await say(other, of.A.owner, A, false)).status).toBe(200)
  expect((await say(other, of.A.owner, A, true)).body).toEqual({ ...before })
  expect(await heard(app, of.A.editor, A, true)).toEqual(on)
  expect(await audited(A)).toEqual([[of.A.admin.userId, { uses_ai: false }], [of.A.owner.userId, { uses_ai: true }]])
  expect(await audited(B)).toEqual([])
})

test('owners and admins say it; editors and viewers read it; the people of another organisation do neither', async () => {
  const { A, of } = await world('nai2')
  for (const who of [of.A.editor, of.A.viewer]) expect([(await say(app, who, A, false)).status, (await policyOf(who, A)).usesAi]).toEqual([403, true])
  for (const who of Object.values(of.B)) expect((await say(app, who, A, false)).status).toBe(404)
  for (const bad of ['no', null, 0, undefined]) expect((await say(app, of.A.owner, A, bad)).status).toBe(400)
  expect((await app.call(of.A.owner, 'PUT', `/api/v1/orgs/${A}/ai-use`, { usesAi: false, more: 1 })).status).toBe(400)
  expect(await audited(A)).toEqual([])
  expect((await policyOf(of.A.owner, A)).usesAi).toBe(true)
})

test('a form with the policies that was open meanwhile saves as before, and does not turn AI on again', async () => {
  const c = await twoOrgs(w, 'nai3')
  const [A, owner, admin] = [c.orgA.id, c.members.A.owner, c.members.A.admin]
  const { version, updatedAt: _never, ...policy } = (await policyOf(admin, A)).policy
  expect(version).toBe(0)
  expect((await say(app, owner, A, false)).status).toBe(200)
  const saved = await app.call(admin, 'PUT', `/api/v1/orgs/${A}/ai-policy`, { ...policy, expectedVersion: version, defaultPermissionMode: 'ask' })
  expect([saved.status, saved.body.usesAi, saved.body.policy.defaultPermissionMode]).toEqual([200, false, 'ask'])
  expect((await policyOf(owner, A)).usesAi).toBe(false)
})

test('nobody is asked to connect a provider: the agent of a project says it is turned off, also to an owner, and starts nothing', async () => {
  const { A, projectA, projectB, B, of } = await world('nai4')
  const readiness = async (who: Person, org: string, project: string) => (await app.call(who, 'GET', `/api/v1/orgs/${org}/spec-projects/${project}/agent-readiness`)).body
  expect(await readiness(of.A.owner, A, projectA)).toMatchObject({ ready: true })
  await say(app, of.A.owner, A, false)
  await heard(app, of.A.owner, A, false)
  for (const who of [of.A.owner, of.A.editor]) expect(await readiness(who, A, projectA)).toEqual({ ready: false, reason: 'feature_disabled', canFix: false, connection: null })
  expect(await readiness(of.B.owner, B, projectB)).toMatchObject({ ready: true })

  const asked = [
    await app.call(of.A.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectA}/agent-chats`, {}),
    await app.call(of.A.editor, 'POST', `/api/v1/orgs/${A}/spec-projects/${projectA}/agent-jobs`, { kind: 'draft', target: 'steering-tech' }),
    await app.call(of.A.editor, 'POST', `/api/v1/orgs/${A}/ai/cowork`, { message: 'hello', turns: [] }),
  ]
  expect(asked.map((answer) => [answer.status, answer.body.error?.code])).toEqual([[403, 'feature_disabled'], [403, 'feature_disabled'], [403, 'feature_disabled']])
  const [{ n }] = (await w.t.admin`select (select count(*) from spec_agent_chats where org_id = ${A})::int + (select count(*) from agent_jobs where org_id = ${A})::int as n`) as [{ n: number }]
  expect(n).toBe(0)
})

test('a runner gets no key, no model and no leave to use a connection of its own; on again it gets what was there', async () => {
  const { A, of } = await world('nai5')
  const workspace = Bun.randomUUIDv7()
  await w.t.admin`
    insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, state_changed_at, provider, created_at)
    values (${workspace}, ${A}, 'nai5', ${of.A.owner.userId}, 'interactive', 'stopped', 'stopped', now(), 'fake', now())`
  const service = new AiSettingsService({ keys: w.deps.keys, audit: w.deps.auditSink, now: () => w.clock.now, env: 'test' })
  const given = () => w.t.db.withOrg(A, (tx) => service.forRunner(tx, workspace))
  const first = await given()
  expect(first.answer.connections.map((one) => one.apiKey.length > 0)).toEqual([true])
  await say(app, of.A.owner, A, false)
  const none = await given()
  expect([none.answer, none.connectionIds, none.hostedModel]).toEqual([{ version: first.answer.version + 1, connections: [], policy: { allowedModels: [], allowWorkspaceConnections: false } }, [], false])
  await say(app, of.A.owner, A, true)
  const again = await given()
  expect(again).toEqual({ ...first, answer: { ...first.answer, version: first.answer.version + 2 } })
})

test("anybody's coding agent gets nothing of that organisation, is told why, and still reads the other one", async () => {
  const { A, B, slug, of } = await world('nai6')
  const both = of.A.editor
  await addMember(w, B, both, 'admin')
  const { accessToken } = await issueTestGrant({ db: w.t.db, userId: both.userId, scopes: ['specs:read'], resources: ['/mcp'] })
  const ask = async (tool: string, args: object) => {
    const res = await app.fetch(`${BASE}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    })
    const text = await res.text()
    return (JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text) as { result: { isError?: boolean; content: Array<{ text: string }> } }).result
  }
  const words = async (args: object) => (await ask('list_projects', args)).content.map((one) => one.text).join(' ')
  expect(await words({ organisation: slug })).toContain('nai6 A')
  await say(app, of.A.owner, A, false)
  await heard(app, both, A, false)
  const refused = await ask('list_projects', { organisation: slug })
  expect([refused.isError, refused.content[0]!.text]).toEqual([true, expect.stringContaining(`${slug} uses no AI`)])
  const rest = await words({})
  expect(rest).toContain('nai6 B')
  expect(rest).not.toContain('nai6 A')
})

test('an email from there offers no agent, not even one that waited while AI was turned off; the emails of others go on as they were', async () => {
  const { A, B, of } = await world('nai-mail')
  const invite = async (who: Person, org: string) => {
    const email = uniqueEmail('asked', 'client.test')
    expect((await app.call(who, 'POST', `/api/v1/orgs/${org}/invitations`, { email, role: 'editor' })).status).toBe(201)
    return email
  }
  const early = await invite(of.A.owner, A)
  expect((await say(app, of.A.owner, A, false)).status).toBe(200)
  const [late, elsewhere] = [await invite(of.A.owner, A), await invite(of.B.owner, B)]
  const mailbox = new MemoryEmailProvider()
  const send = () =>
    createEmailSender({
      db: w.t.db, provider: mailbox, authorizer: w.deps.authorizer, decryptForOrg: (tx, label, value) => w.deps.keys.decryptForOrg(tx, label, value), auditSink: w.deps.auditSink,
      log: w.deps.logger, from: 'Nexgile <no-reply@nexgile.test>', replyTo: null, publicUrl: w.config.publicUrl, maxPerMinute: 6000, now: () => new Date(w.clock.now + 60_000),
    }).run()
  await send()
  const lineFor = (to: string) => mailbox.messages.filter((m) => m.to === to).map((m) => m.text.split('\n').find((line) => line.startsWith('Join ')))
  expect(lineFor(early)).toEqual([expect.stringMatching(/ as an? editor to work on its specs\.$/i)])
  expect(lineFor(late)).toEqual(lineFor(early))
  expect(lineFor(elsewhere)).toEqual([expect.stringMatching(/ to work with its agents and specs\.$/)])
  // the day it changes its mind
  expect((await say(app, of.A.owner, A, true)).status).toBe(200)
  const again = await invite(of.A.owner, A)
  await send()
  expect(lineFor(again)).toEqual([expect.stringMatching(/ to work with its agents and specs\.$/)])
})
