/**
 * CWK-2: the six steps of a cloud run that builds a work item, in the words everybody reads: plan, build, a second agent
 * checks, tests, tries it out, pull request. The workspace's runner reports them (`work_item_thread.steps`,
 * `internal/runner-events.ts`); the platform keeps one row for each step of each round and takes a step as done only where
 * what it was told with it says so (`apps/platform-api/src/handoff/steps.ts`).
 *
 * A round is one pass of the run: the first one, and one more each time a person asks for a change. A later round has no
 * plan of its own.
 */
import { z } from 'zod'
import { Id, Timestamp } from './common.ts'
import { CLOUD_RUN_STEP_MODELS_MAX, CloudRunStepModel } from './model-words.ts'

/** In the order they are shown and done. */
export const CLOUD_RUN_STEPS = ['plan', 'build', 'check', 'tests', 'try', 'pull_request'] as const
export type CloudRunStepName = (typeof CLOUD_RUN_STEPS)[number]

/** `waits`: not begun. `not_possible`: it could not be done, and the run went on. `stopped`: the run ended while it was at work. */
export const CLOUD_RUN_STEP_STATES = ['waits', 'running', 'done', 'not_possible', 'failed', 'stopped'] as const
export type CloudRunStepState = (typeof CLOUD_RUN_STEP_STATES)[number]

/** Why a step is `not_possible` or `failed`, when the platform or the runner knows it; else the step's summary says it. */
export const CLOUD_RUN_STEP_REASONS = [
  /** The step does not exist here yet: it is not shown. */
  'not_set_up',
  /** The run was asked to open no pull request. */
  'not_wanted',
  /** The agent built without the two readers having answered first. */
  'no_plan',
  /** No file was changed. */
  'nothing_changed',
  /** No test ran. */
  'no_tests',
  /** Tests ran; how many passed could not be read from what they wrote. */
  'tests_unread',
  /** The last run of the tests had failures. */
  'tests_failed',
  /** Files were changed after the last run of the tests. */
  'tests_outdated',
  /** The run ended without a pull request. */
  'no_pull_request',
  /** The Git host did not take the branch. */
  'push_refused',
  /** The pull request does not have the last changes. */
  'not_pushed',
  /** Said to be done; the pull request is still being looked up. */
  'awaits_pull_request',
  /** The second agent gave no usable answer. */
  'not_checked',
  /** What the checks of a run may cost was used up before the second agent had read the change. */
  'check_budget',
  /** The second agent looked as often as it may, and something that stops the change is left: the pull request names it. */
  'findings_left',
  /** Files were changed after the second agent read them. */
  'check_outdated',
  /** Tries it out: the application did not start. */
  'not_started',
  /** A line does not hold in the running application. */
  'does_not_hold',
  /** Nothing could be tried: no browser, no AI model, or no line can be seen from outside. */
  'not_tried',
  /** Files were changed after it was tried out. */
  'try_outdated',
] as const
export type CloudRunStepReason = (typeof CLOUD_RUN_STEP_REASONS)[number]

export const CLOUD_RUN_STEP_LIMITS = {
  /** The rounds of a run: the first, and one for each change a person asks for. */
  rounds: 20,
  summaryChars: 300,
  /** The plan as the agent gives it, before it is a comment on the item. */
  planChars: 3500,
  /** What a person asks to be changed. */
  changeChars: 4000,
} as const

/** What the checks of a second agent left for the person. */
export const CLOUD_RUN_LEFT_LIMITS = { lines: 20, textChars: 600, placeChars: 400, ruleChars: 200 } as const
/** How much a finding weighs: it stops the change, it should be put right, or it is good to know. */
export const CLOUD_RUN_LEFT_WEIGHTS = ['stops', 'should', 'note'] as const
export type CloudRunLeftWeight = (typeof CLOUD_RUN_LEFT_WEIGHTS)[number]
/** Why nobody checked the change. `ended`: the run was over before. */
export const CLOUD_RUN_NOT_CHECKED = ['budget', 'no_answer', 'unreadable', 'ended'] as const
export type CloudRunNotChecked = (typeof CLOUD_RUN_NOT_CHECKED)[number]

export const CloudRunLeftLine = z.strictObject({
  weight: z.enum(CLOUD_RUN_LEFT_WEIGHTS),
  /** The number of the "Done when" line that it is about (1 for the first), else the rule. */
  criterion: z.int().min(1).max(200).optional(),
  rule: z.string().min(1).max(CLOUD_RUN_LEFT_LIMITS.ruleChars).optional(),
  /** Where in the change: `src/basket.ts:41`. */
  place: z.string().min(1).max(CLOUD_RUN_LEFT_LIMITS.placeChars).optional(),
  /** What is wrong and how it shows: an agent's words, secrets masked. */
  text: z.string().min(1).max(CLOUD_RUN_LEFT_LIMITS.textChars),
})
export type CloudRunLeftLine = z.infer<typeof CloudRunLeftLine>

export const CloudRunLeft = z.strictObject({
  /** When the thread reported. */
  at: Timestamp,
  /** Only when no check came to an answer. */
  notChecked: z.enum(CLOUD_RUN_NOT_CHECKED).optional(),
  /** What stops the change comes first. */
  lines: z.array(CloudRunLeftLine).max(CLOUD_RUN_LEFT_LIMITS.lines),
  /** How many more there are. */
  more: z.int().min(1).max(10_000).optional(),
})
export type CloudRunLeft = z.infer<typeof CloudRunLeft>

const count = z.int().min(0).max(10_000_000).optional()

/** What a step counted. Each number is there only when it was counted. */
export const CloudRunStepNumbers = z.strictObject({
  /** Plan: how many agents read and answered, and what they had to read. */
  readers: count,
  requirements: count,
  designs: count,
  meetings: count,
  documents: count,
  filesRead: count,
  /** Build: what the branch changes against its base, as the pull request shows it, in every round. */
  files: count,
  added: count,
  removed: count,
  /** Tests: the last run. `newTests`: tests that the branch adds. */
  passed: count,
  failed: count,
  skipped: count,
  total: count,
  newTests: count,
  /** A second agent checks, tries it out: how often, and what they found that stops the change. `left`: what of it the last one still found. */
  rounds: count,
  findings: count,
  left: count,
  /** Tries it out: the "Done when" lines, and those that hold in the running application. */
  lines: count,
  held: count,
})
export type CloudRunStepNumbers = z.infer<typeof CloudRunStepNumbers>

export const CloudRunStep = z.strictObject({
  round: z.int().min(1).max(CLOUD_RUN_STEP_LIMITS.rounds),
  step: z.enum(CLOUD_RUN_STEPS),
  state: z.enum(CLOUD_RUN_STEP_STATES),
  reason: z.enum(CLOUD_RUN_STEP_REASONS).nullable(),
  startedAt: Timestamp.nullable(),
  endedAt: Timestamp.nullable(),
  /** Since when it is at work without a break; null while it is not, or while the run waits for a person. */
  activeSince: Timestamp.nullable(),
  /** The seconds it was at work before `activeSince`. */
  seconds: z.int().min(0),
  /** One or two sentences, secrets masked. */
  summary: z.string().max(CLOUD_RUN_STEP_LIMITS.summaryChars).nullable(),
  numbers: CloudRunStepNumbers,
  /** US dollars; null for who may not see costs. */
  costUsd: z.number().min(0).nullable(),
  /** CWK-7: which models did it; none where the workspace did not say. */
  models: z.array(CloudRunStepModel).max(CLOUD_RUN_STEP_MODELS_MAX),
})
export type CloudRunStep = z.infer<typeof CloudRunStep>

/** A change that a person asked for, and the round it began. */
export const CloudRunChange = z.strictObject({
  round: z.int().min(2).max(CLOUD_RUN_STEP_LIMITS.rounds),
  text: z.string().max(CLOUD_RUN_STEP_LIMITS.changeChars),
  /** Null once that person's account is deleted. */
  askedBy: Id.nullable(),
  askedByName: z.string().max(200).nullable(),
  at: Timestamp,
})
export type CloudRunChange = z.infer<typeof CloudRunChange>

export const AskForChangeBody = z.strictObject({
  text: z.string().trim().min(1).max(CLOUD_RUN_STEP_LIMITS.changeChars),
})
export type AskForChangeBody = z.input<typeof AskForChangeBody>

/** What is left of the parts of a step that a person never sees: a step that does not exist here yet. */
export const isShownStep = (step: Pick<CloudRunStep, 'reason'>): boolean => step.reason !== 'not_set_up'
