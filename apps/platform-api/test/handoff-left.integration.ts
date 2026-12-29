/**
 * CWK-3 on PostgreSQL: what the checks of a second agent left for the person, as the server keeps, shows and writes it.
 *
 * Covers: what the API answers, and when (not while the round is worked on, not before a later round has its own, not without the switch of
 * the steps, for a run that a person stopped); masked words; reports from elsewhere; the pull request: under "Left for you" and in its first line
 * when nobody checked the change, once for each report, both parts at once with how it was tried out, two jobs at the same moment, an
 * attempt that broke off after it had written, a host that takes little text, one that is merged, and a run without a pull request. And that no
 * test ran, which stands there too: beside what the checks left, without a check, and not once tests have run.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CloudRunLeft, CloudRunStepName } from '@nexgile/platform-client'
import { TRY_LINES_BEGIN, TRY_LINES_END } from '@nexgile/shared/threads/try-out'
import { tellPullRequest } from '../src/handoff/pull-request-text.ts'
import { DISPATCH_JOB } from '../src/handoff/service.ts'
import { NO_TEST_RAN, type RunRow } from '../src/handoff/store.ts'
import { TRIED_JOB } from '../src/handoff/tries.ts'
import { HostRequestError } from '../src/specs/repo-sync/host-error-types.ts'
import { handoffWorld, type HandoffWorld, type StepsEvent } from './helpers/handoff-world.ts'
import type { Person } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const BODY = 'Signs out everywhere.\n\nCloses nothing.'
const GONE = { weight: 'stops', criterion: 2, place: 'src/basket.ts:41', text: 'The basket is emptied too early. The server answers 500: it is gone.' } as const
const NAME = { weight: 'should', place: 'src/basket.ts:2', text: 'A week is not named.' } as const
const LAMP = { weight: 'note', text: 'The text of the note beside a lamp that is no longer sold.' } as const

let h: HandoffWorld
let next = 700
beforeAll(async () => {
  h = await handoffWorld('left')
}, 120_000)
afterAll(async () => {
  await h?.close()
}, 60_000)
afterEach(async () => {
  Object.assign(h.flags, { 'specs.run_steps': true, 'specs.run_check': true })
  h.pulls.clear()
  h.pulls.fails.length = 0
  h.pulls.writes = 0
  await h.w.t.admin`update work_item_runs set status = 'stopped', finished_at = now(), held_by = null where org_id = ${h.A} and status in ('queued', 'starting', 'running', 'needs_you')`
})

type Told = StepsEvent['steps'][number]
type Left = Omit<NonNullable<StepsEvent['left']>, 'at'>
const step = (name: CloudRunStepName, state: Told['state'], o: Partial<Told> = {}): Told => ({ step: name, state, seconds: 0, costUsd: 0, ...o })
/** How the step of the second agent ends with what is left. */
const checked = (left: Left): Told => {
  const stops = left.lines.filter((l) => l.weight === 'stops').length
  if (left.notChecked) return step('check', 'not_possible', { reason: left.notChecked === 'budget' ? 'check_budget' : 'not_checked' })
  return step('check', stops ? 'failed' : 'done', { ...(stops ? { reason: 'findings_left' } : {}), numbers: { rounds: 3, findings: stops, left: stops } })
}
const steps = (check: Told, attempt?: Told): Told[] => [
  step('plan', 'done', { numbers: { readers: 2 } }),
  step('build', 'done', { numbers: { files: 6 } }),
  check,
  step('tests', 'done', { numbers: { passed: 22, failed: 0, total: 22 } }),
  ...(attempt ? [attempt] : []),
  step('pull_request', 'running'),
]
let clock = 0
/** The thread reported, and this is what its checks left. */
const report = (run: RunRow, left: Left, o: Partial<StepsEvent> = {}, attempt?: Told) => h.steps(run, { steps: steps(checked(left), attempt), spentUsd: 0, left: { at: new Date(h.w.clock.now + ++clock * 1000).toISOString(), ...left }, ...o })
const jobs = async () => expect((await h.jobs(TRIED_JOB)).filter(Boolean)).toEqual([])
const answered = async (id: string, who: Person | null = h.P.dana) => {
  const res = await h.get(who, id)
  expect(res.status, res.text).toBe(200)
  return res.body.run as { left: CloudRunLeft | null; steps: Array<{ step: string; state: string }> }
}
async function runOf(): Promise<RunRow> {
  const item = await h.newItem({ acceptance: ['Every session ends', 'The password is asked again'] })
  const run = await h.running(h.P.dana, item.key)
  await h.event(run, { state: 'working', branch: `work/${item.key.toLowerCase()}` })
  return h.row(run.id)
}
/** The run has its pull request, on its branch. */
async function withPull(run: RunRow, o: Partial<{ state: 'open' | 'closed' | 'merged'; branch: string; body: string }> = {}): Promise<number> {
  const n = ++next
  h.pulls.set(n, { state: 'open', branch: run.branch!, body: BODY, ...o })
  await h.event(run, { state: 'finished', pr: h.pr(n), summary: 'Done.' })
  return n
}
const bodyOf = (n: number) => h.pulls.get(n)!.body
const LEFT = (...rows: string[]) => `<!-- nexgile-left-for-you -->\n## Left for you\n\n${rows.join('\n')}\n<!-- /nexgile-left-for-you -->`
const GONE_ROW = '- [ ] **Put right before you merge**, `src/basket.ts:41` ("Done when" line 2): The basket is emptied too early. The server answers 500: it is gone.'

describe('what the API answers', () => {
  test('the lines as the workspace told them, for everybody who sees the run; none before, and none while the round is worked on again', async () => {
    const run = await runOf()
    expect((await answered(run.id)).left).toBeNull()
    await h.steps(run, { steps: steps(step('check', 'running')), spentUsd: 0 })
    expect((await answered(run.id)).left).toBeNull()
    await report(run, { lines: [GONE, NAME, LAMP], more: 2 })
    for (const who of [h.P.dana, h.P.ravi, h.P.viewer]) expect((await answered(run.id, who)).left).toEqual({ at: expect.any(String), lines: [GONE, NAME, LAMP], more: 2 })
    // more to do in the same round: what was left is not what stands now
    await h.steps(run, { steps: steps(step('check', 'waits')), spentUsd: 0 })
    expect((await answered(run.id)).left).toBeNull()
    await report(run, { lines: [] })
    expect((await answered(run.id)).left).toEqual({ at: expect.any(String), lines: [] })
  })

  test('nobody checked it: with why, also for a run that a person stopped', async () => {
    const run = await runOf()
    await report(run, { notChecked: 'budget', lines: [] })
    expect((await answered(run.id)).left).toMatchObject({ notChecked: 'budget', lines: [] })
    const stopped = await runOf()
    await h.steps(stopped, { steps: steps(step('check', 'running')), spentUsd: 0 })
    expect((await h.app().call(h.P.dana, 'POST', `/api/v1/orgs/${h.A}/cloud-runs/${stopped.id}/stop`)).status).toBe(200)
    await h.steps(stopped, { steps: steps(step('check', 'stopped')), spentUsd: 0, left: { at: new Date(h.w.clock.now).toISOString(), notChecked: 'ended', lines: [] } })
    expect(await answered(stopped.id)).toMatchObject({ left: { notChecked: 'ended' } })
  })

  test('a later round has none until its own came, and that takes its place', async () => {
    const run = await runOf()
    await report(run, { lines: [GONE] })
    await withPull(run)
    expect((await h.change(h.P.dana, run.id, 'The button is too small.')).status).toBe(202)
    await h.jobs(DISPATCH_JOB, run.id)
    expect((await answered(run.id)).left).toBeNull()
    await report(run, { lines: [NAME] }, { round: 2 })
    expect((await answered(run.id)).left).toMatchObject({ lines: [NAME] })
  })

  test('words are masked and stay one line; a run without a second agent, another workspace, another thread and an earlier round bring none', async () => {
    const run = await runOf()
    const token = `ghp_${'a1B2'.repeat(9)}`
    await report(run, { lines: [{ weight: 'note', place: `src/${token}.ts`, rule: 'Say\nit', text: `It has ${token}\n\n## and more` }] })
    const [told] = (await answered(run.id)).left!.lines
    expect(JSON.stringify(told)).not.toContain(token)
    expect(told).toMatchObject({ rule: 'Say it', text: expect.stringContaining(' ## and more') })

    const other = await runOf()
    await h.steps(other, { steps: steps(checked({ lines: [GONE] })), spentUsd: 0, left: { at: new Date(h.w.clock.now).toISOString(), lines: [GONE] } }, h.WS.ravi)
    await h.steps({ ...other, threadId: 'another' }, { steps: steps(checked({ lines: [GONE] })), spentUsd: 0, left: { at: new Date(h.w.clock.now).toISOString(), lines: [GONE] } })
    expect((await answered(other.id)).left).toBeNull()

    h.flags['specs.run_check'] = false
    const unchecked = await runOf()
    await report(unchecked, { lines: [GONE] })
    expect((await answered(unchecked.id)).left).toBeNull()
    expect(await h.w.t.admin`select 1 from work_item_run_steps where run_id = ${unchecked.id} and left_over is not null`).toHaveLength(0)
  })
})

/** The steps of a round in which no test ran, whatever the building agent says of it. */
const untested = (all: Told[]): Told[] => all.map((s) => (s.step === 'tests' ? step('tests', 'not_possible', { reason: 'no_tests', summary: 'All tests pass.' }) : s))
const NO_TEST = { weight: 'note', text: NO_TEST_RAN } as const
const NO_TEST_ROW = `- [ ] To know: ${NO_TEST_RAN}`

describe('no test ran', () => {
  test('that is left for the person too, after what the checks left; not before the check is over, and not once tests ran', async () => {
    const run = await runOf()
    const told = (check: Told, left?: Left) => h.steps(run, { steps: untested(steps(check)), spentUsd: 0, ...(left && { left: { at: new Date(h.w.clock.now + ++clock * 1000).toISOString(), ...left } }) })
    await told(step('check', 'running'))
    expect((await answered(run.id)).left).toBeNull()
    await told(checked({ lines: [GONE] }), { lines: [GONE] })
    expect((await answered(run.id)).left).toEqual({ at: expect.any(String), lines: [GONE, NO_TEST] })
    await told(checked({ notChecked: 'budget', lines: [] }), { notChecked: 'budget', lines: [] })
    expect((await answered(run.id)).left).toEqual({ at: expect.any(String), notChecked: 'budget', lines: [NO_TEST] })
    // twenty lines are shown at most
    const many = Array.from({ length: 20 }, () => ({ ...NAME }))
    await told(checked({ lines: many }), { lines: many, more: 2 })
    expect((await answered(run.id)).left).toEqual({ at: expect.any(String), lines: many, more: 3 })
    await report(run, { lines: [GONE] })
    expect((await answered(run.id)).left).toEqual({ at: expect.any(String), lines: [GONE] })
  })

  test('without a second agent it is the one thing that is left; a run that changed nothing, or whose tests failed, does not say it', async () => {
    h.flags['specs.run_check'] = false
    const run = await runOf()
    const all = untested(steps(step('check', 'not_possible', { reason: 'not_set_up' })))
    await h.steps(run, { steps: all, spentUsd: 0 })
    expect((await answered(run.id)).left).toEqual({ at: expect.any(String), lines: [NO_TEST] })
    await h.steps(run, { steps: all.map((s) => (s.step === 'build' ? step('build', 'not_possible', { reason: 'nothing_changed' }) : s)), spentUsd: 0 })
    expect((await answered(run.id)).left).toBeNull()
    await h.steps(run, { steps: all.map((s) => (s.step === 'tests' ? step('tests', 'failed', { reason: 'tests_failed', numbers: { passed: 1, failed: 1, total: 2 } }) : s)), spentUsd: 0 })
    expect((await answered(run.id)).left).toBeNull()
  })

  test('the pull request says it, also when it is known only after what the checks left; and no longer once tests ran', async () => {
    const run = await runOf()
    const n = await withPull(run)
    await report(run, { lines: [LAMP] })
    await jobs()
    const lamp = '- [ ] To know: The text of the note beside a lamp that is no longer sold.'
    expect(bodyOf(n)).toBe(`${BODY}\n\n${LEFT(lamp)}`)
    await h.steps(run, { steps: untested(steps(checked({ lines: [LAMP] }))), spentUsd: 0 })
    await jobs()
    expect(bodyOf(n)).toBe(`${BODY}\n\n${LEFT(lamp, NO_TEST_ROW)}`)
    expect((await h.change(h.P.dana, run.id, 'Write a test.')).status).toBe(202)
    await h.jobs(DISPATCH_JOB, run.id)
    await report(run, { lines: [] }, { round: 2 })
    await jobs()
    expect(bodyOf(n)).toBe(BODY)
  })
})

describe('the pull request', () => {
  test('lists what is left under "Left for you", once, whichever comes first', async () => {
    const run = await runOf()
    await report(run, { lines: [GONE, LAMP] })
    await jobs()
    expect(h.pulls.writes).toBe(0)
    const n = await withPull(run)
    await jobs()
    expect(bodyOf(n)).toBe(`${BODY}\n\n${LEFT(GONE_ROW, '- [ ] To know: The text of the note beside a lamp that is no longer sold.')}`)
    await h.event(run, { state: 'finished', pr: h.pr(n, 'draft') })
    await jobs()
    expect(h.pulls.writes).toBe(1)

    const before = await runOf()
    const m = await withPull(before)
    await report(before, { lines: [NAME] })
    await jobs()
    expect(bodyOf(m)).toBe(`${BODY}\n\n${LEFT('- [ ] Should be put right, `src/basket.ts:2`: A week is not named.')}`)
  })

  test('nothing is left: it stays as it is; and what an earlier report of the run left goes away', async () => {
    const run = await runOf()
    const n = await withPull(run)
    await report(run, { lines: [] })
    await jobs()
    expect([bodyOf(n), h.pulls.writes]).toEqual([BODY, 0])
    await report(run, { lines: [GONE] })
    await jobs()
    expect(bodyOf(n)).toContain(GONE_ROW)
    expect((await h.change(h.P.dana, run.id, 'Fix it.')).status).toBe(202)
    await h.jobs(DISPATCH_JOB, run.id)
    await jobs()
    expect(bodyOf(n)).toContain(GONE_ROW)
    await report(run, { lines: [] }, { round: 2 })
    await jobs()
    expect(bodyOf(n)).toBe(BODY)
  })

  test('its first line says that nobody checked the change, before how it was tried out, whichever came first', async () => {
    const tried = { lines: [{ line: 1, text: 'Every session ends', result: 'holds' as const, sentence: 'It did.' }] }
    const held = step('try', 'done', { numbers: { lines: 1, held: 1, findings: 0 } })
    for (const first of ['try', 'left'] as const) {
      const run = await runOf()
      const n = await withPull(run)
      if (first === 'try') {
        await h.tried(run, tried)
        await h.steps(run, { steps: steps(step('check', 'running'), held), spentUsd: 0 })
        await jobs()
        expect(bodyOf(n).startsWith(TRY_LINES_BEGIN)).toBe(true)
        await report(run, { notChecked: 'budget', lines: [] }, {}, held)
      } else {
        await report(run, { notChecked: 'budget', lines: [] }, {}, held)
        await jobs()
        await h.tried(run, tried)
      }
      await jobs()
      const [top, , begin] = bodyOf(n).split('\n')
      expect(top, first).toStartWith('**Not checked by a second agent:** the budget was used up before. Read this change with more care.')
      expect(begin, first).toBe(TRY_LINES_BEGIN)
      expect(bodyOf(n).endsWith(`${TRY_LINES_END}\n\n${BODY}`), first).toBe(true)
    }
  })

  test('both parts come in one report: they are written at once', async () => {
    const run = await runOf()
    const n = await withPull(run)
    await h.tried(run, { lines: [{ line: 1, text: 'Every session ends', result: 'holds', sentence: 'It did.' }] })
    await report(run, { lines: [GONE] }, {}, step('try', 'done', { numbers: { lines: 1, held: 1, findings: 0 } }))
    await jobs()
    expect(h.pulls.writes).toBe(1)
    expect(bodyOf(n).startsWith(TRY_LINES_BEGIN)).toBe(true)
    expect(bodyOf(n).endsWith(LEFT(GONE_ROW))).toBe(true)
  })

  test('two jobs at the same moment: the one that knew less writes last, and both parts are there in the end', async () => {
    const run = await runOf()
    const n = await withPull(run)
    await h.tried(run, { lines: [{ line: 1, text: 'Every session ends', result: 'holds', sentence: 'It did.' }] })
    const held = step('try', 'done', { numbers: { lines: 1, held: 1, findings: 0 } })
    await h.steps(run, { steps: steps(step('check', 'running'), held), spentUsd: 0 })
    const whole = h.env.pullRequests!
    let slow = true
    h.env.pullRequests = {
      ...whole,
      write: async (orgId, repository, number, body) => {
        if (slow) {
          // the first job has read the text and what it knew; before it writes, the other does all of its work
          slow = false
          await report(run, { lines: [GONE] }, {}, held)
          expect(await tellPullRequest(h.env, h.A, run.id)).toBe(true)
          expect(bodyOf(n)).toContain(GONE_ROW)
        }
        await whole.write(orgId, repository, number, body)
      },
    }
    try {
      expect(await tellPullRequest(h.env, h.A, run.id)).toBe(true)
    } finally {
      h.env.pullRequests = whole
    }
    expect(bodyOf(n)).toContain(GONE_ROW)
    expect(bodyOf(n).startsWith(TRY_LINES_BEGIN)).toBe(true)
    // and nothing is due any more
    const { writes } = h.pulls
    await jobs()
    expect(h.pulls.writes).toBe(writes)
  })

  test('an attempt that broke off after it had written is made good by the next, although the other job had noted all as told', async () => {
    const run = await runOf()
    const n = await withPull(run)
    await report(run, { lines: [GONE] })
    await jobs()
    // what an attempt that knew less had written last
    h.pulls.get(n)!.body = BODY
    expect(await tellPullRequest(h.env, h.A, run.id)).toBe(false)
    expect(bodyOf(n)).toBe(BODY)
    expect(await tellPullRequest(h.env, h.A, run.id, true)).toBe(true)
    expect(bodyOf(n)).toContain(GONE_ROW)
  })

  test('a host that is down for a moment gets it with the next attempt; what a person ticked meanwhile stays ticked', async () => {
    const run = await runOf()
    const n = await withPull(run)
    await report(run, { lines: [NAME] })
    h.pulls.fails.push(new HostRequestError('gitlab', 'merge_requests.get', 503, 'down', true))
    expect((await h.jobs(TRIED_JOB)).filter(Boolean)).toHaveLength(1)
    expect(await h.jobs(TRIED_JOB, run.id)).toEqual([null])
    expect(bodyOf(n)).toContain('- [ ] Should be put right')
    h.pulls.get(n)!.body = bodyOf(n).replace('- [ ] Should', '- [x] Should')
    await report(run, { lines: [GONE, NAME] })
    await jobs()
    expect(bodyOf(n)).toContain(GONE_ROW)
    expect(bodyOf(n)).toContain('- [x] Should be put right')
  })

  test('where little text is taken the first findings are named and the others counted; what the pull request says of itself stays', async () => {
    const run = await runOf()
    const n = await withPull(run)
    const whole = h.env.pullRequests!
    let maxBodyChars = 1_200
    h.env.pullRequests = { ...whole, repository: async (tx, id) => { const at = await whole.repository(tx, id); return at && { ...at, maxBodyChars } } }
    try {
      const many = Array.from({ length: 12 }, (_, i) => ({ ...NAME, text: `${i} ${'n'.repeat(120)}` }))
      await report(run, { lines: [GONE, ...many] })
      await jobs()
      expect(bodyOf(n)).toContain(GONE_ROW)
      expect(bodyOf(n)).toContain('- [ ] And 8 more. The page of the run lists what has no room here.')
      expect(bodyOf(n).length).toBeLessThanOrEqual(maxBodyChars)
      maxBodyChars = 250
      await report(run, { lines: [GONE, ...many] })
      await jobs()
      expect(bodyOf(n)).toBe(`${BODY}\n\n${LEFT('- [ ] 13 things are left for you. The page of the run lists them.')}`)
    } finally {
      h.env.pullRequests = whole
    }
  })

  test('one that is merged, or of another branch, is left alone and not asked about again; a run without one keeps it for its page', async () => {
    for (const o of [{ state: 'merged' as const }, { branch: 'somebody/else' }]) {
      const run = await runOf()
      const n = await withPull(run, o)
      await report(run, { lines: [GONE] })
      await jobs()
      expect([bodyOf(n), h.pulls.writes]).toEqual([BODY, 0])
      h.pulls.fails.push(new Error('asked again'))
      await h.event(run, { state: 'finished', pr: h.pr(n, 'draft') })
      await jobs()
      expect(h.pulls.fails.splice(0)).toHaveLength(1)
    }
    const without = await runOf()
    await report(without, { lines: [GONE] })
    await h.event(without, { state: 'finished', summary: 'Done.' })
    expect(await h.jobs(TRIED_JOB)).toEqual([])
    expect((await answered(without.id)).left).toMatchObject({ lines: [GONE] })
  })
})
