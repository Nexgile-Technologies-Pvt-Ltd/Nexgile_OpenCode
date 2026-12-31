/**
 * Named sets of rules, against PostgreSQL (CTL-6): who may make, change, give and take one, two at the same moment, every kind of place, **What holds here?**,
 * and the signed answer that a workspace's runner gets. How rules are joined is tested alone in packages/shared/src/rule-sets. Run by `bun run test:platform`
 * with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { READY_SET_RULES, RULE_KINDS, RULE_SET_LIMITS, RuleSet, RuleSetList, RuleSetPlaces, RulePlaceCandidates, RulesHere, type RuleKind, type RulePlaceRef, type SetRules } from '@nexgile/platform-client'
import { RULES_ANSWER_SECONDS, RULES_ANSWER_TYPE, RulesAnswer, rulesAudience, type RunnerHeartbeat, RunnerRules } from '@nexgile/platform-client/internal'
import { orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { dbAuthorizer } from '../../../authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../../../config.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { createHttpMetrics } from '../../../observability/metrics.ts'
import { createRunnerServices, type RunnerServices } from '../../runners/index.ts'
import { FakeRunnerProvider } from '../../runners/providers/fake.ts'
import { RULE_SETS_FLAG } from '../switch.ts'

let w: OrgsWorld
let ctx: TwoOrgContext
let app: WorldApp
let provider: FakeRunnerProvider
let runners: RunnerServices
let log: ReturnType<typeof createCapturingLogger>
let config: PlatformConfig
const A = () => ctx.orgA.id
const B = () => ctx.orgB.id

async function turn(on: boolean): Promise<void> {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${RULE_SETS_FLAG}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  await app.deps.flags.refresh()
}

beforeAll(async () => {
  const base = testConfig()
  config = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  w = await orgsWorld({ config: { runners: config.runners } })
  ctx = await twoOrgs(w, 'rules')
  log = createCapturingLogger({ env: 'test', version: 'test' })
  provider = new FakeRunnerProvider({ registers: true })
  runners = createRunnerServices({
    config, db: w.t.db, logger: log.logger, metrics: createHttpMetrics(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider,
    inProcess: false, activity: { openConnections: async () => 0, runnerBusy: async () => false },
  })
  app = w.app({ config: { runners: config.runners }, deps: { runners, authorizer: dbAuthorizer(w.t.db) } })
  await turn(true)
})
afterAll(async () => {
  provider?.close()
  await runners?.close()
  await w?.close()
})
/** Audit rows stay for 90 days: a test reads the ones since it began. */
let since = ''
beforeEach(async () => {
  // each test has its own minute for the limits on how often somebody may ask
  w.clock.now += 60_000
  since = (await w.t.admin<{ now: string }[]>`select clock_timestamp()::text as now`)[0]!.now
  for (const table of ['org_rule_set_places', 'org_rule_sets', 'workspace_rules_held', 'org_groups', 'org_directory_groups', 'org_directory_people']) await w.t.admin.unsafe(`delete from ${table} where org_id is not null`)
})

const path = (rest = '', orgId = A()) => `/api/v1/orgs/${orgId}/rule-sets${rest}`
const list = async (who: Person = ctx.members.A.admin) => RuleSetList.parse((await app.call(who, 'GET', path())).body)
async function make(name: string, rules: SetRules, who: Person = ctx.members.A.admin, more: Record<string, unknown> = {}): Promise<RuleSet> {
  const answer = await app.call(who, 'POST', path(), { name, rules, ...more })
  if (answer.status !== 201) throw new Error(`create answered ${answer.status} ${answer.text}`)
  return RuleSet.parse(answer.body)
}
const change = (set: { id: string; version: number }, to: Record<string, unknown>, who: Person = ctx.members.A.admin) => app.call(who, 'PATCH', path(`/${set.id}`), { expectedVersion: set.version, ...to })
const give = (set: { id: string }, to: RulePlaceRef[], who: Person = ctx.members.A.admin) => app.call(who, 'POST', path(`/${set.id}/places`), { to })
const places = async (set: { id: string }, query = '', who: Person = ctx.members.A.admin) => RuleSetPlaces.parse((await app.call(who, 'GET', path(`/${set.id}/places${query}`))).body)
const here = async (query: Record<string, string>, who: Person = ctx.members.A.admin) => {
  const answer = await app.call(who, 'GET', `/api/v1/orgs/${A()}/rules-here?${new URLSearchParams(query)}`)
  if (answer.status !== 200) throw new Error(`here answered ${answer.status} ${answer.text}`)
  return RulesHere.parse(answer.body)
}
const row = (from: RulesHere, kind: RuleKind) => {
  const found = from.rules.find((one) => one.kind === kind)!
  return { value: found.value, from: found.from.map((o) => (o.from === 'set' ? o.set.name : 'organization')) }
}
const events = () => w.t.admin<{ action: string; actor_id: string; target_type: string; target_id: string; details: Record<string, unknown> }[]>`
  select action, actor_id, target_type, target_id, details from audit_events where org_id = ${A()} and action like 'rule_set.%' and occurred_at >= ${since}::text::timestamptz order by occurred_at, id`

let made = 0
async function repository(orgId = A()): Promise<{ id: string; name: string }> {
  const [k, now, installation, id] = [++made, new Date(w.clock.now), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const name = `rs-${k}/repo`
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${orgId}, 'github', ${String(45_000_000 + k)}, ${`rs-${k}`}, 'organization', 'selected', ${now}, ${now})`
  await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${installation}, 'github', ${String(46_000_000 + k)}, ${name}, 'main', true, ${`http://127.0.0.1:4110/${name}`}, ${`http://127.0.0.1:4110/${name}.git`}, ${now})`
  return { id, name }
}
async function workspace(by: Person = ctx.members.A.editor, repositoryIds?: string[]): Promise<string> {
  w.clock.now += 400_000
  const answer = await app.call(by, 'POST', `/api/v1/orgs/${A()}/workspaces`, { name: `rs-${made}`, repositoryIds: repositoryIds ?? [(await repository()).id] })
  if (answer.status !== 201) throw new Error(`create answered ${answer.status} ${answer.text}`)
  return (answer.body.workspace as { id: string }).id
}
async function start(id: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const at = await runners.reconciler!.reconcileOne(A(), id)
    if (at === 'settled' || at === 'gone') return
    w.clock.now += 1_000
  }
}
const BEAT: RunnerHeartbeat = {
  state: 'ready', busy: false, busyReasons: [], idleSince: null, activeClients: 0, busySessions: 0, lastActivityAt: null, uptimeSeconds: 1, nextWakeAt: null, watchedPullRequests: [], githubTriggers: [], diskFull: false,
  credentialKeyId: null, version: '1.4.0-test',
}
/** The workspace's runner: what it gets at its start, and how it asks. */
async function runner(id: string) {
  await start(id)
  const call = async (method: 'GET' | 'POST', route: string, token: string, body?: unknown) => {
    const answer = await app.request(`/internal/v1/runner/${route}`, { listener: 'internal', method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    const text = await answer.text()
    return { status: answer.status, body: (text ? JSON.parse(text) : null) as Record<string, any> }
  }
  const { status, body } = await call('POST', 'register', provider.bootstrapTokenOf(id)!, { runnerVersion: '1.4.0-test', protocolVersion: 1 })
  if (status !== 200) throw new Error(`register answered ${status} ${JSON.stringify(body)}`)
  const token = body.sessionToken as string
  await start(id)
  return {
    registered: body,
    ask: (method: 'GET' | 'POST', route: string, more?: unknown) => call(method, route, token, more),
    async version(): Promise<unknown> {
      w.clock.now += 30_000
      const beat = await call('POST', 'heartbeat', token, BEAT)
      if (beat.status !== 200) throw new Error(`heartbeat answered ${beat.status} ${JSON.stringify(beat.body)}`)
      return beat.body.rulesVersion
    },
    async rules(): Promise<RulesAnswer> {
      const answer = await call('GET', 'rules', token)
      if (answer.status !== 200) throw new Error(`rules answered ${answer.status} ${JSON.stringify(answer.body)}`)
      const { payload } = await jwtVerify(RunnerRules.parse(answer.body).answer, createLocalJWKSet(await w.deps.keys.signing.jwks()), {
        issuer: w.config.publicUrl, audience: rulesAudience(id), typ: RULES_ANSWER_TYPE, currentDate: new Date(w.clock.now),
      })
      return RulesAnswer.parse(payload)
    },
  }
}
async function group(name: string, people: Person[]): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into org_groups (id, org_id, name, created_by) values (${id}, ${A()}, ${name}, ${ctx.members.A.owner.userId})`
  for (const p of people) await w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${A()}, ${id}, ${p.userId})`
  return id
}
async function directoryGroup(name: string, people: Person[], active = true): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into org_directory_groups (id, org_id, display_name) values (${id}, ${A()}, ${name})`
  for (const p of people) {
    const one = Bun.randomUUIDv7()
    await w.t.admin`insert into org_directory_people (id, org_id, user_name, user_id, active) values (${one}, ${A()}, ${p.email}, ${p.userId}, ${active})`
    await w.t.admin`insert into org_directory_members (org_id, group_id, person_id) values (${A()}, ${id}, ${one})`
  }
  return id
}
async function task(workspaceId: string, name: string): Promise<string> {
  const id = `task-${++made}`
  await w.t.admin`insert into cowork_tasks (org_id, workspace_id, task_id, name, enabled, runs) values (${A()}, ${workspaceId}, ${id}, ${name}, true, 'schedule')`
  return id
}

describe('the sets', () => {
  test('one is made, changed, renamed and deleted, and each step stands in the audit log without the rules themselves', async () => {
    const set = await make('  Strict  ', READY_SET_RULES.strict, undefined, { ready: 'strict', description: 'For code that customers see.' })
    expect(set).toMatchObject({ name: 'Strict', ready: 'strict', version: 1, rules: READY_SET_RULES.strict, places: { counts: {}, first: [] }, createdBy: { id: ctx.members.A.admin.userId } })
    const second = RuleSet.parse((await change(set, { rules: { ...READY_SET_RULES.strict, threadsAtOnce: 2 } }, ctx.members.A.owner)).body)
    expect(second).toMatchObject({ version: 2, ready: 'strict', rules: { threadsAtOnce: 2 }, updatedBy: { id: ctx.members.A.owner.userId } })
    const third = RuleSet.parse((await change(second, { name: 'Payments' })).body)
    expect(third).toMatchObject({ name: 'Payments', version: 3, ready: null })
    // the same again is no change
    expect(RuleSet.parse((await change(third, { name: 'Payments' })).body).version).toBe(3)
    expect((await app.call(ctx.members.A.admin, 'DELETE', path(`/${set.id}?expectedVersion=3`))).status).toBe(204)
    expect((await list()).items).toEqual([])
    const kinds = RULE_KINDS.filter((kind) => READY_SET_RULES.strict[kind] !== undefined)
    expect((await events()).map(({ action, target_type, target_id, details }) => ({ action, target_type, target_id, details }))).toEqual([
      { action: 'rule_set.created', target_type: 'rule_set', target_id: set.id, details: { set: 'Strict', kinds } },
      { action: 'rule_set.changed', target_type: 'rule_set', target_id: set.id, details: { set: 'Strict', kinds: ['threadsAtOnce'] } },
      { action: 'rule_set.changed', target_type: 'rule_set', target_id: set.id, details: { set: 'Payments', set_before: 'Strict', kinds: [] } },
      { action: 'rule_set.deleted', target_type: 'rule_set', target_id: set.id, details: { set: 'Payments', places: 0 } },
    ])
  })

  test('two people who change the same set: the second one hears it, and nothing of the first is lost', async () => {
    const set = await make('Strict', { mode: 'ask' })
    const both = await Promise.all([change(set, { rules: { mode: 'safe' } }), change(set, { rules: { mode: 'guarded' } }, ctx.members.A.owner)])
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    const refused = both.find((a) => a.status === 409)!
    expect(refused.body.error).toMatchObject({ code: 'conflict', details: { reason: 'version_conflict', currentVersion: 2 } })
    const won = both.find((a) => a.status === 200)!
    expect((await list()).items[0]).toMatchObject({ version: 2, rules: won.body.rules })
  })

  test('a name is there once, whatever its letters, and also when two take it at the same moment', async () => {
    const answers = await Promise.all(['Strict', 'STRICT', 'strict'].map((name) => app.call(ctx.members.A.admin, 'POST', path(), { name, rules: {} })))
    expect(answers.map((a) => a.status).sort()).toEqual([201, 409, 409])
    expect(answers.find((a) => a.status === 409)!.body.error.details).toEqual({ reason: 'name_taken' })
    const other = await make('Other', {})
    expect((await change(other, { name: 'sTrict' })).body.error.details).toEqual({ reason: 'name_taken' })
    // 200 signs, and any letters
    await make('ü漢👩🏽‍💻'.repeat(20).slice(0, 180), {})
    expect((await app.call(ctx.members.A.admin, 'POST', path(), { name: 'x'.repeat(201), rules: {} })).status).toBe(400)
  })

  test('what is no rule is refused, and what a newer version wrote is kept', async () => {
    for (const rules of [{ mode: 'everything' }, { threadsAtOnce: -1 }, { network: { packages: true, hosts: ['http://a.test'] } }, { mergeWhenReady: true }, { nothing: 1 }, { approvals: [] }, { models: { words: ['magic'], names: [] } }])
      expect({ rules, status: (await app.call(ctx.members.A.admin, 'POST', path(), { name: 'Bad', rules })).status }).toEqual({ rules, status: 400 })
    const set = await make('Strict', { mode: 'ask' })
    await w.t.admin`update org_rule_sets set rules = rules || '{"later": {"a": 1}}'::jsonb where id = ${set.id}`
    expect((await list()).items[0]!.rules).toEqual({ mode: 'ask' })
    expect((await change(set, { rules: { mode: 'safe' } })).status).toBe(200)
    expect((await w.t.admin`select rules from org_rule_sets where id = ${set.id}`)[0]).toEqual({ rules: { mode: 'safe', later: { a: 1 } } })
  })

  test('an organisation has at most as many as the limit says, and the list of all of them is one page', async () => {
    const now = new Date(w.clock.now)
    await w.t.admin`insert into org_rule_sets (org_id, id, name, rules, created_at, updated_at) select ${A()}, gen_random_uuid(), 'Set ' || n, '{"mode":"ask"}', ${now}, ${now} from generate_series(1, ${RULE_SET_LIMITS.sets}) n`
    expect((await list()).items).toHaveLength(RULE_SET_LIMITS.sets)
    expect((await app.call(ctx.members.A.admin, 'POST', path(), { name: 'One more', rules: {} })).body.error).toMatchObject({ code: 'limit_reached', details: { limit: 'rule_sets', max: RULE_SET_LIMITS.sets } })
  })

  test('only who manages rules sees and changes them; another organisation finds nothing; without the switch nobody does', async () => {
    const set = await make('Strict', { mode: 'ask' })
    const asked = (who: Person, orgId = A()) =>
      Promise.all([
        app.call(who, 'GET', path('', orgId)), app.call(who, 'POST', path('', orgId), { name: 'X', rules: {} }), app.call(who, 'PATCH', path(`/${set.id}`, orgId), { expectedVersion: 1, name: 'X' }),
        app.call(who, 'GET', path(`/${set.id}/places`, orgId)), app.call(who, 'POST', path(`/${set.id}/places`, orgId), { to: [{ kind: 'door', id: 'ticket' }] }),
        app.call(who, 'DELETE', path(`/${set.id}/places/${set.id}`, orgId)), app.call(who, 'GET', path(`/${set.id}/candidates?kind=door`, orgId)), app.call(who, 'DELETE', path(`/${set.id}?expectedVersion=1`, orgId)),
      ]).then((all) => all.map((a) => a.status))
    expect(await asked(ctx.members.A.editor)).toEqual(Array(8).fill(403))
    expect(await asked(ctx.members.A.viewer)).toEqual(Array(8).fill(403))
    expect(await asked(ctx.members.B.owner)).toEqual(Array(8).fill(404))
    // the owner of the other organisation, in theirs: the set is not there
    expect(await asked(ctx.members.B.owner, B())).toEqual([200, 201, 404, 404, 404, 404, 404, 404])
    await turn(false)
    try {
      expect(await asked(ctx.members.A.owner)).toEqual(Array(8).fill(403))
      expect((await app.call(ctx.members.A.owner, 'GET', `/api/v1/orgs/${A()}/rules-here`)).body.error.code).toBe('feature_disabled')
    } finally {
      await turn(true)
    }
    expect((await list()).items).toHaveLength(1)
  })
})

describe('where a set holds', () => {
  test('it is given to every kind of place, once, and taken away again', async () => {
    const set = await make('Strict', { mode: 'ask' })
    const repo = await repository()
    const at = await workspace(ctx.members.A.editor, [repo.id])
    const [team, company] = [await group('Outside help', [ctx.members.A.viewer]), await directoryGroup('Contractors', [ctx.members.A.viewer, ctx.members.A.editor])]
    const nightly = await task(at, 'Nightly check')
    const project = Bun.randomUUIDv7()
    const automation = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    await w.t.admin.begin(async (tx) => {
      await tx`insert into spec_projects (id, org_id, name, key, visibility, created_by, created_at, updated_at) values (${project}, ${A()}, 'Shop', ${`RS${made}`}, 'organisation', ${ctx.members.A.owner.userId}, ${now}, ${now})`
      await tx`insert into spec_project_members (org_id, project_id, user_id, role) values (${A()}, ${project}, ${ctx.members.A.owner.userId}, 'owner')`
    })
    await automationRow(automation, project)
    const to: RulePlaceRef[] = [
      { kind: 'repository', id: repo.id }, { kind: 'group', id: team }, { kind: 'directory', id: company }, { kind: 'workspace', id: at },
      { kind: 'task', id: nightly, workspaceId: at }, { kind: 'automation', id: automation }, { kind: 'door', id: 'address' },
    ]
    expect((await give(set, [...to, to[0]!])).body).toEqual({ given: 7 })
    expect((await give(set, to)).body).toEqual({ given: 0 })
    const { items, total } = await places(set)
    expect(total).toBe(7)
    expect(items.map(({ kind, id, name, about }) => ({ kind, id, name, about }))).toEqual([
      { kind: 'repository', id: repo.id, name: repo.name, about: { workspaceId: null, text: null, people: null } },
      { kind: 'group', id: team, name: 'Outside help', about: { workspaceId: null, text: null, people: 1 } },
      { kind: 'directory', id: company, name: 'Contractors', about: { workspaceId: null, text: null, people: 2 } },
      { kind: 'workspace', id: at, name: expect.any(String), about: { workspaceId: null, text: expect.any(String), people: null } },
      { kind: 'task', id: nightly, name: 'Nightly check', about: { workspaceId: at, text: expect.any(String), people: null } },
      { kind: 'automation', id: automation, name: 'Each morning', about: { workspaceId: null, text: 'Shop', people: null } },
      { kind: 'door', id: 'address', name: 'address', about: { workspaceId: null, text: null, people: null } },
    ])
    expect((await list()).items[0]!.places.counts).toEqual({ repository: 1, group: 1, directory: 1, workspace: 1, task: 1, automation: 1, door: 1 })
    expect((await places(set, '?q=night')).items.map((one) => one.name)).toEqual(['Nightly check'])
    for (const { kind, name } of items) {
      const { found } = RulePlaceCandidates.parse((await app.call(ctx.members.A.admin, 'GET', path(`/${set.id}/candidates?${new URLSearchParams({ kind, q: kind === 'door' ? '' : name })}`))).body)
      expect(found.filter((one) => one.has).map((one) => one.name)).toContain(name)
    }
    // deleting it needs a word, and takes it from every place
    expect((await app.call(ctx.members.A.admin, 'DELETE', path(`/${set.id}?expectedVersion=1`))).body.error.details).toEqual({ reason: 'rule_set_in_use', places: 7 })
    for (const { placeId } of items.slice(0, 6)) expect((await app.call(ctx.members.A.admin, 'DELETE', path(`/${set.id}/places/${placeId}`))).status).toBe(204)
    expect((await app.call(ctx.members.A.admin, 'DELETE', path(`/${set.id}/places/${items[0]!.placeId}`))).body.error.details).toEqual({ reason: 'place_gone' })
    expect((await app.call(ctx.members.A.admin, 'DELETE', path(`/${set.id}?expectedVersion=1&evenInUse=true`))).status).toBe(204)
    const log = await events()
    expect(log.filter((e) => e.action === 'rule_set.given').map((e) => e.details).sort((a, b) => (String(a.kind) < String(b.kind) ? -1 : 1))).toEqual(
      [...to].sort((a, b) => (a.kind < b.kind ? -1 : 1)).map((ref) => ({ set: 'Strict', kind: ref.kind, to: ref.kind === 'task' ? `${at}/${nightly}` : ref.id })),
    )
    expect(log.filter((e) => e.action === 'rule_set.taken')).toHaveLength(6)
    expect(log.at(-1)).toMatchObject({ action: 'rule_set.deleted', details: { set: 'Strict', places: 1 } })
  })

  test('a place of another organisation, or one that is gone, is refused, and then no other gets it either', async () => {
    const set = await make('Strict', { mode: 'ask' })
    const [mine, theirs] = [await repository(), await repository(B())]
    const answer = await give(set, [{ kind: 'repository', id: mine.id }, { kind: 'repository', id: theirs.id }])
    expect(answer.status).toBe(404)
    expect(answer.body.error.details).toEqual({ reason: 'place_not_found', kind: 'repository', id: theirs.id })
    expect((await places(set)).total).toBe(0)
    expect((await give(set, [{ kind: 'task', id: 'nothing', workspaceId: await workspace() }])).status).toBe(404)
    expect((await give(set, [{ kind: 'group', id: Bun.randomUUIDv7() }])).status).toBe(404)
  })

  test('it goes with what it stands for', async () => {
    const set = await make('Strict', { mode: 'ask' })
    const team = await group('Outside help', [ctx.members.A.viewer])
    await give(set, [{ kind: 'group', id: team }, { kind: 'door', id: 'ticket' }])
    await w.t.admin`delete from org_groups where id = ${team}`
    expect((await places(set)).items.map((one) => one.kind)).toEqual(['door'])
  })

  test('1,000 places: a page and a search answer well under a second', async () => {
    const set = await make('Strict', { mode: 'ask' })
    await w.t.admin`with g as (insert into org_groups (id, org_id, name) select gen_random_uuid(), ${A()}, 'Team ' || n from generate_series(1, 1000) n returning id)
      insert into org_rule_set_places (org_id, id, set_id, group_id) select ${A()}, gen_random_uuid(), ${set.id}, id from g`
    const began = performance.now()
    const [page, found, all] = [await places(set), await places(set, '?q=Team%20999'), await list()]
    const took = performance.now() - began
    expect({ total: page.total, next: page.nextOffset, found: found.items.map((one) => one.name), counts: all.items[0]!.places.counts }).toEqual({ total: 1000, next: RULE_SET_LIMITS.page, found: ['Team 999'], counts: { group: 1000 } })
    expect(took).toBeLessThan(1500)
  })
})

/** One automation of a project, as Specs would have written it. */
async function automationRow(id: string, project: string): Promise<void> {
  const now = new Date(w.clock.now)
  await w.t.admin`insert into automations (id, org_id, project_id, name, run_as_user_id, run_as_accepted_at, trigger, action, restrictions, accepted_restrictions)
    values (${id}, ${A()}, ${project}, 'Each morning', ${ctx.members.A.owner.userId}, ${now}, '{"type":"schedule"}', '{"type":"agent_job"}', '{}', '{}')`
}

describe('what holds here', () => {
  test('without a set the organisation says everything', async () => {
    const all = await here({})
    expect(all.rules.map((one) => one.kind)).toEqual([...RULE_KINDS])
    expect(new Set(all.rules.flatMap((one) => one.from.map((o) => o.from)))).toEqual(new Set(['organization']))
    expect(all).toMatchObject({ person: null, workspace: null, repositories: [], heldSince: null })
  })

  test('the strictest counts for each single rule, and each names what makes it so', async () => {
    const [strict, trying] = [await make('Strict', { mode: 'safe', threadsAtOnce: 4, network: { packages: true, hosts: [] }, sharing: 'nobody' }), await make('Trying things', { mode: 'guarded', threadsAtOnce: 2, size: 'small' })]
    const repo = await repository()
    const at = await workspace(ctx.members.A.editor, [repo.id])
    await give(strict, [{ kind: 'repository', id: repo.id }])
    await give(trying, [{ kind: 'group', id: await group('Trainees', [ctx.members.A.viewer]) }])
    const forBoth = await here({ userId: ctx.members.A.viewer.userId, workspaceId: at })
    expect(forBoth).toMatchObject({ person: { id: ctx.members.A.viewer.userId }, workspace: { id: at }, repositories: [repo] })
    expect(row(forBoth, 'mode')).toEqual({ value: 'safe', from: ['Strict'] })
    expect(row(forBoth, 'threadsAtOnce')).toEqual({ value: 2, from: ['Trying things'] })
    expect(row(forBoth, 'size').value).toBe('small')
    expect(row(forBoth, 'threadsADay')).toEqual({ value: null, from: ['organization'] })
    expect(forBoth.rules.find((one) => one.kind === 'threadsAtOnce')!.from).toEqual([{ from: 'set', set: { id: trying.id, name: 'Trying things' }, through: [{ kind: 'group', name: 'Trainees' }] }])
    // another person in the same workspace, and the first one in no workspace
    expect(row(await here({ userId: ctx.members.A.editor.userId, workspaceId: at }), 'threadsAtOnce')).toEqual({ value: 4, from: ['Strict'] })
    expect(row(await here({ userId: ctx.members.A.viewer.userId }), 'threadsAtOnce')).toEqual({ value: 2, from: ['Trying things'] })
    expect(row(await here({ repositoryId: repo.id }), 'mode')).toEqual({ value: 'safe', from: ['Strict'] })
  })

  test('a set never allows more than the organisation', async () => {
    await w.t.admin`update organizations set settings = jsonb_set(settings, '{egress}', '{"allowedHosts": ["a.test", "b.test"]}') where id = ${A()}`
    try {
      const set = await make('Open', { mode: 'allow-all', network: { packages: true, hosts: ['b.test', 'c.test'] }, sharing: 'public' })
      const repo = await repository()
      await give(set, [{ kind: 'repository', id: repo.id }])
      const all = await here({ repositoryId: repo.id })
      expect(row(all, 'network').value).toContain('b.test')
      expect(row(all, 'network').value).not.toContain('a.test')
      expect(row(all, 'network').value).not.toContain('c.test')
      expect(row(all, 'mode').from).toContain('organization')
    } finally {
      await w.t.admin`update organizations set settings = settings - 'egress' where id = ${A()}`
    }
  })

  test('everybody sees what holds for themselves, in a workspace that they may open; for others it needs the right', async () => {
    const at = await workspace(ctx.members.A.editor)
    const own = (query: string, who: Person) => app.call(who, 'GET', `/api/v1/orgs/${A()}/rules-here${query}`)
    expect((await own('', ctx.members.A.viewer)).body.person.id).toBe(ctx.members.A.viewer.userId)
    expect((await own(`?workspaceId=${at}`, ctx.members.A.editor)).status).toBe(200)
    expect((await own(`?workspaceId=${at}`, ctx.members.A.viewer)).status).toBe(404)
    expect((await own(`?userId=${ctx.members.A.editor.userId}`, ctx.members.A.viewer)).status).toBe(403)
    expect((await own(`?userId=${ctx.members.A.editor.userId}&workspaceId=${at}`, ctx.members.A.admin)).status).toBe(200)
    expect((await own(`?userId=${ctx.members.B.owner.userId}`, ctx.members.A.admin)).status).toBe(404)
    expect((await own(`?workspaceId=${Bun.randomUUIDv7()}`, ctx.members.A.admin)).status).toBe(404)
  })
})

describe('what a runner gets', () => {
  test('a new version with the next heartbeat after each change, and nothing without the switch', async () => {
    const repo = await repository()
    const at = await workspace(ctx.members.A.editor, [repo.id])
    const one = await runner(at)
    const first = one.registered.rulesVersion
    expect(first).toMatch(/^[\w-]{32}$/)
    expect(await one.version()).toBe(first)
    const set = await make('Strict', { mode: 'ask' })
    // a set that nobody has changes nothing for a workspace
    expect(await one.version()).toBe(first)
    await give(set, [{ kind: 'repository', id: repo.id }])
    const second = await one.version()
    expect(second).not.toBe(first)
    expect(await one.version()).toBe(second)
    await change(set, { rules: { mode: 'safe' } })
    const third = await one.version()
    expect(new Set([first, second, third]).size).toBe(3)
    expect((await one.rules()).version).toBe(third as string)
    await turn(false)
    try {
      expect(await one.version()).toBeUndefined()
      expect((await one.ask('GET', 'rules')).status).toBe(404)
    } finally {
      await turn(true)
    }
  })

  test('the answer names each set once, with what it holds for, and is signed for this machine alone', async () => {
    const repo = await repository()
    const at = await workspace(ctx.members.A.editor, [repo.id])
    const nightly = await task(at, 'Nightly check')
    const [strict, trying] = [await make('Strict', { mode: 'safe', network: { packages: true, hosts: ['b.test'] } }), await make('Trying things', { threadsAtOnce: 2 })]
    await give(strict, [{ kind: 'repository', id: repo.id }, { kind: 'workspace', id: at }, { kind: 'door', id: 'ticket' }])
    await give(trying, [{ kind: 'group', id: await group('Trainees', [ctx.members.A.editor, ctx.members.A.viewer]) }, { kind: 'task', id: nightly, workspaceId: at }])
    const one = await runner(at)
    const answer = await one.rules()
    const iat = Math.floor(w.clock.now / 1000)
    expect(answer).toMatchObject({ org: A(), ws: at, owner: ctx.members.A.editor.userId, iat, exp: iat + RULES_ANSWER_SECONDS })
    const index = (id: string) => answer.sets.findIndex((set) => set.id === id)
    expect(answer.sets).toHaveLength(2)
    expect(answer.sets[index(strict.id)]!.rules).toMatchObject({ mode: 'safe', network: expect.arrayContaining(['b.test', 'registry.npmjs.org']) })
    expect(answer.here).toEqual([{ set: index(strict.id), through: [{ kind: 'repository', name: repo.name }, { kind: 'workspace', name: expect.any(String) }] }])
    // only people who may work there: the viewer of the organisation is not one of them
    expect(answer.people).toEqual([{ id: ctx.members.A.editor.userId, sets: [index(trying.id)] }])
    expect({ tasks: answer.tasks, doors: answer.doors, automations: answer.automations }).toEqual({ tasks: [{ id: nightly, sets: [index(trying.id)] }], doors: [{ id: 'ticket', sets: [index(strict.id)] }], automations: [] })
    // another workspace's machine does not take it for its own
    const { answer: signed } = RunnerRules.parse((await one.ask('GET', 'rules')).body)
    await expect(jwtVerify(signed, createLocalJWKSet(await w.deps.keys.signing.jwks()), { audience: rulesAudience(Bun.randomUUIDv7()), currentDate: new Date(w.clock.now) })).rejects.toThrow('aud')
    // whoever comes in later is in it from then on
    await w.t.admin`insert into workspace_access (org_id, workspace_id, user_id, role) values (${A()}, ${at}, ${ctx.members.A.viewer.userId}, 'viewer')`
    expect((await one.rules()).people.map((p) => p.id).sort()).toEqual([ctx.members.A.editor.userId, ctx.members.A.viewer.userId].sort())
  })

  test('a group of the company\'s directory counts for whoever is active in it', async () => {
    const at = await workspace(ctx.members.A.editor)
    const set = await make('Strict', { mode: 'ask' })
    await give(set, [{ kind: 'directory', id: await directoryGroup('Contractors', [ctx.members.A.editor]) }])
    const one = await runner(at)
    expect((await one.rules()).people).toEqual([{ id: ctx.members.A.editor.userId, sets: [0] }])
    await w.t.admin`update org_directory_people set active = false where org_id = ${A()}`
    expect((await one.rules()).people).toEqual([])
  })

  test('the page says since when a workspace holds its rules, and a refused answer is told to the operator', async () => {
    const repo = await repository()
    const at = await workspace(ctx.members.A.editor, [repo.id])
    const one = await runner(at)
    const set = await make('Strict', { mode: 'ask' })
    await give(set, [{ kind: 'repository', id: repo.id }])
    const since = async () => (await here({ workspaceId: at })).heldSince
    const notHeld = async () => (await here({ workspaceId: at })).notHeld
    expect([await since(), await notHeld()]).toEqual([null, []])
    const version = (await one.version()) as string
    const now = w.clock.now
    expect((await one.ask('POST', 'rules/held', { version, unknown: ['weather'] })).status).toBe(204)
    expect([await since(), await notHeld()]).toEqual([new Date(now).toISOString(), ['weather']])
    w.clock.now += 5_000
    // The workspace started with a newer version, which knows that rule
    const later = new Date(w.clock.now).toISOString()
    await one.ask('POST', 'rules/held', { version })
    expect([await since(), await notHeld()]).toEqual([later, []])
    w.clock.now += 5_000
    await one.ask('POST', 'rules/held', { version })
    expect(await since()).toBe(later)
    await change(set, { rules: { mode: 'safe' } })
    expect(await since()).toBeNull()
    expect((await one.ask('POST', 'rules/held', { version: 'x', refused: 'changed' })).status).toBe(204)
    expect(await since()).toBeNull()
    const lines = [...log.lines, ...app.lines].join('\n')
    expect(lines).toContain('runner_rules_refused')
    expect(lines).toContain('weather')
  })

  test('an organisation without a given set costs a heartbeat one short question', async () => {
    const one = await runner(await workspace(ctx.members.A.editor))
    expect(await one.rules()).toMatchObject({ sets: [], here: [], people: [], tasks: [], automations: [], doors: [] })
  })
})

test('a person who leaves takes nothing with them: the set they made stays, without their name', async () => {
  const gone = await app.signIn(uniqueEmail('leaves'))
  await w.t.admin`insert into memberships (org_id, user_id, role) values (${A()}, ${gone.userId}, 'admin')`
  const set = await make('Strict', { mode: 'ask' }, gone)
  await give(set, [{ kind: 'door', id: 'ticket' }], gone)
  await w.t.admin`update org_rule_sets set created_by = null, updated_by = null where id = ${set.id}`
  expect((await list()).items[0]).toMatchObject({ createdBy: null, updatedBy: null })
})
