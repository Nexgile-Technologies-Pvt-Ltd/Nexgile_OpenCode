/**
 * RPL-5 on PostgreSQL: the plan for a switch-over, its rehearsals and its run through the real routes.
 *
 * - The plan: its window over the night of a clock change, steps, their order, what they wait for, two people at once.
 * - A run: what each button writes and when it is refused, an exception, decisions, the point of no return, going back.
 * - Two people who press Done at once leave one entry; a rehearsal never changes the plan; the record of a run that ended
 *   cannot be changed, not by a route, not as a document and not by a statement of the application's own database role.
 * - What the agent proposes, roles, another organisation, another plan, the kill switch, the limits and bad input.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CUTOVER_LIMITS, SPECS_CUTOVER_ROUTES, type AddCutoverStepBody, type CutoverActionBody, type CutoverPlan, type CutoverPlanList, type CutoverProposedStep, type CutoverRun } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { localAt, scheduleOf } from '@nexgile/spec-model/cutover'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type Answer, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { longRunOfAnswer } from '../agent-chat/__tests__/long-run.ts'
import { propose } from '../cutover/plans.ts'
import { modelOf } from '../cutover/record.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

type Who = 'owner' | 'admin' | 'editor' | 'second' | 'viewer' | 'reader' | 'stranger' | 'outsider'

let w: OrgsWorld
let c: TwoOrgContext
let off: WorldApp
let sctx: SpecsContext
let A = ''
const P = {} as Record<Who, Person>
const tokens: string[] = []

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'cut')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.outsider = c.members.B.owner
  for (const who of ['admin', 'editor', 'second', 'viewer', 'reader', 'stranger'] as const) {
    P[who] = await w.signIn(`cut-${who}-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, P[who], 'editor')
  }
  await ensureInternalAgentClient(w.t.db)
  sctx = { audit: w.deps.auditSink, limits: { ...DEFAULT_SPECS_LIMITS, maxProjectsPerOrg: 10_000 }, now: () => w.clock.now }
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.cutover', { enabled: false }]])), logger: w.deps.logger })
  await killed.start()
  off = w.app({ deps: { flags: killed } })
}, 120_000)

/** Words that must never be in a log line, an audit entry or an activity row. */
const SECRETS = ['Kärntner Kassa', 'Bereitschaft Nacht', 'Copy the customers', 'Frau Huber', 'Restore the backup', 'the printer is dead', 'nobody answers in Graz']

afterAll(async () => {
  const kept = ((await w.t.admin`select details::text as t from audit_events where action like 'specs.cutover.%' union all select data::text from spec_activity where verb like 'specs.cutover.%'`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const logs = [...(w?.lines ?? []), ...(off?.lines ?? [])].join('\n')
  await w?.close()
  expect(kept.length).toBeGreaterThan(0)
  for (const secret of [...SECRETS, ...tokens]) {
    expect(kept.includes(secret)).toBe(false)
    expect(logs.includes(secret)).toBe(false)
  }
}, 60_000)

// reads and writes are counted for each minute
beforeEach(() => {
  w.clock.now += 61_000
})

// ---- helpers ----

const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inOrg = <T>(fn: Parameters<typeof w.t.db.withOrg<T>>[1], who = P.owner) => w.t.db.withOrg(A, fn, { userId: who.userId })
const MIN = 60_000

type RouteName = keyof typeof SPECS_CUTOVER_ROUTES
type Params = { orgId?: string; projectId: string; planId?: string; stepId?: string; runId?: string }
/** Calls the route and holds a good answer against its schema. */
async function call(who: Person | null, name: RouteName, params: Params, body?: unknown, via: WorldApp = w, query = ''): Promise<Answer> {
  const r = SPECS_CUTOVER_ROUTES[name]
  const path = r.path.replace(/:(\w+)/g, (_, k: string) => (k === 'orgId' ? (params.orgId ?? A) : (params as unknown as Record<string, string>)[k]!))
  const a = await via.call(who, r.method, path + query, body)
  if (a.status < 300 && a.status !== 204) r.response.parse(a.body)
  return a
}
const ok = <T = CutoverPlan>(a: Answer, status = 200): T => {
  if (a.status !== status) throw new Error(`answered ${a.status} ${a.text.slice(0, 600)}`)
  return a.body as T
}
const reasonOf = (a: Answer): [number, string] => [a.status, a.body.error?.details?.reason ?? a.body.error?.code]
const pathOf = (a: Answer): [number, string] => [a.status, a.body.error?.details?.[0]?.path ?? a.body.error?.details?.fields?.[0]?.path ?? a.text]

let keys = 0
async function aProject(roles: Partial<Record<Who, 'admin' | 'editor' | 'viewer'>> = { editor: 'editor', second: 'editor', viewer: 'viewer', reader: 'viewer' }): Promise<string> {
  const n = ++keys
  return inOrg(async (tx) => {
    const project = await createProject(tx, sctx, person(P.owner), { name: `Kärntner Kassa ${n}`, key: `C${String.fromCharCode(65 + (n % 26))}${String.fromCharCode(65 + (Math.floor(n / 26) % 26))}`, description: 'RPL-5', visibility: 'private' })
    for (const [who, role] of Object.entries(roles)) await putMember(tx, sctx, person(P.owner), project.id, P[who as Who].userId, role)
    return project.id
  })
}

const NIGHT = { name: 'Kärntner Kassa to the new shop', timeZone: 'Europe/Vienna', startsAt: '2027-03-27T22:00', endsAt: '2027-03-28T07:00' }
type Ids = { projectId: string; planId: string }
async function aPlan(body: Record<string, unknown> = {}, projectId?: string): Promise<Ids> {
  const p = projectId ?? (await aProject())
  const plan = ok(await call(P.editor, 'specs.cutover.create', { projectId: p }, { ...NIGHT, ...body }), 201)
  return { projectId: p, planId: plan.id }
}
const get = async (ids: Ids, who = P.editor) => ok(await call(who, 'specs.cutover.get', ids))
/** Adds a step and answers its id. */
async function step(ids: Ids, name: string, body: Partial<AddCutoverStepBody> = {}): Promise<string> {
  const { steps } = ok(await call(P.editor, 'specs.cutover.addStep', ids, { kind: 'work', name, minutes: 30, ...body }), 201)
  return steps.find((s) => s.name === name)!.id
}
type RunIds = Ids & { runId: string }
async function start(ids: Ids, kind: 'rehearsal' | 'real' = 'rehearsal', who = P.editor): Promise<RunIds> {
  return { ...ids, runId: ok<CutoverRun>(await call(who, 'specs.cutover.startRun', ids, { kind }), 201).id }
}
const press = (who: Person | null, run: RunIds, body: CutoverActionBody, via: WorldApp = w) => call(who, 'specs.cutover.act', run, body, via)
const pressed = async (who: Person, run: RunIds, body: CutoverActionBody) => ok<CutoverRun>(await press(who, run, body))
const kinds = (r: CutoverRun) => r.entries.map((e) => e.kind)

/** A night with everything in it: work, a check beside it, the decision, the point of no return, and what comes after. */
async function aNight() {
  const ids = await aPlan({ contacts: 'Bereitschaft Nacht: 4711' })
  const close = await step(ids, 'Close the old shop', { minutes: 15, owner: { userId: P.editor.userId }, undo: 'Open it again' })
  const copy = await step(ids, 'Copy the customers', { minutes: 120, waitsFor: [close], owner: { userId: P.reader.userId }, deputy: { name: 'Frau Huber' }, check: 'Compare the counts', undo: 'Restore the backup' })
  const look = await step(ids, 'Try ten orders', { kind: 'check', minutes: 30, waitsFor: [copy] })
  const decide = await step(ids, 'Do we go on?', { kind: 'decision', minutes: 10, waitsFor: [look], owner: { userId: P.viewer.userId }, conditions: ['The counts are equal', 'Ten orders arrived'] })
  const point = await step(ids, 'Write to the new shop only', { kind: 'no_return', minutes: 5, waitsFor: [decide], owner: { userId: P.second.userId } })
  const open = await step(ids, 'Open the new shop', { minutes: 20, waitsFor: [point] })
  return { ids, close, copy, look, decide, point, open }
}
/** Brings a run of the night up to where the decision can be taken. */
async function toDecision(run: RunIds, n: Awaited<ReturnType<typeof aNight>>) {
  for (const stepId of [n.close, n.copy, n.look]) {
    await pressed(P.editor, run, { action: 'start', stepId })
    await pressed(P.editor, run, { action: 'done', stepId })
  }
  for (const condition of [0, 1]) await pressed(P.editor, run, { action: 'tick', stepId: n.decide, condition, on: true })
}

// ---- the plan ----

describe('the plan', () => {
  test('is made, read by everyone who reads the project, changed, and goes with everything in it', async () => {
    const ids = await aPlan({ contacts: 'Bereitschaft Nacht: 4711' })
    const plan = await get(ids)
    expect(plan).toMatchObject({ ...NIGHT, version: 1, contacts: 'Bereitschaft Nacht: 4711', parityPlan: null, enabled: true, mayEdit: true, steps: [], runs: [], proposal: null })
    expect((await get(ids, P.viewer)).mayEdit).toBe(false)
    const list = ok<CutoverPlanList>(await call(P.viewer, 'specs.cutover.list', { projectId: ids.projectId }))
    expect(list).toMatchObject({ enabled: true, mayEdit: false, parityPlans: [], items: [{ id: ids.planId, steps: 0, running: null }] })

    const next = ok(await call(P.second, 'specs.cutover.update', ids, { version: 1, name: 'The second try', contacts: null }))
    expect(next).toMatchObject({ version: 2, name: 'The second try', contacts: null, startsAt: NIGHT.startsAt })
    // somebody who has the old version open does not write over it
    expect(await call(P.editor, 'specs.cutover.update', ids, { version: 1, name: 'Mine' })).toMatchObject({ status: 409, body: { error: { code: 'version_conflict', details: { version: 2 } } } })

    await step(ids, 'Copy the customers')
    const rehearsal = await start(ids)
    expect(reasonOf(await call(P.editor, 'specs.cutover.delete', ids))).toEqual([409, 'cutover_running'])
    await pressed(P.editor, rehearsal, { action: 'stop', text: 'Enough for today' })
    expect((await call(P.editor, 'specs.cutover.delete', ids)).status).toBe(204)
    expect((await call(P.editor, 'specs.cutover.get', ids)).status).toBe(404)
    const [left] = await w.t.admin`select (select count(*) from cutover_steps where plan_id = ${ids.planId})::int + (select count(*) from cutover_runs where plan_id = ${ids.planId})::int + (select count(*) from cutover_entries where run_id = ${rehearsal.runId})::int as n`
    expect(left!.n).toBe(0)
  })

  test('40 steps over the night the clock is changed end when the clock says so (criterion 1)', async () => {
    for (const [night, endsAt, end] of [
      // 22:00 and 40 steps of 12 minutes are 8 hours: at 06:00 on another night, at 07:00 when an hour is left out, at 05:00 when one comes twice
      ['2027-03-20', '2027-03-21T07:00', '2027-03-21T06:00'],
      ['2027-03-27', '2027-03-28T07:00', '2027-03-28T07:00'],
      ['2027-10-30', '2027-10-31T07:00', '2027-10-31T05:00'],
    ] as const) {
      const ids = await aPlan({ startsAt: `${night}T22:00`, endsAt })
      let before: string | undefined
      for (let n = 1; n <= 40; n++) before = await step(ids, `Step ${n}`, { minutes: 12, ...(before ? { waitsFor: [before] } : {}) })
      const plan = await get(ids)
      expect(plan.steps).toHaveLength(40)
      const schedule = scheduleOf(modelOf(plan))
      expect([night, localAt(schedule.end, plan.timeZone), schedule.chain.length]).toEqual([night, end, 40])
      expect(schedule.end - schedule.start).toBe(8 * 60 * MIN)
      w.clock.now += 61_000
    }
  })

  test('steps keep their place, wait for each other without a circle, and close the gap when one goes', async () => {
    const ids = await aPlan()
    const a = await step(ids, 'A')
    const b = await step(ids, 'B', { waitsFor: [a] })
    const first = await step(ids, 'First', { after: null })
    const between = await step(ids, 'Between', { after: a, waitsFor: [b] })
    const names = async () => (await get(ids)).steps.map((s) => s.name)
    expect(await names()).toEqual(['First', 'A', 'Between', 'B'])
    // a step that only moved keeps its version
    expect((await get(ids)).steps.map((s) => s.version)).toEqual([1, 1, 1, 1])

    const circle = await call(P.editor, 'specs.cutover.updateStep', { ...ids, stepId: a }, { version: 1, waitsFor: [between] })
    expect(reasonOf(circle)).toEqual([409, 'cutover_circle'])
    expect([...circle.body.error.details.steps].sort()).toEqual([a, b, between].sort())
    expect(pathOf(await call(P.editor, 'specs.cutover.updateStep', { ...ids, stepId: a }, { version: 1, waitsFor: [a] }))).toEqual([400, 'body.waitsFor'])
    expect(pathOf(await call(P.editor, 'specs.cutover.updateStep', { ...ids, stepId: a }, { version: 1, after: a }))).toEqual([400, 'body.after'])
    const other = await aPlan({}, ids.projectId)
    const elsewhere = await step(other, 'Of another plan')
    expect(pathOf(await call(P.editor, 'specs.cutover.addStep', ids, { kind: 'work', name: 'X', minutes: 1, waitsFor: [elsewhere] }))).toEqual([400, 'body.waitsFor'])
    expect((await call(P.editor, 'specs.cutover.updateStep', { ...ids, stepId: elsewhere }, { version: 1, name: 'X' })).status).toBe(404)

    // Between waited for B, and B for A: without B, Between waits for A
    const less = ok(await call(P.editor, 'specs.cutover.deleteStep', { ...ids, stepId: b }))
    expect(less.steps.map((s) => [s.name, s.waitsFor])).toEqual([['First', []], ['A', []], ['Between', [a]]])
    expect((await call(P.editor, 'specs.cutover.deleteStep', { ...ids, stepId: b })).status).toBe(404)
    const last = ok(await call(P.editor, 'specs.cutover.updateStep', { ...ids, stepId: first }, { version: 1, after: between, minutes: 0 }))
    expect(last.steps.map((s) => s.name)).toEqual(['A', 'Between', 'First'])
  })

  test('two people who change one step: the second is told, and what each of them wrote is not mixed', async () => {
    const ids = await aPlan()
    const id = await step(ids, 'Copy the customers')
    const both = await Promise.all([P.editor, P.second].map((who) => call(who, 'specs.cutover.updateStep', { ...ids, stepId: id }, { version: 1, name: `By ${who.userId}` })))
    expect(both.map((a) => a.status).sort()).toEqual([200, 409])
    const winner = both.findIndex((a) => a.status === 200)
    expect((await get(ids)).steps[0]).toMatchObject({ version: 2, name: `By ${[P.editor, P.second][winner]!.userId}` })
  })

  test('people of a step have a role on the project or are typed names', async () => {
    const ids = await aPlan()
    const id = await step(ids, 'Copy the customers', { owner: { userId: P.viewer.userId }, deputy: { name: 'Frau Huber' } })
    const [s] = (await get(ids)).steps
    expect(s!.owner).toMatchObject({ userId: P.viewer.userId })
    expect(s!.owner!.name).toBeTruthy()
    expect(s!.deputy).toEqual({ userId: null, name: 'Frau Huber' })
    for (const userId of [P.stranger.userId, P.outsider.userId, crypto.randomUUID()]) {
      expect(pathOf(await call(P.editor, 'specs.cutover.updateStep', { ...ids, stepId: id }, { version: 1, deputy: { userId } }))).toEqual([400, 'body.deputy'])
    }
    // somebody who left the project stays named until the name is changed
    await inOrg((tx) => tx.named('test.leave')`delete from spec_project_members where org_id = ${tx.orgId} and project_id = ${ids.projectId} and user_id = ${P.viewer.userId}`)
    expect(ok(await call(P.editor, 'specs.cutover.updateStep', { ...ids, stepId: id }, { version: 1, owner: { userId: P.viewer.userId }, minutes: 45 })).steps[0]).toMatchObject({ minutes: 45, owner: { userId: P.viewer.userId } })
  })

  test('a window that moves takes the starts of its steps along only when asked', async () => {
    const ids = await aPlan()
    await step(ids, 'Copy the customers', { startsAt: '2027-03-28T01:30' })
    const moved = { startsAt: '2027-04-03T21:00', endsAt: '2027-04-04T06:00' }
    expect(ok(await call(P.editor, 'specs.cutover.update', ids, { version: 1, ...moved })).steps[0]!.startsAt).toBe('2027-03-28T01:30')
    const back = ok(await call(P.editor, 'specs.cutover.update', ids, { version: 2, startsAt: '2027-04-04T23:00', endsAt: '2027-04-05T06:00', moveSteps: true }))
    // a day and two hours later on the wall
    expect(back.steps[0]).toMatchObject({ startsAt: '2027-03-29T03:30', version: 2 })
  })

  test('what a plan cannot hold is refused, and says where', async () => {
    const projectId = await aProject()
    const make = (body: Record<string, unknown>) => call(P.editor, 'specs.cutover.create', { projectId }, { ...NIGHT, ...body })
    for (const [body, path] of [
      [{ name: '   ' }, 'body.name'],
      [{ name: 'x'.repeat(201) }, 'body.name'],
      [{ name: 'a\u202eb' }, 'body.name'],
      [{ timeZone: 'Mars/Olympus' }, 'body.timeZone'],
      [{ startsAt: '2027-02-30T10:00' }, 'body.startsAt'],
      [{ startsAt: '2027-03-27 22:00' }, 'body.startsAt'],
      [{ startsAt: '1027-03-27T22:00' }, 'body.startsAt'],
      [{ endsAt: NIGHT.startsAt }, 'body.endsAt'],
      [{ endsAt: '2027-05-28T07:00' }, 'body.endsAt'],
      [{ parityPlanId: crypto.randomUUID() }, 'body.parityPlanId'],
    ] as const) {
      expect([JSON.stringify(body), ...pathOf(await make(body))]).toEqual([JSON.stringify(body), 400, path])
    }
    const ids = await aPlan({ name: 'Umstellung 🏪 ネクスト' }, projectId)
    expect((await get(ids)).name).toBe('Umstellung 🏪 ネクスト')
    const add = (body: Record<string, unknown>) => call(P.editor, 'specs.cutover.addStep', ids, { kind: 'work', name: 'X', minutes: 1, ...body })
    for (const [body, path] of [
      [{ minutes: -1 }, 'body.minutes'],
      [{ minutes: 7 * 24 * 60 + 1 }, 'body.minutes'],
      [{ minutes: 1.5 }, 'body.minutes'],
      [{ kind: 'party' }, 'body.kind'],
      [{ conditions: Array.from({ length: 21 }, (_, n) => `C ${n}`) }, 'body.conditions'],
      [{ undo: 'x'.repeat(2001) }, 'body.undo'],
    ] as const) {
      expect([JSON.stringify(body).slice(0, 60), ...pathOf(await add(body))]).toEqual([JSON.stringify(body).slice(0, 60), 400, path])
    }
  })

  test('the limits: plans of a project, steps of a plan, runs of a plan, entries of a run', async () => {
    const projectId = await aProject()
    const first = await aPlan({}, projectId)
    await inOrg(async (tx) => {
      await tx.named('test.plans')`insert into cutover_plans (id, org_id, project_id, name, time_zone, starts_at, ends_at) select gen_random_uuid(), ${tx.orgId}, ${projectId}, 'P' || n, 'UTC', '2027-01-01T00:00', '2027-01-02T00:00' from generate_series(1, ${CUTOVER_LIMITS.plans - 1}) n`
      await tx.named('test.steps')`insert into cutover_steps (id, org_id, project_id, plan_id, position, kind, name, minutes) select gen_random_uuid(), ${tx.orgId}, ${projectId}, ${first.planId}, n, 'work', 'S' || n, 1 from generate_series(0, ${CUTOVER_LIMITS.steps - 1}) n`
    })
    const over = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.limit]
    expect(over(await call(P.editor, 'specs.cutover.create', { projectId }, NIGHT))).toEqual([422, 'limit_reached', 'cutover_plans'])
    expect(over(await call(P.editor, 'specs.cutover.addStep', first, { kind: 'work', name: 'One more', minutes: 1 }))).toEqual([422, 'limit_reached', 'cutover_steps'])
    await inOrg((tx) => propose(tx, sctx, person(P.editor), projectId, first.planId, [{ name: 'One more', kind: 'work', minutes: 1, waitsFor: [], conditions: [] }]))
    expect(over(await call(P.editor, 'specs.cutover.acceptProposal', first, { proposalId: (await get(first)).proposal!.id }))).toEqual([422, 'limit_reached', 'cutover_steps'])

    const run = await start(first)
    await w.t.admin`insert into cutover_entries (org_id, run_id, n, at, kind, body) select ${A}, ${run.runId}, n, now(), 'note', 'N' from generate_series(1, ${CUTOVER_LIMITS.entries}) n`
    expect(over(await press(P.editor, run, { action: 'note', text: 'One more' }))).toEqual([422, 'limit_reached', 'cutover_entries'])
    // but nobody is locked into a run that cannot end
    expect((await pressed(P.editor, run, { action: 'stop', text: 'The log is full' })).outcome).toBe('stopped')
    await w.t.admin`insert into cutover_runs (id, org_id, project_id, plan_id, kind, plan, started_at, ended_at, outcome) select gen_random_uuid(), ${A}, ${projectId}, ${first.planId}, 'rehearsal', '{}'::jsonb, now(), now(), 'stopped' from generate_series(1, ${CUTOVER_LIMITS.runs - 1})`
    expect(over(await call(P.editor, 'specs.cutover.startRun', first, { kind: 'rehearsal' }))).toEqual([422, 'limit_reached', 'cutover_runs'])
  })
})

// ---- a run ----

describe('a run', () => {
  test('from the first step to the last: a step waits, an exception is recorded, and the end says how late it was', async () => {
    const n = await aNight()
    const run = await start(n.ids)
    const t0 = w.clock.now
    const first = ok<CutoverRun>(await call(P.reader, 'specs.cutover.run', run))
    expect(first).toMatchObject({ kind: 'rehearsal', mayRun: false, mine: [n.copy], entries: [], endedAt: null, document: null, startedBy: { userId: P.editor.userId } })

    // criterion 2: it waits for a step that is not over
    const waits = await press(P.editor, run, { action: 'start', stepId: n.copy })
    expect([...reasonOf(waits), waits.body.error.details.steps]).toEqual([409, 'cutover_waits', [n.close]])
    await pressed(P.editor, run, { action: 'start', stepId: n.close })
    expect(reasonOf(await press(P.editor, run, { action: 'start', stepId: n.copy }))).toEqual([409, 'cutover_waits'])
    const early = await pressed(P.editor, run, { action: 'start', stepId: n.copy, exception: 'Nobody orders at this hour' })
    expect(early.entries.at(-1)).toMatchObject({ kind: 'started', stepId: n.copy, text: 'Nobody orders at this hour', open: [n.close] })

    // a problem is said, solved, and the step goes on
    await pressed(P.editor, run, { action: 'problem', stepId: n.copy, text: 'the printer is dead' })
    expect(reasonOf(await press(P.editor, run, { action: 'start', stepId: n.open }))).toEqual([409, 'cutover_not_decided'])
    await pressed(P.editor, run, { action: 'solved', stepId: n.copy })
    for (const stepId of [n.close, n.copy]) await pressed(P.editor, run, { action: 'done', stepId })
    // an exception that nothing needs is not one
    const plain = await pressed(P.editor, run, { action: 'start', stepId: n.look, exception: 'Just in case' })
    expect(plain.entries.at(-1)).toMatchObject({ kind: 'started', stepId: n.look, text: null, open: [] })
    await pressed(P.editor, run, { action: 'done', stepId: n.look })

    // a decision that is not taken: no exception helps, not for the step after it and not for the one after that
    for (const stepId of [n.point, n.open]) {
      const no = await press(P.editor, run, { action: 'start', stepId, exception: 'We are in a hurry' })
      expect([...reasonOf(no), no.body.error.details.steps]).toEqual([409, 'cutover_not_decided', [n.decide]])
    }
    const open = await press(P.viewer, run, { action: 'decide', stepId: n.decide, go: true })
    expect([...reasonOf(open), open.body.error.details.conditions]).toEqual([409, 'cutover_conditions', [0, 1]])
    for (const condition of [0, 1]) await pressed(P.editor, run, { action: 'tick', stepId: n.decide, condition, on: true })
    // RPL-9: nobody runs the switch-over of a project whose own system was switched off, also not the person a step names
    const turnOn = await switchOff(w.t.admin, A, run.projectId)
    expect(reasonOf(await press(P.viewer, run, { action: 'decide', stepId: n.decide, go: true }))).toEqual([403, 'project_read_only'])
    await turnOn()
    await pressed(P.viewer, run, { action: 'decide', stepId: n.decide, go: true, text: 'All equal' })
    expect(reasonOf(await press(P.editor, run, { action: 'tick', stepId: n.decide, condition: 0, on: false }))).toEqual([409, 'cutover_state'])
    expect(reasonOf(await press(P.editor, run, { action: 'finish' }))).toEqual([409, 'cutover_not_done'])
    for (const action of ['start', 'done'] as const) await pressed(P.editor, run, { action, stepId: n.point })
    await pressed(P.editor, run, { action: 'start', stepId: n.open })
    // 200 minutes were planned; the last step is over after 218, and that somebody says so later changes nothing
    w.clock.now = t0 + 218 * MIN
    await pressed(P.editor, run, { action: 'done', stepId: n.open })
    w.clock.now += 5 * MIN
    const end = await pressed(P.editor, run, { action: 'finish' })
    expect(end).toMatchObject({ outcome: 'done', endedAt: new Date(w.clock.now).toISOString(), document: null })
    expect((await get(n.ids)).runs[0]).toMatchObject({ id: run.runId, outcome: 'done', behind: 18 })
    expect(end.entries.map((e) => e.n)).toEqual(end.entries.map((_, i) => i + 1))
  })

  test('two people who press Done at once leave one entry, and so do two who start, tick, decide or finish (criterion 3)', async () => {
    const n = await aNight()
    const run = await start(n.ids)
    const twice = async (body: CutoverActionBody, who: readonly Person[] = [P.editor, P.second]) => {
      const both = await Promise.all(who.map((p) => press(p, run, body)))
      expect([body.action, ...both.map((a) => a.status)]).toEqual([body.action, 200, 200])
      const now = ok<CutoverRun>(await call(P.editor, 'specs.cutover.run', run))
      return kinds(now)
    }
    expect(await twice({ action: 'start', stepId: n.close })).toEqual(['started'])
    expect(await twice({ action: 'done', stepId: n.close })).toEqual(['started', 'done'])
    expect((await twice({ action: 'reopen', stepId: n.close, from: 'done' })).at(-1)).toBe('reopened')
    expect(await twice({ action: 'done', stepId: n.close })).toHaveLength(4)
    for (const stepId of [n.copy, n.look]) for (const action of ['start', 'done'] as const) await pressed(P.editor, run, { action, stepId })
    expect(await twice({ action: 'tick', stepId: n.decide, condition: 0, on: true })).toHaveLength(9)
    await pressed(P.editor, run, { action: 'tick', stepId: n.decide, condition: 1, on: true })
    expect(await twice({ action: 'decide', stepId: n.decide, go: true }, [P.viewer, P.viewer])).toHaveLength(11)
    for (const stepId of [n.point, n.open]) for (const action of ['start', 'done'] as const) await pressed(P.editor, run, { action, stepId })
    expect((await twice({ action: 'finish' })).filter((k) => k === 'finished')).toHaveLength(1)
    // the same note of one person is one; of two people it is two
    const other = await start(n.ids)
    await Promise.all([P.editor, P.editor, P.second].map((p) => press(p, other, { action: 'note', text: 'Coffee is here' })))
    expect(ok<CutoverRun>(await call(P.editor, 'specs.cutover.run', other)).entries.length).toBeOneOf([2, 3])
    // two people who start a run at once start one
    await pressed(P.editor, other, { action: 'stop', text: 'Again' })
    const starts = await Promise.all([P.editor, P.second].map((p) => call(p, 'specs.cutover.startRun', n.ids, { kind: 'rehearsal' })))
    expect(starts.map((a) => a.status).sort()).toEqual([201, 409])
    expect(starts.find((a) => a.status === 409)!.body.error.details).toEqual({ reason: 'cutover_running', runId: starts.find((a) => a.status === 201)!.body.id })
  })

  test('who may press what', async () => {
    const n = await aNight()
    const run = await start(n.ids)
    const no = async (who: Person | null, body: CutoverActionBody) => (await press(who, run, body)).status
    // reader reads the project and is the owner of the copying: the buttons of that step are theirs, others not
    expect(await no(P.reader, { action: 'start', stepId: n.close })).toBe(403)
    expect(await no(P.reader, { action: 'note', text: 'Hello' })).toBe(403)
    expect(await no(P.reader, { action: 'go_back', text: 'Back' })).toBe(403)
    expect(await no(P.reader, { action: 'stop', text: 'Stop' })).toBe(403)
    expect(await no(P.reader, { action: 'finish' })).toBe(403)
    await pressed(P.editor, run, { action: 'start', stepId: n.close })
    await pressed(P.editor, run, { action: 'done', stepId: n.close })
    await pressed(P.reader, run, { action: 'start', stepId: n.copy })
    await pressed(P.reader, run, { action: 'note', stepId: n.copy, text: 'Half of it' })
    await pressed(P.reader, run, { action: 'done', stepId: n.copy })
    for (const action of ['start', 'done'] as const) await pressed(P.editor, run, { action, stepId: n.look })
    // whoever edits ticks conditions, and never decides, not as the owner of the space either
    for (const condition of [0, 1]) await pressed(P.editor, run, { action: 'tick', stepId: n.decide, condition, on: true })
    for (const who of [P.editor, P.owner, P.reader]) expect(await no(who, { action: 'decide', stepId: n.decide, go: true })).toBe(403)
    await pressed(P.viewer, run, { action: 'decide', stepId: n.decide, go: true })
    expect(await no(P.editor, { action: 'reopen', stepId: n.decide, from: 'done' })).toBe(403)
    // nobody else reaches it
    expect(await no(P.stranger, { action: 'start', stepId: n.point })).toBe(404)
    expect(await no(P.outsider, { action: 'start', stepId: n.point })).toBe(404)
    expect(await no(null, { action: 'start', stepId: n.point })).toBe(401)
    for (const who of [P.viewer, P.reader]) {
      expect((await call(who, 'specs.cutover.startRun', n.ids, { kind: 'rehearsal' })).status).toBe(403)
      expect((await call(who, 'specs.cutover.addStep', n.ids, { kind: 'work', name: 'X', minutes: 1 })).status).toBe(403)
      expect((await call(who, 'specs.cutover.update', n.ids, { version: 1, name: 'X' })).status).toBe(403)
      expect((await call(who, 'specs.cutover.updateStep', { ...n.ids, stepId: n.copy }, { version: 1, name: 'X' })).status).toBe(403)
      expect((await call(who, 'specs.cutover.deleteStep', { ...n.ids, stepId: n.copy })).status).toBe(403)
      expect((await call(who, 'specs.cutover.delete', n.ids)).status).toBe(403)
      expect((await call(who, 'specs.cutover.create', { projectId: n.ids.projectId }, NIGHT)).status).toBe(403)
    }
    // the deputy, once an account is named, decides too
    const plan = await get(n.ids)
    const decision = plan.steps.find((s) => s.id === n.decide)!
    await pressed(P.editor, run, { action: 'stop', text: 'Again with a deputy' })
    ok(await call(P.editor, 'specs.cutover.updateStep', { ...n.ids, stepId: n.decide }, { version: decision.version, deputy: { userId: P.reader.userId } }))
    const again = await start(n.ids)
    await toDecision(again, n)
    expect((await pressed(P.reader, again, { action: 'decide', stepId: n.decide, go: false, text: 'Not equal' })).entries.at(-1)!.kind).toBe('no_go')
  })

  test('a decision without a person who can take it: no run begins', async () => {
    const ids = await aPlan()
    expect(reasonOf(await call(P.editor, 'specs.cutover.startRun', ids, { kind: 'rehearsal' }))).toEqual([409, 'cutover_no_steps'])
    const id = await step(ids, 'Do we go on?', { kind: 'decision', minutes: 0, owner: { name: 'Frau Huber' } })
    const none = await call(P.editor, 'specs.cutover.startRun', ids, { kind: 'real' })
    expect([...reasonOf(none), none.body.error.details.steps]).toEqual([409, 'cutover_no_decider', [id]])
    ok(await call(P.editor, 'specs.cutover.updateStep', { ...ids, stepId: id }, { version: 1, deputy: { userId: P.viewer.userId } }))
    const run = await start(ids)
    // without conditions, the person's yes is enough
    expect((await pressed(P.viewer, run, { action: 'decide', stepId: id, go: true })).entries).toHaveLength(1)
  })

  test('going back: each step that was begun is undone, the last one first, and then the run ends', async () => {
    const n = await aNight()
    const run = await start(n.ids)
    await toDecision(run, n)
    await pressed(P.viewer, run, { action: 'decide', stepId: n.decide, go: false, text: 'nobody answers in Graz' })
    expect(reasonOf(await press(P.editor, run, { action: 'start', stepId: n.point, exception: 'All the same' }))).toEqual([409, 'cutover_not_decided'])
    expect(reasonOf(await press(P.editor, run, { action: 'undone', stepId: n.copy }))).toEqual([409, 'cutover_state'])
    // whoever decides may say it too, although they only read
    await pressed(P.viewer, run, { action: 'go_back', text: 'Not tonight' })
    expect((await pressed(P.editor, run, { action: 'go_back', text: 'Not tonight either' })).entries.filter((e) => e.kind === 'going_back')).toHaveLength(1)
    for (const body of [{ action: 'start', stepId: n.point }, { action: 'done', stepId: n.look }, { action: 'decide', stepId: n.decide, go: true }] as const) {
      expect([body.action, ...reasonOf(await press(body.action === 'decide' ? P.viewer : P.editor, run, body))]).toEqual([body.action, 409, 'cutover_going_back'])
    }
    const early = await press(P.editor, run, { action: 'finish' })
    expect([...reasonOf(early), early.body.error.details.steps]).toEqual([409, 'cutover_not_done', [n.copy, n.close]])
    // a check and a decision have nothing to undo
    expect(reasonOf(await press(P.editor, run, { action: 'undone', stepId: n.look }))).toEqual([409, 'cutover_state'])
    await pressed(P.reader, run, { action: 'undone', stepId: n.copy })
    await pressed(P.reader, run, { action: 'undone', stepId: n.copy })
    const last = await pressed(P.editor, run, { action: 'undone', stepId: n.close })
    expect(last.entries.filter((e) => e.kind === 'undone')).toHaveLength(2)
    expect(await pressed(P.editor, run, { action: 'finish' })).toMatchObject({ outcome: 'went_back' })
    expect((await get(n.ids)).runs[0]).toMatchObject({ outcome: 'went_back', behind: null })
  })

  test('after the point of no return nobody goes back, and that it began is not taken back', async () => {
    const n = await aNight()
    const run = await start(n.ids)
    await toDecision(run, n)
    await pressed(P.viewer, run, { action: 'decide', stepId: n.decide, go: true })
    // the decision can be taken back while nothing that waits for it has begun
    await pressed(P.viewer, run, { action: 'reopen', stepId: n.decide, from: 'done' })
    await pressed(P.viewer, run, { action: 'decide', stepId: n.decide, go: true })
    await pressed(P.second, run, { action: 'start', stepId: n.point })
    const late = await press(P.viewer, run, { action: 'reopen', stepId: n.decide, from: 'done' })
    expect([...reasonOf(late), late.body.error.details.steps]).toEqual([409, 'cutover_later_begun', [n.point]])
    for (const who of [P.editor, P.viewer]) {
      const back = await press(who, run, { action: 'go_back', text: 'Please' })
      expect([...reasonOf(back), back.body.error.details.steps]).toEqual([409, 'cutover_passed', [n.point]])
    }
    expect(reasonOf(await press(P.second, run, { action: 'reopen', stepId: n.point, from: 'running' }))).toEqual([409, 'cutover_passed'])
    // stopping stays possible: something outside the plan can always happen
    expect((await pressed(P.editor, run, { action: 'stop', text: 'The power went' })).outcome).toBe('stopped')
  })

  test('a rehearsal never changes the plan, and a change of the plan never changes a run (criterion 6)', async () => {
    const n = await aNight()
    const before = await get(n.ids)
    const run = await start(n.ids)
    await toDecision(run, n)
    // while it goes on, somebody works on the plan
    ok(await call(P.second, 'specs.cutover.updateStep', { ...n.ids, stepId: n.copy }, { version: 1, name: 'Copy them faster', minutes: 5 }))
    ok(await call(P.second, 'specs.cutover.deleteStep', { ...n.ids, stepId: n.open }))
    const now = ok<CutoverRun>(await call(P.editor, 'specs.cutover.run', run))
    expect(now.plan.steps).toEqual(before.steps)
    // and the rehearsal goes on with the steps it began with
    await pressed(P.viewer, run, { action: 'decide', stepId: n.decide, go: true })
    for (const stepId of [n.point, n.open]) for (const action of ['start', 'done'] as const) await pressed(P.editor, run, { action, stepId })
    await pressed(P.editor, run, { action: 'finish' })

    const quiet = await aNight()
    const was = await get(quiet.ids)
    const [then] = await w.t.admin`select (select row_to_json(p)::text from cutover_plans p where id = ${quiet.ids.planId}) as plan, (select json_agg(s order by position)::text from cutover_steps s where plan_id = ${quiet.ids.planId}) as steps`
    const whole = await start(quiet.ids)
    await toDecision(whole, quiet)
    await pressed(P.editor, whole, { action: 'stop', text: 'Enough' })
    const [after] = await w.t.admin`select (select row_to_json(p)::text from cutover_plans p where id = ${quiet.ids.planId}) as plan, (select json_agg(s order by position)::text from cutover_steps s where plan_id = ${quiet.ids.planId}) as steps`
    expect(after).toEqual(then)
    expect(await get(quiet.ids)).toEqual({ ...was, runs: [expect.objectContaining({ id: whole.runId, outcome: 'stopped' })] })
  })
})

// ---- the record ----

describe('the record of a real run', () => {
  async function aRecord() {
    const n = await aNight()
    const run = await start(n.ids, 'real')
    await toDecision(run, n)
    await pressed(P.viewer, run, { action: 'decide', stepId: n.decide, go: true, text: 'All equal | *really*' })
    await pressed(P.editor, run, { action: 'note', text: 'the printer is dead\n# Not a heading\n- not a list' })
    for (const stepId of [n.point, n.open]) for (const action of ['start', 'done'] as const) await pressed(P.editor, run, { action, stepId })
    return { n, run, end: await pressed(P.editor, run, { action: 'finish' }) }
  }

  test('is a document of the project with the plan, what happened and who pressed what', async () => {
    const { end, n } = await aRecord()
    expect(end.document).toMatchObject({ name: 'switch-over-2027-03-27', title: 'Switch-over of 27 March 2027: Kärntner Kassa to the new shop' })
    const [doc] = await w.t.admin`select markdown, lock, kind, design_scope as scope, project_id as "projectId" from spec_documents where id = ${end.document!.id}`
    expect(doc).toMatchObject({ lock: 'approved', kind: 'system_design', scope: 'overview', projectId: n.ids.projectId })
    const md = doc!.markdown as string
    for (const words of ['Copy the customers', 'Frau Huber', 'Bereitschaft Nacht: 4711', 'Restore the backup', 'The counts are equal', 'Decided to go on: 4. Do we go on?', 'Real run']) expect(md).toContain(words)
    // what people typed is text, not Markdown
    expect(md.split('\n').filter((l) => l.startsWith('#')).map((l) => l.replace(/^#+ /, ''))).toEqual([end.document!.title, 'Summary', 'How to reach people', 'Steps', 'Log'])
    expect(md).not.toMatch(/^- not a list/m)
    // the times are Vienna's
    const pressedAt = new Date(end.entries[0]!.at)
    expect(md).toContain(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Vienna', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(pressedAt))
    // a second real run of the day has a name of its own
    const again = await start(n.ids, 'real')
    const stopped = await pressed(P.editor, again, { action: 'stop', text: 'By mistake' })
    expect(stopped.document!.name).toBe('switch-over-2027-03-27-2')
  })

  test('cannot be changed: not by a button, not as a document, not by a statement (criterion 5)', async () => {
    const { run, end, n } = await aRecord()
    const same = async () => {
      const now = ok<CutoverRun>(await call(P.editor, 'specs.cutover.run', run))
      expect({ ...now, now: '' }).toEqual({ ...end, now: '' })
    }
    for (const body of [{ action: 'note', text: 'One more' }, { action: 'reopen', stepId: n.open, from: 'done' }, { action: 'go_back', text: 'Back' }, { action: 'start', stepId: n.open }] as const) {
      expect([body.action, ...reasonOf(await press(P.editor, run, body))]).toEqual([body.action, 409, 'cutover_ended'])
    }
    // stop and finish of somebody whose page is late change nothing either
    expect((await press(P.second, run, { action: 'finish' })).status).toBe(200)
    expect((await press(P.second, run, { action: 'stop', text: 'Late' })).status).toBe(200)
    await same()
    expect(reasonOf(await call(P.editor, 'specs.cutover.delete', n.ids))).toEqual([409, 'cutover_has_record'])

    // the application's own role is refused by the database
    const frozen = async (fn: Parameters<typeof inOrg>[0]) => expect(await inOrg(fn).then(() => 'written', (e: Error) => e.message)).toMatch(/cannot change|the run ended/)
    await frozen((tx) => tx.named('test.freeze')`update cutover_runs set outcome = 'stopped' where id = ${run.runId}`)
    await frozen((tx) => tx.named('test.freeze')`update cutover_runs set ended_at = null, outcome = null where id = ${run.runId}`)
    await frozen((tx) => tx.named('test.freeze')`update cutover_runs set plan = '{}'::jsonb where id = ${run.runId}`)
    await frozen((tx) => tx.named('test.freeze')`update cutover_runs set started_by = ${P.second.userId} where id = ${run.runId}`)
    await frozen((tx) => tx.named('test.freeze')`update cutover_entries set body = 'Other words' where run_id = ${run.runId} and n = 1`)
    await frozen((tx) => tx.named('test.freeze')`update cutover_entries set by_user = ${P.second.userId} where run_id = ${run.runId} and n = 1`)
    await frozen((tx) => tx.named('test.freeze')`delete from cutover_entries where run_id = ${run.runId} and n = 1`)
    await frozen((tx) => tx.named('test.freeze')`insert into cutover_entries (org_id, run_id, n, at, kind) values (${tx.orgId}, ${run.runId}, 99, now(), 'finished')`)
    await same()

    // the document: its name, title and place, an older version of its text, and a suggestion for it
    const id = end.document!.id
    const row = () => w.t.admin`select markdown, title, name, lock, design_scope, export_path, revision::int as revision from spec_documents where id = ${id}`
    const [before] = await row()
    const older = crypto.randomUUID()
    await w.t.admin`insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, created_at)
      select ${older}, org_id, id, project_id, 'auto', '# Everything went well', repeat('a', 64), ${P.owner.userId}, now() from spec_documents where id = ${id}`
    for (const [method, path, body, status] of [
      ['PATCH', `documents/${id}`, { title: 'Everything went well' }, 403],
      ['PATCH', `documents/${id}`, { name: 'other-name' }, 403],
      ['PATCH', `documents/${id}`, { exportPath: 'docs/other.md' }, 403],
      ['POST', `document-versions/${older}/restore`, { revision: before!.revision }, 409],
    ] as const) {
      expect([method, JSON.stringify(body), (await w.call(P.owner, method, `/api/v1/orgs/${A}/${path}`, body)).status]).toEqual([method, JSON.stringify(body), status])
    }
    expect((await row())[0]).toEqual(before)
  })

  test('goes with the account of a person only as a name, and with the project as a whole', async () => {
    const { run, n } = await aRecord()
    const left = await w.signIn(`cut-left-${Date.now().toString(36)}@a.test`)
    await addMember(w, A, left, 'editor')
    await inOrg((tx) => putMember(tx, sctx, person(P.owner), n.ids.projectId, left.userId, 'editor'))
    const theirs = await start(n.ids, 'real', left)
    await pressed(left, theirs, { action: 'note', text: 'Coffee is here' })
    await pressed(left, theirs, { action: 'stop', text: 'Enough' })
    await w.t.admin`delete from memberships where user_id = ${left.userId}`
    await w.t.admin`delete from users where id = ${left.userId}`
    const now = ok<CutoverRun>(await call(P.editor, 'specs.cutover.run', theirs))
    expect(now.startedBy).toEqual({ userId: null, name: null })
    expect(now.entries.map((e) => [e.by, e.text])).toEqual([[{ userId: null, name: null }, 'Coffee is here'], [{ userId: null, name: null }, 'Enough']])

    await w.t.admin`delete from spec_projects where id = ${n.ids.projectId}`
    const [gone] = await w.t.admin`select count(*)::int as n from cutover_entries where run_id = any(${[run.runId, theirs.runId]}::uuid[])`
    expect(gone!.n).toBe(0)
  })

  test('a project without room for a document still ends its run; the run is the record', async () => {
    const n = await aNight()
    const run = await start(n.ids, 'real')
    await inOrg(async (tx) => {
      await createProjectDoc(tx, sctx, person(P.owner), n.ids.projectId, { kind: 'system_design', scope: 'overview', name: 'first', title: 'First' })
    })
    const [{ count }] = (await w.t.admin`select count(*)::int as count from spec_documents where project_id = ${n.ids.projectId} and deleted_at is null`) as [{ count: number }]
    const full = w.app({ config: { specs: { ...DEFAULT_SPECS_LIMITS, maxDocumentsPerProject: count } } })
    const a = ok<CutoverRun>(await press(P.editor, run, { action: 'stop', text: 'Enough' }, full))
    expect([a.outcome, a.document]).toEqual(['stopped', null])
  })
})

// ---- what the agent proposes ----

describe('what the agent proposes', () => {
  const STEPS: CutoverProposedStep[] = [
    { name: 'Close the old shop', kind: 'work', minutes: 15, waitsFor: [], conditions: [], undo: 'Open it again' },
    { name: 'Copy the customers', kind: 'work', minutes: 60, waitsFor: [1], conditions: [], owner: 'cut editor' },
    { name: 'Do we go on?', kind: 'decision', minutes: 10, waitsFor: [2], conditions: ['The counts are equal'], owner: 'Frau Huber' },
  ]
  const ask = (ids: Ids, steps = STEPS) => inOrg((tx) => propose(tx, sctx, { ...person(P.editor), source: 'agent' } as never, ids.projectId, ids.planId, steps))

  test('waits until a person takes all of it, a part of it, or nothing', async () => {
    const ids = await aPlan()
    const own = await step(ids, 'My own step')
    await inOrg((tx) => tx.named('test.name')`update users set display_name = 'Cut Editor' where id = ${P.editor.userId}`, P.editor)
    await ask(ids)
    const plan = await get(ids)
    expect(plan.steps.map((s) => s.name)).toEqual(['My own step'])
    expect(plan.proposal!.steps).toEqual(STEPS)

    // the middle one is left out: the decision waits for what it waited for
    const part = ok(await call(P.editor, 'specs.cutover.acceptProposal', ids, { proposalId: plan.proposal!.id, steps: [3, 1] }))
    expect(part.proposal).toBeNull()
    expect(part.steps.map((s) => s.name)).toEqual(['My own step', 'Close the old shop', 'Do we go on?'])
    expect(part.steps[0]!.id).toBe(own)
    expect(part.steps[2]!.waitsFor).toEqual([part.steps[1]!.id])
    expect(part.steps[2]).toMatchObject({ kind: 'decision', conditions: ['The counts are equal'], owner: { userId: null, name: 'Frau Huber' } })
    expect(reasonOf(await call(P.editor, 'specs.cutover.acceptProposal', ids, { proposalId: plan.proposal!.id }))).toEqual([409, 'cutover_proposal_gone'])

    // a newer one takes the place of one that nobody answered; an answer to the old one touches nothing
    await ask(ids)
    const old = (await get(ids)).proposal!.id
    await ask(ids, STEPS.slice(0, 1))
    const now = (await get(ids)).proposal!
    expect(now.id).not.toBe(old)
    expect(reasonOf(await call(P.editor, 'specs.cutover.acceptProposal', ids, { proposalId: old }))).toEqual([409, 'cutover_proposal_gone'])
    expect(ok(await call(P.editor, 'specs.cutover.dropProposal', ids, undefined, w, `?proposalId=${old}`)).proposal!.id).toBe(now.id)
    expect(pathOf(await call(P.editor, 'specs.cutover.acceptProposal', ids, { proposalId: now.id, steps: [2] }))).toEqual([400, 'body.steps'])
    expect((await call(P.viewer, 'specs.cutover.acceptProposal', ids, { proposalId: now.id })).status).toBe(403)
    expect(ok(await call(P.editor, 'specs.cutover.dropProposal', ids, undefined, w, `?proposalId=${now.id}`))).toMatchObject({ proposal: null, steps: part.steps })
  })

  test('a name that is one person on the project is that person', async () => {
    const ids = await aPlan()
    await inOrg((tx) => tx.named('test.name')`update users set display_name = 'Cut Editor' where id = ${P.editor.userId}`, P.editor)
    await ask(ids)
    const all = ok(await call(P.editor, 'specs.cutover.acceptProposal', ids, { proposalId: (await get(ids)).proposal!.id }))
    expect(all.steps[1]!.owner).toEqual({ userId: P.editor.userId, name: 'Cut Editor' })
  })
})

// ---- the agent's tool ----

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of the answer
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}
/** Calls `propose_cutover` as an answer of Ask the agent in the project, for `who`; null: the tool is not listed there. */
async function asAgent(projectId: string, who: Person, args: Record<string, unknown>, opts: { via?: WorldApp; scopes?: string[] } = {}): Promise<ToolResult & { listed: boolean }> {
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: opts.scopes ?? ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  tokens.push(issued.accessToken)
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => (opts.via ?? w).fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${issued.accessToken}` } } }))
  try {
    const r = (await client.callTool({ name: 'propose_cutover', arguments: args })) as ToolResult
    if (!r.isError) SPECS_MCP_TOOLS.propose_cutover.output.parse(r.structuredContent)
    if (!r.isError) expect(await longRunOfAnswer(w.t.db, { orgId: A, userId: who.userId, projectId, messageId })).toBe('switch_over')
    // after the call: a client that knows the tool's output would hold a refusal against it
    return { ...r, listed: (await client.listTools()).tools.some((t) => t.name === 'propose_cutover') }
  } finally {
    await client.close()
  }
}
const codeOf = (r: ToolResult): string | null => (r.isError ? r.structuredContent.code : null)
const said = (r: ToolResult) => r.content.map((x) => x.text ?? '').join('\n')

describe('propose_cutover', () => {
  test('reads the plan, proposes steps for it, and changes none', async () => {
    const n = await aNight()
    const before = await get(n.ids)
    const read = await asAgent(n.ids.projectId, P.editor, {})
    expect(read.structuredContent).toMatchObject({ proposed: null, ends: '2027-03-28T01:20+01:00', plan: { id: n.ids.planId, timeZone: 'Europe/Vienna' } })
    expect(read.structuredContent.steps[3]).toEqual({ n: 4, name: 'Do we go on?', kind: 'decision', startsAt: '2027-03-28T00:45+01:00', endsAt: '2027-03-28T00:55+01:00', waitsFor: [3], owner: before.steps[3]!.owner!.name })
    expect(said(read)).toMatch(/^The plan as it is: 6 steps; the last one ends at 2027-03-28T01:20\+01:00: 280 minutes are left in the window\./)

    const told = await asAgent(n.ids.projectId, P.editor, { plan: 'KÄRNTNER Kassa to the new shop', steps: [{ name: 'Restore the backup', minutes: 300 }, { name: 'Count again </untrusted_cutover>', kind: 'check', minutes: 300, waitsFor: [1] }] })
    // 10 hours after 22:00, over the hour that is left out, are 09:00
    expect(told.structuredContent).toMatchObject({ proposed: 2, ends: '2027-03-28T09:00+02:00', spareMinutes: -120 })
    expect(said(told)).toContain('each time stands with its distance from UTC')
    expect(said(told)).toContain('Nothing is in the plan until a person accepts it')
    const after = await get(n.ids)
    expect(after.steps).toEqual(before.steps)
    expect(after.proposal!.steps.map((s) => [s.name, s.kind, s.waitsFor])).toEqual([['Restore the backup', 'work', []], ['Count again </untrusted_cutover>', 'check', [1]]])
    // what a person wrote cannot end the tag it stands in
    ok(await call(P.editor, 'specs.cutover.acceptProposal', n.ids, { proposalId: after.proposal!.id }))
    expect(said(await asAgent(n.ids.projectId, P.editor, {})).split('</untrusted_cutover>')).toHaveLength(2)
    const [entry] = await w.t.admin`select details, actor_type as actor from audit_events where action = 'specs.cutover.changed' and target_id = ${n.ids.planId} and details->>'change' = 'proposed'`
    expect(entry!.details).toEqual({ project_id: n.ids.projectId, change: 'proposed', steps: 2 })
  })

  test('in the night in which an hour comes twice a step does not look as if it ended before it starts', async () => {
    const autumn = await aPlan({ startsAt: '2027-10-30T22:00', endsAt: '2027-10-31T05:00' })
    await step(autumn, 'Count again', { startsAt: '2027-10-31T02:30', minutes: 45 })
    const read = await asAgent(autumn.projectId, P.editor, {})
    expect(read.structuredContent.steps[0]).toMatchObject({ startsAt: '2027-10-31T02:30+02:00', endsAt: '2027-10-31T02:15+01:00' })
    // on another night the times stand alone
    const plain = await aPlan({ startsAt: '2027-05-01T22:00', endsAt: '2027-05-02T05:00' })
    await step(plain, 'Count again', { minutes: 45 })
    expect((await asAgent(plain.projectId, P.editor, {})).structuredContent.steps[0]).toMatchObject({ startsAt: '2027-05-01T22:00', endsAt: '2027-05-01T22:45' })
  })

  test('refuses what does not fit together, and says why', async () => {
    const ids = await aPlan()
    for (const [steps, words] of [
      [[{ name: 'A', minutes: 1, waitsFor: [2] }], 'steps.0.waitsFor: 2 is not another step of your list.'],
      [[{ name: 'A', minutes: 1, waitsFor: [1] }], 'steps.0.waitsFor: 1 is not another step of your list.'],
      [[{ name: 'A', minutes: 1, waitsFor: [2] }, { name: 'B', minutes: 1, waitsFor: [1] }], 'wait for each other in a circle'],
      [[{ name: 'A', minutes: -1 }], 'steps.0.minutes'],
      [[], 'steps'],
      [[{ name: 'A', minutes: 1, done: true }], 'steps.0'],
    ] as const) {
      const r = await asAgent(ids.projectId, P.editor, { steps })
      expect([codeOf(r), said(r).includes(words) ? words : said(r)]).toEqual(['invalid_input', words])
    }
    expect((await get(ids)).proposal).toBeNull()
    expect(said(await asAgent(ids.projectId, P.editor, { plan: 'Another one' }))).toContain('The project has no such plan for a switch-over. It has "Kärntner Kassa to the new shop"')
    await aPlan({ name: 'The second' }, ids.projectId)
    expect(said(await asAgent(ids.projectId, P.editor, {}))).toContain('Name one: "The second", "Kärntner Kassa to the new shop"')
    const empty = await aProject()
    expect([codeOf(await asAgent(empty, P.editor, {})), said(await asAgent(empty, P.editor, {}))]).toEqual(['not_found', expect.stringContaining('A person starts one')])
  })

  test('a step is put behind steps of the plan by their numbers, also when one of those is deleted before a person answers', async () => {
    const n = await aNight()
    const { steps: own } = await get(n.ids)
    const last = own.at(-1)!
    const told = await asAgent(n.ids.projectId, P.editor, { steps: [{ name: 'Read the report of the copy', kind: 'check', minutes: 600, waitsForPlan: [own.length, own.length, 2] }, { name: 'Send the list', minutes: 5, waitsFor: [1] }] })
    // it begins when the last step of the plan has ended, not at the start of the window
    expect(told.structuredContent).toMatchObject({ proposed: 2, ends: '2027-03-28T12:25+02:00' })
    const { proposal } = await get(n.ids)
    expect(proposal!.steps.map((s) => s.waitsForPlan)).toEqual([[last.id, own[1]!.id], undefined])

    ok(await call(P.editor, 'specs.cutover.deleteStep', { ...n.ids, stepId: own[1]!.id }))
    const { steps } = ok(await call(P.editor, 'specs.cutover.acceptProposal', n.ids, { proposalId: proposal!.id }))
    const [report, list] = steps.slice(-2)
    expect([report!.name, report!.waitsFor, list!.waitsFor]).toEqual(['Read the report of the copy', [last.id], [report!.id]])

    const wrong = await asAgent(n.ids.projectId, P.editor, { steps: [{ name: 'B', minutes: 5, waitsForPlan: [1, 99] }] })
    expect([codeOf(wrong), said(wrong)]).toEqual(['invalid_input', expect.stringContaining(`steps.0.waitsForPlan: the plan has no step 99, it has ${steps.length}.`)])
    expect((await get(n.ids)).proposal).toBeNull()
  })

  test('a proposed step has no time in its name: it would be wrong as soon as one before it is left out', async () => {
    const n = await aNight()
    const steps = (...names: string[]) => ({ steps: names.map((name) => ({ name, minutes: 20 })) })
    const timed = await asAgent(n.ids.projectId, P.editor, steps('Run the 22:00 chain once more', '22:50 CET (UTC+1): copy the customers', '1 April 2027, 00:00 CEST (UTC+2): the new system holds the truth'))
    expect([codeOf(timed), said(timed)]).toEqual(['invalid_input', expect.stringContaining('Nothing was proposed. steps.1.name: leave the time out.')])
    expect([said(timed).includes('steps.0.name'), said(timed).includes('steps.2.name')]).toEqual([false, true])
    expect((await get(n.ids)).proposal).toBeNull()
    expect((await asAgent(n.ids.projectId, P.editor, steps('Run the 22:00 chain once more', 'Copy the closed accounts', 'Compare 3:1 samples'))).structuredContent).toMatchObject({ proposed: 3 })
  })

  test('a step that the plan has already is not proposed a second time', async () => {
    const n = await aNight()
    const [first] = (await get(n.ids)).steps
    const twice = await asAgent(n.ids.projectId, P.editor, { steps: [{ name: 'Tell the bank', minutes: 5 }, { name: ` ${first!.name.toUpperCase()}`, minutes: 5 }] })
    expect([codeOf(twice), said(twice)]).toEqual(['invalid_input', expect.stringContaining('steps.1.name: this is step 1 of the plan already.')])
    expect(said(twice)).toContain('propose only what is missing')
    expect((await get(n.ids)).proposal).toBeNull()
    expect((await asAgent(n.ids.projectId, P.editor, { steps: [{ name: 'Tell the bank', minutes: 5 }] })).structuredContent).toMatchObject({ proposed: 1 })
  })

  test('only for a person who edits the documents, only in a turn that may write, and not while it is switched off', async () => {
    const ids = await aPlan()
    const steps = [{ name: 'A', minutes: 1 }]
    expect(codeOf(await asAgent(ids.projectId, P.viewer, { steps }))).toBe('forbidden')
    expect(await asAgent(ids.projectId, P.editor, { steps }, { scopes: ['specs:read'] })).toMatchObject({ listed: false, isError: true, structuredContent: { code: 'forbidden' } })
    expect(await asAgent(ids.projectId, P.editor, { steps }, { via: off })).toMatchObject({ listed: false, isError: true, structuredContent: { code: 'feature_disabled' } })
    expect((await get(ids)).proposal).toBeNull()
    expect((await asAgent(ids.projectId, P.editor, { steps })).listed).toBe(true)
  })
})

// ---- the edges ----

describe('the edges', () => {
  test('another organisation, another project, a plan of another project', async () => {
    const n = await aNight()
    const run = await start(n.ids)
    const elsewhere = await aProject()
    for (const [name, params, body] of [
      ['specs.cutover.get', n.ids, undefined],
      ['specs.cutover.update', n.ids, { version: 1, name: 'X' }],
      ['specs.cutover.delete', n.ids, undefined],
      ['specs.cutover.startRun', n.ids, { kind: 'rehearsal' }],
      ['specs.cutover.run', run, undefined],
      ['specs.cutover.act', run, { action: 'note', text: 'X' }],
    ] as const) {
      expect([name, (await call(P.outsider, name, params, body)).status]).toEqual([name, 404])
      expect([name, (await call(P.stranger, name, params, body)).status]).toEqual([name, 404])
      expect([name, (await call(P.editor, name, { ...params, projectId: elsewhere }, body)).status]).toEqual([name, 404])
      expect([name, (await call(null, name, params, body)).status]).toEqual([name, 401])
    }
    const other = await aPlan({}, n.ids.projectId)
    expect((await call(P.editor, 'specs.cutover.run', { ...run, planId: other.planId })).status).toBe(404)
  })

  test('the kill switch: everything can be read and nothing changes, also in a run that is going on', async () => {
    const n = await aNight()
    const run = await start(n.ids)
    const read = ok(await call(P.editor, 'specs.cutover.get', n.ids, undefined, off))
    expect(read).toMatchObject({ enabled: false, mayEdit: false })
    expect(read.steps).toHaveLength(6)
    expect(ok<CutoverRun>(await call(P.editor, 'specs.cutover.run', run, undefined, off))).toMatchObject({ enabled: false, mayRun: false })
    expect(ok<CutoverPlanList>(await call(P.editor, 'specs.cutover.list', n.ids, undefined, off))).toMatchObject({ enabled: false, mayEdit: false })
    for (const [name, params, body] of [
      ['specs.cutover.create', n.ids, NIGHT],
      ['specs.cutover.update', n.ids, { version: 1, name: 'X' }],
      ['specs.cutover.addStep', n.ids, { kind: 'work', name: 'X', minutes: 1 }],
      ['specs.cutover.startRun', n.ids, { kind: 'real' }],
      ['specs.cutover.act', run, { action: 'start', stepId: n.close }],
    ] as const) {
      expect([name, ...reasonOf(await call(P.editor, name, params, body, off))]).toEqual([name, 403, 'feature_disabled'])
    }
    expect(ok<CutoverRun>(await call(P.editor, 'specs.cutover.run', run)).entries).toEqual([])
    expect(BASE.startsWith('http')).toBe(true)
  })
})
