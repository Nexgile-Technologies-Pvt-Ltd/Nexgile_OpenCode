/**
 * Thread records of an OpenCode Project (THR-01, issue #142).
 *
 * A project that runs threads keeps them inside its own folder, next to `config.json`:
 *
 * ```
 * {workspace}/projects/{slug}/
 *   config.json        the project (name, goal, folder, instructions...)
 *   threads/
 *     chat.jsonl       the project chat: one entry per line, appended
 *     threads.json     the threads: title, task, state, report
 * ```
 *
 * The record format follows the Coding Agent's (`~/.nexgile/projects/_threaded/<id>/chat.jsonl`
 * and `threads.json`, `packages/types/src/projects.ts`), field for field where a field exists
 * here, so shared tooling reads both. OpenCode runs a thread as a session of the project, so a
 * thread names its `sessionId` where the reference names its `taskId`.
 *
 * Pure and browser-safe: the renderer draws the chat and the Threads tab from these.
 */

import { z } from 'zod'
import { THREAD_ISOLATIONS } from './settings.ts'
import { projectModelChoiceSchema } from './project-settings.ts'
import { THINKING_LEVEL_IDS } from '../agent/thinking-levels.ts'
import { REPLY_QUOTE_MAX } from '../sessions/reply-to.ts'
import type { RequestsBy } from './pull-requests.ts'
import { threadMachineSchema, threadMemoryNoteSchema, threadWorksOnSchema, type ThreadMachinesOffer } from './machines.ts'
import { incidentReportSchema } from './incident-report.ts'
import { AI_TROUBLES } from './ai-trouble.ts'
import { MEASURE_LIMITS, measurementSchema } from '../security-scan/measure.ts'
import { runModelsSchema } from './run-models.ts'
import { threadRunStepsSchema } from './run-steps.ts'
import { BOT_REASONS } from '../git/person-git.ts'
import { prWantsSchema } from './pr-holds.ts'
import { plannedStackSchema, stackNewsSchema, stackPlaceSchema, stackSizeSchema } from './stack-place.ts'

/** The version of `threads.json`; a newer one is refused, never half-read or overwritten. */
export const THREADS_STATE_VERSION = 1

/** A thread's title, at most this long (the reference's `THREADS_TITLE_MAX`). */
export const THREADS_TITLE_MAX = 80

const nonEmpty = z.string().min(1)
const isoTime = z.string().min(1)

/** AUT-1: the start from outside that a run came from (`TaskStartMark`). A kind that this release does not know is kept as it is. */
const taskStartMarkSchema = z.object({ id: nonEmpty, kind: nonEmpty, number: z.number().int().min(1), trigger: z.string().max(64).optional(), title: z.string().max(200).optional() })

// ─── Threads ────────────────────────────────────────────────────────────────

/** How a thread's work ended, in its report (the reference's `threadOutcomeSchema`). */
export const THREAD_OUTCOMES = ['finished', 'blocked', 'failed', 'stopped'] as const
export const threadOutcomeSchema = z.enum(THREAD_OUTCOMES)
export type ThreadOutcome = z.infer<typeof threadOutcomeSchema>

/**
 * THR-14: a journey a thread's own `run_journeys` rerun passed: its animation (`video`) and its
 * Playwright `trace`, in the run's folder outside the repository; `copy`: the video's copy in the
 * project's Library. A trace is never copied (it can hold what a journey typed).
 */
export const threadRecordingSchema = z.object({
  journey: z.string(),
  environment: z.string(),
  at: z.string(),
  video: z.string().optional(),
  trace: z.string().optional(),
  copy: z.string().optional(),
  /** Set as the page reads it: neither the run nor the Library's copy is kept ("Recording no longer kept"). */
  gone: z.boolean().optional(),
})
export type ThreadRecording = z.infer<typeof threadRecordingSchema>

/** ART-01: a delivered file (as the report wrote it) and the Library item it was copied to. */
export const threadDeliveredCopySchema = z.object({
  file: z.string(),
  libraryId: z.string(),
  /** ART-03: the Library version this report delivered, so its card opens that version. */
  version: z.number().int().positive().optional().catch(undefined),
})
export type ThreadDeliveredCopy = z.infer<typeof threadDeliveredCopySchema>

/**
 * What the app itself found about a report, never the thread's words (#343, #344, #345):
 * - `no_report`: its turn ended without `report_to_project` (the report is the app's, Blocked);
 * - `no_change`: it reported Finished, but its worktree has no change since its base;
 * - `not_verified`: Verify threads found its work short of its "Done when" lines after its last
 *   round (it reported Finished; the app records it Blocked);
 * - `tests_failed`, `tests_outdated`, `tests_not_run`: it reported Finished with changed code that has tests, and the last run
 *   of them that the app saw had a failure, was before the last change, or there was none (#2305, `testsSeen`).
 */
export const THREAD_APP_CHECK_KINDS = ['no_report', 'no_change', 'not_verified', 'tests_failed', 'tests_outdated', 'tests_not_run'] as const
export const threadAppCheckSchema = z.object({
  kind: z.enum(THREAD_APP_CHECK_KINDS),
  /** What was found, in a sentence or two (for the coordinator and the card). */
  note: z.string(),
})
export type ThreadAppCheck = z.infer<typeof threadAppCheckSchema>

/** A thread's report: how it ended first, then what it did (the reference's `threadReportSchema`, its core fields). */
export const threadReportSchema = z.object({
  outcome: threadOutcomeSchema,
  /** The result, first: one or two sentences. */
  summary: z.string(),
  /** What it was asked. */
  asked: z.string(),
  /** What it did. */
  did: z.string(),
  /** What it assumed. */
  assumed: z.array(z.string()),
  /** What it could not reach. */
  couldNotReach: z.array(z.string()),
  /** What it waits on, if anything. */
  waitsOn: z.string().optional(),
  /**
   * THR-22: a question it put to the person (a blocked report only): shown as a question card with
   * its suggested answers, a box for the person's own answer and **Send**. The answer reaches it as
   * the person's next message.
   */
  question: z.object({
    text: nonEmpty,
    suggestions: z.array(nonEmpty).max(4),
  }).optional().catch(undefined),
  /**
   * THR-20: a run of a scheduled task that found nothing new (a finished report only): its history
   * reads Nothing new, and no one is told.
   */
  nothingNew: z.boolean().optional().catch(undefined),
  /** Each "Done when" line: met or not, and how it was checked. */
  doneWhen: z.array(z.object({ line: nonEmpty, met: z.boolean(), how: z.string() })),
  /** THR-19: files it made for the person, where it works; copied into the project's Library. */
  delivered: z.array(z.string()).max(50).optional(),
  /**
   * ART-01: the Library copy each delivered file became (set by the app when the report is
   * recorded, never by the thread), so its report card opens that copy.
   */
  deliveredCopies: z.array(threadDeliveredCopySchema).max(50).optional().catch(undefined),
  /**
   * THR-14: screenshots of the pages it changed (a desktop and a phone one each), as files; once
   * copied into the project's Library, the copies.
   */
  screenshots: z.array(z.string()).max(20).optional(),
  /** THR-14: the recordings of the journeys its own reruns passed (never from its words). */
  recordings: z.array(threadRecordingSchema).max(20).optional(),
  /**
   * ART-14: the artifacts it made or changed, by the ids it named, as the app found them when the
   * report was recorded (an id no artifact has is left out).
   */
  artifacts: z.array(z.object({ id: nonEmpty, version: z.number().int().positive(), name: nonEmpty, /** ART-25: its type, for the card's icon. */ type: z.string().optional() })).max(50).optional().catch(undefined),
  /** What the app found about the report itself (set by the runner, never by the thread). */
  appChecks: z.array(threadAppCheckSchema).max(5).optional().catch(undefined),
  /**
   * The outcome the thread reported, when the app records another (`outcome`): a Finished
   * report whose verification failed is recorded Blocked.
   */
  reportedOutcome: threadOutcomeSchema.optional().catch(undefined),
})
export type ThreadReport = z.infer<typeof threadReportSchema>

/** Why a thread stopped without reporting (the reference's `threadStopReasonSchema`, the reasons used here). */
export const threadStopReasonSchema = z.enum(['person', 'coordinator', 'app_closed', 'cost_limit', 'error', 'paused', 'rewound', 'archived', 'rules'])
export type ThreadStopReason = z.infer<typeof threadStopReasonSchema>

/**
 * THR-18: the colors a thread can be marked with from its Overview row, by name (the reference's
 * `THREAD_COLORS`): a stripe on its row and its card that follows the theme.
 */
export const THREAD_COLORS = ['red', 'orange', 'yellow', 'green', 'blue', 'purple'] as const
export const threadColorSchema = z.enum(THREAD_COLORS)
export type ThreadColor = z.infer<typeof threadColorSchema>

/**
 * THR-18: a thread the person snoozed from its Overview row (the reference's `threadSnoozeSchema`).
 * Its row leaves the default view, under **Snoozed**, until `until` passes (absent: until it needs
 * you) or, whatever was chosen, until it needs the person for something new. `seen` holds what it
 * already needed the person for when snoozed (`needsYouKeys`), which does not bring it back.
 */
export const threadSnoozeSchema = z.object({
  at: isoTime,
  until: isoTime.optional(),
  seen: z.array(nonEmpty).max(20).optional(),
})
export type ThreadSnooze = z.infer<typeof threadSnoozeSchema>
/** THR-05: a worktree's setup command (the project's setup command, run once in each new worktree). Its output is kept for the card. */
export const threadSetupSchema = z.object({
  state: z.enum(['running', 'done', 'failed', 'timed_out', 'skipped']),
  /** The command's output, the tail when long. */
  output: z.string().optional(),
  at: isoTime,
})
export type ThreadSetup = z.infer<typeof threadSetupSchema>

/**
 * THR-05: why a thread's worktree stayed when the thread was resolved: it is working, pinned,
 * holds commits no remote has, is in the middle of a merge, has untracked files too large to
 * save, or a step failed (`detail` says which, in git's words).
 */
export const threadWorktreeKeptSchema = z.object({
  reason: z.enum(['working', 'pinned', 'unpushed', 'merging', 'too_large', 'failed']),
  /** For `unpushed`: the commits on its branch that no remote has. */
  unpushed: z.number().int().positive().optional(),
  detail: z.string().optional(),
  at: isoTime,
})
export type ThreadWorktreeKept = z.infer<typeof threadWorktreeKeptSchema>

/** THR-06: the most "Done when" lines a thread takes, and the longest one (the reference's limits). */
export const THREADS_MAX_DONE_WHEN = 10
export const THREADS_DONE_WHEN_MAX = 300
/** THR-06: how often **Verify threads** sends a thread back before it shows with the check's note. */
export const THREAD_VERIFY_ROUNDS = 2

/**
 * THR-06: what **Verify threads** found (the reference's `threadVerificationSchema`): a check, at
 * the end of the thread's turn, of its changes against its "Done when" lines. `passed`: every line
 * is met (`note`: what it noticed besides). `failed`: it sent the thread back with `note`, `rounds`
 * times; after `THREAD_VERIFY_ROUNDS` the thread finishes unverified with the note. `unchecked`:
 * the check could not run or reached no verdict (`note` says why). Cleared when the thread gets new
 * work or its lines change.
 */
export const threadVerificationSchema = z.object({
  state: z.enum(['passed', 'failed', 'unchecked']),
  rounds: z.number().int().min(0),
  note: z.string().optional(),
  at: isoTime,
})
export type ThreadVerification = z.infer<typeof threadVerificationSchema>

/** THR-06: one finding of **Second opinion before review**. */
export const secondOpinionFindingSchema = z.object({
  /** The file it is about, relative to the thread's folder; absent: the change as a whole. */
  file: nonEmpty.optional(),
  line: z.number().int().positive().optional(),
  problem: nonEmpty,
  why: z.string().optional(),
  severity: z.enum(['high', 'medium', 'low']),
})
export type SecondOpinionFinding = z.infer<typeof secondOpinionFindingSchema>

/**
 * THR-06: what **Second opinion before review** found (the reference's second-opinion record).
 * `none`: no findings. `sent`: the findings went back to the thread, which works on them.
 * `settled`: it finished again; `addressed` counts the findings whose file it changed since.
 * `unreviewed`: the review reached no answer (`note` says why).
 */
export const threadSecondOpinionSchema = z.object({
  state: z.enum(['none', 'sent', 'settled', 'unreviewed']),
  findings: z.array(secondOpinionFindingSchema),
  addressed: z.number().int().min(0).optional(),
  note: z.string().optional(),
  at: isoTime,
  /** Each changed file's content hash when the review ran, to count what was addressed. */
  fileStamps: z.record(z.string(), z.string()).optional(),
})
export type ThreadSecondOpinion = z.infer<typeof threadSecondOpinionSchema>
/**
 * THR-15: a thread's pull request, found from its branch with the GitHub CLI when it reports or its
 * turn ends (the reference's `ThreadPr`). `checks`, `review` and `mergeable` are what its card's
 * buttons follow; `at` is when it was last read.
 */
export const THREAD_PR_STATES = ['open', 'draft', 'merged', 'closed'] as const
export const THREAD_PR_CHECKS = ['none', 'pending', 'passing', 'failing'] as const
export const THREAD_PR_REVIEWS = ['none', 'review_required', 'changes_requested', 'approved'] as const
export const threadPrSchema = z.object({
  number: z.number().int().positive(),
  url: nonEmpty,
  /** `owner/name`. */
  repo: z.string(),
  title: z.string().optional(),
  state: z.enum(THREAD_PR_STATES),
  checks: z.enum(THREAD_PR_CHECKS),
  review: z.enum(THREAD_PR_REVIEWS),
  /** Whether it merges into its base cleanly; absent or `unknown` while GitHub works it out. */
  mergeable: z.enum(['mergeable', 'conflicting', 'unknown']).optional(),
  /** PRQ-10: the branch it goes into, as its host says. */
  into: nonEmpty.optional().catch(undefined),
  /**
   * PRQ-8: what failed, while `checks` is `failing`: the jobs that have to be repaired, `count` of `of` (the first few by name; a host
   * without jobs says its checks).
   */
  failing: z.object({
    of: z.number().int().min(0),
    count: z.number().int().min(0),
    jobs: z.array(z.object({ name: z.string(), url: z.string().optional() })),
  }).optional(),
  /** PRQ-8: the right that the connection lacks to read the jobs and their logs, as its host names it: `Build (Read)`. */
  logsLack: z.string().optional(),
  /** #2305: it waits in the merge queue of its branch (GitHub) or in the merge train (GitLab), at this place when the host counts. */
  queue: z.object({ place: z.number().int().positive().optional() }).optional().catch(undefined),
  /** #2305: what a rule of the repository still wants before it is merged, while it is open; absent: nothing that the host says. */
  wants: z.array(prWantsSchema).optional().catch(undefined),
  at: isoTime,
  /** A bot opened it, as the Git server says (GitHub only). */
  isBots: z.literal(true).optional().catch(undefined),
  /**
   * THR-16: the PR card's switch **Tell the thread about failing checks and review comments**,
   * turned off by the person (absent: on). The card still follows the PR.
   */
  watch: z.literal(false).optional(),
  /** THR-16: the PR card's switch **Merge when ready**, turned on by the person (absent: off). */
  mergeWhenReady: z.literal(true).optional(),
  /** CTL-3: who turned it on (their id in a shared workspace): it merges only while they may. */
  mergeWhenReadyBy: z.string().max(200).optional(),
})
export type ThreadPr = z.infer<typeof threadPrSchema>

/** PRQ-6: `PullRequestName`. A reason that this app does not know is left out. */
const pullRequestNameSchema = z.union([
  z.object({ as: z.literal('person'), name: nonEmpty }),
  z.object({ as: z.literal('bot'), why: z.enum(BOT_REASONS).optional().catch(undefined), beside: nonEmpty.optional() }),
])

/**
 * THR-13: one more repository of a thread across several: its worktree and branch there, and its
 * pull request once one is found.
 */
export const threadRepoSchema = z.object({
  /** The repository's own folder (its top). */
  folder: nonEmpty,
  worktree: nonEmpty,
  workDir: nonEmpty.optional(),
  branch: nonEmpty,
  base: nonEmpty,
  pr: threadPrSchema.optional(),
  pushed: z.boolean().optional(),
  /** Given by the person's **Allow changes** on a folder request (not by start_thread). */
  granted: z.boolean().optional(),
  /** Its worktree was removed when the thread was resolved; Reopen brings it back. */
  removedAt: isoTime.optional(),
  /** Where its uncommitted changes were saved when its worktree went. */
  snapshotRef: z.string().optional(),
})
export type ThreadRepo = z.infer<typeof threadRepoSchema>

/** THR-13: a thread's request for another folder, waiting on the person (Needs you). */
export const threadFolderRequestSchema = z.object({
  id: nonEmpty,
  /** The folder, absolute. */
  path: nonEmpty,
  reason: z.string(),
  access: z.enum(['read', 'change']),
  at: isoTime,
  /** It is in a git repository: **Allow changes** can give a worktree there. */
  git: z.boolean().optional(),
  /** Its branch, when it is in a git repository. */
  branch: z.string().optional(),
  /** It is the project's folder, or in it. */
  inProject: z.boolean().optional(),
})
export type ThreadFolderRequest = z.infer<typeof threadFolderRequestSchema>

/** THR-13: what the person gave a thread for a folder request (its pane and card show these). */
export const threadFolderGrantSchema = z.object({
  path: nonEmpty,
  access: z.enum(['read', 'change', 'denied']),
  at: isoTime,
  worktree: z.string().optional(),
  branch: z.string().optional(),
})
export type ThreadFolderGrant = z.infer<typeof threadFolderGrantSchema>

/** THR-16: how `gh pr merge` merges: `--merge`, `--squash` or `--rebase`. */
export const THREAD_MERGE_METHODS = ['merge', 'squash', 'rebase'] as const
export type ThreadMergeMethod = (typeof THREAD_MERGE_METHODS)[number]

/**
 * THR-16: what the PR watcher says under a thread's card, once each: ready for review, a conflict
 * with its base, merged (the thread is resolved), closed without merging, and Merge when ready's
 * merge, its failure, and its repairs of a conflict or a branch behind its base (at most 3 a day).
 * #2305: that it was put into the merge queue, that the queue threw it out (`detail`: a `PrQueueOut`), and which rule holds
 * one that is ready but for it (`wants`).
 */
export const THREAD_PR_NEWS = ['ready', 'conflict', 'merged', 'merged_goes_on', 'closed', 'merged_when_ready', 'merge_failed', 'repairing_conflict', 'repairing_behind', 'repair_stopped', 'merged_waiting', 'merge_waits', 'queued', 'left_queue', 'repairing_queue', 'merge_held'] as const
export type ThreadPrNews = (typeof THREAD_PR_NEWS)[number]

/** THR-07: at most this many points of What went wrong?. */
export const THREAD_INSIGHTS_MAX_POINTS = 5

/**
 * THR-07: what **What went wrong?** found (the reference's `threadInsightsSchema`): points each
 * tied to evidence from the thread, optionally the smallest change to the project's instructions
 * (`find` exactly once in them, or '' to add `replace` at the end) and a fact worth remembering.
 */
export const threadInsightsSchema = z.object({
  at: isoTime,
  points: z.array(z.object({ text: nonEmpty, evidence: z.string() })).max(THREAD_INSIGHTS_MAX_POINTS),
  instructions: z.object({ find: z.string(), replace: nonEmpty, why: z.string() }).optional(),
  memory: nonEmpty.optional(),
  /** When the person used its instructions change. */
  usedAt: isoTime.optional(),
  /** When the person sent its fact to the project chat (Remember this). */
  rememberedAt: isoTime.optional(),
})
export type ThreadInsights = z.infer<typeof threadInsightsSchema>

/** THR-07: why the project chat offers What went wrong? for a thread (Offer insights when a thread had trouble). */
export const THREAD_INSIGHTS_REASONS = ['failed', 'blocked', 'verify_rounds', 'changes_requested'] as const
export type ThreadInsightsReason = (typeof THREAD_INSIGHTS_REASONS)[number]

/** AUT-7: the workstream's goal (`goals.ts`) that a card or a thread is for, and the round that it came from. */
export const goalRefSchema = z.object({ id: nonEmpty, round: z.number().int().min(0) })
export type GoalRef = z.infer<typeof goalRefSchema>
/**
 * AUT-7: a thread that works for the goal: the goal pays for it. `usd`: what it may spend so far, from its beginning on. The goal gives that in parts, as long as its
 * week has money. At its end the thread asks nobody: it waits until there is more, at the latest when the next week begins (`resetsAt`, in the goal's `timeZone`).
 */
export const threadGoalSchema = goalRefSchema.extend({ usd: z.number().min(0), resetsAt: isoTime, timeZone: z.string().max(100) })
export type ThreadGoal = z.infer<typeof threadGoalSchema>
/** AUT-7: what the chat says of a goal. `waiting`: a round that asked nobody, because the work of the last ones still waits; `not_measured`: with the reason. */
export const GOAL_NEWS = ['set', 'changed', 'paused', 'resumed', 'ended', 'reached', 'no_change', 'until', 'money', 'waiting', 'not_measured', 'counted'] as const

/** THR-10: a thread's budget (the reference's "A thread's budget"). */
export const threadBudgetSchema = z.object({
  /** What it may spend now, in USD. */
  usd: z.number().positive(),
  /** The budget it was given first: each Approve adds this much again. */
  base: z.number().positive(),
  /** What its session has spent, in USD. */
  spentUsd: z.number().min(0).optional(),
  /** Its model worked and has no known price: what it costs is not known, and the budget does not stop it. */
  withoutPrice: z.boolean().optional(),
  /** It reached its budget and waits on the person's Approve or Deny. */
  ask: z.object({ at: isoTime }).optional(),
  /** The person said Deny: it stays stopped until Approve. */
  deniedAt: isoTime.optional(),
})

/** THR-10: a message from another thread (or the coordinator) waiting for a thread's next turn. */
export const threadInboxMessageSchema = z.object({ from: nonEmpty, text: z.string(), at: isoTime })
export type ThreadInboxMessage = z.infer<typeof threadInboxMessageSchema>
/** What the person wrote in a thread's pane, or what the coordinator told it: kept on its record. */
export const threadSaidSchema = z.object({
  text: z.string(),
  at: isoTime,
  /** The person wrote it in the project chat, and the coordinator passed it on, word for word. */
  passedOn: z.literal(true).optional(),
  /** DOR-1: it came from outside the app. It says what to do, and is no yes to anything that asks a person. */
  outside: z.literal(true).optional(),
})
export type ThreadSaid = z.infer<typeof threadSaidSchema>
/** A thread's "Done when" lines, and those met, as a turn of it began. */
export const threadDoneWhenTurnSchema = z.object({ at: isoTime, lines: z.array(nonEmpty), met: z.array(z.string()) })
/** The person's words a thread's record keeps (`personSaid`), and the longest each one is kept. */
export const THREAD_PERSON_SAID_KEPT = 10
export const THREAD_PERSON_SAID_MAX = 2_000
/** CTL-1: which budget in money is used up, as a project's files say it: without its amount, which is one person's to know. */
export const threadBudgetEndSchema = z.object({ scope: z.enum(['organization', 'person', 'group', 'goal']), work: z.string().max(40), period: z.enum(['day', 'week', 'month']), resetsAt: isoTime, timeZone: z.string().max(100), person: z.string().max(100).optional(), isCut: z.boolean().optional() })
/** THR-24: a thread trying its failed request again by itself; CTL-1 (`budget`): one that waits because a budget in money is used up. */
export const THREAD_RETRY_KINDS = ['failed', 'provider_limit', 'budget'] as const
export const threadRetrySchema = z.object({
  kind: z.enum(THREAD_RETRY_KINDS),
  /** This try's number, from 1 (`failed`: at most `THREAD_RETRY_ATTEMPTS`). */
  attempt: z.number().int().positive(),
  /** When the first failed request of this run of tries was seen. */
  since: isoTime,
  /** When it tries again. */
  until: isoTime,
  /** What the provider or the app said, cut. */
  detail: z.string().optional(),
  /** `budget`: which one, without its amount. */
  budgetEnd: threadBudgetEndSchema.optional().catch(undefined),
  /** `provider_limit`: what is wrong with the provider; absent: a limit. */
  trouble: z.enum(AI_TROUBLES).optional().catch(undefined),
})
export type ThreadRetry = z.infer<typeof threadRetrySchema>

/** THR-12: how a thread was rewound: its files and conversation, or its conversation only. */
export const THREAD_REWIND_MODES = ['files', 'conversation'] as const
export type ThreadRewindMode = (typeof THREAD_REWIND_MODES)[number]

/**
 * THR-22: one thing a thread asks the person to approve (a pending permission prompt of its
 * session), kept so the Overview row and the thread pane can say it and answer it.
 */
export const threadAskSchema = z.object({
  /** The prompt's request id: the answer names it. */
  id: nonEmpty,
  at: isoTime,
  /** The prompt's kind (`bash`, `file_write`, `mcp_mutation`, `api_mutation`, `admin_approval`, `supervised_review`), else `other`. */
  kind: z.string(),
  /** The tool it is for (`Bash`, `Write`, `mcp__linear__create_issue`). */
  tool: z.string(),
  /** The command, or the file it writes. */
  command: z.string().optional(),
  description: z.string().optional(),
  /** What a connector's or an API's tool is called with (`permissionArguments`). */
  arguments: z.array(z.object({ name: z.string(), value: z.string(), more: z.number().optional() })).optional(),
  /** What a file edit would change (`fileChangePreview`). */
  change: z.object({
    lines: z.array(z.object({ kind: z.enum(['added', 'removed', 'same', 'gap']), text: z.string() })),
    added: z.number(),
    removed: z.number(),
    more: z.number().optional(),
    replaces: z.number().optional(),
  }).optional(),
  /** The always-ask class (permanent deletion, protected paths): **Allow for this thread** never answers it. */
  alwaysAsk: z.string().optional(),
  /**
   * A sub-task's prompt (one it delegated with new_task and waits for): that sub-task's session,
   * which takes the answer. Absent for the thread's own.
   */
  sessionId: z.string().optional(),
  /** …and its mode's name ("Reviewer"), shown with the ask. */
  subtask: z.string().optional(),
})
export type ThreadAsk = z.infer<typeof threadAskSchema>

/** THR-11: where a thread's turn started (see `turnStart`). */
export const threadTurnStartSchema = z.object({
  at: isoTime,
  /** The commit under `refs/nexgile/turns/<thread8>`; absent when none could be kept. */
  commit: nonEmpty.optional(),
  /** The repository the commit is in (its worktree, or the folder). */
  dir: nonEmpty.optional(),
  tooLarge: z.boolean().optional(),
})
export type ThreadTurnStart = z.infer<typeof threadTurnStartSchema>

/** THR-12: a rewind, on the thread until it runs again. */
export const threadRewoundSchema = z.object({
  at: isoTime,
  /** When the message it was rewound to arrived. */
  messageAt: isoTime,
  mode: z.enum(THREAD_REWIND_MODES),
  /** Files and conversation: `refs/nexgile/rewind/<thread8>`, its worktree as the rewind found it. */
  ref: nonEmpty.optional(),
  /** Files and conversation: the checkpoint it went back to (its files; the branch at its parent). */
  point: nonEmpty.optional(),
  /**
   * **Undo rewind**: what the rewind took off the record, put back by an undo (the report written
   * after the message, the checkpoints from it on, the checks, the lines it had met and the turn's
   * start, how it stood).
   */
  undo: z.object({
    lastReport: z.object({ at: isoTime, report: threadReportSchema }).optional(),
    rewindPoints: z.array(z.object({ at: isoTime, commit: nonEmpty })).optional(),
    /** The checkpoints from the message on: kept (refs too) until it runs again, so an undo has them. */
    droppedPoints: z.array(nonEmpty).optional(),
    verification: threadVerificationSchema.optional(),
    secondOpinion: threadSecondOpinionSchema.optional(),
    doneWhenProgress: z.object({ working: z.string().optional(), met: z.array(z.string()), at: isoTime }).optional(),
    /** Its lines and the person's words, with what the messages the rewind took away had added. */
    doneWhen: z.array(nonEmpty).optional(),
    doneWhenTurns: z.array(threadDoneWhenTurnSchema).optional(),
    personSaid: z.array(threadSaidSchema).optional(),
    turnStart: threadTurnStartSchema.optional(),
    stopped: z.object({ reason: threadStopReasonSchema, at: isoTime, why: z.string().optional(), model: z.string().optional(), waited: z.boolean().optional() }).optional(),
  }).optional().catch(undefined),
})
export type ThreadRewound = z.infer<typeof threadRewoundSchema>

/** CTL-6: a set of rules says how many threads of the workspace work at the same time, and there is no place for this one now. */
export const threadHeldBackSchema = z.object({
  atOnce: z.number().int().min(0),
  /** The sets that say so. */
  sets: z.array(z.string().max(200)).max(200),
  /** What waits for the machine of a thread that has one of its own (`NoteBody` of threads/far/protocol.ts). */
  waits: z.array(z.record(z.string(), z.unknown())).max(50).optional(),
})
export type ThreadHeldBack = z.infer<typeof threadHeldBackSchema>

/** One thread of a project (the reference's `threadRecordSchema`, the fields OpenCode uses). */
/** THR-17: an attempts card has 2 to 4 attempts at one task. */
export const THREADS_MIN_ATTEMPTS = 2
export const THREADS_MAX_ATTEMPTS = 4

/**
 * THR-17: a thread that is one of several attempts at one task: the attempts card that started it
 * (`group`), its number and how many there are; `keptAt` once the person kept it (**Keep this one**).
 */
export const threadAttemptSchema = z.object({
  group: nonEmpty,
  index: z.number().int().min(1).max(THREADS_MAX_ATTEMPTS),
  of: z.number().int().min(THREADS_MIN_ATTEMPTS).max(THREADS_MAX_ATTEMPTS),
  keptAt: isoTime.optional(),
})
export type ThreadAttempt = z.infer<typeof threadAttemptSchema>

export const threadRecordSchema = z.object({
  id: nonEmpty,
  /** A few words saying its goal; the coordinator sets it, the person can rename it. */
  title: nonEmpty.max(THREADS_TITLE_MAX),
  /** A few English words for the name of its branch, when its title is in other letters than Latin ones (`threadBranch`). */
  branchWords: nonEmpty.optional().catch(undefined),
  /** Its task in the coordinator's words. */
  task: z.string(),
  /** The person's message it was started for: the chat entry its card sits under. */
  fromEntryId: nonEmpty.optional(),
  /**
   * The thread that asked the coordinator for this one (`message_project`), and the person's words
   * it passed on from its own pane, word for word, when it did. That thread is told this one took the work.
   */
  askedBy: z.object({ threadId: nonEmpty, personWords: z.string().optional() }).optional().catch(undefined),
  createdAt: isoTime,
  /** Its last step, report or message. */
  lastActivityAt: isoTime.optional(),
  /** The project session it runs in; absent while it waits to start (Queued). */
  sessionId: nonEmpty.optional(),
  /** The mode it runs in; absent: `code`. */
  mode: nonEmpty.optional(),
  /** The project folder it works in. */
  folder: z.string(),
  isolation: z.enum(THREAD_ISOLATIONS),
  /** THR-05: `~/.nexgile-opencode/worktrees/thread-<repo>-<thread8>/`, absent until it is made (or when it works in the folder). */
  worktree: nonEmpty.optional(),
  /** THR-05: the folder its session works in inside the worktree (the project folder's place in the repository). */
  workDir: nonEmpty.optional(),
  /** THR-05: `nexgile/thread-<project8>/<slug>`. */
  branch: nonEmpty.optional(),
  /** THR-05: the branch it started from (`origin/main`, or a local branch). */
  base: nonEmpty.optional(),
  /** THR-05: its worktree's setup command. */
  setup: threadSetupSchema.optional(),
  /** THR-05: `refs/nexgile/snapshots/<thread8>`: its worktree's uncommitted state before removal. */
  snapshotRef: nonEmpty.optional(),
  /** THR-05: when its worktree was removed; **Reopen** brings it back and clears this. */
  worktreeRemovedAt: isoTime.optional(),
  /** THR-05: why its worktree stayed when it was resolved. */
  worktreeKept: threadWorktreeKeptSchema.optional(),
  /** THR-15: its pull request, once one is found from its branch. */
  pr: threadPrSchema.optional(),
  /** THR-15: its branch is on the remote (`origin`): an idle thread with no PR shows **Create PR**. */
  pushed: z.boolean().optional(),
  /** It reported, and its pull request was not looked for yet: how often that failed. Absent once it was: a restart or a host that is away loses none. */
  prLookup: z.number().int().min(0).optional(),
  /**
   * Its requests that were merged or closed (`ended-requests.ts`), by their address. `said`: the workstream's chat says it, `told`: the thread knows it.
   * `later`: it has work since that is in no request, on its remote (`pushed`) or only here. `resolves`: it worked at that moment, and is resolved after its turn.
   */
  endedPrs: z.array(z.object({
    url: nonEmpty,
    said: z.enum(['merged', 'closed']).optional(),
    told: z.literal(true).optional(),
    later: z.enum(['pushed', 'here']).optional(),
    resolves: z.literal(true).optional(),
  })).optional(),
  /** SCN-7: the commits about which it was told that their new lines are like public code, so that no pull request was opened (the newest last). */
  codeTold: z.array(z.string()).optional(),
  /** Its requests on a host where the app opens them: the commit and the report that the description of each speaks of, for what later work adds to it. */
  described: z.array(z.object({ url: nonEmpty, commit: z.string(), said: z.string() })).optional(),
  /** Threads of this project it waits for. */
  waitsFor: z.array(nonEmpty),
  /** How its result is checked, one line each. */
  doneWhen: z.array(nonEmpty),
  /**
   * Where its running turn is in those lines, as it says (`done_when_progress`): the line it works
   * on and the lines met so far, by their text. A new turn starts with only the lines met before
   * (none after Verify sent it back); its report then decides.
   */
  doneWhenProgress: z.object({ working: z.string().optional(), met: z.array(z.string()), at: isoTime }).optional().catch(undefined),
  /**
   * When its "Done when" lines last changed after it started (the person's Edit, or its own
   * `done_when_progress` with `lines`): a report from before then answers only the lines it names.
   */
  doneWhenSetAt: isoTime.optional(),
  /**
   * THR-12: its lines, and which of them were met, as its turns began (oldest first, one entry until something changes, at
   * most `REWIND_MAX_POINTS`): a rewind goes back to them. The person's Edit starts it over: their lines stay.
   */
  doneWhenTurns: z.array(threadDoneWhenTurnSchema).optional().catch(undefined),
  labels: z.array(nonEmpty),
  /** Working: its session has a turn running. Cleared when the turn ends. */
  running: z.boolean().optional(),
  /** THR-06: its turn ended and Verify threads or Second opinion reads its work: it is still Working, and says so. */
  checking: z.boolean().optional().catch(undefined),
  /** Asked the person something it waits on (a question, an approval): Needs you. */
  needsYou: z.boolean().optional(),
  /**
   * THR-12: where its worktree stood as each message the app handed it arrived (oldest first, at
   * most `REWIND_MAX_POINTS`): a commit of its HEAD plus its uncommitted and new files, kept under
   * `refs/nexgile/points/<thread8>/<commit>`. **Rewind to here** puts the worktree back to one.
   */
  rewindPoints: z.array(z.object({ at: isoTime, commit: nonEmpty })).optional().catch(undefined),
  /** THR-12: it was rewound to before one of its messages (idle until its next message). */
  rewound: threadRewoundSchema.optional().catch(undefined),
  /** THR-22: what it asks the person to approve, oldest first (its session's pending prompts). */
  asks: z.array(threadAskSchema).optional().catch(undefined),
  /** THR-22: **Allow for this thread** was chosen: its asks are approved until its chat stops. */
  allowAll: z.boolean().optional(),
  /** It was chosen outside of the app, such as in a chat program: what is approved in the app only still asks (`isForTheAppOnly`). */
  allowAllFrom: z.literal('outside').optional().catch(undefined),
  /** Its latest report. */
  lastReport: z.object({ at: isoTime, report: threadReportSchema }).optional(),
  /** Why it stopped without reporting; cleared when it works again. */
  stopped: z.object({
    reason: threadStopReasonSchema,
    at: isoTime,
    why: z.string().optional(),
    /** CTL-6: the model that a set of rules does not allow: the thread goes on by itself once it is allowed again. */
    model: z.string().optional(),
    /** It had asked somebody and waited when the app or its workspace stopped: it still needs them, and asks again once it goes on. */
    waited: z.boolean().optional(),
  }).optional(),
  /** CTL-6: what it comes from (`SessionWork.from`): the named sets of rules of the people, the scheduled task or the door behind it hold for it. */
  from: z.array(nonEmpty.max(200)).max(200).optional().catch(undefined),
  /** CTL-6: it waits, because a set of rules says how many threads of the workspace work at the same time. `sets`: which ones say so. */
  heldBack: threadHeldBackSchema.optional().catch(undefined),
  /** RUN-08: when the cloud runner resumed it by itself after a stop cut it off, oldest first (the last 10). */
  autoResumes: z.array(isoTime).max(10).optional().catch(undefined),
  /**
   * SHW-2: the address at which others open its app, and the commit that it shows, for the text of its pull request and its report; `previewComments`: the ids of the comments
   * from there that it has, also after the address went. `previewShared`: the app was shared once by itself, as the workstream says; whoever ends
   * that address means it.
   */
  preview: z.object({ url: nonEmpty.max(400), until: isoTime, commit: nonEmpty.max(64).optional().catch(undefined) }).optional().catch(undefined),
  previewComments: z.array(nonEmpty).max(1_000).optional().catch(undefined),
  previewShared: z.boolean().optional().catch(undefined),
  /** Resolved: by the person, by the coordinator, or after 7 idle days. */
  resolvedAt: isoTime.optional(),
  resolvedBy: z.enum(['person', 'coordinator', 'auto']).optional(),
  /** THR-06: what Verify threads found at its last finish. One that cannot be read is dropped. */
  verification: threadVerificationSchema.optional().catch(undefined),
  /** THR-06: what Second opinion before review found at its last finish. */
  secondOpinion: threadSecondOpinionSchema.optional().catch(undefined),
  /**
   * THR-06: notes for the thread that wait for its next message from the app (the person changed
   * its "Done when" lines while it was not working), oldest first.
   */
  pendingNotes: z.array(nonEmpty).max(20).optional(),
  /** THR-18: reported since the person last opened it (a dot on its Overview row). */
  unread: z.boolean().optional(),
  /** THR-18: pinned by the person: it sorts first in the Overview, under Pinned. */
  pinned: z.boolean().optional(),
  /** THR-18: snoozed by the person from its Overview row. One that cannot be read is dropped. */
  snoozed: threadSnoozeSchema.optional().catch(undefined),
  /** THR-18: the person's color for it, a stripe on its row and card. A name not in the list is dropped. */
  color: threadColorSchema.optional().catch(undefined),
  /**
   * THR-07: its own profile and effort, from its pane (Profile of this thread). Absent: the
   * project's Thread profile and effort. A connection applies when it starts (OpenCode fixes a
   * session's connection once it has a message); an effort from its next request.
   */
  profile: projectModelChoiceSchema.optional().catch(undefined),
  /** THR-07: what **What went wrong?** found, kept so its pane shows it again. */
  insights: threadInsightsSchema.optional().catch(undefined),
  /** MCH-2: where the person said that it works, before it started. Absent: as its workstream says. */
  worksOn: threadWorksOnSchema.optional().catch(undefined),
  /** MCH-2: it works on a machine of its own. What its record says of its work is what that machine told the workspace. */
  machine: threadMachineSchema.optional().catch(undefined),
  /** MCH-2: what it wrote into the workstream's memory on that machine, until a person decides. */
  wantsToRemember: z.array(threadMemoryNoteSchema).optional().catch(undefined),
  /**
   * HND-02: the work item this thread works on, and the run that started it (**Run in cloud**, or HND-03 on the
   * desktop). Its PR body names the item; its state changes are sent to the platform as `work_item_thread.changed`.
   * One that cannot be read is dropped.
   */
  workItem: z.object({ id: nonEmpty, key: nonEmpty, url: z.string().url(), runId: nonEmpty }).optional().catch(undefined),
  /**
   * HND-02 (`startCloudTask` for SAG-04's automations): the cloud run of a task with no work item that started this
   * thread; its state changes are sent to the platform as `work_item_thread.changed` too. One that cannot be read is
   * dropped.
   */
  cloudTask: z.object({ runId: nonEmpty }).optional().catch(undefined),
  /**
   * DOR-1: it was started from outside the app (`outside.ts`): the platform's id of it, the door, the person it works for, the
   * token, channel or tool it came from, a page to go back to, and the words that came (cut, for its card and its pane).
   * `taken`: the ids of the later messages from outside that it has. Its changes are sent to the platform as
   * `outside_thread.changed`. One that cannot be read is dropped.
   */
  outside: z.object({
    id: nonEmpty,
    door: nonEmpty,
    person: z.object({ id: nonEmpty, name: z.string() }),
    from: z.string().optional(),
    url: z.string().optional(),
    service: z.boolean().optional(),
    text: z.string(),
    taken: z.array(nonEmpty).optional(),
    /** Those on their way to its chat, with what its agent is told: a stop of the app in this moment loses none. */
    waiting: z.array(z.object({ id: nonEmpty, text: z.string() })).optional().catch(undefined),
    /** The permission mode that the door asked for: it narrows what the workstream's threads do anyway. */
    permissionMode: z.enum(['safe', 'ask', 'guarded']).optional().catch(undefined),
    /** DOR-7: the door shows the steps of its plan, which are its to-do list as it stands (`outsidePlanOf`). */
    tellsPlan: z.boolean().optional().catch(undefined),
    plan: z.array(z.object({ text: nonEmpty, state: z.enum(['waits', 'now', 'done']) })).optional().catch(undefined),
    /** AUT-6: it looks into an alarm, and what it found out so far (`readIncidentReport`). */
    tellsIncident: z.boolean().optional().catch(undefined),
    incident: incidentReportSchema.optional().catch(undefined),
    /** SCN-5: its repair is proved by numbers, and those that it has so far (`withMeasurement`). */
    tellsMeasured: z.boolean().optional().catch(undefined),
    measured: z.array(measurementSchema).max(MEASURE_LIMITS.kept).optional().catch(undefined),
    /** The only secrets that its commands get, by name. One that cannot be read is none at all. */
    secrets: z.array(nonEmpty).optional().catch([]),
    /** Commands that only read, which it may run in the mode `safe` too. */
    readCommands: z.array(nonEmpty).optional().catch(undefined),
    /** CLI-2: what its person had not pushed: the commit its branch starts at, and the file with the patch that its folder begins with. */
    changes: z.object({ base: nonEmpty, file: nonEmpty }).optional().catch(undefined),
  }).optional().catch(undefined),
  /** AUT-8: the messages that it has from a channel in which its workstream lives, by the platform's ids (the last ones). */
  channelTaken: z.array(nonEmpty).optional().catch(undefined),
  /**
   * CWK-2: the steps of its cloud run, in the round it is in (`run-steps.ts`); a run without steps has none. They are sent to the
   * platform as `work_item_thread.steps`. One that cannot be read is dropped: the thread goes on, and its run shows the last it heard.
   */
  runSteps: threadRunStepsSchema.optional().catch(undefined),
  /** CWK-7: which model each agent of its run works with, as the platform named them; empty: the ones they always took. */
  runModels: runModelsSchema.optional().catch(undefined),
  /**
   * HND-02: the branch its cloud run asked to start from (**Base branch** of Run in cloud). Absent: the project's
   * Base branch, else the repository's default branch.
   */
  baseBranch: nonEmpty.optional().catch(undefined),
  /**
   * HND-02: this thread opens no pull request (a cloud run with "Open a pull request when done" off): its task says so
   * and its first message leaves the landing rules out, whatever the project's "Threads open pull requests on GitHub".
   */
  noPullRequest: z.literal(true).optional().catch(undefined),
  /**
   * HND-02: its cloud run was started with "Open a pull request when done": it opens one, also where the project's "How
   * threads land their work" waits to be asked. A landing prompt of the person's own still says how.
   */
  opensPullRequest: z.literal(true).optional().catch(undefined),
  /**
   * DOR-9: its commits go onto the branch of a pull request that is open already, the one it started from, instead of into a request of
   * their own (`landingOfThread`). `from`: the commit that branch stood at then, which its changes are compared with. `commit`: the
   * newest of its commits that the branch has at the host.
   */
  landsOn: z.object({ branch: nonEmpty, from: nonEmpty.optional(), commit: nonEmpty.optional() }).optional().catch(undefined),
  /** PRQ-10: its place in a stack of pull requests (`stacks.ts`). One that cannot be read is dropped: its branch and its pull request stay as they are. */
  stack: stackPlaceSchema.optional().catch(undefined),
  /**
   * HND-02: the only sources its session may use (`enabledSourceSlugs` of its session, an automation's restrictions);
   * absent: the session's own default.
   */
  sources: z.array(nonEmpty).max(100).optional().catch(undefined),
  /** AUT-7: it works for the workstream's goal. */
  goal: threadGoalSchema.optional().catch(undefined),
  /**
   * THR-20: a run of one of the project's scheduled tasks started this thread: the task (its
   * automation id and name when the run started) and what started it (its time, the person's
   * **Run now**, a script's wake link). One that cannot be read is dropped.
   */
  scheduled: z.object({
    taskId: nonEmpty,
    name: z.string(),
    trigger: z.enum(['schedule', 'run_now', 'wake_link', 'github']),
    /** Each run continues this thread (the task's `inside_thread`): when its latest run started. */
    lastRunAt: z.string().optional(),
    /** LST-3: each run has a thread of its own, so nothing more comes to this one. Absent in a thread from before this, and where runs continue one. */
    ownThread: z.literal(true).optional().catch(undefined),
    /**
     * AUT-1: what came in from outside and started its latest run (`trigger` then says `wake_link`, for a release from before
     * this one). `id` is the platform's: the same start again finds this thread and starts nothing.
     */
    start: taskStartMarkSchema.optional().catch(undefined),
  }).optional().catch(undefined),
  /**
   * THR-10: its budget in USD (`usd`, raised by each **Approve** by `base`, the budget it was given)
   * and what it has spent (its session's cost). `ask`: it reached its budget and waits on Approve /
   * Deny (Needs you); `deniedAt`: the person said Deny (Stopped at its budget).
   */
  budget: threadBudgetSchema.optional().catch(undefined),
  /** THR-10: a thread it waits for failed or was stopped: it waits on the person until that one works again. */
  waitFailed: z.object({ threadId: nonEmpty, kind: z.enum(['failed', 'stopped', 'budget']).optional(), why: z.string(), at: isoTime }).optional(),
  /** THR-10: the branches of the threads it waited for that its worktree started from. */
  startedFrom: z.array(nonEmpty).optional(),
  /** THR-10: messages from other threads held for it (it was finished and could not be run again), oldest first. */
  inbox: z.array(threadInboxMessageSchema).max(50).optional(),
  /**
   * What the person wrote to it in its pane after it was started, oldest first (the last
   * `THREAD_PERSON_SAID_KEPT`, each cut at `THREAD_PERSON_SAID_MAX`): the coordinator's table shows
   * the last, and Verify threads weighs them all. One that cannot be read is dropped.
   */
  personSaid: z.array(threadSaidSchema).optional().catch(undefined),
  /** What the coordinator last told it with `message_thread` (its own words, not the person's). */
  coordinatorSaid: threadSaidSchema.optional().catch(undefined),
  /**
   * THR-11: where its last turn started, for **Last turn** in Review changes: when it started and
   * the commit `refs/nexgile/turns/<thread8>` holds of its worktree (or the folder it works in) as
   * it stood then. `tooLarge`: its new files weighed more than 100 MB, so none was kept.
   */
  turnStart: threadTurnStartSchema.optional().catch(undefined),
  /** THR-11: it was an ordinary chat in the person's folder, moved here with its changes (**Move to a thread**). */
  movedFromChat: z.object({ at: isoTime, folder: z.string() }).optional().catch(undefined),
  /** THR-11: **Move back to my folder**: its work and its chat went back to the person's folder. */
  movedToFolderAt: isoTime.optional(),
  /**
   * THR-24: its last request failed and it tries again by itself (it stays Working): `failed`
   * up to three times (Retrying automatically (n/3)), `provider_limit` while the provider takes no
   * request (`trouble` says why), for about a day from `since`, or three where somebody has to repair
   * the key or the account; `budget` until the
   * next day, week or month of a budget in money (it takes none of the project's places meanwhile).
   */
  retry: threadRetrySchema.optional().catch(undefined),
  /**
   * THR-14: the journeys its own `run_journeys` reruns passed, newest first (one whose newest rerun
   * failed is dropped); its next report lists them.
   */
  recordings: z.array(threadRecordingSchema).max(20).optional().catch(undefined),
  /** THR-14: its finished report was sent back once for screenshots of the pages it changed. */
  screenshotsAsked: isoTime.optional(),
  /** THR-17: one of several attempts at one task. One that cannot be read is dropped. */
  attempt: threadAttemptSchema.optional().catch(undefined),
  /**
   * THR-13: the repositories it was given besides its own folder (`start_thread` `repositories`,
   * each a git repository in the project's folder), before their worktrees are made.
   */
  repoFolders: z.array(nonEmpty).max(5).optional(),
  /** THR-13: its worktree and branch in each of those, and in a repository the person gave it. */
  repos: z.array(threadRepoSchema).max(6).optional().catch(undefined),
  /** THR-13: folders the person allowed it to read (Allow reading). */
  readFolders: z.array(nonEmpty).max(20).optional(),
  /** THR-13: its request for another folder, waiting on the person. */
  folderRequest: threadFolderRequestSchema.optional().catch(undefined),
  /** THR-13: the person's answers to its folder requests, oldest first. */
  folderGrants: z.array(threadFolderGrantSchema).max(50).optional().catch(undefined),
})
export type ThreadRecord = z.infer<typeof threadRecordSchema>

/** `threads.json`: every thread of the project, resolved ones included. */
export const threadsIndexSchema = z.object({
  version: z.literal(THREADS_STATE_VERSION),
  threads: z.array(threadRecordSchema),
  /** THR-03: the project's coordinator chat (a hidden session of the project in Coordinator mode). */
  coordinatorSessionId: nonEmpty.optional(),
  /**
   * The profile and model that the project's settings last gave to that chat. A chat keeps its own
   * model, so this is how a choice taken back (Same as threads, the default) is seen and undone.
   */
  coordinatorChoice: z.object({ connection: nonEmpty.optional(), model: nonEmpty.optional() }).optional().catch(undefined),
  /**
   * THR-03: made while Threads was on and not opened yet: its first open may take a first look
   * (`exploreOnFirstOpen`). A project made before has none, so it never takes one.
   */
  firstOpenPending: z.boolean().optional(),
  /** When the project was first opened (its first look was decided then, once). */
  firstOpenedAt: isoTime.optional(),
  /**
   * THR-20: each scheduled task's wake link token (`task:<id>` → a random token), made the first
   * time its link is copied; the link stays the same after that.
   */
  wakeTokens: z.record(z.string(), z.string()).optional(),
  /**
   * THR-24 (Threads: Pause): the project is paused. Nothing new starts, working threads were
   * stopped, and the project chat takes no message until Resume.
   */
  paused: z.object({ at: isoTime }).optional(),
  /**
   * The person's messages the coordinator has not answered yet, by entry id, while it answers them (`answering`) or
   * they wait for it. A start that still finds them, with the process that held them (`pid`) gone, knows that nobody
   * answers them any more.
   */
  coordinatorOwes: z.object({ messages: z.array(nonEmpty), answering: z.boolean().optional(), pid: z.number().int(), born: z.number().int().optional() }).optional(),
  /** The coordinator goes on with what waits then, because a budget in money is used up (CTL-1) or its provider takes no request (#2305). A workspace that sleeps is woken for it. */
  coordinatorWaitsUntil: isoTime.optional().catch(undefined),
  /** THR-24: the chat this project continues (Continue This Chat as a Project). */
  continuedFrom: z.object({ sessionId: nonEmpty, title: z.string(), at: isoTime }).optional(),
  /**
   * ART-47: the artifact id of the project's status board, made once when its first thread
   * started; a board the person deleted is not made again.
   */
  statusBoardId: nonEmpty.optional(),
  /** AUT-8: the channels of chat programs in which it lives, as the platform said last. */
  channelHomes: z.array(z.object({ id: nonEmpty, room: nonEmpty })).optional().catch(undefined),
  /** AUT-8: the last entry of the chat that those channels have heard of. */
  channelSeen: nonEmpty.optional().catch(undefined),
})
export type ThreadsIndex = z.infer<typeof threadsIndexSchema>

// ─── The project chat ───────────────────────────────────────────────────────

/**
 * THR-08: a thread on a coordinator's card (Suggested threads or a Plan), by its `key` on the card
 * (the reference's `plannedThreadSchema`). `waitsFor` names other threads of the same card by key.
 */
export const plannedThreadSchema = z.object({
  /** PRQ-10: of a branch that is taken apart: the files that are this part's (`stack-parts.ts`), and how many lines they change. */
  files: z.array(nonEmpty).max(5_000).optional().catch(undefined),
  size: stackSizeSchema.optional().catch(undefined),
  key: nonEmpty,
  title: nonEmpty,
  /** A few English words for the name of its branch, for a title in other letters than Latin ones. */
  branchWords: nonEmpty.optional().catch(undefined),
  task: nonEmpty,
  waitsFor: z.array(nonEmpty).optional(),
  doneWhen: z.array(nonEmpty).optional(),
  mode: z.string().optional(),
  /** Its budget in USD, when the person gave one. */
  budgetUsd: z.number().positive().optional(),
  /** MCH-2: where it will work, when somebody chose that for it; else as the workstream says. */
  worksOn: threadWorksOnSchema.optional().catch(undefined),
})
export type PlannedThread = z.infer<typeof plannedThreadSchema>

/** THR-08: one option of a Decision card: what it is, and what choosing it leads to. */
export const decisionOptionSchema = z.object({ label: nonEmpty, consequence: z.string() })
export type DecisionOption = z.infer<typeof decisionOptionSchema>

/**
 * THR-08: what the person did on a card (the reference's decision actions). `edit_plan`: the
 * person's **Done editing** on a Plan card; the plan as they left it is kept on the card, so it
 * shows again after a reload and is what starts, from **Start** or from "go" in the chat.
 */
export const CARD_DECISION_ACTIONS = ['start', 'start_plan', 'choose', 'dismiss', 'edit_plan', 'save', 'remove', 'start_attempts', 'update_setup'] as const
export type CardDecisionAction = (typeof CARD_DECISION_ACTIONS)[number]

/** THR-24: the kinds of row a Setup recommendations card holds. */
export const SETUP_ITEM_KINDS = ['folder', 'thread', 'schedule', 'setup_command', 'run_command', 'worktree_include'] as const
export type SetupItemKind = (typeof SETUP_ITEM_KINDS)[number]

/**
 * THR-24: one row of a Setup recommendations card, switched on until the person switches it off:
 * a folder for the project (`folder`), a thread to start (`thread`), a scheduled task to create
 * (`schedule`, as `schedule_task` takes it), the project's setup or run command (`command`), or
 * lines for a repository's `.worktreeinclude` (`folder` and `lines`).
 */
export const setupItemSchema = z.object({
  key: nonEmpty,
  kind: z.enum(SETUP_ITEM_KINDS),
  label: nonEmpty,
  detail: z.string().optional(),
  folder: nonEmpty.optional(),
  thread: z.object({ title: nonEmpty, task: nonEmpty, mode: nonEmpty.optional() }).optional(),
  schedule: z.object({
    name: nonEmpty,
    instructions: nonEmpty,
    schedule: z.enum(['hourly', 'daily', 'weekdays', 'weekly', 'once', 'interval']),
    time: z.string().optional(),
    minute: z.number().int().min(0).max(59).optional(),
    day: z.enum(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']).optional(),
    at: z.string().optional(),
    everyMinutes: z.number().int().min(1).optional(),
    /** The clock that `time` and `at` go by: of whoever the card was made for, whoever presses it. */
    timeZone: z.string().optional(),
  }).optional(),
  command: nonEmpty.optional(),
  lines: z.array(nonEmpty).optional(),
})
export type SetupItem = z.infer<typeof setupItemSchema>

/**
 * THR-17: one attempt on an attempts card, as it will start: its number, the profile (an AI
 * connection, by slug) and model it runs on, its effort, and the dollars it is expected to cost
 * (absent when its model has no known price: "cost not known").
 */
export const plannedAttemptSchema = z.object({
  index: z.number().int().min(1).max(THREADS_MAX_ATTEMPTS),
  connection: nonEmpty.optional(),
  connectionName: nonEmpty.optional(),
  modelId: nonEmpty.optional(),
  effort: z.enum(THINKING_LEVEL_IDS).optional(),
  expectedCostUsd: z.number().min(0).optional(),
})
export type PlannedAttempt = z.infer<typeof plannedAttemptSchema>

/** THR-17: what an attempts card's costs are estimated from: this project's threads, the person's chats, or a typical thread. */
export const attemptsCostBasisSchema = z.object({
  kind: z.enum(['threads', 'chats', 'typical']),
  count: z.number().int().min(0),
})
export type AttemptsCostBasis = z.infer<typeof attemptsCostBasisSchema>

/**
 * An emoji reaction on a person's or the coordinator's message (`by`: the person, or the
 * coordinator as `agent`). See `@nexgile/shared/reactions`.
 */
export const chatReactionSchema = z.object({
  emoji: nonEmpty.max(32),
  by: z.enum(['person', 'agent']),
  /** Which person, where several share the workspace. */
  person: z.object({ id: nonEmpty, name: nonEmpty }).optional().catch(undefined),
  at: z.number().finite(),
})

/** A message's reactions (20 different emoji, each from many people); a malformed list is dropped, never the line. */
const chatReactions = z.array(chatReactionSchema).max(2000).optional().catch(undefined)

const entry = <K extends string, S extends z.ZodRawShape>(kind: K, shape: S) =>
  z.object({ id: nonEmpty, at: isoTime, kind: z.literal(kind), ...shape })

/**
 * One line of the project chat (`chat.jsonl`), as the reference's `projectChatEntrySchema`.
 * Lines are appended; a torn last line is skipped on read. Live cards (`thread_card`) carry
 * only what names them: the page draws the rest from the thread record.
 */
export const projectChatEntrySchema = z.discriminatedUnion('kind', [
  entry('user_message', {
    text: z.string(),
    /** Attached files, as paths. */
    files: z.array(nonEmpty),
    /**
     * THR-03: the command file (`/name args`) the message ran, as the project's folder has it,
     * with its arguments filled in. `text` stays what the person typed.
     */
    command: z.object({ name: nonEmpty, prompt: z.string() }).optional(),
    editedAt: isoTime.optional(),
    deletedAt: isoTime.optional(),
    /** Emoji reactions on it: the person's, and the coordinator's own. */
    reactions: chatReactions,
    /**
     * A reply to an earlier message of the chat (`sessions/reply-to.ts`): the entry it answers,
     * who wrote it (`assistant`: the coordinator) and the quoted words, kept as they were.
     */
    inReplyTo: z.object({
      messageId: nonEmpty,
      role: z.enum(['user', 'assistant']),
      text: nonEmpty.max(REPLY_QUOTE_MAX),
      partial: z.boolean().optional(),
    }).optional(),
    /** Who wrote it, where several people share the workspace: absent on the desktop. */
    author: z.object({ id: nonEmpty, name: nonEmpty }).optional().catch(undefined),
    /** CTL-13: what the organisation's rules for messages did with it. */
    underRules: z.object({ did: z.enum(['hid', 'asks', 'let_through', 'refused']), rules: z.array(z.string()), contact: z.string().optional() }).optional().catch(undefined),
    /** What the person let through in it, as digests, for the coordinator's own chat. */
    letThrough: z.array(nonEmpty).optional().catch(undefined),
    /**
     * AUT-8: the person wrote it in a channel in which the workstream lives (`outside-workstream.ts`): the platform's ids of the message, of the channel and
     * of the conversation that the answer goes to, the channel as people read it, and what stood there before, which asks for nothing.
     */
    channel: z.object({ key: nonEmpty, home: nonEmpty, conversation: nonEmpty, room: nonEmpty, before: z.string().optional() }).optional().catch(undefined),
    /** AUT-8: the coordinator wrote it down in the memory of the workstream. */
    remembered: z.literal(true).optional().catch(undefined),
  }),
  entry('coordinator_message', {
    text: z.string(),
    /** The person's message it answers. */
    replyTo: nonEmpty.optional(),
    /**
     * The thread whose report or message the turn answered, when no person's message woke it: the
     * post is shown with that thread's card, after its report (`orderProjectChat`).
     */
    aboutThread: nonEmpty.optional(),
    /**
     * AUT-7: it is the report of a round for the workstream's goal. `measured` and `target` are the app's own numbers with their unit; `leftOut`: sentences of
     * the coordinator that claimed a better value than the measured one are not in the text.
     */
    aboutGoal: z.object({ id: nonEmpty, round: z.number().int(), measured: z.string().optional(), target: z.string().optional(), leftOut: z.array(z.string()).optional() }).optional().catch(undefined),
    /** The artifacts the coordinator made or changed in the turn, each at the last version it wrote (cards under the reply). */
    artifacts: z.array(z.object({ id: nonEmpty, version: z.number().int().positive(), name: nonEmpty, type: z.string().optional() })).max(50).optional().catch(undefined),
    /** The person's emoji reactions on it. */
    reactions: chatReactions,
  }),
  /** A started thread, under the person's message. Title and state are read live. */
  entry('thread_card', {
    threadId: nonEmpty,
    replyTo: nonEmpty.optional(),
    /** The title when the card was posted, for a thread whose record is gone. */
    title: nonEmpty,
  }),
  /** A thread's report, under its card. */
  entry('thread_report', { threadId: nonEmpty, report: threadReportSchema }),
  /**
   * THR-08: the coordinator's **Suggested threads** card (Start threads = Propose first): one row
   * per thread, each started by the person (its arrow, Start all, or in words). Under `replyTo`.
   */
  entry('suggested_threads', {
    threads: z.array(plannedThreadSchema).min(1),
    /** AUT-7: work for the workstream's goal: the threads that it starts count for that goal. */
    goal: goalRefSchema.optional().catch(undefined),
    replyTo: nonEmpty.optional(),
  }),
  /**
   * THR-08: the coordinator's **Plan** card for a big ask (more than three threads, or threads that
   * wait for each other): the threads in the order they start, each one's waits and Done when lines.
   */
  entry('plan_card', {
    summary: z.string(),
    threads: z.array(plannedThreadSchema).min(1),
    replyTo: nonEmpty.optional(),
    /** PRQ-10: the threads are the parts of a stack, from below: each one's pull request goes into the branch of the one before. */
    stack: plannedStackSchema.optional().catch(undefined),
  }),
  /**
   * THR-08: a **Decision** card: one question, two to four options, one recommended. `threadId`: a
   * thread put the choice to the person through the coordinator; the chosen option goes to it too.
   */
  entry('decision_card', {
    question: nonEmpty,
    context: z.string().optional(),
    options: z.array(decisionOptionSchema).min(2).max(4),
    recommended: z.number().int().min(0),
    threadId: nonEmpty.optional(),
  }),
  /**
   * THR-03: the coordinator's **Project instructions** card: the whole new text of the project's
   * instructions, asked for by the person. Nothing is saved until they click **Save**; **Dismiss**
   * leaves the instructions as they were. `why`: one line saying what changes.
   */
  entry('instructions_card', {
    text: z.string().max(16_000),
    why: z.string(),
    replyTo: nonEmpty.optional(),
  }),
  /**
   * THR-03: the coordinator's card for removing one of the project's folders: it names the threads
   * still working in it. Nothing is removed until the person clicks **Remove**, and removing the
   * folder stops none of them.
   */
  entry('folder_removal_card', {
    folder: nonEmpty,
    threadIds: z.array(nonEmpty),
    replyTo: nonEmpty.optional(),
  }),
  /**
   * THR-24: the coordinator's **Setup recommendations** card (`recommend_setup`): folders, threads,
   * scheduled tasks, the project's setup and run commands and `.worktreeinclude` lines, each switched
   * on. Nothing is added or started until the person's **Update setup** (an `update_setup` decision
   * with the rows left on); **Dismiss** applies nothing.
   */
  entry('setup_card', {
    items: z.array(setupItemSchema).min(1),
    replyTo: nonEmpty.optional(),
  }),
  /**
   * THR-08: what the person did on a card, recorded when they did it (`at`): a suggestion started
   * (`start`, its `itemKey`), a plan started (`start_plan`), an option chosen (`choose`, its index),
   * or the card dismissed; THR-03: an instructions card saved (`save`), a folder removed (`remove`).
   * `text`: their own message, when they said it in words. `threadIds`: the
   * threads it started. `threads`: a plan as the person edited it (`edit_plan`). Shown on its
   * card, never as a line of its own.
   */
  entry('decision', {
    cardId: nonEmpty,
    action: z.enum(CARD_DECISION_ACTIONS),
    itemKey: nonEmpty.optional(),
    /** THR-24: the rows of a Setup recommendations card the person left on (`update_setup`). */
    selected: z.array(nonEmpty).optional(),
    /** THR-24: what Update setup could not apply, row by row, in words. */
    failed: z.array(z.object({ key: nonEmpty, reason: z.string() })).optional(),
    option: z.number().int().min(0).optional(),
    text: z.string().optional(),
    threadIds: z.array(nonEmpty).optional(),
    threads: z.array(plannedThreadSchema).min(1).optional(),
  }),
  /**
   * THR-03: a line from the app the person sees (the page words it from `event`): the first look
   * (`first_look`, with its folder), or a coordinator turn that failed (`coordinator_failed`).
   * THR-05: how **Update from base** went for a thread (`update_from_base`).
   * THR-21: the person restarted the coordinator (`coordinator_restarted`), or stopped its reply
   * with Stop or Esc in the project chat's box (`coordinator_stopped`).
   * THR-07: What went wrong? offered for a thread that had trouble (`insights_offer`), under its card.
   * THR-03: the coordinator added the folder the person named (`folder_added`, with its `folder`).
   * THR-16: what the PR watcher saw on a thread's pull request (`pr_watch`, its `news` and PR
   * `number`), under the thread's card.
   * THR-10: two threads keep messaging each other (`messaging_loop`, `threadId` and `otherThreadId`).
   * THR-11: a chat moved into the project as a thread (`moved_to_thread`, `detail`: the chat's name),
   * and a thread's work and chat moved back to the person's folder (`moved_to_folder`, `detail`:
   * the files applied).
   */
  /**
   * THR-15: a thread's pull request, under its card, posted when the PR is first found (`by`:
   * the person's **Create PR** opened it). Its state and buttons are drawn from the thread's `pr`.
   */
  /**
   * THR-10: a message one thread wrote to another with `message_project`, under the sender's card.
   * `delivery`: told it mid-turn (`steered`), ran it again (`ran`), or kept it for its next turn (`held`).
   */
  entry('thread_message', {
    from: nonEmpty,
    to: nonEmpty,
    text: z.string(),
    delivery: z.enum(['steered', 'ran', 'held', 'coordinator']),
    /** To the coordinator: the person's own last message in the sender's pane, word for word, which it passed on. */
    personWords: z.string().optional(),
  }),
  /**
   * THR-17: several attempts at one task, each with what it runs on and its expected cost, the total
   * and what the estimate is based on. Nothing starts until the person's **Start** (a `start_attempts`
   * decision), or their go in words; each attempt is then a thread whose `attempt.group` names this card.
   */
  entry('attempts_card', {
    title: nonEmpty.max(THREADS_TITLE_MAX),
    task: z.string(),
    /** The git folder the attempts work in, each in a worktree of its own. */
    folder: nonEmpty,
    mode: nonEmpty.optional(),
    attempts: z.array(plannedAttemptSchema).min(THREADS_MIN_ATTEMPTS).max(THREADS_MAX_ATTEMPTS),
    /** The budget of each attempt in USD, when the person gave one. */
    budgetUsd: z.number().positive().optional(),
    basis: attemptsCostBasisSchema,
    replyTo: nonEmpty.optional(),
  }),
  entry('pr_card', {
    threadId: nonEmpty,
    number: z.number().int().positive(),
    url: nonEmpty,
    by: z.literal('person').optional(),
    /** THR-13: the PR is in this one of the thread's other repositories (its folder), not its own. */
    repo: z.string().optional(),
    /** PRQ-6: whose name it has at the Git server, where the organisation asked for that of the person. */
    name: pullRequestNameSchema.optional().catch(undefined),
  }),
  entry('event', {
    event: z.enum([
      'first_look', 'coordinator_failed', 'update_from_base', 'coordinator_restarted', 'coordinator_stopped', 'insights_offer', 'folder_added', 'pr_watch', 'messaging_loop', 'moved_to_thread', 'moved_to_folder', 'folder_answer',
      'daily_cap', 'cost_limit', 'idle_wake', 'paused', 'resumed', 'continued_from_chat', 'attempt_kept',
      'rewound', 'rewind_undone', 'app_port', 'work_item_run', 'budget_end', 'goal', 'channel_report', 'stack', 'branch_name_refused',
    ]),
    // #2305 `branch_name_refused`: the Git host has a rule for the names of branches (`threadId`; `detail`: what it says)
    /** PRQ-10 `stack`: what happened to a part of a stack (`threadId`; `detail`: the same in words, for an app that is older). */
    stack: stackNewsSchema.optional().catch(undefined),
    /** AUT-8 `channel_report`: what the platform reported in a channel in which the workstream lives (`detail`): its id there, the channel, and when that was. */
    channel: z.object({ home: nonEmpty, report: nonEmpty, room: nonEmpty, at: isoTime }).optional().catch(undefined),
    /**
     * AUT-7 `goal`: what happened to the workstream's goal (`detail`: the same in words, for an app that is older). `by`: the name of the person who did it;
     * `value`, `target`: with their unit, as people read them.
     */
    goal: z.object({
      id: nonEmpty,
      what: z.enum(GOAL_NEWS),
      round: z.number().int().optional(),
      title: z.string().optional(),
      value: z.string().optional(),
      target: z.string().optional(),
      by: z.string().optional(),
      why: z.string().optional(),
      /** #2470: a number of the company map measures it. Its value is for the people of the workspace who may ask for it, and goes nowhere else. */
      ofMap: z.literal(true).optional(),
    }).optional().catch(undefined),
    /** CTL-1 `budget_end`: the coordinator waits for money (`detail`: the same in words, for an app that is older). */
    budgetEnd: threadBudgetEndSchema.optional().catch(undefined),
    folder: z.string().optional(),
    detail: z.string().optional(),
    /** #2305 `coordinator_failed`: what is wrong with the provider. It asks again by itself; absent: it does not. */
    trouble: z.enum(AI_TROUBLES).optional().catch(undefined),
    /** `coordinator_stopped`, `coordinator_failed`: the person's message the reply was for; the line stands under it. */
    replyTo: nonEmpty.optional(),
    /** THR-05 `update_from_base`: the thread it was for, and how it went. */
    threadId: nonEmpty.optional(),
    outcome: z.enum(['merged', 'up_to_date', 'conflict', 'refused', 'failed']).optional(),
    /** THR-07 `insights_offer`: why What went wrong? is offered for the thread. */
    reason: z.enum(THREAD_INSIGHTS_REASONS).optional(),
    /** THR-16 `pr_watch`: what is new on the thread's pull request, and which one. */
    news: z.enum(THREAD_PR_NEWS).optional(),
    /** #2305 `merge_held`: what the rule wants. */
    wants: z.array(prWantsSchema).optional().catch(undefined),
    number: z.number().int().positive().optional(),
    /** THR-16 `merged_when_ready`: how it was merged. */
    method: z.enum(THREAD_MERGE_METHODS).optional(),
    /** THR-10 `messaging_loop`: the other thread of the pair (`threadId` wrote last). */
    otherThreadId: nonEmpty.optional(),
    /** THR-12 `rewound`: how (`detail`: when the message arrived). */
    mode: z.enum(THREAD_REWIND_MODES).optional(),
    /**
     * THR-24: `daily_cap` (the cap, in `count`, and `until` when it holds), `idle_wake` (how long the thread sat idle, in
     * `minutes`, and about how many `tokens` it reads again), `continued_from_chat` (the chat's
     * `title`, and whether it still `running`). `coordinator_restarted`: `running` is false when the
     * coordinator was writing no reply, so that none was lost.
     */
    count: z.number().int().nonnegative().optional(),
    until: isoTime.optional().catch(undefined),
    minutes: z.number().int().nonnegative().optional(),
    tokens: z.number().int().nonnegative().optional(),
    title: z.string().optional(),
    running: z.boolean().optional(),
    /** THR-14 `app_port`: the thread's own port was taken (`wantedPort`), so its app runs on `port`. */
    port: z.number().int().positive().optional(),
    wantedPort: z.number().int().positive().optional(),
    /** THR-17 `attempt_kept`: the other attempts resolved (`detail`: the titles of those that could not be). */
    others: z.number().int().min(0).optional(),
    /** HND-02 `work_item_run`: the work item the thread (`threadId`) was started from, and who asked for the run. */
    workItemKey: z.string().optional(),
    workItemUrl: z.string().optional(),
    requestedBy: z.string().optional(),
  }),
])
export type ProjectChatEntry = z.infer<typeof projectChatEntrySchema>
export type ProjectChatEntryKind = ProjectChatEntry['kind']

// ─── What the project page reads ────────────────────────────────────────────

/** A project's threads state, as the project page's Chat, Threads and Overview tabs read it. */
export interface ProjectThreadsState {
  projectId: string
  projectSlug: string
  chat: ProjectChatEntry[]
  threads: ThreadRecord[]
  /**
   * Threads run only in a trusted folder. null: the project has no folder yet (it can answer
   * questions, but a thread that changes code has nowhere to work).
   */
  folderTrusted: boolean | null
  /** The project's folder, when it has one. */
  folder: string | null
  /** THR-03: the coordinator is answering (a turn of its chat runs). */
  coordinatorWorking?: boolean
  /** While it does, for how long already, in milliseconds (no time of day: a browser's clock is not the runner's). */
  coordinatorWorkingMs?: number
  /** The coordinator's own (hidden) session, once it has one: the project chat's `/context` reads its context use. */
  coordinatorSessionId?: string
  /** THR-14: the project has a run command and apps can run here: its threads' cards offer **Run**. */
  appsAvailable?: boolean
  /** MCH-2: threads may work on machines of their own here. */
  machines?: ThreadMachinesOffer
  /** PRQ-10: stacks of pull requests are on here: their buttons are shown. */
  stacks?: boolean
  /**
   * THR-09: the coordinator has worked on one turn for over 5 minutes: the chat shows "The
   * coordinator hasn't responded in over 5 minutes" with **Restart**.
   */
  coordinatorSilent?: boolean
  /**
   * THR-09: the coordinator's request failed and is being retried: its line ("Rate limited.
   * Retrying in 5s (attempt 2/10)..."), shown in the chat in place of "working".
   */
  coordinatorRetrying?: string
  /**
   * While it works: grows now and then as long as its model is at work (it answers, takes steps, thinks). The chat
   * shows none of that, and would otherwise say after a minute that no reply came from the model yet.
   */
  coordinatorHeard?: number
  /** THR-24: the project is paused (Threads: Pause), since this time. */
  pausedAt?: string
  /** AUT-8: the channels of chat programs in which it lives (`outside-workstream.ts`), as people read them. */
  channels?: Array<{ id: string; room: string }>
  /**
   * THR-23: another window of the app runs this project (the first window that opened it): this
   * one shows it read-only, and nothing typed here is sent until that window closes.
   */
  runningElsewhere?: boolean
}

/**
 * THR-18: what the person changes on a thread from its Overview row (never the coordinator):
 * its title (**Rename…**), **Pin** / **Unpin**, **Color** (null: None), and **Snooze** (`until`
 * an ISO time, or absent: until it needs you; null: **Unsnooze**).
 */
export interface ThreadMarksPatch {
  title?: string
  pinned?: boolean
  color?: ThreadColor | null
  snooze?: { until?: string } | null
}

/** THR-21: what Project settings shows beside the project's thread settings. */
export interface ProjectThreadsSettingsInfo {
  /** Whether this computer can be kept awake while threads work (false on a headless server). */
  keepAwakeAvailable: boolean
  /**
   * The project's folder and whether it is a git repository; null without a folder. THR-05:
   * `branches`: for a repository, the default branch threads start from and the branches the
   * **Base branch** picker offers (local and `origin`'s, by name).
   */
  folder: { path: string; isGit: boolean; branches?: { default: string; names: string[] } } | null
  /** MCH-2: threads may work on machines of their own here (**Threads work on**). */
  machines?: ThreadMachinesOffer
  /** PRQ-10: stacks of pull requests are on here: how their parts are kept up to date can be chosen. */
  stacks?: boolean
  /** Why **New issues start threads** starts none now, in `gh`'s or the app's words (not translated); absent when it does. */
  issueThreadsProblem?: string
  /** AUT-8: the channels of chat programs in which it lives, as people read them. */
  channels?: string[]
}

/** Pushed on `threads:changed` when a project's chat or threads change. */
export interface ProjectThreadsChangedEvent {
  workspaceId: string
  projectId: string
}

// ─── New project: "Before you start" (THR-02) ───────────────────────────────

/** What the GitHub CLI check found wrong: not installed, not signed in, it failed to run, or the repository has no remote to push to. */
export type GitHubCliProblem = 'gh-missing' | 'gh-signed-out' | 'gh-error' | 'no-remote'

/**
 * Whether `gh` is installed and signed in, for a project whose threads open pull requests.
 * It names what to do and never blocks Create (as in the Coding Agent). In a folder whose requests
 * the app opens itself (GitLab, Azure DevOps and Bitbucket in the cloud), `gh` is not asked:
 * `requests` names the host, or `none` for a read-only copy that nothing can be pushed to.
 */
export interface GitHubCliCheck {
  ok: boolean
  requests?: Exclude<RequestsBy, 'agent'>
  problem?: GitHubCliProblem
  /** What `gh` printed when it ran and failed (not translated); absent for a missing or signed-out `gh`. */
  detail?: string
  checkedAt: number
}
