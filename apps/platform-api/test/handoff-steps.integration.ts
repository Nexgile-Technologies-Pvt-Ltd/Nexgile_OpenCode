/**
 * CWK-2 on PostgreSQL: the six steps of a cloud run that builds a work item, and Ask for a change.
 *
 * Covers: the steps of a new run (and none for a run that only reads, for an old runner, while the switch is off), the second agent's step
 * (CWK-3: with its switch, in an older workspace, said to be done and not), the steps moving
 * one after the other to a pull request with their times, numbers and costs, the plan on the item once, what is said to be done and
 * is not (six ways), a stop and a failure in the middle, reports that come late, twice, for another round, from another workspace or
 * another thread, who sees the costs, a person's stop, a change that begins the second round (the same thread, branch and pull request),
 * its refusals, two people at once, the limits of the organisation, a runner that does not answer or lost the thread, and a run that
 * finished without ever saying how its steps ended.
 * Also a run that waits for its AI model, and Try now.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CloudRunStep, CloudRunStepName } from '@nexgile/platform-client'
import { RunnerCallError } from '../src/modules/runners/call-runner.ts'
import { DISPATCH_JOB, RESYNC_EVERY_MS, RESYNC_JOB, ROOM_JOB, WAITING_JOB, WATCHDOG_JOB } from '../src/handoff/service.ts'
import type { RunRow } from '../src/handoff/store.ts'
import { WAITING_MAX_MS } from '../src/handoff/stories.ts'
import { TRY_NOW_WORDS } from '../src/handoff/try-now.ts'
import { ENGINE_WS, handoffWorld, RUNNER_PROJECT, type HandoffWorld, type StepsEvent } from './helpers/handoff-world.ts'
import type { Person } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

let h: HandoffWorld
beforeAll(async () => {
  h = await handoffWorld('stp')
}, 120_000)
afterAll(async () => {
  await h?.close()
}, 60_000)
afterEach(async () => {
  Object.assign(h.flags, { 'specs.run_in_cloud': true, 'specs.contracts': true, 'specs.run_steps': true, 'specs.run_check': true, 'specs.knowledge': true })
  Object.assign(h.config, { activePerOrg: 1000, orgDailyBudgetUsd: 1_000_000 })
  h.answer.start = null
  await h.w.t.admin`update work_item_runs set status = 'stopped', finished_at = now(), held_by = null where org_id = ${h.A} and status in ('queued', 'starting', 'running', 'needs_you')`
})

type Told = StepsEvent['steps'][number]
const at = (ms: number) => new Date(h.w.clock.now + ms).toISOString()
const step = (name: CloudRunStepName, state: Told['state'], o: Partial<Told> = {}): Told => ({ step: name, state, seconds: 0, costUsd: 0, ...o })
const total = (steps: Told[]) => Math.round(steps.reduce((sum, s) => sum + s.costUsd, 0) * 10_000) / 10_000
const tell = (run: RunRow, steps: Told[], o: Partial<StepsEvent> = {}) => h.steps(run, { steps, spentUsd: total(steps), ...o })
const shown = async (id: string, who = h.P.dana): Promise<CloudRunStep[]> => {
  const res = await h.get(who, id)
  expect(res.status, res.text).toBe(200)
  return res.body.run.steps
}
const states = (steps: CloudRunStep[], round = 1) => Object.fromEntries(steps.filter((s) => s.round === round).map((s) => [s.step, s.state]))
const of = (steps: CloudRunStep[], name: CloudRunStepName, round = 1) => steps.find((s) => s.step === name && s.round === round)!
const rowsOf = async (id: string) => (await h.w.t.admin`select count(*)::int as n from work_item_run_steps where run_id = ${id}`)[0]!.n as number

const READ = { readers: 2, requirements: 1, designs: 1, meetings: 1, filesRead: 38 }
const DONE: Told[] = [
  step('plan', 'done', { startedAt: at0(0), endedAt: at0(240), seconds: 240, costUsd: 0.4, summary: 'The returns page needs a form and a mail.', numbers: READ }),
  step('build', 'done', { startedAt: at0(240), endedAt: at0(1500), seconds: 1260, costUsd: 1.5, summary: 'A form on the order, and the mail.', numbers: { files: 6, added: 200, removed: 12 } }),
  step('tests', 'done', { startedAt: at0(1500), endedAt: at0(1860), seconds: 360, costUsd: 0.6, numbers: { passed: 22, failed: 0, total: 22, newTests: 5 } }),
  step('pull_request', 'done', { startedAt: at0(1860), endedAt: at0(1900), seconds: 40, costUsd: 0.1 }),
]
function at0(seconds: number): string {
  return new Date(Date.UTC(2026, 11, 28, 9, 0, 0) + seconds * 1000).toISOString()
}

/** A run that finished with pull request `n`. */
async function finished(n: number, body: Record<string, unknown> = {}, who = h.P.dana): Promise<{ run: RunRow; key: string; id: string }> {
  const { key, id } = await h.newItem()
  const run = await h.running(who, key, body)
  await h.event(run, { state: 'working' })
  await h.event(run, { state: 'finished', pr: h.pr(n), summary: 'Done.', spentUsd: 2.6 })
  await tell(run, DONE)
  return { run: await h.row(run.id), key, id }
}

describe('the steps of a new run', () => {
  test('a run that builds has six, all waiting; the one that does not exist here yet says so; the runner is asked for them', async () => {
    const { key } = await h.newItem()
    const res = await h.create(h.P.dana, key)
    expect(res.status, res.text).toBe(202)
    const { id, steps, round, changes, mayAskForChange } = res.body.run
    expect([round, changes, mayAskForChange]).toEqual([1, [], false])
    expect((steps as CloudRunStep[]).map((s) => [s.step, s.state, s.reason])).toEqual([
      ['plan', 'waits', null],
      ['build', 'waits', null],
      ['check', 'waits', null],
      ['tests', 'waits', null],
      ['try', 'waits', null],
      ['pull_request', 'waits', null],
    ])
    await h.jobs(DISPATCH_JOB, id)
    expect(h.starts.at(-1)).toMatchObject({ steps: true, check: true })
    expect(h.starts.at(-1)!.change).toBeUndefined()
    expect(await rowsOf(id)).toBe(6)
  })

  test('a run that opens no pull request says that; one that only reads and one while the switch is off have none', async () => {
    const without = await h.running(h.P.dana, (await h.newItem()).key, { openPullRequest: false })
    expect(of(await shown(without.id), 'pull_request')).toMatchObject({ state: 'not_possible', reason: 'not_wanted' })
    await tell(without, [step('pull_request', 'done')])
    expect(of(await shown(without.id), 'pull_request')).toMatchObject({ state: 'not_possible', reason: 'not_wanted' })

    const reads = await h.running(h.P.dana, (await h.newItem()).key, { mode: 'chat' })
    expect([await shown(reads.id), h.starts.at(-1)!.steps]).toEqual([[], undefined])

    h.flags['specs.run_steps'] = false
    const off = await h.running(h.P.dana, (await h.newItem()).key)
    expect([await shown(off.id), h.starts.at(-1)!.steps]).toEqual([[], undefined])
    expect(await rowsOf(off.id)).toBe(0)
  })

  test('a runner from before the steps: its run is shown as runs were before', async () => {
    h.answer.start = () => ({ ok: true, projectId: 'p', threadId: 'thread-old', branch: 'b' })
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    expect(run.status).toBe('running')
    expect(await shown(run.id)).toEqual([])
    await tell({ ...run, threadId: 'thread-old' }, DONE)
    expect(await rowsOf(run.id)).toBe(0)
    expect(h.w.lines.some((l) => l.includes('handoff.steps_ignored') && l.includes('no_steps'))).toBe(true)
  })

  test('the second agent has a switch of its own: off, there is no such step and the workspace is not asked for it', async () => {
    h.flags['specs.run_check'] = false
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    expect(of(await shown(run.id), 'check')).toMatchObject({ state: 'not_possible', reason: 'not_set_up' })
    expect([h.starts.at(-1)!.steps, h.starts.at(-1)!.check]).toEqual([true, undefined])
    // a workspace that checks all the same does not bring the step back
    await tell(run, [DONE[0]!, DONE[1]!, step('check', 'done', { numbers: { rounds: 1, findings: 0, left: 0 } })])
    expect(of(await shown(run.id), 'check')).toMatchObject({ state: 'not_possible', reason: 'not_set_up' })
    // it is asked for again by the next round, once the switch is back on
    await h.event(run, { state: 'finished', pr: h.pr(305) })
    h.flags['specs.run_check'] = true
    await h.change(h.P.dana, run.id, 'Name the order')
    await h.jobs(DISPATCH_JOB, run.id)
    expect(h.starts.at(-1)).toMatchObject({ steps: true, check: true, change: { round: 2 } })
    expect(of(await shown(run.id), 'check', 2)).toMatchObject({ state: 'waits', reason: null })
  })

  test('a workspace whose program has no second agent: its step is none of the run\'s, and nothing waits for ever', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    expect(of(await shown(run.id), 'check').state).toBe('waits')
    await h.event(run, { state: 'working' })
    await tell(run, [step('plan', 'running', { activeSince: at(0) }), step('build', 'waits'), step('tests', 'waits'), step('pull_request', 'waits')])
    expect(of(await shown(run.id), 'check')).toMatchObject({ state: 'not_possible', reason: 'not_set_up', endedAt: null })
  })

  test('the switch off hides the steps of runs that have them, and brings them back', async () => {
    const { run } = await finished(301)
    expect((await shown(run.id)).length).toBe(6)
    h.flags['specs.run_steps'] = false
    const res = await h.get(h.P.dana, run.id)
    expect([res.body.run.steps, res.body.run.changes, res.body.run.mayAskForChange]).toEqual([[], [], false])
    h.flags['specs.run_steps'] = true
    expect((await shown(run.id)).length).toBe(6)
  })
})

describe('a run whose AI model does not answer', () => {
  const REFUSED = 'Too many requests. Try again in an hour.'
  const said = async (id: string) => {
    const { run } = (await h.get(h.P.dana, id)).body
    return [run.status, run.errorCode, run.errorMessage]
  }
  test('says why it waits, and goes on without a word of it', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working', stopReason: 'ai_limit', summary: REFUSED })
    expect(await said(run.id)).toEqual(['running', 'ai_limit', REFUSED])
    await h.event(run, { state: 'working', stopReason: 'ai_failed' })
    expect(await said(run.id)).toEqual(['running', 'ai_failed', null])
    await h.event(run, { state: 'working', spentUsd: 0.4 })
    expect(await said(run.id)).toEqual(['running', null, null])
    await h.event(run, { state: 'working', stopReason: 'ai_limit', summary: REFUSED })
    await h.event(run, { state: 'finished', pr: h.pr(311), summary: 'Done.' })
    expect(await said(run.id)).toEqual(['finished', null, null])
  })
  test('the reason of its end takes the place of why it waited', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working', stopReason: 'ai_failed', summary: REFUSED })
    await h.event(run, { state: 'failed', summary: 'Payment required.' })
    const [status, code, message] = await said(run.id)
    expect([status, message]).toEqual(['failed', 'Payment required.'])
    expect(code).not.toBe('ai_failed')
    // what comes late from the thread changes nothing about the end
    await h.event(run, { state: 'working', stopReason: 'ai_limit', summary: REFUSED })
    expect((await said(run.id)).slice(1)).toEqual([code, message])
  })
  test('the last report of a runner from before is no reason, and neither is one that nobody knows', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working', summary: 'I look at the shelf now.' })
    expect(await said(run.id)).toEqual(['running', null, null])
    await h.event(run, { state: 'working', stopReason: 'reason_of_next_year', summary: 'Something.' })
    expect(await said(run.id)).toEqual(['running', null, null])
  })
  test('a key in the words of the provider is hidden', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    const key = `sk-ant-${'api03-'}${'aB3dE5gH7jK9'.repeat(8)}`
    await h.event(run, { state: 'working', stopReason: 'ai_failed', summary: `Invalid key ${key}` })
    const [, code, message] = await said(run.id)
    expect(code).toBe('ai_failed')
    expect(message).toContain('Invalid key')
    expect(message).not.toContain(key)
  })

  const told = (runId: string) => h.runner.calls.filter((c) => c.channel === 'threads:sendToThread' && c.args[2] === runId)
  const mayTryNow = async (who: Person, runId: string) => (await h.get(who, runId)).body.run?.mayTryNow

  test('Try now tells its thread to go on, for whoever may change the item and work in the workspace; nothing of the run is written', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working' })
    expect(await mayTryNow(h.P.dana, run.id)).toBe(false)
    await h.event(run, { state: 'working', stopReason: 'ai_failed', summary: 'Payment required.' })
    expect(await mayTryNow(h.P.dana, run.id)).toBe(true)
    const before = await h.row(run.id)
    const answer = await h.tryNow(h.P.dana, run.id)
    expect([answer.status, answer.body.run.id, answer.body.run.errorCode]).toEqual([200, run.id, 'ai_failed'])
    expect(told(run.threadId!)).toEqual([expect.objectContaining({ args: [ENGINE_WS, RUNNER_PROJECT, run.threadId, TRY_NOW_WORDS], actingFor: { userId: h.P.dana.userId }, wake: false, target: { orgId: h.A, workspaceId: run.workspaceId } })])
    expect(await h.row(run.id)).toEqual(before)
    // it goes on: its next report says so, and nobody can press again
    await h.event(run, { state: 'working', spentUsd: 0.4 })
    expect([await said(run.id), await mayTryNow(h.P.dana, run.id)]).toEqual([['running', null, null], false])
    expect((await h.tryNow(h.P.dana, run.id)).status).toBe(200)
    await h.event(run, { state: 'finished', pr: h.pr(312), summary: 'Done.' })
    expect((await h.tryNow(h.P.dana, run.id)).body.run.status).toBe('finished')
    expect(told(run.threadId!)).toHaveLength(1)
  })

  test('nobody else: an editor without the workspace, a viewer of it, a Viewer of the project, another organisation, and a run that is not there', async () => {
    const own = await h.running(h.P.dana, (await h.newItem()).key)
    const shared = await h.running(h.P.dana, (await h.newItem()).key, { workspaceId: h.WS.shared })
    for (const run of [own, shared]) await h.event(run, { state: 'working', stopReason: 'ai_limit', summary: REFUSED })
    for (const run of [own, shared]) for (const who of [h.P.ravi, h.P.viewer]) expect(await mayTryNow(who, run.id)).toBe(false)
    expect((await h.tryNow(h.P.ravi, own.id)).body.error).toMatchObject({ code: 'forbidden', details: { workspaceRole: null } })
    expect((await h.tryNow(h.P.ravi, shared.id)).body.error).toMatchObject({ code: 'forbidden', details: { workspaceRole: 'viewer' } })
    expect((await h.tryNow(h.P.viewer, own.id)).status).toBe(403)
    expect((await h.tryNow(h.P.outsider, own.id)).status).toBe(404)
    expect((await h.tryNow(h.P.dana, Bun.randomUUIDv7())).status).toBe(404)
    expect([...told(own.threadId!), ...told(shared.threadId!)]).toEqual([])
  })

  test('a workspace that does not answer, or an older one that does not know the call: the answer says so, and the run waits as before', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working', stopReason: 'ai_limit', summary: REFUSED })
    for (const failure of [new RunnerCallError('workspace_unavailable', 'It is stopped.'), new RunnerCallError('refused', 'Not here.', 'NOT_OFFERED_IN_CLOUD'), new RunnerCallError('runner_error', 'Thread not found')]) {
      h.runner.onCall('threads:sendToThread', () => { throw failure })
      const { status, body } = await h.tryNow(h.P.dana, run.id)
      expect([status, body.error.code, body.error.details]).toEqual([503, 'unavailable', { reason: failure.reason }])
      expect(await said(run.id)).toEqual(['running', 'ai_limit', REFUSED])
      expect(await mayTryNow(h.P.dana, run.id)).toBe(true)
    }
    h.runner.onCall('threads:sendToThread', () => 'resumed')
    expect((await h.tryNow(h.P.dana, run.id)).status).toBe(200)
  })
})

describe('the steps go on', () => {
  test('one after the other up to the pull request: times, numbers, summaries; what they cost is what the run spent; the plan is on the item once', async () => {
    const { key } = await h.newItem()
    const run = await h.running(h.P.dana, key)
    await h.event(run, { state: 'working', spentUsd: 0 })
    await tell(run, [step('plan', 'running', { startedAt: at(0), activeSince: at(0) })])
    expect(states(await shown(run.id))).toEqual({ plan: 'running', build: 'waits', check: 'not_possible', tests: 'waits', try: 'not_possible', pull_request: 'waits' })
    expect(of(await shown(run.id), 'plan')).toMatchObject({ startedAt: at(0), activeSince: at(0), endedAt: null, seconds: 0 })
    const plan = '1. A form on the order\n2. A mail to the customer'
    await tell(run, [DONE[0]!, step('build', 'running', { startedAt: at0(240), activeSince: at0(240) })], { plan })
    await tell(run, [DONE[0]!, step('build', 'running', { startedAt: at0(240), activeSince: at0(240), numbers: { files: 2, added: 10, removed: 0 }, costUsd: 0.2 })], { plan })
    expect(of(await shown(run.id), 'build')).toMatchObject({ state: 'running', numbers: { files: 2, added: 10, removed: 0 }, costUsd: 0.2 })
    const plans = (await h.comments(key)).filter((x) => x.body.includes('A form on the order'))
    expect(plans).toHaveLength(1)
    expect(plans[0]).toMatchObject({ source: 'agent', body: `**Plan of the cloud run**\n\n${plan}` })
    await tell(run, [DONE[0]!, DONE[1]!, step('tests', 'running', { startedAt: at0(1500), activeSince: at0(1500), numbers: { passed: 14, failed: 8, total: 22 } })])
    expect(of(await shown(run.id), 'tests')).toMatchObject({ state: 'running', numbers: { passed: 14, failed: 8, total: 22 } })

    // the pull request's step is said to be done a moment before the run hears of the pull request
    await tell(run, DONE)
    expect(of(await shown(run.id), 'pull_request')).toMatchObject({ state: 'running', reason: 'awaits_pull_request' })
    await h.event(run, { state: 'finished', pr: h.pr(302), summary: 'Done.', spentUsd: 2.6 })
    const res = await h.get(h.P.dana, run.id)
    const steps = res.body.run.steps as CloudRunStep[]
    expect(states(steps)).toEqual({ plan: 'done', build: 'done', check: 'not_possible', tests: 'done', try: 'not_possible', pull_request: 'done' })
    expect(of(steps, 'build')).toEqual({ round: 1, step: 'build', state: 'done', reason: null, startedAt: at0(240), endedAt: at0(1500), activeSince: null, seconds: 1260, summary: 'A form on the order, and the mail.', numbers: { files: 6, added: 200, removed: 12 }, costUsd: 1.5, models: [] })
    expect(of(steps, 'plan').numbers).toEqual(READ)
    expect(Math.round(steps.reduce((sum, s) => sum + s.costUsd!, 0) * 10_000) / 10_000).toBe(res.body.run.spentUsd)
    expect(res.body.run.spentUsd).toBe(2.6)
    expect((await h.item(key)).status).toBe('in_review')
  })

  test('the second agent finds something, it is fixed, and nothing is left; what it cost and found is on its step', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working' })
    const waits = [step('tests', 'waits'), step('pull_request', 'waits')]
    await tell(run, [DONE[0]!, DONE[1]!, step('check', 'running', { startedAt: at0(1500), activeSince: at0(1500), costUsd: 0.1 }), ...waits])
    expect(of(await shown(run.id), 'check')).toMatchObject({ state: 'running', activeSince: at0(1500) })
    // it goes back: the build is at work again, and the step waits with what it found
    await tell(run, [DONE[0]!, step('build', 'running', { activeSince: at0(1560) }), step('check', 'waits', { startedAt: at0(1500), seconds: 60, costUsd: 0.2, numbers: { rounds: 1, findings: 1, left: 1 } }), ...waits])
    expect(of(await shown(run.id), 'check')).toMatchObject({ state: 'waits', seconds: 60, numbers: { rounds: 1, findings: 1, left: 1 } })
    const summary = 'Found that a failed merge emptied the basket. The builder fixed it, then nothing was found.'
    await tell(run, [DONE[0]!, DONE[1]!, step('check', 'done', { startedAt: at0(1500), endedAt: at0(1700), seconds: 110, costUsd: 0.3, summary, numbers: { rounds: 2, findings: 1, left: 0, files: 6, filesRead: 6 } }), ...waits])
    expect(of(await shown(run.id), 'check')).toMatchObject({ state: 'done', reason: null, seconds: 110, costUsd: 0.3, summary, numbers: { rounds: 2, findings: 1, left: 0, files: 6, filesRead: 6 } })
  })

  test('what the second agent could not do or left is said, each with its reason', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working' })
    const cases: Array<[Told, CloudRunStep['state'], CloudRunStep['reason']]> = [
      [step('check', 'not_possible', { reason: 'not_checked' }), 'not_possible', 'not_checked'],
      [step('check', 'not_possible', { reason: 'check_budget' }), 'not_possible', 'check_budget'],
      [step('check', 'failed', { reason: 'findings_left', numbers: { rounds: 3, findings: 4, left: 2 } }), 'failed', 'findings_left'],
      [step('check', 'not_possible', { reason: 'check_outdated', numbers: { rounds: 3, findings: 4, left: 0 } }), 'not_possible', 'check_outdated'],
    ]
    for (const [told, state, reason] of cases) {
      await tell(run, [DONE[0]!, DONE[1]!, told])
      expect(of(await shown(run.id), 'check')).toMatchObject({ state, reason })
    }
  })

  test('a step that cannot be done says why, and the run goes on', async () => {
    const { key } = await h.newItem()
    const run = await h.running(h.P.dana, key)
    await h.event(run, { state: 'working' })
    await tell(run, [DONE[0]!, DONE[1]!, step('tests', 'not_possible', { reason: 'no_tests', summary: 'The project has no tests.' }), step('pull_request', 'running', { activeSince: at0(1500), startedAt: at0(1500) })])
    expect(of(await shown(run.id), 'tests')).toMatchObject({ state: 'not_possible', reason: 'no_tests', summary: 'The project has no tests.' })
    expect((await h.row(run.id)).status).toBe('running')
    await h.event(run, { state: 'finished', pr: h.pr(303) })
    await tell(run, [DONE[0]!, DONE[1]!, step('tests', 'not_possible', { reason: 'no_tests' }), DONE[3]!])
    expect(states(await shown(run.id))).toMatchObject({ tests: 'not_possible', pull_request: 'done' })
    // what was said before stays when a later report has no words
    expect(of(await shown(run.id), 'tests').summary).toBe('The project has no tests.')
  })

  test('eight steps that are said to be done and are not: none is taken as done', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working' })
    const cases: Array<[string, Told, CloudRunStep['state'], CloudRunStep['reason']]> = [
      ['no reader answered', step('plan', 'done', { numbers: { readers: 1 } }), 'not_possible', 'no_plan'],
      ['no file was changed', step('build', 'done', { numbers: { files: 0 }, summary: 'All built.' }), 'not_possible', 'nothing_changed'],
      ['nobody checked it', step('check', 'done', { summary: 'It is all right.' }), 'not_possible', 'not_checked'],
      ['a finding that stops is left', step('check', 'done', { numbers: { rounds: 3, findings: 2, left: 1 } }), 'failed', 'findings_left'],
      ['no test ran', step('tests', 'done', { summary: 'All tests pass.' }), 'not_possible', 'no_tests'],
      ['a test failed', step('tests', 'done', { numbers: { passed: 21, failed: 1, total: 22 } }), 'failed', 'tests_failed'],
      ['every test was skipped', step('tests', 'done', { numbers: { passed: 0, failed: 0, skipped: 22, total: 22 } }), 'failed', 'tests_failed'],
      ['there is no pull request', step('pull_request', 'done'), 'running', 'awaits_pull_request'],
    ]
    for (const [what, told, state, reason] of cases) {
      await tell(run, [told, ...(told.step === 'check' ? [] : [step('check', 'waits')])])
      expect([what, of(await shown(run.id), told.step).state, of(await shown(run.id), told.step).reason]).toEqual([what, state, reason])
    }
    expect((await shown(run.id)).filter((s) => s.state === 'done')).toEqual([])
    // a minute after it finished without one, the pull request's step says so
    await h.event(run, { state: 'finished', summary: 'Pull request 9 is open.' })
    await h.jobs(RESYNC_JOB, run.id)
    expect(of(await shown(run.id), 'pull_request')).toMatchObject({ state: 'failed', reason: 'no_pull_request' })
  })

  test('texts with a secret in them are masked, and long ones cut; a plan the item refuses is not tried again', async () => {
    const { key } = await h.newItem()
    const run = await h.running(h.P.dana, key)
    const secret = ['AKIA', 'Z', 'Q7', 'X'.repeat(13)].join('')
    await tell(run, [step('plan', 'done', { numbers: READ, summary: `Uses ${secret} in\n\nthe form` }), step('build', 'running', { summary: 'x'.repeat(300) })], { plan: `Set ${secret} in the environment.` })
    const steps = await shown(run.id)
    expect(of(steps, 'plan').summary).toStartWith('Uses ')
    expect(of(steps, 'plan').summary).toEndWith(' in the form')
    expect(JSON.stringify([steps, await h.comments(key)])).not.toContain(secret)
    expect((await h.comments(key)).filter((x) => x.body.startsWith('**Plan'))).toHaveLength(1)
    expect(h.w.lines.join('\n')).not.toContain('in the environment')
  })

  test('a report of another workspace, another thread, another round, an older one and an unknown run change nothing', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await tell(run, [step('plan', 'running', { activeSince: at(0), startedAt: at(0) })], { at: at(60_000) })
    await h.steps(run, { steps: DONE, spentUsd: 9 }, h.WS.ravi)
    await tell({ ...run, threadId: 'thread-other' }, DONE)
    await tell(run, DONE, { round: 2 })
    await tell(run, DONE, { at: at(30_000) })
    await tell({ ...run, id: Bun.randomUUIDv7() }, DONE)
    expect(states(await shown(run.id))).toMatchObject({ plan: 'running', build: 'waits', tests: 'waits', pull_request: 'waits' })
    expect((await h.row(run.id)).spentUsd).toBe(0)
    const ignored = h.w.lines.filter((l) => l.includes('handoff.steps_ignored'))
    for (const reason of ['wrong_workspace', 'unknown_run', 'duplicate']) expect([reason, ignored.some((l) => l.includes(reason))]).toEqual([reason, true])
    expect(h.w.deps.metrics.registry.render()).toMatch(/handoff_step_events_total\{result="wrong_workspace"\} [1-9]/)
  })
})

describe('a run that ends in the middle', () => {
  test('Stop ends the step at work; what was done stays, what waits stays; a later report only brings what it cost', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working' })
    const since = at(-90_000)
    await tell(run, [DONE[0]!, step('build', 'running', { startedAt: since, activeSince: since, costUsd: 0.5 })])
    const res = await h.app().call(h.P.dana, 'POST', `/api/v1/orgs/${h.A}/cloud-runs/${run.id}/stop`)
    expect(res.status, res.text).toBe(200)
    expect(res.body.run).toMatchObject({ status: 'stopped', branch: run.branch })
    const steps = res.body.run.steps as CloudRunStep[]
    expect(states(steps)).toMatchObject({ plan: 'done', build: 'stopped', tests: 'waits', pull_request: 'waits' })
    expect(of(steps, 'build')).toMatchObject({ activeSince: null, seconds: 90 })
    expect(h.runner.calls.some((x) => x.kind === 'call' && x.channel === 'threads:stopThread' && x.args[2] === run.threadId)).toBe(true)
    await tell(run, [DONE[0]!, step('build', 'done', { numbers: { files: 3 }, costUsd: 0.9 }), step('tests', 'running')])
    const after = await shown(run.id)
    expect(states(after)).toMatchObject({ build: 'stopped', tests: 'waits' })
    expect(of(after, 'build')).toMatchObject({ costUsd: 0.9, numbers: { files: 3 }, seconds: 90 })
    expect((await h.row(run.id)).spentUsd).toBe(1.3)
  })

  test('the budget used up in the middle of Build: the step is stopped; a failed thread: it is failed', async () => {
    const poor = await h.running(h.P.dana, (await h.newItem()).key)
    await tell(poor, [DONE[0]!, step('build', 'running', { activeSince: at(-1000) })])
    await h.event(poor, { state: 'stopped', stopReason: 'cost_limit' })
    expect((await h.get(h.P.dana, poor.id)).body.run).toMatchObject({ status: 'stopped', errorCode: 'budget_reached' })
    expect(states(await shown(poor.id))).toMatchObject({ plan: 'done', build: 'stopped', tests: 'waits' })
    const broken = await h.running(h.P.dana, (await h.newItem()).key)
    await tell(broken, [DONE[0]!, DONE[1]!, step('tests', 'running', { activeSince: at(-1000) })])
    await h.event(broken, { state: 'failed', summary: 'The model did not answer.' })
    expect(states(await shown(broken.id))).toMatchObject({ build: 'done', tests: 'failed', pull_request: 'waits' })
  })

  test('its machine went away in Tests and came back: the run is active again, and so is the step', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working' })
    await tell(run, [DONE[0]!, DONE[1]!, step('tests', 'running', { activeSince: at(-1000) })])
    await h.event(run, { state: 'stopped', stopReason: 'app_closed' })
    expect(states(await shown(run.id))).toMatchObject({ tests: 'stopped' })
    await h.event(run, { state: 'working' })
    await tell(run, [DONE[0]!, DONE[1]!, step('tests', 'running', { activeSince: at(0), seconds: 1 })])
    expect(states(await shown(run.id))).toMatchObject({ tests: 'running' })
    expect((await h.row(run.id)).status).toBe('running')
  })

  test('a finished run whose workspace never said how its steps ended does not show one at work for ever', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working' })
    await tell(run, [DONE[0]!, step('build', 'running', { startedAt: at(-60_000), activeSince: at(-60_000) })])
    await h.event(run, { state: 'finished', pr: h.pr(304) })
    expect(states(await shown(run.id))).toMatchObject({ build: 'running' })
    h.w.clock.now += 91_000
    const build = of(await shown(run.id), 'build')
    expect(build).toMatchObject({ state: 'stopped', activeSince: null, seconds: 60 })
    expect(build.endedAt).not.toBeNull()
  })
})

describe('a workspace that is quiet is asked again', () => {
  const asked = (run: RunRow, runSteps: unknown) => h.runner.onCall('threads:getProject', () => ({
    threads: [
      { id: 'thread-of-another-run', runSteps: { round: 1, spentUsd: 9, steps: [{ step: 'plan', state: 'done', ms: 1, costUsd: 9 }] } },
      { id: run.threadId, workItem: { id: run.workItemId, key: 'S-1', url: 'https://x.test', runId: run.id }, running: true, sessionId: 's1', budget: { spentUsd: 0.75 }, runSteps },
    ],
  }))
  const quiet = async (run: RunRow) => {
    h.w.clock.now += RESYNC_EVERY_MS + 1000
    return h.jobs(RESYNC_JOB, run.id)
  }

  test('the steps that no report brought are there after that, once', async () => {
    const { key } = await h.newItem()
    const run = await h.running(h.P.dana, key)
    await h.event(run, { state: 'working' })
    asked(run, {
      round: 1,
      spentUsd: 0.75,
      plan: 'A form on the order',
      steps: [
        { step: 'plan', state: 'done', startedAt: at0(0), endedAt: at0(240), ms: 240_000, costUsd: 0.4, summary: 'A form and a mail.', numbers: READ },
        { step: 'build', state: 'running', startedAt: at0(240), activeSince: at0(240), ms: 0, costUsd: 0.35 },
        { step: 'tests', state: 'waits', ms: 0, costUsd: 0 },
        { step: 'pull_request', state: 'waits', ms: 0, costUsd: 0 },
      ],
    })
    expect(await quiet(run)).toContain(null)
    const steps = await shown(run.id)
    expect(states(steps)).toMatchObject({ plan: 'done', build: 'running', tests: 'waits' })
    expect(of(steps, 'plan')).toMatchObject({ summary: 'A form and a mail.', numbers: READ, seconds: 240, costUsd: 0.4 })
    await quiet(run)
    expect((await h.comments(key)).filter((x) => x.body.includes('A form on the order'))).toHaveLength(1)
  })

  test('steps that cannot be read, or none, change nothing, and the run itself is read', async () => {
    const run = await h.running(h.P.dana, (await h.newItem()).key)
    await h.event(run, { state: 'working' })
    await tell(run, [DONE[0]!])
    for (const runSteps of [undefined, { round: 'x' }, { round: 1, steps: [], spentUsd: 1 }, { round: 1, steps: [{ step: 'deploy', state: 'done', ms: 0, costUsd: 0 }], spentUsd: 1 }]) {
      asked(run, runSteps)
      expect((await quiet(run)).filter(Boolean)).toEqual([])
      expect(states(await shown(run.id))).toMatchObject({ plan: 'done', build: 'waits' })
    }
    expect((await h.row(run.id)).spentUsd).toBe(0.75)
  })
})

describe('what was said in the meetings goes to the agents that read first', () => {
  const file = async (name: string, o: { recording?: 'written' | 'waits'; text?: string | null; project?: string | null; set?: string; status?: string } = {}) => {
    const id = Bun.randomUUIDv7()
    const project = o.project === undefined ? h.projectId : o.project
    const day = new Date(Date.UTC(2026, 11, 3))
    await h.w.t.admin`insert into knowledge_files (id, org_id, project_id, name, kind, current_version, status, created_by, created_at) values (${id}, ${h.A}, ${project}, ${name}, 'file', 1, ${o.status ?? 'ready'}, ${h.P.owner.userId}, ${day})`
    const object = Bun.randomUUIDv7()
    await h.w.t.admin`
      insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, state, created_by, ready_at)
      values (${object}, ${h.A}, 'knowledge', 'objects', ${`${h.A}/knowledge/${object}`}, ${`knowledge_file:${id}`}, ${name}, 'text/vtt', 1, 'ready', ${h.P.owner.userId}, now())`
    await h.w.t.admin`insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256, uploaded_by) values (${h.A}, ${id}, 1, ${object}, 'text/vtt', 1, ${'0'.repeat(64)}, ${h.P.owner.userId})`
    const text = o.text === undefined ? `What was said in ${name}` : (o.text ?? '')
    for (let part = 0; part * 3000 < text.length; part++)
      await h.w.t.admin`insert into knowledge_chunks (org_id, file_id, version, project_id, ordinal, heading_path, heading_text, text) values (${h.A}, ${id}, 1, ${project}, ${part}, '{}', '', ${text.slice(part * 3000, (part + 1) * 3000)})`
    if (o.recording) await h.w.t.admin`insert into knowledge_recordings (org_id, file_id, version, content_type, size_bytes, finished_at) values (${h.A}, ${id}, 1, 'audio/mpeg', 1, ${o.recording === 'written' ? day : null})`
    if (o.set) await h.w.t.admin.unsafe(`update knowledge_files set ${o.set} where id = '${id}'`)
    return id
  }
  const link = (id: string, type: 'work_item' | 'document', target: string) => h.w.t.admin`insert into knowledge_links (id, org_id, file_id, target_type, target_id) values (${Bun.randomUUIDv7()}, ${h.A}, ${id}, ${type}, ${target})`
  const document = async () => (await h.w.t.admin`select id from spec_documents where spec_id = ${h.specId} and kind = 'requirements'`)[0]!.id as string
  const source = async (id: string, o: { waits?: boolean; removed?: boolean } = {}) => h.w.t.admin`
    insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, file_id, file_version, source, created_at, activated_at, removed_at)
    values (${Bun.randomUUIDv7()}, ${h.A}, ${h.projectId}, ${await document()}, '1.1', 'x', 'knowledge', ${id}, 1, 'person', now(), ${o.waits ? null : new Date()}, ${o.removed ? new Date() : null})`
  const sent = async (key: string, who = h.P.dana, body: Record<string, unknown> = {}) => {
    await h.running(who, key, body)
    return h.starts.at(-1)!.input!
  }

  test('those the item and the spec’s requirements come from, in that order, as text; nothing that is no meeting', async () => {
    const { key, id } = await h.newItem({ spec: true })
    await link(await file('Kick-off.vtt', { text: 'Olivia: we keep it for a week.' }), 'work_item', id)
    await link(await file('Notes.docx'), 'work_item', id)
    await link(await file('Not written down.mp3', { recording: 'waits', text: null }), 'work_item', id)
    await link(await file('Empty.srt', { text: null }), 'work_item', id)
    await link(await file('Brand guide.mp3', { recording: 'written' }), 'document', await document())
    await source(await file('Decision.mp3', { recording: 'written', text: 'Adam: two people approve it. password: hunter2hunter2' }))
    await source(await file('Proposed.vtt'), { waits: true })
    await source(await file('Taken away.vtt'), { removed: true })
    const input = await sent(key)
    expect(input.meetings!.map((m) => [m.title, m.date])).toEqual([['Kick-off.vtt', 'added 2026-12-03'], ['Decision.mp3', 'added 2026-12-03'], ['Brand guide.mp3', 'added 2026-12-03']])
    expect(input.meetings![0]!.markdown).toContain('we keep it for a week')
    expect(input.meetings![1]!.markdown).toContain('two people approve it')
    expect(input.meetingsLeftOut).toBeUndefined()

    // an item without the spec has none of the spec's; without the steps, or the knowledge switched off, nothing is read
    expect((await sent((await h.newItem()).key)).meetings).toBeUndefined()
    expect((await sent((await h.newItem({ spec: true })).key, h.P.dana, { mode: 'chat' })).meetings).toBeUndefined()
    h.flags['specs.knowledge'] = false
    expect((await sent((await h.newItem({ spec: true })).key)).meetings).toBeUndefined()
  })

  test('what others of the workspace may not read, what a model may not get and what does not count stays here', async () => {
    const { key, id } = await h.newItem()
    const label = Bun.randomUUIDv7()
    await h.w.t.admin`insert into knowledge_labels (id, org_id, name, origin, rule, position, asks) values (${label}, ${h.A}, 'Confidential', 'own', 'search_only', 1, true)`
    const other = await h.otherProject()
    const good = await file('Good.vtt')
    for (const file_ of [
      await file('Of some people.vtt', { set: "access_state = 'unknown', access_reason = 'not_read_yet'" }),
      await file('Confidential.vtt', { set: `label_id = '${label}'` }),
      await file('Withdrawn.vtt', { set: "source_state = 'withdrawn', withdrawn_at = now(), withdrawn_reason = 'archived'" }),
      await file('Replaced.vtt', { set: `superseded_by = '${good}', superseded_at = now()` }),
      await file('Of another project.vtt', { project: other }),
      await file('Being read.vtt', { status: 'processing' }),
      good,
      await file('Of the organisation.vtt', { project: null }),
    ]) await link(file_, 'work_item', id)
    expect((await sent(key)).meetings!.map((m) => m.title)).toEqual(['Good.vtt', 'Of the organisation.vtt'])
  })

  test('five go, the first ones; the others are named; a very long one is cut and says so', async () => {
    const { key, id } = await h.newItem()
    for (let n = 1; n <= 7; n++) await link(await file(`Meeting ${n}.vtt`, n === 1 ? { text: Array.from({ length: 12_000 }, (_, i) => `w${i} `).join('') } : {}), 'work_item', id)
    const input = await sent(key)
    expect(input.meetings!.map((m) => m.title)).toEqual([1, 2, 3, 4, 5].map((n) => `Meeting ${n}.vtt`))
    expect(input.meetingsLeftOut).toEqual(['Meeting 6.vtt', 'Meeting 7.vtt'])
    expect(input.meetings![0]!.markdown.length).toBeLessThan(55_100)
    expect(input.meetings![0]!.markdown).toEndWith('more characters are not here]')
  })
})

describe('who sees what', () => {
  test('a viewer sees the steps, not what they cost, and cannot ask for a change or stop; another organisation gets 404', async () => {
    const { run } = await finished(305)
    const seen = await h.get(h.P.viewer, run.id)
    expect(seen.body.run).toMatchObject({ seesCosts: false, spentUsd: null, mayAskForChange: false })
    expect((seen.body.run.steps as CloudRunStep[]).map((s) => s.costUsd)).toEqual([null, null, null, null, null, null])
    expect(states(seen.body.run.steps)).toMatchObject({ build: 'done' })
    expect((await h.get(h.P.dana, run.id)).body.run).toMatchObject({ seesCosts: true, spentUsd: 2.6, mayAskForChange: true })
    expect((await h.change(h.P.viewer, run.id, 'Make it blue')).status).toBe(403)
    expect((await h.change(null, run.id, 'Make it blue')).status).toBe(401)
    for (const res of [await h.get(h.P.outsider, run.id), await h.get(h.P.outsider, run.id, h.c.orgB.id), await h.change(h.P.outsider, run.id, 'Make it blue')]) expect(res.status).toBe(404)
  })

  test('an editor who cannot work in the run’s workspace sees the costs and cannot ask for a change', async () => {
    const { run } = await finished(306, { workspaceId: h.WS.shared })
    const seen = await h.get(h.P.ravi, run.id)
    expect(seen.body.run).toMatchObject({ seesCosts: true, spentUsd: 2.6, mayAskForChange: false })
    const res = await h.change(h.P.ravi, run.id, 'Make it blue')
    expect([res.status, res.body.error.code]).toEqual([403, 'forbidden'])
  })
})

describe('Ask for a change', () => {
  test('the same run goes on in the same thread: a second round with its own steps, up to In review again', async () => {
    const { run, key } = await finished(310)
    expect((await h.item(key)).status).toBe('in_review')
    const asked = await h.change(h.P.dana, run.id, '  The mail should name the order.  ')
    expect(asked.status, asked.text).toBe(202)
    expect(asked.body.run).toMatchObject({ id: run.id, status: 'queued', round: 2, finishedAt: null, threadId: run.threadId, prUrl: run.prUrl, spentUsd: 2.6, mayAskForChange: false })
    expect(asked.body.run.changes).toEqual([{ round: 2, text: 'The mail should name the order.', askedBy: h.P.dana.userId, askedByName: expect.any(String), at: expect.any(String) }])
    // the first round stays as it was; the second has no plan
    expect(states(asked.body.run.steps, 1)).toMatchObject({ plan: 'done', build: 'done', tests: 'done', pull_request: 'done' })
    expect(states(asked.body.run.steps, 2)).toEqual({ build: 'waits', check: 'waits', tests: 'waits', try: 'waits', pull_request: 'waits' })

    await h.jobs(DISPATCH_JOB, run.id)
    expect(h.starts.at(-1)).toMatchObject({ steps: true, change: { round: 2, text: 'The mail should name the order.', askedBy: expect.any(String) }, input: { item: { runId: run.id } } })
    expect(await h.row(run.id)).toMatchObject({ status: 'running', threadId: run.threadId, branch: run.branch })
    // the first round's last word comes late: it does not end the second
    await h.event(run, { state: 'finished', pr: h.pr(310), round: 1 })
    expect((await h.row(run.id)).status).toBe('running')
    await h.event(run, { state: 'working' })
    expect((await h.item(key)).status).toBe('in_progress')
    await tell(run, [step('build', 'running', { activeSince: at(0), startedAt: at(0), costUsd: 0.1 })], { round: 2, spentUsd: 2.7 })
    await h.event(run, { state: 'finished', pr: h.pr(310), spentUsd: 3 })
    await tell(run, [step('build', 'done', { numbers: { files: 7, added: 210, removed: 12 }, costUsd: 0.3 }), step('tests', 'done', { numbers: { passed: 23, failed: 0, total: 23, newTests: 6 }, costUsd: 0.1 }), step('pull_request', 'done')], { round: 2, spentUsd: 3 })
    const end = (await h.get(h.P.dana, run.id)).body.run
    expect(end).toMatchObject({ status: 'finished', round: 2, spentUsd: 3, mayAskForChange: true })
    expect(states(end.steps, 2)).toMatchObject({ build: 'done', tests: 'done', pull_request: 'done' })
    expect(Math.round((end.steps as CloudRunStep[]).reduce((sum, s) => sum + s.costUsd!, 0) * 10_000) / 10_000).toBe(3)
    expect((await h.item(key)).status).toBe('in_review')
    expect((await h.item(key)).links.filter((l) => l.kind === 'thread')).toHaveLength(1)
    const audit = await h.audit(run.id)
    expect(audit.map((x) => x.action)).toEqual(['requested', 'started', 'finished', 'change_requested', 'started', 'finished'].map((x) => `work_item.cloud_run_${x}`))
    expect(audit[3]).toMatchObject({ actorType: 'user', details: { round: 2, status: 'queued' } })
    expect(JSON.stringify(audit)).not.toContain('name the order')
    expect(h.w.lines.join('\n')).not.toContain('name the order')
  })

  test('somebody asks before the workspace said how the first round ended: its last word still counts for that round, and for nothing else', async () => {
    const { key } = await h.newItem()
    const first = await h.running(h.P.dana, key)
    await h.event(first, { state: 'working' })
    const opened = step('pull_request', 'running', { startedAt: at(-5_000), activeSince: at(-5_000) })
    await tell(first, [DONE[0]!, DONE[1]!, opened])
    await h.event(first, { state: 'finished', pr: h.pr(311), summary: 'Done.' })
    expect((await h.change(h.P.dana, first.id, 'The mail should name the order.')).status).toBe(202)
    await h.jobs(DISPATCH_JOB, first.id)
    const run = await h.row(first.id)
    await tell(run, [step('build', 'running', { activeSince: at(0), startedAt: at(0) })], { round: 2, spentUsd: 3 })
    // until it says so nobody knows how they ended: one that was at work is not at work for ever
    expect(states(await shown(run.id))).toMatchObject({ build: 'done', tests: 'waits', pull_request: 'stopped' })

    const before = await h.row(run.id)
    const late = [step('plan', 'failed'), step('build', 'failed'), DONE[2]!, step('pull_request', 'done', { startedAt: at(-5_000), endedAt: at(-1_000), seconds: 4, summary: 'A form on the order.' })]
    await tell(run, late, { round: 1, spentUsd: 99, at: at(-1_000) })
    const steps = await shown(run.id)
    expect(states(steps)).toMatchObject({ plan: 'done', build: 'done', tests: 'done', pull_request: 'done' })
    expect(of(steps, 'pull_request')).toMatchObject({ seconds: 4, activeSince: null, endedAt: at(-1_000), summary: 'A form on the order.' })
    expect(of(steps, 'tests').numbers).toMatchObject({ passed: 22, total: 22 })
    expect(states(steps, 2)).toMatchObject({ build: 'running', tests: 'waits', pull_request: 'waits' })
    expect(await h.row(run.id)).toMatchObject({ status: 'running', round: 2, spentUsd: before.spentUsd, stepsAt: before.stepsAt })
    // said again, or by somebody else: nothing more
    await tell(run, [step('tests', 'failed'), step('pull_request', 'failed')], { round: 1 })
    await h.steps(run, { steps: [step('pull_request', 'failed')], round: 1, spentUsd: 0 }, h.WS.ravi)
    expect(states(await shown(run.id))).toMatchObject({ tests: 'done', pull_request: 'done' })
  })

  test('what a person wrote is checked: nothing, too much, the wrong kind, a credential', async () => {
    const { run } = await finished(311)
    for (const bad of ['', '   ', 'x'.repeat(4001), 7, null]) expect([bad, (await h.change(h.P.dana, run.id, bad)).status]).toEqual([bad, 400])
    expect((await h.change(h.P.dana, run.id, 'y'.repeat(40_000))).status).toBe(413)
    const secret = await h.change(h.P.dana, run.id, `Use ${['AKIA', 'Z', 'Q7', 'X'.repeat(13)].join('')}`)
    expect([secret.status, secret.body.error.code]).toEqual([422, 'secret_in_comment'])
    expect(await h.row(run.id)).toMatchObject({ round: 1, status: 'finished' })
  })

  test('refused: a run at work, an item that is done, a merged pull request, a run without steps, the 20th round, the switches', async () => {
    const working = await h.running(h.P.dana, (await h.newItem()).key)
    const busy = await h.change(h.P.dana, working.id, 'Faster')
    expect([busy.status, busy.body.error.code, busy.body.error.details.runId]).toEqual([409, 'run_active', working.id])

    const done = await finished(312)
    await h.setStatus(done.id, 'done')
    expect((await h.get(h.P.dana, done.run.id)).body.run.mayAskForChange).toBe(false)
    const closed = await h.change(h.P.dana, done.run.id, 'Faster')
    expect([closed.status, closed.body.error.code, closed.body.error.details.status]).toEqual([409, 'item_closed', 'done'])

    const refusedFor = async (run: RunRow, reason: string) => {
      expect((await h.get(h.P.dana, run.id)).body.run.mayAskForChange).toBe(false)
      const res = await h.change(h.P.dana, run.id, 'Faster')
      expect([res.status, res.body.error.code, res.body.error.details.reason]).toEqual([409, 'run_takes_no_change', reason])
    }
    const merged = await finished(313)
    await h.event(merged.run, { state: 'resolved', pr: h.pr(313, 'merged') })
    await refusedFor(merged.run, 'merged')
    const many = await finished(314)
    await h.w.t.admin`update work_item_runs set round = 20 where id = ${many.run.id}`
    await refusedFor(many.run, 'rounds')
    const old = await finished(315)
    await h.w.t.admin`delete from work_item_run_steps where run_id = ${old.run.id}`
    await refusedFor(old.run, 'no_steps')

    const { run } = await finished(316)
    for (const flag of ['specs.run_steps', 'specs.run_in_cloud'] as const) {
      h.flags[flag] = false
      const res = await h.change(h.P.dana, run.id, 'Faster')
      expect([res.status, res.body.error.code]).toEqual([403, 'feature_disabled'])
      h.flags[flag] = true
    }
  })

  test('two people at once, and one person twice: one round', async () => {
    const { run } = await finished(317, { workspaceId: h.WS.dana })
    const answers = await Promise.all([h.change(h.P.dana, run.id, 'Blue'), h.change(h.P.dana, run.id, 'Green'), h.change(h.P.dana, run.id, 'Red')])
    expect(answers.map((x) => x.status).sort()).toEqual([202, 409, 409])
    expect((await h.row(run.id)).round).toBe(2)
    const other = await finished(318)
    const key = { 'Idempotency-Key': Bun.randomUUIDv7() }
    const first = await h.change(h.P.dana, other.run.id, 'Blue', key)
    const again = await h.change(h.P.dana, other.run.id, 'Blue', key)
    expect([first.status, again.status, again.body.run.round]).toEqual([202, 202, 2])
  })

  test('another run of the item is going: the earlier one waits', async () => {
    const { run, key } = await finished(319)
    const newer = await h.running(h.P.dana, key)
    const res = await h.change(h.P.dana, run.id, 'Faster')
    expect([res.status, res.body.error.code, res.body.error.details.runId]).toEqual([409, 'run_active', newer.id])
  })

  test('no room in the organisation: the round waits, and starts when a run ends, also after a long time', async () => {
    const { run } = await finished(320)
    const other = await h.running(h.P.dana, (await h.newItem()).key)
    h.config.activePerOrg = 1
    const asked = await h.change(h.P.dana, run.id, 'Faster')
    expect(asked.body.run).toMatchObject({ status: 'queued', heldBy: 'active_runs' })
    // the run was asked for longer ago than a run may wait: the round is what waits
    await h.w.t.admin`update work_item_runs set created_at = created_at - ${`${WAITING_MAX_MS + 1000} milliseconds`}::interval where id = ${run.id}`
    await h.jobs(WAITING_JOB, run.id)
    expect(await h.row(run.id)).toMatchObject({ status: 'queued', heldBy: 'active_runs' })
    await h.event(other, { state: 'finished', pr: h.pr(321) })
    await h.jobs(ROOM_JOB)
    await h.jobs(DISPATCH_JOB, run.id)
    expect(await h.row(run.id)).toMatchObject({ status: 'running', heldBy: null, round: 2 })
  })

  test('a person moved the item between the rounds: the second round moves it again', async () => {
    const { run, key, id } = await finished(322)
    h.w.clock.now += 1000
    await h.setStatus(id, 'ready')
    h.w.clock.now += 1000
    await h.change(h.P.dana, run.id, 'Faster')
    await h.jobs(DISPATCH_JOB, run.id)
    h.w.clock.now += 1000
    await h.event(run, { state: 'working' })
    expect((await h.item(key)).status).toBe('in_progress')
    expect((await h.row(run.id)).statusSync).toBe('on')
  })
})

describe('a change that does not get to the thread', () => {
  test('the workspace does not answer: tried again, then the run says so; its first watchdog does not end the later round', async () => {
    const { run, key } = await finished(330)
    await h.change(h.P.dana, run.id, 'Faster')
    // the first round's watchdog is due while the second round waits for its workspace
    await h.w.t.admin`update jobs set run_at = now() - interval '1 second' where kind = ${WATCHDOG_JOB} and payload->>'runId' = ${run.id} and payload->>'round' = '1'`
    expect(await h.jobs(WATCHDOG_JOB)).toContain(null)
    expect((await h.row(run.id)).status).toBe('queued')
    h.answer.start = () => {
      throw new RunnerCallError('timeout', 'no answer')
    }
    for (let i = 0; i < 3; i++) await h.jobs(DISPATCH_JOB, run.id)
    expect(await h.row(run.id)).toMatchObject({ status: 'failed', errorCode: 'runner_unavailable', prUrl: run.prUrl })
    expect(states(await shown(run.id), 2)).toMatchObject({ build: 'waits' })
    expect((await h.comments(key)).at(-1)!.body).toContain('did not start or answer in time')
    // and it can be asked for again
    h.answer.start = null
    expect((await h.change(h.P.dana, run.id, 'Faster, please')).status).toBe(202)
    await h.jobs(DISPATCH_JOB, run.id)
    expect(await h.row(run.id)).toMatchObject({ status: 'running', round: 3 })
  })

  test('the workspace no longer has the thread: the run says so and takes no more changes', async () => {
    const { run } = await finished(331)
    await h.change(h.P.dana, run.id, 'Faster')
    h.answer.start = () => ({ ok: false, code: 'thread_gone', message: 'The thread of this run is no longer in the workspace.' })
    await h.jobs(DISPATCH_JOB, run.id)
    const res = await h.get(h.P.dana, run.id)
    expect(res.body.run).toMatchObject({ status: 'refused', errorCode: 'thread_gone', mayAskForChange: false })
    expect((await h.change(h.P.dana, run.id, 'Again')).body.error.details.reason).toBe('no_thread')
  })

  test('a workspace whose program is older than the steps took nothing: the run says so', async () => {
    const { run } = await finished(332)
    await h.change(h.P.dana, run.id, 'Faster')
    h.answer.start = () => ({ ok: true, projectId: 'p', threadId: run.threadId, branch: run.branch })
    await h.jobs(DISPATCH_JOB, run.id)
    expect(await h.row(run.id)).toMatchObject({ status: 'failed', errorCode: 'start_failed' })
  })
})

test('a run’s steps and changes go with it', async () => {
  const { run } = await finished(340)
  await h.change(h.P.dana, run.id, 'Faster')
  await h.w.t.admin`delete from work_item_runs where id = ${run.id}`
  const left = (await h.w.t.admin`select (select count(*) from work_item_run_steps where run_id = ${run.id})::int + (select count(*) from work_item_run_changes where run_id = ${run.id})::int as n`)[0]!.n
  expect(left).toBe(0)
})
