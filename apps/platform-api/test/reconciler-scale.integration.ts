/**
 * PLT-07's scale requirement: one reconciler pass over 1,000 workspaces in mixed states, with the fake provider,
 * takes under 5 s (the pass time is printed, for the issue's evidence). Four organisations of 250 workspaces each; the
 * set-up passes are not timed. Run by `bun run test:platform` with TEST_DATABASE_URL.
 *
 * The timed pass sees 200 new workspaces to start, 152 running ones to stop, 100 stopped ones to start again, 48 to
 * delete and 400 running ones to check (900 due), while 100 failed ones stay as they are (not due).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { FakeRunnerProvider } from '../src/modules/runners/providers/fake.ts'
import { insertWorkspace, setDesiredState } from '../src/modules/runners/store.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'
import { createOrg, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

const PASS_LIMIT_MS = 5000

let w: OrgsWorld
let ctx: TwoOrgContext
let svc: RunnerServices
let fake: FakeRunnerProvider
const orgs: Array<{ id: string; owner: Person }> = []
let n = 0

beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'scale')
  const base = testConfig()
  const cfg: PlatformConfig = { ...base, runners: { ...base.runners, maxRunning: 2000, maxRunningRunners: 2000, maxWorkspaces: 2000 } }
  const app = w.app({ config: { runners: cfg.runners } })
  orgs.push({ id: ctx.orgA.id, owner: ctx.members.A.owner }, { id: ctx.orgB.id, owner: ctx.members.B.owner })
  for (const [owner, tag] of [
    [ctx.members.A.owner, 'c'],
    [ctx.members.B.owner, 'd'],
  ] as const) {
    orgs.push({ id: (await createOrg(app, owner, `Scale ${tag}`, `scale-${tag}-${Bun.randomUUIDv7().slice(-6)}`)).id, owner })
  }
  fake = new FakeRunnerProvider()
  svc = createRunnerServices({
    config: cfg,
    db: w.t.db,
    logger: createCapturingLogger({ env: 'test', version: 'test' }).logger,
    metrics: createHttpMetrics(),
    auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
    keys: w.deps.keys,
    now: () => w.clock.now,
    provider: fake,
    inProcess: false,
  })
})
afterAll(async () => {
  await svc?.close()
  fake?.close()
  await w?.close()
})

/** `count` new workspaces (pending, desired running) in each of the four organisations; their ids by organisation. */
async function insertMany(count: number): Promise<Array<{ orgId: string; ids: string[] }>> {
  const out: Array<{ orgId: string; ids: string[] }> = []
  for (const org of orgs) {
    const ids = Array.from({ length: count }, () => Bun.randomUUIDv7())
    await w.t.db.withOrg(org.id, async (tx) => {
      for (const id of ids) {
        await insertWorkspace(tx, {
          id,
          name: `scale-${++n}`,
          ownerUserId: org.owner.userId,
          kind: 'interactive',
          specProjectId: null,
          resourceClass: 'small',
          idleStopMinutes: 30,
          timeZone: 'UTC',
          provider: 'fake',
          repositoryIds: [],
          ownerAccess: true,
          desiredReason: 'created',
          at: new Date(w.clock.now),
        })
      }
    })
    out.push({ orgId: org.id, ids })
  }
  return out
}

/** Passes (untimed) until nothing waits any more. */
async function settleAll(): Promise<void> {
  for (let i = 0; i < 30; i++) {
    w.clock.now += 1000
    const r = await svc.reconciler!.pass()
    if (r.results.poll === 0 && r.results.busy === 0 && r.results.backoff === 0) return
  }
  throw new Error('the set-up passes did not settle')
}

async function desire(groups: Array<{ orgId: string; ids: string[] }>, desired: 'running' | 'stopped' | 'deleted', reason: string): Promise<void> {
  for (const g of groups) await w.t.db.withOrg(g.orgId, async (tx) => { for (const id of g.ids) await setDesiredState(tx, id, desired, reason) })
}

const slice = (groups: Array<{ orgId: string; ids: string[] }>, from: number, to: number) => groups.map((g) => ({ orgId: g.orgId, ids: g.ids.slice(from, to) }))

async function statesOf(orgIds: string[]): Promise<Record<string, number>> {
  const rows = (await w.t.admin`select state, count(*)::int as n from workspaces where org_id in ${w.t.admin(orgIds)} group by state order by state`) as Array<{ state: string; n: number }>
  return Object.fromEntries(rows.map((r) => [r.state, r.n]))
}

describe('reconciler scale', () => {
  test(`one pass over 1,000 workspaces in mixed states takes under ${PASS_LIMIT_MS / 1000} s with the fake provider`, async () => {
    // Set-up (not timed): 200 running per organisation, then 50 of them stopped, 25 of those failed.
    const first = await insertMany(200)
    await settleAll()
    await desire(slice(first, 150, 200), 'stopped', 'api_stop')
    await settleAll()
    const failed = slice(first, 175, 200).flatMap((g) => g.ids)
    await w.t.admin`update workspaces set state = 'failed', state_reason = 'start_timeout' where id in ${w.t.admin(failed)}`
    expect(await statesOf(orgs.map((o) => o.id))).toEqual({ failed: 100, running: 600, stopped: 100 })

    // The timed pass: per organisation 50 new, 38 running to stop, 12 to delete, 25 stopped to start, 100 to check.
    await insertMany(50)
    await desire(slice(first, 0, 38), 'stopped', 'api_stop')
    await desire(slice(first, 38, 50), 'deleted', 'api_delete')
    await desire(slice(first, 150, 175), 'running', 'api_start')
    const total = Object.values(await statesOf(orgs.map((o) => o.id))).reduce((a, b) => a + b, 0)
    expect(total).toBe(1000)

    w.clock.now += 1000
    const pass = await svc.reconciler!.pass()
    console.log(`reconciler pass: ${total} workspaces, ${pass.workspaces} due, ${pass.ms.toFixed(0)} ms; results ${JSON.stringify(pass.results)}`)
    expect(pass.workspaces).toBe(900)
    expect(pass.ms).toBeLessThan(PASS_LIMIT_MS)
    expect(pass.results.settled + pass.results.gone + pass.results.poll).toBe(900)

    await settleAll()
    expect(await statesOf(orgs.map((o) => o.id))).toEqual({ deleted: 48, failed: 100, running: 700, stopped: 152 })
    const steady = await svc.reconciler!.pass()
    console.log(`reconciler pass (steady, nothing to change): ${steady.workspaces} due, ${steady.ms.toFixed(0)} ms`)
    expect(steady.ms).toBeLessThan(PASS_LIMIT_MS)
  }, 180_000)
})
