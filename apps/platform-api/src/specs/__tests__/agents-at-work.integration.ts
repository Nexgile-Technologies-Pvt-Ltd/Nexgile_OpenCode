/**
 * SHL-4 on PostgreSQL: "Agents at work" of a project's home. One of each kind of work, with its state, its step and what it waits for;
 * that the list has exactly the rows of the database for people with different rights; that a private chat is told to its person and
 * to nobody else, not even by a number; what ended and when that is forgotten; that nothing of a prompt, of code or of a chat is in an
 * answer; the live signal of each change and whom it reaches; and the time that it adds to the home with 10,000 old runs.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { AGENT_WORK_KINDS, AGENT_WORK_STATES, AgentsAtWork, ProjectHome, type AgentWork, type AgentWorkKind } from '@nexgile/platform-client'
import { guestRows } from '../../../test/helpers/guests.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type OrgsWorld, type Person, type TwoOrgContext } from '../../../test/helpers/two-orgs.ts'
import { changeFlag } from '../../flags/store.ts'
import { aSpec } from '../../handover/__tests__/world.ts'
import { aCloudRun, aJob, anAnswer, anAutomation, anAutomationRun, anItem, aRecoveryRun, aStep, aWorkspace, oneOfEach, SECRET, type CloudOf, type WorkFor } from '../agents-at-work/__tests__/world.ts'
import { homeAgentsAtWork, workReader } from '../agents-at-work/handlers.ts'
import { readAgentsAtWork } from '../agents-at-work/read.ts'
import { createProjectDoc } from '../project-docs.ts'
import { createProject, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../store.ts'

setDefaultTimeout(60_000)

const MINUTE = 60_000
const HOUR = 60 * MINUTE

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let sctx: SpecsContext
const P = {} as Record<'owner' | 'admin' | 'editor' | 'mia' | 'viewer' | 'stranger' | 'outsider', Person>

const flag = async (key: string, on: boolean) => {
  await changeFlag(w.t.db, key, () => (on ? { enabled: true, percent: 100 } : { enabled: false }), { audit: w.deps.auditSink, operator: 'ops@nexgile.test', reason: `SHL-4 test: ${key}` })
  await w.deps.flags.refresh()
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'work')
  A = c.orgA.id
  P.owner = c.members.A.owner
  P.admin = c.members.A.admin
  P.editor = c.members.A.editor
  P.viewer = c.members.A.viewer
  P.outsider = c.members.B.owner
  for (const who of ['mia', 'stranger'] as const) {
    P[who] = await w.signIn(uniqueEmail(who))
    await addMember(w, A, P[who], 'editor')
  }
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
}, 120_000)

afterAll(async () => {
  await w?.close()
}, 60_000)

// each test has its own minute, which the limits on calls count in
beforeEach(() => {
  w.clock.now += 61_000
})

const by = () => ({ userId: P.owner.userId, source: 'person' as const })
const inA = <T>(fn: Parameters<OrgsWorld['t']['db']['withOrg']>[1]) => w.t.db.withOrg(A, fn, { userId: P.owner.userId }) as Promise<T>
const at = (projectId: string, rest = '') => `/api/v1/orgs/${A}/spec-projects/${projectId}${rest}`
const ok = async (call: Promise<{ status: number; body: any }>) => {
  const res = await call
  expect([res.status, res.body?.error?.code]).toEqual([200, undefined])
  return res.body
}

let keys = 0
async function newProject(): Promise<string> {
  const key = `AW${(++keys).toString(36).toUpperCase().padStart(2, '0')}`
  return inA(async (tx) => {
    const project = await createProject(tx, sctx, by(), { name: `Work ${key}`, key, visibility: 'private' })
    for (const [who, role] of [['admin', 'admin'], ['editor', 'editor'], ['mia', 'editor'], ['viewer', 'viewer']] as const) await putMember(tx, sctx, by(), project.id, P[who].userId, role)
    return project.id
  })
}
const forMia = (projectId: string): WorkFor => ({ orgId: A, projectId, person: P.mia.userId, now: w.clock.now })
const sql = () => w.t.admin

const listOf = async (who: Person, projectId: string, query = '') => AgentsAtWork.parse(await ok(w.call(who, 'GET', at(projectId, `/agents-at-work${query}`))))
async function homeOf(who: Person, projectId: string): Promise<AgentsAtWork> {
  const { agentsAtWork } = ProjectHome.parse(await ok(w.call(who, 'GET', at(projectId, '/home'))))
  expect(agentsAtWork).toBeDefined()
  return agentsAtWork!
}
const ids = (list: ReadonlyArray<{ id: string }>) => list.map((i) => i.id)
const only = async <K extends AgentWorkKind>(who: Person, projectId: string, kind: K): Promise<Extract<AgentWork, { kind: K }>> => {
  const { items } = await listOf(who, projectId)
  const of = items.filter((i): i is Extract<AgentWork, { kind: K }> => i.kind === kind)
  expect(of.length).toBe(1)
  return of[0]!
}
const iso = (ms: number) => new Date(ms).toISOString()
const NOTHING = { total: 0, active: 0, items: [], automations: { on: 0, nextAt: null }, missing: [] }

/** Somebody who has a part of the project, and a guest of the organisation. */
async function withPart(projectId: string): Promise<Person> {
  const part = await w.signIn(uniqueEmail('part'))
  await addMember(w, A, part, 'editor')
  const area = await inA<string>(async (tx) => (await createProjectDoc(tx, sctx, by(), projectId, { kind: 'feature', name: 'checkout', title: 'Checkout', markdown: '# Checkout\n' })).id)
  const res = await w.call(P.owner, 'PUT', at(projectId, `/area-members/${part.userId}`), { role: 'editor', documentIds: [area] })
  expect([res.status, res.text.slice(0, 200)]).toEqual([200, expect.any(String)])
  return part
}
async function aGuest(projectId: string): Promise<Person> {
  const guest = await w.signIn(uniqueEmail('guest'))
  await guestRows(w.t.admin, { orgId: A, projectId, by: P.owner.userId, userId: guest.userId, email: guest.email, role: 'editor', now: w.clock.now })
  return guest
}

describe('the list', () => {
  test('nothing at work, then one of each kind with its step, the newest first; the home has the same', async () => {
    const p = await newProject()
    expect(await listOf(P.mia, p)).toEqual(NOTHING)
    expect(await homeOf(P.mia, p)).toEqual(NOTHING)
    const o = forMia(p)
    const made = await oneOfEach(sql(), o)
    const work = await listOf(P.mia, p)
    expect([work.total, work.active, work.missing]).toEqual([5, 5, []])
    expect(ids(work.items)).toEqual([made.cloud_run, made.automation_run, made.chat_answer, made.recovery_run, made.document_job])
    expect(work.items.map((i) => [i.state, i.since, i.errorCode, i.mayRetry])).toEqual([1, 2, 3, 4, 5].map((n) => ['running', iso(o.now - n * MINUTE), null, false]))
    const [cloud, automation, answer, recovery, job] = work.items
    expect(cloud).toMatchObject({ kind: 'cloud_run', item: { key: expect.stringMatching(/^AW\w+-2\d{5}$/), title: 'Merge the older basket' }, story: null, moreItems: 0, automation: null, mode: 'code', step: 'build', waitsFor: null, pullRequest: null, workspaceId: null })
    expect(automation).toMatchObject({ kind: 'automation_run', automation: { name: 'Sort new feedback' }, action: 'agent_prompt', test: false, step: null, decisions: null })
    expect(answer).toMatchObject({ kind: 'chat_answer', about: null, step: 'code', progress: { done: 1, total: 3 }, questions: 0 })
    expect(recovery).toMatchObject({ kind: 'recovery_run', of: 'write', step: 'working', waitsFor: null, progress: { done: 1, total: 3 } })
    expect(job).toMatchObject({ kind: 'document_job', job: 'refine', step: 'working', document: { kind: 'requirements', specName: 'Pay by card' }, spec: { name: 'Pay by card' }, suggestions: null })
    expect(await homeOf(P.mia, p)).toEqual(work)
    // an automation that is on, without a time of its own
    expect(work.automations).toEqual({ on: 1, nextAt: null })
  })

  test('what waits for a person is first, then what runs, what waits by itself, and what ended; the newest of each first', async () => {
    const p = await newProject()
    const o = forMia(p)
    const ws = await aWorkspace(sql(), o)
    const automation = await anAutomation(sql(), o)
    const ago = (n: number) => o.now - n * MINUTE
    const waits = await aCloudRun(sql(), o, ws, { status: 'queued', heldBy: 'active_runs', at: ago(1) })
    const done = await aCloudRun(sql(), o, ws, { status: 'finished', at: ago(50), endedAt: ago(2) })
    const failed = await anAutomationRun(sql(), o, automation, { status: 'failed', errorCode: 'turn_failed', at: ago(50), endedAt: ago(1) })
    const older = await aCloudRun(sql(), o, ws, { at: ago(30) })
    const newer = await aRecoveryRun(sql(), o, { at: ago(20) })
    const asks = await anAutomationRun(sql(), o, automation, { status: 'waiting', calls: ['update_work_item', 'create_spec'], at: ago(40) })
    const work = await listOf(P.mia, p)
    expect(ids(work.items)).toEqual([`automation_run:${asks}`, `recovery_run:${newer}`, `cloud_run:${older}`, `cloud_run:${waits}`, `automation_run:${failed}`, `cloud_run:${done}`])
    expect([work.total, work.active]).toEqual([6, 4])
    expect(work.items[0]).toMatchObject({ state: 'needs_you', decisions: { count: 2, tool: 'update_work_item', mayDecide: true }, since: iso(ago(40)) })
    // the home has the first five of them, and says how many there are
    const home = await homeOf(P.mia, p)
    expect([ids(home.items), home.total]).toEqual([ids(work.items).slice(0, 5), 6])
  })

  test('twelve at once: five on the home and twelve in the list, in the same order; a limit that is none answers 400', async () => {
    const p = await newProject()
    const o = forMia(p)
    const ws = await aWorkspace(sql(), o)
    for (let n = 0; n < 12; n++) await aCloudRun(sql(), o, ws, { title: `Task ${n}`, at: o.now - n * MINUTE })
    const [home, list] = [await homeOf(P.viewer, p), await listOf(P.viewer, p)]
    expect([home.total, home.items.length, list.items.length]).toEqual([12, 5, 12])
    expect(ids(home.items)).toEqual(ids(list.items).slice(0, 5))
    expect((await listOf(P.viewer, p, '?limit=5')).items).toEqual(home.items)
    for (const limit of ['0', '51', 'all', '1.5', '']) expect([limit, (await w.call(P.viewer, 'GET', at(p, `/agents-at-work?limit=${limit}`))).status]).toEqual([limit, 400])
    expect((await w.call(P.viewer, 'GET', at(p, '/agents-at-work?all=1'))).status).toBe(400)
  })
})

describe('the states', () => {
  test('of a cloud run: starting, a step, waiting for work, a place, the budget, its turn or an answer, and each end', async () => {
    const rows: Array<[CloudOf, Partial<Extract<AgentWork, { kind: 'cloud_run' }>>]> = [
      [{ status: 'queued' }, { state: 'running', step: 'starting', waitsFor: null }],
      [{ status: 'starting' }, { state: 'running', step: 'starting' }],
      [{ status: 'running' }, { state: 'running', step: null }],
      [{ status: 'running', steps: ['plan:done', 'build:done', 'tests:running'] }, { state: 'running', step: 'tests' }],
      [{ status: 'queued', waitsFor: ['SHOP-1', 'SHOP-2', 'SHOP-3', 'SHOP-4'] }, { state: 'waits', step: null, waitsFor: 'work', waitsForItems: { keys: ['SHOP-1', 'SHOP-2', 'SHOP-3'], count: 4 } }],
      [{ status: 'queued', heldBy: 'active_runs' }, { state: 'waits', step: null, waitsFor: 'place', waitsForItems: null }],
      [{ status: 'queued', heldBy: 'daily_budget' }, { state: 'waits', waitsFor: 'budget' }],
      [{ status: 'running', threadState: 'queued' }, { state: 'waits', waitsFor: 'turn' }],
      [{ status: 'running', threadState: 'working', errorCode: 'ai_limit', steps: ['build:running'] }, { state: 'waits', step: null, waitsFor: 'ai', errorCode: null, mayRetry: false }],
      [{ status: 'running', threadState: 'queued', errorCode: 'ai_failed' }, { state: 'waits', waitsFor: 'turn' }],
      [{ status: 'needs_you', steps: ['build:running'] }, { state: 'needs_you', step: null, waitsFor: 'answer' }],
      [{ status: 'finished', prUrl: 'https://github.com/shop/shop/pull/211' }, { state: 'done', pullRequest: { url: 'https://github.com/shop/shop/pull/211', number: 211 }, failedStep: null }],
      [{ status: 'finished', prUrl: 'https://gitlab.com/shop/shop/-/merge_requests/7' }, { state: 'done', pullRequest: { url: 'https://gitlab.com/shop/shop/-/merge_requests/7', number: 7 } }],
      [{ status: 'finished', prUrl: 'https://git.shop.test/changes/abc' }, { state: 'done', pullRequest: { url: 'https://git.shop.test/changes/abc', number: null } }],
      [{ status: 'finished', prUrl: 'javascript:alert(1)' }, { state: 'done', pullRequest: null }],
      [{ status: 'finished', recorded: 48 }, { state: 'done', recordingSeconds: 48 }],
      [{ status: 'finished', recorded: 48, isVideoGone: true }, { state: 'done', recordingSeconds: null }],
      [{ status: 'running', recorded: 48, steps: ['try:running'] }, { state: 'running', step: 'try', recordingSeconds: null }],
      [{ status: 'finished', mode: 'chat' }, { state: 'done', mode: 'chat', pullRequest: null }],
      [{ status: 'finished', steps: ['build:done', 'tests:failed', 'pull_request:done'] }, { state: 'done', failedStep: 'tests' }],
      // its thread goes on after the end: a person asked for more there, or it asks something itself
      [{ status: 'finished', threadState: 'working' }, { state: 'running' }],
      [{ status: 'finished', threadState: 'needs_you' }, { state: 'needs_you', waitsFor: 'answer' }],
      [{ status: 'failed', errorCode: 'budget_reached' }, { state: 'failed', errorCode: 'budget_reached' }],
      [{ status: 'refused', errorCode: 'no_ai_connection' }, { state: 'failed', errorCode: 'no_ai_connection' }],
      [{ status: 'stopped', errorCode: 'stopped' }, { state: 'stopped', errorCode: 'stopped', mayRetry: false }],
    ]
    const p = await newProject()
    const o = forMia(p)
    const ws = await aWorkspace(sql(), o)
    const made: string[] = []
    for (const [n, [of]] of rows.entries()) made.push(await aCloudRun(sql(), o, ws, { ...of, at: o.now - n * MINUTE }))
    const { items } = await listOf(P.mia, p)
    expect(items.length).toBe(rows.length)
    for (const [n, [of, expected]] of rows.entries()) expect([of, items.find((i) => i.id === `cloud_run:${made[n]}`)]).toEqual([of, expect.objectContaining(expected)])
    // the parts of a run that are off show no step
    await flag('specs.run_steps', false)
    expect(new Set<unknown>((await listOf(P.mia, p)).items.map((i) => (i.kind === 'cloud_run' ? i.step : 'none')))).toEqual(new Set([null, 'starting']))
    await flag('specs.run_steps', true)
  })

  test('a story, a task without an item, and a run that a person asked to change', async () => {
    const p = await newProject()
    const o = forMia(p)
    const ws = await aWorkspace(sql(), o)
    const story = await aCloudRun(sql(), o, ws, { story: 'Baskets of two devices' })
    for (let position = 1; position <= 2; position++) await sql()`insert into work_item_run_items (org_id, run_id, item_id, position) values (${A}, ${story}, ${(await anItem(sql(), o, `More ${position}`)).id}, ${position})`
    const task = await aCloudRun(sql(), o, ws, { item: null })
    const changed = await aCloudRun(sql(), o, ws, { title: 'Changed', at: o.now - 3 * HOUR })
    await sql()`update work_item_runs set round = 2 where id = ${changed}`
    await sql()`insert into work_item_run_changes (org_id, run_id, round, text, asked_by, created_at) values (${A}, ${changed}, 2, ${SECRET}, ${P.mia.userId}, ${new Date(o.now - 2 * MINUTE)})`
    const find = async (who: Person, run: string) => (await listOf(who, p)).items.find((i) => i.id === `cloud_run:${run}`)
    expect(await find(P.mia, story)).toMatchObject({ story: 'Baskets of two devices', moreItems: 2 })
    // the workspace is told to whom it belongs alone
    expect(await find(P.mia, task)).toMatchObject({ item: null, workspaceId: ws.workspaceId })
    expect(await find(P.owner, task)).toMatchObject({ item: null, workspaceId: null })
    expect(await find(P.mia, changed)).toMatchObject({ since: iso(o.now - 2 * MINUTE) })
  })

  test('of a recovery run: planning, planned, at work, each pause, and each end', async () => {
    for (const [of, expected] of [
      [{ state: 'planning' }, { state: 'running', step: 'planning', progress: null }],
      [{ state: 'planned', areas: ['waiting'] }, { state: 'needs_you', step: null, waitsFor: 'start', progress: { done: 0, total: 1 } }],
      [{ state: 'running', kind: 'check', areas: ['done', 'failed', 'running'] }, { state: 'running', of: 'check', step: 'working', progress: { done: 2, total: 3 } }],
      [{ state: 'paused', pause: 'person' }, { state: 'needs_you', waitsFor: 'person' }],
      [{ state: 'paused', pause: 'budget' }, { state: 'needs_you', waitsFor: 'budget' }],
      [{ state: 'paused', pause: 'failures' }, { state: 'needs_you', waitsFor: 'failures' }],
      [{ state: 'paused', pause: 'agent_unavailable' }, { state: 'needs_you', waitsFor: 'agent_unavailable' }],
      [{ state: 'paused', pause: 'daily_limit' }, { state: 'waits', waitsFor: 'next_day' }],
      [{ state: 'done', areas: ['done'] }, { state: 'done', waitsFor: null }],
      [{ state: 'stopped' }, { state: 'stopped' }],
      [{ state: 'failed', error: 'internal' }, { state: 'failed', errorCode: 'internal', mayRetry: true }],
    ] as const) {
      const p = await newProject()
      await aRecoveryRun(sql(), forMia(p), of as never)
      const work = await only(P.mia, p, 'recovery_run')
      expect([of, work]).toEqual([of, expect.objectContaining(expected as object)] as never)
      expect(work).not.toHaveProperty('isWhole')
      // WLK-1: the same run from one tree of the whole product says so; a check never does
      await sql()`update recovery_runs set way = 'tree' where project_id = ${p}`
      expect((await only(P.mia, p, 'recovery_run') as { isWhole?: true }).isWhole).toBe('kind' in of ? undefined : true)
    }
  })

  test('of an answer and of a job: at work, asking, ended well, failed, stopped', async () => {
    const p = await newProject()
    const o = forMia(p)
    const long = { at: o.now - 10 * MINUTE, endedAt: o.now - 5 * MINUTE }
    const spec = await aSpec(sql(), { orgId: A, projectId: p, title: 'Pay later' })
    const asks = await anAnswer(sql(), o, { status: 'done', asks: 3, documentId: spec.documentId, ...long })
    const good = await anAnswer(sql(), o, { status: 'done', ...long })
    const bad = await anAnswer(sql(), o, { status: 'failed', errorCode: 'timeout', ...long })
    const over = await anAnswer(sql(), o, { status: 'canceled', ...long })
    const find = async (id: string) => (await listOf(P.mia, p)).items.find((i) => i.id === id)
    expect(await find(`chat_answer:${asks.messageId}`)).toMatchObject({ state: 'needs_you', questions: 3, about: { specName: 'Pay later' } })
    expect(await find(`chat_answer:${good.messageId}`)).toMatchObject({ state: 'done', since: iso(long.endedAt), questions: 0, about: null })
    expect(await find(`chat_answer:${bad.messageId}`)).toMatchObject({ state: 'failed', errorCode: 'timeout', mayRetry: true })
    expect(await find(`chat_answer:${over.messageId}`)).toMatchObject({ state: 'stopped', mayRetry: false })
    // answered: it waits for nobody any more, and there is nothing to try again in the chat of the failed one once somebody went on
    for (const chat of [asks, bad]) await sql()`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, created_at) values (${Bun.randomUUIDv7()}, ${A}, ${chat.chatId}, 'person', 'Yes', 'done', ${new Date(o.now)})`
    expect(await find(`chat_answer:${asks.messageId}`)).toMatchObject({ state: 'done', questions: 0 })
    expect(await find(`chat_answer:${bad.messageId}`)).toMatchObject({ state: 'failed', mayRetry: false })
    for (const [of, expected] of [
      [{ status: 'queued' }, { state: 'running', step: 'starting' }],
      [{ status: 'succeeded', suggestions: 4 }, { state: 'done', suggestions: 4 }],
      [{ status: 'failed', errorCode: 'no_document' }, { state: 'failed', errorCode: 'no_document', suggestions: null, mayRetry: true }],
      [{ status: 'refused', errorCode: 'no_ai_connection', kind: 'check_against_code' }, { state: 'failed', job: 'check_against_code' }],
      [{ status: 'canceled', errorCode: 'canceled' }, { state: 'stopped' }],
    ] as const) expect([of, await find(`document_job:${await aJob(sql(), o, of)}`)]).toEqual([of, expect.objectContaining(expected as object)] as never)
  })

  test('QAL-1: a job that left nothing is told until its page is approved, or until it is begun anew; one that left something stays', async () => {
    const p = await newProject()
    const o = forMia(p)
    const spec = await aSpec(sql(), { orgId: A, projectId: p, title: 'Pay later' })
    const kind = ((await sql()`select kind from spec_documents where id = ${spec.documentId}`) as Array<{ kind: string }>)[0]!.kind
    const told = async (jobs: Record<string, string>) => {
      const { items } = await listOf(P.mia, p)
      return Object.keys(jobs).filter((name) => items.some((i) => i.id === `document_job:${jobs[name]}`))
    }
    const ago = (minutes: number) => ({ spec, at: o.now - minutes * MINUTE })
    const jobs = {
      failed: await aJob(sql(), o, { ...ago(9), status: 'failed', errorCode: 'no_document' }),
      stopped: await aJob(sql(), o, { ...ago(8), status: 'canceled', kind: 'draft' }),
      ofAnother: await aJob(sql(), o, { ...ago(7), status: 'failed', errorCode: 'timeout', kind: 'analyze_requirements' }),
      good: await aJob(sql(), o, { ...ago(6), status: 'succeeded', suggestions: 2, kind: 'check_against_code' }),
    }
    expect(await told(jobs)).toEqual(['failed', 'stopped', 'ofAnother', 'good'])
    // somebody asked for the same once more: what became of that is what counts
    const again = await aJob(sql(), o, { ...ago(2), status: 'running' })
    expect(await told({ ...jobs, again })).toEqual(['stopped', 'ofAnother', 'good', 'again'])
    await sql()`update agent_jobs set status = 'failed', error_code = 'timeout', instruction = null, finished_at = now() where id = ${again}`
    expect(await told({ ...jobs, again })).toEqual(['stopped', 'ofAnother', 'good', 'again'])
    // the page was written in another way, and everybody agreed to it
    const approve = (phase: string) => sql()`update specs set workflow = jsonb_set(workflow, '{approvals}', ${{ [phase]: { approvedAt: iso(o.now), by: P.mia.userId } }}::jsonb) where id = ${spec.id}`
    await approve('design')
    expect(await told({ ...jobs, again })).toEqual(['stopped', 'ofAnother', 'good', 'again'])
    await approve(kind)
    expect(await told({ ...jobs, again })).toEqual(['good'])
    expect((await listOf(P.mia, p)).total).toBe(1)
  })
})

describe('what is told, and what is not', () => {
  test('what ended more than a day ago, short answers and skipped runs are left out; what still waits stays however old it is', async () => {
    const p = await newProject()
    const o = forMia(p)
    const ws = await aWorkspace(sql(), o)
    const automation = await anAutomation(sql(), o)
    const [inTime, late] = [o.now - 24 * HOUR + MINUTE, o.now - 24 * HOUR - MINUTE]
    const at0 = o.now - 30 * HOUR
    for (const endedAt of [inTime, late]) {
      await aCloudRun(sql(), o, ws, { status: 'finished', at: at0, endedAt })
      await anAutomationRun(sql(), o, automation, { status: 'succeeded', at: at0, endedAt })
      await anAnswer(sql(), o, { status: 'done', at: at0, endedAt })
      await aRecoveryRun(sql(), o, { state: 'done', at: at0, endedAt })
      await aJob(sql(), o, { status: 'succeeded', at: at0, endedAt })
    }
    const { items, total, active } = await listOf(P.mia, p)
    expect(new Set(items.map((i) => i.kind))).toEqual(new Set(AGENT_WORK_KINDS))
    expect([total, active, items.map((i) => i.since)]).toEqual([5, 0, Array(5).fill(iso(inTime))])
    await anAnswer(sql(), o, { status: 'done', at: o.now - 2 * MINUTE, endedAt: o.now - 2 * MINUTE + 59_000 })
    await anAnswer(sql(), o, { status: 'failed', at: o.now - 2 * MINUTE, endedAt: o.now - 2 * MINUTE + 1_000 })
    await anAutomationRun(sql(), o, automation, { status: 'skipped' })
    expect((await listOf(P.mia, p)).total).toBe(5)
    const waiting = await anAutomationRun(sql(), o, automation, { status: 'waiting', calls: ['create_spec'], at: o.now - 5 * 24 * HOUR })
    expect((await listOf(P.mia, p)).items[0]!.id).toBe(`automation_run:${waiting}`)
  })

  test('each piece of work once: the cloud run that an automation started, its job, its answer, and the answers of a recovery run', async () => {
    const p = await newProject()
    const o = forMia(p)
    const ws = await aWorkspace(sql(), o)
    const builds = await anAutomation(sql(), o, { name: 'Build it', action: { type: 'cloud_task', prompt: SECRET } })
    const run = await anAutomationRun(sql(), o, builds)
    const cloud = await aCloudRun(sql(), o, ws, { item: null, automationRunId: run })
    await sql()`update automation_runs set thread_ref = ${{ cloudRunId: cloud }}::jsonb where id = ${run}`
    const job = await aJob(sql(), o, { source: 'automation' })
    const checks = await anAutomationRun(sql(), o, await anAutomation(sql(), o, { name: 'Check it', action: { type: 'agent_job', kind: 'check_against_code' } }), { agentJobId: job })
    const sorts = await anAutomationRun(sql(), o, await anAutomation(sql(), o))
    const answer = await anAnswer(sql(), o, { automationRunId: sorts, steps: [{ kind: 'read' }, { kind: 'search', helper: 1 }] })
    await sql()`update automation_runs set thread_ref = ${{ agentChatId: answer.chatId, agentChatMessageId: answer.messageId }}::jsonb where id = ${sorts}`
    const recovery = await aRecoveryRun(sql(), o)
    const turn = await anAnswer(sql(), o)
    await sql()`insert into recovery_jobs (id, org_id, project_id, run_id, kind, chat_id, message_id, max_cost_usd, lease_until) values (${Bun.randomUUIDv7()}, ${A}, ${p}, ${recovery}, 'area', ${turn.chatId}, ${turn.messageId}, 1, now())`
    const { items, total } = await listOf(P.mia, p)
    expect([total, new Set(ids(items))]).toEqual([4, new Set([`cloud_run:${cloud}`, `automation_run:${checks}`, `automation_run:${sorts}`, `recovery_run:${recovery}`])])
    expect(items.find((i) => i.id === `cloud_run:${cloud}`)).toMatchObject({ item: null, automation: { runId: run, name: 'Build it' }, workspaceId: ws.workspaceId })
    // the step of the agent itself, not of one of its helpers
    expect(items.find((i) => i.id === `automation_run:${sorts}`)).toMatchObject({ step: 'read' })
    expect(items.find((i) => i.id === `automation_run:${checks}`)).toMatchObject({ action: 'agent_job', step: null })
  })

  test('what belongs to a deleted spec, a deleted document or a deleted chat is gone', async () => {
    const p = await newProject()
    const o = forMia(p)
    const spec = await aSpec(sql(), { orgId: A, projectId: p, title: 'Going' })
    const item = await anItem(sql(), o, 'Of a spec')
    await sql()`update work_items set spec_id = ${spec.id} where id = ${item.id}`
    await aCloudRun(sql(), o, await aWorkspace(sql(), o), { item: item.id })
    await aJob(sql(), o, { spec })
    const { chatId } = await anAnswer(sql(), o)
    expect((await listOf(P.mia, p)).total).toBe(3)
    await sql()`update specs set deleted_at = now() where id = ${spec.id}`
    await sql()`update spec_agent_chats set deleted_at = now() where id = ${chatId}`
    expect(await listOf(P.mia, p)).toEqual(NOTHING)
  })

  test('no prompt, no code and no word of a chat is in an answer, whoever reads it', async () => {
    const p = await newProject()
    const o = forMia(p)
    await oneOfEach(sql(), o)
    const ws = await aWorkspace(sql(), o)
    await aCloudRun(sql(), o, ws, { item: null })
    await aCloudRun(sql(), o, ws, { status: 'failed', errorCode: 'turn_failed', steps: ['build:failed'] })
    await anAutomationRun(sql(), o, await anAutomation(sql(), o, { name: 'Decide' }), { status: 'waiting', calls: ['create_spec'] })
    await anAnswer(sql(), o, { status: 'done', asks: 2, at: o.now - 9 * MINUTE })
    await aJob(sql(), o, { status: 'failed', errorCode: 'turn_failed' })
    for (const who of [P.mia, P.owner, P.viewer]) {
      for (const path of ['/agents-at-work', '/home']) {
        const res = await w.call(who, 'GET', at(p, path))
        // One thing has it: the name of a chat of the person's own, on their own home, when its answer asks them something (QAL-1)
        const own = ((res.body.waits?.items ?? []) as { kind: string; title: string | null }[]).filter((wait) => wait.kind === 'chat_question')
        expect([path, own.length]).toEqual([path, who === P.mia && path === '/home' ? 1 : 0])
        for (const wait of own) wait.title = null
        expect([res.status, path, JSON.stringify(res.body).includes(SECRET)]).toEqual([200, path, false])
      }
    }
  })

  test('the automations that are on and the time of the next; none of them while the organisation paused all', async () => {
    const p = await newProject()
    const o = forMia(p)
    await anAutomation(sql(), o, { nextRunAt: o.now + 5 * HOUR })
    await anAutomation(sql(), o, { nextRunAt: o.now + 2 * HOUR })
    await anAutomation(sql(), o, { nextRunAt: o.now + HOUR, enabled: false })
    await anAutomation(sql(), o, { nextRunAt: o.now - HOUR })
    expect((await homeOf(P.viewer, p)).automations).toEqual({ on: 3, nextAt: iso(o.now + 2 * HOUR) })
    await sql()`update organizations set automations_paused_at = now() where id = ${A}`
    expect((await homeOf(P.viewer, p)).automations).toEqual({ on: 0, nextAt: null })
    await sql()`update organizations set automations_paused_at = null where id = ${A}`
  })

  test('a kind that cannot be read is named, and the others are there', async () => {
    const p = await newProject()
    const made = await oneOfEach(sql(), forMia(p))
    for (const kind of AGENT_WORK_KINDS) {
      const work = await inA<AgentsAtWork>((tx) => {
        const reader = workReader(w.deps, A, { userId: P.mia.userId, role: 'editor', allowed: new Set() })!
        const env = { logger: { warn() {} }, beforeKind: (k: AgentWorkKind) => { if (k === kind) throw new Error('broken') } }
        return readAgentsAtWork(env, tx, p, reader, 50)
      })
      expect([work.missing, work.total, ids(work.items).includes(made[kind])]).toEqual([[kind], 4, false])
    }
  })
})

describe('who gets what', () => {
  test('the list has exactly the rows of the database: for the person of the chats, an Owner and a Viewer', async () => {
    const p = await newProject()
    const o = forMia(p)
    const ws = await aWorkspace(sql(), o)
    await oneOfEach(sql(), o)
    await oneOfEach(sql(), { ...o, projectId: await newProject() })
    const automation = await anAutomation(sql(), o)
    for (const status of ['queued', 'starting', 'needs_you', 'finished', 'failed']) await aCloudRun(sql(), o, ws, { status })
    for (const status of ['queued', 'succeeded', 'failed', 'skipped']) await anAutomationRun(sql(), o, automation, { status })
    await anAnswer(sql(), { ...o, person: P.owner.userId })
    await anAnswer(sql(), { ...o, person: P.owner.userId }, { status: 'done', at: o.now - 5 * MINUTE })
    for (const status of ['queued', 'succeeded']) await aJob(sql(), o, { status })
    const day = new Date(o.now - 24 * HOUR)
    for (const [who, chats] of [[P.mia, 1], [P.owner, 2], [P.viewer, 0]] as const) {
      const rows = (await sql()`
        select 'cloud_run:' || id as id from work_item_runs where project_id = ${p} and (finished_at is null or finished_at >= ${day})
        union all select 'automation_run:' || r.id from automation_runs r join automations a on a.id = r.automation_id where a.project_id = ${p} and r.status <> 'skipped' and (r.finished_at is null or r.finished_at >= ${day})
        union all select 'recovery_run:' || id from recovery_runs where project_id = ${p} and (ended_at is null or ended_at >= ${day})
        union all select 'document_job:' || id from agent_jobs where project_id = ${p} and (finished_at is null or finished_at >= ${day})
        union all select 'chat_answer:' || m.id from spec_agent_chat_messages m join spec_agent_chats c on c.id = m.chat_id where c.project_id = ${p} and c.user_id = ${who.userId} and m.role = 'agent'`) as Array<{ id: string }>
      const work = await listOf(who, p)
      expect(ids(work.items).sort()).toEqual(ids(rows).sort())
      expect([work.total, work.items.filter((i) => i.kind === 'chat_answer').length]).toEqual([rows.length, chats])
    }
  })

  test("a private chat is told to its person alone: for an Owner and an Admin the answer is the same as before it, to the letter", async () => {
    const p = await newProject()
    const o = forMia(p)
    await aCloudRun(sql(), o, await aWorkspace(sql(), o))
    const people = [P.owner, P.admin, P.editor, P.viewer]
    const before = await Promise.all(people.map((who) => listOf(who, p)))
    await anAnswer(sql(), o, { steps: [{ kind: 'read' }] })
    await anAnswer(sql(), o, { status: 'done', asks: 2, at: o.now - 9 * MINUTE })
    expect(await Promise.all(people.map((who) => listOf(who, p)))).toEqual(before)
    expect((await listOf(P.mia, p)).total).toBe(3)
    // the agent's chats are off: nothing of them is told
    await flag('specs.agent_chat', false)
    expect((await listOf(P.mia, p)).total).toBe(1)
    await flag('specs.agent_chat', true)
  })

  test('who may have a failed one done again, and who decides on a call', async () => {
    const p = await newProject()
    const o = forMia(p)
    const ws = await aWorkspace(sql(), o)
    const automation = await anAutomation(sql(), o)
    await aCloudRun(sql(), o, ws, { status: 'failed' })
    await anAutomationRun(sql(), o, automation, { status: 'failed' })
    await aRecoveryRun(sql(), o, { state: 'failed' })
    await aJob(sql(), o, { status: 'failed' })
    const retries = async (who: Person) => (await listOf(who, p)).items.filter((i) => i.mayRetry).map((i) => i.kind).sort()
    const all: AgentWorkKind[] = ['automation_run', 'cloud_run', 'document_job', 'recovery_run']
    for (const [who, may] of [[P.owner, all], [P.editor, all], [P.viewer, [] as AgentWorkKind[]]] as const) expect(await retries(who)).toEqual(may)
    for (const [key, left] of [['specs.run_in_cloud', 'cloud_run'], ['specs.automations', 'automation_run'], ['specs.recovery_runs', 'recovery_run'], ['specs.agent_drafting', 'document_job']] as const) {
      await flag(key, false)
      expect([key, await retries(P.editor)]).toEqual([key, all.filter((kind) => kind !== left)])
      await flag(key, true)
    }
    // the item is done, or somebody had it run again already
    const item = await anItem(sql(), o, 'Again')
    const failed = await aCloudRun(sql(), o, ws, { status: 'failed', item: item.id, at: o.now - HOUR })
    const mayAgain = async () => (await listOf(P.editor, p)).items.find((i) => i.id === `cloud_run:${failed}`)!.mayRetry
    expect(await mayAgain()).toBe(true)
    await sql()`update work_items set status = 'done' where id = ${item.id}`
    expect(await mayAgain()).toBe(false)
    await sql()`update work_items set status = 'backlog' where id = ${item.id}`
    await aCloudRun(sql(), o, ws, { item: item.id })
    expect(await mayAgain()).toBe(false)
    // an Admin or Owner, and whom the run works for
    await anAutomationRun(sql(), o, automation, { status: 'waiting', calls: ['create_spec'], runAs: P.mia.userId })
    for (const [who, mayDecide] of [[P.owner, true], [P.admin, true], [P.mia, true], [P.editor, false], [P.viewer, false]] as const) {
      const waiting = (await listOf(who, p)).items.find((i) => i.kind === 'automation_run' && i.state === 'needs_you')
      expect(waiting).toMatchObject({ decisions: { count: 1, mayDecide } })
    }
  })

  test('somebody with a part of the project and a guest have a home without the box, and no list', async () => {
    const p = await newProject()
    const made = await oneOfEach(sql(), forMia(p))
    for (const who of [await withPart(p), await aGuest(p)]) {
      const res = await w.call(who, 'GET', at(p, '/home'))
      expect([res.status, 'agentsAtWork' in res.body]).toEqual([200, false])
      const list = await w.call(who, 'GET', at(p, '/agents-at-work'))
      expect(list.status).toBe(404)
      for (const id of Object.values(made)) expect(`${res.text}${list.text}`).not.toContain(id.split(':')[1]!)
    }
  })

  test('another organisation, a stranger to a private project, an unknown project and signed out get nothing', async () => {
    const p = await newProject()
    const made = await oneOfEach(sql(), forMia(p))
    expect((await w.call(null, 'GET', at(p, '/agents-at-work'))).status).toBe(401)
    for (const [who, path] of [[P.outsider, at(p, '/agents-at-work')], [P.stranger, at(p, '/agents-at-work')], [P.outsider, `/api/v1/orgs/${c.orgB.id}/spec-projects/${p}/agents-at-work`], [P.mia, at(Bun.randomUUIDv7(), '/agents-at-work')]] as const) {
      const res = await w.call(who, 'GET', path)
      expect(res.status).toBe(404)
      for (const id of Object.values(made)) expect(res.text).not.toContain(id.split(':')[1]!)
    }
  })

  test('ten people at the same moment get the same answer, and no error', async () => {
    const p = await newProject()
    await oneOfEach(sql(), forMia(p))
    const all = await Promise.all(Array.from({ length: 10 }, () => listOf(P.editor, p)))
    for (const one of all) expect(one).toEqual(all[0]!)
  })
})

describe('the live signal', () => {
  interface Stream { signals(): number; other(): number; close(): Promise<void> }
  async function open(who: Person, projectId: string): Promise<Stream> {
    const res = await w.fetch(`http://platform.test${at(projectId, '/events')}`, { headers: { cookie: who.cookie, accept: 'text/event-stream' } })
    expect(res.status).toBe(200)
    const reader = (res.body as ReadableStream<Uint8Array | string>).getReader()
    const decoder = new TextDecoder()
    let text = ''
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }))
        if (done) return
        text += typeof value === 'string' ? value : decoder.decode(value, { stream: true })
      }
    })()
    const messages = () => text.split('\n\n').filter((m) => m.includes('data: '))
    return {
      signals: () => messages().filter((m) => m === 'event: agents-at-work\ndata: {}').length,
      other: () => messages().filter((m) => !m.startsWith('event: ')).length,
      close: () => reader.cancel().catch(() => undefined),
    }
  }
  async function until(holds: () => boolean, what: string, ms = 4_000): Promise<number> {
    const t0 = performance.now()
    while (!holds()) {
      if (performance.now() - t0 > ms) throw new Error(`not within ${ms} ms: ${what}`)
      await Bun.sleep(10)
    }
    return performance.now() - t0
  }

  test('each start, step and end reaches the open pages within a second; a chat only those of its person, and nobody with a part or of another project', async () => {
    const p = await newProject()
    const o = forMia(p)
    const ws = await aWorkspace(sql(), o)
    const automation = await anAutomation(sql(), o)
    const elsewhere = await newProject()
    const spec = await aSpec(sql(), { orgId: A, projectId: p })
    const [mia, owner, viewer, part, guest, other] = await Promise.all([open(P.mia, p), open(P.owner, p), open(P.viewer, p), withPart(p).then((who) => open(who, p)), aGuest(p).then((who) => open(who, p)), open(P.owner, elsewhere)])
    const settled = async () => {
      let [seen, since] = [-1, performance.now()]
      while (performance.now() - since < 150) {
        const n = mia.signals() + owner.signals() + viewer.signals()
        if (n !== seen) [seen, since] = [n, performance.now()]
        await Bun.sleep(10)
      }
    }
    // the first stream of this instance begins to listen, which tells every page once that something may have been missed
    await settled()
    const before = mia.other()
    let slowest = 0
    const tells = async (what: string, change: () => Promise<unknown>, whom: 'all' | 'mia') => {
      const were = [mia, owner, viewer].map((s) => s.signals())
      await change()
      slowest = Math.max(slowest, await until(() => mia.signals() > were[0]! && (whom === 'mia' || (owner.signals() > were[1]! && viewer.signals() > were[2]!)), what))
      await settled()
      if (whom === 'mia') expect([what, owner.signals(), viewer.signals()]).toEqual([what, were[1]!, were[2]!])
    }
    let run = ''
    await tells('a cloud run starts', async () => { run = await aCloudRun(sql(), o, ws, { steps: ['plan:running', 'build:waits'] }) }, 'all')
    await tells('its step ends and the next begins', () => sql()`update work_item_run_steps set state = case step when 'plan' then 'done' else 'running' end, active_since = case step when 'plan' then null else now() end where run_id = ${run}`, 'all')
    await tells('it asks', () => sql()`update work_item_runs set status = 'needs_you' where id = ${run}`, 'all')
    await tells('it ends', () => sql()`update work_item_runs set status = 'finished', finished_at = now() where id = ${run}`, 'all')
    await tells('its pull request is known', () => sql()`update work_item_runs set pr_url = 'https://github.com/a/b/pull/1' where id = ${run}`, 'all')
    let automated = ''
    await tells('an automation runs', async () => { automated = await anAutomationRun(sql(), o, automation) }, 'all')
    await tells('it ends', () => sql()`update automation_runs set status = 'succeeded', finished_at = now() where id = ${automated}`, 'all')
    let recovery = ''
    await tells('a recovery run starts', async () => { recovery = await aRecoveryRun(sql(), o, { areas: ['running', 'waiting'] }) }, 'all')
    await tells('an area is done', () => sql()`update recovery_areas set state = 'done' where run_id = ${recovery} and position = 1`, 'all')
    await tells('it is paused', () => sql()`update recovery_runs set state = 'paused', pause = 'person' where id = ${recovery}`, 'all')
    let job = ''
    await tells('a job of a document starts', async () => { job = await aJob(sql(), o, { spec }) }, 'all')
    await tells('it ends', () => sql()`update agent_jobs set status = 'succeeded', instruction = null, finished_at = now() where id = ${job}`, 'all')
    let messageId = ''
    await tells('a private answer begins', async () => { ({ messageId } = await anAnswer(sql(), o)) }, 'mia')
    await tells('it takes a step', () => aStep(sql(), o, messageId, 1, { kind: 'read' }), 'mia')
    await tells('it ends', () => sql()`update spec_agent_chat_messages set status = 'done', finished_at = now() where id = ${messageId}`, 'mia')
    await tells('the answer of an automation begins', () => anAnswer(sql(), o, { automationRunId: automated }), 'all')
    // nothing of the list changed
    const quiet = [mia.signals(), owner.signals(), viewer.signals()]
    await sql()`update work_item_runs set spent_usd = 1, updated_at = now(), last_event_at = now() where id = ${run}`
    await sql()`update spec_agent_chat_messages set text = 'More', seq = seq + 1 where id = ${messageId}`
    await sql()`update recovery_runs set spent_usd = 1, updated_at = now() where id = ${recovery}`
    await settled()
    expect([mia.signals(), owner.signals(), viewer.signals()]).toEqual(quiet)
    // whoever has no list hears nothing of it, and no page takes it for a change of the project
    expect([part.signals(), guest.signals(), other.signals(), mia.other() - before]).toEqual([0, 0, 0, 0])
    console.log(`[shl4] the slowest signal: ${slowest.toFixed(0)} ms`)
    expect(slowest).toBeLessThan(1_000)
    await Promise.all([mia, owner, viewer, part, guest, other].map((s) => s.close()))
  })
})

describe('time', () => {
  test('10,000 old runs of every kind add less than 40 ms to the home at the 95th percentile', async () => {
    const p = await newProject()
    const o = forMia(p)
    const ws = await aWorkspace(sql(), o)
    const automation = await anAutomation(sql(), o)
    const item = await anItem(sql(), o, 'Runs every day')
    const spec = await aSpec(sql(), { orgId: A, projectId: p })
    const { chatId } = await anAnswer(sql(), o, { status: 'done', at: o.now - 200 * 24 * HOUR, endedAt: o.now - 200 * 24 * HOUR })
    // spread over the last 200 days, none of them within the last two
    await sql()`insert into work_item_runs (id, org_id, project_id, work_item_id, workspace_id, repository_id, requested_by, budget_usd, status, created_at, started_at, updated_at, finished_at)
      select gen_random_uuid(), ${A}, ${p}, ${item.id}, ${ws.workspaceId}, ${ws.repositoryId}, ${P.mia.userId}, 5, 'finished', t, t, t, t from generate_series(1, 10000) n, lateral (select ${new Date(o.now)}::timestamptz - make_interval(mins => 2880 + n * 28) as t) x`
    await sql()`insert into automation_runs (id, org_id, automation_id, trigger_summary, effective_permissions, status, created_at, started_at, finished_at)
      select gen_random_uuid(), ${A}, ${automation}, '{}'::jsonb, '{}'::jsonb, 'succeeded', t, t, t from generate_series(1, 10000) n, lateral (select ${new Date(o.now)}::timestamptz - make_interval(mins => 2880 + n * 28) as t) x`
    await sql()`insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, created_at, finished_at)
      select gen_random_uuid(), ${A}, ${chatId}, 'agent', 'Old', 'done', t, t + interval '2 minutes' from generate_series(1, 10000) n, lateral (select ${new Date(o.now)}::timestamptz - make_interval(mins => 2880 + n * 28) as t) x`
    await sql()`update spec_agent_chats set updated_at = ${new Date(o.now)} where id = ${chatId}`
    await sql()`insert into agent_jobs (id, org_id, project_id, spec_id, document_id, kind, source, requested_by, status, base_versions, max_cost_usd, created_at, started_at, finished_at)
      select gen_random_uuid(), ${A}, ${p}, ${spec.id}, ${spec.documentId}, 'refine', 'person', ${P.mia.userId}, 'succeeded', '[]'::jsonb, 1, t, t, t from generate_series(1, 10000) n, lateral (select ${new Date(o.now)}::timestamptz - make_interval(mins => 2880 + n * 28) as t) x`
    await oneOfEach(sql(), { ...o })
    await sql()`analyze`
    expect((await listOf(P.mia, p)).total).toBe(5)
    // what the home does for the box, which it does beside its other parts: the most that the box can add to it
    const reader = workReader(w.deps, A, { userId: P.mia.userId, role: 'editor', allowed: new Set() })!
    const times: number[] = []
    for (let i = 0; i < 200; i++) {
      const t0 = performance.now()
      const { total } = await homeAgentsAtWork({ db: w.t.db, logger: { warn() {} } }, A, p, reader)
      times.push(performance.now() - t0)
      expect(total).toBe(5)
    }
    times.sort((a, b) => a - b)
    const [median, p95] = [times[100]!, times[189]!]
    console.log(`[shl4] with 40,000 old runs the box takes ${median.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms`)
    expect(p95).toBeLessThan(40)
  }, 300_000)
})

test('the states are in the order of the list', () => {
  expect(AGENT_WORK_STATES).toEqual(['needs_you', 'running', 'waits', 'done', 'failed', 'stopped'])
})
