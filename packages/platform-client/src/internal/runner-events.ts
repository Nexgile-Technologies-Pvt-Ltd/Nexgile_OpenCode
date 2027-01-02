/**
 * PLT-15's runner events (`POST /internal/v1/runner/events`, step 2): the envelope a runner sends and the one
 * registry of event types, `RUNNER_EVENT_TYPES`, with the schema of each type's `data`. An issue that needs a
 * new type adds it here with its schema and a sample in `test/internal/runner-events.test.ts` (PLT-15 step 2).
 * RUN-05 started the file with its three repository trust types; PLT-15 added the launch types (the thread notices,
 * `session.turn_finished`, `task.finished`, `usage.ai_tokens`, `runner.warning`); RUN-11 added `llm_connection.saved` and
 * `llm_connection.deleted`; RUN-18 the browser's test accounts and project file (`browser_secret.*`,
 * `browser_project_file.*`); HND-02 `work_item_thread.changed`; CWK-2 `work_item_thread.steps`;
 * CWK-4 `work_item_thread.tried`; DOR-1 `outside_thread.changed`; SHW-1 `session.deleted`;
 * AUT-1 `task_start.changed`; PRQ-6 `session.committed`; AUT-5 `task_limits.reached` and `task_limits.changed`; AUT-4 `task_event.seen`;
 * AUT-7 `workstream_goal.changed`; USE-6 `workstream_goal.number`; WIS-6 `look_back.changed`; CLI-9 `setup.taken`, `setup.keys_saved` and `setup.commands_allowed`; AUT-8 `workstream.news`; MCH-5
 * `containers.used` and `containers.changed`; CTL-13 `message_rule.hit`, and `side_service.changed` (MCH-6);
 * LST-3 `work.refused`.
 *
 * `data` is at most 8 KiB of JSON. Events carry names, paths, commits and counts, never message or tool
 * content. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { AI_CONNECTION_ERROR_CODES } from '../schemas/ai-settings.ts'
import { CLOUD_RUN_STEP_LIMITS, CLOUD_RUN_STEP_REASONS, CLOUD_RUN_STEP_STATES, CLOUD_RUN_STEPS, CloudRunLeft, CloudRunStepNumbers } from '../schemas/cloud-run-steps.ts'
import { CLOUD_RUN_TRY_LIMITS, CloudRunTry } from '../schemas/cloud-run-try.ts'
import { COWORK_THREAD_LIMITS, COWORK_THREAD_NEEDS, CoworkThreadPlanStep } from '../schemas/cowork-threads.ts'
import { IncidentReport } from '../schemas/incidents.ts'
import { MESSAGE_FOUND_KINDS, MESSAGE_OUTCOMES, MESSAGE_PLACES, MESSAGE_RULE_LIMITS } from '../schemas/message-rules.ts'
import { ACTS_THAT_NEED_A_RIGHT, RULES_THAT_REFUSE } from '../schemas/rule-sets.ts'
import { COMMIT_NAMES } from '../schemas/git-commits.ts'
import { CLOUD_RUN_STEP_MODELS_MAX, MODEL_KINDS, MODEL_REPLACED_WHY, ModelNameSaid, RUN_MODEL_ROLES } from '../schemas/model-words.ts'
import { OrgConnectionWorkspaceSlug } from './ai-settings.ts'
import { WorkstreamGoalNumberData } from './data-numbers.ts'
import { CodeMeasurement } from '../schemas/code-findings.ts'
import { UsageSpendFields } from './spend.ts'
import { TASK_LIMITED_BY, TASK_RUN_STATES } from '../schemas/task-starts.ts'

/** The most `data` may hold, as UTF-8 JSON. */
export const RUNNER_EVENT_DATA_MAX_BYTES = 8 * 1024
/** At most this many events per `events` call. */
export const RUNNER_EVENTS_PER_CALL = 100

const iso = z.iso.datetime({ offset: true })
/** A Git commit id: SHA-1 (40 hex) or SHA-256 (64 hex). */
const CommitSha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
/** `owner/name` of a connected repository (PLT-15's `RunnerRepository.fullName`). */
const RepositoryName = z.string().min(1).max(200)
/** A checkout's path on the runner; left out when longer (PLT-10's audit `details.path` holds 200). */
const CheckoutPath = z.string().min(1).max(200)

/**
 * RUN-05: a person trusted a repository checkout at the commit they reviewed. Audit row `repository.trusted`
 * (PLT-10's `auditRunnerEventSink`); the event's `userId` is the person.
 */
export const RepositoryTrustedData = z.strictObject({
  repository: RepositoryName,
  path: CheckoutPath.optional(),
  /** Absent for a repository without a commit yet. */
  commitSha: CommitSha.optional(),
})

/**
 * RUN-05: a checkout lost its trust: a person took it back (`taken_back`, `userId` is the person), or the
 * trust list and the trust record disagreed at start (`record_mismatch`, no person). Audit row `repository.untrusted`.
 */
export const RepositoryUntrustedData = z.strictObject({
  repository: RepositoryName,
  path: CheckoutPath.optional(),
  reason: z.enum(['taken_back', 'record_mismatch']),
})

/** The most file names `repository.trust_files_changed` lists (`fileCount` counts them all). */
export const TRUST_FILES_CHANGED_MAX_FILES = 100

/**
 * RUN-05: files that trust loads (hooks, agents, steering, skills, context files, commands, modes) differ between
 * the trusted commit and the checkout's HEAD or its default branch after a fetch. Trust stays; PLT-12 may tell
 * the workspace's admins.
 */
export const RepositoryTrustFilesChangedData = z.strictObject({
  repository: RepositoryName,
  path: CheckoutPath.optional(),
  /** The commit that was trusted. */
  commitSha: CommitSha.optional(),
  files: z.array(z.string().min(1).max(512)).max(TRUST_FILES_CHANGED_MAX_FILES),
  fileCount: z.number().int().min(0),
  /** Fewer names than `fileCount` (the list was cut to fit). */
  truncated: z.boolean(),
})

// --- PLT-15's launch types ---------------------------------------------------------------------------------------

/** A count of something (messages, tool calls, tokens, milliseconds). */
const Count = z.int().min(0)
/** A short machine code (an error code, a warning), never free text. */
const Code = z.string().regex(/^[a-z0-9][a-z0-9_.:-]{0,59}$/)
/** A model name as the connection names it (`deepseek-chat`, `claude-…`). */
const ModelName = z.string().min(1).max(200)

/**
 * The thread notices of the runner (`ThreadNoticeKind` of `packages/shared/src/threads/lifecycle.ts`), one type each:
 * `finished`, `needs_you`, `error` (`thread.failed`), `turn`, `coordinator`, `reminder`. The event's `threadId`,
 * `sessionId` and `title` say which thread; `data` holds counts and codes only. PLT-10 shows `thread.finished` and
 * `thread.failed` in the activity feed; PLT-12 tells the people with `workspace.connect`.
 */
export const ThreadFinishedData = z.strictObject({ messages: Count.optional(), toolCalls: Count.optional(), durationMs: Count.optional() })
export const ThreadNeedsYouData = z.strictObject({ reason: z.enum(['permission', 'question', 'plan', 'other']).optional() })
export const ThreadFailedData = z.strictObject({ errorCode: Code.optional(), durationMs: Count.optional() })
export const ThreadTurnFinishedData = z.strictObject({ toolCalls: Count.optional(), durationMs: Count.optional() })
/** A coordinator posted in the thread; what it wrote stays on the runner. */
export const ThreadCoordinatorPostedData = z.strictObject({})
export const ThreadReminderData = z.strictObject({ dueAt: iso.optional() })
/** EVR-1: a thread waits for nobody any more: it was answered, went on, was resolved or is gone. The message about it on phones goes away. */
export const ThreadWaitOverData = z.strictObject({})
/** RUN-08: a thread hit its limit of automatic resumes and waits for a person. */
export const ThreadResumeLimitData = z.strictObject({ resumes: Count, limit: Count })

/** A session's turn ended (PLT-11 counts turns; RUN-12 sends the tokens as `usage.ai_tokens`). */
export const SessionTurnFinishedData = z.strictObject({ model: ModelName.optional(), toolCalls: Count.optional(), durationMs: Count.optional() })

/** A durable task ended (RUN-08). PLT-10 shows it in the activity feed. */
export const TaskFinishedData = z.strictObject({ taskId: z.string().min(1).max(200), outcome: z.enum(['succeeded', 'failed', 'cancelled']).optional(), durationMs: Count.optional() })

/**
 * RUN-12 step 9: the tokens of one turn (each a difference, never a running total), with the event's `userId` when a
 * person started the turn. PLT-11 bills from it.
 */
export const UsageAiTokensData = z.strictObject({
  model: ModelName,
  connectionKind: z.enum(['byok', 'platform']),
  inputTokens: Count,
  outputTokens: Count,
  cacheReadTokens: Count,
  cacheCreationTokens: Count,
  costUsd: z.number().min(0).finite(),
  // CTL-1: only to a platform that said `spend` in its heartbeat answer
  ...UsageSpendFields,
})

/** WEB-17: the warning a runner sends when a chat on one of the organisation's shared AI connections failed. */
export const AI_CONNECTION_ERROR_WARNING = 'org_ai_connection_error'

/**
 * Something on the runner needs an operator's eye (`code`, for example `disk_low`); nobody is notified. With `code`
 * `org_ai_connection_error` (WEB-17) it names the shared connection as the runner calls it (`org-<slug>`), the error's
 * code and the organisation AI settings version the runner had applied, so the platform can show it to the
 * organisation's admins and ignore an error about settings that changed since.
 */
export const RunnerWarningData = z.strictObject({
  code: Code,
  connectionSlug: OrgConnectionWorkspaceSlug.optional(),
  errorCode: z.enum(AI_CONNECTION_ERROR_CODES).optional(),
  settingsVersion: z.int().min(0).max(2_147_483_647).optional(),
})

// --- RUN-11 ---------------------------------------------------------------------------------------------------------

/** A connection's provider type or auth type (`pi_compat`, `api_key_with_endpoint`). */
const ConnectionKind = z.string().regex(/^[a-z0-9_]{1,40}$/)

/**
 * RUN-11: the workspace owner added or changed an AI connection (`llm_connection.saved`: the setup, a save or a
 * duplicate) or removed one (`llm_connection.deleted`). Audit rows of the same names (PLT-10's
 * `auditRunnerEventSink`); the event's `userId` is the person. The host the connection sends its requests to, when
 * it has one; never a key, token, sign-in code or path.
 */
export const LlmConnectionChangedData = z.strictObject({
  slug: z.string().min(1).max(100),
  providerType: ConnectionKind,
  authType: ConnectionKind,
  host: z.string().min(1).max(253).optional(),
})

// --- RUN-18 ---------------------------------------------------------------------------------------------------------

/**
 * RUN-18: a member saved a test account's value (`browser_secret.set`) or deleted it (`browser_secret.deleted`) in
 * Settings > Browser. `testAccount` is the key a project's `.nexgile/browser.json` names as `secret:<key>`; never the
 * value. Audit rows of the same names; the event's `userId` is the member.
 */
export const BrowserSecretChangedData = z.strictObject({
  testAccount: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/),
})

/**
 * RUN-18: the workspace owner approved a project's `.nexgile/browser.json` (its sites then open for every member) or
 * took the approval back. The file's path inside its repository (inside the project folder when it is in none; left
 * out when longer than 200 characters) and the SHA-256 the approval is bound to; never the file's content. Audit rows
 * of the same names.
 */
export const BrowserProjectFileChangedData = z.strictObject({
  repository: RepositoryName.optional(),
  path: CheckoutPath.optional(),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
})

/** CLI-9: somebody took over what they had set up in other tools: how many of each kind (`command 4, hook 1`), never a name or a path */
export const SetupTakenData = z.strictObject({ kinds: z.string().regex(/^[a-z]+ \d+(?:, [a-z]+ \d+)*$/).max(200) })

// --- HND-02 ---------------------------------------------------------------------------------------------------------

/** A thread's state (`ThreadState` of `packages/shared/src/threads/state.ts`). */
const ThreadStateName = z.enum(['working', 'queued', 'needs_you', 'finished', 'blocked', 'failed', 'stopped', 'resolved'])

/** The most characters of a summary the event carries (HND-02's `WORK_ITEM_ANSWER_MAX`: the answer of a run that only reads). */
export const WORK_ITEM_EVENT_SUMMARY_MAX = 4_000

/**
 * HND-02: a work item thread (Run in cloud) changed: its state, its pull request, its branch or why it stopped, at most
 * one every 2 seconds per thread (the latest wins). `runId` names the cloud run that started it; platform-api finds the
 * run by it and checks the run's workspace against the runner's token, never this event's. `summary` is the thread's
 * last report summary (model text, cut to 2,000 characters, the answer of a run that only reads to 4,000): platform-api
 * masks secrets in it before an item stores it, as the blocked reason or a comment. Never the task, the brief or messages.
 */
export const WorkItemThreadChangedData = z.strictObject({
  runId: z.string().min(1).max(200),
  threadId: z.string().min(1).max(200),
  /** CWK-2: the round of the run, once a change was asked for (absent: the first). */
  round: z.int().min(1).max(CLOUD_RUN_STEP_LIMITS.rounds).optional(),
  state: ThreadStateName,
  pr: z.strictObject({ url: z.url().max(2_000), number: z.int().positive(), state: z.enum(['open', 'draft', 'merged', 'closed']) }).optional(),
  branch: z.string().min(1).max(300).optional(),
  summary: z.string().max(WORK_ITEM_EVENT_SUMMARY_MAX).optional(),
  stopReason: Code.optional(),
  spentUsd: z.number().min(0).finite(),
  /** Only once a person approved more than the budget the run was started with. */
  budgetUsd: z.number().positive().finite().optional(),
  at: iso,
})

/**
 * DOR-1: a thread that somebody started from outside the app changed, at most one every 2 seconds per thread (the latest wins).
 * `outsideId` is the platform's id of it; platform-api checks its workspace against the runner's token, never this event's.
 * `question` is what it waits for and `report` the last thing that it reported (texts of its model, secrets masked by the runner
 * and once more by platform-api): what somebody outside has to read to answer. Never the task, nor any other message. The runner cuts
 * the report so that the event keeps to `RUNNER_EVENT_DATA_MAX_BYTES`. The answers to `threads:startOutsideThread` and
 * `threads:sendToOutsideThread` hold the same (`now`).
 */
export const OutsideThreadChangedData = z.strictObject({
  outsideId: z.string().min(1).max(200),
  projectId: z.string().min(1).max(200),
  projectSlug: z.string().min(1).max(100),
  threadId: z.string().min(1).max(200),
  state: ThreadStateName,
  question: z
    .strictObject({
      needs: z.enum(COWORK_THREAD_NEEDS),
      text: z.string().max(COWORK_THREAD_LIMITS.question),
      choices: z.array(z.string().max(COWORK_THREAD_LIMITS.choice)).max(COWORK_THREAD_LIMITS.choices),
    })
    .optional(),
  report: z.string().max(COWORK_THREAD_LIMITS.report).optional(),
  stopReason: Code.optional(),
  pr: z
    .strictObject({ url: z.url().max(2_000), number: z.int().positive(), state: z.enum(['open', 'draft', 'merged', 'closed']), checks: z.enum(['none', 'pending', 'passing', 'failing']) })
    .optional(),
  /** DOR-7: it finished and its folder holds no change, so no pull request will follow. */
  changedNothing: z.literal(true).optional(),
  branch: z.string().min(1).max(300).optional(),
  /** DOR-9: the branch of an open pull request onto which it puts its commits, and the newest of them that the code host has there. */
  landed: z.strictObject({ branch: z.string().min(1).max(300), commit: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/) }).optional(),
  /** DOR-7: the steps of its plan, only of a thread that was started with `tellPlan`. */
  plan: z.array(CoworkThreadPlanStep).max(COWORK_THREAD_LIMITS.planSteps).optional(),
  /** AUT-6: what it found out about an alarm, only of a thread that was started with `tellIncident`. */
  incident: IncidentReport.optional(),
  /** SCN-5: the numbers of its repair, before it and after it, only of a thread that was started with `tellMeasured`. */
  measured: z
    .array(
      z.strictObject({
        finding: z.int().min(1).max(20),
        moment: CodeMeasurement.shape.moment,
        way: CodeMeasurement.shape.way,
        value: CodeMeasurement.shape.value,
        unit: CodeMeasurement.shape.unit,
        of: CodeMeasurement.shape.of,
        by: CodeMeasurement.shape.by,
        passed: CodeMeasurement.shape.passed,
        missing: CodeMeasurement.shape.missing,
        at: iso,
      }),
    )
    .max(40)
    .optional(),
  spentUsd: z.number().min(0).finite(),
  /** DOR-3: its model has no price, so what it cost is not known, and its budget does not stop it. */
  withoutPrice: z.literal(true).optional(),
  /** Only once a person approved more than the budget it was started with. */
  budgetUsd: z.number().positive().finite().optional(),
  at: iso,
})

/**
 * CWK-2: the steps of a work item thread, for one that was started with steps: all of the round it is in, as they are now, at
 * most one event every 2 seconds per thread. What an agent says of a step is not taken over by itself: the runner counts files and
 * tests, and platform-api checks again what it can (`handoff/steps.ts`). `costUsd` is what each step of this round cost, and
 * `spentUsd` what the thread spent in all its rounds. `plan` is the agent's plan (Markdown), sent once and cut so that the event
 * keeps to `RUNNER_EVENT_DATA_MAX_BYTES`. `left`, once the thread has reported: what the checks of a second agent left for the person
 * (CWK-3), cut the same way. Texts are masked by the runner and by platform-api. Never the task or messages.
 */
export const WorkItemThreadStepsData = z.strictObject({
  runId: z.string().min(1).max(200),
  threadId: z.string().min(1).max(200),
  round: z.int().min(1).max(CLOUD_RUN_STEP_LIMITS.rounds),
  steps: z
    .array(
      z.strictObject({
        step: z.enum(CLOUD_RUN_STEPS),
        state: z.enum(CLOUD_RUN_STEP_STATES),
        reason: z.enum(CLOUD_RUN_STEP_REASONS).optional(),
        startedAt: iso.optional(),
        endedAt: iso.optional(),
        activeSince: iso.optional(),
        seconds: z.int().min(0).max(100_000_000),
        summary: z.string().min(1).max(CLOUD_RUN_STEP_LIMITS.summaryChars).optional(),
        numbers: CloudRunStepNumbers.optional(),
        costUsd: z.number().min(0).finite(),
        /** CWK-7: which model did it, of a run whose request named models (`models`). */
        models: z
          .array(
            z.strictObject({
              role: z.enum(RUN_MODEL_ROLES),
              kind: z.enum(MODEL_KINDS).optional(),
              model: ModelNameSaid,
              costUsd: z.number().min(0).finite(),
              insteadOf: z.strictObject({ model: ModelNameSaid, why: z.enum(MODEL_REPLACED_WHY) }).optional(),
            }),
          )
          .max(CLOUD_RUN_STEP_MODELS_MAX)
          .optional(),
      }),
    )
    .min(1)
    .max(CLOUD_RUN_STEPS.length),
  spentUsd: z.number().min(0).finite(),
  plan: z.string().min(1).max(CLOUD_RUN_STEP_LIMITS.planChars).optional(),
  left: CloudRunLeft.extend({ at: iso }).optional(),
  at: iso,
})

/**
 * CWK-4: how the change of a work item thread was tried out in the running application, once for each time. The words are those of the
 * agent that tried, masked by the runner and by platform-api, and cut so that the event keeps to `RUNNER_EVENT_DATA_MAX_BYTES`.
 * Never the page's text, the change or a file's path; the recording stays in the workspace.
 */
export const WorkItemThreadTriedData = CloudRunTry.omit({ why: true, recordingSeconds: true, film: true, at: true }).extend({
  runId: z.string().min(1).max(200),
  threadId: z.string().min(1).max(200),
  why: z.string().min(1).max(CLOUD_RUN_TRY_LIMITS.whyChars).optional(),
  recordingSeconds: z.int().min(0).max(100_000).optional(),
  at: iso,
})

/** SHW-1: a chat was deleted whose app has or had a preview address (`sessionId` of the event): its previews end with it. */
export const SessionDeletedData = z.strictObject({})

/** The most commits that one `session.committed` tells of. */
export const SESSION_COMMITTED_MAX = 50
/**
 * PRQ-6: commits that were made in a chat (`sessionId`, `title` of the event) and are at the Git server now, of one repository and in one
 * name. The event's `userId` is the person whose name it is, or who stands beside our bot. `why`: why it is our bot's
 * (`COMMIT_BOT_REASONS`; one that the platform does not know yet is left out). Sent again after a restart: a commit is kept once.
 * `signed` (PRQ-7): it carries a signature; said only to a platform that has signed commits.
 */
export const SessionCommittedData = z.strictObject({
  repositoryId: z.uuid(),
  as: z.enum(COMMIT_NAMES),
  why: Code.optional(),
  commits: z.array(z.strictObject({ sha: CommitSha, at: iso, signed: z.literal(true).optional() })).min(1).max(SESSION_COMMITTED_MAX),
})
/**
 * AUT-1: how the run stands that something from outside started, at most one event every 2 seconds for each thread. `startId` is the
 * start that its latest run came from; the thread of a task whose runs continue one thread stands for the starts before it too. A run is
 * a thread (`threadId` and `projectId`) or a chat (`sessionId`). Never the task or messages.
 */
export const TaskStartChangedData = z.strictObject({
  startId: z.uuid(),
  taskId: z.string().min(1).max(100),
  threadId: z.string().min(1).max(200).optional(),
  projectId: z.string().min(1).max(200).optional(),
  sessionId: z.string().min(1).max(200).optional(),
  state: z.enum(TASK_RUN_STATES),
  /** It reported that there was nothing new. */
  nothingNew: z.literal(true).optional(),
  spentUsd: z.number().min(0).finite(),
  at: iso,
})

/** AUT-4: events of GitHub that a task sees from inside its workspace (`GITHUB_EVENT_KINDS` of packages/shared, which a test compares). */
export const TASK_EVENT_KINDS = ['pr_opened', 'pr_updated', 'pr_merged', 'pr_draft', 'ci_finished', 'push', 'release_published'] as const
/**
 * AUT-4: a task that looks at what comes in before it starts a run saw something at GitHub by itself: it goes to the platform, which asks its check. `key`
 * is the event's own, the same each time it is told; `mark` the words in which a trigger on the platform knows it. The fields are texts of the pull request, the branch or the release, cut so that the event keeps
 * to `RUNNER_EVENT_DATA_MAX_BYTES`; they stand with the message in the list of the task, and not in `runner_events`.
 */
export const TaskEventSeenData = z.strictObject({
  taskId: z.string().min(1).max(100),
  kind: z.enum(TASK_EVENT_KINDS),
  key: z.string().min(1).max(500),
  mark: z.string().min(1).max(500).optional(),
  title: z.string().max(300),
  fields: z.record(z.string().min(1).max(50), z.string().max(6_000)),
})

/**
 * AUT-5: a limit of a task skipped starts (`skipped`, once a day at most), or the task switched itself off (`off`) because so many starts in a
 * row were skipped or failed. The envelope's `title` is the name of the task, `projectSlug` its project. For the owners of the workspace.
 */
export const TaskLimitsReachedData = z.strictObject({
  taskId: z.string().min(1).max(100),
  kind: z.enum(['skipped', 'off']),
  why: z.enum(['skipped', 'failed']),
  by: z.enum(TASK_LIMITED_BY).optional(),
  /** How many starts. */
  count: z.number().int().min(1).max(100_000_000),
  /** When there is room again. */
  until: iso.optional(),
})

/**
 * AUT-5: a person changed the limits of a task (`set`), raised them until midnight (`raised`) or ended that (`raise_ended`); the event's
 * `userId` is the person. `limits` hold from then on, `null` being no limit. Audit row `workspace.task_limits_changed`.
 */
export const TaskLimitsChangedData = z.strictObject({
  taskId: z.string().min(1).max(100),
  change: z.enum(['set', 'raised', 'raise_ended']),
  limits: z.strictObject({
    runUsd: z.number().min(0).finite().nullable(),
    perHour: z.number().int().min(0).nullable(),
    perDay: z.number().int().min(0).nullable(),
    monthUsd: z.number().min(0).finite().nullable(),
    atOnce: z.number().int().min(0).nullable(),
    offAfter: z.number().int().min(1).nullable(),
    whenFull: z.enum(['skip', 'wait']),
  }),
})

/**
 * AUT-7: a person set the goal of a workstream, changed it, or paused, resumed or ended it; `counted`: the values count from now on although what
 * measures them was changed; `round`: measured at once. The event's `userId` is the person. No words of the goal. Audit row
 * `workspace.workstream_goal_changed`.
 */
export const WorkstreamGoalChangedData = z.strictObject({
  projectId: z.string().min(1).max(100),
  goalId: z.string().min(1).max(100),
  change: z.enum(['set', 'changed', 'paused', 'resumed', 'ended', 'counted', 'round']),
  measure: z.enum(['command', 'check', 'source', 'map']),
  target: z.number().finite(),
  weeklyUsd: z.number().min(0).finite(),
})

/**
 * AUT-8: news of a workstream that lives in a channel of a chat program: how it stands, what a thread of it came to, what its coordinator answered to words
 * from a channel, a card on which it waits, what happened to its goal. A workstream that lives nowhere tells nothing. Secrets are masked and long words
 * cut by the runner, and platform-api masks once more. Never what somebody wrote in the app, nor the coordinator's answers to it.
 */
const Conversation = z.string().min(1).max(200)
const WorkstreamId = z.string().min(1).max(200)
const WorkstreamThread = OutsideThreadChangedData.pick({ threadId: true, state: true, question: true, report: true, stopReason: true, pr: true, changedNothing: true, branch: true, landed: true, spentUsd: true, withoutPrice: true, budgetUsd: true, at: true }).extend({
  title: z.string().max(300),
  startedAt: iso,
  /** When it came to this. */
  since: iso,
  /** The person, by their id. */
  worksFor: z.string().min(1).max(200).optional(),
})
export const WorkstreamNewsData = z.strictObject({
  projectId: WorkstreamId,
  news: z.discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('now'),
      now: z.strictObject({
        projectId: WorkstreamId,
        slug: z.string().min(1).max(200),
        name: z.string().max(500),
        isPaused: z.boolean(),
        isArchived: z.boolean(),
        goal: z
          .strictObject({
            id: WorkstreamId,
            title: z.string().max(400),
            state: z.enum(['active', 'paused', 'over']),
            way: z.enum(['under', 'over']),
            target: z.number().finite(),
            unit: z.string().max(100),
            values: z.array(z.strictObject({ at: iso, value: z.number().finite() })).max(100),
            report: z.strictObject({ at: iso, text: z.string().max(2_000) }).optional(),
          })
          .nullable(),
        spentUsd: z.number().min(0).finite(),
        homes: z.array(z.strictObject({ id: WorkstreamId, report: z.string().min(1).max(200).optional() })).max(10),
      }),
    }),
    z.strictObject({ kind: z.literal('thread'), thread: WorkstreamThread }),
    z.strictObject({ kind: z.literal('said'), id: WorkstreamId, conversation: Conversation, text: z.string().max(6_000), isCut: z.literal(true).optional() }),
    z.strictObject({ kind: z.literal('silent'), id: WorkstreamId, conversation: Conversation, why: z.enum(['failed', 'stopped', 'budget', 'nothing']), until: iso.optional() }),
    z.strictObject({
      kind: z.literal('card'),
      conversation: Conversation.optional(),
      card: z.strictObject({
        id: WorkstreamId,
        what: z.enum(['threads', 'choice', 'app']),
        text: z.string().max(2_000),
        options: z.array(z.string().max(300)).max(50),
        recommended: z.int().min(0).max(50).optional(),
        done: z.union([z.enum(['started', 'dismissed']), z.strictObject({ chose: z.string().max(300) })]).optional(),
      }),
    }),
    z.strictObject({
      kind: z.literal('goal'),
      id: WorkstreamId,
      what: z.enum(['reached', 'no_change', 'until', 'money', 'not_measured', 'paused']),
      title: z.string().max(400),
      value: z.string().max(200).optional(),
      target: z.string().max(200).optional(),
      why: z.string().max(200).optional(),
    }),
  ]),
})
export type WorkstreamNewsData = z.infer<typeof WorkstreamNewsData>

/**
 * WIS-6: a person took a proposal of a look back over, said no to it or took it back, or turned the look back at every chat on or off. `target`: where the
 * proposal goes to. The event's `userId` is the person. No words of the proposal. Audit row `workspace.look_back_changed`.
 */
export const LookBackChangedData = z.strictObject({
  change: z.enum(['taken', 'declined', 'undone', 'on_for_all', 'off_for_all']),
  target: z.enum(['workstream', 'folder', 'memory', 'skill', 'rule', 'service', 'packages', 'ask']).optional(),
  sessionId: z.string().min(1).max(200).optional(),
})

/**
 * MCH-5: what Docker and the system packages of the workspace used since the last such event: at a start when there is something new, every ten
 * minutes while Docker runs, and when it ends. `can`: whether this machine can have Docker, and `reason` why not.
 */
export const ContainersUsedData = z.strictObject({
  can: z.boolean(),
  reason: z.string().min(1).max(500).optional(),
  /** For how long Docker ran since then. */
  seconds: z.number().int().min(0).max(31 * 86_400),
  /** The most memory that Docker with its containers used since then. */
  memoryBytes: z.number().int().min(0),
  /** What images, containers and volumes take of the disk. */
  diskBytes: z.number().int().min(0),
  packages: z.number().int().min(0).max(100_000),
  packagesBytes: z.number().int().min(0),
})

/** The most packages that one event names; `count` counts them all. */
export const CONTAINERS_CHANGED_NAMES_MAX = 30

/**
 * MCH-5: a person turned Docker off or on in the workspace, deleted what it keeps, or added or removed system packages in the settings of a
 * project; the event's `userId` is the person. Audit row `workspace.containers_changed`. What a command does (`apt-get install`) is not in it.
 */
export const ContainersChangedData = z.strictObject({
  change: z.enum(['docker_on', 'docker_off', 'docker_reset', 'packages_added', 'packages_removed', 'packages_reset']),
  packages: z.array(z.string().min(1).max(200)).max(CONTAINERS_CHANGED_NAMES_MAX).optional(),
  count: z.number().int().min(1).optional(),
})

/**
 * MCH-6: a person turned a database beside the workspace on or off, changed its version, port, file or variables, or emptied it; the event's `userId` is the
 * person. Audit row `workspace.side_service_changed`.
 */
export const SideServiceChangedData = z.strictObject({
  service: z.enum(['postgres', 'mysql', 'redis']),
  change: z.enum(['on', 'off', 'changed', 'emptied']),
  version: z.string().min(1).max(20),
})

/** CTL-13: a rule for messages found something. Never what it was; the event's `userId` is whoever the work was for. */
export const MessageRuleHitData = z.strictObject({
  ruleId: z.uuid(),
  ruleName: z.string().max(MESSAGE_RULE_LIMITS.name),
  kind: z.enum(MESSAGE_FOUND_KINDS),
  count: z.number().int().min(1).max(1_000_000),
  outcome: z.enum(MESSAGE_OUTCOMES),
  place: z.enum(MESSAGE_PLACES),
  /** Some words around it, with a sign in the place of whatever a rule finds; only where the organisation switched that on. */
  excerpt: z.string().max(MESSAGE_RULE_LIMITS.excerpt + 2).optional(),
  /** The id of an earlier event: this is what came of that find, not one more. */
  of: z.uuid().optional(),
})

/**
 * LST-3: an agent, somebody at a terminal or a schedule was kept from something, by a right that the person does not have (CTL-3) or by a set of rules
 * (CTL-6); the event's `userId` is that person, where one is known. The same thing comes once an hour. Audit row `workspace.work_refused`.
 */
const Typed = z.literal(true).optional()
export const WorkRefusedData = z.discriminatedUnion('by', [
  z.strictObject({ by: z.literal('right'), what: z.enum(ACTS_THAT_NEED_A_RIGHT), typed: Typed }),
  /** `host`: the address, for a rule for the network. */
  z.strictObject({ by: z.literal('rules'), what: z.enum(RULES_THAT_REFUSE), host: z.string().min(1).max(253).optional(), typed: Typed }),
])

/** Every event type and the schema of its `data`. */
export const RUNNER_EVENT_TYPES = {
  'repository.trusted': RepositoryTrustedData,
  'repository.untrusted': RepositoryUntrustedData,
  'repository.trust_files_changed': RepositoryTrustFilesChangedData,
  'thread.finished': ThreadFinishedData,
  'thread.needs_you': ThreadNeedsYouData,
  'thread.failed': ThreadFailedData,
  'thread.turn_finished': ThreadTurnFinishedData,
  'thread.coordinator_posted': ThreadCoordinatorPostedData,
  'thread.reminder': ThreadReminderData,
  'thread.resume_limit': ThreadResumeLimitData,
  'thread.wait_over': ThreadWaitOverData,
  'session.turn_finished': SessionTurnFinishedData,
  'session.deleted': SessionDeletedData,
  'session.committed': SessionCommittedData,
  'task.finished': TaskFinishedData,
  'usage.ai_tokens': UsageAiTokensData,
  'runner.warning': RunnerWarningData,
  'llm_connection.saved': LlmConnectionChangedData,
  'llm_connection.deleted': LlmConnectionChangedData,
  'browser_secret.set': BrowserSecretChangedData,
  'browser_secret.deleted': BrowserSecretChangedData,
  'browser_project_file.approved': BrowserProjectFileChangedData,
  'browser_project_file.revoked': BrowserProjectFileChangedData,
  'setup.taken': SetupTakenData,
  'setup.keys_saved': z.strictObject({}),
  'setup.commands_allowed': z.strictObject({}),
  'work_item_thread.changed': WorkItemThreadChangedData,
  'work_item_thread.steps': WorkItemThreadStepsData,
  'work_item_thread.tried': WorkItemThreadTriedData,
  'outside_thread.changed': OutsideThreadChangedData,
  'task_start.changed': TaskStartChangedData,
  'task_event.seen': TaskEventSeenData,
  'task_limits.reached': TaskLimitsReachedData,
  'task_limits.changed': TaskLimitsChangedData,
  'workstream_goal.changed': WorkstreamGoalChangedData,
  // #2470: how a goal stands that numbers of the company map measure; the event's `userId` is whoever set it
  'workstream_goal.number': WorkstreamGoalNumberData,
  'workstream.news': WorkstreamNewsData,
  'look_back.changed': LookBackChangedData,
  'containers.used': ContainersUsedData,
  'containers.changed': ContainersChangedData,
  'side_service.changed': SideServiceChangedData,
  'message_rule.hit': MessageRuleHitData,
  'work.refused': WorkRefusedData,
} as const satisfies Record<string, z.ZodType>

/** RUN-08: the event type each engine notice kind (`ThreadNoticeKind`) is sent as. */
export const THREAD_NOTICE_EVENT_TYPES = {
  finished: 'thread.finished',
  needs_you: 'thread.needs_you',
  error: 'thread.failed',
  turn: 'thread.turn_finished',
  coordinator: 'thread.coordinator_posted',
  reminder: 'thread.reminder',
} as const satisfies Record<string, keyof typeof RUNNER_EVENT_TYPES>

export type RunnerEventType = keyof typeof RUNNER_EVENT_TYPES
export type RunnerEventData<T extends RunnerEventType> = z.infer<(typeof RUNNER_EVENT_TYPES)[T]>

/** A project's slug on the runner, as the web app's `?route=projects/project/<slug>` names it. */
export const RunnerProjectSlug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,62}$/)

/** One event as a runner sends it. `id` is the idempotency key (a repeated id is accepted and ignored). */
export const RunnerEvent = z.strictObject({
  id: z.uuid(),
  type: z.string().min(1).max(100),
  at: iso,
  sessionId: z.string().min(1).max(200).optional(),
  threadId: z.string().min(1).max(200).optional(),
  /** The project of a thread notice: its notification opens this project. */
  projectSlug: RunnerProjectSlug.optional(),
  /** The person the event is about (`principal.sub`); the platform keeps it only for a member of the workspace. */
  userId: z.string().min(1).max(200).nullable().optional(),
  title: z.string().max(200).optional(),
  data: z.record(z.string(), z.unknown()),
})
export type RunnerEvent = z.infer<typeof RunnerEvent>

export const RunnerEventsRequest = z.strictObject({ events: z.array(RunnerEvent).min(1).max(RUNNER_EVENTS_PER_CALL) })

/**
 * The body the route takes: 1 to 100 events, each checked on its own by the platform (`knownOfRunnerEvent`, then `runnerEventRejection`), so a
 * bad event is answered in `rejected` instead of failing the batch. A runner builds `RunnerEventsRequest`.
 */
export const RunnerEventsBody = z.strictObject({ events: z.array(z.unknown()).min(1).max(RUNNER_EVENTS_PER_CALL) })

export const RunnerEventRejectReason = z.enum(['unknown_type', 'invalid_data', 'too_large'])
export type RunnerEventRejectReason = z.infer<typeof RunnerEventRejectReason>

export const RunnerEventsResponse = z.object({
  accepted: z.number().int().min(0),
  rejected: z.array(z.object({ id: z.string(), reason: RunnerEventRejectReason })),
})
export type RunnerEventsResponse = z.infer<typeof RunnerEventsResponse>

export function isRunnerEventType(type: string): type is RunnerEventType {
  return Object.prototype.hasOwnProperty.call(RUNNER_EVENT_TYPES, type)
}

/** The size of `data` as the platform counts it: UTF-8 bytes of its JSON. */
export function runnerEventDataBytes(data: unknown): number {
  return new TextEncoder().encode(JSON.stringify(data) ?? '').length
}

/** What the platform answers for one event (PLT-15 step 2), once it is without what a later release added to it: null when accepted, else the reason it is rejected. */
export function runnerEventRejection(event: unknown): RunnerEventRejectReason | null {
  const envelope = RunnerEvent.safeParse(event)
  if (!envelope.success) return 'invalid_data'
  const { type, data } = envelope.data
  if (!isRunnerEventType(type)) return 'unknown_type'
  if (runnerEventDataBytes(data) > RUNNER_EVENT_DATA_MAX_BYTES) return 'too_large'
  return RUNNER_EVENT_TYPES[type].safeParse(data).success ? null : 'invalid_data'
}

/** An event is about the workspace of the token that brings it: one that names another is refused, and not read without it. */
const NEVER_ON_AN_EVENT = new Set(['orgId', 'workspaceId'])

/**
 * An event without the fields that this release does not know, and their names. While one release follows another, and after one was taken back, a runner speaks
 * with a platform that is older than itself. Refused whole, its event would be gone: a thread that somebody began from Slack would work for ever there. What else is
 * wrong with an event stays in it, for `runnerEventRejection`.
 */
export function knownOfRunnerEvent(raw: unknown): { event: unknown; leftOut: string[] } {
  const leftOut: string[] = []
  const known = (schema: z.ZodType, value: unknown, place: string): unknown => {
    const issues = schema.safeParse(value).error?.issues ?? []
    if (issues.length === 0 || !issues.every((issue) => issue.code === 'unrecognized_keys' && !(place === '' && issue.keys.some((key) => NEVER_ON_AN_EVENT.has(key))))) return value
    const copy = structuredClone(value)
    for (const issue of issues) {
      if (issue.code !== 'unrecognized_keys') continue
      const at = issue.path.reduce<unknown>((part, step) => (part as Record<PropertyKey, unknown>)[step], copy) as Record<string, unknown>
      for (const key of issue.keys) {
        delete at[key]
        leftOut.push([...(place ? [place] : []), ...issue.path, key].join('.'))
      }
    }
    return copy
  }
  const event = known(RunnerEvent, raw, '')
  const envelope = RunnerEvent.safeParse(event)
  if (!envelope.success || !isRunnerEventType(envelope.data.type) || runnerEventDataBytes(envelope.data.data) > RUNNER_EVENT_DATA_MAX_BYTES) return { event, leftOut }
  return { event: { ...envelope.data, data: known(RUNNER_EVENT_TYPES[envelope.data.type], envelope.data.data, 'data') }, leftOut }
}
