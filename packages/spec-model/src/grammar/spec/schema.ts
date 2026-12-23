import { z } from "zod"

import { SPEC_NAME_REGEX } from "./paths.ts"
import type { PbtProperty } from "./pbt/schema.ts"
import type { SpecLanguage } from "../../ears-languages.ts"
import type { QualityNote } from "../../quality-note.ts"

/**
 * The shapes of a spec: its name, the IDs written in its files, the state of a
 * task, the host-written `spec.json`, and what the parsers and the linter
 * return. IDs are always what is written in the file, never re-derived from
 * position, so inserting a requirement never silently renumbers a reference.
 *
 * Line numbers are 1-based, as an editor shows them.
 */

export const specNameSchema = z.string().regex(SPEC_NAME_REGEX)

/** `2.3` or (GRN-9) `AC-CHK-002.3` in requirements.md; `C1`, `E1`, `U1` in bugfix.md. */
export const SPEC_CRITERION_ID_REGEX = /^(\d+\.\d+|AC-[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*-\d{1,6}\.\d{1,4}|[CEU]\d+)$/
export const specCriterionIdSchema = z.string().regex(SPEC_CRITERION_ID_REGEX)

/** `1`, `1.2`, `1.2.3`: at most three levels. */
export const SPEC_TASK_ID_REGEX = /^\d+(\.\d+){0,2}$/
export const specTaskIdSchema = z.string().regex(SPEC_TASK_ID_REGEX)

/** `[ ]` pending, `[-]` in progress, `[x]` (or `[X]`) done. */
export const specTaskStates = ["pending", "in_progress", "done"] as const
export const specTaskStateSchema = z.enum(specTaskStates)
export type SpecTaskState = z.infer<typeof specTaskStateSchema>

export const specTypeSchema = z.enum(["feature", "bugfix"])
export type SpecType = z.infer<typeof specTypeSchema>

export const specWorkflowSchema = z.enum(["requirements-first", "design-first", "quick"])
export type SpecWorkflow = z.infer<typeof specWorkflowSchema>

/** The `specDefaultWorkflow` setting: a workflow, or ask every time. */
export const specDefaultWorkflowSchema = z.enum(["ask", "requirements-first", "design-first", "quick"])
export type SpecDefaultWorkflow = z.infer<typeof specDefaultWorkflowSchema>

/** A checkpoint phase is the name of the file it reviews. */
export const specPhases = ["requirements", "bugfix", "design", "tasks"] as const
export const specPhaseSchema = z.enum(specPhases)
export type SpecPhase = z.infer<typeof specPhaseSchema>

/** `spec.json`: written by the host when a spec is created, never by the agent. */
export const specMetaSchema = z.object({
	version: z.literal(1),
	type: specTypeSchema,
	workflow: specWorkflowSchema,
	/** ISO 8601. */
	createdAt: z.string(),
})
export type SpecMeta = z.infer<typeof specMetaSchema>

/** A chat started by Start task: kept on its history item. */
export const specTaskLinkSchema = z.object({
	spec: specNameSchema,
	taskId: specTaskIdSchema,
	/** The workspace folder that holds `.nexgile/specs/<spec>/`. */
	root: z.string(),
})
export type SpecTaskLink = z.infer<typeof specTaskLinkSchema>

/** A spec as the `@spec:` menu lists it. */
export interface SpecMenuEntry {
	name: string
	/** `kiro`: in `.kiro/specs/`, which is only read. */
	store: "nexgile" | "kiro"
	/** The phase documents it has, such as `requirements.md`. */
	files: string[]
	/** The workspace folder that holds it, when the window has more than one. */
	root?: string
}

export type SpecDiagnosticSeverity = "error" | "warning"

/** Which document a diagnostic is about. */
export type SpecFileKind = SpecPhase

export interface SpecDiagnostic {
	/** `EARS001`…`EARS007`, `SPEC101`…`SPEC109`, `PBT101`…`PBT108`. */
	code: string
	severity: SpecDiagnosticSeverity
	/** 1-based. */
	line: number
	message: string
	/** Set by `lintSpec`, which checks several files at once. */
	file?: SpecFileKind
}

/**
 * - `acceptance`: `<N>.<M>` under a requirement's Acceptance Criteria.
 * - `current`, `expected`, `unchanged`: `C<n>`, `E<n>`, `U<n>` in bugfix.md.
 */
export type SpecCriterionKind = "acceptance" | "current" | "expected" | "unchanged"

export interface SpecCriterion {
	id: string
	kind: SpecCriterionKind
	/** The sentence, continuation lines joined with one space. */
	text: string
	line: number
	/** The last line of a criterion that wraps; `line` otherwise. */
	endLine: number
	/** For `2.3`, `"2"`. */
	requirement?: string
	/** SCP-5: set on a quality target: the note under it (`../../quality-note.ts`), which is not part of `text`. */
	quality?: QualityNote
}

export interface SpecRequirement {
	/** `"2"` for `## Requirement 2: …`. */
	id: string
	title: string
	/** The text after `**User Story:**`. */
	userStory?: string
	line: number
	endLine: number
	criteria: SpecCriterion[]
}

export interface SpecRequirementsFile {
	kind: "requirements"
	/** The `# Requirements: <title>` heading's title. */
	title?: string
	requirements: SpecRequirement[]
	/** Every criterion, in document order (duplicates included; `SPEC101` names them). */
	criteria: SpecCriterion[]
	diagnostics: SpecDiagnostic[]
	/** LNG-3: the language its criteria are read in (`documentLanguage`); absent: English, as nothing says otherwise. */
	language?: SpecLanguage
}

export interface SpecBugfixFile {
	kind: "bugfix"
	title?: string
	criteria: SpecCriterion[]
	diagnostics: SpecDiagnostic[]
	/** LNG-3: as on {@link SpecRequirementsFile}. */
	language?: SpecLanguage
}

export interface SpecHeading {
	/** 1 for `#`, 2 for `##`… */
	level: number
	/** Without the `#` marks. */
	text: string
	line: number
	/** The last line before the next heading of the same or a higher level, or the last line. */
	endLine: number
}

export interface SpecDesignFile {
	kind: "design"
	title?: string
	/** Every heading outside fenced code, in document order, with its section's line range. */
	headings: SpecHeading[]
	lineCount: number
	/** The `### Property P<n>` sections of `## Correctness Properties`, in document order (duplicates included; PBT103 names them). */
	properties: PbtProperty[]
	diagnostics: SpecDiagnostic[]
}

/** One `_Key: value_` line under a task. */
export interface SpecTaskMetaLine {
	/** As written, e.g. `Requirements`, `Properties`. */
	key: string
	value: string
	line: number
}

export interface SpecTask {
	/** As written: `1`, `1.2`, `1.2.3`. */
	id: string
	title: string
	/** The state written on the line. A parent's own state is recomputed by `specParentState`. */
	state: SpecTaskState
	/** `- [ ]* 2.2 …`: Run required tasks leaves it out. */
	optional: boolean
	line: number
	/** The last line of the task's block, its children included. */
	endLine: number
	/** Columns of indentation before the list marker (a tab counts 4). */
	indent: number
	parentId?: string
	/** Direct children, in document order. */
	children: string[]
	/** Only leaves run; a parent's state follows its leaves. */
	leaf: boolean
	/** Free-text lines under the task, without their list marker. */
	details: string[]
	/** `_Requirements:_`: criterion IDs. Required on leaves. */
	requirements: string[]
	/** `_Depends:_`: task IDs. A parent ID means all of its leaves. */
	depends: string[]
	/** `_Files:_`: repository-relative POSIX globs. Needed for Run all. */
	files: string[]
	/** `_Verify:_`: one shell line each. Needed for Run all. */
	verify: string[]
	/** `_Mode:_`: the mode a batch agent or a Start-task chat runs in; absent means Code. */
	mode?: string
	/** `_Branch:_`: written by the host when a batch task completes. */
	branch?: string
	/**
	 * Every other `_Key: value_` line, keyed as written, values in document
	 * order. Kept, never dropped: a later feature can add a key (`_Properties:_`)
	 * without a parser change. Read with `specTaskMeta`, which ignores case.
	 */
	meta: Record<string, string[]>
	/** Every `_Key: value_` line, known keys included, with its line. */
	metaLines: SpecTaskMetaLine[]
}

export interface SpecTasksFile {
	kind: "tasks"
	title?: string
	/** Every task at every level, in document order. */
	tasks: SpecTask[]
	/** At least one task has a `_Depends:_` line. Without one, Run all runs the leaves in document order. */
	hasDepends: boolean
	diagnostics: SpecDiagnostic[]
}

/** The text of a spec's files; absent means the file does not exist. */
export interface SpecFiles {
	requirements?: string
	bugfix?: string
	design?: string
	tasks?: string
}

/** A whole spec, parsed. */
export interface SpecDocument {
	name: string
	type: SpecType
	/** From `spec.json`, when there is one. */
	workflow?: SpecWorkflow
	requirements?: SpecRequirementsFile
	bugfix?: SpecBugfixFile
	design?: SpecDesignFile
	tasks?: SpecTasksFile
}
