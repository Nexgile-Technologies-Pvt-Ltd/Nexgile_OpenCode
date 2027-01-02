/**
 * Feature flags, kill switches, the beta allow-list and the waitlist against PostgreSQL (OPS-16): the flag routes and
 * who may read them, a route gate with the propagation time measured (with the `feature_flags` notification and
 * with the 10 s read alone), every change's `feature_flag_changes` row and audit event (through `bun run admin`), the
 * waitlist answers and limits, the first sign-in with the allow-list on, `cloud.signup` off, `cloud.runner.wake` off,
 * the heartbeat's `disabledFeatures`, and the store going away (the last values stay; a start with no store uses the
 * defaults). The gateway's refusal of a gated channel is in gateway.integration.ts. Run by `bun run test:platform`
 * with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SQL } from 'bun'
import { FLAG_KEYS, TRY_PLACES, tryPlaceKey } from '@nexgile/platform-client'
import { runAdmin } from '../src/admin/cli.ts'
import { createAuditSink } from '../src/audit/sink.ts'
import { addAllowlistEntry, joinWaitlist } from '../src/beta/allowlist.ts'
import { FLAG_REFRESH_MS, FlagService } from '../src/flags/flags.ts'
import { FLAGS } from '../src/flags/registry.ts'
import { changeFlag, dbFlagSource, deleteOldFlagChanges, FlagChangeError, listStoredFlags } from '../src/flags/store.ts'
import { featuresFor, registerDisabledFeaturesSource } from '../src/modules/runners/heartbeat.ts'
import { createRunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { testConfig } from '../src/config.ts'
import { platformTestDb } from './helpers/platform-db.ts'
import { authorize, callback, setCookies, startSignIn } from './helpers/sign-in.ts'
import { BASE, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const OPERATOR = 'ops@nexgile.test'
let w: OrgsWorld
let ctx: TwoOrgContext
let flags: FlagService
let app: WorldApp
const flagLog = createCapturingLogger({ env: 'test', version: 'test' })
const audit = () => createAuditSink({ db: w.t.db, env: 'test' })

/** `bun run admin <args>` against the world's database: exit code, stdout and stderr lines. */
async function admin(args: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = []
  const err: string[] = []
  const code = await runAdmin(args, {}, { io: { out: (l) => void out.push(l), err: (l) => void err.push(l) }, db: w.t.db, config: w.config })
  return { code, out, err }
}

const change = (key: Parameters<typeof changeFlag>[1], rules: Parameters<typeof changeFlag>[2], reason = 'integration test') => changeFlag(w.t.db, key, rules, { audit: audit(), operator: OPERATOR, reason })

/** Polls `check` every 25 ms until it is true; the milliseconds it took (throws after `limitMs`). */
async function within(limitMs: number, check: () => Promise<boolean>): Promise<number> {
  const start = Date.now()
  while (Date.now() - start < limitMs) {
    if (await check()) return Date.now() - start
    await Bun.sleep(25)
  }
  throw new Error(`not within ${limitMs} ms`)
}

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'flags')
  flags = new FlagService({ env: 'test', source: dbFlagSource(w.t.db), logger: flagLog.logger })
  await flags.start()
  app = w.app({ deps: { flags } })
})

afterAll(async () => {
  await flags?.stop()
  await w?.close()
})

describe('the flag routes', () => {
  test('GET /api/v1/orgs/:orgId/flags: a member gets one boolean per key and nothing else; another organisation’s member 404; signed out 401', async () => {
    await change('cloud.terminal', () => ({ enabled: true, denyOrgs: [ctx.orgB.id] }))
    await flags.refresh()
    const own = await app.call(ctx.members.A.viewer, 'GET', `/api/v1/orgs/${ctx.orgA.id}/flags`)
    expect(own.status).toBe(200)
    expect(own.headers.get('cache-control')).toBe('no-store')
    expect(Object.keys(own.body)).toEqual(['flags'])
    // SWI-2: and one for each system behind the switch of a connection
    expect(Object.keys(own.body.flags)).toEqual([...FLAG_KEYS, ...TRY_PLACES.map(tryPlaceKey)])
    expect(Object.values(own.body.flags).every((v) => typeof v === 'boolean')).toBe(true)
    expect(own.body.flags['cloud.terminal']).toBe(true)
    const session = await app.call(ctx.members.A.viewer, 'GET', '/api/v1/me')
    expect(session.body.productFlags[ctx.orgA.id]).toEqual({
      'specs.enabled': own.body.flags['specs.enabled'],
      'studio.enabled': own.body.flags['studio.enabled'],
      'cloud.cowork.direct': own.body.flags['cloud.cowork.direct'],
      'cloud.ai': true,
    })
    expect(session.body.productFlags[ctx.orgB.id]).toBeUndefined()
    // Neither rules nor another organisation's id are in the answer
    expect(own.text).not.toContain(ctx.orgB.id)
    expect(own.text).not.toContain('denyOrgs')
    const b = await app.call(ctx.members.B.viewer, 'GET', `/api/v1/orgs/${ctx.orgB.id}/flags`)
    expect(b.body.flags['cloud.terminal']).toBe(false)
    expect((await app.call(ctx.members.B.owner, 'GET', `/api/v1/orgs/${ctx.orgA.id}/flags`)).status).toBe(404)
    expect((await app.call(null, 'GET', `/api/v1/orgs/${ctx.orgA.id}/flags`)).status).toBe(401)
    await change('cloud.terminal', () => ({ enabled: true }))
  })

  test('GET /api/v1/me/flags: signed out 401; signed in, the flags without an organisation', async () => {
    expect((await app.call(null, 'GET', '/api/v1/me/flags')).status).toBe(401)
    const me = await app.call(ctx.members.A.owner, 'GET', '/api/v1/me/flags')
    expect(me.status).toBe(200)
    expect(Object.keys(me.body.flags)).toEqual([...FLAG_KEYS])
    expect(me.body.flags['cloud.beta_allowlist']).toBe(false)
  })
})

describe('changes', () => {
  test('a Specs route answers 403 feature_disabled with the flag once specs.enabled is off for the organisation; the time from the change, with the notification and with the 10 s read alone, is within 30 s', async () => {
    const list = (who = ctx.members.A.viewer, orgId = ctx.orgA.id) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/spec-projects`)
    expect((await list()).status).toBe(200)
    const changedAt = Date.now()
    await change('specs.enabled', () => ({ enabled: true, denyOrgs: [ctx.orgA.id] }))
    const notified = await within(30_000, async () => (await list()).status === 403)
    const refused = await list()
    expect(refused.body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.enabled' } })
    expect((await list(ctx.members.B.viewer, ctx.orgB.id)).status).toBe(200)
    console.log(`[ops-16] specs.enabled denied for A: 403 after ${notified} ms (notification), ${Date.now() - changedAt} ms with the checks`)

    // An instance that does not listen (a notification lost): its 10 s read applies the change
    const quiet = new FlagService({ env: 'test', source: { load: dbFlagSource(w.t.db).load }, logger: flagLog.logger })
    await quiet.start()
    const quietApp = w.app({ deps: { flags: quiet } })
    try {
      const listQuiet = () => quietApp.call(ctx.members.A.viewer, 'GET', `/api/v1/orgs/${ctx.orgA.id}/spec-projects`)
      expect((await listQuiet()).status).toBe(403)
      const backAt = Date.now()
      await change('specs.enabled', () => ({ enabled: true }))
      const polled = await within(30_000, async () => (await listQuiet()).status === 200)
      console.log(`[ops-16] specs.enabled back on: 200 after ${polled} ms on an instance without the notification (10 s read)`)
      expect(polled).toBeLessThanOrEqual(FLAG_REFRESH_MS + 2_000)
      expect(Date.now() - backAt).toBeLessThanOrEqual(30_000)
    } finally {
      await quiet.stop()
    }
    await within(5_000, async () => (await list()).status === 200)
  })

  test('every change writes its feature_flag_changes row (operator, reason, before and after) and admin.flag_changed; the same rules again write nothing', async () => {
    const before = await w.t.admin`select count(*)::int as n from feature_flag_changes`
    const r = await change('cloud.signin', (b) => ({ ...(b ?? { enabled: true }), enabled: false }), 'RUN-11 provider outage')
    expect(r.changed).toBe(true)
    const [row] = (await w.t.admin`select key, before, after, changed_by, reason from feature_flag_changes where id = ${r.changeId}`) as Array<Record<string, unknown>>
    expect(row).toEqual({ key: 'cloud.signin', before: null, after: { enabled: false }, changed_by: OPERATOR, reason: 'RUN-11 provider outage' })
    const [event] = (await w.t.admin`select org_id, actor_type, actor_id, target_type, target_id, outcome, details from audit_events where action = 'admin.flag_changed' and target_id = 'cloud.signin' order by occurred_at desc limit 1`) as Array<Record<string, any>>
    expect(event).toMatchObject({ org_id: null, actor_type: 'operator', actor_id: OPERATOR, target_type: 'feature_flag', outcome: 'success' })
    expect(event!.details).toMatchObject({ flag: 'cloud.signin', change_id: r.changeId, kill_switch: true, enabled: false, changed_fields: ['enabled'], reason: 'RUN-11 provider outage' })
    const again = await change('cloud.signin', (b) => ({ ...(b ?? { enabled: true }), enabled: false }))
    expect(again).toMatchObject({ changed: false, changeId: null })
    const after = await w.t.admin`select count(*)::int as n from feature_flag_changes`
    expect(after[0].n).toBe(before[0].n + 1)
    await change('cloud.signin', () => ({ enabled: true }))
  })

  test('rules with a field that only a later version knows: the operator sees them, switches the part off and finds the change, and the field stays for that version', async () => {
    const stored = { enabled: true, denyOrgs: [ctx.orgB.id], regions: ['mars'] }
    await w.t.admin`insert into feature_flags (key, rules, updated_at, updated_by) values ('cloud.terminal', ${stored}::jsonb, now(), 'later') on conflict (key) do update set rules = excluded.rules`
    try {
      expect((await listStoredFlags(w.t.db)).find((f) => f.key === 'cloud.terminal')!.rules).toEqual({ enabled: true, denyOrgs: [ctx.orgB.id] })
      const off = await admin(['flags', 'set', 'cloud.terminal', '--enabled', 'false', '--reason', 'the terminal fails', '--operator', OPERATOR])
      expect(off).toMatchObject({ code: 0 })
      await flags.refresh()
      expect(flags.isEnabled('cloud.terminal', { orgId: ctx.orgA.id })).toBe(false)
      const [row] = await w.t.admin`select rules from feature_flags where key = 'cloud.terminal'`
      expect(row.rules).toEqual({ ...stored, enabled: false })
      expect((await admin(['flags', 'history', 'cloud.terminal'])).out.join('\n')).toContain('the terminal fails')
    } finally {
      await w.t.admin`delete from feature_flags where key = 'cloud.terminal'`
      await flags.refresh()
    }
  })

  test('a change without a reason or an operator is refused and writes nothing; through `admin` it exits 2 before reading anything', async () => {
    const count = async () => ((await w.t.admin`select count(*)::int as n from feature_flag_changes`) as Array<{ n: number }>)[0]!.n
    const n = await count()
    await expect(changeFlag(w.t.db, 'cloud.terminal', () => ({ enabled: false }), { audit: audit(), operator: OPERATOR, reason: '  ' })).rejects.toThrow(FlagChangeError)
    await expect(changeFlag(w.t.db, 'cloud.terminal', () => ({ enabled: false }), { audit: audit(), operator: '', reason: 'x' })).rejects.toThrow(FlagChangeError)
    await expect(changeFlag(w.t.db, 'cloud.terminal', () => ({ enabled: true, percent: 101 }), { audit: audit(), operator: OPERATOR, reason: 'x' })).rejects.toThrow('the new rules of cloud.terminal are not valid')
    const noReason = await admin(['flags', 'kill', 'cloud.terminal', '--operator', OPERATOR])
    expect(noReason.code).toBe(2)
    expect(noReason.err[0]).toBe('admin: a flag change needs --reason "<text>"')
    expect(await count()).toBe(n)
    expect(((await w.t.admin`select count(*)::int as n from feature_flags where key = 'cloud.terminal' and rules->>'enabled' = 'false'`) as Array<{ n: number }>)[0]!.n).toBe(0)
  })

  test('`admin flags set --deny-org <slug>` stores the organisation’s id; an unknown slug exits 1 and writes nothing; `flags list` and `flags history` show it', async () => {
    try {
      await denyOrgThroughAdmin()
    } finally {
      await change('cloud.workspace.create', () => ({ enabled: true }), 'test clean-up')
    }
  })

  async function denyOrgThroughAdmin() {
    const set = await admin(['flags', 'set', 'cloud.workspace.create', '--deny-org', ctx.orgB.slug, '--reason', 'abuse from B', '--operator', OPERATOR])
    expect(set.code).toBe(0)
    expect(set.out[0]).toMatch(/^cloud\.workspace\.create changed \([0-9a-f-]{36}\): off for 1 denied organisation\(s\); on otherwise \(default on\)$/)
    const line = set.err.map((l) => JSON.parse(l)).find((l) => l.event === 'flags.changed')
    expect(line).toMatchObject({ flag: 'cloud.workspace.create', reason: 'abuse from B', kill_switch: true, after: { enabled: true, denyOrgs: [ctx.orgB.id] } })
    // who changed it is in the change row and the audit event, never in a log line
    expect(line).not.toHaveProperty('operator')
    expect(set.err.join('\n')).not.toContain(OPERATOR)
    const stored = (await listStoredFlags(w.t.db)).find((f) => f.key === 'cloud.workspace.create')
    expect(stored?.rules).toEqual({ enabled: true, denyOrgs: [ctx.orgB.id] })
    const unknown = await admin(['flags', 'set', 'cloud.workspace.create', '--deny-org', 'no-such-org', '--reason', 'x', '--operator', OPERATOR])
    expect(unknown.code).toBe(1)
    expect(unknown.err[0]).toBe('admin: no organisation has the slug "no-such-org"; nothing was changed')
    const list = await admin(['flags', 'list'])
    expect(list.out).toHaveLength(FLAG_KEYS.length)
    expect(list.out.find((l) => l.startsWith('cloud.workspace.create\t'))).toContain(`by ${OPERATOR}`)
    const history = await admin(['flags', 'history', 'cloud.workspace.create'])
    expect(history.out[0]).toContain('abuse from B')
    // The route gate: B cannot create a workspace (403 before anything else), A is not refused by the flag
    await flags.refresh()
    const refused = await app.call(ctx.members.B.owner, 'POST', `/api/v1/orgs/${ctx.orgB.id}/workspaces`, { name: 'ws-b', repositoryIds: [crypto.randomUUID()] })
    expect(refused.status).toBe(403)
    expect(refused.body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'cloud.workspace.create' } })
    const a = await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/workspaces`, { name: 'ws-a', repositoryIds: [crypto.randomUUID()] })
    expect(a.body.error?.code).not.toBe('feature_disabled')
    const removed = await admin(['flags', 'set', 'cloud.workspace.create', '--remove-deny-org', ctx.orgB.slug, '--reason', 'resolved', '--operator', OPERATOR])
    expect(removed.code).toBe(0)
    expect((await listStoredFlags(w.t.db)).find((f) => f.key === 'cloud.workspace.create')?.rules).toEqual({ enabled: true })
  }

  test('the daily clean-up deletes change rows older than a year and keeps newer ones', async () => {
    const old = crypto.randomUUID()
    await w.t.admin`insert into feature_flag_changes (id, key, before, after, changed_by, reason, changed_at) values (${old}, 'cloud.email', null, ${{ enabled: true }}::jsonb, ${OPERATOR}, 'old', now() - interval '366 days')`
    const kept = await w.t.admin`select count(*)::int as n from feature_flag_changes where changed_at > now() - interval '1 day'`
    expect(await deleteOldFlagChanges(w.t.db, new Date())).toBe(1)
    expect((await w.t.admin`select 1 from feature_flag_changes where id = ${old}`).length).toBe(0)
    expect((await w.t.admin`select count(*)::int as n from feature_flag_changes where changed_at > now() - interval '1 day'`)[0].n).toBe(kept[0].n)
  })
})

describe('kill switches inside the runner and the runner start', () => {
  test('cloud.terminal denied for A: A’s heartbeat answer carries it, B’s does not; the change reaches the source at once', async () => {
    const remove = registerDisabledFeaturesSource(async (orgId) => flags.disabledKeys(orgId))
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    try {
      expect((await featuresFor(ctx.orgA.id, crypto.randomUUID(), log.logger))?.disabledFeatures).not.toContain('cloud.terminal')
      const at = Date.now()
      await change('cloud.terminal', () => ({ enabled: true, denyOrgs: [ctx.orgA.id] }))
      const ms = await within(30_000, async () => (await featuresFor(ctx.orgA.id, crypto.randomUUID(), log.logger))?.disabledFeatures.includes('cloud.terminal') === true)
      console.log(`[ops-16] cloud.terminal denied for A: in A's heartbeat disabledFeatures after ${ms} ms (${Date.now() - at} ms with the change)`)
      // the rollout flags that are off by default are off for both (which they are: src/flags/__tests__/registry.test.ts)
      const off = FLAGS.filter((flag) => !flag.defaultOn).map((flag): string => flag.key)
      expect(off.length).toBeGreaterThan(30)
      expect((await featuresFor(ctx.orgA.id, crypto.randomUUID(), log.logger))?.disabledFeatures).toEqual([...off, 'cloud.terminal'].sort())
      expect((await featuresFor(ctx.orgB.id, crypto.randomUUID(), log.logger))?.disabledFeatures).toEqual(off.toSorted())
    } finally {
      remove()
      await change('cloud.terminal', () => ({ enabled: true }))
    }
  })

  test('cloud.desktop_screen on for A: A’s heartbeat answer says it is on, B’s does not, and nobody’s does before the rules could be read (MCH-7)', async () => {
    let broken = true
    const remove = registerDisabledFeaturesSource(async (orgId) => {
      if (broken) throw new Error('the rules cannot be read')
      return flags.disabledKeys(orgId)
    })
    const log = createCapturingLogger({ env: 'test', version: 'test' })
    const on = async (orgId: string) => (await featuresFor(orgId, crypto.randomUUID(), log.logger))?.enabledFeatures
    try {
      await change('cloud.desktop_screen', () => ({ enabled: true, allowOrgs: [ctx.orgA.id] }))
      expect(await on(ctx.orgA.id)).toEqual([])
      broken = false
      await within(30_000, async () => (await on(ctx.orgA.id))?.includes('cloud.desktop_screen') === true)
      expect(await on(ctx.orgA.id)).toEqual(['cloud.desktop_screen'])
      expect(await on(ctx.orgB.id)).toEqual([])
      broken = true
      expect(await on(ctx.orgA.id)).toEqual(['cloud.desktop_screen'])
    } finally {
      remove()
      await change('cloud.desktop_screen', () => ({ enabled: true }))
    }
  })

  test('cloud.runner.wake off for A: starting a stopped workspace answers 403 feature_disabled and nothing changes; B starts; back on, A starts', async () => {
    const base = testConfig()
    const cfg = { ...base, runners: { ...base.runners, startTimeoutSeconds: 3, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
    const fake = new FakeRunnerProvider()
    const runners = createRunnerServices({ config: cfg, db: w.t.db, logger: flagLog.logger, metrics: createHttpMetrics(), auditSink: audit(), keys: w.deps.keys, now: () => w.clock.now, provider: fake, inProcess: false, flags })
    const wsApp = w.app({ config: { runners: cfg.runners }, deps: { runners, flags } })
    try {
      const stopped = async (orgId: string, owner = orgId === ctx.orgA.id ? ctx.members.A.owner : ctx.members.B.owner) => {
        const repo = await repository(orgId)
        const res = await wsApp.call(owner, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `wake-${crypto.randomUUID().slice(0, 8)}`, repositoryIds: [repo] })
        if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
        const id = res.body.workspace.id as string
        const stop = await wsApp.call(owner, 'POST', `/api/v1/orgs/${orgId}/workspaces/${id}/stop`)
        if (stop.status >= 300) throw new Error(`stop answered ${stop.status} ${stop.text}`)
        return { id, owner }
      }
      const a = await stopped(ctx.orgA.id)
      const b = await stopped(ctx.orgB.id)
      await change('cloud.runner.wake', () => ({ enabled: true, denyOrgs: [ctx.orgA.id] }))
      await flags.refresh()
      const desired = async (id: string) => ((await w.t.admin`select desired_state from workspaces where id = ${id}`) as Array<{ desired_state: string }>)[0]!.desired_state
      const refused = await wsApp.call(a.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/workspaces/${a.id}/start`)
      expect(refused.status).toBe(403)
      expect(refused.body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'cloud.runner.wake' } })
      expect(await desired(a.id)).toBe('stopped')
      expect((await wsApp.call(b.owner, 'POST', `/api/v1/orgs/${ctx.orgB.id}/workspaces/${b.id}/start`)).status).toBe(200)
      expect(await desired(b.id)).toBe('running')
      await change('cloud.runner.wake', () => ({ enabled: true }))
      await flags.refresh()
      expect((await wsApp.call(a.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/workspaces/${a.id}/start`)).status).toBe(200)
      expect(await desired(a.id)).toBe('running')
    } finally {
      await change('cloud.runner.wake', () => ({ enabled: true }))
      await runners.close()
      fake.close()
    }
  })
})

/** One repository of `orgId` (an installation with it), for a workspace. */
async function repository(orgId: string): Promise<string> {
  const inst = Bun.randomUUIDv7()
  const id = Bun.randomUUIDv7()
  const k = Math.floor(Math.random() * 1e9)
  const now = new Date(w.clock.now)
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(7_000_000_000 + k)}, ${`flags-${k}`}, 'organization', 'selected', ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${id}, ${orgId}, ${inst}, 'github', ${String(8_000_000_000 + k)}, ${`flags-${k}/repo`}, 'main', true, ${`https://github.com/flags-${k}/repo`}, ${`https://github.com/flags-${k}/repo.git`}, ${now})`
  return id
}

describe('the waitlist', () => {
  const post = (body: unknown, ip: string) => app.call(null, 'POST', '/api/v1/waitlist', body, { 'x-test-ip': ip })

  test('202 with the same body for a new address and one already listed; the entry is stored once, with waitlist.joined', async () => {
    const email = uniqueEmail('wait', 'example.test')
    const first = await post({ email, name: 'Ana', company: 'Example', useCase: 'Specs for the team' }, '10.77.0.1')
    const second = await post({ email: email.toUpperCase() }, '10.77.0.2')
    expect(first.status).toBe(202)
    expect(second.status).toBe(202)
    expect(second.text).toBe(first.text)
    expect(first.body).toEqual({ status: 'received' })
    const rows = (await w.t.admin`select email::text as email, name, company, use_case, invited_at from waitlist where email = ${email}`) as Array<Record<string, unknown>>
    expect(rows).toEqual([{ email, name: 'Ana', company: 'Example', use_case: 'Specs for the team', invited_at: null }])
    const events = await w.t.admin`select org_id, actor_type, outcome from audit_events where action = 'waitlist.joined'`
    expect(events.length).toBeGreaterThanOrEqual(2)
    // The answer and the audit rows never say whether the address was listed
    expect(JSON.stringify(events)).not.toContain(email)
  })

  test('the 6th request from one address within an hour gets 429', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) statuses.push((await post({ email: uniqueEmail(`limit${i}`, 'example.test') }, '10.77.1.1')).status)
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429])
  })

  test('a 3,000-character use case or an invalid email answers 400 and stores nothing', async () => {
    const email = uniqueEmail('long', 'example.test')
    const long = await post({ email, useCase: 'x'.repeat(3000) }, '10.77.2.1')
    expect(long.status).toBe(400)
    expect(long.body.error.code).toBe('validation_failed')
    const bad = await post({ email: 'not-an-email' }, '10.77.2.2')
    expect(bad.status).toBe(400)
    const tooLong = await post({ email: `${'a'.repeat(250)}@example.test` }, '10.77.2.3')
    expect(tooLong.status).toBe(400)
    expect((await w.t.admin`select 1 from waitlist where email = ${email}`).length).toBe(0)
  })
})

describe('the first sign-in with the beta allow-list on', () => {
  /** A first sign-in through the callback: the redirect and the session cookie, if any. */
  async function firstSignIn(email: string): Promise<{ location: string | null; session: string | undefined }> {
    const started = await startSignIn(BASE, { loginHint: email }, { fetch: app.fetch })
    const res = await callback(await authorize(started.authorizeUrl, BASE), started.binding, { fetch: app.fetch })
    return { location: res.headers.get('location'), session: setCookies(res).nexgile_session || undefined }
  }
  const userCount = async (email: string) => ((await w.t.admin`select count(*)::int as n from users where primary_email = ${email}`) as Array<{ n: number }>)[0]!.n

  beforeAll(async () => {
    await change('cloud.beta_allowlist', () => ({ enabled: true, percent: 100 }), 'beta starts')
    await flags.refresh()
  })
  afterAll(async () => {
    await change('cloud.beta_allowlist', () => ({ enabled: false }), 'beta test over')
    await change('cloud.signup', () => ({ enabled: true }), 'beta test over')
  })

  test('an unlisted email ends at /sign-in?error=not_in_beta, and no account is made; refusals do not lock the address out', async () => {
    const email = uniqueEmail('outsider', 'unlisted.test')
    for (let i = 0; i < 6; i++) expect(await firstSignIn(email)).toEqual({ location: '/sign-in?error=not_in_beta', session: undefined })
    expect(await userCount(email)).toBe(0)
  })

  test('an email on the list, and any email of a listed domain (exactly that domain), make an account', async () => {
    const listed = uniqueEmail('listed', 'listed.test')
    await addAllowlistEntry(w.t.db, 'email', listed, 'design partner', { audit: audit(), operator: OPERATOR })
    expect((await firstSignIn(listed)).session).toBeDefined()
    expect(await userCount(listed)).toBe(1)
    const add = await admin(['beta', 'add', '--domain', 'staff.test', '--note', 'Nexgile staff', '--operator', OPERATOR])
    expect(add.code).toBe(0)
    expect((await firstSignIn(uniqueEmail('staff', 'staff.test'))).session).toBeDefined()
    expect((await firstSignIn(uniqueEmail('sub', 'eu.staff.test'))).location).toBe('/sign-in?error=not_in_beta')
    const [event] = (await w.t.admin`select actor_type, actor_id, details from audit_events where action = 'admin.beta_allowlist_changed' order by occurred_at desc limit 1`) as Array<Record<string, any>>
    expect(event).toMatchObject({ actor_type: 'operator', actor_id: OPERATOR, details: { change: 'added', kind: 'domain' } })
  })

  test('someone invited into an organisation on the list makes an account; an invitation into another organisation does not count', async () => {
    expect((await admin(['beta', 'add', '--org', ctx.orgA.slug, '--note', 'beta organisation', '--operator', OPERATOR])).code).toBe(0)
    const invitedA = uniqueEmail('invited-a', 'elsewhere.test')
    const invitedB = uniqueEmail('invited-b', 'elsewhere.test')
    expect((await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/invitations`, { email: invitedA, role: 'editor' })).status).toBe(201)
    expect((await app.call(ctx.members.B.owner, 'POST', `/api/v1/orgs/${ctx.orgB.id}/invitations`, { email: invitedB, role: 'editor' })).status).toBe(201)
    expect((await firstSignIn(invitedA)).session).toBeDefined()
    expect((await firstSignIn(invitedB)).location).toBe('/sign-in?error=not_in_beta')
  })

  test('`admin beta invite --waitlist <id>` lets that person sign up, and prints the sign-up link', async () => {
    const email = uniqueEmail('waiting', 'waitlisted.test')
    await joinWaitlist(w.t.db, { email }, new Date())
    expect((await firstSignIn(email)).location).toBe('/sign-in?error=not_in_beta')
    const [entry] = (await w.t.admin`select id from waitlist where email = ${email}`) as Array<{ id: string }>
    const invite = await admin(['beta', 'invite', '--waitlist', entry!.id, '--operator', OPERATOR])
    expect(invite.code).toBe(0)
    expect(invite.out).toEqual([`invited: ${email} may sign up now`, `Send them the sign-up link: ${BASE}/sign-up`])
    expect(((await w.t.admin`select invited_at from waitlist where id = ${entry!.id}`) as Array<{ invited_at: Date | null }>)[0]!.invited_at).not.toBeNull()
    expect((await firstSignIn(email)).session).toBeDefined()
    expect((await admin(['beta', 'invite', '--waitlist', crypto.randomUUID(), '--operator', OPERATOR])).code).toBe(1)
  })

  test('cloud.signup off: a new person ends at /sign-in?error=signup_closed; people with an account still sign in', async () => {
    expect((await admin(['flags', 'kill', 'cloud.signup', '--reason', 'sign-up abuse', '--operator', OPERATOR])).code).toBe(0)
    await flags.refresh()
    const newcomer = uniqueEmail('newcomer', 'listed.test')
    await addAllowlistEntry(w.t.db, 'email', newcomer, 'listed but late', { audit: audit(), operator: OPERATOR })
    expect(await firstSignIn(newcomer)).toEqual({ location: '/sign-in?error=signup_closed', session: undefined })
    expect(await userCount(newcomer)).toBe(0)
    expect((await firstSignIn(ctx.members.A.owner.email)).session).toBeDefined()
  })
})

describe('the store going away', () => {
  test('with the database refusing connections for 60 s, isEnabled keeps the last values (a kill switch that was off stays off); a start with no reachable store uses the defaults; reads recover', async () => {
    const t = await platformTestDb()
    const maintenance = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
    try {
      await changeFlag(t.db, 'cloud.tasks.start', () => ({ enabled: false }), { audit: createAuditSink({ db: t.db, env: 'test' }), operator: OPERATOR, reason: 'incident' })
      await changeFlag(t.db, 'cloud.terminal', () => ({ enabled: true, denyOrgs: [ctx.orgA.id] }), { audit: createAuditSink({ db: t.db, env: 'test' }), operator: OPERATOR, reason: 'incident' })
      const clock = { now: Date.now() }
      const log = createCapturingLogger({ env: 'test', version: 'test' })
      const running = new FlagService({ env: 'test', source: dbFlagSource(t.db), logger: log.logger, now: () => clock.now })
      expect(await running.refresh()).toBe(true)
      expect(running.isEnabled('cloud.tasks.start')).toBe(false)

      // The database stops taking connections, and the open ones are ended (from the maintenance database)
      await maintenance.unsafe(`alter database "${t.name}" allow_connections false`)
      await maintenance`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${t.name}`
      for (let s = 0; s <= 60; s += 10) {
        expect(await running.refresh()).toBe(false)
        expect(running.isEnabled('cloud.tasks.start')).toBe(false)
        expect(running.isEnabled('cloud.terminal', { orgId: ctx.orgA.id })).toBe(false)
        expect(running.isEnabled('cloud.terminal', { orgId: ctx.orgB.id })).toBe(true)
        clock.now += 10_000
      }
      expect(running.state.failing).toBe(true)
      expect(log.entries().filter((l) => l.event === 'flags_refresh_failed')).toHaveLength(1)

      // A restart while the store cannot be read: the definitions' defaults (kill switches on)
      const restarted = new FlagService({ env: 'test', source: dbFlagSource(t.db), logger: log.logger })
      await restarted.start()
      await restarted.stop()
      expect(restarted.state.loadedAt).toBeNull()
      expect(restarted.isEnabled('cloud.tasks.start')).toBe(true)
      expect(restarted.isEnabled('cloud.terminal', { orgId: ctx.orgA.id })).toBe(true)
      expect(restarted.isEnabled('cloud.beta_allowlist')).toBe(false)

      // Back: the next read has the stored rules again
      await maintenance.unsafe(`alter database "${t.name}" allow_connections true`)
      const back = await within(10_000, async () => running.refresh())
      console.log(`[ops-16] the store back: rules read again after ${back} ms`)
      expect(running.state.failing).toBe(false)
      expect(running.isEnabled('cloud.tasks.start')).toBe(false)
    } finally {
      await maintenance.unsafe(`alter database "${t.name}" allow_connections true`).catch(() => undefined)
      await maintenance.close()
      await t.drop()
    }
  })
})
