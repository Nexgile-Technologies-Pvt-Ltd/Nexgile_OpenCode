/**
 * `/batch`: split a large change into bounded tasks, run each one in its own
 * git worktree, validate it, and publish one draft pull request per task.
 *
 * Everything here is shared by the extension host and the batch panel. The
 * plan validator lives here too because a plan arrives from two untrusted
 * places — the planning model and the panel's edit form — and both must pass
 * exactly the same checks.
 */

import { notACommand } from "./command-line.ts"
import { normalizeModeSlug } from "../mode-slugs.ts"
import { plainLetters } from "../plain-letters.ts"
import { formatSpecWaves } from "./spec/format.ts"

export const BATCH_MAX_TASKS = 30
export const BATCH_DEFAULT_CONCURRENCY = 2
export const BATCH_MAX_CONCURRENCY = 8
export const BATCH_DESCRIPTION_MAX_CHARS = 8000
export const BATCH_MAX_CRITERIA = 10
export const BATCH_MAX_VALIDATION_COMMANDS = 5
export const BATCH_MAX_SCOPE_ENTRIES = 40
/** Most validation commands the merge runs on the merged tree; the rest are named, not run. */
export const BATCH_MERGE_MAX_CHECKS = 20
/** The mode a task runs in when its plan names none. */
export const BATCH_DEFAULT_MODE = "code"

/** undefined means ordinary input; an empty string means open the batch panel. */
export function parseBatchCommand(text: string): string | undefined {
	const trimmed = text.trim()
	if (trimmed === "/batch") return ""
	return /^\/batch\s+([\s\S]*)$/.exec(trimmed)?.[1]?.trim()
}

export type BatchTaskStatus =
	| "planned"
	| "queued"
	| "running"
	| "validating"
	| "completed"
	| "failed"
	| "cancelled"
	| "blocked"

export type BatchPublishStatus =
	/** The approved plan did not include publishing. */
	| "disabled"
	/** Will publish once the task completes. */
	| "pending"
	/** Waiting for a prerequisite task's branch to be published first. */
	| "waiting"
	/** Needs an explicit decision: scope violation, overlap or base conflict. */
	| "held"
	| "publishing"
	| "published"
	/** The task changed nothing, so there is nothing to publish. */
	| "no_changes"
	/**
	 * Outside git: the agent published with the project's own version control
	 * and reported what it did. Not verified by the batch.
	 */
	| "reported"
	| "failed"
	| "cancelled"

export type BatchStatus =
	| "planning"
	| "planning_failed"
	| "planned"
	| "running"
	/** Restored after a reload with work unfinished; resumes only when asked. */
	| "interrupted"
	| "completed"
	| "cancelled"

export interface BatchPlanTask {
	id: string
	title: string
	objective: string
	/** Files, directories or globs the task is expected to change. */
	files: string[]
	dependsOn: string[]
	acceptanceCriteria: string[]
	validationCommands: string[]
	/** The mode the task's agent runs in; absent means BATCH_DEFAULT_MODE. */
	mode?: string
}

/**
 * What the batch knows about one of the project's modes: only what the plan
 * form, the validator and the planner need, never its role or instructions.
 */
export interface BatchModeOption {
	slug: string
	/** Clipped to 64 characters. */
	name: string
	/** Has an edit group. */
	canEdit: boolean
	/** Has a command group. */
	canRunCommands: boolean
	/** The edit group's `fileRegex`, when edits are limited. */
	editFileRegex?: string
	/** The edit group's description of that limit, e.g. "Markdown files only". */
	editDescription?: string
	/** From `whenToUse` or `description`, redacted and clipped to 160 characters. */
	summary?: string
}

export interface BatchPlanOverlap {
	a: string
	b: string
	paths: string[]
}

export interface BatchCommandResult {
	command: string
	exitCode: number | null
	durationMs: number
	timedOut?: boolean
	cancelled?: boolean
	/** Redacted and clipped. */
	outputTail: string
	/**
	 * It fails the same way on the commit the task started from: it was already
	 * failing before the change, so it is reported rather than counted against
	 * the task (as Claude Code's agents report a failure that exists on main).
	 */
	failedBefore?: boolean
	/** That earlier run's output, redacted and clipped. */
	beforeOutputTail?: string
}

export interface BatchCriterionResult {
	criterion: string
	met: boolean
	reason: string
}

export interface BatchValidation {
	commands: BatchCommandResult[]
	criteria?: BatchCriterionResult[]
	/** "unavailable" when the reviewer could not be reached or answered badly. */
	criteriaCheck?: "passed" | "failed" | "unavailable"
	criteriaError?: string
	/** "agent": a read-only agent inspected the worktree; "model": one call over the diff. */
	criteriaReviewer?: "agent" | "model"
	finishedAt?: number
}

export interface BatchPublishState {
	status: BatchPublishStatus
	/** What the user must decide about, when status is "held". */
	holdReason?: string
	error?: string
	/** The remote branch a stacked PR targets, or the batch base branch. */
	prBase?: string
	prUrl?: string
	prNumber?: number
	prState?: string
	pushedCommit?: string
	/** Explanation of how an advanced base branch was handled. */
	baseNote?: string
	/** The user explicitly accepted a hold. */
	overrideHold?: boolean
}

export interface BatchTaskState extends BatchPlanTask {
	status: BatchTaskStatus
	/** Short, human-readable progress inside the current status. */
	detail?: string
	/**
	 * What the task's agent waits on a person for, while it does: an approval
	 * of a step, or an answer to its question. Absent while it works.
	 */
	waitingFor?: "approval" | "answer"
	error?: string
	/**
	 * What the model provider answered the request the task's agent stopped
	 * on, on its own ("402 Insufficient Balance"), when it failed that way:
	 * `error` says the same for a person (#830). A feature that runs the
	 * batch reads it to tell an error no retry fixes.
	 */
	agentError?: string
	blockedReason?: string
	/** Which stage failed, so Retry can resume from the right place. */
	failedStage?: "prepare" | "agent" | "validation" | "commit"
	/** The child agent currently or last used. */
	childTaskId?: string
	childTaskIds: string[]
	attempts: number
	branch: string
	worktreePath?: string
	/** The commit the task's worktree started from. */
	startCommit?: string
	/** The commit holding the task's work, once committed. */
	commit?: string
	changedFiles?: string[]
	scopeViolations?: string[]
	overlapsWith?: { taskId: string; paths: string[] }[]
	validation?: BatchValidation
	/** The child agent's own completion summary (untrusted, display only). */
	summary?: string
	publish: BatchPublishState
	startedAt?: number
	/**
	 * When the task's current agent began to work: it left the queue for a free
	 * agent slot. A fresh agent after a provider error starts it again. Unlike
	 * `startedAt`, it leaves out making the worktree and the wait for a slot,
	 * so a limit on an agent's working time counts only its own time.
	 */
	agentStartedAt?: number
	endedAt?: number
	/** Set on restore when the task was mid-flight during a reload. */
	interrupted?: boolean
	/** An earlier attempt to continue from (`BatchApproval.continueFrom`). */
	continueFrom?: BatchEarlierAttempt
	/**
	 * Whether that attempt's changes went into the fresh worktree: false when
	 * git could not merge them onto the commit it starts from, and it started
	 * clean.
	 * Absent when there was none, or it brought nothing.
	 */
	continued?: boolean
	/**
	 * The files of that attempt that conflicted with the commit the worktree
	 * starts from: they hold git's conflict markers for the agent to resolve.
	 */
	continuedConflicts?: string[]
}

/**
 * An earlier attempt at a task, made in a batch before this one: what its
 * branch changed from `base` (the commit it started from) to `commit`.
 */
export interface BatchEarlierAttempt {
	base: string
	commit: string
	/** Why it failed (a review's problems, a failing check), for the agent that continues it. */
	failure?: string
	/**
	 * It failed nothing: it was stopped while still making progress (a
	 * Greenfield try paused at its time limit or its budget), as said here.
	 * The agent that continues it finishes what is left.
	 */
	paused?: string
}

export interface BatchEnvironment {
	gitAvailable: boolean
	isRepo: boolean
	repoRoot?: string
	currentBranch?: string
	/** Uncommitted changes in the original checkout (never copied into a worktree). */
	dirty?: boolean
	remote?: string
	remoteUrl?: string
	/** The remote's default branch (its `HEAD`), when known. */
	remoteDefaultBranch?: string
	/**
	 * How worktrees are made: "git", or "hook" when the folder is not a git
	 * repository but a `WorktreeCreate` hook is configured.
	 */
	vcs?: BatchVcs
	ghAvailable?: boolean
	ghAuthenticated?: boolean
	/** Why publishing is unavailable, when it is. */
	publishUnavailableReason?: string
	problems: string[]
}

/** Where a batch's base commit comes from, like Claude Code's `worktree.baseRef`. */
export type BatchBaseSource =
	/** The remote's copy of the base branch, refreshed first ("fresh"). */
	| "remote"
	/** The local branch as it is now ("head"). */
	| "local"

export type BatchVcs = "git" | "hook"

/** The version of a saved batch file this build writes; a newer one is skipped, never rewritten. */
export const BATCH_SCHEMA_VERSION = 1

/**
 * Where the merge of a batch's completed tasks into one local branch stands.
 * Everything stays local: the merged branch is never pushed.
 */
export type BatchMergeStatus =
	/** Merging the tasks one by one. */
	| "merging"
	/** A task's merge conflicts; it is left in the merge worktree for the developer to resolve. */
	| "conflict"
	/** Every task is merged or skipped; the tasks' checks run on the merged tree. */
	| "checking"
	/** Done, and every check passed (or was already failing before). */
	| "merged"
	/** Done, and a check failed on the merged tree. The branch is kept. */
	| "checks_failed"
	/** A reload, a crash or an error stopped it; Continue carries on without merging anything twice. */
	| "interrupted"

export interface BatchMergeTask {
	taskId: string
	status: "pending" | "merged" | "skipped"
	/** Why it was skipped. */
	reason?: string
	/** The commit that was merged: the task's commit, or its branch head when that contains it. */
	ref?: string
	/** The merge commit on the merged branch. */
	mergeCommit?: string
	/** For example "includes 1 later commit(s)". */
	note?: string
}

export interface BatchMergeState {
	status: BatchMergeStatus
	/** `nexgile/batch-<id8>/merged`. */
	branch: string
	/** `<worktreeRoot>/_merge`. */
	worktreePath: string
	/** The commit the branch was created at (`baseCommit`). */
	base: string
	/** The branch head as this merge last left it; a different head means someone else committed. */
	head?: string
	/** Every task, in merge order. */
	tasks: BatchMergeTask[]
	/** The task whose merge conflicts, with up to 50 of its conflicting paths. */
	conflict?: { taskId: string; files: string[]; more: number }
	/** The merged tasks' checks, run on the merged tree. */
	checks?: BatchCommandResult[]
	/** Checks over the limit, named but not run. */
	checksNotRun?: string[]
	error?: string
	startedAt: number
	finishedAt?: number
}

/**
 * Where a batch's plan came from when no agent planned it: Run all on a spec
 * (`/spec run`, the tasks.md CodeLens). Optional, so a file written before it
 * existed loads unchanged and BATCH_SCHEMA_VERSION stays 1.
 */
export interface BatchSpecSource {
	kind: "spec"
	/** The spec's name, its folder under `.nexgile/specs/`. */
	spec: string
	/** That folder in the checkout the run started from (absolute): where tasks.md gets its status. */
	specRoot: string
	/** Batch task ID → spec task ID (`t1-2` → `1.2`). */
	taskMap: Record<string, string>
	/** The plan's tasks as waves of spec task IDs. */
	waves?: string[][]
	/** Runnable leaves over the task limit, for the next run. */
	nextRun?: string[]
	/** Leaves this run leaves out, and why. */
	skipped?: { id: string; reason: string }[]
	/** tasks.md names no dependencies, so its tasks run one after another. */
	documentOrder?: boolean
	/** Run all tasks (incl. optional), rather than the required ones. */
	includeOptional?: boolean
}

export interface BatchState {
	id: string
	description: string
	createdAt: number
	updatedAt: number
	status: BatchStatus
	repoRoot: string
	baseBranch: string
	baseSource?: BatchBaseSource
	baseCommit?: string
	concurrency: number
	publish: boolean
	/** "hook" batches get their worktrees from WorktreeCreate hooks; absent means git. */
	vcs?: BatchVcs
	/** The read-only agent that researched the codebase for the current plan. */
	plannerTaskId?: string
	/**
	 * The chat conversation the /batch message belongs to — the one it was typed
	 * in, or the first one started after it — where it is shown like any other
	 * message you sent.
	 */
	anchorTaskId?: string
	/**
	 * The extension-host process running this batch. Another VS Code window
	 * shares the same storage; it must not treat a batch still running here as
	 * interrupted.
	 */
	ownerPid?: number
	/** What planning is doing right now, e.g. waiting for an approval. */
	planningDetail?: string
	/** Where this batch's worktrees live; every path it removes must be inside. */
	worktreeRoot: string
	tasks: BatchTaskState[]
	overlaps: BatchPlanOverlap[]
	planWarnings: string[]
	planNotes?: string
	environment?: BatchEnvironment
	error?: string
	approvedAt?: number
	finishedAt?: number
	/** The merge of the completed tasks into one local branch, once asked for. */
	merge?: BatchMergeState
	/** The file format; absent in files written before it existed. */
	schemaVersion?: number
	/** Grows by 1 on every save, so a window that saw an older copy cannot overwrite a newer one. */
	revision?: number
	/**
	 * Absent for a batch an agent planned. A spec batch's plan is tasks.md: it is
	 * changed there and run again, never revised here.
	 */
	source?: BatchSpecSource
}

export interface BatchSummary {
	id: string
	description: string
	status: BatchStatus
	createdAt: number
	total: number
	completed: number
	/** The chat conversation its /batch message belongs to. */
	anchorTaskId?: string
	/** Files its tasks changed (the first few), for the chips under its message. */
	files?: string[]
}

/** host → batch panel */
export interface BatchPanelState {
	batches: BatchSummary[]
	current?: BatchState
	environment?: BatchEnvironment
	/** The project's modes, for each task's Mode select; absent until they are read. */
	modes?: BatchModeOption[]
}

/** Edits the panel may send with an approval. Validated again on the host. */
export interface BatchApproval {
	batchId: string
	tasks: BatchPlanTask[]
	baseBranch: string
	baseSource?: BatchBaseSource
	/**
	 * How many agents run at once. Left out, the batch decides: every task that
	 * can run, up to BATCH_MAX_CONCURRENCY (`/batch approve --concurrency N` sets it).
	 */
	concurrency?: number
	publish: boolean
	/**
	 * By task id: an earlier attempt each task continues from. Its changes go
	 * into the task's fresh worktree, uncommitted, before the agent starts, so
	 * a retry after a failed review or test fixes the work instead of writing
	 * it again (Greenfield's next try). Set by code, never by the planner.
	 */
	continueFrom?: Record<string, BatchEarlierAttempt>
}

/** What a file card shows: the file's first lines, or a small image. */
export interface BatchFilePreview {
	text?: string
	/** A `data:` URI. */
	image?: string
}

export type BatchPanelMessage =
	| { type: "batchReady" }
	| { type: "batchSelect"; batchId: string }
	| { type: "batchStart"; text: string }
	| { type: "batchApprove"; approval: BatchApproval }
	| { type: "batchRevise"; batchId: string; feedback: string }
	| { type: "batchDiscard"; batchId: string }
	| { type: "batchCancel"; batchId: string }
	| { type: "batchResume"; batchId: string }
	| { type: "batchCleanup"; batchId: string }
	/** Merge the completed tasks into `nexgile/batch-<id8>/merged`, locally. */
	| { type: "batchMerge"; batchId: string }
	/** Carry on after a conflict was resolved, or after an interruption. */
	| { type: "batchMergeContinue"; batchId: string }
	/** Drop the conflicting task (and what depends on it) from the merge. */
	| { type: "batchMergeSkip"; batchId: string; taskId: string }
	/** Rebuild the merged branch from the base. */
	| { type: "batchMergeAgain"; batchId: string }
	| { type: "batchCancelTask"; batchId: string; taskId: string }
	| { type: "batchRetryTask"; batchId: string; taskId: string; mode?: "agent" | "validation" }
	| { type: "batchRetryPublish"; batchId: string; taskId: string }
	| { type: "batchPublishAnyway"; batchId: string; taskId: string }
	| { type: "batchOpenTask"; batchId: string; taskId: string }
	| { type: "batchOpenPlanner"; batchId: string }
	/** From the chat card: open the full batch panel (e.g. to edit the plan in detail). */
	| { type: "batchOpenPanel"; batchId: string }
	/** Open the batch's thread in its own editor tab. */
	| { type: "batchOpenThread"; batchId: string }
	/** "Steer this thread": revise the plan, or message the agents at work. */
	| { type: "batchSteer"; batchId: string; text: string; /** Only this task's agent. */ taskId?: string }
	/** Show an agent's conversation inside the thread ("planner" for the planning agent). */
	| { type: "batchWatchAgent"; batchId: string; taskId: string }
	| { type: "batchUnwatchAgent" }
	/** The chat conversation this /batch message belongs to (set once). */
	| { type: "batchAnchor"; batchId: string; taskId: string }
	/** A /batch typed with no chat open begins a conversation of its own, saved like a chat (its id is the batch's). */
	| { type: "batchConversationStart"; batchId: string }
	/** The chat that continues a /batch conversation: its batches move there, and the conversation's own entry goes. */
	| { type: "batchConversationJoin"; conversationId: string; taskId: string }
	/** A chat that began with this /batch, still listed by its first message: list it by the /batch. */
	| { type: "batchChatTitle"; taskId: string; batchId: string }
	/** An answer to the approval or question an agent shown in the thread is waiting on. */
	| {
			type: "batchAgentRespond"
			batchId: string
			taskId: string
			ts: number
			response: "yesButtonClicked" | "noButtonClicked" | "messageResponse"
			text?: string
	  }
	/** Show what a task changed in a file (a diff against where the task started). */
	| { type: "batchOpenFile"; batchId: string; path: string }
	/** The file cards' previews: answered with `batchFilePreviews`. */
	| { type: "batchPreviewFiles"; batchId: string; paths: string[] }
	| { type: "batchOpenWorktree"; batchId: string; taskId: string }
	| { type: "batchOpenUrl"; url: string }
	/** A spec batch: open the spec's tasks.md, where its plan is changed. */
	| { type: "batchOpenSpec"; batchId: string }

// ─────────────────────────────────────────────────────────────────────────────
// Plan validation
// ─────────────────────────────────────────────────────────────────────────────

export interface BatchPlanValidation {
	tasks: BatchPlanTask[]
	errors: string[]
	warnings: string[]
	overlaps: BatchPlanOverlap[]
}

// Stripping control characters from untrusted plan text is the point here.
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g

function cleanText(value: unknown, max: number): string {
	if (typeof value !== "string") return ""
	return value.replace(CONTROL_CHARS, "").trim().slice(0, max)
}

function cleanList(value: unknown, maxItems: number, maxChars: number): string[] {
	if (!Array.isArray(value)) return typeof value === "string" && value.trim() ? [cleanText(value, maxChars)] : []
	return value
		.map((item) => cleanText(item, maxChars))
		.filter(Boolean)
		.slice(0, maxItems)
}

/**
 * A repository-relative scope entry in POSIX form, or an error. Absolute paths,
 * drive letters, UNC paths and `..` segments are refused: a scope is used to
 * judge where a task wrote, and must never name anything outside the checkout.
 */
export function normalizeScopePath(raw: string): { path?: string; error?: string } {
	let value = raw.trim().replace(/\\/g, "/")
	if (!value) return { error: "empty path" }
	if (/^[a-zA-Z]:/.test(value) || value.startsWith("/") || value.startsWith("//")) {
		return { error: `"${raw}" is absolute; use a path relative to the repository root` }
	}
	value = value.replace(/^(\.\/)+/, "").replace(/\/{2,}/g, "/")
	if (value.split("/").some((segment) => segment === "..")) {
		return { error: `"${raw}" leaves the repository` }
	}
	if (value === "." || value === "") return { path: "**" }
	return { path: value }
}

/**
 * The glob grammar of a scope entry: `**` spans any number of directories
 * (`**\/` also zero), `*` and `?` stay within one path component, and every
 * other character is literal. One pass over `path`: an expression tries every
 * way to divide the path among the stars, and `_Files: **a**a**a**a**a**a**b_`
 * beside a long name of a's made the check of the tasks stand still (#2551).
 */
export function globMatches(glob: string, path: string): boolean {
	const parts = glob.match(/\*\*\/|\*\*|[^]/g) ?? []
	/** `at[i]`: the path so far fits what stands before part `i`. `inside[i]`: part `i` is a `**\/` in the middle of its directories. */
	let at = new Uint8Array(parts.length + 1)
	let inside = new Uint8Array(parts.length + 1)
	const reach = (into: Uint8Array, from: number): void => {
		for (let i = from; into[i] === 0; i++) {
			into[i] = 1
			if (i === parts.length || !parts[i]!.startsWith("*")) return
		}
	}
	reach(at, 0)
	for (let n = 0; n < path.length; n++) {
		const char = path[n]!
		const next = new Uint8Array(parts.length + 1)
		const within = new Uint8Array(parts.length + 1)
		for (let i = 0; i < parts.length; i++) {
			if (at[i] === 0 && inside[i] === 0) continue
			const part = parts[i]!
			if (part === "**/") {
				within[i] = 1
				if (char === "/") reach(next, i + 1)
			} else if (part === "**" || (part === "*" && char !== "/")) reach(next, i)
			else if (part === char || (part === "?" && char !== "/")) reach(next, i + 1)
		}
		at = next
		inside = within
	}
	return at[parts.length] === 1
}

/** Does a repository-relative file fall inside a scope entry? */
export function scopeMatches(scope: string, file: string): boolean {
	const normalizedFile = file.replace(/\\/g, "/").replace(/^\.\//, "")
	if (/[*?]/.test(scope)) return globMatches(scope, normalizedFile)
	const entry = scope.replace(/(?<!\/)\/+$/, "")
	return normalizedFile === entry || normalizedFile.startsWith(`${entry}/`)
}

/** Files outside every scope entry. */
export function filesOutsideScope(scope: string[], files: string[]): string[] {
	return files.filter((file) => !scope.some((entry) => scopeMatches(entry, file)))
}

/** The static prefix of a scope entry, used to compare two scopes without listing files. */
function scopePrefix(entry: string): string {
	const wildcard = entry.search(/[*?]/)
	const stem = wildcard === -1 ? entry : entry.slice(0, wildcard)
	return stem.replace(/(?<!\/)\/+$/, "")
}

/** Two scope entries may name the same file. Conservative: prefixes that nest overlap. */
export function scopesOverlap(a: string, b: string): boolean {
	const pa = scopePrefix(a)
	const pb = scopePrefix(b)
	if (!pa || !pb) return true
	if (pa === pb) return true
	if (/[*?]/.test(a) || /[*?]/.test(b)) {
		return pa.startsWith(`${pb}`) || pb.startsWith(`${pa}`)
	}
	return pa.startsWith(`${pb}/`) || pb.startsWith(`${pa}/`)
}

/** Every task that `id` depends on, directly or not. */
export function batchAncestors(tasks: Pick<BatchPlanTask, "id" | "dependsOn">[], id: string): Set<string> {
	const byId = new Map(tasks.map((task) => [task.id, task]))
	const seen = new Set<string>()
	const stack = [...(byId.get(id)?.dependsOn ?? [])]
	while (stack.length) {
		const next = stack.pop()!
		if (seen.has(next)) continue
		seen.add(next)
		stack.push(...(byId.get(next)?.dependsOn ?? []))
	}
	return seen
}

const TASK_ID = /^[a-z0-9][a-z0-9-]{0,39}$/i
/** A mode slug as a plan may carry it: the mode schema's characters, bounded. */
export const BATCH_MODE_SLUG = /^[a-zA-Z0-9-]{1,64}$/

/** A mode value shown in a message: control characters removed, clipped. */
function shownMode(value: string): string {
	const cleaned = value.replace(CONTROL_CHARS, "")
	return cleaned.length > 80 ? `${cleaned.slice(0, 79)}…` : cleaned
}

/** A mode's edit regex, or undefined when it does not compile (every edit is then refused). */
function compiledEditRegex(pattern: string): RegExp | undefined {
	try {
		return new RegExp(pattern)
	} catch {
		return undefined
	}
}

/** Can a task in this mode edit files at all? An edit regex that does not compile refuses every edit. */
export function batchModeCanEdit(option: BatchModeOption): boolean {
	return option.canEdit && (option.editFileRegex === undefined || !!compiledEditRegex(option.editFileRegex))
}

/** The checks a task's mode must pass against the project's modes. */
function checkTaskMode(
	task: BatchPlanTask,
	label: string,
	modes: readonly BatchModeOption[],
	errors: string[],
	warnings: string[],
): void {
	const slug = task.mode ?? BATCH_DEFAULT_MODE
	const named = `${label} ("${task.title || task.id}")`
	// Slugs are compared case-sensitively on every OS, as the mode picker does.
	const option = modes.find((item) => item.slug === slug)
	if (!option) {
		const similar = modes.find((item) => item.slug.toLowerCase() === slug.toLowerCase())
		errors.push(
			`${named}: there is no mode "${slug}" in this project.${similar ? ` Did you mean "${similar.slug}"?` : ""}`,
		)
		return
	}
	if (!batchModeCanEdit(option)) {
		errors.push(`${named}: ${option.name} mode cannot edit files. Choose a mode that can.`)
		return
	}
	if (option.editFileRegex !== undefined) {
		const regex = compiledEditRegex(option.editFileRegex)!
		// Only an entry that names one file (an extension, no wildcard) can be judged here.
		const outside = task.files.filter(
			(entry) => !/[*?]/.test(entry) && /\.[^/.]+$/.test(entry) && !regex.test(entry),
		)
		if (outside.length) {
			warnings.push(
				`${named}: ${option.name} mode cannot edit ${outside.join(", ")}${option.editDescription ? ` (${option.editDescription})` : ""}.`,
			)
		}
	}
	if (!option.canRunCommands) {
		warnings.push(
			`${named}: ${option.name} mode cannot run commands; the batch runs the validation commands after the agent finishes.`,
		)
	}
}

/**
 * Validate and normalize a plan. The input is untrusted: it comes from a model
 * or from the panel. Errors make the plan unapprovable; warnings are shown.
 *
 * With `modes` (the project's modes, read on the host) each task's mode must
 * exist there and be able to edit files; without them only its form is checked.
 */
export function validateBatchPlan(raw: unknown, options?: { modes?: readonly BatchModeOption[] }): BatchPlanValidation {
	const errors: string[] = []
	const warnings: string[] = []
	const input = Array.isArray(raw)
		? raw
		: raw && typeof raw === "object" && Array.isArray((raw as { tasks?: unknown }).tasks)
			? (raw as { tasks: unknown[] }).tasks
			: undefined
	if (!input) return { tasks: [], errors: ["The plan has no task list."], warnings, overlaps: [] }
	if (input.length === 0) return { tasks: [], errors: ["The plan has no tasks."], warnings, overlaps: [] }
	if (input.length > BATCH_MAX_TASKS) {
		errors.push(`The plan has ${input.length} tasks; the limit is ${BATCH_MAX_TASKS}.`)
	}

	const tasks: BatchPlanTask[] = []
	const seen = new Set<string>()
	input.slice(0, BATCH_MAX_TASKS).forEach((item, index) => {
		const source = (item && typeof item === "object" ? item : {}) as Record<string, unknown>
		const label = `Task ${index + 1}`
		let id = cleanText(source.id, 40)
		if (!TASK_ID.test(id) || seen.has(id)) {
			if (id) warnings.push(`${label}: id "${id}" was replaced with "t${index + 1}".`)
			id = `t${index + 1}`
			while (seen.has(id)) id = `${id}x`
		}
		seen.add(id)
		const title = cleanText(source.title, 120)
		const objective = cleanText(source.objective, 2000)
		if (!title) errors.push(`${label} has no title.`)
		if (!objective) errors.push(`${label} ("${title || id}") has no objective.`)

		const files: string[] = []
		for (const entry of cleanList(source.files, BATCH_MAX_SCOPE_ENTRIES, 300)) {
			const normalized = normalizeScopePath(entry)
			if (normalized.error) errors.push(`${label}: ${normalized.error}.`)
			else if (!files.includes(normalized.path!)) files.push(normalized.path!)
		}
		if (files.length === 0) errors.push(`${label} ("${title || id}") names no expected files or directories.`)

		const acceptanceCriteria = cleanList(source.acceptanceCriteria, BATCH_MAX_CRITERIA, 500)
		if (acceptanceCriteria.length === 0) errors.push(`${label} ("${title || id}") has no acceptance criteria.`)

		const validationCommands: string[] = []
		for (const command of cleanList(source.validationCommands, BATCH_MAX_VALIDATION_COMMANDS, 500)) {
			const wording = notACommand(command)
			if (/[\r\n]/.test(command)) errors.push(`${label}: validation commands must be a single line.`)
			else if (wording) {
				// Run as it is, `none — nothing to check` fails as a missing program, never as a check.
				errors.push(
					wording === "none"
						? `${label}: validation command "${command.slice(0, 60)}" names no command. Give a command that checks the task.`
						: `${label}: validation command "${command.slice(0, 60)}" is a sentence, not a command line. Write only the command, exactly as a terminal runs it.`,
				)
			} else {
				// Inline code with escaped quotes breaks on Windows: cmd.exe does not
				// understand \", so the quoting flips and `|`/`||` become pipes. A live
				// run failed a correct task on exactly that.
				// Plain inline code without escapes runs fine, so only the escapes are refused.
				if (/\\["']/.test(command)) {
					errors.push(
						`${label}: validation command "${command.slice(0, 60)}…" uses inline code with escaped quotes, which breaks in Windows shells. Use the project's test runner or a test file the task adds (e.g. "node --test test/x.test.js").`,
					)
				}
				validationCommands.push(command)
			}
		}
		if (validationCommands.length === 0) errors.push(`${label} ("${title || id}") has no validation command.`)

		const dependsOn = cleanList(source.dependsOn, BATCH_MAX_TASKS, 40)
		const task: BatchPlanTask = { id, title, objective, files, dependsOn, acceptanceCriteria, validationCommands }
		// Absent or blank means BATCH_DEFAULT_MODE, and the key stays absent.
		let modeError = false
		if (typeof source.mode === "string") {
			const slug = normalizeModeSlug(source.mode.trim())
			if (BATCH_MODE_SLUG.test(slug)) task.mode = slug
			else if (slug) {
				errors.push(`${label}: mode "${shownMode(slug)}" is not a valid mode slug.`)
				modeError = true
			}
		} else if (source.mode !== undefined && source.mode !== null) {
			errors.push(`${label}: mode must be a mode slug.`)
			modeError = true
		}
		if (options?.modes && !modeError) checkTaskMode(task, label, options.modes, errors, warnings)
		tasks.push(task)
	})

	const ids = new Set(tasks.map((task) => task.id))
	for (const task of tasks) {
		const unique = [...new Set(task.dependsOn)]
		for (const dep of unique) {
			if (dep === task.id) errors.push(`"${task.title || task.id}" depends on itself.`)
			else if (!ids.has(dep)) errors.push(`"${task.title || task.id}" depends on unknown task "${dep}".`)
		}
		task.dependsOn = unique.filter((dep) => dep !== task.id && ids.has(dep))
	}

	// Cycles: a task may not (transitively) depend on itself.
	for (const task of tasks) {
		if (batchAncestors(tasks, task.id).has(task.id)) {
			errors.push(`"${task.title || task.id}" is part of a dependency cycle.`)
		}
	}

	// Overlaps between tasks that may run at the same time.
	const overlaps: BatchPlanOverlap[] = []
	for (let i = 0; i < tasks.length; i++) {
		for (let j = i + 1; j < tasks.length; j++) {
			const a = tasks[i]!
			const b = tasks[j]!
			if (batchAncestors(tasks, a.id).has(b.id) || batchAncestors(tasks, b.id).has(a.id)) continue
			const paths = new Set<string>()
			for (const pa of a.files) for (const pb of b.files) if (scopesOverlap(pa, pb)) paths.add(`${pa} ↔ ${pb}`)
			if (paths.size) overlaps.push({ a: a.id, b: b.id, paths: [...paths].slice(0, 10) })
		}
	}
	if (overlaps.length) {
		warnings.push(
			`${overlaps.length} pair(s) of independent tasks may change the same files. Their pull requests can conflict; consider adding a dependency.`,
		)
	}

	return { tasks, errors, warnings, overlaps }
}

/** A dependency-respecting order; tasks in a cycle are left out. */
export function batchTopologicalOrder(tasks: Pick<BatchPlanTask, "id" | "dependsOn">[]): string[] {
	const order: string[] = []
	const placed = new Set<string>()
	let progressed = true
	while (progressed) {
		progressed = false
		for (const task of tasks) {
			if (placed.has(task.id)) continue
			if (task.dependsOn.every((dep) => placed.has(dep))) {
				placed.add(task.id)
				order.push(task.id)
				progressed = true
			}
		}
	}
	return order
}

/** A git-safe slug for branch and folder names. */
export function batchSlug(text: string, max = 40): string {
	const slug = plainLetters(text)
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|(?<!-)-+$/g, "")
	// Cut at a word boundary when one is reasonably close, not mid-word.
	let cut = slug.slice(0, max)
	if (slug.length > max) {
		const boundary = cut.lastIndexOf("-")
		if (boundary >= max / 2) cut = cut.slice(0, boundary)
	}
	return cut.replace(/(?<!-)-+$/g, "") || "task"
}

export function isBatchTaskTerminal(status: BatchTaskStatus): boolean {
	return status === "completed" || status === "failed" || status === "cancelled" || status === "blocked"
}

export function isBatchTaskActive(status: BatchTaskStatus): boolean {
	return status === "running" || status === "validating"
}

const STATUS_WORD: Record<BatchTaskStatus, string> = {
	planned: "planned",
	queued: "queued",
	running: "running",
	validating: "validating",
	completed: "completed",
	failed: "FAILED",
	cancelled: "cancelled",
	blocked: "blocked",
}

/**
 * The batch as plain text, for hosts without the batch panel (the CLI's
 * terminal view and its stream-json events).
 */
export function formatBatchText(batch: BatchState): string {
	const lines: string[] = []
	const remote = batch.baseSource === "remote" && batch.environment?.remote ? `${batch.environment.remote}/` : ""
	const base =
		batch.vcs === "hook"
			? "worktrees from the WorktreeCreate hook"
			: `base ${remote}${batch.baseBranch}${batch.baseCommit ? `@${batch.baseCommit.slice(0, 8)}` : ""}`
	const done = batch.tasks.filter((task) => task.status === "completed").length
	lines.push(
		`/batch ${batch.id.slice(0, 8)} · ${batch.status} · ${base} · ${
			// How many run at once is decided when the batch starts.
			batch.approvedAt ? `${batch.concurrency} at a time · ` : ""
		}${batch.publish ? (batch.vcs === "hook" ? "agents publish" : "draft PRs on") : "local only"}`,
	)
	lines.push(`  ${batch.description.split(/\r?\n/)[0]!.slice(0, 160)}`)
	const spec = batch.source?.kind === "spec" ? batch.source : undefined
	if (spec) {
		lines.push(`  From spec ${spec.spec} (edits here do not change tasks.md)`)
		if (spec.waves?.length) lines.push(`  ${formatSpecWaves(spec.waves)}`)
		if (spec.nextRun?.length) lines.push(`  Next run: ${spec.nextRun.join(", ")}`)
	}
	if (batch.status === "planning") {
		lines.push(`  Planning… ${batch.planningDetail ?? "a read-only agent is researching the code"}`)
		lines.push("  Next: wait, or /batch cancel")
		return lines.join("\n")
	}
	if (batch.status === "planning_failed") {
		lines.push(`  Planning failed: ${batch.error ?? "unknown error"}`)
		lines.push(
			spec
				? `  Next: edit tasks.md and /spec run ${spec.spec} again, or /batch discard`
				: "  Next: /batch revise <feedback> to try again, or /batch discard",
		)
		return lines.join("\n")
	}
	if (batch.planNotes) lines.push(`  Notes: ${batch.planNotes}`)
	for (const warning of batch.planWarnings) lines.push(`  ! ${warning}`)
	if (batch.status !== "planned") lines.push(`  ${done}/${batch.tasks.length} completed`)
	for (const task of batch.tasks) {
		const deps = task.dependsOn.length ? ` (after ${task.dependsOn.join(", ")})` : ""
		const publish =
			batch.status === "planned" || task.publish.status === "disabled" ? "" : ` · ${task.publish.status}`
		lines.push(`  ${task.id} [${STATUS_WORD[task.status]}${publish}] ${task.title}${deps}`)
		if (batch.status === "planned") {
			lines.push(`      ${task.objective.slice(0, 300)}`)
			lines.push(`      files: ${task.files.join(", ")}`)
			lines.push(`      mode: ${String(task.mode ?? BATCH_DEFAULT_MODE)}`)
			lines.push(`      accept: ${task.acceptanceCriteria.join(" | ")}`)
			lines.push(`      validate: ${task.validationCommands.join(" && ")}`)
			continue
		}
		if (task.detail) lines.push(`      ${task.detail}`)
		if (task.blockedReason) lines.push(`      blocked: ${task.blockedReason}`)
		if (task.error) lines.push(`      error: ${task.error}`)
		for (const result of task.validation?.commands ?? [])
			if (result.failedBefore)
				lines.push(
					`      note: ${result.command} was already failing before this change (reported, not counted)`,
				)
		if (task.publish.holdReason && task.publish.status === "held")
			lines.push(`      held: ${task.publish.holdReason}`)
		if (task.publish.error) lines.push(`      publish: ${task.publish.error}`)
		if (task.publish.prUrl) lines.push(`      PR: ${task.publish.prUrl}`)
		if (task.worktreePath && task.status !== "queued") lines.push(`      worktree: ${task.worktreePath}`)
	}
	if (batch.merge) lines.push(...formatBatchMerge(batch.merge))
	const next =
		batch.status === "planned"
			? spec
				? `/batch approve [--local] [--no-publish] [--concurrency N] [--base <branch>] · /batch discard · edit tasks.md and /spec run ${spec.spec} again`
				: "/batch approve [--local] [--no-publish] [--concurrency N] [--base <branch>] · /batch revise <feedback> · /batch discard"
			: batch.status === "running"
				? "/batch cancel [task] · /batch retry <task> · /batch status"
				: batch.merge?.status === "conflict"
					? `/batch merge continue · /batch merge skip ${batch.merge.conflict?.taskId ?? "<task>"} · /batch merge again`
					: batch.merge?.status === "interrupted"
						? "/batch merge continue · /batch merge again · /batch cleanup"
						: `/batch retry <task> · /batch publish <task> · /batch resume · ${
								batch.merge ? "/batch merge again" : "/batch merge"
							} · /batch cleanup`
	lines.push(`  Next: ${next}`)
	return lines.join("\n")
}

/** The merge's lines in `formatBatchText`. */
function formatBatchMerge(merge: BatchMergeState): string[] {
	const lines = [`  merge: ${merge.status} → ${merge.branch}`]
	for (const task of merge.tasks) {
		if (task.status === "merged") lines.push(`      ${task.taskId} merged${task.note ? ` (${task.note})` : ""}`)
		else if (task.status === "skipped") lines.push(`      ${task.taskId} skipped: ${task.reason ?? "skipped"}`)
	}
	if (merge.status === "conflict" && merge.conflict) {
		lines.push(
			`      conflict in ${merge.conflict.taskId}: ${merge.conflict.files.join(", ")}${
				merge.conflict.more ? ` and ${merge.conflict.more} more` : ""
			}`,
		)
		lines.push(`      resolve in ${merge.worktreePath}, git add, then /batch merge continue`)
	}
	for (const check of merge.checks ?? []) {
		if (check.exitCode === 0) continue
		const how = check.timedOut ? "timed out" : `exit ${check.exitCode ?? "—"}`
		lines.push(
			check.failedBefore && !check.timedOut
				? `      check failing before: ${check.command} (${how}; reported, not counted)`
				: `      check failed: ${check.command} (${how})`,
		)
	}
	if (merge.checksNotRun?.length)
		lines.push(`      ${merge.checksNotRun.length} more checks were not run (limit ${BATCH_MERGE_MAX_CHECKS})`)
	if (merge.error) lines.push(`      error: ${merge.error}`)
	return lines
}
