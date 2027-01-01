/** TIM-4: the areas of a recovery run that find all workspaces busy, against PostgreSQL and the real services of the runners. Run by `bun run test:platform recovery/__tests__/in-line`. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { askWorld, type AskWorld } from '../../../modules/runners/line/__tests__/ask-world.ts'
import { lineWorld, type LineWorld, type Server } from '../../../modules/runners/line/__tests__/line-world.ts'
import { connectRepository, DEFAULT_SPECS_LIMITS, type SpecsContext } from '../../store.ts'
import { recoveryWorkEnv } from '../routes.ts'
import { continueRun, pauseRun, stopRun } from '../service.ts'
import { insertAreas, insertRun, readRun, writePlanned, writeRun } from '../store.ts'
import { registerRecoveryWork, type RecoveryWorkEnv } from '../work.ts'
import { enqueueWork, LEASE_MS } from '../work-store.ts'

setDefaultTimeout(40_000)

let l: LineWorld
let ask: AskWorld
let server: Server
let acme: { orgId: string; owner: Person }
let sctx: SpecsContext
let env: RecoveryWorkEnv
let shop = ''
let old = ''
const connected: string[] = []
const names = ['acme/ledger', 'acme/portal']

beforeAll(async () => {
  l = await lineWorld()
  acme = await l.org('Recover')
  ask = await askWorld(l, acme)
  shop = await l.project(acme, 'Shop')
  old = await l.project(acme, 'Old system')
  sctx = { audit: l.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => l.w.clock.now }
  const at = new Date(l.w.clock.now)
  const installation = Bun.randomUUIDv7()
  await l.w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, installed_by, created_at, updated_at)
    values (${installation}, ${acme.orgId}, 'github', '4711', 'acme', 'organization', 'selected', ${{ contents: 'read' }}::jsonb, ${acme.owner.userId}, ${at}, ${at})`
  for (const name of names) {
    const id = Bun.randomUUIDv7()
    await l.w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, pushed_at, synced_at)
      values (${id}, ${acme.orgId}, ${installation}, 'github', ${name}, ${name}, 'main', true, ${`https://github.test/${name}`}, ${`https://github.test/${name}.git`}, ${at}, ${at})`
    connected.push(await inOrg(async (tx) => (await connectRepository(tx, sctx, actor(), old, { gitRepositoryId: id })).id))
  }
  env = { ...recoveryWorkEnv(l.w.deps), chat: ask.env, config: { orgDailyCostUsd: 1000, areaMaxCostUsd: 5 }, flagEnabled: () => true }
  delete env.verdicts
  registerRecoveryWork(ask.registry, () => env)
  server = l.server({ registry: ask.registry, runners: ask.runners, passMs: 200 })
}, 60_000)
afterAll(async () => {
  await ask?.close()
  await l?.close()
})
beforeEach(async () => {
  for (const t of ask.turns.splice(0)) await t.answers().catch(() => undefined)
  await l.w.t.admin`update recovery_runs set state = 'stopped', pause = null, ended_at = now() where ended_at is null`
  await l.w.t.admin`update spec_agent_chat_messages set status = 'failed', finished_at = now() where status = 'streaming'`
  await l.w.t.admin`delete from workspace_line`
  await l.w.t.admin`delete from jobs`
  await l.w.t.admin`update runner_instances set stopped_at = now(), stop_reason = 'test' where stopped_at is null`
  await l.w.t.admin`update workspaces set desired_state = 'stopped', state = 'stopped', last_active_at = null, provider_ref = null where desired_state <> 'deleted'`
  l.provider.runners.clear()
  l.provider.most = 0
  l.flag.on = true
  l.w.clock.now = Date.now()
  ask.script.atOnce = true
})

const actor = () => ({ userId: acme.owner.userId, source: 'person' as const })
const inOrg = <T>(fn: Parameters<typeof l.w.t.db.withOrg<T>>[1]) => l.w.t.db.withOrg(acme.orgId, fn, { userId: acme.owner.userId })
/** A run whose plan has one area in each of the two repositories, at its start. */
async function started(): Promise<string> {
  const id = Bun.randomUUIDv7()
  await inOrg(async (tx) => {
    const at = new Date(l.w.clock.now)
    const run = { id, projectId: old, filesPerArea: 100, withCovered: true, withTests: false, withUnused: false, repositoryIds: null, budgetUsd: null, createdBy: acme.owner.userId, createdAt: at }
    await insertRun(tx, run)
    await insertAreas(tx, { id, projectId: old }, names.map((name, i) => ({ id: Bun.randomUUIDv7(), position: i + 1, repositoryId: connected[i]!, repositoryName: name, name: `src/${i}/`, paths: [{ path: `src/${i}/`, files: 3 }], files: 3, state: 'waiting' as const, reason: null, commitSha: 'a'.repeat(40) })), at)
    await writePlanned(tx, id, [], at)
    await writeRun(tx, { ...(await readRun(tx, id))!, state: 'running', budgetUsd: 100, startedBy: acme.owner.userId, startedAt: at }, at)
    await enqueueWork(tx, id, 'started', at)
  })
  return id
}
const run = (id: string) => inOrg(async (tx) => (await readRun(tx, id))!)
const areas = async (id: string) => ((await l.w.t.admin`select state, tries, last_error as error from recovery_areas where run_id = ${id} order by position`) as Array<{ state: string; tries: number; error: string | null }>).map((a) => `${a.state} ${a.tries} ${a.error ?? '-'}`)
const jobs = async (id: string) => ((await l.w.t.admin`select state, error from recovery_jobs where run_id = ${id} order by started_at, id`) as Array<{ state: string; error: string | null }>).map((j) => `${j.state}${j.error ? ` ${j.error}` : ''}`)
const waiting = async () => ((await l.w.t.admin`select count(*)::int as n from workspace_line where state = 'waiting'`)[0] as { n: number }).n
const until = (ok: () => Promise<boolean> | boolean) => server.run(ok, 15_000)
/** A question of the other project has the only workspace. */
async function busy() {
  ask.script.atOnce = false
  const q = await ask.ask(acme.owner, shop, 'How long does the export take?')
  await until(() => ask.turns.some((t) => t.req.messageId === q.messageId))
  return ask.turns[0]!
}

describe('the areas of a run while all workspaces are busy', () => {
  test('wait in line behind it, without a failed try, and are done by themselves', async () => {
    const question = await busy()
    const id = await started()
    await until(async () => (await waiting()) === 2)
    expect(await areas(id)).toEqual(['running 0 -', 'running 0 -'])
    // longer than a lease: an area in line is no area whose worker is gone
    l.w.clock.now += LEASE_MS + 1_000
    await inOrg((tx) => enqueueWork(tx, id, 'look', new Date(0)))
    await until(async () => ((await l.w.t.admin`select 1 from jobs where dedupe_key like ${`%${id}:look`} and status = 'done'`) as unknown[]).length === 1)
    expect(await jobs(id)).toEqual(['running', 'running'])
    ask.script.atOnce = true
    await question.answers()
    await until(async () => (await run(id)).state === 'done')
    expect(await areas(id)).toEqual(['done 1 -', 'done 1 -'])
    expect(await jobs(id)).toEqual(['done', 'done'])
    expect(l.provider.most).toBe(1)
  })

  test('a pause takes them out of the line; to continue puts them back in', async () => {
    const question = await busy()
    const id = await started()
    await until(async () => (await waiting()) === 2)
    await inOrg((tx) => pauseRun(tx, { ...sctx, ...env }, actor(), old, id))
    await until(async () => (await waiting()) === 0 && (await areas(id)).every((a) => a.startsWith('waiting')))
    expect(await areas(id)).toEqual(['waiting 0 -', 'waiting 0 -'])
    expect(await jobs(id)).toEqual(['canceled', 'canceled'])
    ask.script.atOnce = true
    await question.answers()
    await until(async () => ((await l.w.t.admin`select 1 from jobs where status in ('queued', 'running') and run_at <= now()`) as unknown[]).length === 0)
    expect(ask.turns).toHaveLength(1)
    await inOrg((tx) => continueRun(tx, sctx, actor(), { ready: async () => undefined, isModelThere: async () => true, day: async () => ({ limitUsd: 100, leftUsd: 100, areaUsd: 2 }) }, old, id))
    await until(async () => (await run(id)).state === 'done')
    expect(await areas(id)).toEqual(['done 1 -', 'done 1 -'])
  })

  test('a stop ends them, and the agent never hears of them', async () => {
    const question = await busy()
    const id = await started()
    await until(async () => (await waiting()) === 2)
    await inOrg((tx) => stopRun(l.w.t.db, tx, { ...sctx, ...env }, actor(), old, id))
    await until(async () => (await waiting()) === 0 && (await jobs(id)).every((j) => j !== 'running'))
    await question.answers()
    expect(await jobs(id)).toEqual(['canceled', 'canceled'])
    expect(ask.turns).toHaveLength(1)
    expect((await run(id)).spentUsd).toBe(0)
  })

  test('a question that a person asks later goes before them', async () => {
    const question = await busy()
    const id = await started()
    await until(async () => (await waiting()) === 2)
    const third = await l.project(acme, 'Third')
    const later = await ask.ask(acme.owner, third, 'Quickly?')
    await until(async () => (await waiting()) === 3)
    ask.script.atOnce = true
    await question.answers()
    await until(async () => (await run(id)).state === 'done')
    expect(ask.turns[1]!.req.messageId).toBe(later.messageId)
  })
})
