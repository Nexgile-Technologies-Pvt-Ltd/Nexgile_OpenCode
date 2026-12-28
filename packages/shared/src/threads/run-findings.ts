/**
 * CWK-3: the checks of a cloud run as its thread keeps them (`ThreadRunSteps.check`), and how much of them there may be. Apart from
 * `run-check.ts`, which asks and words them, because the thread's record is read where that is not (`types.ts` → `run-steps.ts`).
 */
import { z } from 'zod'

/** How often a change is looked at in one round of a run. */
export const RUN_CHECK_ROUNDS = 3
/** The part of the run's budget that all its checks together may cost. */
export const RUN_CHECK_BUDGET_SHARE = 0.25
/** How often a check may give no usable answer before the step says "not checked". */
export const RUN_CHECK_SILENT_MAX = 2
/** The longest part of a change that one checker gets, in characters. */
export const CHECK_PART_CHARS = 60_000
/** The most parts of one change that are read; what is beyond them is named. */
export const CHECK_PARTS_MAX = 6
/** The most findings that are kept of one check. */
export const CHECK_FINDINGS_MAX = 10
/** The most files that a question, a record or a text names. */
export const FILES_NAMED = 40

export const RUN_FINDING_WEIGHTS = ['stops', 'should', 'note'] as const
export type RunFindingWeight = (typeof RUN_FINDING_WEIGHTS)[number]

const line = (max: number) => z.string().min(1).max(max)
export const runFindingSchema = z.object({
  weight: z.enum(RUN_FINDING_WEIGHTS),
  /** The number of the "Done when" line that it breaks (1 for the first). */
  criterion: z.number().int().min(1).max(200).optional(),
  /** The rule it breaks, when it is none of the lines. */
  rule: line(200).optional(),
  file: line(400).optional(),
  line: z.number().int().min(1).optional(),
  /** What is wrong. */
  problem: line(600),
  /** How it shows: what somebody does, and what comes of it. */
  shows: line(600).optional(),
  /** The same for people who do not read code; it goes on after "Found that". */
  short: line(160).optional(),
})
export type RunFinding = z.infer<typeof runFindingSchema>

/** A finding that the builder left as it is, with why. */
export const runClaimSchema = z.object({ finding: runFindingSchema, because: line(400) })
export type RunClaim = z.infer<typeof runClaimSchema>

/** The checks of a round, as the thread keeps them. */
export const runCheckSchema = z.object({
  /** The checks that came to an answer. */
  rounds: z.number().int().min(0).max(RUN_CHECK_ROUNDS),
  /** The checks that came to none. */
  silent: z.number().int().min(0).optional(),
  /** Why the last check came to none. */
  notChecked: z.enum(['budget', 'no_answer', 'unreadable']).optional(),
  /** What the last checker found. */
  findings: z.array(runFindingSchema).max(CHECK_FINDINGS_MAX * CHECK_PARTS_MAX),
  /** What all checkers of the round found that stops, in the words for people. */
  found: z.array(z.string()).max(50),
  /** What the builder said of findings of the last check. */
  claims: z.array(runClaimSchema).max(CHECK_FINDINGS_MAX * CHECK_PARTS_MAX).optional(),
  /** What the checkout held when it was last checked (Git's tree). Absent: another check has to look, whatever the checkout holds. */
  tree: z.string().optional(),
  /** The files of the change that the last checker had, of how many; `notRead` names the others. */
  files: z.number().int().min(0).optional(),
  filesRead: z.number().int().min(0).optional(),
  notRead: z.array(z.string()).max(FILES_NAMED).optional(),
  /** The item has no "Done when" lines: the check went by the requirement. */
  noCriteria: z.boolean().optional(),
})
export type RunCheck = z.infer<typeof runCheckSchema>

/** How much of what is left is kept and told. */
export const RUN_LEFT_LIMITS = { lines: 20, textChars: 600, placeChars: 400, ruleChars: 200 } as const

/** Something that the checks of a round left for the person. */
export const runLeftLineSchema = z.object({
  weight: z.enum(RUN_FINDING_WEIGHTS),
  /** The number of the "Done when" line it is about, else the rule. */
  criterion: z.number().int().min(1).max(200).optional(),
  rule: line(RUN_LEFT_LIMITS.ruleChars).optional(),
  /** `src/basket.ts:41` */
  place: line(RUN_LEFT_LIMITS.placeChars).optional(),
  text: line(RUN_LEFT_LIMITS.textChars),
})
export type RunLeftLine = z.infer<typeof runLeftLineSchema>

/** Why nobody checked the change. `ended`: the run was over before. */
export const RUN_NOT_CHECKED = ['budget', 'no_answer', 'unreadable', 'ended'] as const

/** What the checks of a round left when the thread reported, for the pull request and the run's page. */
export const runLeftSchema = z.object({
  at: z.string(),
  /** Only when no check came to an answer. */
  notChecked: z.enum(RUN_NOT_CHECKED).optional(),
  lines: z.array(runLeftLineSchema).max(RUN_LEFT_LIMITS.lines),
  /** How many more there are than `lines`. */
  more: z.number().int().min(1).optional(),
})
export type RunLeft = z.infer<typeof runLeftSchema>

/** What one check came to. */
export type RunCheckResult =
  | { state: 'checked'; findings: RunFinding[]; files: number; filesRead: number; notRead: string[] }
  /** `why`: the budget for checks is used up; no usable answer came; the run was stopped; nothing in the change can be read. */
  | { state: 'not_checked'; why: 'budget' | 'no_answer' | 'stopped' | 'unreadable'; note: string }

export const stops = (finding: Pick<RunFinding, 'weight'>): boolean => finding.weight === 'stops'
