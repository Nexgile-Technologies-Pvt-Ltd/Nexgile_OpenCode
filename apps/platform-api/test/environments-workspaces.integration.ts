/**
 * Environments and the workspaces that start from them (MCH-4), against PostgreSQL, the API and the fake provider: what a new workspace would start from,
 * which one an open workspace began with and whether a newer one is there, "Start fresh" with everything that it takes along, and the list on the page
 * of an environment. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { EnvironmentChoice, EnvironmentWorkspaces, WorkspaceEnvironment } from '@nexgile/platform-client'
import { registerRunnerHooks } from '../src/modules/runners/hooks.ts'
import { FlagService } from '../src/flags/flags.ts'
import { dbFlagSource } from '../src/flags/store.ts'
import { environmentsWorld, goesWell, type EnvironmentsWorld } from './helpers/environments-world.ts'
import { addMember, type Person } from './helpers/two-orgs.ts'

let e: EnvironmentsWorld
let A: string
let B: string
/** An editor of A besides Eddie. */
let mia: Person
let n = 0
let removeHooks = () => {}
const people = () => e.ctx.members.A
const eddie = () => people().editor

beforeAll(async () => {
  e = await environmentsWorld('envws')
  ;[A, B] = [e.ctx.orgA.id, e.ctx.orgB.id]
  mia = await e.w.signIn(`mia-${Date.now().toString(36)}@a.test`)
  await addMember(e.w, A, mia, 'editor')
  // as the service has them: who leaves the organisation leaves its workspaces
  removeHooks = registerRunnerHooks({ runners: e.runners, auditSink: e.env.audit, logger: e.env.logger })
})
afterAll(async () => {
  removeHooks()
  await e?.close()
})
beforeEach(() => {
  e.w.clock.now += 3_600_000
  e.machines.says = goesWell
})

const call = (who: Person, method: string, path: string, body?: unknown, org = A) => e.freshApp().call(who, method, `/api/v1/orgs/${org}${path}`, body)
async function build(environmentId: string): Promise<number> {
  if ((await call(e.who(A), 'POST', `/environments/${environmentId}/builds`)).status !== 201) throw new Error('no build began')
  const end = await e.finish(environmentId)
  expect(end.state).toBe('good')
  return end.number
}
async function built(body: Record<string, unknown> = {}) {
  const environment = await e.environment(A, body)
  expect((await e.finish(environment.id)).state).toBe('good')
  return environment
}
async function workspace(repositoryIds: string[], more: Record<string, unknown> = {}, who: Person = eddie()): Promise<string> {
  const res = await call(who, 'POST', '/workspaces', { name: `started ${++n}`, repositoryIds, ...more })
  if (res.status !== 201) throw new Error(`creating a workspace answered ${res.status} ${res.text}`)
  const { id } = res.body.workspace
  await runs(id)
  return id
}
const row = async (id: string) => ((await e.w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>)[0]!
async function runs(id: string): Promise<void> {
  for (let i = 0; i < 12 && (await row(id)).state !== 'running'; i++) {
    e.w.clock.now += 1_000
    await e.runners.reconciler!.reconcileOne(A, id)
  }
  expect((await row(id)).state).toBe('running')
}
const choice = async (repositoryIds: string[], who: Person = eddie(), org = A): Promise<EnvironmentChoice> => {
  const res = await call(who, 'GET', `/environment-choice?repositoryIds=${repositoryIds.join(',')}`, undefined, org)
  expect(res.status).toBe(200)
  return res.body
}
const of = async (id: string, who: Person = eddie()): Promise<WorkspaceEnvironment> => {
  const res = await call(who, 'GET', `/workspaces/${id}/environment`)
  expect(res.status).toBe(200)
  return res.body
}
const fresh = (id: string, name = 'started fresh', who: Person = eddie()) => call(who, 'POST', `/workspaces/${id}/start-fresh`, { name })
const NOTHING = { began: null, newer: null, mayStartFresh: false, fresh: null }

describe('what a new workspace starts from', () => {
  test('an environment is called as its description says, until somebody calls it something else', async () => {
    const called = (name?: string) => {
      e.machines.says = (asked, call) => {
        const answer = goesWell(asked, call)
        return answer instanceof Error || asked < 2 ? answer : { ...answer, reading: { ...(name === undefined ? {} : { name }), files: [] } }
      }
    }
    called('The shop')
    const env = await built()
    const change = async (body: object) => expect((await call(e.who(A), 'PATCH', `/environments/${env.id}`, body)).status).toBe(200)
    const name = async () => (await call(eddie(), 'GET', `/environments/${env.id}`)).body.environment.name
    expect(await name()).toBe('The shop')
    expect((await choice([env.repositoryId])).environment!.name).toBe('The shop')
    // Something else is changed: the name stays the one of the description, and follows it
    await change({ name: 'The shop', resourceClass: 'large' })
    called('The new shop')
    await build(env.id)
    expect(await name()).toBe('The new shop')
    await change({ name: 'Ours' })
    called('Another one')
    await build(env.id)
    expect(await name()).toBe('Ours')
    await change({ name: null })
    expect(await name()).toBe('Another one')
    called()
    await build(env.id)
    expect(await name()).toBeNull()
  })

  test('the newest version, or the one that somebody chose; what it has not is cloned', async () => {
    const env = await built()
    const other = await e.repository(A)
    expect(await choice([env.repositoryId])).toMatchObject({ environment: { id: env.id, folder: '', repositories: [{ id: env.repositoryId }], pinned: false, build: { number: 1, usable: true } }, cloned: [], coming: null })
    expect(await choice([env.repositoryId, other.id])).toMatchObject({ environment: { id: env.id }, cloned: [other.id] })
    expect(await build(env.id)).toBe(2)
    expect((await choice([env.repositoryId])).environment!.build.number).toBe(2)
    expect((await call(e.who(A), 'PUT', `/environments/${env.id}/pin`, { number: 1 })).status).toBe(200)
    expect((await choice([env.repositoryId])).environment).toMatchObject({ pinned: true, build: { number: 1 } })
  })

  test('nothing yet: the one that is on its way is named, and nothing for a repository without one', async () => {
    const env = await e.environment(A)
    expect(await choice([env.repositoryId])).toMatchObject({ environment: null, cloned: [env.repositoryId], coming: { id: env.id, building: true } })
    e.machines.says = (asked) => (asked === 0 ? { phase: 'cloning' } : { phase: 'failed', error: { code: 'step_failed', message: 'exit 1', step: 0 }, bytes: null })
    await e.finish(env.id)
    expect((await choice([env.repositoryId])).coming).toMatchObject({ id: env.id, building: false })
    const plain = await e.repository(A)
    expect(await choice([plain.id])).toEqual({ environment: null, cloned: [plain.id], coming: null })
    expect(await choice([])).toEqual({ environment: null, cloned: [], coming: null })
  })

  test('one of several repositories is not named to somebody who chose only one of them', async () => {
    const [shop, mail] = [await e.repository(A), await e.repository(A)]
    const both = await e.environment(A, { description: `repositories:\n  - ${shop.fullName}\n  - ${mail.fullName}\nsteps:\n  - run: make\n` })
    expect((await choice([shop.id])).coming).toBeNull()
    expect((await choice([shop.id, mail.id])).coming?.id).toBe(both.id)
  })

  test("another organisation's repository is one that nobody knows; a wrong question is refused", async () => {
    const env = await built()
    expect((await call(e.who(B), 'GET', `/environment-choice?repositoryIds=${env.repositoryId}`, undefined, B)).status).toBe(404)
    expect((await call(eddie(), 'GET', '/environment-choice?repositoryIds=no')).status).toBe(400)
    expect((await call(eddie(), 'GET', '/environment-choice')).status).toBe(400)
    expect((await call(e.who(B), 'GET', `/environment-choice?repositoryIds=${env.repositoryId}`)).status).toBe(404)
  })
})

describe('what an open workspace began with', () => {
  test('its version, and a newer one as soon as it is there; only the owner may start fresh from it', async () => {
    const env = await built()
    const id = await workspace([env.repositoryId])
    expect(await of(id)).toMatchObject({ began: { id: env.id, build: { number: 1 }, gone: false }, newer: null, mayStartFresh: false, fresh: null })
    await build(env.id)
    expect(await of(id)).toMatchObject({ began: { build: { number: 1 } }, newer: { id: env.id, build: { number: 2 } }, mayStartFresh: true, fresh: { people: 0, secrets: 0, skills: 0, ruleSets: 0, connections: 0, removed: 0 } })
    // Who works in it sees it, and an administrator too; nobody else does
    expect((await call(mia, 'GET', `/workspaces/${id}/environment`)).status).toBe(403)
    expect((await call(eddie(), 'PUT', `/workspaces/${id}/access/${mia.userId}`, { role: 'editor' })).status).toBe(200)
    for (const who of [mia, people().admin]) {
      expect(await of(id, who)).toMatchObject({ newer: { build: { number: 2 } }, mayStartFresh: false, fresh: null })
      expect((await fresh(id, 'mine', who)).status).toBe(403)
    }
    expect((await call(e.who(B), 'GET', `/workspaces/${id}/environment`, undefined, B)).status).toBe(404)
  })

  test('a version that somebody went back to is not newer', async () => {
    const env = await built()
    await build(env.id)
    const id = await workspace([env.repositoryId])
    await call(e.who(A), 'PUT', `/environments/${env.id}/pin`, { number: 1 })
    expect(await of(id)).toMatchObject({ began: { build: { number: 2 } }, newer: null })
    expect((await fresh(id)).body).toMatchObject({ error: { code: 'conflict', details: { reason: 'nothing_newer' } } })
  })

  test('one that began without an environment hears of the first; a deleted environment stays named and offers nothing', async () => {
    const repository = await e.repository(A)
    const id = await workspace([repository.id])
    expect(await of(id)).toEqual(NOTHING)
    const env = await built({ repositoryId: repository.id })
    expect(await of(id)).toMatchObject({ began: null, newer: { id: env.id, build: { number: 1 } }, mayStartFresh: true })
    const second = await workspace([repository.id])
    expect((await call(e.who(A), 'DELETE', `/environments/${env.id}`)).status).toBe(204)
    expect(await of(second)).toMatchObject({ began: { id: env.id, gone: true }, newer: null })
    expect(await of(id)).toEqual(NOTHING)
  })

  test('a personal one and one on a machine of the organisation have none', async () => {
    const env = await built()
    const personal = await call(eddie(), 'POST', '/workspaces', { name: 'mine', personal: true, repositoryIds: [] })
    expect(await of(personal.body.workspace.id)).toEqual(NOTHING)
    const id = await workspace([env.repositoryId])
    await build(env.id)
    expect((await of(id)).newer).not.toBeNull()
    const pool = Bun.randomUUIDv7()
    await e.w.t.admin`insert into own_machine_pools (org_id, id, name) values (${A}, ${pool}, ${'pool'})`
    await e.w.t.admin`update workspaces set own_machine_pool_id = ${pool}, desired_state = 'stopped' where id = ${id}`
    expect((await of(id)).newer).toBeNull()
  })
})

describe('Start fresh', () => {
  test('a new workspace beside the old one, with the same settings, people, secrets, skills and rules', async () => {
    const env = await built()
    const other = await e.repository(A)
    const id = await workspace([env.repositoryId, other.id], { resourceClass: 'medium', idleStopMinutes: 45, timeZone: 'Europe/Berlin' })
    const [member, viewer] = [mia.userId, people().viewer.userId]
    await call(eddie(), 'PUT', `/workspaces/${id}/access/${member}`, { role: 'editor' })
    await call(eddie(), 'PUT', `/workspaces/${id}/access/${viewer}`, { role: 'viewer' })
    // A row that is left over from somebody who is not in the organisation: neither counted nor taken along
    await e.w.t.admin`insert into workspace_access (workspace_id, org_id, user_id, role, added_by) values (${id}, ${A}, ${e.ctx.members.B.owner.userId}, 'editor', ${eddie().userId})`
    const secret = (name: string, value: string, livesMs?: number) =>
      e.w.t.db.withOrg(A, (tx) =>
        e.w.deps.keys.secrets.put(tx, { userId: eddie().userId, requestId: name, ip: '127.0.0.1', userAgent: null }, { scope: 'workspace', workspaceId: id }, name, { value, kind: 'env', ...(livesMs ? { expiresAt: new Date(e.w.clock.now + livesMs).toISOString() } : {}) }))
    await secret('API_KEY', 'the-value-of-the-key')
    await secret('SOON', 'gone-tomorrow', 90_000_000)
    await secret('OLD', 'gone-already', 1_000)
    const [skill, set, task, connection] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
    await e.w.t.admin`insert into library_skills (id, org_id, name, created_by) values (${skill}, ${A}, ${`tidy-${n}`}, ${e.who(A).userId})`
    await e.w.t.admin`insert into library_skill_installs (id, org_id, skill_id, workspace_id, installed_by) values (${Bun.randomUUIDv7()}, ${A}, ${skill}, ${id}, ${eddie().userId})`
    await e.w.t.admin`insert into org_rule_sets (org_id, id, name, rules) values (${A}, ${set}, ${`House rules ${n}`}, '{}'::jsonb)`
    await e.w.t.admin`insert into org_rule_set_places (org_id, id, set_id, workspace_id) values (${A}, ${Bun.randomUUIDv7()}, ${set}, ${id})`
    await e.w.t.admin`insert into org_rule_set_places (org_id, id, set_id, workspace_id, task) values (${A}, ${task}, ${set}, ${id}, 'nightly')`
    await e.w.t.admin`insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, models, default_model, model_details, key_ciphertext, key_last4, workspace_scope)
      values (${connection}, ${A}, ${`own-${n}`}, 'Only there', 'pi', 'deepseek', '["deepseek-v4-flash"]'::jsonb, 'deepseek-v4-flash', '{}'::jsonb, ${Buffer.from('x')}, 'abcd', 'selected')`
    await e.w.t.admin`insert into org_ai_connection_workspaces (org_id, connection_id, workspace_id) values (${A}, ${connection}, ${id})`
    // Own secrets for the old workspace (CTL-8): of the owner, of somebody who comes along, and one for that repository alone
    const own = async (who: string, name: string, place: 'workspace_id' | 'repository_id', target: string) => {
      const secretId = Bun.randomUUIDv7()
      await e.w.t.admin`insert into personal_secrets (org_id, id, user_id, name, value_encrypted, value_bytes, everywhere, created_at, updated_at) values (${A}, ${secretId}, ${who}, ${name}, '\\x01'::bytea, 1, false, now(), now())`
      await e.w.t.admin`insert into personal_secret_places (org_id, secret_id, ${e.w.t.admin(place)}) values (${A}, ${secretId}, ${target})`
    }
    await own(eddie().userId, `OF_EDDIE_${n}`, 'workspace_id', id)
    await own(member, `OF_MIA_${n}`, 'workspace_id', id)
    await own(people().admin.userId, `OF_ADAM_${n}`, 'workspace_id', id)
    await own(eddie().userId, `OF_THE_REPOSITORY_${n}`, 'repository_id', other.id)
    e.w.clock.now += 60_000
    await build(env.id)
    expect((await of(id)).fresh).toEqual({ people: 2, secrets: 2, skills: 1, ruleSets: 1, connections: 1, removed: 0 })

    const res = await fresh(id, 'shop 2')
    expect(res.status).toBe(201)
    const made = res.body.workspace
    expect(made).toMatchObject({ name: 'shop 2', resourceClass: 'medium', idleStopMinutes: 45, timeZone: 'Europe/Berlin', myAccess: 'owner', owner: { userId: eddie().userId } })
    expect(made.repositories.map((r: { id: string }) => r.id)).toEqual([env.repositoryId, other.id])
    expect((await call(eddie(), 'GET', `/workspaces/${made.id}/access`)).body.items.map((a: any) => [a.userId, a.role])).toEqual([[eddie().userId, 'owner'], [member, 'editor'], [viewer, 'viewer']])
    // What a runner of it would get: the values, sealed anew for the new rows
    const given = await e.w.t.db.withOrg(A, (tx) => e.w.deps.keys.secrets.resolveWithVersion(tx, made.id))
    expect(given.env).toMatchObject({ API_KEY: 'the-value-of-the-key', SOON: 'gone-tomorrow' })
    expect(given.env.OLD).toBeUndefined()
    const count = async (sql: Promise<unknown>) => ((await sql) as Array<{ n: number }>)[0]!.n
    expect(await count(e.w.t.admin`select count(*)::int as n from library_skill_installs where workspace_id = ${made.id} and skill_id = ${skill}`)).toBe(1)
    expect(await count(e.w.t.admin`select count(*)::int as n from org_rule_set_places where workspace_id = ${made.id} and set_id = ${set} and task is null`)).toBe(1)
    expect(await count(e.w.t.admin`select count(*)::int as n from org_rule_set_places where workspace_id = ${made.id}`)).toBe(1)
    expect(await count(e.w.t.admin`select count(*)::int as n from org_ai_connection_workspaces where workspace_id = ${made.id}`)).toBe(0)

    const ownNames = (await e.w.t.admin`select s.name from personal_secret_places p join personal_secrets s on s.org_id = p.org_id and s.id = p.secret_id where p.workspace_id = ${made.id} order by s.name`) as Array<{ name: string }>
    expect(ownNames.map(({ name }) => name)).toEqual([`OF_EDDIE_${n}`, `OF_MIA_${n}`])

    // It begins with the newer version, and the old one is as it was
    await runs(made.id)
    expect(await of(made.id)).toMatchObject({ began: { id: env.id, build: { number: 2 } }, newer: null })
    expect(await row(id)).toMatchObject({ state: 'running', desired_state: 'running' })
    expect(await of(id)).toMatchObject({ began: { build: { number: 1 } }, newer: { build: { number: 2 } } })
    const audit = (await e.w.t.admin`select action, details from audit_events where org_id = ${A} and target_id = ${made.id} order by occurred_at, id`) as Array<{ action: string; details: any }>
    expect(audit.find((a) => a.action === 'workspace.created')!.details).toMatchObject({ fresh_from: id, resource_class: 'medium', repositories: 2 })
    expect(audit.filter((a) => a.action === 'workspace.access_granted').map((a) => a.details.user_id).sort()).toEqual([member, viewer].sort())
    expect(JSON.stringify(audit)).not.toContain('the-value-of-the-key')
  })

  test('a repository that is not connected any more is left out, and the page says so', async () => {
    const env = await built()
    const other = await e.repository(A)
    const id = await workspace([env.repositoryId, other.id])
    await build(env.id)
    await e.w.t.admin`update repositories set removed_at = now() where id = ${other.id}`
    expect((await of(id)).fresh).toMatchObject({ removed: 1 })
    const res = await fresh(id)
    expect(res.body.workspace.repositories.map((r: { id: string }) => r.id)).toEqual([env.repositoryId])
  })

  test('the same checks as any new workspace: the name, the plan, a suspended organisation, one that is being deleted, the switch', async () => {
    const env = await built()
    const id = await workspace([env.repositoryId])
    await build(env.id)
    for (const name of ['', '   ', 'x'.repeat(81), 'a\nb']) expect((await fresh(id, name)).status).toBe(400)
    const before = ((await e.w.t.admin`select count(*)::int as n from workspaces where org_id = ${A}`) as Array<{ n: number }>)[0]!.n
    await e.w.t.admin`update organizations set suspended_at = now(), suspended_reason = 'test', suspended_by = 'test' where id = ${A}`
    try {
      expect((await fresh(id)).status).toBe(403)
    } finally {
      await e.w.t.admin`update organizations set suspended_at = null, suspended_reason = null, suspended_by = null where id = ${A}`
    }
    await e.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${id}`
    expect((await fresh(id)).status).toBe(403)
    expect((await fresh(Bun.randomUUIDv7())).status).toBe(404)
    expect(((await e.w.t.admin`select count(*)::int as n from workspaces where org_id = ${A}`) as Array<{ n: number }>)[0]!.n).toBe(before)
  })

  test('at the same moment somebody is taken out of the organisation: nobody waits for ever, and they are not in the new one', async () => {
    const env = await built()
    const id = await workspace([env.repositoryId])
    const { userId } = mia
    await call(eddie(), 'PUT', `/workspaces/${id}/access/${userId}`, { role: 'editor' })
    await build(env.id)
    const [made, taken] = await Promise.all([fresh(id), call(people().owner, 'DELETE', `/members/${userId}`)])
    expect([made.status, taken.status]).toEqual([201, 204])
    const left = (await e.w.t.admin`select user_id from workspace_access where workspace_id = ${made.body.workspace.id} and user_id = ${userId}`) as unknown[]
    expect(left).toHaveLength(0)
  })
})

describe('the workspaces of an environment', () => {
  const list = async (environmentId: string, who: Person, query = ''): Promise<EnvironmentWorkspaces> => {
    const res = await call(who, 'GET', `/environments/${environmentId}/workspaces${query}`)
    expect(res.status).toBe(200)
    return res.body
  }

  test('each sees their own, and how many others there are; whoever manages all sees all, but opens only what they are in', async () => {
    const env = await built()
    const [first, second] = [await workspace([env.repositoryId]), await workspace([env.repositoryId], {}, e.who(A))]
    await build(env.id)
    const third = await workspace([env.repositoryId])
    const all = await list(env.id, e.who(A))
    expect(all).toMatchObject({ nextCursor: null, others: 0 })
    expect(all.items.map((w) => [w.id, w.number, w.mayOpen, w.owner?.userId])).toEqual([[third, 2, false, eddie().userId], [second, 1, true, e.who(A).userId], [first, 1, false, eddie().userId]])
    expect(await list(env.id, eddie())).toMatchObject({ items: [{ id: third, state: 'running' }, { id: first }], others: 1 })
    expect(await list(env.id, people().viewer)).toMatchObject({ items: [], others: 3 })
    const page = await list(env.id, e.who(A), '?limit=2')
    expect(page.items.map((w) => w.id)).toEqual([third, second])
    expect((await list(env.id, e.who(A), `?limit=2&cursor=${page.nextCursor}`)).items.map((w) => w.id)).toEqual([first])
    await e.w.t.admin`update workspaces set desired_state = 'deleted' where id = ${first}`
    expect((await list(env.id, e.who(A))).items.map((w) => w.id)).toEqual([third, second])
    expect((await call(e.who(A), 'GET', `/environments/${env.id}`)).body.environment.workspaces).toBe(2)
  })

  test('of no environment, of a hidden one or of another organisation: 404; a wrong cursor: 400', async () => {
    const env = await built()
    expect((await call(e.who(A), 'GET', `/environments/${Bun.randomUUIDv7()}/workspaces`)).status).toBe(404)
    expect((await call(e.who(B), 'GET', `/environments/${env.id}/workspaces`, undefined, B)).status).toBe(404)
    expect((await call(e.who(A), 'GET', `/environments/${env.id}/workspaces?cursor=x`)).status).toBe(400)
  })
})

test('the switch is off: no route answers', async () => {
  const env = await built()
  const id = await workspace([env.repositoryId])
  const flags = new FlagService({ env: 'test', source: dbFlagSource(e.w.t.db), logger: e.logs.logger, now: () => e.w.clock.now })
  const off = e.w.app({ deps: { runners: e.runners, runnerCalls: e.env.runnerCalls as never, flags } })
  for (const [method, path, body] of [['GET', `/environment-choice?repositoryIds=${env.repositoryId}`], ['GET', `/environments/${env.id}/workspaces`], ['GET', `/workspaces/${id}/environment`], ['POST', `/workspaces/${id}/start-fresh`, { name: 'x' }]] as const) {
    const res = await off.call(eddie(), method, `/api/v1/orgs/${A}${path}`, body)
    expect([method, path, res.status, res.body.error?.code]).toEqual([method, path, 403, 'feature_disabled'])
  }
})
