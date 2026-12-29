/**
 * CWK-4 on PostgreSQL: what the server makes of a try of a cloud run's change in the running application.
 *
 * Covers: the step of a workspace that tries nothing out; the last try of each round, as the API answers it; reports that come late,
 * twice, for another round, from another workspace or thread, or after a person's stop; masked words; a step that is said to be done and
 * is not; the results as runs of test cases (criteria and lines of the item, stories, cases with several lines, lines that nobody could try, that were
 * worded anew or that others do a part of, rights, the switch, words that may not be kept); what the lines of the item say of it; the first lines of the pull request
 * (before and after it is there, a later round, files changed since, merged, of another branch or repository, a host that says no, wait or
 * nothing); and what a silent workspace has of it.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CloudRunStepName, CloudRunTry, CloudRunTryLine, CloudRunTryResult, LineTests } from '@nexgile/platform-client'
import { TRY_LINES_BEGIN, TRY_LINES_END } from '@nexgile/shared/threads/try-out'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { DISPATCH_JOB, RESYNC_EVERY_MS, RESYNC_JOB } from '../src/handoff/service.ts'
import type { RunRow } from '../src/handoff/store.ts'
import { TRIED_JOB } from '../src/handoff/tries.ts'
import { RetryJobAt } from '../src/jobs/registry.ts'
import { HostAccessError, HostRateLimitError, HostRequestError } from '../src/specs/repo-sync/host-error-types.ts'
import { createSpec, DEFAULT_SPECS_LIMITS, putMember } from '../src/specs/store.ts'
import { createWorkItem, updateWorkItem } from '../src/specs/work-items/service.ts'
import { handoffWorld, type HandoffWorld, type StepsEvent, type TryEvent } from './helpers/handoff-world.ts'
import type { Person } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

const REQUIREMENTS = `# Requirements Document: Sign in

## Requirement 1: Sign out everywhere

**User Story:** As a customer, I want to sign out of all devices, so that nobody uses my account.

### Acceptance Criteria

1. WHEN a customer signs out everywhere THE SYSTEM SHALL end every session
2. WHEN every session has ended THE SYSTEM SHALL ask for the password again

## Requirement 2: Tell the customer

**User Story:** As a customer, I want a mail, so that I know.

### Acceptance Criteria

1. WHEN every session has ended THE SYSTEM SHALL send one mail
`

let h: HandoffWorld
let slug = ''
let specId = ''
const on = { 'specs.run_in_cloud': true, 'specs.contracts': true, 'specs.run_steps': true, 'specs.knowledge': true, 'specs.tests': true }
beforeAll(async () => {
  h = await handoffWorld('try')
  await h.w.t.db.withOrg(
    h.A,
    async (tx) => {
      const made = await createSpec(tx, { audit: h.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => h.w.clock.now }, { userId: h.P.owner.userId, source: 'person' }, h.projectId, { name: 'Sign in', type: 'feature', markdown: { requirements: REQUIREMENTS } })
      slug = made.spec.slug
      specId = made.spec.id
    },
    { userId: h.P.owner.userId },
  )
}, 120_000)
afterAll(async () => {
  await h?.close()
}, 60_000)
afterEach(async () => {
  Object.assign(h.flags, on)
  h.answer.start = null
  h.pulls.clear()
  h.pulls.fails.length = 0
  h.pulls.writes = 0
  await h.w.t.admin`update work_item_runs set status = 'stopped', finished_at = now(), held_by = null where org_id = ${h.A} and status in ('queued', 'starting', 'running', 'needs_you')`
})

type Told = StepsEvent['steps'][number]
const step = (name: CloudRunStepName, state: Told['state'], o: Partial<Told> = {}): Told => ({ step: name, state, seconds: 0, costUsd: 0, ...o })
/** The steps as a workspace that tries out tells them; `last`: how the try stands. */
const steps = (last: Told, pull: Told['state'] = 'waits'): Told[] => [
  step('plan', 'done', { numbers: { readers: 2 } }),
  step('build', 'done', { numbers: { files: 6 } }),
  step('tests', 'done', { numbers: { passed: 22, failed: 0, total: 22 } }),
  last,
  step('pull_request', pull),
]
const tell = (run: RunRow, last: Told, o: Partial<StepsEvent> = {}, pull: Told['state'] = 'waits') => h.steps(run, { steps: steps(last, pull), spentUsd: 0, ...o })
const line = (n: number, text: string, result: CloudRunTryResult = 'holds', sentence = `I tried line ${n}.`, second?: number): CloudRunTryLine => ({ line: n, text, result, sentence, ...(second === undefined ? {} : { second }) })
const tryStep = (lines: CloudRunTryLine[]): Told => {
  const held = lines.filter((l) => l.result === 'holds').length
  const wrong = lines.filter((l) => l.result === 'does_not_hold').length
  return step('try', wrong ? 'failed' : 'done', { ...(wrong ? { reason: 'does_not_hold' } : {}), numbers: { lines: lines.length, held, findings: wrong } })
}
/** The try, the steps that say that it ended, and what the server makes of both. */
async function triedOut(run: RunRow, lines: CloudRunTryLine[], o: Partial<TryEvent> = {}): Promise<void> {
  await h.tried(run, { lines, ...o })
  await tell(run, tryStep(lines), o.round ? { round: o.round } : {})
  expect((await h.jobs(TRIED_JOB)).filter(Boolean)).toEqual([])
}
const answered = async (id: string, who: Person | null = h.P.dana) => {
  const res = await h.get(who, id)
  expect(res.status, res.text).toBe(200)
  return res.body.run as { tries: CloudRunTry[]; steps: Array<{ round: number; step: string; state: string; reason: string | null }> }
}
const tryOf = async (id: string, round = 1) => (await answered(id)).steps.find((s) => s.step === 'try' && s.round === round)!

const api = (who: Person, method: string, path: string, body?: unknown) => h.app().call(who, method, `/api/v1/orgs/${h.A}${path}`, body)
async function good(res: Promise<{ status: number; text: string; body: any }>): Promise<any> {
  const { status, text, body } = await res
  if (status >= 300) throw new Error(`answered ${status} ${text}`)
  return body
}
/** A test case that checks these lines of an item and these criteria. */
async function aCase(o: { item?: string; lines?: string[]; criteria?: string[]; status?: 'active' | 'draft' } = {}): Promise<string> {
  const made = (await good(api(h.P.owner, 'POST', `/spec-projects/${h.projectId}/test-cases`, { title: 'A case', steps: [{ action: 'Do it', expected: 'It works' }], status: o.status ?? 'active', ...(o.criteria ? { criteria: o.criteria.map((id) => `${slug}:${id}`) } : {}) }))).testCase
  for (const text of o.lines ?? []) await good(api(h.P.owner, 'POST', `/spec-projects/${h.projectId}/line-tests`, { item: o.item, line: { criterion: null, text }, add: [made.id] }))
  return made.id
}
interface Execution {
  run: string
  name: string
  environment: string
  status: string
  owner: string
  result: string
  comment: string
  source: string
  by: string
}
const resultsOf = async (caseId: string): Promise<Execution[]> => [
  ...((await h.w.t.admin`
    select t.id as run, t.name, t.environment, t.status, t.owner_id as owner, e.result, e.comment, e.recorded_source as source, e.recorded_by as by
    from test_executions e join test_runs t on t.id = e.run_id where e.case_id = ${caseId} order by e.finished_at, e.id`) as Execution[]),
]
const specItem = async (requirementIds: string[], o: { acceptance?: string[] } = {}) =>
  h.w.t.db.withOrg(
    h.A,
    async (tx) => {
      const made = await createWorkItem(tx, { audit: h.w.deps.auditSink, now: () => h.w.clock.now }, { userId: h.P.owner.userId, source: 'person' }, h.projectId, { title: 'Sign out', specId, requirementIds, description: { purpose: 'As the design says.', ...(o.acceptance ? { acceptance: o.acceptance } : {}) } })
      return { id: made.id, key: `${h.projectKey}-${made.number}` }
    },
    { userId: h.P.owner.userId },
  )
async function runOf(acceptance: string[], who = h.P.dana): Promise<{ run: RunRow; key: string; id: string }> {
  const item = await h.newItem({ acceptance })
  const run = await h.running(who, item.key)
  await h.event(run, { state: 'working', branch: `work/${item.key.toLowerCase()}` })
  return { run: await h.row(run.id), ...item }
}
/** The run has pull request `n` on its branch. */
async function withPull(run: RunRow, n: number, body = 'Signs out everywhere.\n\nCloses nothing.', o: Partial<{ state: 'open' | 'closed' | 'merged'; branch: string }> = {}): Promise<void> {
  h.pulls.set(n, { state: 'open', branch: (await h.row(run.id)).branch!, body, ...o })
  await h.event(run, { state: 'finished', pr: h.pr(n), summary: 'Done.' })
}

const [ONE, TWO, THREE] = ['Every session ends', 'The password is asked again', 'One mail goes out'] as const

describe('the step', () => {
  test('waits in a new run; a workspace that tries nothing out has none, until one that does reports it', async () => {
    const { run } = await runOf([ONE])
    expect(await tryOf(run.id)).toMatchObject({ state: 'waits', reason: null })
    await h.steps(run, { steps: steps(step('try', 'waits')).filter((s) => s.step !== 'try'), spentUsd: 0 })
    expect(await tryOf(run.id)).toMatchObject({ state: 'not_possible', reason: 'not_set_up' })
    await tell(run, step('try', 'running'))
    expect(await tryOf(run.id)).toMatchObject({ state: 'running', reason: null })
    // the check has nobody who does it yet, whatever a workspace says
    await h.steps(run, { steps: [...steps(step('try', 'running')), step('check', 'done')], spentUsd: 0 })
    expect((await answered(run.id)).steps.find((s) => s.step === 'check')).toMatchObject({ state: 'not_possible', reason: 'not_set_up' })
  })

  test('is done only when lines hold and the last try found none that does not', async () => {
    const { run } = await runOf([ONE, TWO])
    await tell(run, step('try', 'done'))
    expect(await tryOf(run.id)).toMatchObject({ state: 'not_possible', reason: 'not_tried' })
    await tell(run, step('try', 'done', { numbers: { lines: 2, held: 0 } }))
    expect(await tryOf(run.id)).toMatchObject({ state: 'not_possible', reason: 'not_tried' })
    await h.tried(run, { lines: [line(1, ONE), line(2, TWO, 'does_not_hold')] })
    await tell(run, step('try', 'done', { numbers: { lines: 2, held: 2 } }))
    expect(await tryOf(run.id)).toMatchObject({ state: 'failed', reason: 'does_not_hold' })
    await h.tried(run, { time: 2, lines: [line(1, ONE), line(2, TWO, 'could_not_try')] })
    await tell(run, step('try', 'done', { numbers: { lines: 2, held: 1 } }))
    expect(await tryOf(run.id)).toMatchObject({ state: 'done', reason: null })
  })
})

describe('what is kept of a try', () => {
  test('the last one of the round, whole, for everybody who sees the run; the switch off hides it', async () => {
    const { run } = await runOf([ONE, TWO])
    expect((await answered(run.id)).tries).toEqual([])
    const at = new Date(h.w.clock.now + 5000).toISOString()
    await h.tried(run, { lines: [line(1, ONE, 'does_not_hold', 'The other device stays signed in.', 41)], time: 1 })
    const told = { time: 2, at, lines: [line(1, ONE, 'holds', 'Both devices were signed out.', 14), line(2, TWO, 'could_not_try', 'No account has a password.')], extras: [{ what: 'Pressing twice', result: 'holds' as const, sentence: 'Nothing more happened.', second: 50 }], phone: true, refused: ['fonts.example.com', 'api.example.com:8443'], recordingSeconds: 71 }
    await h.tried(run, told)
    for (const who of [h.P.dana, h.P.ravi, h.P.viewer]) expect((await answered(run.id, who)).tries).toEqual([{ round: 1, state: 'tried', kind: 'web', why: null, film: { id: null, video: 'coming', noRoom: false, until: null, pictures: 0 }, ...told }])
    expect((await h.get(h.P.outsider, run.id)).status).toBe(404)
    h.flags['specs.run_steps'] = false
    expect((await answered(run.id)).tries).toEqual([])
  })

  test('one that did not start has only why', async () => {
    const { run } = await runOf([ONE])
    await h.tried(run, { state: 'not_started', why: '`npm run dev` ended with exit code 1 before it answered', lines: [line(1, ONE, 'could_not_try', 'The application did not start.')], phone: false })
    expect((await answered(run.id)).tries).toMatchObject([{ state: 'not_started', why: '`npm run dev` ended with exit code 1 before it answered', recordingSeconds: null, phone: false }])
  })

  test('what the agent wrote is masked and stays one line; what is no host is left out', async () => {
    const { run } = await runOf([ONE])
    const key = `sk-ant-api03-${'a1B2'.repeat(24)}AA`
    await h.tried(run, {
      state: 'not_tried',
      why: `the model refused the key ${key}`,
      lines: [line(1, ONE, 'does_not_hold', `The page shows\n\n${key}`)],
      extras: [{ what: `Typing ${key}`, result: 'holds', sentence: `${key} was refused.` }],
      refused: ['example.com', '<script>', 'a b', `https://x.test/?k=${key}`],
    })
    const [kept] = (await answered(run.id)).tries
    expect(JSON.stringify(kept)).not.toContain(key)
    expect(kept!.lines[0]!.sentence).toMatch(/^The page shows \S/)
    expect(kept!.refused).toEqual(['example.com'])
    expect(h.w.lines.filter((l) => l.includes(key) || l.includes('The page shows'))).toEqual([])
  })

  test('one of another workspace, another thread, a later round, an unknown run, an older or the same one, or after a stop changes nothing', async () => {
    const { run } = await runOf([ONE])
    const at = new Date(h.w.clock.now + 1000).toISOString()
    const good = { lines: [line(1, ONE)], at }
    await h.tried(run, good, h.WS.ravi)
    await h.tried({ ...run, threadId: 'thread-other' }, good)
    await h.tried(run, { ...good, round: 2 })
    await h.tried({ ...run, id: Bun.randomUUIDv7() }, good)
    expect((await answered(run.id)).tries).toEqual([])
    await h.tried(run, good)
    await h.tried(run, { lines: [line(1, ONE, 'does_not_hold')], at })
    await h.tried(run, { lines: [line(1, ONE, 'does_not_hold')], at: new Date(h.w.clock.now - 60_000).toISOString() })
    expect((await answered(run.id)).tries).toMatchObject([{ lines: [{ result: 'holds' }] }])
    await h.event(run, { state: 'stopped', stopReason: 'person' })
    await h.tried(run, { lines: [line(1, ONE, 'does_not_hold')], at: new Date(h.w.clock.now + 60_000).toISOString() })
    expect((await answered(run.id)).tries).toMatchObject([{ lines: [{ result: 'holds' }] }])
    const metrics = h.w.deps.metrics.registry.render()
    for (const result of ['wrong_workspace', 'unknown_run', 'duplicate', 'tried']) expect(metrics).toMatch(new RegExp(`handoff_tries_total\\{result="${result}"\\} [1-9]`))
  })

  test('a run without steps keeps none', async () => {
    h.flags['specs.run_steps'] = false
    const { run } = await runOf([ONE])
    await h.tried(run, { lines: [line(1, ONE)] })
    expect(await h.w.t.admin`select 1 from work_item_run_tries where run_id = ${run.id}`).toHaveLength(0)
  })

  test('it goes with its run', async () => {
    const { run } = await runOf([ONE])
    await h.tried(run, { lines: [line(1, ONE)] })
    await h.w.t.admin`delete from work_item_runs where id = ${run.id}`
    expect(await h.w.t.admin`select 1 from work_item_run_tries where run_id = ${run.id}`).toHaveLength(0)
  })
})

describe('the results are runs of test cases', () => {
  test('each case of a line gets its result in one run of the branch, by the agent for the person who asked, once', async () => {
    const { run, key } = await runOf([ONE, TWO, THREE])
    const [first, second, alone] = [await aCase({ item: key, lines: [ONE] }), await aCase({ item: key, lines: [TWO] }), await aCase()]
    const lines = [line(1, ONE, 'holds', 'Both devices were signed out.'), line(2, TWO, 'does_not_hold', 'It went on without the password.'), line(3, THREE)]
    await triedOut(run, lines)
    const made = { name: `Cloud run of ${key}`, environment: `Branch work/${key.toLowerCase()}`, status: 'completed', owner: h.P.dana.userId, source: 'agent', by: h.P.dana.userId }
    expect(await resultsOf(first)).toMatchObject([{ ...made, result: 'pass', comment: 'Both devices were signed out.' }])
    expect(await resultsOf(second)).toMatchObject([{ ...made, result: 'fail', comment: 'It went on without the password.' }])
    expect((await resultsOf(first))[0]!.run).toBe((await resultsOf(second))[0]!.run)
    expect(await resultsOf(alone)).toEqual([])
    // the same steps again, and the pull request that comes later, make no other run
    await tell(run, tryStep(lines))
    await withPull(run, 501)
    await h.jobs(TRIED_JOB)
    expect(await resultsOf(first)).toHaveLength(1)
    // the item shows them at its lines
    const { items } = await good(api(h.P.dana, 'GET', `/spec-projects/${h.projectId}/line-tests?item=${key}`))
    expect(items[0].lines.map((l: { state: string }) => l.state)).toEqual(['passed', 'failed', 'none'])
  })

  test('criteria of the spec have theirs, and lines of the item beside them', async () => {
    const item = await specItem(['1.1', `${slug}:1.2`], { acceptance: [THREE] })
    const [one, two, mail] = [await aCase({ criteria: ['1.1'] }), await aCase({ criteria: ['1.2'] }), await aCase({ item: item.key, lines: [THREE] })]
    const run = await h.running(h.P.dana, item.key)
    const said = h.starts.at(-1)!.input!.acceptance
    expect(said).toHaveLength(3)
    await triedOut(run, said.map((text, i) => line(i + 1, text, i === 1 ? 'does_not_hold' : 'holds')))
    expect([await resultsOf(one), await resultsOf(two), await resultsOf(mail)].map((r) => r.map((x) => x.result))).toEqual([['pass'], ['fail'], ['pass']])
  })

  test('a criterion that another task does a part of says nothing of its cases', async () => {
    const [mine] = [await specItem(['2.1']), await specItem(['2.1'])]
    const mail = await aCase({ criteria: ['2.1'] })
    const run = await h.running(h.P.dana, mine.key)
    const said = h.starts.at(-1)!.input!.acceptance
    expect(said[0]).toContain("only this item's part")
    await triedOut(run, [line(1, said[0]!)])
    expect(await resultsOf(mail)).toEqual([])
  })

  test('the lines of a task below it are that task’s', async () => {
    const parent = await h.newItem({ acceptance: [ONE] })
    const child = await h.w.t.db.withOrg(h.A, (tx) => createWorkItem(tx, { audit: h.w.deps.auditSink, now: () => h.w.clock.now }, { userId: h.P.owner.userId, source: 'person' }, h.projectId, { title: 'The mail', parent: parent.key, description: { purpose: 'It says so.', acceptance: [ONE] } }), { userId: h.P.owner.userId })
    const childKey = `${h.projectKey}-${child.number}`
    const [above, below] = [await aCase({ item: parent.key, lines: [ONE] }), await aCase({ item: childKey, lines: [ONE] })]
    const run = await h.running(h.P.dana, parent.key)
    const said = h.starts.at(-1)!.input!.acceptance
    expect(said).toEqual([ONE, `${childKey}: ${ONE}`])
    await triedOut(run, [line(1, said[0]!), line(2, said[1]!, 'does_not_hold')])
    expect([(await resultsOf(above))[0]!.result, (await resultsOf(below))[0]!.result]).toEqual(['pass', 'fail'])
  })

  test('a case of several lines: failed when one does not hold, nothing when one could not be tried', async () => {
    const { run, key } = await runOf([ONE, TWO, THREE])
    const [wrong, open, all] = [await aCase({ item: key, lines: [ONE, TWO] }), await aCase({ item: key, lines: [ONE, THREE] }), await aCase({ item: key, lines: [ONE] })]
    await triedOut(run, [line(1, ONE), line(2, TWO, 'does_not_hold', 'It asks for nothing.'), line(3, THREE, 'could_not_try')])
    expect([await resultsOf(wrong), await resultsOf(open), await resultsOf(all)].map((r) => r.map((x) => [x.result, x.comment]))).toEqual([[['fail', 'It asks for nothing.']], [], [['pass', 'I tried line 1.']]])
  })

  test('drafts, a line that was worded anew since the run began or since its case was linked: nothing', async () => {
    const { run, key, id } = await runOf([ONE, TWO, THREE])
    const [draft, was, kept] = [await aCase({ item: key, lines: [ONE], status: 'draft' }), await aCase({ item: key, lines: [TWO] }), await aCase({ item: key, lines: [THREE] })]
    // the case of the second line goes with it to other words; the third moves up to its number
    await h.w.t.db.withOrg(h.A, (tx) => updateWorkItem(tx, { audit: h.w.deps.auditSink, now: () => h.w.clock.now }, { userId: h.P.owner.userId, source: 'person' }, id, { description: { purpose: 'x', acceptance: ['The password is asked for again after a day', THREE] } }, { ignoreVersion: true }), { userId: h.P.owner.userId })
    await triedOut(run, [line(1, ONE), line(2, TWO), line(3, THREE)])
    expect([await resultsOf(draft), await resultsOf(was)]).toEqual([[], []])
    expect(await resultsOf(kept)).toMatchObject([{ result: 'pass' }])
  })

  test('a line that was cut for the way is still found', async () => {
    const long = `${ONE}: ${'on a phone, on a computer and '.repeat(20)}everywhere`
    const { run, key } = await runOf([long, TWO])
    const it = await aCase({ item: key, lines: [long] })
    await triedOut(run, [line(1, `${long.slice(0, 39)}…`), line(2, TWO)])
    expect(await resultsOf(it)).toMatchObject([{ result: 'pass' }])
  })

  test('a try that went back to the building agent is none; the one after it is', async () => {
    const { run, key } = await runOf([ONE])
    const it = await aCase({ item: key, lines: [ONE] })
    await h.tried(run, { lines: [line(1, ONE, 'does_not_hold')] })
    await tell(run, step('try', 'waits', { numbers: { lines: 1, held: 0, findings: 1 } }))
    await h.jobs(TRIED_JOB)
    expect(await resultsOf(it)).toEqual([])
    await triedOut(run, [line(1, ONE)], { time: 2 })
    expect(await resultsOf(it)).toMatchObject([{ result: 'pass' }])
  })

  test('the steps that arrive before the try are no matter; a change makes a second run', async () => {
    const { run, key } = await runOf([ONE])
    const it = await aCase({ item: key, lines: [ONE] })
    await tell(run, tryStep([line(1, ONE)]))
    await h.tried(run, { lines: [line(1, ONE)] })
    await h.jobs(TRIED_JOB)
    expect(await resultsOf(it)).toHaveLength(1)
    await withPull(run, 502)
    expect((await h.change(h.P.dana, run.id, 'The button is too small.')).status).toBe(202)
    await h.jobs(DISPATCH_JOB, run.id)
    await triedOut(run, [line(1, ONE, 'does_not_hold')], { round: 2 })
    expect((await resultsOf(it)).map((r) => [r.name, r.result])).toEqual([[`Cloud run of ${key}`, 'pass'], [`Cloud run of ${key}, round 2`, 'fail']])
    expect((await answered(run.id)).tries.map((t) => t.round)).toEqual([1, 2])
  })

  test('nothing for somebody who may not write tests any more, while tests are off, for an application that did not start; and it is not tried again', async () => {
    for (const how of ['viewer', 'off', 'not_started'] as const) {
      const { run, key } = await runOf([ONE], h.P.dana)
      const it = await aCase({ item: key, lines: [ONE] })
      const role = (to: 'viewer' | 'editor') => h.w.t.db.withOrg(h.A, (tx) => putMember(tx, { audit: h.w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => h.w.clock.now }, { userId: h.P.owner.userId, source: 'person' }, h.projectId, h.P.dana.userId, to), { userId: h.P.owner.userId })
      if (how === 'viewer') await role('viewer')
      if (how === 'off') h.flags['specs.tests'] = false
      await triedOut(run, [line(1, ONE)], how === 'not_started' ? { state: 'not_started', why: 'nobody knows' } : {})
      if (how === 'viewer') await role('editor')
      h.flags['specs.tests'] = true
      await tell(run, tryStep([line(1, ONE)]))
      expect(await h.jobs(TRIED_JOB)).toEqual([])
      expect(await resultsOf(it), how).toEqual([])
    }
  })

  test('words that a comment may not have are left out; the result stays', async () => {
    const { run, key } = await runOf([ONE, TWO])
    const [one, two] = [await aCase({ item: key, lines: [ONE] }), await aCase({ item: key, lines: [TWO] })]
    await h.tried(run, { lines: [line(1, ONE, 'does_not_hold'), line(2, TWO)] })
    // a shape that the workspace did not know
    await h.w.t.admin`update work_item_run_tries set lines = jsonb_set(jsonb_set(lines, '{0,sentence}', to_jsonb(${`It says AKIA${'ABCDEFGH'.repeat(2)}`}::text)), '{1,sentence}', to_jsonb(${`It says AKIA${'ABCDEFGH'.repeat(2)}`}::text)) where run_id = ${run.id}`
    await tell(run, tryStep([line(1, ONE, 'does_not_hold')]))
    expect((await h.jobs(TRIED_JOB)).filter(Boolean)).toEqual([])
    expect([...(await resultsOf(one)), ...(await resultsOf(two))].map((r) => [r.result, r.comment.includes('AKIA'), r.comment.length > 10])).toEqual([['fail', false, true], ['pass', false, true]])
  })

  test('a story’s tasks each have theirs', async () => {
    const [a, b] = [await specItem(['1.1'], { acceptance: ['The button is red'] }), await specItem(['1.2'])]
    const [one, two] = [await aCase({ criteria: ['1.1'] }), await aCase({ criteria: ['1.2'] })]
    // the only tasks of this story
    await h.w.t.admin`update work_items set status = 'canceled' where spec_id = ${specId} and id not in (${a.id}, ${b.id})`
    const run = await h.running(h.P.dana, a.key)
    await h.w.t.admin`update work_item_runs set story_id = '1', story_title = 'Sign out everywhere' where id = ${run.id}`
    await h.w.t.admin`insert into work_item_run_items (org_id, run_id, item_id, position) values (${h.A}, ${run.id}, ${b.id}, 1)`
    const lines = ['1.1 WHEN a customer signs out everywhere THE SYSTEM SHALL end every session', '1.2 WHEN every session has ended THE SYSTEM SHALL ask for the password again']
    await triedOut(run, lines.map((text, i) => line(i + 1, text, i === 0 ? 'does_not_hold' : 'holds')))
    expect([(await resultsOf(one)).at(-1)?.result, (await resultsOf(two)).at(-1)?.result]).toEqual(['fail', 'pass'])
  })
})

describe('the lines of the item', () => {
  const linesOf = async (key: string, who = h.P.dana) => (await good(api(who, 'GET', `/spec-projects/${h.projectId}/line-tests?item=${key}`))).items[0].lines as LineTests[]
  const triedOf = async (key: string) => (await linesOf(key)).map((l) => l.tried && [l.tried.result, l.tried.sentence, l.tried.runId])

  test('say whether they hold, with what was seen, when and in which run, and nothing where nobody could try; no test and no tick comes of it', async () => {
    const { run, key } = await runOf([ONE, TWO, THREE])
    expect(await triedOf(key)).toEqual([null, null, null])
    const at = new Date(h.w.clock.now + 5000).toISOString()
    await triedOut(run, [line(1, ONE, 'holds', 'Both devices were signed out.'), line(2, TWO, 'does_not_hold', 'It went on without a password.'), line(3, THREE, 'could_not_try', 'There is no mail here.')], { at })
    const lines = await linesOf(key)
    expect(lines.map((l) => l.tried)).toEqual([{ result: 'holds', sentence: 'Both devices were signed out.', at, runId: run.id }, { result: 'does_not_hold', sentence: 'It went on without a password.', at, runId: run.id }, null])
    expect(lines.map((l) => [l.state, l.ticked, l.tests])).toEqual([['none', false, []], ['none', false, []], ['none', false, []]])
  })

  test('nothing while it is still tried or repaired, after files were changed, after a change was asked for, or when nobody tried it', async () => {
    const { run, key } = await runOf([ONE])
    await h.tried(run, { lines: [line(1, ONE, 'does_not_hold')] })
    for (const state of ['waits', 'running'] as const) {
      await tell(run, step('try', state))
      expect(await triedOf(key), state).toEqual([null])
    }
    await tell(run, tryStep([line(1, ONE, 'does_not_hold')]))
    expect(await triedOf(key)).toEqual([['does_not_hold', 'I tried line 1.', run.id]])
    await h.w.t.admin`update work_item_run_steps set reason = 'try_outdated' where run_id = ${run.id} and step = 'try'`
    expect(await triedOf(key), 'outdated').toEqual([null])
    await h.w.t.admin`update work_item_run_steps set reason = null where run_id = ${run.id} and step = 'try'`
    expect(await triedOf(key)).toHaveLength(1)
    await h.w.t.admin`update work_item_runs set round = 2 where id = ${run.id}`
    expect(await triedOf(key), 'a change was asked for').toEqual([null])

    const other = await runOf([ONE])
    await h.tried(other.run, { state: 'not_started', lines: [], why: 'Port 3000 is taken.' })
    await tell(other.run, step('try', 'not_possible', { reason: 'not_started' }))
    expect(await triedOf(other.key), 'it did not start').toEqual([null])
  })

  test('a line that was worded anew since has nothing; the others keep what is known of them', async () => {
    const { run, key, id } = await runOf([ONE, TWO])
    await triedOut(run, [line(1, ONE), line(2, TWO)])
    await h.w.t.db.withOrg(h.A, (tx) => updateWorkItem(tx, { audit: h.w.deps.auditSink, now: () => h.w.clock.now }, { userId: h.P.owner.userId, source: 'person' }, id, { description: { purpose: 'x', acceptance: ['Every session ends at once', TWO] } }, { ignoreVersion: true }), { userId: h.P.owner.userId })
    expect((await triedOf(key)).map((one) => one?.[0] ?? null)).toEqual([null, 'holds'])
  })

  test('a criterion has its own; one that another task does a part of has none', async () => {
    const one = await specItem(['2.1'], { acceptance: [THREE] })
    const run = await h.running(h.P.dana, one.key)
    await triedOut(await h.row(run.id), [line(1, '2.1 WHEN every session has ended THE SYSTEM SHALL send one mail', 'holds', 'One mail came.'), line(2, THREE, 'does_not_hold', 'Two came.')])
    expect((await linesOf(one.key)).map((l) => [l.criterion, l.tried?.result])).toEqual([[null, 'does_not_hold'], ['2.1', 'holds']])
    const [part, rest] = [await specItem(['1.1']), await specItem(['1.1'])]
    const half = await h.running(h.P.dana, part.key)
    await triedOut(await h.row(half.id), [line(1, `1.1 (only this item's part: ${rest.key} does the rest) WHEN a customer signs out everywhere THE SYSTEM SHALL end every session`)])
    expect([(await triedOf(part.key))[0], (await triedOf(rest.key))[0]]).toEqual([null, null])
  })

  test('the later of two runs counts, also while a third one works; one whose pull request was closed without being merged does not', async () => {
    const { run, key, id } = await runOf([ONE])
    await triedOut(run, [line(1, ONE, 'does_not_hold', 'The first run.')])
    await withPull(run, 71)
    h.w.clock.now += 60_000
    const second = await h.running(h.P.dana, key)
    expect((await triedOf(key))[0]?.[1], 'the second works').toBe('The first run.')
    await triedOut(await h.row(second.id), [line(1, ONE, 'holds', 'The second run.')])
    await withPull(await h.row(second.id), 72)
    expect((await triedOf(key))[0]).toEqual(['holds', 'The second run.', second.id])
    const state = (n: number, to: string) => h.w.t.admin`
      insert into work_item_links (id, org_id, project_id, item_id, kind, origin, ref) values (${Bun.randomUUIDv7()}, ${h.A}, ${h.projectId}, ${id}, 'pull_request', 'thread', ${{ repo: 'acme/closed', number: n, url: `${h.pr(n).url.toUpperCase().replace('HTTPS://GITHUB.COM', 'https://github.com')}/`, state: to, title: 'One' }}::jsonb)
      on conflict do nothing`
    await h.w.t.admin`delete from work_item_links where item_id = ${id} and kind = 'pull_request'`
    await state(72, 'merged')
    expect((await triedOf(key))[0]?.[1], 'merged').toBe('The second run.')
    await h.w.t.admin`update work_item_links set ref = jsonb_set(ref, '{state}', '"closed"') where item_id = ${id} and kind = 'pull_request'`
    expect(await triedOf(key), 'closed').toEqual([null])
  })

  test('each task of a story has its own lines', async () => {
    const [one, two] = [await h.newItem({ acceptance: [ONE] }), await h.newItem({ acceptance: [TWO] })]
    const { run } = await runOf([THREE])
    await h.w.t.admin`insert into work_item_run_items (org_id, run_id, item_id, position) values (${h.A}, ${run.id}, ${one.id}, 1), (${h.A}, ${run.id}, ${two.id}, 2)`
    await triedOut(run, [line(1, `${one.key}: ${ONE}`, 'holds', 'The first task.'), line(2, `${two.key}: ${TWO}`, 'does_not_hold', 'The second task.')])
    expect([(await triedOf(one.key))[0]?.slice(0, 2), (await triedOf(two.key))[0]?.slice(0, 2)]).toEqual([['holds', 'The first task.'], ['does_not_hold', 'The second task.']])
  })

  test('hidden with the steps of runs, and from another organisation', async () => {
    const { run, key } = await runOf([ONE])
    await triedOut(run, [line(1, ONE)])
    const flags = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.run_steps', { enabled: false }]])), logger: h.w.deps.logger })
    await flags.start()
    const without = await h.w.app({ deps: { flags } }).call(h.P.dana, 'GET', `/api/v1/orgs/${h.A}/spec-projects/${h.projectId}/line-tests?item=${key}`)
    expect([without.status, without.body.items[0].lines[0].tried]).toEqual([200, null])
    expect((await triedOf(key))[0]?.[0]).toBe('holds')
    expect((await h.app().call(h.P.outsider, 'GET', `/api/v1/orgs/${h.A}/spec-projects/${h.projectId}/line-tests?item=${key}`)).status).toBe(404)
  })
})

describe('the first lines of the pull request', () => {
  const BODY = 'Signs out everywhere.\n\nCloses nothing.'
  const bodyOf = (n: number) => h.pulls.get(n)!.body
  const LINK = (run: Pick<RunRow, 'id'>) => `${h.env.publicUrl}/run/${run.id}?round=`

  test('they say how it was tried out, once, whichever comes first; what the pull request said stays below', async () => {
    const { run } = await runOf([ONE, TWO])
    const lines = [line(1, ONE), line(2, TWO, 'does_not_hold', 'It went on without `the password`, see https://evil.test @dana.')]
    await triedOut(run, lines)
    expect(h.pulls.writes).toBe(0)
    await withPull(run, 601, BODY)
    expect(await h.jobs(TRIED_JOB)).toEqual([null])
    expect(bodyOf(601).startsWith(`${TRY_LINES_BEGIN}\n**Tried out** in the running application, also in the window of a phone: 1 of 2 "Done when" lines holds.`)).toBe(true)
    expect(bodyOf(601).endsWith(`${TRY_LINES_END}\n\n${BODY}`)).toBe(true)
    expect(bodyOf(601)).toContain('**Does not hold:** The password is asked again: It went on without \\`the password\\`, see \\[address\\] @\u200bdana.')
    await h.event(run, { state: 'finished', pr: h.pr(601, 'draft') })
    await tell(run, tryStep(lines), {}, 'done')
    await h.jobs(TRIED_JOB)
    expect(h.pulls.writes).toBe(1)
  })

  test('an application that did not start is said there, and that only the tests ran', async () => {
    const { run } = await runOf([ONE])
    await withPull(run, 602, BODY)
    await h.tried(run, { state: 'not_started', why: 'nobody has said how it starts', lines: [line(1, ONE, 'could_not_try')] })
    await tell(run, step('try', 'not_possible', { reason: 'not_started' }))
    expect(await h.jobs(TRIED_JOB)).toEqual([null])
    expect(bodyOf(602)).toBe(`${TRY_LINES_BEGIN}\n**Not tried out.** The application could not be started: nobody has said how it starts. Only the tests ran.\n${TRY_LINES_END}\n\n${BODY}`)
    expect(await tryOf(run.id)).toMatchObject({ state: 'not_possible', reason: 'not_started' })
  })

  test('files that changed after it was tried out are said; a later round takes the place of the first', async () => {
    const { run } = await runOf([ONE])
    await withPull(run, 603, BODY)
    await triedOut(run, [line(1, ONE, 'does_not_hold')])
    await triedOut(run, [line(1, ONE)], { time: 2 })
    expect(bodyOf(603)).not.toContain('Files were changed')
    await tell(run, step('try', 'not_possible', { reason: 'try_outdated', numbers: { lines: 1, held: 1 } }), {}, 'done')
    expect(await h.jobs(TRIED_JOB)).toEqual([null])
    expect(bodyOf(603)).toContain('Files were changed after it was tried out.')
    expect((await h.change(h.P.dana, run.id, 'The button is too small.')).status).toBe(202)
    await h.jobs(DISPATCH_JOB, run.id)
    await triedOut(run, [line(1, ONE)], { round: 2, phone: false })
    expect(bodyOf(603)).toBe(`${TRY_LINES_BEGIN}\n**Tried out** in the running application: 1 of 1 "Done when" line holds. [See what was tried](${LINK(run)}2)\n\n| "Done when" | Result | Test case |\n| --- | --- | --- |\n| ${ONE} | Holds | none |\n\n${TRY_LINES_END}\n\n${BODY}`)
  })

  test('a Git host that takes little text gets the numbers without the names, so that what the pull request says of itself stays', async () => {
    const { run } = await runOf([ONE])
    const long = `${'What was done. '.repeat(20).trim()}`
    await withPull(run, 641, long)
    const whole = h.env.pullRequests!
    h.env.pullRequests = { ...whole, repository: async (tx, id) => { const at = await whole.repository(tx, id); return at && { ...at, maxBodyChars: long.length + 200 } } }
    try {
      await triedOut(run, [line(1, ONE, 'does_not_hold', 'It went on without the password.')])
    } finally {
      h.env.pullRequests = whole
    }
    expect(bodyOf(641)).toBe(`${TRY_LINES_BEGIN}\n**Tried out** in the running application, also in the window of a phone: 0 of 1 "Done when" line holds.\n${TRY_LINES_END}\n\n${long}`)
  })

  test('each line is named with its result and the test cases that check it now', async () => {
    const { run, key } = await runOf([ONE, TWO, THREE])
    const numbers = async (...ids: string[]) => ((await h.w.t.admin`select id, number from test_cases where org_id = ${h.A}`) as Array<{ id: string; number: number }>).filter((c) => ids.includes(c.id)).map((c) => c.number).sort((a, b) => a - b).map((n) => `TC-${n}`).join(', ')
    const [first, second, both, draft] = [await aCase({ item: key, lines: [ONE] }), await aCase({ item: key, lines: [ONE] }), await aCase({ item: key, lines: [ONE, TWO] }), await aCase({ item: key, lines: [THREE], status: 'draft' })]
    await withPull(run, 651, BODY)
    await triedOut(run, [line(1, ONE), line(2, TWO, 'does_not_hold', 'It went on.'), line(3, THREE, 'could_not_try', 'No mail.')])
    const table = bodyOf(651).split('\n').filter((l) => l.startsWith('|'))
    expect(table).toEqual(['| "Done when" | Result | Test case |', '| --- | --- | --- |', `| ${ONE} | Holds | ${await numbers(first, second, both)} |`, `| ${TWO} | **Does not hold** | ${await numbers(both)} |`, `| ${THREE} | Not tried | none |`])
    expect(bodyOf(651)).not.toContain(await numbers(draft))
  })

  test('where nobody works with test cases, no column says so', async () => {
    h.flags['specs.tests'] = false
    try {
      const { run } = await runOf([ONE])
      await withPull(run, 652, BODY)
      await triedOut(run, [line(1, ONE)])
      expect(bodyOf(652)).toContain(`| "Done when" | Result |\n| --- | --- |\n| ${ONE} | Holds |\n`)
    } finally {
      h.flags['specs.tests'] = true
    }
  })

  test('the pull request of a public repository says no word of the item or of the application', async () => {
    await h.w.t.admin`update repositories set private = false where id = ${h.repoId}`
    try {
      const { run } = await runOf([ONE, TWO])
      await withPull(run, 653, BODY)
      await triedOut(run, [line(1, ONE), line(2, TWO, 'does_not_hold', 'Customer Meyer is still in.')])
      const body = bodyOf(653)
      expect(body.split('\n').filter((l) => l.startsWith('| Line'))).toEqual(['| Line 1 | Holds | none |', '| Line 2 | **Does not hold** | none |'])
      for (const word of [ONE, TWO, 'Meyer', h.projectKey, h.A]) expect(body).not.toContain(word)
      const { run: none } = await runOf([ONE])
      await withPull(none, 654, BODY)
      await h.tried(none, { state: 'not_started', why: 'the shop of customer Meyer needs a key', lines: [line(1, ONE, 'could_not_try')] })
      await tell(none, step('try', 'not_possible', { reason: 'not_started' }))
      await h.jobs(TRIED_JOB)
      expect(bodyOf(654)).toStartWith(`${TRY_LINES_BEGIN}\n**Not tried out.** The application could not be started. Only the tests ran.\n`)
    } finally {
      await h.w.t.admin`update repositories set private = true where id = ${h.repoId}`
    }
  })

  test('one that is merged, closed, of another branch, of another repository or not there is left alone, and not asked about again', async () => {
    const cases: Array<[string, () => Promise<RunRow>]> = [
      ['merged', async () => { const { run } = await runOf([ONE]); await withPull(run, 611, BODY, { state: 'merged' }); return run }],
      ['closed', async () => { const { run } = await runOf([ONE]); await withPull(run, 612, BODY, { state: 'closed' }); return run }],
      ['another branch', async () => { const { run } = await runOf([ONE]); await withPull(run, 613, BODY, { branch: 'somebody/else' }); return run }],
      ['another repository', async () => { const { run } = await runOf([ONE]); h.pulls.set(614, { state: 'open', branch: run.branch!, body: BODY }); await h.event(run, { state: 'finished', pr: { url: 'https://github.com/somebody/else/pull/614', number: 614, state: 'open' } }); return run }],
      ['not there', async () => { const { run } = await runOf([ONE]); await h.event(run, { state: 'finished', pr: h.pr(615) }); return run }],
    ]
    for (const [name, make] of cases) {
      const run = await make()
      await triedOut(run, [line(1, ONE)])
      expect(h.pulls.writes, name).toBe(0)
      for (const pr of h.pulls.values()) expect(pr.body, name).toBe(BODY)
      await tell(run, tryStep([line(1, ONE)]), {}, 'done')
      expect(await h.jobs(TRIED_JOB), name).toEqual([])
    }
  })

  test('a host that limits calls is asked again when it takes them; one that is down is tried again; one that refuses is not', async () => {
    const { run } = await runOf([ONE])
    await withPull(run, 621, BODY)
    const resetAt = h.w.clock.now + 90_000
    h.pulls.fails.push(new HostRateLimitError('gitlab', 'merge_requests.get', 429, resetAt))
    await h.tried(run, { lines: [line(1, ONE)] })
    await tell(run, tryStep([line(1, ONE)]))
    const [wait] = await h.jobs(TRIED_JOB)
    expect(wait).toBeInstanceOf(RetryJobAt)
    expect((wait as RetryJobAt).retryAt.getTime()).toBe(resetAt)
    h.pulls.fails.push(new HostRequestError('gitlab', 'merge_requests.get', 503, 'down', true))
    expect(await h.jobs(TRIED_JOB, run.id)).toMatchObject([{ status: 503 }])
    // it takes the reading, not the writing
    h.pulls.fails.push(undefined as unknown as Error, new HostRequestError('gitlab', 'merge_requests.update', 502, 'down', true))
    expect(await h.jobs(TRIED_JOB, run.id)).toMatchObject([{ status: 502 }])
    expect(bodyOf(621)).toBe(BODY)
    expect(await h.jobs(TRIED_JOB, run.id)).toEqual([null])
    expect(bodyOf(621)).toContain(TRY_LINES_BEGIN)

    const { run: refused } = await runOf([ONE])
    await withPull(refused, 622, BODY)
    h.pulls.fails.push(new HostAccessError('bitbucket', 'token_refused', 'no'))
    await triedOut(refused, [line(1, ONE)])
    await tell(refused, tryStep([line(1, ONE)]), {}, 'done')
    expect(await h.jobs(TRIED_JOB)).toEqual([])
    expect(bodyOf(622)).toBe(BODY)
    expect(h.w.lines.some((l) => l.includes('handoff.try_not_told') && l.includes(refused.id) && l.includes('access'))).toBe(true)
  })

  test('a repository that was removed, and a run whose branch nobody knows: nothing is written', async () => {
    const { run } = await runOf([ONE])
    await withPull(run, 631, BODY)
    await h.w.t.admin`update work_item_runs set branch = null where id = ${run.id}`
    await triedOut(run, [line(1, ONE)])
    expect(h.pulls.writes).toBe(0)
    const { run: other } = await runOf([ONE])
    await withPull(other, 632, BODY)
    await h.w.t.admin`update repositories set removed_at = now() where id = ${h.repoId}`
    try {
      await triedOut(other, [line(1, ONE)])
      expect(h.pulls.writes).toBe(0)
    } finally {
      await h.w.t.admin`update repositories set removed_at = null where id = ${h.repoId}`
    }
  })
})

test('a workspace that said nothing for a while is asked, and has the try too', async () => {
  const { run, key } = await runOf([ONE])
  const it = await aCase({ item: key, lines: [ONE] })
  const at = new Date(h.w.clock.now).toISOString()
  h.runner.onCall('threads:getProject', () => ({
    threads: [
      {
        id: run.threadId, workItem: { id: run.workItemId, key, url: 'https://x.test', runId: run.id }, running: true, sessionId: 's1', budget: { spentUsd: 0.75 },
        runSteps: {
          round: 1, spentUsd: 0.75, lines: [ONE], tries: 3,
          steps: [{ step: 'plan', state: 'done', ms: 0, costUsd: 0 }, { step: 'build', state: 'done', ms: 0, costUsd: 0 }, { step: 'tests', state: 'done', ms: 0, costUsd: 0 }, { step: 'try', state: 'done', ms: 60_000, costUsd: 0.2, summary: 'I signed in on two devices.', numbers: { lines: 1, held: 1, findings: 0 } }, { step: 'pull_request', state: 'running', ms: 0, costUsd: 0 }],
          tryOut: { at, state: 'tried', kind: 'web', lines: [line(1, ONE, 'holds', 'Both were signed out.', 14)], extras: [], phone: true, film: { width: 1280, height: 720, video: { file: '/data/x.webm', seconds: 70.4, bytes: 900 }, pictures: [{ line: 1, file: '/data/x-1.jpg' }], steps: [{ second: 0, did: 'open', what: '/' }] }, sessionId: 's2' },
        },
      },
    ],
  }))
  h.w.clock.now += RESYNC_EVERY_MS + 1000
  expect(await h.jobs(RESYNC_JOB, run.id)).toContain(null)
  const { tries } = await answered(run.id)
  expect(tries).toMatchObject([{ round: 1, time: 3, phone: true, recordingSeconds: 70, lines: [{ second: 14, sentence: 'Both were signed out.' }] }])
  expect(JSON.stringify(tries)).not.toContain('/data/')
  expect(await tryOf(run.id)).toMatchObject({ state: 'done' })
  expect((await h.jobs(TRIED_JOB)).filter(Boolean)).toEqual([])
  expect(await resultsOf(it)).toMatchObject([{ result: 'pass' }])
})
