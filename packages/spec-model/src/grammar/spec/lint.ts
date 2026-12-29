import {
	BATCH_MAX_VALIDATION_COMMANDS,
	BATCH_MODE_SLUG,
	normalizeScopePath,
	scopeMatches,
	validateBatchPlan,
} from "../batch.ts"

import type { SpecCriterion, SpecDiagnostic, SpecDocument, SpecFileKind, SpecTask, SpecWorkflow } from "./schema.ts"
import { SPEC_BUGFIX_MAX_CRITERIA, SPEC_QUICK_MAX_REQUIREMENTS } from "./constants.ts"
import { specCriteria, specOwnCriterionId } from "./criteria.ts"
import { lintEars } from "./ears.ts"
import { criterionLanguage, mixedLanguageMessage, mixedLanguages } from "../../ears-languages.ts"
import { isHoldItemTitle } from "../../hold-behavior.ts"
import { specDependencyCycles, specLeafDependencies } from "./graph.ts"
import { lintPbt } from "./pbt/lint.ts"
import { nodeTestFolder, nodeTestFolderFix, saysNone, specIdList, specTaskMeta, specVerifyCommand } from "./tasks.ts"

export { specCriteria, specOwnCriterionId } from "./criteria.ts"

/**
 * The deterministic spec linter. Errors make a checkpoint fail and a run
 * refuse; warnings are shown and ride on the checkpoint card.
 *
 * | Code    | Fires when |
 * |---------|------------|
 * | EARS001 | a criterion has no SHALL (not checked on C items) |
 * | EARS002 | more than one SHALL |
 * | EARS003 | IF without THEN |
 * | EARS004 | clause order is not While → When/If → system → shall |
 * | EARS005 | a vague term |
 * | EARS006 | an Unchanged (U) item without SHALL CONTINUE TO |
 * | EARS007 | criteria in another language than their document, once for each requirement |
 * | SPEC101 | (error) a duplicate ID |
 * | SPEC102 | (error) an unknown criterion in `_Requirements:_` |
 * | SPEC103 | (error) an unknown task or a cycle in `_Depends:_` |
 * | SPEC104 | a criterion no task references |
 * | SPEC105 | more than a proportional size: bugfix > 8 criteria, quick > 6 requirements |
 * | SPEC106 | a leaf without `_Requirements:_`, or without the `_Files:_` or `_Verify:_` other leaves have |
 * | SPEC107 | (error) a malformed task line |
 * | SPEC108 | a `_Verify:_`, `_Files:_` or `_Mode:_` value the batch plan validator would refuse |
 * | SPEC109 | a bugfix item without a written C/E/U ID, or under the wrong heading |
 * | SPEC110 | a `_Verify:_` runs a file that only a task this one does not wait for writes |
 * | SPEC111 | a `_Verify:_` filters a package's tests by a word none of the leaf's test files has in its path |
 * | SPEC112 | (error) Acceptance Criteria the parser cannot read: another requirement's `N.M`, or no numbered item at all (`requirements.ts`) |
 * | SPEC113 | a `_Verify:_` that hands `node --test` a folder, which Node 21 and later refuse |
 * | PBT1xx  | correctness properties and the tasks that test them (`pbt/lint.ts`) |
 */

export interface SpecLintOptions {
	/** Overrides the document's own workflow (from spec.json) for the size check. */
	workflow?: SpecWorkflow
}

/** The line of a task's first `_Key:_` line, or the task line. */
function metaLineOf(task: SpecTask, key: string): number {
	const wanted = key.toLowerCase()
	return task.metaLines.find((meta) => meta.key.toLowerCase().startsWith(wanted))?.line ?? task.line
}

/**
 * The files a `_Verify:_` command names: words with a file name in their last
 * segment (`tests/test_exif.py`, `src/cart.test.ts`, a pytest node id's file).
 * A folder (`tests/`) or a glob is left out: a check that runs a folder does
 * not need any one file in it.
 */
export function specVerifyFiles(command: string): string[] {
	const files = new Set<string>()
	for (const word of command.split(/\s+/)) {
		const value = word
			.replace(/^--?[\w-]+=/, "")
			.replace(/^["']|["']$/g, "")
			.replace(/::.*$/s, "")
			.replace(/\\/g, "/")
			.replace(/^\.\//, "")
		if (!value || /[*?$<>|;&(){}]/.test(value) || value.startsWith("-") || value.includes("://")) continue
		if (/(^|\/)[^/]+\.[A-Za-z0-9]+$/.test(value) && value.includes("/")) files.add(value)
	}
	return [...files]
}

/** A test file's name: `*.test.ts`, `*.spec.tsx`, `test_*.py`, `*_test.py`, `*_test.go`. */
const TEST_FILE = /(?:\.(?:test|spec)\.[cm]?[jt]sx?|(?:^|\/)test_[^/]+\.py|_test\.(?:py|go))$/i

/**
 * The file filters a `_Verify:_` line hands a package's test script: the words
 * straight after `--` in `npm test …`, `npm run test …` or `pnpm … test …`, up
 * to the first option (`npm test --workspace server -- add-book` → `add-book`).
 * Empty for any other command, and for words after an option, which may be its
 * value (`-t "signs in"`).
 */
export function specVerifyTestFilters(command: string): string[] {
	const words = command.trim().split(/\s+/)
	const dashes = words.indexOf("--")
	if (!/^p?npm$/.test(words[0] ?? "") || dashes === -1 || !words.slice(1, dashes).includes("test")) return []
	const filters: string[] = []
	for (const word of words.slice(dashes + 1)) {
		if (word.startsWith("-")) break
		const filter = word.replace(/^["']|["']$/g, "")
		if (filter) filters.push(filter)
	}
	return filters
}

/** The batch validator's verdict on one `_Verify:_` line: its error, or undefined. */
export function specVerifyProblem(command: string): string | undefined {
	const { errors } = validateBatchPlan([
		{
			id: "verify",
			title: "verify",
			objective: "verify",
			files: ["verify"],
			acceptanceCriteria: ["verify"],
			validationCommands: [command],
		},
	])
	return errors[0]?.replace(/^Task 1:\s*/, "")
}

export function lintSpec(doc: SpecDocument, options?: SpecLintOptions): SpecDiagnostic[] {
	const out: SpecDiagnostic[] = []
	const add = (file: SpecFileKind, diagnostic: SpecDiagnostic) => out.push({ ...diagnostic, file })

	for (const diagnostic of doc.requirements?.diagnostics ?? []) add("requirements", diagnostic)
	for (const diagnostic of doc.bugfix?.diagnostics ?? []) add("bugfix", diagnostic)
	for (const diagnostic of doc.design?.diagnostics ?? []) add("design", diagnostic)
	for (const diagnostic of doc.tasks?.diagnostics ?? []) add("tasks", diagnostic)

	const criteria = specCriteria(doc)
	for (const { criterion, file } of criteria) {
		const language = doc[file]?.language ?? "en"
		// LNG-3: a criterion in another language is named once for its requirement (EARS007), not judged by its form
		if ((criterionLanguage(criterion.text) ?? language) !== language) continue
		for (const finding of lintEars(criterion.text, criterion.kind, language)) {
			add(file, {
				code: finding.code,
				severity: "warning",
				line: criterion.line,
				message: `${criterion.id}: ${finding.message}`,
			})
		}
	}

	lintLanguages(doc, add)

	if (doc.bugfix && doc.bugfix.criteria.length > SPEC_BUGFIX_MAX_CRITERIA) {
		add("bugfix", {
			code: "SPEC105",
			severity: "warning",
			line: 1,
			message: `This bugfix spec has ${doc.bugfix.criteria.length} criteria; a defect rarely needs more than ${SPEC_BUGFIX_MAX_CRITERIA}. Keep the behaviour the fix changes and the behaviour it must keep.`,
		})
	}
	const workflow = options?.workflow ?? doc.workflow
	if (
		workflow === "quick" &&
		doc.requirements &&
		doc.requirements.requirements.length > SPEC_QUICK_MAX_REQUIREMENTS
	) {
		add("requirements", {
			code: "SPEC105",
			severity: "warning",
			line: 1,
			message: `This Quick spec has ${doc.requirements.requirements.length} requirements; a quick change rarely needs more than ${SPEC_QUICK_MAX_REQUIREMENTS}. Split it, or use a Requirements-First spec.`,
		})
	}

	const tasks = doc.tasks?.tasks ?? []
	if (doc.tasks) lintTasks(doc, tasks, criteria, add)
	lintPbt(doc, add)

	return out.sort(
		(a, b) =>
			FILE_ORDER.indexOf(a.file!) - FILE_ORDER.indexOf(b.file!) ||
			a.line - b.line ||
			a.code.localeCompare(b.code),
	)
}

/** EARS007: the criteria of a requirement (or of a bug report) that are not in the document's language, with their lines. */
function lintLanguages(doc: SpecDocument, add: (file: SpecFileKind, diagnostic: SpecDiagnostic) => void): void {
	const name = (id: string) => (/^\d+$/.test(id) ? `Requirement ${id}` : id)
	const places = [
		...(doc.requirements?.requirements ?? []).map((requirement) => ({
			file: "requirements" as const,
			where: name(requirement.id),
			criteria: requirement.criteria,
		})),
		...(doc.bugfix ? [{ file: "bugfix" as const, where: "This bug report", criteria: doc.bugfix.criteria }] : []),
	]
	for (const { file, where, criteria } of places) {
		const language = doc[file]!.language ?? "en"
		for (const { written, criteria: others } of mixedLanguages(criteria, language)) {
			const lines = others.map((criterion) => criterion.line)
			add(file, {
				code: "EARS007",
				severity: "warning",
				line: lines[0]!,
				message: mixedLanguageMessage(where, written, lines, language),
			})
		}
	}
}

const FILE_ORDER: SpecFileKind[] = ["requirements", "bugfix", "design", "tasks"]

function lintTasks(
	doc: SpecDocument,
	tasks: readonly SpecTask[],
	criteria: { criterion: SpecCriterion; file: "requirements" | "bugfix" }[],
	add: (file: SpecFileKind, diagnostic: SpecDiagnostic) => void,
): void {
	const ids = new Set(tasks.map((task) => task.id))
	const criterionIds = new Set(criteria.map(({ criterion }) => criterion.id))
	const hasCriteriaFile = !!doc.requirements || !!doc.bugfix
	const referenced = new Set<string>()

	for (const task of tasks) {
		for (const meta of task.metaLines) {
			const key = meta.key.toLowerCase()
			if (key.startsWith("requirement")) {
				for (const entry of specIdList(meta.value)) {
					const id = specOwnCriterionId(doc, entry)
					referenced.add(id)
					if (hasCriteriaFile && !criterionIds.has(id)) {
						add("tasks", {
							code: "SPEC102",
							severity: "error",
							line: meta.line,
							message: `Task ${task.id} names criterion ${id}, which ${doc.bugfix ? "bugfix.md" : "requirements.md"} does not define.`,
						})
					}
				}
			} else if (key.startsWith("depends")) {
				for (const dep of specIdList(meta.value)) {
					if (!ids.has(dep)) {
						add("tasks", {
							code: "SPEC103",
							severity: "error",
							line: meta.line,
							message: `Task ${task.id} depends on task ${dep}, which tasks.md does not define.`,
						})
					}
				}
			}
		}
	}

	const cycles = specDependencyCycles(specLeafDependencies(tasks))
	for (const [id, cycle] of cycles) {
		const task = tasks.find((entry) => entry.id === id)!
		add("tasks", {
			code: "SPEC103",
			severity: "error",
			line: metaLineOf(task, "depends"),
			message: `Task ${id} waits for itself through _Depends:_: ${cycle.join(" → ")}.`,
		})
	}

	if (tasks.length && hasCriteriaFile) {
		for (const { criterion, file } of criteria) {
			if (criterion.kind === "current" || referenced.has(criterion.id)) continue
			add(file, {
				code: "SPEC104",
				severity: "warning",
				line: criterion.line,
				message: `No task covers ${criterion.id}. Add it to a task's _Requirements:_, or run Sync with requirements.`,
			})
		}
	}

	// SPEC110: a leaf's check must pass with its own work and that of the leaves
	// it waits for. A check that runs a file a later leaf writes ("2.1 EXIF
	// reader" verified by `pytest tests/test_exif.py`, which "2.2 EXIF reader
	// tests" writes) fails on every try, and a retried agent writes that file
	// outside its scope.
	const leafDeps = specLeafDependencies(tasks)
	const before = (id: string): Set<string> => {
		const seen = new Set<string>()
		const queue = [...(leafDeps.get(id) ?? [])]
		while (queue.length) {
			const next = queue.shift()!
			if (seen.has(next)) continue
			seen.add(next)
			queue.push(...(leafDeps.get(next) ?? []))
		}
		return seen
	}
	for (const task of tasks) {
		if (!task.leaf || task.state === "done") continue
		const ready = before(task.id)
		for (const meta of task.metaLines.filter((line) => line.key.toLowerCase() === "verify")) {
			for (const file of specVerifyFiles(specVerifyCommand(meta.value))) {
				if (task.files.some((entry) => scopeMatches(entry, file))) continue
				const writers = tasks.filter(
					(other) =>
						other.leaf &&
						other.id !== task.id &&
						other.state !== "done" &&
						other.files.some((entry) => scopeMatches(entry, file)),
				)
				if (!writers.length || writers.some((writer) => ready.has(writer.id))) continue
				add("tasks", {
					code: "SPEC110",
					severity: "warning",
					line: meta.line,
					message: `Task ${task.id}'s _Verify:_ runs ${file}, which task ${writers[0]!.id} writes, and task ${task.id} does not wait for it, so the check fails when task ${task.id} is built. Write that file in task ${task.id} (add it to its _Files:_), or verify task ${task.id} with a command that needs no later task's file.`,
				})
			}
		}
	}

	// SPEC111: vitest and jest run the test files whose path holds a filter word,
	// and fail when none does. "6.1 Add book API" named `addBook.test.ts` and was
	// verified with `npm test --workspace server -- add-book`, which found no test
	// file on any try. Only judged when the leaf names its test files outright:
	// under a glob, the agent names the file.
	for (const task of tasks) {
		if (!task.leaf || task.state === "done" || task.files.some((entry) => /[*?[{]/.test(entry))) continue
		const tests = task.files.filter((entry) => TEST_FILE.test(entry))
		if (!tests.length) continue
		for (const meta of task.metaLines.filter((line) => line.key.toLowerCase() === "verify")) {
			const filters = specVerifyTestFilters(specVerifyCommand(meta.value))
			const found = (filter: string) => tests.some((file) => file.toLowerCase().includes(filter.toLowerCase()))
			// A filter written as a pattern (jest reads it as one) is not judged.
			if (!filters.length || filters.some((filter) => /[\\^$*+?()[\]{}|]/.test(filter) || found(filter))) continue
			add("tasks", {
				code: "SPEC111",
				severity: "warning",
				line: meta.line,
				message: `Task ${task.id}'s _Verify:_ picks the tests whose path holds ${filters.map((filter) => `"${filter}"`).join(" or ")}, and none of its test files (${tests.join(", ")}) does, so the test runner finds no test file and the check fails on every try. Filter by a word in the test file's path, or name the test file so its path holds the word.`,
			})
		}
	}

	// SPEC113: `node --test tests/` fails on Node 21 and later, whatever the task builds (`nodeTestFolder`).
	for (const task of tasks) {
		if (!task.leaf || task.state === "done") continue
		for (const meta of task.metaLines.filter((line) => line.key.toLowerCase() === "verify")) {
			const folder = nodeTestFolder(specVerifyCommand(meta.value))
			if (!folder) continue
			add("tasks", {
				code: "SPEC113",
				severity: "warning",
				line: meta.line,
				message: `Task ${task.id}'s _Verify:_ ${nodeTestFolderFix(folder)}`,
			})
		}
	}

	// `_Files:_` and `_Verify:_` are a list's own choice: every task runs without them, and neither the lists the Specs
	// agent writes nor the starter lists have them. A task that lacks what the others of its list have was forgotten.
	const usesFiles = tasks.some((task) => task.leaf && task.files.length)
	const usesVerify = tasks.some((task) => task.leaf && task.verify.length)
	for (const task of tasks) {
		if (!task.leaf) continue
		const open = (key: string) => task.details.some((detail) => new RegExp(`^_${key}[ \\t]*:`, "i").test(detail) && !detail.endsWith("_"))
		const missing = [
			task.requirements.length || specTaskMeta(task, "requirements").some(saysNone) ? undefined : "_Requirements:_",
			task.files.length || !(usesFiles || open("files")) ? undefined : "_Files:_",
			task.verify.length || !(usesVerify || open("verify")) ? undefined : "_Verify:_",
		].filter((part): part is string => !!part)
		// A task that holds today's behaviour is written without them (IMP-2): it is about the rules, not about a criterion.
		if (missing.length && !isHoldItemTitle(task.title)) {
			// A meta line without its closing underscore reads as a detail line: the
			// key is there to the eye, so say what keeps it from counting.
			// Every such line, so one fix mends them all rather than one per round.
			const unclosed = task.details
				.filter((detail) => /^_(?:requirements|files|verify)[ \t]*:/i.test(detail) && !detail.endsWith("_"))
				.map((detail) => `"${detail.slice(0, 60)}"`)
			const why =
				unclosed.length === 1
					? ` (the line ${unclosed[0]} has no closing _)`
					: unclosed.length > 1
						? ` (these lines have no closing _: ${unclosed.join(", ")})`
						: ""
			add("tasks", {
				code: "SPEC106",
				severity: "warning",
				line: task.line,
				message: `Task ${task.id} has no ${missing.join(" or ")}${why || (task.requirements.length ? ", which other tasks of the list have" : "")}.${task.requirements.length ? "" : " No criterion counts as covered by it."}`,
			})
		}
		const verifyLines = task.metaLines.filter((meta) => meta.key.toLowerCase() === "verify")
		for (const meta of verifyLines) {
			const problem = specVerifyProblem(specVerifyCommand(meta.value))
			if (problem) add("tasks", { code: "SPEC108", severity: "warning", line: meta.line, message: problem })
		}
		if (task.verify.length > BATCH_MAX_VALIDATION_COMMANDS) {
			add("tasks", {
				code: "SPEC108",
				severity: "warning",
				line: verifyLines[BATCH_MAX_VALIDATION_COMMANDS]?.line ?? task.line,
				message: `Task ${task.id} has ${task.verify.length} _Verify:_ lines; a batch runs only the first ${BATCH_MAX_VALIDATION_COMMANDS}.`,
			})
		}
		for (const entry of task.files) {
			const normalized = normalizeScopePath(entry)
			if (normalized.error) {
				add("tasks", {
					code: "SPEC108",
					severity: "warning",
					line: metaLineOf(task, "file"),
					message: `Task ${task.id}: ${normalized.error}.`,
				})
			}
		}
		if (task.mode !== undefined && !BATCH_MODE_SLUG.test(task.mode)) {
			add("tasks", {
				code: "SPEC108",
				severity: "warning",
				line: metaLineOf(task, "mode"),
				message: `Task ${task.id}: _Mode: ${task.mode}_ is not a mode slug.`,
			})
		}
	}
}
