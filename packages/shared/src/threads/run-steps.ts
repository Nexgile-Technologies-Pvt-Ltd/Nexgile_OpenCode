/**
 * CWK-2: the steps of a cloud run that builds a work item, as its thread keeps them: plan, build, tests, pull request (a second
 * agent that checks and one that tries it out are steps that later work adds). They are part of the thread's record, so a restart
 * of the workspace keeps them, and the host's `work_item_thread.steps` event is made of them.
 *
 * - A round is one pass: the first, and one more for each change a person asks for (`beginRunRound`). A later round has no plan.
 * - One step is at work at a time. Its time runs only while the thread works (`restRunSteps`, `resumeRunSteps`): not while it waits
 *   for a person.
 * - What the thread spends goes to the step at work, else to the last one that was (`spendOnRunStep`), so the steps' costs together
 *   are always what the thread spent.
 * - Whether a step is done is not the agent's word: `judgeRunStep` decides from what the app saw itself (`RunStepFacts`): the two
 *   agents that read have answered, files differ from the branch the work started from, the last run of the tests passed and nothing
 *   changed after it, the pull request is there and has the last commit.
 *
 * The names, states, reasons and limits are the platform's (`packages/platform-client/src/schemas/cloud-run-steps.ts`); a test of
 * server-core holds the two equal, because this package does not depend on that one.
 *
 * Pure and browser-safe. The functions change the record they are given (a draft of `updateThreads`).
 */
import { z } from 'zod'

export const RUN_STEPS = ['plan', 'build', 'check', 'tests', 'try', 'pull_request'] as const
export type RunStepName = (typeof RUN_STEPS)[number]
export const RUN_STEP_STATES = ['waits', 'running', 'done', 'not_possible', 'failed', 'stopped'] as const
export type RunStepState = (typeof RUN_STEP_STATES)[number]
export const RUN_STEP_REASONS = ['not_set_up', 'not_wanted', 'no_plan', 'nothing_changed', 'no_tests', 'tests_unread', 'tests_failed', 'tests_outdated', 'no_pull_request', 'push_refused', 'not_pushed', 'awaits_pull_request'] as const
export type RunStepReason = (typeof RUN_STEP_REASONS)[number]
export const RUN_STEP_LIMITS = { rounds: 20, summaryChars: 300, planChars: 3500, changeChars: 4000 } as const

/** The steps that a workspace does today, in their order. */
export const RUN_STEPS_HERE = ['plan', 'build', 'tests', 'pull_request'] as const satisfies readonly RunStepName[]
/** The steps that the agent reports (`report_step`); the app finds the pull request itself. */
export const REPORTED_RUN_STEPS = ['plan', 'build', 'tests'] as const satisfies readonly RunStepName[]
export type ReportedRunStep = (typeof REPORTED_RUN_STEPS)[number]
/** The agents that read before anything is changed. */
export const RUN_PLAN_READERS = 2

const count = z.number().int().min(0).max(10_000_000).optional()
export const runStepNumbersSchema = z.object({
  readers: count, requirements: count, designs: count, meetings: count, documents: count, filesRead: count,
  files: count, added: count, removed: count,
  passed: count, failed: count, skipped: count, total: count, newTests: count,
  rounds: count, findings: count,
})
export type RunStepNumbers = z.infer<typeof runStepNumbersSchema>

const iso = z.string().min(1)
export const runStepSchema = z.object({
  step: z.enum(RUN_STEPS),
  state: z.enum(RUN_STEP_STATES),
  reason: z.enum(RUN_STEP_REASONS).optional(),
  startedAt: iso.optional(),
  endedAt: iso.optional(),
  /** Since when it is at work without a break. */
  activeSince: iso.optional(),
  /** Milliseconds it was at work before `activeSince`. */
  ms: z.number().min(0),
  summary: z.string().optional(),
  numbers: runStepNumbersSchema.optional(),
  costUsd: z.number().min(0),
})
export type RunStep = z.infer<typeof runStepSchema>

/** The run of the tests that counts (`countTestRun`). */
export const runTestsSchema = z.object({
  at: iso,
  /** Its numbers; absent: tests ran, and how many passed could not be read. */
  passed: count, failed: count, skipped: count, total: count,
  /** Which command it was, as a short mark: the same command again always counts. */
  command: z.string(),
  /** What the checkout held when it ended (Git's tree). */
  tree: z.string().optional(),
})
export type RunTests = z.infer<typeof runTestsSchema>

export const threadRunStepsSchema = z.object({
  round: z.number().int().min(1).max(RUN_STEP_LIMITS.rounds),
  steps: z.array(runStepSchema).min(1).max(RUN_STEPS.length),
  /** What the thread had spent when it was last given to a step, in all rounds (USD). */
  spentUsd: z.number().min(0),
  /** The agent's plan (Markdown). The platform posts it on the item, once. */
  plan: z.string().optional(),
  tests: runTestsSchema.optional().catch(undefined),
  /** The Git host refused the last push. */
  pushRefused: z.boolean().optional(),
  /** What the checkout held when a later round began (Git's tree): it has built something once that differs. */
  fromTree: z.string().optional(),
  /** The thread reported, so its steps have ended: more to do in the same round begins the build again. */
  ended: z.boolean().optional(),
  /** What a person asked for reached the thread's chat (rounds after the first). */
  asked: z.boolean().optional(),
})
export type ThreadRunSteps = z.infer<typeof threadRunStepsSchema>

const usd4 = (n: number): number => Math.round(Math.max(0, n) * 10_000) / 10_000

/** The steps of a round, before anything worked: the first is at work from now on. */
export function beginRunRound(input: { round: number; at: string; opensPullRequest: boolean; spentUsd?: number; fromTree?: string }): ThreadRunSteps {
  const steps = RUN_STEPS_HERE.filter(step => input.round === 1 || step !== 'plan').map((step): RunStep => (
    step === 'pull_request' && !input.opensPullRequest ? { step, state: 'not_possible', reason: 'not_wanted', ms: 0, costUsd: 0 } : { step, state: 'waits', ms: 0, costUsd: 0 }
  ))
  const record: ThreadRunSteps = {
    round: input.round,
    steps,
    spentUsd: usd4(input.spentUsd ?? 0),
    ...(input.fromTree ? { fromTree: input.fromTree } : {}),
  }
  beginRunStep(record, steps[0]!.step, input.at)
  return record
}

export const runStepOf = (record: ThreadRunSteps, step: RunStepName): RunStep | undefined => record.steps.find(s => s.step === step)
/** The step at work, also while the thread waits for a person. */
export const runStepAtWork = (record: ThreadRunSteps): RunStep | undefined => record.steps.find(s => s.state === 'running')

/** The time since `activeSince` is part of the step's own time now. */
function stopClock(step: RunStep, at: string): void {
  if (step.activeSince) step.ms += Math.max(0, Date.parse(at) - Date.parse(step.activeSince)) || 0
  step.activeSince = undefined
}

/** `step` is at work from `at` on. Another that is still at work ends as it stands, which is not a way to be done: `stopped`. */
export function beginRunStep(record: ThreadRunSteps, step: RunStepName, at: string): void {
  const next = runStepOf(record, step)
  if (!next || next.reason === 'not_wanted') return
  for (const other of record.steps) {
    if (other === next || other.state !== 'running') continue
    stopClock(other, at)
    Object.assign(other, { state: 'stopped', endedAt: at } satisfies Partial<RunStep>)
  }
  if (next.state === 'running' && next.activeSince) return
  next.state = 'running'
  next.reason = undefined
  next.startedAt ??= at
  next.endedAt = undefined
  next.activeSince = at
}

/** How a step ended. Its numbers and words stay when none are given. */
export function endRunStep(record: ThreadRunSteps, step: RunStepName, how: { state: RunStepState; reason?: RunStepReason; summary?: string; numbers?: RunStepNumbers }, at: string): void {
  const row = runStepOf(record, step)
  if (!row || row.reason === 'not_wanted') return
  stopClock(row, at)
  row.startedAt ??= at
  row.endedAt = how.state === 'running' ? undefined : (row.endedAt ?? at)
  row.state = how.state
  row.reason = how.reason
  if (how.summary) row.summary = how.summary
  if (how.numbers) row.numbers = { ...row.numbers, ...how.numbers }
}

/** The thread stopped working (it waits for a person, or its turn is over): no step's time runs. True when one's did. */
export function restRunSteps(record: ThreadRunSteps, at: string): boolean {
  const row = runStepAtWork(record)
  if (!row?.activeSince) return false
  stopClock(row, at)
  return true
}

/**
 * The thread works again: the step at work goes on. A thread that had reported (`ended`) was given more to do in the same round (words
 * in its chat, a failed check of its pull request), so it builds again; how it ends is looked at anew. True when something changed.
 */
export function resumeRunSteps(record: ThreadRunSteps, at: string): boolean {
  const row = runStepAtWork(record)
  if (row?.activeSince && !record.ended) return false
  if (record.ended) {
    record.ended = undefined
    beginRunStep(record, 'build', at)
  } else if (row) row.activeSince = at
  else return false
  return true
}

/** What the thread has spent now: the part no step has yet goes to the one at work, else to the one that ended last. True when it did. */
export function spendOnRunStep(record: ThreadRunSteps, spentUsd: number): boolean {
  const more = usd4(spentUsd - record.spentUsd)
  if (more <= 0) return false
  const began = record.steps.filter(s => s.startedAt)
  const row = runStepAtWork(record) ?? began.sort((a, b) => Date.parse(b.endedAt ?? b.startedAt!) - Date.parse(a.endedAt ?? a.startedAt!))[0] ?? record.steps[0]!
  row.costUsd = usd4(row.costUsd + more)
  record.spentUsd = usd4(spentUsd)
  return true
}

// ─── What is true of a step ─────────────────────────────────────────────────

/** What the app saw itself. */
export interface RunStepFacts {
  /** The agents that were sent to read, and answered. */
  readers: number
  /** What they read. */
  read?: RunStepNumbers
  /** What the branch changes against its base. */
  changes: { files: number; added: number; removed: number }
  /** A later round: something differs from what was there when it began. Absent: the first round. */
  changedInRound?: boolean
  tests?: RunTests
  /** Files that matter to the tests changed after they ran. */
  changedSinceTests: boolean
  /** Tests that the changes add. */
  newTests: number
  pr: boolean
  /** The Git host has the last commit, and nothing is left uncommitted. */
  pushed: boolean
  pushRefused: boolean
}

export interface RunStepVerdict {
  state: RunStepState
  reason?: RunStepReason
  numbers?: RunStepNumbers
}

/** How a step stands by what the app saw: `done` only with what shows it. */
export function judgeRunStep(step: RunStepName, facts: RunStepFacts): RunStepVerdict {
  switch (step) {
    case 'plan': {
      const numbers = { ...facts.read, readers: facts.readers }
      return facts.readers >= RUN_PLAN_READERS ? { state: 'done', numbers } : { state: 'not_possible', reason: 'no_plan', numbers }
    }
    case 'build':
      return facts.changes.files > 0 && facts.changedInRound !== false ? { state: 'done', numbers: { ...facts.changes } } : { state: 'not_possible', reason: 'nothing_changed', numbers: { ...facts.changes } }
    case 'tests': {
      const { tests } = facts
      if (!tests) return { state: 'not_possible', reason: 'no_tests' }
      const numbers = { ...testNumbers(tests), newTests: facts.newTests }
      if (tests.total === undefined) return { state: 'not_possible', reason: 'tests_unread', numbers: { newTests: facts.newTests } }
      if ((tests.failed ?? 0) > 0) return { state: 'failed', reason: 'tests_failed', numbers }
      if (!tests.passed) return { state: 'not_possible', reason: 'no_tests', numbers }
      return facts.changedSinceTests ? { state: 'not_possible', reason: 'tests_outdated', numbers } : { state: 'done', numbers }
    }
    case 'pull_request':
      if (facts.pushRefused) return { state: 'failed', reason: 'push_refused' }
      if (!facts.pr) return { state: 'running' }
      return facts.pushed ? { state: 'done' } : { state: 'failed', reason: 'not_pushed' }
    default:
      return { state: 'not_possible', reason: 'not_set_up' }
  }
}

/** The numbers of a run of tests as the step shows them. */
export function testNumbers(tests: RunTests): RunStepNumbers {
  return tests.total === undefined ? {} : { passed: tests.passed ?? 0, failed: tests.failed ?? 0, skipped: tests.skipped ?? 0, total: tests.total }
}

/**
 * Which run of the tests counts after `next`: the last one, but a run of a few of them does not take the place of a run of more. An agent
 * that ran all of them (14 of 22 passed) and then one file of them (8 of 8) has not shown that the 22 pass; the same command again, or one
 * that runs as many, has.
 */
export function countTestRun(before: RunTests | undefined, next: RunTests): RunTests {
  if (!before || before.command === next.command || before.total === undefined) return next
  return next.total !== undefined && next.total >= before.total ? next : before
}

// ─── What the platform is told ──────────────────────────────────────────────

export interface WorkItemThreadSteps {
  runId: string
  threadId: string
  round: number
  steps: Array<{ step: RunStepName; state: RunStepState; reason?: RunStepReason; startedAt?: string; endedAt?: string; activeSince?: string; seconds: number; summary?: string; numbers?: RunStepNumbers; costUsd: number }>
  spentUsd: number
  plan?: string
  at: string
}

/** The steps of a work item's thread as its host tells them, or null for a thread without steps. */
export function workItemThreadSteps(thread: { id: string; workItem?: { runId: string }; runSteps?: ThreadRunSteps }, now: Date): WorkItemThreadSteps | null {
  const { runSteps: record, workItem } = thread
  if (!record || !workItem) return null
  return {
    runId: workItem.runId,
    threadId: thread.id,
    round: record.round,
    steps: record.steps.map(s => ({
      step: s.step,
      state: s.state,
      ...(s.reason ? { reason: s.reason } : {}),
      ...(s.startedAt ? { startedAt: s.startedAt } : {}),
      ...(s.endedAt ? { endedAt: s.endedAt } : {}),
      ...(s.activeSince ? { activeSince: s.activeSince } : {}),
      seconds: Math.round(s.ms / 1000),
      ...(s.summary ? { summary: s.summary } : {}),
      ...(s.numbers && Object.values(s.numbers).some(n => n !== undefined) ? { numbers: Object.fromEntries(Object.entries(s.numbers).filter(([, n]) => n !== undefined)) } : {}),
      costUsd: s.costUsd,
    })),
    spentUsd: record.spentUsd,
    ...(record.plan && runStepOf(record, 'plan')?.state === 'done' ? { plan: record.plan } : {}),
    at: now.toISOString(),
  }
}

/** What tells one report of the steps from the next, without what they cost: that alone is told less often. */
export function workItemThreadStepsKey(told: WorkItemThreadSteps): string {
  return JSON.stringify([told.round, told.steps.map(s => [s.step, s.state, s.reason ?? '', s.activeSince ?? '', s.seconds, s.summary ?? '', s.numbers ?? {}])])
}

/** `told` with its plan cut so that it takes at most `maxBytes` as JSON. Without one that has no room. */
export function withinBytes(told: WorkItemThreadSteps, maxBytes: number): WorkItemThreadSteps {
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length
  if (!told.plan || bytes(told) <= maxBytes) return told
  const { plan, ...rest } = told
  const note = '\n\n[The plan is longer.]'
  const chars = [...plan]
  let low = 0
  let high = chars.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (bytes({ ...rest, plan: chars.slice(0, middle).join('') + note }) <= maxBytes) low = middle
    else high = middle - 1
  }
  return low > 100 ? { ...rest, plan: chars.slice(0, low).join('') + note } : rest
}
