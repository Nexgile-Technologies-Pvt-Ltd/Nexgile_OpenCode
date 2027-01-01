/** What the tests of the sets of rules stand on (CTL-6): two organisations, the routes, and the runner of a workspace as far as it asks for its rules. */
import { afterAll, beforeAll, beforeEach, test } from 'bun:test'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { type FlagKey, RuleSet, RuleSetList, RuleSetPlaces, RulesHere, type RuleKind, type RulePlaceRef, type SetRules } from '@nexgile/platform-client'
import { RULES_ANSWER_TYPE, RulesAnswer, rulesAudience, type RunnerHeartbeat, RunnerRules } from '@nexgile/platform-client/internal'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { createAuditSink } from '../../../audit/sink.ts'
import { dbAuthorizer } from '../../../authz/authorize.ts'
import { testConfig, type PlatformConfig } from '../../../config.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { createHttpMetrics } from '../../../observability/metrics.ts'
import { createRunnerServices, type RunnerServices } from '../../runners/index.ts'
import { FakeRunnerProvider } from '../../runners/providers/fake.ts'
import { RULE_SETS_FLAG } from '../switch.ts'


export let w: OrgsWorld
export let ctx: TwoOrgContext
export let app: WorldApp
export let provider: FakeRunnerProvider
export let runners: RunnerServices
export let log: ReturnType<typeof createCapturingLogger>
let config: PlatformConfig
export const A = () => ctx.orgA.id
export const B = () => ctx.orgB.id

export async function turn(on: boolean, flag: FlagKey = RULE_SETS_FLAG): Promise<void> {
  await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values (${flag}, ${{ enabled: on, percent: 100 }}::jsonb, now(), 'test')
    on conflict (key) do update set rules = excluded.rules, updated_at = now()`
  // The first may be one that read before this change
  await app.deps.flags.refresh()
  await app.deps.flags.refresh()
}

/** Audit rows stay for 90 days: a test reads the ones since it began. */
let since = ''
/** Before and after the tests of a file: an organisation with people, a runner that is only made up, and the switch on. Each test begins without any set. */
/** `more`: what the configuration says beside it, asked when the tests begin. */
export function openRulesWorld(more: () => Partial<PlatformConfig> | Promise<Partial<PlatformConfig>> = () => ({})): void {
  beforeAll(async () => {
    const own = await more()
    const base = testConfig()
    config = { ...base, ...own, runners: { ...base.runners, startTimeoutSeconds: 3600, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
    w = await orgsWorld({ config: { ...own, runners: config.runners } })
    ctx = await twoOrgs(w, 'rules')
    log = createCapturingLogger({ env: 'test', version: 'test' })
    provider = new FakeRunnerProvider({ registers: true })
    runners = createRunnerServices({
      config, db: w.t.db, logger: log.logger, metrics: createHttpMetrics(), auditSink: createAuditSink({ db: w.t.db, env: 'test' }), keys: w.deps.keys, now: () => w.clock.now, provider,
      inProcess: false, activity: { openConnections: async () => 0, runnerBusy: async () => false },
    })
    app = w.app({ config: { ...own, runners: config.runners }, deps: { runners, authorizer: dbAuthorizer(w.t.db) } })
    await turn(true)
  })
  afterAll(async () => {
    provider?.close()
    await runners?.close()
    await w?.close()
  })
  beforeEach(async () => {
    // each test has its own minute for the limits on how often somebody may ask
    w.clock.now += 60_000
    since = (await w.t.admin<{ now: string }[]>`select clock_timestamp()::text as now`)[0]!.now
    for (const table of ['org_rule_set_places', 'org_rule_sets', 'workspace_rules_held', 'org_groups', 'org_directory_groups', 'org_directory_people']) await w.t.admin.unsafe(`delete from ${table} where org_id is not null`)
  })
}

export const path = (rest = '', orgId = A()) => `/api/v1/orgs/${orgId}/rule-sets${rest}`
export const list = async (who: Person = ctx.members.A.admin) => RuleSetList.parse((await app.call(who, 'GET', path())).body)
export async function make(name: string, rules: SetRules, who: Person = ctx.members.A.admin, more: Record<string, unknown> = {}): Promise<RuleSet> {
  const answer = await app.call(who, 'POST', path(), { name, rules, ...more })
  if (answer.status !== 201) throw new Error(`create answered ${answer.status} ${answer.text}`)
  return RuleSet.parse(answer.body)
}
export const change = (set: { id: string; version: number }, to: Record<string, unknown>, who: Person = ctx.members.A.admin) => app.call(who, 'PATCH', path(`/${set.id}`), { expectedVersion: set.version, ...to })
export const give = (set: { id: string }, to: RulePlaceRef[], who: Person = ctx.members.A.admin) => app.call(who, 'POST', path(`/${set.id}/places`), { to })
export const places = async (set: { id: string }, query = '', who: Person = ctx.members.A.admin) => RuleSetPlaces.parse((await app.call(who, 'GET', path(`/${set.id}/places${query}`))).body)
export const here = async (query: Record<string, string>, who: Person = ctx.members.A.admin) => {
  const answer = await app.call(who, 'GET', `/api/v1/orgs/${A()}/rules-here?${new URLSearchParams(query)}`)
  if (answer.status !== 200) throw new Error(`here answered ${answer.status} ${answer.text}`)
  return RulesHere.parse(answer.body)
}
export const row = (from: RulesHere, kind: RuleKind) => {
  const found = from.rules.find((one) => one.kind === kind)!
  return { value: found.value, from: found.from.map((o) => (o.from === 'set' ? o.set.name : 'organization')) }
}
export const events = () => w.t.admin<{ action: string; actor_id: string; target_type: string; target_id: string; details: Record<string, unknown> }[]>`
  select action, actor_id, target_type, target_id, details from audit_events where org_id = ${A()} and action like 'rule_set.%' and occurred_at >= ${since}::text::timestamptz order by occurred_at, id`

let made = 0
export async function repository(orgId = A()): Promise<{ id: string; name: string }> {
  const [k, now, installation, id] = [++made, new Date(w.clock.now), Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  const name = `rs-${k}/repo`
  await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${installation}, ${orgId}, 'github', ${String(45_000_000 + k)}, ${`rs-${k}`}, 'organization', 'selected', ${now}, ${now})`
  await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${installation}, 'github', ${String(46_000_000 + k)}, ${name}, 'main', true, ${`http://127.0.0.1:4110/${name}`}, ${`http://127.0.0.1:4110/${name}.git`}, ${now})`
  return { id, name }
}
export async function workspace(by: Person = ctx.members.A.editor, repositoryIds?: string[]): Promise<string> {
  w.clock.now += 400_000
  const answer = await app.call(by, 'POST', `/api/v1/orgs/${A()}/workspaces`, { name: `rs-${made}`, repositoryIds: repositoryIds ?? [(await repository()).id] })
  if (answer.status !== 201) throw new Error(`create answered ${answer.status} ${answer.text}`)
  return (answer.body.workspace as { id: string }).id
}
export async function start(id: string): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const at = await runners.reconciler!.reconcileOne(A(), id)
    if (at === 'settled' || at === 'gone') return
    w.clock.now += 1_000
  }
}
export const BEAT: RunnerHeartbeat = {
  state: 'ready', busy: false, busyReasons: [], idleSince: null, activeClients: 0, busySessions: 0, lastActivityAt: null, uptimeSeconds: 1, nextWakeAt: null, watchedPullRequests: [], githubTriggers: [], diskFull: false,
  credentialKeyId: null, version: '1.4.0-test',
}
/** The workspace's runner: what it gets at its start, and how it asks. */
export async function runner(id: string) {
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
    token,
    ask: (method: 'GET' | 'POST', route: string, more?: unknown) => call(method, route, token, more),
    async beat(): Promise<Record<string, unknown>> {
      w.clock.now += 30_000
      const beat = await call('POST', 'heartbeat', token, BEAT)
      if (beat.status !== 200) throw new Error(`heartbeat answered ${beat.status} ${JSON.stringify(beat.body)}`)
      return beat.body
    },
    async version(): Promise<unknown> {
      return (await this.beat()).rulesVersion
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
export async function group(name: string, people: Person[]): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into org_groups (id, org_id, name, created_by) values (${id}, ${A()}, ${name}, ${ctx.members.A.owner.userId})`
  for (const p of people) await w.t.admin`insert into org_group_members (org_id, group_id, user_id) values (${A()}, ${id}, ${p.userId})`
  return id
}
export async function directoryGroup(name: string, people: Person[], active = true): Promise<string> {
  const id = Bun.randomUUIDv7()
  await w.t.admin`insert into org_directory_groups (id, org_id, display_name) values (${id}, ${A()}, ${name})`
  for (const p of people) {
    const one = Bun.randomUUIDv7()
    await w.t.admin`insert into org_directory_people (id, org_id, user_name, user_id, active) values (${one}, ${A()}, ${p.email}, ${p.userId}, ${active})`
    await w.t.admin`insert into org_directory_members (org_id, group_id, person_id) values (${A()}, ${id}, ${one})`
  }
  return id
}
export async function task(workspaceId: string, name: string): Promise<string> {
  const id = `task-${++made}`
  await w.t.admin`insert into cowork_tasks (org_id, workspace_id, task_id, name, enabled, runs) values (${A()}, ${workspaceId}, ${id}, ${name}, true, 'schedule')`
  return id
}
