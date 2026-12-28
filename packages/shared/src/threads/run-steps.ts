/**
 * CWK-2: the steps of a cloud run that builds a work item, as its thread keeps them: plan, build, a second agent checks (CWK-3,
 * `run-check.ts`; only where the platform asks for it), tests, try (CWK-4: a third agent tries it out in the running application), pull
 * request. They are part of the thread's record, so a restart
 * of the workspace keeps them, and the host's `work_item_thread.steps` event is made of them.
 *
 * - A round is one pass: the first, and one more for each change a person asks for (`beginRunRound`). A later round has no plan.
 * - One step is at work at a time. Its time runs only while the thread works (`restRunSteps`, `resumeRunSteps`): not while it waits
 *   for a person.
 * - What the thread spends goes to the step at work, else to the last one that was (`spendOnRunStep`), so the steps' costs together
 *   are always what the thread spent.
 * - Whether a step is done is not the agent's word: `judgeRunStep` decides from what the app saw itself (`RunStepFacts`): the two
 *   agents that read have answered, files differ from the branch the work started from, a second agent read the change as it is and
 *   found nothing that stops it, the last run of the tests passed and nothing changed after it, each line that was tried in the
 *   application holds and nothing changed after that, the pull request is there and has the last commit.
 *
 * The names, states, reasons and limits are the platform's (`packages/platform-client/src/schemas/cloud-run-steps.ts`); a test of
 * server-core holds the two equal, because this package does not depend on that one.
 *
 * Pure and browser-safe. The functions change the record they are given (a draft of `updateThreads`).
 */
import { z } from 'zod'
import { runCheckSchema, runLeftSchema, stops, type RunCheck, type RunLeft } from './run-findings.ts'
import { cutRunLeft } from './run-left.ts'
import { addStepModel, runModelSeenSchema, RUN_STEP_MODELS_MAX, runStepModelSchema, usedSince, type GivenRunModel, type RunModelRole, type RunModels, type RunModelUse, type RunStepModel } from './run-models.ts'
import { countTry, judgeTryOut, startFileSchema, tryOutSchema, TRY_OUT_LIMITS, type TryOut } from './try-out.ts'

export const RUN_STEPS = ['plan', 'build', 'check', 'tests', 'try', 'pull_request'] as const
export type RunStepName = (typeof RUN_STEPS)[number]
export const RUN_STEP_STATES = ['waits', 'running', 'done', 'not_possible', 'failed', 'stopped'] as const
export type RunStepState = (typeof RUN_STEP_STATES)[number]
export const RUN_STEP_REASONS = ['not_set_up', 'not_wanted', 'no_plan', 'nothing_changed', 'no_tests', 'tests_unread', 'tests_failed', 'tests_outdated', 'no_pull_request', 'push_refused', 'not_pushed', 'awaits_pull_request',
  'not_checked', 'check_budget', 'findings_left', 'check_outdated', 'not_started', 'does_not_hold', 'not_tried', 'try_outdated'] as const
export type RunStepReason = (typeof RUN_STEP_REASONS)[number]
export const RUN_STEP_LIMITS = { rounds: 20, summaryChars: 300, planChars: 3500, changeChars: 4000 } as const

/** The steps that a workspace does today, in their order. One that the platform does not ask to check leaves `check` out, one without a browser and a place to run the application leaves `try` out. */
export const RUN_STEPS_HERE = ['plan', 'build', 'check', 'tests', 'try', 'pull_request'] as const satisfies readonly RunStepName[]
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
  rounds: count, findings: count, left: count,
  lines: count, held: count,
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
  /** CWK-7: which model did it, and what each cost. */
  models: z.array(runStepModelSchema).max(RUN_STEP_MODELS_MAX).optional().catch(undefined),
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
  /** CWK-7: what each of its agents had used then. */
  seen: runModelSeenSchema.optional().catch(undefined),
  /** The agent's plan (Markdown). The platform posts it on the item, once. */
  plan: z.string().optional(),
  tests: runTestsSchema.optional().catch(undefined),
  /** The checks of this round (CWK-3). */
  check: runCheckSchema.optional().catch(undefined),
  /** What they left for the person, once the thread has reported. */
  left: runLeftSchema.optional().catch(undefined),
  /** What the checks of all rounds cost (USD). It is part of `spentUsd`. */
  checkSpentUsd: z.number().min(0).optional(),
  /** CWK-7: the same for what the app asked a model beside the check: the sentence on the pull request. */
  asideSpentUsd: z.number().min(0).optional(),
  /** The Git host refused the last push. */
  pushRefused: z.boolean().optional(),
  /** What the checkout held when a later round began (Git's tree): it has built something once that differs. */
  fromTree: z.string().optional(),
  /** The thread reported, so its steps have ended: more to do in the same round begins the build again. */
  ended: z.boolean().optional(),
  /** What a person asked for reached the thread's chat (rounds after the first). */
  asked: z.boolean().optional(),
  /** CWK-4: what has to be true in the running application: the item's acceptance criteria, as they were when the run began. */
  lines: z.array(z.string()).optional(),
  /** The words that a person asked for a change with, in this round. */
  askedFor: z.string().optional(),
  /** The last time it was tried out in this round, and how often it was. */
  tryOut: tryOutSchema.optional().catch(undefined),
  tries: z.number().int().min(0).optional(),
  /** How often of these what does not hold went back to the building agent. */
  sentBack: z.number().int().min(0).optional(),
  /** What the building agent said about the start of the application and where to look: a try that the app begins itself needs it too. */
  said: startFileSchema.partial().optional().catch(undefined),
  lookAt: z.string().optional(),
  /** The agent was asked once how the application starts, after it had reported without saying it. */
  askedHow: z.boolean().optional(),
  /** This run wrote `.nexgile/start.json` with what was found, for its pull request to propose: a project is asked once. */
  proposedStart: z.boolean().optional(),
})
export type ThreadRunSteps = z.infer<typeof threadRunStepsSchema>

const usd4 = (n: number): number => Math.round(Math.max(0, n) * 10_000) / 10_000

/** The steps of a round, before anything worked: the first is at work from now on. */
export function beginRunRound(input: { round: number; at: string; opensPullRequest: boolean; checks?: boolean; spentUsd?: number; fromTree?: string; triesOut?: boolean; lines?: readonly string[]; askedFor?: string; before?: ThreadRunSteps }): ThreadRunSteps {
  const { before } = input
  const lines = (input.lines ?? before?.lines ?? []).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, TRY_OUT_LIMITS.lines).map(line => line.slice(0, TRY_OUT_LIMITS.lineChars))
  const triesOut = input.triesOut ?? before?.steps.some(row => row.step === 'try') ?? false
  const left: Partial<Record<RunStepName, boolean>> = { plan: input.round !== 1, check: !input.checks, try: !triesOut }
  const steps = RUN_STEPS_HERE.filter(step => !left[step]).map((step): RunStep => (
    step === 'pull_request' && !input.opensPullRequest ? { step, state: 'not_possible', reason: 'not_wanted', ms: 0, costUsd: 0 } : { step, state: 'waits', ms: 0, costUsd: 0 }
  ))
  const record: ThreadRunSteps = {
    round: input.round,
    steps,
    spentUsd: usd4(input.spentUsd ?? 0),
    ...(before?.seen ? { seen: before.seen } : {}),
    ...(before?.checkSpentUsd ? { checkSpentUsd: before.checkSpentUsd } : {}),
    ...(before?.asideSpentUsd ? { asideSpentUsd: before.asideSpentUsd } : {}),
    ...(input.fromTree ? { fromTree: input.fromTree } : {}),
    ...(lines.length ? { lines } : {}),
    ...(input.askedFor ? { askedFor: input.askedFor } : {}),
    // How it starts does not change with a round
    ...(before?.said ? { said: before.said } : {}),
    ...(before?.proposedStart ? { proposedStart: true } : {}),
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

/**
 * `step` is at work from `at` on. One before it that is still at work ends as it stands, which is not a way to be done: `stopped`. One after
 * it waits again: its turn comes once this one is over.
 */
export function beginRunStep(record: ThreadRunSteps, step: RunStepName, at: string): void {
  const next = runStepOf(record, step)
  if (!next || next.reason === 'not_wanted') return
  let passed = false
  for (const other of record.steps) {
    if (other === next) passed = true
    if (other === next || other.state !== 'running') continue
    if (passed) waitAgain(record, other.step, at)
    else {
      stopClock(other, at)
      Object.assign(other, { state: 'stopped', endedAt: at } satisfies Partial<RunStep>)
    }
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

/**
 * A step has to be done again once those before it are: its time, numbers and words stay until then. One at work stays at work, unless
 * the work before it goes on from `at`.
 */
export function waitAgain(record: ThreadRunSteps, step: RunStepName, at?: string): void {
  const row = runStepOf(record, step)
  if (!row || row.reason === 'not_wanted' || (row.state === 'running' && !at)) return
  if (at) stopClock(row, at)
  row.state = 'waits'
  row.reason = undefined
  row.endedAt = undefined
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

/** Where what was spent since the last look belongs: the step at work, else the one that ended last. */
function spendingStep(record: ThreadRunSteps): RunStep {
  const began = record.steps.filter(s => s.startedAt)
  return runStepAtWork(record) ?? began.sort((a, b) => Date.parse(b.endedAt ?? b.startedAt!) - Date.parse(a.endedAt ?? a.startedAt!))[0] ?? record.steps[0]!
}

/** What the thread has spent now: the part no step has yet goes to the one at work, else to the one that ended last. True when it did. */
export function spendOnRunStep(record: ThreadRunSteps, spentUsd: number): boolean {
  const more = usd4(spentUsd - record.spentUsd)
  if (more <= 0) return false
  const row = spendingStep(record)
  row.costUsd = usd4(row.costUsd + more)
  record.spentUsd = usd4(spentUsd)
  return true
}

/** CWK-7: the step that an agent of the run works for: whoever reads for the plan, whoever checks, and so on; the one that builds, for the step at work. */
function stepOfAgent(record: ThreadRunSteps, role: RunModelRole, since?: string): RunStep {
  const its = ({ readers: 'plan', checker: 'check', tester: 'try', summary: 'pull_request' } as const satisfies Record<Exclude<RunModelRole, 'builder'>, RunStepName>)[role as Exclude<RunModelRole, 'builder'>]
  const row = its && runStepOf(record, its)
  // Agents that read are also sent once the plan is over, for the step at work then
  const inTime = role !== 'readers' || !row?.endedAt || !since || since <= row.endedAt
  return row?.startedAt && inTime ? row : spendingStep(record)
}

/**
 * What an agent used more is part of its step, with its model. `aside`: a request of the app itself, beside the thread's chats (the check,
 * the summary), which no chat counts.
 */
export function useModelOnRunStep(record: ThreadRunSteps, use: Pick<RunModelUse, 'role' | 'model' | 'usd' | 'since'> & { aside?: boolean }, given: GivenRunModel | undefined): void {
  const row = stepOfAgent(record, use.role, use.since)
  row.models = addStepModel(row.models ?? [], use, given)
  row.costUsd = usd4(row.costUsd + use.usd)
  record.spentUsd = usd4(record.spentUsd + use.usd)
  if (!use.aside) return
  if (use.role === 'checker') record.checkSpentUsd = (record.checkSpentUsd ?? 0) + use.usd
  else record.asideSpentUsd = (record.asideSpentUsd ?? 0) + use.usd
}

/** The same for the thread's chats: `uses` is what each has used until now. Call it before `spendOnRunStep`, which takes what is left. */
export function useModelsOnRunStep(record: ThreadRunSteps, uses: readonly RunModelUse[], given: RunModels | undefined): boolean {
  const more = usedSince(uses, record.seen ?? {})
  if (more.length === 0) return false
  // Steps from before models were counted: what they cost is with them already
  if (record.seen || record.spentUsd === 0) for (const use of more) useModelOnRunStep(record, use, given?.[use.role])
  record.seen = { ...record.seen, ...Object.fromEntries(more.map(({ key }) => [key, seenOf(uses.find(use => use.key === key)!, record.seen?.[key])])) }
  return true
}
const seenOf = (use: RunModelUse, before: { usd: number; tokens: number } | undefined) => ({ usd: Math.max(use.usd, before?.usd ?? 0), tokens: Math.max(use.tokens, before?.tokens ?? 0) })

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
  /** The checks of this round (CWK-3). */
  check?: RunCheck
  /** Files that matter changed after the last check. */
  changedSinceCheck?: boolean
  /** Tests that the changes add. */
  newTests: number
  /** The last time it was tried out in the running application, and whether files that matter changed after it. */
  tryOut?: TryOut
  changedSinceTry?: boolean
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
    case 'check': {
      const { check } = facts
      if (facts.changes.files === 0 || facts.changedInRound === false) return { state: 'not_possible', reason: 'nothing_changed' }
      return judgeRunCheck(check, facts.changedSinceCheck === true)
    }
    case 'tests': {
      const { tests } = facts
      if (!tests) return { state: 'not_possible', reason: 'no_tests' }
      const numbers = { ...testNumbers(tests), newTests: facts.newTests }
      if (tests.total === undefined) return { state: 'not_possible', reason: 'tests_unread', numbers: { newTests: facts.newTests } }
      if ((tests.failed ?? 0) > 0) return { state: 'failed', reason: 'tests_failed', numbers }
      if (!tests.passed) return { state: 'not_possible', reason: 'no_tests', numbers }
      return facts.changedSinceTests ? { state: 'not_possible', reason: 'tests_outdated', numbers } : { state: 'done', numbers }
    }
    case 'try':
      return { ...judgeTryOut(facts.tryOut, facts.changedSinceTry === true), ...(facts.tryOut ? { numbers: tryNumbers(facts.tryOut) } : {}) }
    case 'pull_request':
      if (facts.pushRefused) return { state: 'failed', reason: 'push_refused' }
      if (!facts.pr) return { state: 'running' }
      return facts.pushed ? { state: 'done' } : { state: 'failed', reason: 'not_pushed' }
    default:
      return { state: 'not_possible', reason: 'not_set_up' }
  }
}

/** How the step of the second agent stands: `done` only when one read the change as it is now and nothing is left that stops it. */
export function judgeRunCheck(check: RunCheck | undefined, changedSince: boolean): RunStepVerdict {
  if (!check?.rounds) return { state: 'not_possible', reason: check?.notChecked === 'budget' ? 'check_budget' : 'not_checked' }
  const numbers = checkNumbers(check)
  if (numbers.left) return { state: 'failed', reason: 'findings_left', numbers }
  return changedSince ? { state: 'not_possible', reason: 'check_outdated', numbers } : { state: 'done', numbers }
}

/** The numbers of the checks: how many there were, what they found that stops, what of it is left, and how much of the change was read. */
export function checkNumbers(check: RunCheck): RunStepNumbers {
  return {
    rounds: check.rounds, findings: check.found.length, left: check.findings.filter(stops).length,
    ...(check.files !== undefined && check.filesRead !== undefined ? { files: check.files, filesRead: check.filesRead } : {}),
  }
}

/** The numbers of a run of tests as the step shows them. */
export function testNumbers(tests: RunTests): RunStepNumbers {
  return tests.total === undefined ? {} : { passed: tests.passed ?? 0, failed: tests.failed ?? 0, skipped: tests.skipped ?? 0, total: tests.total }
}

/** The numbers of a try as the step shows them: its lines, those that hold, and what went wrong. */
export function tryNumbers(tryOut: Pick<TryOut, 'state' | 'lines' | 'extras'>): RunStepNumbers {
  if (tryOut.state !== 'tried') return {}
  const { total, held, notHeld } = countTry(tryOut.lines)
  return { lines: total, held, findings: notHeld + tryOut.extras.filter(extra => extra.result === 'does_not_hold').length }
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
  steps: Array<{ step: RunStepName; state: RunStepState; reason?: RunStepReason; startedAt?: string; endedAt?: string; activeSince?: string; seconds: number; summary?: string; numbers?: RunStepNumbers; costUsd: number; models?: RunStepModel[] }>
  spentUsd: number
  plan?: string
  /** What the checks of the round left for the person: once the thread has reported, and nothing goes on. */
  left?: RunLeft
  at: string
}

/** The steps of a work item's thread as its host tells them, or null for a thread without steps. */
export function workItemThreadSteps(thread: { id: string; workItem?: { runId: string }; runSteps?: ThreadRunSteps; runModels?: RunModels }, now: Date): WorkItemThreadSteps | null {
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
      // only for a platform that names models: one of before knows no such thing and would refuse the report
      ...(thread.runModels && s.models?.length ? { models: s.models } : {}),
    })),
    spentUsd: record.spentUsd,
    ...(record.plan && runStepOf(record, 'plan')?.state === 'done' ? { plan: record.plan } : {}),
    ...(record.left && record.ended ? { left: record.left } : {}),
    at: now.toISOString(),
  }
}

/** How the application was tried out, as the platform is told it (`work_item_thread.tried`): once for each time. */
export interface WorkItemThreadTry {
  runId: string
  threadId: string
  round: number
  /** Which time in the round, from 1. */
  time: number
  state: TryOut['state']
  kind: TryOut['kind']
  why?: string
  lines: Array<Pick<TryOut['lines'][number], 'line' | 'text' | 'result' | 'sentence' | 'second'>>
  extras: TryOut['extras']
  phone: boolean
  /** Hosts outside the workspace that it asked for and did not get. */
  refused: string[]
  /** The length of its film in seconds, when there is one (CWK-5). */
  recordingSeconds?: number
  at: string
}

/** The last try of a thread's round, or null when there was none. */
export function workItemThreadTry(thread: { id: string; workItem?: { runId: string }; runSteps?: ThreadRunSteps }): WorkItemThreadTry | null {
  const { runSteps: record, workItem } = thread
  const tryOut = record?.tryOut
  if (!record || !workItem || !tryOut) return null
  return {
    runId: workItem.runId,
    threadId: thread.id,
    round: record.round,
    time: Math.max(1, record.tries ?? 1),
    state: tryOut.state,
    kind: tryOut.kind,
    ...(tryOut.why ? { why: tryOut.why } : {}),
    lines: tryOut.lines.map(({ line, text, result, sentence, second }) => ({ line, text, result, sentence, ...(second !== undefined ? { second } : {}) })),
    extras: tryOut.extras,
    phone: tryOut.phone === true,
    refused: tryOut.refused ?? [],
    ...(tryOut.film?.video ? { recordingSeconds: Math.round(tryOut.film.video.seconds) } : {}),
    at: tryOut.at,
  }
}

const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/** `tried` with its texts cut so that it takes at most `maxBytes` as JSON: the lines' own words first, which the item has too. */
export function tryWithinBytes(tried: WorkItemThreadTry, maxBytes: number): WorkItemThreadTry {
  let told = tried
  for (const [text, sentence] of [[300, 300], [160, 300], [80, 200], [40, 120], [40, 60], [20, 40], [10, 20]] as const) {
    if (jsonBytes(told) <= maxBytes) return told
    const cut = (words: string, max: number) => ([...words].length > max ? `${[...words].slice(0, max - 1).join('')}…` : words)
    told = {
      ...tried,
      lines: tried.lines.map(line => ({ ...line, text: cut(line.text, text), sentence: cut(line.sentence, sentence) })),
      extras: tried.extras.map(extra => ({ ...extra, what: cut(extra.what, text), sentence: cut(extra.sentence, sentence) })),
    }
  }
  return told
}

/** What tells one report of the steps from the next, without what they cost: that alone is told less often. */
export function workItemThreadStepsKey(told: WorkItemThreadSteps): string {
  return JSON.stringify([told.round, told.steps.map(s => [s.step, s.state, s.reason ?? '', s.activeSince ?? '', s.seconds, s.summary ?? '', s.numbers ?? {}, s.models?.map(m => [m.role, m.model]) ?? []]), told.left ?? null])
}

/**
 * `told` with what the checks left, and then its plan, cut so that it takes at most `maxBytes` as JSON. Without a plan that has no room, and
 * without the names of the models where the steps alone have none.
 */
export function withinBytes(told: WorkItemThreadSteps, maxBytes: number): WorkItemThreadSteps {
  if (jsonBytes(told) <= maxBytes) return told
  const { plan, left, ...all } = told
  const steps = jsonBytes(all) <= maxBytes ? all : { ...all, steps: all.steps.map(({ models: _models, ...step }) => step) }
  const rest = left ? { ...steps, left: cutRunLeft(left, cut => jsonBytes({ ...steps, left: cut }) <= maxBytes) } : steps
  if (!plan) return rest
  const note = '\n\n[The plan is longer.]'
  const chars = [...plan]
  let low = 0
  let high = chars.length
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (jsonBytes({ ...rest, plan: chars.slice(0, middle).join('') + note }) <= maxBytes) low = middle
    else high = middle - 1
  }
  return low > 100 ? { ...rest, plan: chars.slice(0, low).join('') + note } : rest
}
