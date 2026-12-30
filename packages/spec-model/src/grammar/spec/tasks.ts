import type { SpecDiagnostic, SpecTask, SpecTasksFile, SpecTaskState } from "./schema.ts"
import { withoutEnd } from "../../text-ends.ts"
import { headingOf, indentOf, specLines, type SpecLine } from "./lines.ts"

/**
 * tasks.md, our own grammar (Kiro documents none):
 *
 * ```
 * - [<state>]<opt> <id>. <title>
 *   - <detail line>                              (free text, any number)
 *   - _Requirements: 1.1, 2.3, E1_               (criterion IDs; required on leaves)
 *   - _Depends: 1, 2.1_                          (task IDs; optional)
 *   - _Files: src/cart/**, src/cart/index.ts_    (repo-relative POSIX globs; needed for Run all)
 *   - _Verify: pnpm test -- cart_                (one shell line, ≤5 of them; needed for Run all)
 *   - _Mode: testgen_                            (optional; default code)
 *   - _Branch: nexgile/batch-1a2b3c4d/03-cart_   (host-written only)
 *   - [ ] <id>. <child task>                     (indented ≥2 spaces)
 * ```
 *
 * `<state>` is `" "` pending, `"-"` in progress, `"x"`/`"X"` done; anything
 * else is SPEC107. `<opt>` is `*` directly after `]` and marks the task
 * optional. `<id>` is `\d+(\.\d+){0,2}`; the dot after it may be left out
 * (`- [ ] 1.1 Title`, as Kiro writes subtasks). Only leaves run.
 */

/** A list item that looks like a checkbox, well-formed or not (`[PR](url)` links excluded). */
const CHECKBOX_LIKE = /^[ \t]*[-*+][ \t]+\[[^\]\n]{0,3}\](?!\()/
const TASK_LINE = /^([ \t]*)([-*+])[ \t]+\[([ xX-])\](\*?)[ \t]+(\d+(?:\.\d+)*)\.?(?:[ \t]+(?![ \t])(|.*?(?![ \t]).))?[ \t]*$/
const META_LINE = /^[ \t]*(?:[-*+][ \t]+)?_([A-Za-z][A-Za-z0-9 -]{0,39}?)[ \t]*:[ \t]*(.*?)[ \t]*_[ \t]*$/
const DETAIL_BULLET = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/
const MAX_DEPTH = 3

const STATE_OF_CHAR: Record<string, SpecTaskState> = { " ": "pending", "-": "in_progress", x: "done", X: "done" }
const CHAR_OF_STATE: Record<SpecTaskState, string> = { pending: " ", in_progress: "-", done: "x" }

type KnownKey = "requirements" | "depends" | "files" | "verify" | "mode" | "branch"

const KNOWN_KEYS: Record<string, KnownKey> = {
	requirements: "requirements",
	requirement: "requirements",
	depends: "depends",
	"depends on": "depends",
	files: "files",
	file: "files",
	verify: "verify",
	mode: "mode",
	branch: "branch",
}

function knownKey(key: string): KnownKey | undefined {
	return KNOWN_KEYS[key.trim().toLowerCase().replace(/\s+/g, " ")]
}

/** A value that says there are none, with or without the reason after it: `none`, `none of its own: it sets up the project`, `n/a`, `—`. */
export function saysNone(value: string): boolean {
	return /^[\s`"'(]*(?:none|n\/a|[-–—])(?![\w:/-])/i.test(value)
}

/**
 * Values that are IDs: commas, semicolons or spaces separate them; a trailing dot is dropped. None for a value that says
 * so: a task that creates the project covers no criterion, and each word of that sentence was read as one.
 */
export function specIdList(value: string): string[] {
	if (saysNone(value)) return []
	return value
		.split(/[,;\s]+/)
		.map((part) => part.replace(/^`|`$/g, "").replace(/\.$/, "").trim())
		.filter(Boolean)
}

/** `_Files:_` entries: commas or semicolons separate them; Markdown escapes and code marks are dropped. */
function fileList(value: string): string[] {
	return value
		.split(/[,;]/)
		.map((part) =>
			part
				.trim()
				.replace(/^`(.*)`$/, "$1")
				.replace(/\\([*_[\]])/g, "$1")
				.trim(),
		)
		.filter(Boolean)
}

/** A `_Verify:_` value, without code marks around the whole line. */
export function specVerifyCommand(value: string): string {
	const trimmed = value.trim()
	return /^`[^`]+`$/.test(trimmed) ? trimmed.slice(1, -1).trim() : trimmed
}

/**
 * The folder a `node --test` in `command` hands node, or undefined. Node 21
 * and later read `node --test`'s arguments as test files or glob patterns,
 * and a folder fails with "Cannot find module …\tests" (Node 20 walked it).
 * Both of a depth test's small apps were verified with `node --test tests/`
 * on Node 24: one agent ran the failing line 30 times, the other made it pass
 * only by adding a `tests/index.js` (2026-10-31, H8). A folder is an argument
 * that ends in a slash, or whose last segment has no extension; a file, a
 * pattern (`*`, `?`, `[`, `{`) and an option are not. Each sub-command of
 * a chain is read on its own.
 */
export function nodeTestFolder(command: string): string | undefined {
	for (const part of command.split(/&&|\|\||;|\|/)) {
		const words: string[] = part.trim().match(/"[^"]*"|'[^']*'|\S+/g) ?? []
		if (words[0] !== "node" || !words.includes("--test")) continue
		for (const word of words.slice(1)) {
			if (word.startsWith("-") || word.startsWith("'") || word.startsWith('"')) continue
			if (/[*?[{]/.test(word)) continue
			if (word.endsWith("/") || word.endsWith("\\")) return word
			const last = word.split(/[\\/]/).at(-1) ?? ""
			if (last && !last.includes(".")) return word
		}
	}
	return undefined
}

/** SPEC113's and GF117's words: why `node --test <folder>` fails, and what to write instead. */
export const nodeTestFolderFix = (folder: string) =>
	`hands node the folder \`${folder}\`: on Node 21 and later \`node --test\` takes test files or glob patterns, and a folder fails with "Cannot find module" on every try. Write \`node --test\` alone, which runs the test files it finds by their names (\`*.test.js\` and the like), or a pattern in quotes, such as \`node --test "${withoutEnd(folder, "\\/")}/**/*.test.js"\`.`

export function parseTasks(text: string): SpecTasksFile {
	const lines = specLines(text)
	const tasks: SpecTask[] = []
	const diagnostics: SpecDiagnostic[] = []
	const seen = new Map<string, number>()
	const stack: SpecTask[] = []
	let title: string | undefined
	let hasDepends = false

	const close = (task: SpecTask, endLine: number) => {
		task.endLine = Math.max(task.line, endLine)
	}
	const popWhile = (keep: (task: SpecTask) => boolean, endLine: number) => {
		while (stack.length && !keep(stack[stack.length - 1]!)) close(stack.pop()!, endLine)
	}

	for (const line of lines) {
		const heading = headingOf(line)
		if (heading) {
			popWhile(() => false, line.number - 1)
			if (heading.level === 1 && title === undefined) title = heading.text
			continue
		}
		if (line.fenced || !line.text.trim()) continue
		const indent = indentOf(line.text)

		const task = TASK_LINE.exec(line.text)
		if (task && task[5]!.split(".").length <= MAX_DEPTH) {
			popWhile((open) => open.indent < indent, line.number - 1)
			const parent = stack[stack.length - 1]
			const id = task[5]!
			const entry: SpecTask = {
				id,
				title: (task[6] ?? "").trim(),
				state: STATE_OF_CHAR[task[3]!]!,
				// A sub-task of an optional task is optional too (as tasks-md.ts reads it)
				optional: task[4] === "*" || parent?.optional === true,
				line: line.number,
				endLine: line.number,
				indent,
				parentId: parent?.id,
				children: [],
				leaf: true,
				details: [],
				requirements: [],
				depends: [],
				files: [],
				verify: [],
				meta: {},
				metaLines: [],
			}
			if (parent) {
				parent.children.push(id)
				parent.leaf = false
			}
			tasks.push(entry)
			stack.push(entry)
			const first = seen.get(id)
			if (first === undefined) seen.set(id, line.number)
			else {
				diagnostics.push({
					code: "SPEC101",
					severity: "error",
					line: line.number,
					message: `Task ${id} is defined twice (first at line ${first}). IDs are what is written: renumber explicitly and update every _Depends:_ that names it.`,
				})
			}
			continue
		}

		if (CHECKBOX_LIKE.test(line.text)) {
			diagnostics.push({
				code: "SPEC107",
				severity: "error",
				line: line.number,
				message: malformedTaskMessage(line),
			})
			continue
		}

		// Detail and meta lines belong to the innermost open task they are indented under.
		popWhile((open) => open.indent < indent, line.number - 1)
		const owner = stack[stack.length - 1]
		if (!owner) continue
		const meta = META_LINE.exec(line.text)
		if (meta) {
			const key = meta[1]!.trim()
			const value = meta[2]!.trim()
			owner.metaLines.push({ key, value, line: line.number })
			switch (knownKey(key)) {
				case "requirements":
					owner.requirements.push(...specIdList(value))
					break
				case "depends":
					hasDepends = true
					owner.depends.push(...specIdList(value))
					break
				case "files":
					owner.files.push(...fileList(value))
					break
				case "verify": {
					const command = specVerifyCommand(value)
					if (command) owner.verify.push(command)
					break
				}
				case "mode":
					owner.mode = value.replace(/^`|`$/g, "").trim() || undefined
					break
				case "branch":
					owner.branch = value.replace(/^`|`$/g, "").trim() || undefined
					break
				default:
					;(owner.meta[key] ??= []).push(value)
			}
			continue
		}
		owner.details.push(line.text.replace(DETAIL_BULLET, "").trim())
	}
	popWhile(() => false, lines.length)
	// A block ends at its last non-blank line.
	for (const entry of tasks) {
		while (entry.endLine > entry.line && !lines[entry.endLine - 1]!.text.trim()) entry.endLine--
	}
	return { kind: "tasks", title, tasks, hasDepends, diagnostics }
}

function malformedTaskMessage(line: SpecLine): string {
	const state = /\[([^\]\n]{0,3})\]/.exec(line.text)?.[1]
	if (state !== undefined && !/^[ xX-]$/.test(state)) {
		return `"[${state}]" is not a task state. Use [ ] (pending), [-] (in progress) or [x] (done).`
	}
	const id = /\]\*?[ \t]+(\S+)/.exec(line.text)?.[1]?.replace(/\.$/, "")
	if (id && /^\d+(\.\d+)*$/.test(id)) {
		return `Task ID ${id} is nested more than ${MAX_DEPTH} levels deep. Use at most three numbers, such as 2.1.3.`
	}
	return 'A task line is "- [ ] <id>. <title>", with an ID such as 2 or 2.1.'
}

/** The value(s) of a `_Key:_` line on a task, known keys included, matching the key without regard to case. */
export function specTaskMeta(task: SpecTask, key: string): string[] {
	const wanted = key.trim().toLowerCase()
	return task.metaLines.filter((meta) => meta.key.trim().toLowerCase() === wanted).map((meta) => meta.value)
}

/** The character `[ ]` holds for a state. */
export function specTaskStateChar(state: SpecTaskState): string {
	return CHAR_OF_STATE[state]
}

export function specTaskById(tasks: readonly SpecTask[], id: string): SpecTask | undefined {
	return tasks.find((task) => task.id === id)
}

/** A task's leaves: itself when it is a leaf, otherwise every leaf below it, in document order. */
export function specTaskLeaves(tasks: readonly SpecTask[], id: string): SpecTask[] {
	const byId = new Map(tasks.map((task) => [task.id, task]))
	const out: SpecTask[] = []
	const visit = (taskId: string, depth: number) => {
		const task = byId.get(taskId)
		if (!task || depth > MAX_DEPTH + 1) return
		if (task.leaf) out.push(task)
		else for (const child of task.children) visit(child, depth + 1)
	}
	visit(id, 0)
	return out
}

/**
 * A parent's state from its leaves: done when every required leaf is done
 * (every leaf, when all are optional), in progress when any leaf is, otherwise
 * pending. A leaf's own state is returned unchanged.
 */
export function specParentState(
	tasks: readonly SpecTask[],
	id: string,
	override?: ReadonlyMap<string, SpecTaskState>,
): SpecTaskState | undefined {
	const task = specTaskById(tasks, id)
	if (!task) return undefined
	const stateOf = (leaf: SpecTask) => override?.get(leaf.id) ?? leaf.state
	if (task.leaf) return stateOf(task)
	const leaves = specTaskLeaves(tasks, id)
	if (leaves.some((leaf) => stateOf(leaf) === "in_progress")) return "in_progress"
	const required = leaves.filter((leaf) => !leaf.optional)
	const counted = required.length ? required : leaves
	return counted.length && counted.every((leaf) => stateOf(leaf) === "done") ? "done" : "pending"
}

// ─────────────────────────────────────────────────────────────────────────────
// Host-written status: the only edits the host ever makes to tasks.md
// ─────────────────────────────────────────────────────────────────────────────

/** One exact replacement in a text: `[offset, offset + length)` becomes `text`. */
export interface SpecTextEdit {
	offset: number
	length: number
	text: string
}

/** A task line found by ID, outside fenced code. */
function findTaskLine(lines: SpecLine[], id: string): { line: SpecLine; stateOffset: number } | undefined {
	for (const line of lines) {
		if (line.fenced) continue
		const match = TASK_LINE.exec(line.text)
		if (!match || match[5] !== id) continue
		const open = line.text.indexOf("[", match[1]!.length + match[2]!.length)
		return { line, stateOffset: line.start + open + 1 }
	}
	return undefined
}

/** The edit that sets a task's state character, or undefined when there is no such task line. */
export function specTaskStateEdit(text: string, id: string, state: SpecTaskState): SpecTextEdit | undefined {
	const found = findTaskLine(specLines(text), id)
	if (!found) return undefined
	const current = text[found.stateOffset]!
	const wanted = CHAR_OF_STATE[state]
	// `[X]` already means done: leave the author's capital alone.
	if (STATE_OF_CHAR[current] === state) return { offset: found.stateOffset, length: 1, text: current }
	return { offset: found.stateOffset, length: 1, text: wanted }
}

/** A `_Key: value_` line the host writes under a task (`_Issue: #12_`, #397). */
export interface SpecTaskMetaUpdate {
	id: string
	/** As it is written on a new line; an existing line of the same key keeps its own spelling. */
	key: string
	value: string
}

const META_KEY = /^[A-Za-z][A-Za-z0-9 -]{0,39}$/

/** Whether a line's key is this key: a known key by any of its names, any other key without regard to case. */
function sameMetaKey(written: string, key: string): boolean {
	const known = knownKey(key)
	if (known) return knownKey(written) === known
	const normal = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ")
	return normal(written) === normal(key)
}

/**
 * The edit that writes a task's `_<key>: <value>_` line: the value of the
 * task's own line of that key replaced (its first, when it has several), or a
 * new line after the task's own meta and detail lines (before its first
 * child), indented like them and ending like the task line does. A child's
 * line of the same key is not the task's. Undefined when no task has that ID.
 * Line breaks, underscores and backticks are dropped from the value: they
 * would end the line or its emphasis.
 */
export function specTaskMetaEdit(text: string, id: string, key: string, value: string): SpecTextEdit | undefined {
	if (!META_KEY.test(key)) throw new Error(`"${key}" is not a tasks.md meta key`)
	const parsed = parseTasks(text)
	const task = parsed.tasks.find((entry) => entry.id === id)
	if (!task) return undefined
	const lines = specLines(text)
	const clean = value.replace(/[\r\n_`]/g, "").trim()
	const existing = task.metaLines.find((meta) => sameMetaKey(meta.key, key))
	if (existing) {
		const line = lines[existing.line - 1]!
		const match = /^([ \t]*(?:[-*+][ \t]+)?_[^:]*:[ \t]*)(?![ \t])(|.*?(?![ \t]).)([ \t]*_[ \t]*)$/.exec(line.text)
		if (!match) return undefined
		const offset = line.start + match[1]!.length
		return { offset, length: match[2]!.length, text: clean }
	}
	const taskLine = lines[task.line - 1]!
	// The task's own block ends where its first child starts.
	const firstChild = task.children.length ? parsed.tasks.find((entry) => entry.id === task.children[0]) : undefined
	let last = task.line
	const ownEnd = firstChild ? firstChild.line - 1 : task.endLine
	for (let number = task.line + 1; number <= ownEnd; number++) {
		if (lines[number - 1]!.text.trim()) last = number
	}
	const metaIndent = task.metaLines[0] ? leadingWhitespace(lines[task.metaLines[0].line - 1]!.text) : undefined
	const indent = metaIndent ?? `${leadingWhitespace(taskLine.text)}  `
	const eol = taskLine.eol || lines.find((line) => line.eol)?.eol || "\n"
	const after = lines[last - 1]!
	const newLine = `${indent}- _${key.trim()}: ${clean}_`
	// Insert after the last line of the task's own block; at the end of a file without a final newline, add one first.
	if (after.eol) return { offset: after.end + after.eol.length, length: 0, text: `${newLine}${after.eol}` }
	return { offset: after.end, length: 0, text: `${eol}${newLine}` }
}

/** The edit that writes a task's `_Branch: <branch>_` line (see `specTaskMetaEdit`). */
export function specTaskBranchEdit(text: string, id: string, branch: string): SpecTextEdit | undefined {
	return specTaskMetaEdit(text, id, "Branch", branch)
}

/**
 * The edits for a set of meta lines, against `text` as it is: edits that
 * would not change a byte are left out, a later update of the same task and
 * key wins, and new lines inserted at one place keep the order they were
 * given in. IDs that name no task line are returned in `missing`.
 */
export function specTaskMetaEdits(
	text: string,
	updates: readonly SpecTaskMetaUpdate[],
): { edits: SpecTextEdit[]; missing: string[] } {
	const wanted = new Map<string, SpecTaskMetaUpdate>()
	for (const update of updates) {
		const name = knownKey(update.key) ?? update.key.trim().toLowerCase().replace(/\s+/g, " ")
		wanted.set(`${update.id}\n${name}`, update)
	}
	const edits: SpecTextEdit[] = []
	const missing: string[] = []
	for (const update of wanted.values()) {
		const edit = specTaskMetaEdit(text, update.id, update.key, update.value)
		if (!edit) {
			if (!missing.includes(update.id)) missing.push(update.id)
			continue
		}
		if (text.slice(edit.offset, edit.offset + edit.length) === edit.text) continue
		// New lines at one place become one insert, in the order given; each carries its own line break.
		const before = edit.length === 0 && edits.find((other) => other.length === 0 && other.offset === edit.offset)
		if (before) before.text += edit.text
		else edits.push(edit)
	}
	return { edits, missing }
}

function leadingWhitespace(text: string): string {
	return /^[ \t]*/.exec(text)![0]
}

/** Apply non-overlapping edits. */
export function applySpecTextEdits(text: string, edits: readonly SpecTextEdit[]): string {
	let out = text
	for (const edit of [...edits].sort((a, b) => b.offset - a.offset)) {
		out = out.slice(0, edit.offset) + edit.text + out.slice(edit.offset + edit.length)
	}
	return out
}

/**
 * Set one task's state character and nothing else; the line endings, the
 * rest of the line and every other line keep their bytes. Undefined when no
 * task line has that ID.
 */
export function setTaskStateInText(text: string, id: string, state: SpecTaskState): string | undefined {
	const edit = specTaskStateEdit(text, id, state)
	return edit ? applySpecTextEdits(text, [edit]) : undefined
}

/** Write (or replace) a task's `_Branch:_` line. Undefined when no task line has that ID. */
export function setTaskBranchInText(text: string, id: string, branch: string): string | undefined {
	return setTaskMetaInText(text, id, "Branch", branch)
}

/** Write (or replace) a task's `_<key>:_` line. Undefined when no task line has that ID. */
export function setTaskMetaInText(text: string, id: string, key: string, value: string): string | undefined {
	const edit = specTaskMetaEdit(text, id, key, value)
	return edit ? applySpecTextEdits(text, [edit]) : undefined
}

/**
 * tasks.md as it reads without the host's status: every task's state written
 * as `[ ]`, every `_Branch:_` line left out, and CRLF read as LF. Two texts
 * that are equal this way differ only in what the host writes, so a run can
 * start from a commit whose tasks.md has older checkboxes (Run all refuses
 * other uncommitted changes to a spec).
 */
export function specTaskTextWithoutStatus(text: string): string {
	const out: string[] = []
	for (const line of specLines(text)) {
		if (!line.fenced) {
			const meta = META_LINE.exec(line.text)
			if (meta && knownKey(meta[1]!) === "branch") continue
			const task = TASK_LINE.exec(line.text)
			if (task) {
				const open = line.text.indexOf("[", task[1]!.length + task[2]!.length)
				out.push(`${line.text.slice(0, open + 1)} ${line.text.slice(open + 2)}`)
				continue
			}
		}
		out.push(line.text)
	}
	return out.join("\n")
}

/** A status the host records for a leaf. */
export interface SpecTaskStatusUpdate {
	id: string
	state: SpecTaskState
	/** Written as `_Branch:_` with a `done` state. */
	branch?: string
	/**
	 * Written only over a box in this state: a line that has moved on since
	 * (ticked by hand, Mark done, another run) keeps what it has. A run a
	 * reload interrupted puts back only the `[-]` it left.
	 */
	onlyFrom?: SpecTaskState
}

/**
 * The edits for a set of leaf updates: each leaf's state character, its
 * `_Branch:_` line, and the state of every parent above a changed leaf,
 * recomputed. Edits that would not change a byte are left out, and so is an
 * update whose `onlyFrom` is not the leaf's state in `text`. IDs that name no
 * task line are returned in `missing` (the caller logs and skips them).
 */
export function specTaskStatusEdits(
	text: string,
	updates: readonly SpecTaskStatusUpdate[],
): { edits: SpecTextEdit[]; missing: string[] } {
	const parsed = parseTasks(text)
	const byId = new Map(parsed.tasks.map((task) => [task.id, task]))
	const edits: SpecTextEdit[] = []
	const missing: string[] = []
	const states = new Map<string, SpecTaskState>()
	const parents = new Set<string>()
	for (const update of updates) {
		const task = byId.get(update.id)
		if (!task) {
			missing.push(update.id)
			continue
		}
		if (update.onlyFrom !== undefined && task.state !== update.onlyFrom) continue
		states.set(update.id, update.state)
		const edit = specTaskStateEdit(text, update.id, update.state)
		if (edit && text.slice(edit.offset, edit.offset + edit.length) !== edit.text) edits.push(edit)
		if (update.branch && update.state === "done") {
			const branch = specTaskBranchEdit(text, update.id, update.branch)
			if (branch && text.slice(branch.offset, branch.offset + branch.length) !== branch.text) edits.push(branch)
		}
		for (let parent = task.parentId; parent; parent = byId.get(parent)?.parentId) parents.add(parent)
	}
	for (const parent of parents) {
		const state = specParentState(parsed.tasks, parent, states)
		if (!state) continue
		const edit = specTaskStateEdit(text, parent, state)
		if (edit && text.slice(edit.offset, edit.offset + edit.length) !== edit.text) edits.push(edit)
	}
	return { edits, missing }
}
