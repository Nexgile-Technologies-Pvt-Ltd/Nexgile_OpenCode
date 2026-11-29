import { z } from "zod"

/**
 * Property-based tests for specs: the shapes of a correctness property in
 * design.md, of a property's last result (kept per user, outside the
 * repository), and of the card a failure shows in the chat. See
 * docs/SPECS.md, "Property-based tests".
 */

/** `P1` … `P9999`: what is written, never re-derived from position. */
export const PBT_PROPERTY_ID_REGEX = /^P[1-9]\d{0,3}$/
export const pbtPropertyIdSchema = z.string().regex(PBT_PROPERTY_ID_REGEX)

/**
 * `_Kind:_` of a property.
 *
 * | Kind                                                         | Expectation |
 * |--------------------------------------------------------------|-------------|
 * | `invariant`                                                  | holds for all generated inputs |
 * | `transition`                                                 | after the event, the post-condition holds |
 * | `error`                                                      | invalid inputs give the specified error, never a crash |
 * | `round-trip`, `idempotence`, `oracle`, `metamorphic`, `model` | the standard property shapes |
 * | `fix` (bugfix specs)                                         | fails before the fix (the bug reproduced), passes after |
 * | `preservation` (bugfix specs)                                | passes before and after the fix |
 */
export const pbtPropertyKinds = [
	"invariant",
	"transition",
	"error",
	"round-trip",
	"idempotence",
	"oracle",
	"metamorphic",
	"model",
	"fix",
	"preservation",
] as const
export const pbtPropertyKindSchema = z.enum(pbtPropertyKinds)
export type PbtPropertyKind = z.infer<typeof pbtPropertyKindSchema>

/** The two kinds only a bugfix spec has. */
export const PBT_BUGFIX_KINDS: readonly PbtPropertyKind[] = ["fix", "preservation"]

/** `pbtRunTimeoutMs` when it is unset: ten minutes for one `_Verify:_` command. */
export const DEFAULT_PBT_RUN_TIMEOUT_MS = 600_000

/** The `pbtRunTimeoutMs` setting as a run uses it: the default when unset, kept between 10 seconds and an hour. */
export function pbtRunTimeout(setting: unknown): number {
	if (typeof setting !== "number" || !Number.isFinite(setting) || setting <= 0) return DEFAULT_PBT_RUN_TIMEOUT_MS
	return Math.min(3_600_000, Math.max(10_000, Math.round(setting)))
}

/** The libraries properties are tested with, one per ecosystem. */
export const pbtFrameworks = ["fast-check", "hypothesis", "jqwik", "proptest"] as const
export const pbtFrameworkSchema = z.enum(pbtFrameworks)
export type PbtFramework = z.infer<typeof pbtFrameworkSchema>

/** One `_Key: value_` line under a property. */
export const pbtPropertyMetaLineSchema = z.object({
	/** As written, e.g. `Validates`. */
	key: z.string(),
	value: z.string(),
	line: z.number().int().positive(),
})
export type PbtPropertyMetaLine = z.infer<typeof pbtPropertyMetaLineSchema>

/** A `### Property P<n>: <name>` section of design.md's `## Correctness Properties`. */
export const pbtPropertySchema = z.object({
	id: pbtPropertyIdSchema,
	/** The short name after the ID; empty when there is none. */
	name: z.string(),
	/** The universal statement: the section's text lines, without the meta lines, joined with one space. */
	statement: z.string(),
	/** `_Validates:_`: criterion IDs as written (`2.1`, `E1`, `cart:2.3`). Required; the linter checks them. */
	validates: z.array(z.string()),
	/** `_Kind:_`; absent when missing or not one of `pbtPropertyKinds` (then PBT107). */
	kind: pbtPropertyKindSchema.optional(),
	/** `_Test:_`: the repository-relative POSIX path of the test file. */
	test: z.string().optional(),
	/** `_Not property-testable: <reason>_`: kept as documentation; the criterion stays covered by example tests. */
	notTestable: z.string().optional(),
	/** The heading's line, 1-based. */
	line: z.number().int().positive(),
	/** The section's last non-blank line. */
	endLine: z.number().int().positive(),
	/** Every `_Key: value_` line of the section, with its line. */
	metaLines: z.array(pbtPropertyMetaLineSchema),
})
export type PbtProperty = z.infer<typeof pbtPropertySchema>

/**
 * A property's status after a run. Nothing is inferred from silence: a
 * property passes only on evidence (`attributePbtRun`).
 *
 * - `passed`: its test ran and passed: the report file the test runner wrote during the run lists it as passed
 *   (`evidence: "report"`); without one, a runner line says so (of the test, its file or its class), or the run
 *   exited 0 with its test known, not skipped, and not missing from the runner's listing of what ran.
 * - `failed`: its test failed, with a counterexample tied to it.
 * - `reproduced`: a `fix` property failing before its fix: the bug is reproduced, which is what it is for.
 * - `unattributed`: a failure that could not be tied to exactly one property; the raw output is kept.
 * - `error`: its test could not be checked: it failed without a library report, its file failed to load, the
 *   run stopped before it, the output says nothing about it, or the run timed out or could not start.
 * - `not_run`: nothing ran it: no `_Verify:_` line runs it, no test is tagged with it, its test is skipped, or
 *   the run left it out.
 */
export const pbtStatuses = ["passed", "failed", "reproduced", "unattributed", "error", "not_run"] as const
export const pbtStatusSchema = z.enum(pbtStatuses)
export type PbtStatus = z.infer<typeof pbtStatusSchema>

/**
 * Which kind of task a fix ran in. `chat` is a chat started from words typed under a failure card; `pin`, Pin as
 * regression, which keeps the counterexample in the library's own files and runs nothing after it; `fill`, Fill
 * _Test:_ lines, a Spec-mode turn that writes design.md's `_Test:_` lines and runs nothing after it either.
 */
export const pbtFixKinds = ["code", "test", "spec", "chat", "regenerate", "pin", "fill"] as const
export const pbtFixKindSchema = z.enum(pbtFixKinds)
export type PbtFixKind = z.infer<typeof pbtFixKindSchema>

/**
 * What the runs after a fix found: the same counterexample replayed, then one
 * fresh random run. jqwik and proptest replay their stored case first in any
 * run, so one run is both (`combined`). The property passed only if both did.
 * With `run`, what a run that was no fix found while a test change waited for
 * Accept test change (#371 AC-15).
 */
export const pbtVerificationSchema = z.object({
	/** Absent with `run`. */
	fix: pbtFixKindSchema.optional(),
	/**
	 * Not after a fix: a run of the property (Run P1, Run properties, Re-run properties in worktree, a /batch
	 * import) passed while a test change waited for Accept test change. Its one run decided (`fresh`).
	 */
	run: z.boolean().optional(),
	at: z.number(),
	/** Absent when the replay was combined with the fresh run; `not_run` with `noSeed`. */
	replay: pbtStatusSchema.optional(),
	/** There was nothing to replay (a fast-check failure with no seed), so the fresh run alone decided. */
	noSeed: z.boolean().optional(),
	/** `not_run` when the replay failed, so no fresh run followed. */
	fresh: pbtStatusSchema,
	combined: z.boolean().optional(),
	/**
	 * Nothing ran after the fix (Fix the spec, Pin as regression): only its changes to the test and the files it
	 * depends on were compared (review round 5, F3). `fresh` is `not_run`.
	 */
	settled: z.boolean().optional(),
	/** The test, or a file it depends on (`checkedFiles`), changed during the fix. */
	testChanged: z.boolean().optional(),
	/**
	 * `false`: the runs passed with the test changed by a fix that must leave it alone (Fix the code, a typed
	 * request), so the property waits for Accept test change; `true` once the user accepted it.
	 */
	accepted: z.boolean().optional(),
	/**
	 * With `testChanged`: a SHA-256 digest of the test and the files it depends on (`checkedFiles`) as they were
	 * checked. Accept test change accepts exactly this: the card sends it back, and the files must still match it.
	 */
	testFileSha256: z.string().optional(),
	/** With `testChanged`: the files compared before and after the fix, repository-relative POSIX. */
	checkedFiles: z.array(z.string()).optional(),
	/** With `testChanged`: those that changed. */
	changedFiles: z.array(z.string()).optional(),
	/**
	 * With `testChanged`: the changes as the card showed them, redacted and clipped, kept so that a later card
	 * asking for the same Accept shows them again while the files are still as they were.
	 */
	diff: z.string().optional(),
})
export type PbtVerification = z.infer<typeof pbtVerificationSchema>

/**
 * A test change no Accept test change took (#371 AC-15): a file a fix that had to leave the test alone (Fix the
 * code, a typed request, Fix the spec, or any fix for another property's files) changed, with its SHA-256 from
 * before the change (`-`: it was not there), in `cwd` (absent: the spec's workspace folder).
 */
export const pbtUnacceptedSchema = z.object({
	file: z.string(),
	sha256: z.string(),
	cwd: z.string().optional(),
	/**
	 * A change /batch merged in from a task's worktree (Merge completed tasks), carried to the workspace folder: the
	 * file's SHA-256 in the merged branch. It holds nothing until the file in `cwd` has that hash (the merged branch
	 * came in), and waits from then on as any other.
	 */
	landsAs: z.string().optional(),
	/**
	 * A change of a task's worktree that /batch already carried to the workspace folder (`landsAs` there): the file's
	 * SHA-256 in the merged branch it was carried with. A later carry of the same change (Merge again, the next event
	 * of the batch after a reload) carries it again only when the merged branch has the file at another hash, so an
	 * Accept in the workspace folder sticks (review round 4, NEW-4).
	 */
	carriedAs: z.string().optional(),
	/**
	 * Held before a run for a fix a window reload cut off (`beforeRun`): the fix's record keeps no text, so the
	 * file's text from before the change is not known, and a card says the reload is why (final regression QA,
	 * part C, defect 7).
	 */
	reloaded: z.boolean().optional(),
})
export type PbtUnaccepted = z.infer<typeof pbtUnacceptedSchema>

/**
 * The test's files as they were when a fix that must leave them alone (Fix the code, a typed request, Fix the spec)
 * started, in `cwd` (absent: the spec's workspace folder), each with its SHA-256 (`-`: not there). One per folder: a
 * second fix there adds the files the first did not look at. `fixes`: the IDs of the fixes' chats (an empty one for
 * a fix whose chat was not given back). Kept until those fixes are checked, so a fix stopped before its check, two
 * fixes at once, or a window reloaded in the middle of one cannot lose what changed. The files of every other
 * property of the folder's specs are among them: no fix may change those (QA NEW-3).
 */
export const pbtFixBaselineSchema = z.object({
	cwd: z.string().optional(),
	at: z.number(),
	fixes: z.array(z.string()),
	/** `carriedAs`: as an unaccepted change's, for what /batch carried of a change a fix made there. */
	files: z.array(z.object({ file: z.string(), sha256: z.string(), carriedAs: z.string().optional() })),
	/**
	 * Only the files listed must stay as they were: a Fix the test, Regenerate test or Pin as regression, which may
	 * change the files only the fixed property's test depended on, lists the rest (QA NEW-3; review round 5, F2).
	 * Without it, a file of the property's test that nothing listed counts as changed when it was written since `at`;
	 * with it too, for another property checked against it (review round 5, F1).
	 */
	listed: z.boolean().optional(),
})
export type PbtFixBaseline = z.infer<typeof pbtFixBaselineSchema>

/**
 * The text a file had at a hash the hold names (`unaccepted`, `fixBaselines`), redacted, kept so that a card can
 * show a change no fix's own check showed (a fix stopped before its check, a reload, a run held for Accept) before
 * the user accepts it. Only for small text files, the test's first.
 */
export const pbtKeptTextSchema = z.object({
	sha256: z.string(),
	text: z.string(),
})
export type PbtKeptText = z.infer<typeof pbtKeptTextSchema>

/** The last result of one property, as the results store keeps it. Every text field is redacted and clipped. */
export const pbtResultSchema = z.object({
	property: pbtPropertyIdSchema,
	status: pbtStatusSchema,
	/** When the run ended, in ms since the epoch. */
	at: z.number(),
	/** The `_Verify:_` line that ran it. */
	command: z.string(),
	/** Absent when neither the test's language nor the project's dependencies say which library it uses. */
	framework: pbtFrameworkSchema.optional(),
	durationMs: z.number(),
	/** The seed the library reported (fast-check, jqwik, a Hypothesis `@seed`). */
	seed: z.string().optional(),
	/** fast-check's replay path. */
	path: z.string().optional(),
	/** The library's own replay text, for Copy replay (`@reproduce_failure(…)`, `{ seed, path, endOnFailure }`…). */
	replay: z.string().optional(),
	/** The shrunk counterexample. */
	counterexample: z.string().optional(),
	/** jqwik's sample before shrinking. */
	originalSample: z.string().optional(),
	numShrinks: z.number().int().nonnegative().optional(),
	/** What the test reported (an assertion message, a panic). */
	error: z.string().optional(),
	/** The run's output, kept when nothing could be tied to the property (`unattributed`, `error`). */
	output: z.string().optional(),
	/**
	 * The test file, repository-relative POSIX, and its SHA-256 when it ran.
	 * Absent when the property's test is not known (no `_Test:_` line and no
	 * tag found), which is also when nothing can be attributed to it.
	 */
	testFile: z.string().optional(),
	testFileSha256: z.string().optional(),
	testLine: z.number().int().positive().optional(),
	testName: z.string().optional(),
	/** `git rev-parse HEAD` in the folder it ran in, when that is a repository. */
	headCommit: z.string().optional(),
	/** The `NEXGILE_PBT_SEED` this run set: a replay of a Hypothesis failure uses it again. */
	runSeed: z.string().optional(),
	/** `replay`: the run replayed a counterexample; otherwise a fresh run. */
	mode: z.enum(["fresh", "replay"]).optional(),
	/**
	 * What the status was read from: `report`, a report file the test runner wrote during the run (pytest's
	 * `--junitxml`, vitest's junit reporter, Surefire's or Gradle's XML); `output`, the command's printed output, which
	 * a test can imitate (Jest, cargo, a runner whose report was not asked for or not written, a /batch import).
	 * Absent on a result stored before it was kept: that one was read from the output.
	 */
	evidence: z.enum(["report", "output"]).optional(),
	/** `fix` and `preservation`: whether every task implementing the fix was done when it ran. */
	fixApplied: z.boolean().optional(),
	/** The runs after the latest fix (or, with `run`, a run held for Accept test change). */
	verification: pbtVerificationSchema.optional(),
	/** Where it ran, when that was not the workspace folder (a batch task's worktree). */
	cwd: z.string().optional(),
	/**
	 * The test changes no Accept test change took, carried through every later result of the property, from
	 * fixes, runs and /batch imports alike. While one of them in the folder a result ran in is not back as it was,
	 * a result there that passed is held at the property's failure until the change is accepted (AC-15).
	 */
	unaccepted: z.array(pbtUnacceptedSchema).optional(),
	/** The fixes that must leave the test alone and are not checked yet: what their files were when they started. */
	fixBaselines: z.array(pbtFixBaselineSchema).optional(),
	/** The texts of the files at the hashes `unaccepted` and `fixBaselines` name, where they are kept. */
	texts: z.array(pbtKeptTextSchema).optional(),
})
export type PbtResult = z.infer<typeof pbtResultSchema>

/** `~/.nexgile-opencode/projects/<slug>/pbt/<spec>.json`. */
export const pbtResultsFileSchema = z.object({
	version: z.literal(1),
	spec: z.string(),
	/** Property ID → its last result. */
	results: z.record(z.string(), pbtResultSchema),
})
export type PbtResultsFile = z.infer<typeof pbtResultsFileSchema>

/**
 * The files of a fix's chat as it last left them, in one folder: each file's SHA-256 (`size:<bytes>:<mtime>` when it
 * is too large to read). One missing is not listed.
 */
export const pbtFixSnapshotSchema = z.object({
	cwd: z.string(),
	files: z.array(z.object({ file: z.string(), sha256: z.string() })),
})
export type PbtFixSnapshot = z.infer<typeof pbtFixSnapshotSchema>

/**
 * A fix's chat as the results store keeps it (review round 6): the chat can go on working long after the fix's
 * check (answered, resumed from History, after a window reload), and is followed and checked again whenever it
 * does. What a window needs to follow it again: the fix's kind, its spec and folder, the failures it fixes, and the
 * files it is compared with when it works again.
 */
export const pbtFixRecordSchema = z.object({
	taskId: z.string(),
	kind: pbtFixKindSchema,
	/** The fixed spec's name, in the workspace folder whose store holds the record. */
	spec: z.string(),
	/** Where the fix works, when that is not the workspace folder (a /batch task's worktree). */
	cwd: z.string().optional(),
	properties: z.array(pbtPropertyIdSchema),
	/** The failures it fixes, as it started from them, without their output or hold. */
	failures: z.array(pbtResultSchema),
	/** When its chat last started working. */
	at: z.number(),
	/**
	 * Every file its comparison covers (the properties' tests, their stored cases, the other folders' tests), as its
	 * chat last left them: when it started working, or its last end or stop.
	 */
	snapshot: z.array(pbtFixSnapshotSchema).optional(),
	/**
	 * Kept when its chat started working, and no end or stop of it was seen since: a window that reloaded (or
	 * crashed) in the middle of it takes it as stopped before the next run in its folder (review round 8, finding 1).
	 */
	working: z.boolean().optional(),
})
export type PbtFixRecord = z.infer<typeof pbtFixRecordSchema>

/** `~/.nexgile-opencode/projects/<slug>/pbt/.fixes.json`: the fix chats of a workspace folder, the latest first. */
export const pbtFixRecordsFileSchema = z.object({
	version: z.literal(1),
	fixes: z.array(pbtFixRecordSchema),
})
export type PbtFixRecordsFile = z.infer<typeof pbtFixRecordsFileSchema>

/** What a cause suggestion says (advisory; never acted on by itself). */
export const pbtSuggestionSchema = z.object({
	cause: z.enum(["code", "test", "spec"]),
	reason: z.string(),
})
export type PbtSuggestion = z.infer<typeof pbtSuggestionSchema>

/** A criterion a property validates, as the card shows it. */
export interface PbtCardCriterion {
	id: string
	/** The EARS sentence; absent when the spec does not define the ID. */
	text?: string
}

/**
 * The `pbtFailure` chat row (`say("tool", { tool: "pbtFailure", pbt })`): a
 * failure, or what the runs after a fix found. Built on the host from a stored
 * result, so every text in it is already redacted.
 */
export interface PbtCard {
	spec: string
	/** The workspace folder that holds `.nexgile/specs/<spec>/`. */
	root: string
	/** That folder's name, in a window with more than one: the card says whose property it is. */
	folder?: string
	property: string
	/** `failure`: a run's failure. `verification`: the replay and fresh run after a fix. */
	stage: "failure" | "verification"
	status: PbtStatus
	at: number
	/**
	 * Where the status was read from: `report`, a report file the test runner wrote during the run; `output`, the
	 * command's output, which a test can forge (fix round 9, F-forged). Absent on a card from before it was kept.
	 */
	evidence?: "report" | "output"
	name?: string
	statement?: string
	kind?: PbtPropertyKind
	criteria: PbtCardCriterion[]
	framework?: PbtFramework
	counterexample?: string
	originalSample?: string
	numShrinks?: number
	seed?: string
	path?: string
	/** What Copy replay copies. */
	replay?: string
	error?: string
	/** Raw output, when nothing could be tied to one property. */
	output?: string
	/** The properties an unattributed failure may belong to. */
	properties?: string[]
	command?: string
	testFile?: string
	/** The same file, absolute, for opening it. */
	testAbsolutePath?: string
	testLine?: number
	testName?: string
	/** Bugfix: a `preservation` property failed after the fix. */
	regression?: boolean
	/** Bugfix: a `fix` property passed before its fix, so it does not reproduce the bug. */
	notReproduced?: boolean
	verification?: PbtVerification
	/** The test file's diff during the fix, when it changed (redacted, clipped). */
	diff?: string
	/**
	 * Files of the property's test, in the folder its result ran in, that a fix which had to leave them alone
	 * changed and no Accept test change took: the property cannot pass until the change is accepted or undone.
	 */
	unaccepted?: string[]
	suggestion?: PbtSuggestion
}

/** A button of the card that the host carries out. Copy replay and Dismiss stay in the webview. */
export const pbtTriageActions = ["fixCode", "fixTest", "fixSpec", "pin", "acceptTestChange"] as const
export type PbtTriageAction = (typeof pbtTriageActions)[number]

/** The `pbtTriage` webview message's payload. */
export interface PbtTriageRequest {
	action: PbtTriageAction
	spec: string
	root: string
	property: string
	/** The chat that shows the card, and the card's row, so it can be updated in place. */
	taskId?: string
	cardTs?: number
	/** Accept test change: the card's `verification.testFileSha256`, so only the latest check's changes are accepted. */
	testFileSha256?: string
}
