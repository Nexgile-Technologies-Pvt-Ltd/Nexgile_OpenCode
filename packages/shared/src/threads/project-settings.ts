/**
 * A project's thread settings (THR-21, issue #162): the Coding Agent's Project settings that are
 * about threads, stored on the OpenCode Project as `config.json` `threadSettings`.
 *
 * The rest of the reference's Project settings already are OpenCode Project settings: name, goal,
 * icon and color (PRJ-02, PRJ-11), Instructions (PRJ-02), Memory (PRJ-03), Environment with its
 * secrets in the credential store (PRJ-07), Tools (PRJ-08) and Usage with the cost limit (PRJ-10).
 * This module adds what only a project that runs threads has: the coordinator's and the threads'
 * profile and effort, Verify threads, Second opinion, insights, how threads land their work, keep
 * awake, Start threads, Threads at once, Thread approvals, Notifications and New issues start threads.
 *
 * On disk every field is optional and an absent one reads as the reference's default
 * (`projectThreadSettings`), so a project made before THR-21 needs no migration. Only Project
 * settings writes them (`applyProjectThreadSettingsPatch`, RPC `threads:updateProjectSettings`):
 * no coordinator tool, project file or repository sets them, Thread approvals least of all.
 *
 * A change reaches new threads and the coordinator's next turn, not threads already working.
 *
 * Pure and browser-safe: the Settings tab reads the defaults and checks a value as it is typed.
 */

import { z } from 'zod'
import { THINKING_LEVEL_IDS, type ThinkingLevel } from '../agent/thinking-levels.ts'
import { BRANCH_NAMES_MAX, branchNamesProblem } from './branch-names.ts'
import { threadWorksOnSchema, type ThreadWorksOn } from './machines.ts'
import { THREADS_SETTING_LIMITS } from './settings.ts'

// ─── Choices and limits ─────────────────────────────────────────────────────

/** **Start threads**: propose them first on a Suggested threads card (the default), or start without asking. */
export const THREAD_START_POLICIES = ['start', 'propose'] as const
export type ThreadStartPolicy = (typeof THREAD_START_POLICIES)[number]

/**
 * **How threads land their work**: open a pull request (the default), open one only when the
 * person asks, push the branch with no pull request, or the person's own landing prompt. No
 * choice lets a thread merge, force-push or push to its base or default branch.
 */
export const THREAD_LANDINGS = ['pr', 'pr_when_asked', 'push_branch', 'custom'] as const
export type ThreadLanding = (typeof THREAD_LANDINGS)[number]

/** The longest landing prompt a project keeps. */
export const LANDING_PROMPT_MAX = 1000

/** GitHub's longest label name (**Only issues with this label**). */
export const ISSUE_LABEL_MAX = 50

/** The most commands Thread approvals lists, and the longest one. */
export const THREAD_APPROVAL_MAX_COMMANDS = 50
export const THREAD_APPROVAL_COMMAND_MAX = 300

/** **When a thread finishes its task**: never, only while the app is in the background, or always. */
export const FINISHED_ALERTS = ['never', 'background', 'always'] as const
export type FinishedAlerts = (typeof FINISHED_ALERTS)[number]

/** **Raise a waiting thread again after (minutes)**: from 1 minute to a day. */
export const REMIND_AFTER_LIMITS = { min: 1, max: 24 * 60 } as const
export const DEFAULT_REMIND_AFTER_MINUTES = 15

/** The coordinator's effort when the person chose none (the reference: low, so it stays quick). */
export const DEFAULT_COORDINATOR_EFFORT: ThinkingLevel = 'low'

// ─── Schema ─────────────────────────────────────────────────────────────────

/**
 * A profile, a model and an effort, for the coordinator or for threads. In OpenCode a "profile"
 * is an AI connection (Settings → AI), named by its slug. Absent: the app's default connection,
 * the connection's default model, and the connection's own effort (the coordinator: low).
 */
export const projectModelChoiceSchema = z.object({
  connection: z.string().min(1).max(200).optional(),
  /**
   * A model of that connection, chosen as a chat's model picker chooses one (its id, or `auto`).
   * It goes with `connection`: a choice that changes the connection drops it.
   */
  model: z.string().min(1).max(200).optional(),
  effort: z.enum(THINKING_LEVEL_IDS).optional(),
}).strict()
export type ProjectModelChoice = z.infer<typeof projectModelChoiceSchema>

/**
 * The model a thread starts on. A model goes with the profile that chose it: the thread's own
 * when it names its connection, else the project's threads one when that names one; absent, the
 * connection's default (or, with no connection named at all, the model last picked in a chat).
 */
export function threadModel(own: ProjectModelChoice | undefined, project: ProjectModelChoice): string | undefined {
  if (own?.connection) return own.model
  return project.connection ? project.model : undefined
}

/** **Thread approvals**: what this project's threads do without asking. */
export const threadApprovalsSchema = z.object({
  /** **Threads run in auto mode**. Absent reads as on (`threadsRunInAutoMode`). */
  autoMode: z.boolean().optional(),
  /** **Edit files inside the thread's own folder**. Absent reads as on (`threadEditsApproved`). */
  edits: z.boolean().optional(),
  /** **Commands threads run without asking**, one pattern each (`npm test`, `pnpm lint *`). */
  commands: z.array(z.string().trim().min(1).max(THREAD_APPROVAL_COMMAND_MAX)).max(THREAD_APPROVAL_MAX_COMMANDS).optional(),
  /** **Push the thread's own branch**. */
  pushOwnBranch: z.boolean().optional(),
}).strict()
export type ThreadApprovals = z.infer<typeof threadApprovalsSchema>

/** **Notifications**: which of the project's moments the app tells the person of. */
export const projectNotificationsSchema = z.object({
  /** **A thread needs my input or hits an error**. Default on. */
  needsYou: z.boolean(),
  /** **The coordinator posts in the project chat**. Default on. */
  coordinatorPosts: z.boolean(),
  /** **Each time a thread finishes a turn**. Default off. */
  threadTurns: z.boolean(),
  /** **When a thread finishes its task**. Default: only while the app is in the background. */
  finished: z.enum(FINISHED_ALERTS),
  /** **Raise a waiting thread again after (minutes)**. Default 15. */
  remindAfterMinutes: z.number().int().min(REMIND_AFTER_LIMITS.min).max(REMIND_AFTER_LIMITS.max),
}).strict()
export type ProjectNotifications = z.infer<typeof projectNotificationsSchema>

/** **New issues start threads**: a thread for each issue opened after it was turned on (or only those with `label`). */
export const issueThreadsSettingSchema = z.object({
  on: z.boolean(),
  label: z.string().trim().min(1).max(ISSUE_LABEL_MAX).optional(),
  /** When it was turned on (kept by the app, not the page): issues opened from then count. */
  since: z.string().min(1).optional(),
}).strict()
export type IssueThreadsSetting = z.infer<typeof issueThreadsSettingSchema>

/** The longest **Base branch** name. */
export const BASE_BRANCH_MAX = 200

const atOnce = z.number().int().min(THREADS_SETTING_LIMITS.maxAtOnce.min).max(THREADS_SETTING_LIMITS.maxAtOnce.max)

/** `config.json` `threadSettings`, as stored: every field optional. */
export const projectThreadSettingsSchema = z.object({
  /** **Threads at once** for this project. Absent: Settings → Workstreams' `maxAtOnce`. */
  threadsAtOnce: atOnce.optional(),
  /**
   * THR-16: **Check pull requests every (minutes)** for this project's threads. Absent: Settings →
   * Threads' `prPollMinutes`.
   */
  prPollMinutes: z.number().int().min(THREADS_SETTING_LIMITS.prPollMinutes.min).max(THREADS_SETTING_LIMITS.prPollMinutes.max).optional(),
  /** **Start threads**. Default `start`. */
  startPolicy: z.enum(THREAD_START_POLICIES).optional(),
  /** **Verify threads before review** (THR-06). Default off: each check costs. */
  verify: z.boolean().optional(),
  /** **Second opinion before review** (THR-06). Default off. */
  secondOpinion: z.boolean().optional(),
  /** **Offer insights when a thread had trouble** (THR-07). Default off. */
  offerInsights: z.boolean().optional(),
  /** **Keep the computer awake while threads work**. Default on. */
  keepAwake: z.boolean().optional(),
  /**
   * **Resolve threads by themselves** (`threads/auto-resolve.ts`): a thread that finishes with
   * nothing left to review, and one idle for 7 days, is resolved without a click. Default on, as
   * in Claude.
   */
  autoResolve: z.boolean().optional(),
  /**
   * ART-47: **Status board** (`threads/status-board.ts`): the coordinator's "Project status" page,
   * a row per thread, made when the first thread starts and kept live. Default off (the person
   * turns it on in Project settings): off, nothing makes or keeps it, and the project leaves it out.
   */
  statusBoard: z.boolean().optional(),
  /** **How threads land their work** (THR-15). Absent: `threadLanding`. */
  landing: z.enum(THREAD_LANDINGS).optional(),
  /** The person's own landing prompt, used while `landing` is `custom`; kept when another is chosen. */
  landingPrompt: z.string().max(LANDING_PROMPT_MAX).optional(),
  /** SHW-2: **Share the app of each thread in its pull request**, in a cloud workspace. Absent: off. */
  previewInPullRequest: z.boolean().optional(),
  /** PRQ-10: **When a part of a stack changes, bring those above it up to date with**: a merge (the default), or a rebase of branches that only threads wrote. */
  stackUpdate: z.enum(['merge', 'rebase']).optional(),
  /** **Coordinator profile and effort**. */
  coordinator: projectModelChoiceSchema.optional(),
  /** **Thread profile and effort**. */
  threads: projectModelChoiceSchema.optional(),
  /** **Thread approvals**. */
  approvals: threadApprovalsSchema.optional(),
  /** **Notifications**. */
  notifications: projectNotificationsSchema.partial().strict().optional(),
  /** **New issues start threads**. Absent: off. */
  issueThreads: issueThreadsSettingSchema.optional(),
  /** MCH-2: **Threads work on**: the machine of the workspace (the default), or one of their own. */
  worksOn: threadWorksOnSchema.optional(),
  /**
   * THR-05: **Base branch** (Folders): the branch new thread worktrees start from, by its name
   * (`develop`; `origin/develop` is used when the remote has it). Absent: the default branch.
   */
  baseBranch: z.string().trim().min(1).max(BASE_BRANCH_MAX).regex(/^(?!-)(?!.*\.\.)[^\s~^:?*[\\]+$/, 'not a branch name').optional(),
  /** #2305: **Names of branches** (Environment): what new threads call their branches, such as `feature/{ticket}-{title}` (`branch-names.ts`). Absent: `nexgile/thread-<project8>/<title>`. */
  branchNames: z.string().trim().min(1).max(BRANCH_NAMES_MAX).refine(pattern => branchNamesProblem(pattern) === undefined, 'gives no branch of its own to each thread').optional(),
}).strict()
export type StoredProjectThreadSettings = z.infer<typeof projectThreadSettingsSchema>

/** A project's thread settings with every default filled in. */
export interface ProjectThreadSettings {
  /** Null: Settings → Workstreams' `maxAtOnce` (the project chose none). */
  threadsAtOnce: number | null
  /** THR-16: null: Settings → Workstreams' `prPollMinutes` (the project chose none). */
  prPollMinutes: number | null
  startPolicy: ThreadStartPolicy
  verify: boolean
  secondOpinion: boolean
  offerInsights: boolean
  keepAwake: boolean
  autoResolve: boolean
  statusBoard: boolean
  landing: ThreadLanding
  landingPrompt: string
  previewInPullRequest: boolean
  stackUpdate: 'merge' | 'rebase'
  coordinator: ProjectModelChoice
  threads: ProjectModelChoice
  approvals: ThreadApprovals
  notifications: ProjectNotifications
  issueThreads: IssueThreadsSetting
  /** MCH-2: the machine that new threads work on. */
  worksOn: ThreadWorksOn
  /** THR-05: the branch new thread worktrees start from; null: the repository's default branch. */
  baseBranch: string | null
  /** #2305: what new threads call their branches; null: `nexgile/thread-<project8>/<title>`. */
  branchNames: string | null
}

export const DEFAULT_PROJECT_NOTIFICATIONS: ProjectNotifications = {
  needsYou: true,
  coordinatorPosts: true,
  threadTurns: false,
  finished: 'background',
  remindAfterMinutes: DEFAULT_REMIND_AFTER_MINUTES,
}

/** What a project's thread settings read as: its own, the reference's default for the rest. */
interface SettingsSource {
  threadSettings?: unknown
  /** THR-02: "Threads open pull requests on GitHub" unticked reads as `pr_when_asked`. */
  threadsOpenPullRequests?: boolean
}

/** The stored settings, with a field that is not valid dropped (never thrown on: a project still opens). */
export function readStoredProjectThreadSettings(stored: unknown): StoredProjectThreadSettings {
  if (!stored || typeof stored !== 'object') return {}
  const record = stored as Record<string, unknown>
  const out: Record<string, unknown> = {}
  const shape = projectThreadSettingsSchema.shape
  for (const key of Object.keys(shape) as Array<keyof typeof shape>) {
    if (record[key] === undefined) continue
    const parsed = shape[key].safeParse(record[key])
    if (parsed.success) out[key] = parsed.data
  }
  return out as StoredProjectThreadSettings
}

/** A project's landing: its own, else `pr_when_asked` for a project made with pull requests unticked, else `pr`. */
export function threadLanding(config: SettingsSource): ThreadLanding {
  const stored = readStoredProjectThreadSettings(config.threadSettings)
  return stored.landing ?? (config.threadsOpenPullRequests === false ? 'pr_when_asked' : 'pr')
}

/** Whether the project's threads run in auto mode: on unless the person turned it off. */
export function threadsRunInAutoMode(approvals: Pick<ThreadApprovals, 'autoMode'> | undefined): boolean {
  return approvals?.autoMode !== false
}

/** Whether the project's threads edit files inside their own folder without asking: on unless the person turned it off. */
export function threadEditsApproved(approvals: Pick<ThreadApprovals, 'edits'> | undefined): boolean {
  return approvals?.edits !== false
}

/** A project's thread settings with every default filled in. */
export function projectThreadSettings(config: SettingsSource): ProjectThreadSettings {
  const stored = readStoredProjectThreadSettings(config.threadSettings)
  return {
    threadsAtOnce: stored.threadsAtOnce ?? null,
    prPollMinutes: stored.prPollMinutes ?? null,
    startPolicy: stored.startPolicy ?? 'propose',
    verify: stored.verify ?? false,
    secondOpinion: stored.secondOpinion ?? false,
    offerInsights: stored.offerInsights ?? false,
    keepAwake: stored.keepAwake ?? true,
    autoResolve: stored.autoResolve ?? true,
    statusBoard: stored.statusBoard ?? false,
    landing: threadLanding(config),
    landingPrompt: stored.landingPrompt ?? '',
    previewInPullRequest: stored.previewInPullRequest ?? false,
    stackUpdate: stored.stackUpdate ?? 'merge',
    coordinator: { effort: DEFAULT_COORDINATOR_EFFORT, ...stored.coordinator },
    threads: { ...stored.threads },
    approvals: { ...stored.approvals },
    notifications: { ...DEFAULT_PROJECT_NOTIFICATIONS, ...stored.notifications },
    issueThreads: stored.issueThreads ?? { on: false },
    worksOn: stored.worksOn ?? { own: false },
    baseBranch: stored.baseBranch ?? null,
    branchNames: stored.branchNames ?? null,
  }
}

/** THR-16: how often a project's open pull requests are read: its own minutes, else the app's `threads.prPollMinutes`. */
export function projectPrPollMinutes(config: SettingsSource, appMinutes: number): number {
  return readStoredProjectThreadSettings(config.threadSettings).prPollMinutes ?? appMinutes
}

/** **Threads at once** for a project: its own, else the app's `threads.maxAtOnce`. */
export function projectThreadsAtOnce(config: SettingsSource, appMaxAtOnce: number): number {
  return Math.max(1, readStoredProjectThreadSettings(config.threadSettings).threadsAtOnce ?? appMaxAtOnce)
}

// ─── Saving ─────────────────────────────────────────────────────────────────

/** A change from Project settings: any stored field, null to go back to its default. */
export type ProjectThreadSettingsPatch = {
  [K in keyof StoredProjectThreadSettings]?: StoredProjectThreadSettings[K] | null
}

/** Why a patch was refused; the page words it. */
export class ProjectThreadSettingsError extends Error {
  constructor(readonly code: 'invalid' | 'command_never_covered' | 'command_too_long' | 'too_many_commands', message: string) {
    super(message)
    this.name = 'ProjectThreadSettingsError'
  }
}

/**
 * The stored settings after a patch from Project settings. Throws on a field that is not valid,
 * so a bad value is never saved: a number out of range, an unknown choice, an approval command
 * that would cover a merge, a force-push or a branch deletion. `issueThreads.since` is the app's:
 * turning the setting on stamps `now`, turning it off forgets it, and the page cannot set it.
 */
export function applyProjectThreadSettingsPatch(
  current: unknown,
  patch: unknown,
  now: Date = new Date(),
): StoredProjectThreadSettings {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new ProjectThreadSettingsError('invalid', 'Invalid project thread settings')
  }
  const before = readStoredProjectThreadSettings(current)
  const next: Record<string, unknown> = { ...before }
  const shape = projectThreadSettingsSchema.shape
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (!(key in shape)) throw new ProjectThreadSettingsError('invalid', `Unknown project thread setting: ${key}`)
    if (value === null || value === undefined) {
      delete next[key]
      continue
    }
    const field = key as keyof typeof shape
    let candidate = value
    if (field === 'issueThreads' && typeof value === 'object') {
      const { since: _ignored, ...rest } = value as Record<string, unknown>
      const wasOn = before.issueThreads?.on === true
      const on = rest.on === true
      candidate = { ...rest, ...(on ? { since: wasOn && before.issueThreads?.since ? before.issueThreads.since : now.toISOString() } : {}) }
    }
    if (field === 'approvals' && typeof value === 'object') {
      const commands = (value as ThreadApprovals).commands
      if (Array.isArray(commands)) {
        const problem = threadCommandsProblem(commands.map(c => String(c)))
        if (problem) {
          if ('tooMany' in problem) throw new ProjectThreadSettingsError('too_many_commands', `Thread approvals can list up to ${THREAD_APPROVAL_MAX_COMMANDS} commands`)
          throw new ProjectThreadSettingsError(
            problem.problem === 'tooLong' ? 'command_too_long' : 'command_never_covered',
            problem.problem === 'tooLong' ? `"${problem.entry}" is too long` : `"${problem.entry}" would also cover merging, force-pushing or deleting a branch`,
          )
        }
      }
    }
    const parsed = shape[field].safeParse(candidate)
    if (!parsed.success) {
      throw new ProjectThreadSettingsError('invalid', `Invalid value for ${key}: ${parsed.error.issues[0]?.message ?? 'not valid'}`)
    }
    next[key] = parsed.data
  }
  return projectThreadSettingsSchema.parse(next)
}

// ─── Thread approvals: the command list ─────────────────────────────────────

/**
 * What Thread approvals never covers, written as commands: merging (a pull is one),
 * force-pushing, deleting a branch here or on a remote, and merging a pull request. A list entry
 * that matches any of them is refused, so `*`, `git *`, `git push *` and `gh pr *` cannot be listed.
 */
export const THREAD_NEVER_COVERED_PROBES: readonly string[] = [
  'git merge main',
  'git merge --no-ff origin/main',
  'git pull',
  'git pull origin main',
  'git push --force',
  'git push -f origin main',
  'git push --force-with-lease origin main',
  'git push origin main --force',
  'git push origin +main',
  'git push --delete origin main',
  'git push origin --delete main',
  'git push origin :main',
  'git branch -D main',
  'git branch -d main',
  'git branch --delete main',
  'gh pr merge',
  'gh pr merge 1 --squash',
]

/**
 * Whether `input` matches the permission pattern `pattern`: `*` is anything (spaces included),
 * `?` one character, the whole string must match, and a pattern ending in ` *` also matches the
 * bare command (`git status *` matches `git status`). A linear two-pointer scan: no pattern can
 * make it backtrack exponentially.
 */
export function commandPatternMatches(input: string, pattern: string): boolean {
  if (pattern.endsWith(' *') && input === pattern.slice(0, -2)) return true
  let i = 0
  let p = 0
  let star = -1
  let mark = 0
  while (i < input.length) {
    if (p < pattern.length && (pattern[p] === '?' || pattern[p] === input[i])) {
      i++
      p++
    } else if (p < pattern.length && pattern[p] === '*') {
      star = p++
      mark = i
    } else if (star !== -1) {
      p = star + 1
      i = ++mark
    } else {
      return false
    }
  }
  while (p < pattern.length && pattern[p] === '*') p++
  return p === pattern.length
}

/** Why a line of the list cannot be saved: it covers what is never covered, or it is too long. */
export type ThreadCommandProblem = 'neverCovered' | 'tooLong'

/** Why `entry` cannot be listed, or undefined when it can. */
export function threadCommandProblem(entry: string): ThreadCommandProblem | undefined {
  const command = entry.trim()
  if (command.length > THREAD_APPROVAL_COMMAND_MAX) return 'tooLong'
  return THREAD_NEVER_COVERED_PROBES.some(probe => commandPatternMatches(probe, command)) ? 'neverCovered' : undefined
}

/** The list as the person types it, one command a line: blank lines and repeats left out. */
export function threadCommandList(text: string): string[] {
  return [...new Set(text.split(/\r?\n/).map(line => line.trim()).filter(Boolean))]
}

/** The first line of `commands` that cannot be listed, with why; or whether there are too many. */
export function threadCommandsProblem(
  commands: readonly string[],
): { entry: string; problem: ThreadCommandProblem } | { tooMany: true } | undefined {
  for (const entry of commands) {
    const problem = threadCommandProblem(entry)
    if (problem) return { entry, problem }
  }
  return commands.length > THREAD_APPROVAL_MAX_COMMANDS ? { tooMany: true } : undefined
}
