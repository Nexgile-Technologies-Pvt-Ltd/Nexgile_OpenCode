// npx vitest run src/__tests__/spec-parse.spec.ts

/**
 * The spec grammars (#366 §5.3): requirements.md, bugfix.md, design.md and
 * tasks.md as written, with IDs taken from the text and never from position,
 * and the host's status edits, which change nothing but the state character
 * and the `_Branch:_` line.
 */
import { describe, expect, it } from "bun:test"
import {
	applySpecTextEdits,
	findSpecDesignSection,
	lintSpec,
	parseBugfix,
	parseDesign,
	parseRequirements,
	parseSpec,
	parseTasks,
	setTaskBranchInText,
	setTaskMetaInText,
	setTaskStateInText,
	SPEC_CORRECTNESS_PROPERTIES_HEADING,
	specCriterionIdSchema,
	specMetaSchema,
	specNameSchema,
	specParentState,
	specTaskIdSchema,
	specTaskMeta,
	specTaskMetaEdits,
	specTaskStateSchema,
	specTaskStatusEdits,
	specTaskTextWithoutStatus,
} from "../index.ts"

const REQUIREMENTS = `# Requirements: Shopping cart

## Requirement 1: Add items

**User Story:** As a shopper, I want to add items, so that I can buy them later.

### Acceptance Criteria

1. WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart
2. WHEN the item is out of stock THE SYSTEM SHALL refuse it with a message

## Requirement 2: Totals

**User Story:** As a shopper, I want a total, so that I know what I pay.

### Acceptance Criteria

1. WHEN the cart changes THE SYSTEM SHALL recompute the total
2. WHILE a discount code is applied THE SYSTEM SHALL show the discount
   as a separate line
3. THE SYSTEM SHALL round the total to two decimals
`

describe("requirements.md", () => {
	it("AC-1: `## Requirement 2` with items 1.–3. gives criteria 2.1–2.3 with their text and lines", () => {
		const file = parseRequirements(REQUIREMENTS)
		expect(file.title).toBe("Shopping cart")
		expect(file.requirements.map((r) => [r.id, r.title])).toEqual([
			["1", "Add items"],
			["2", "Totals"],
		])
		const second = file.requirements[1]!
		expect(second.userStory).toBe("As a shopper, I want a total, so that I know what I pay.")
		expect(second.criteria.map((c) => ({ id: c.id, line: c.line, endLine: c.endLine, text: c.text }))).toEqual([
			{ id: "2.1", line: 18, endLine: 18, text: "WHEN the cart changes THE SYSTEM SHALL recompute the total" },
			{
				id: "2.2",
				line: 19,
				endLine: 20,
				text: "WHILE a discount code is applied THE SYSTEM SHALL show the discount as a separate line",
			},
			{ id: "2.3", line: 21, endLine: 21, text: "THE SYSTEM SHALL round the total to two decimals" },
		])
		expect(file.criteria.map((c) => c.id)).toEqual(["1.1", "1.2", "2.1", "2.2", "2.3"])
		expect(file.criteria.every((c) => c.kind === "acceptance")).toBe(true)
		expect(second.line).toBe(12)
		expect(second.endLine).toBe(21)
		expect(file.diagnostics).toEqual([])
	})

	it("AC-1: `### Requirement 2` (Kiro's layout, criteria under ####) parses the same", () => {
		const kiro = `# Requirements Document

## Introduction

A cart.

## Requirements

### Requirement 2

**User Story:** As a shopper, I want a total, so that I know what I pay.

#### Acceptance Criteria

1. WHEN the cart changes THE SYSTEM SHALL recompute the total
2. WHEN a code is applied THE SYSTEM SHALL show the discount
3. THE SYSTEM SHALL round the total to two decimals
`
		const file = parseRequirements(kiro)
		expect(file.requirements.map((r) => r.id)).toEqual(["2"])
		expect(file.criteria.map((c) => [c.id, c.line])).toEqual([
			["2.1", 15],
			["2.2", 16],
			["2.3", 17],
		])
		expect(file.criteria[1]!.text).toBe("WHEN a code is applied THE SYSTEM SHALL show the discount")
	})

	it("reads numbered items only under Acceptance Criteria, and nothing inside fenced code", () => {
		const file = parseRequirements(`## Requirement 1: X

1. Not a criterion: it is above the heading.

### Acceptance Criteria

1. THE SYSTEM SHALL do one thing

\`\`\`
2. THE SYSTEM SHALL not be read from code
\`\`\`
`)
		expect(file.criteria.map((c) => c.id)).toEqual(["1.1"])
	})

	it("AC-2: a requirement inserted above Requirement 2 without renumbering is SPEC101, and nothing is renumbered", () => {
		const inserted = REQUIREMENTS.replace(
			"## Requirement 2: Totals",
			"## Requirement 2: Wishlist\n\n### Acceptance Criteria\n\n1. WHEN a shopper saves an item THE SYSTEM SHALL keep it\n\n## Requirement 2: Totals",
		)
		const file = parseRequirements(inserted)
		expect(file.requirements.map((r) => `${r.id}:${r.title}`)).toEqual(["1:Add items", "2:Wishlist", "2:Totals"])
		// IDs stay as written: two criteria are 2.1, none became 3.x.
		expect(file.criteria.map((c) => c.id)).toEqual(["1.1", "1.2", "2.1", "2.1", "2.2", "2.3"])
		const spec101 = file.diagnostics.filter((d) => d.code === "SPEC101")
		expect(spec101).toHaveLength(1)
		expect(spec101[0]).toMatchObject({ severity: "error", line: 18 })
		expect(spec101[0]!.message).toContain("Requirement 2 is defined twice (first at line 12)")
		const lint = lintSpec(parseSpec("cart", { requirements: inserted }))
		expect(lint.filter((d) => d.code === "SPEC101")).toEqual([
			expect.objectContaining({ file: "requirements", severity: "error", line: 18 }),
		])
	})

	it("reads criteria written with their whole ID (`1.2 WHEN …`), as a model sometimes writes them", () => {
		// The shape a spec writer produced in a live Greenfield run: only the first
		// item was a numbered item, so 1.2–1.3 and all of Requirement 2 used to be
		// wrapped text, and design.md / tasks.md naming them got dozens of errors.
		const file = parseRequirements(`## Requirement 1: Create a note

### Acceptance Criteria

1. WHEN a note is posted, THE SYSTEM SHALL store it.
1.2 WHEN a note has no body, THE SYSTEM SHALL store an empty body.
1.3. IF the title is empty, THEN THE SYSTEM SHALL refuse it
   with status 400.

## Requirement 2: List notes

### Acceptance Criteria

- 2.1 WHEN notes are listed, THE SYSTEM SHALL return them newest first.
**2.2** WHILE no note exists, WHEN notes are listed, THE SYSTEM SHALL return an empty list.
2.3: WHEN a list is filtered by a tag over
   1.5 KB long, THE SYSTEM SHALL refuse it.
`)
		expect(file.criteria.map((c) => [c.id, c.line, c.endLine])).toEqual([
			["1.1", 5, 5],
			["1.2", 6, 6],
			["1.3", 7, 8],
			["2.1", 14, 14],
			["2.2", 15, 15],
			["2.3", 16, 17],
		])
		expect(file.criteria[2]!.text).toBe("IF the title is empty, THEN THE SYSTEM SHALL refuse it with status 400.")
		expect(file.criteria[5]!.text).toBe("WHEN a list is filtered by a tag over 1.5 KB long, THE SYSTEM SHALL refuse it.")
		expect(file.requirements[1]!.criteria.map((c) => c.id)).toEqual(["2.1", "2.2", "2.3"])
		expect(file.diagnostics).toEqual([])
		const lint = lintSpec(
			parseSpec("notes", {
				requirements: `## Requirement 1: X\n### Acceptance Criteria\n1.1 THE SYSTEM SHALL a\n1.2 THE SYSTEM SHALL b\n`,
				tasks: "- [ ] 1. Do it\n  - _Requirements: 1.1, 1.2_\n",
			}),
		)
		expect(lint.filter((d) => d.code === "SPEC102")).toEqual([])
	})

	it("SPEC112: another requirement's ID is not read, and says so", () => {
		const file = parseRequirements(
			"## Requirement 2: X\n### Acceptance Criteria\n1. THE SYSTEM SHALL a\n3.2 THE SYSTEM SHALL b\n",
		)
		expect(file.criteria.map((c) => [c.id, c.text])).toEqual([["2.1", "THE SYSTEM SHALL a"]])
		expect(file.diagnostics).toEqual([
			expect.objectContaining({
				code: "SPEC112",
				severity: "error",
				line: 4,
				message: expect.stringContaining("numbered 3.2 under Requirement 2"),
			}),
		])
	})

	it("SPEC112: Acceptance Criteria with text but no item it can read", () => {
		const text = `## Requirement 1: X

### Acceptance Criteria

- WHEN a shopper adds an item THE SYSTEM SHALL show it in the cart
- WHEN the item is out of stock THE SYSTEM SHALL refuse it

## Requirement 2: Y

### Acceptance Criteria

1. THE SYSTEM SHALL do one thing

## Requirement 3: Z
`
		const file = parseRequirements(text)
		expect(file.criteria.map((c) => c.id)).toEqual(["2.1"])
		expect(file.diagnostics).toEqual([
			expect.objectContaining({
				code: "SPEC112",
				severity: "error",
				line: 5,
				message: expect.stringContaining("Requirement 1 has Acceptance Criteria, but none is a numbered item"),
			}),
		])
		// Requirement 3 has no Acceptance Criteria section at all: not this check's business.
		// The finding reaches the linter, which is what Greenfield's checks read.
		const lint = lintSpec(parseSpec("cart", { requirements: text }))
		expect(lint.filter((d) => d.code === "SPEC112")).toEqual([
			expect.objectContaining({ file: "requirements", severity: "error", line: 5 }),
		])
	})

	it("SPEC101 also names a criterion numbered twice inside one requirement", () => {
		const file = parseRequirements(
			"## Requirement 1: X\n### Acceptance Criteria\n1. THE SYSTEM SHALL a\n1. THE SYSTEM SHALL b\n",
		)
		expect(file.diagnostics).toEqual([
			expect.objectContaining({ code: "SPEC101", line: 4, message: expect.stringContaining("Criterion 1.1") }),
		])
	})
})

describe("bugfix.md", () => {
	const BUGFIX = `# Bugfix: Saving O'Brien returns 500

## Current Behavior
- C1: WHEN a name contains an apostrophe THEN THE SYSTEM returns HTTP 500

## Expected Behavior
- E1: WHEN a name contains an apostrophe THEN THE SYSTEM SHALL save it

## Unchanged Behavior
- U1: WHEN a name has no apostrophe THEN THE SYSTEM SHALL CONTINUE TO save it
- U2: WHEN a name is empty THEN THE SYSTEM SHALL refuse it
`

	it("AC-3: C1, E1, U1 and U2 are four criteria with those IDs and kinds", () => {
		const file = parseBugfix(BUGFIX)
		expect(file.title).toBe("Saving O'Brien returns 500")
		expect(file.criteria.map((c) => [c.id, c.kind, c.line])).toEqual([
			["C1", "current", 4],
			["E1", "expected", 7],
			["U1", "unchanged", 10],
			["U2", "unchanged", 11],
		])
		expect(file.diagnostics).toEqual([])
	})

	it("AC-3: a U item lacking SHALL CONTINUE TO gets a warning", () => {
		const lint = lintSpec(parseSpec("login-500", { bugfix: BUGFIX }))
		expect(lint).toEqual([
			expect.objectContaining({ code: "EARS006", file: "bugfix", severity: "warning", line: 11 }),
		])
		expect(parseSpec("login-500", { bugfix: BUGFIX }).type).toBe("bugfix")
	})

	it("maps Kiro-style plain numbered items to C/E/U by their number, with a warning", () => {
		const file = parseBugfix(
			"## Current Behavior\n1. WHEN x THEN THE SYSTEM fails\n## Expected Behavior\n1. WHEN x THEN THE SYSTEM SHALL work\n2. WHEN y THEN THE SYSTEM SHALL log it\n",
		)
		expect(file.criteria.map((c) => c.id)).toEqual(["C1", "E1", "E2"])
		expect(file.diagnostics.map((d) => [d.code, d.line])).toEqual([
			["SPEC109", 2],
			["SPEC109", 4],
			["SPEC109", 5],
		])
	})

	it("keeps an ID written under the wrong heading, and says so", () => {
		const file = parseBugfix("## Expected Behavior\n- U1: WHEN x THEN THE SYSTEM SHALL CONTINUE TO work\n")
		expect(file.criteria[0]).toMatchObject({ id: "U1", kind: "unchanged" })
		expect(file.diagnostics[0]).toMatchObject({ code: "SPEC109", line: 2 })
	})
})

describe("design.md", () => {
	it("returns headings with their sections' line ranges; Correctness Properties is findable", () => {
		const design = parseDesign(`# Design: Cart

## Overview
Text.

## Architecture
### Components
Parts.

\`\`\`mermaid
# not a heading
\`\`\`

## ${SPEC_CORRECTNESS_PROPERTIES_HEADING}
P1. Totals never go negative.
`)
		expect(design.title).toBe("Cart")
		expect(design.headings.map((h) => [h.level, h.text, h.line, h.endLine])).toEqual([
			[1, "Design: Cart", 1, 16],
			[2, "Overview", 3, 5],
			[2, "Architecture", 6, 13],
			[3, "Components", 7, 13],
			[2, "Correctness Properties", 14, 16],
		])
		expect(findSpecDesignSection(design, "correctness properties", 2)?.line).toBe(14)
		expect(findSpecDesignSection(design, "Missing")).toBeUndefined()
	})
})

const TASKS = `# Tasks: Shopping cart

- [x] 1. Cart model
  - [x] 1.1 Add the cart type
    - _Requirements: 1.1_
    - _Files: src/cart/types.ts_
    - _Verify: pnpm test -- cart-types_
  - [-] 1.2 Add and remove items
    - Keep the order the shopper added them in.
    - _Requirements: 1.1, 1.2_
    - _Depends: 1.1_
    - _Files: src/cart/**, src/cart/index.ts_
    - _Verify: pnpm test -- cart_
    - _Mode: code_
    - _Properties: P1, P2_
- [ ] 2. Totals
  - _Depends: 1_
  - [ ] 2.1 Recompute the total
    - _Requirements: 2.1, 2.3_
    - _Files: src/cart/total.ts_
    - _Verify: pnpm test -- total_
    - _Branch: nexgile/batch-1a2b3c4d/03-total_
  - [ ]* 2.2 Property tests for totals
    - _Requirements: 2.3_
    - _Files: src/cart/__tests__/**_
    - _Verify: pnpm test -- total.property_
`

describe("tasks.md", () => {
	it("AC-5: states, the * marker, IDs, the leaf/parent tree, known meta lines and an unknown _Properties:_ line", () => {
		const file = parseTasks(TASKS)
		expect(file.title).toBe("Tasks: Shopping cart")
		expect(file.diagnostics).toEqual([])
		expect(file.hasDepends).toBe(true)
		expect(
			file.tasks.map((t) => ({
				id: t.id,
				state: t.state,
				optional: t.optional,
				leaf: t.leaf,
				parentId: t.parentId,
				children: t.children,
				line: t.line,
				endLine: t.endLine,
			})),
		).toEqual([
			{
				id: "1",
				state: "done",
				optional: false,
				leaf: false,
				parentId: undefined,
				children: ["1.1", "1.2"],
				line: 3,
				endLine: 15,
			},
			{ id: "1.1", state: "done", optional: false, leaf: true, parentId: "1", children: [], line: 4, endLine: 7 },
			{
				id: "1.2",
				state: "in_progress",
				optional: false,
				leaf: true,
				parentId: "1",
				children: [],
				line: 8,
				endLine: 15,
			},
			{
				id: "2",
				state: "pending",
				optional: false,
				leaf: false,
				parentId: undefined,
				children: ["2.1", "2.2"],
				line: 16,
				endLine: 26,
			},
			{
				id: "2.1",
				state: "pending",
				optional: false,
				leaf: true,
				parentId: "2",
				children: [],
				line: 18,
				endLine: 22,
			},
			{
				id: "2.2",
				state: "pending",
				optional: true,
				leaf: true,
				parentId: "2",
				children: [],
				line: 23,
				endLine: 26,
			},
		])
		const task = file.tasks[2]!
		expect(task.title).toBe("Add and remove items")
		expect(task.details).toEqual(["Keep the order the shopper added them in."])
		expect(task.requirements).toEqual(["1.1", "1.2"])
		expect(task.depends).toEqual(["1.1"])
		expect(task.files).toEqual(["src/cart/**", "src/cart/index.ts"])
		expect(task.verify).toEqual(["pnpm test -- cart"])
		expect(task.mode).toBe("code")
		expect(task.meta).toEqual({ Properties: ["P1, P2"] })
		expect(specTaskMeta(task, "properties")).toEqual(["P1, P2"])
		expect(task.metaLines.map((m) => [m.key, m.line])).toEqual([
			["Requirements", 10],
			["Depends", 11],
			["Files", 12],
			["Verify", 13],
			["Mode", 14],
			["Properties", 15],
		])
		expect(file.tasks[1]!.depends).toEqual([])
		expect(file.tasks[3]!.depends).toEqual(["1"])
		expect(file.tasks[4]!.branch).toBe("nexgile/batch-1a2b3c4d/03-total")
	})

	it("AC-5: `- [?] 3.` is SPEC107, as is an ID nested four levels deep", () => {
		const file = parseTasks(`${TASKS}- [?] 3. Unknown state\n- [ ] 3.1.2.4 Too deep\n- [ ] Untitled\n`)
		expect(file.tasks.map((t) => t.id)).not.toContain("3")
		expect(file.diagnostics.map((d) => [d.code, d.severity, d.line])).toEqual([
			["SPEC107", "error", 27],
			["SPEC107", "error", 28],
			["SPEC107", "error", 29],
		])
		expect(file.diagnostics[0]!.message).toContain('"[?]" is not a task state')
		expect(file.diagnostics[1]!.message).toContain("more than 3 levels")
	})

	it("reads Kiro's subtask form, escaped globs and code-marked values, and ignores links and fenced code", () => {
		const file = parseTasks(`- [ ] 1 First
  - See [PR](https://example.com/1) for context
  - _Files: \`src/a.ts\`, src/b/\\*\\*_
  - _Verify: \`pnpm test\`_

\`\`\`
- [?] 9. inside code
\`\`\`
`)
		expect(file.diagnostics).toEqual([])
		expect(file.tasks).toHaveLength(1)
		expect(file.tasks[0]!.files).toEqual(["src/a.ts", "src/b/**"])
		expect(file.tasks[0]!.verify).toEqual(["pnpm test"])
		expect(file.tasks[0]!.details).toEqual(["See [PR](https://example.com/1) for context"])
		expect(file.hasDepends).toBe(false)
	})

	it("SPEC101 names a task ID written twice", () => {
		const file = parseTasks("- [ ] 1. A\n- [ ] 1. B\n")
		expect(file.diagnostics).toEqual([expect.objectContaining({ code: "SPEC101", line: 2 })])
	})

	it("computes a parent's state from its leaves", () => {
		const tasks = parseTasks(TASKS).tasks
		// 1.2 is in progress, so 1 is too, whatever 1's own box says.
		expect(specParentState(tasks, "1")).toBe("in_progress")
		// 2's only required leaf (2.1) is pending.
		expect(specParentState(tasks, "2")).toBe("pending")
		expect(specParentState(tasks, "2", new Map([["2.1", "done"]]))).toBe("done")
		expect(specParentState(tasks, "1.1")).toBe("done")
	})
})

describe("host-written status", () => {
	it("setTaskStateInText changes exactly one character, CRLF kept", () => {
		const crlf = TASKS.replace(/\n/g, "\r\n")
		const next = setTaskStateInText(crlf, "2.1", "in_progress")!
		expect(next.length).toBe(crlf.length)
		const diff = [...next].flatMap((char, i) => (char === crlf[i] ? [] : [i]))
		expect(diff).toHaveLength(1)
		expect(next.split("\r\n")[17]).toBe("  - [-] 2.1 Recompute the total")
		expect(next.match(/\r\n/g)!.length).toBe(crlf.match(/\r\n/g)!.length)
		// And back again, byte for byte.
		expect(setTaskStateInText(next, "2.1", "pending")).toBe(crlf)
	})

	it("keeps an author's [X] when it already means done", () => {
		const text = "- [X] 1. Done\n"
		expect(setTaskStateInText(text, "1", "done")).toBe(text)
		expect(setTaskStateInText(text, "1", "pending")).toBe("- [ ] 1. Done\n")
	})

	it("returns undefined for an ID no task line has", () => {
		expect(setTaskStateInText(TASKS, "9.9", "done")).toBeUndefined()
		expect(setTaskBranchInText(TASKS, "9.9", "b")).toBeUndefined()
	})

	it("writes a _Branch:_ line after the task's own lines, or replaces the one there", () => {
		const added = setTaskBranchInText(TASKS, "1.2", "nexgile/batch-1a2b3c4d/02-items")!
		expect(added.split("\n").slice(14, 17)).toEqual([
			"    - _Properties: P1, P2_",
			"    - _Branch: nexgile/batch-1a2b3c4d/02-items_",
			"- [ ] 2. Totals",
		])
		const replaced = setTaskBranchInText(TASKS, "2.1", "nexgile/batch-ffffffff/01-total")!
		expect(replaced).toBe(TASKS.replace("nexgile/batch-1a2b3c4d/03-total", "nexgile/batch-ffffffff/01-total"))
		// A parent's branch line goes before its first child.
		const parent = setTaskBranchInText(TASKS, "2", "b")!
		expect(parent.split("\n").slice(16, 19)).toEqual([
			"  - _Depends: 1_",
			"  - _Branch: b_",
			"  - [ ] 2.1 Recompute the total",
		])
	})

	it("AC-19: status edits for a completed and a failed leaf touch only state characters and one _Branch:_ line, CRLF included", () => {
		const crlf = TASKS.replace(/\n/g, "\r\n").replace("[-] 1.2", "[ ] 1.2").replace("[x] 1. Cart", "[ ] 1. Cart")
		const running = applySpecTextEdits(
			crlf,
			specTaskStatusEdits(crlf, [
				{ id: "1.2", state: "in_progress" },
				{ id: "2.1", state: "in_progress" },
			]).edits,
		)
		expect(running).toContain("  - [-] 1.2 Add and remove items\r\n")
		expect(running).toContain("- [-] 1. Cart model\r\n")
		const { edits, missing } = specTaskStatusEdits(running, [
			{ id: "1.2", state: "done", branch: "nexgile/batch-1a2b3c4d/02-items" },
			{ id: "2.1", state: "pending" },
			{ id: "7.7", state: "done" },
		])
		expect(missing).toEqual(["7.7"])
		const after = applySpecTextEdits(running, edits)
		const expected = crlf
			.replace("- [ ] 1. Cart model", "- [x] 1. Cart model")
			.replace("[ ] 1.2 Add", "[x] 1.2 Add")
			.replace(
				"    - _Properties: P1, P2_\r\n",
				"    - _Properties: P1, P2_\r\n    - _Branch: nexgile/batch-1a2b3c4d/02-items_\r\n",
			)
		expect(after).toBe(expected)
		expect(after.replace(/\r\n/g, "")).not.toContain("\n")
	})

	// #366 review, F2: a run a reload interrupted put its leaf back to [ ] at
	// every window start, over whatever the line had become since.
	it("writes an update with onlyFrom only over a box in that state, and leaves the parents of one it skips alone", () => {
		const interrupted = { id: "1.2", state: "pending" as const, onlyFrom: "in_progress" as const }
		// Still [-]: back to [ ].
		expect(applySpecTextEdits(TASKS, specTaskStatusEdits(TASKS, [interrupted]).edits)).toContain(
			"  - [ ] 1.2 Add and remove items\n",
		)

		// Ticked since — by hand, Mark done, a newer run: nothing is written, not even the parent's
		// box, which a written leaf would have recomputed.
		const ticked = TASKS.replace("[-] 1.2", "[x] 1.2").replace("[x] 1. Cart", "[-] 1. Cart")
		expect(specTaskStatusEdits(ticked, [interrupted])).toEqual({ edits: [], missing: [] })
		expect(specTaskStatusEdits(ticked.replace("[x] 1.2", "[ ] 1.2"), [interrupted]).edits).toEqual([])

		// Without it, any box is written.
		expect(
			applySpecTextEdits(ticked, specTaskStatusEdits(ticked, [{ id: "1.2", state: "pending" }]).edits),
		).toContain("  - [ ] 1.2 Add and remove items\n")
	})

	it("adds a final newline in the file's own style when the last task has none", () => {
		expect(setTaskBranchInText("- [ ] 1. Only\r\n  - _Files: a_", "1", "b")).toBe(
			"- [ ] 1. Only\r\n  - _Files: a_\r\n  - _Branch: b_",
		)
	})

	it("reads tasks.md without the host's status, so status-only changes compare equal", () => {
		const committed = TASKS.replace("[-] 1.2", "[ ] 1.2")
		const run = applySpecTextEdits(
			committed,
			specTaskStatusEdits(committed, [{ id: "1.2", state: "done", branch: "nexgile/batch-1a2b3c4d/02-items" }])
				.edits,
		)
		expect(run).not.toBe(committed)
		expect(specTaskTextWithoutStatus(run)).toBe(specTaskTextWithoutStatus(committed))
		// A checkout with CRLF line endings reads the same.
		expect(specTaskTextWithoutStatus(run.replace(/\n/g, "\r\n"))).toBe(specTaskTextWithoutStatus(committed))
		// Any other change still shows: a title, a meta line, an added task.
		expect(specTaskTextWithoutStatus(run.replace("Add and remove items", "Add items"))).not.toBe(
			specTaskTextWithoutStatus(committed),
		)
		expect(specTaskTextWithoutStatus(run.replace("_Properties: P1, P2_", "_Properties: P1_"))).not.toBe(
			specTaskTextWithoutStatus(committed),
		)
		expect(specTaskTextWithoutStatus(`${run}\n- [ ] 9. More`)).not.toBe(specTaskTextWithoutStatus(committed))
		// The optional marker is part of the plan, not the status.
		expect(specTaskTextWithoutStatus("- [x]* 1. A\n")).not.toBe(specTaskTextWithoutStatus("- [ ] 1. A\n"))
		expect(specTaskTextWithoutStatus("- [x]* 1. A\n")).toBe(specTaskTextWithoutStatus("- [-]* 1. A\n"))
		// A checkbox inside fenced code is text, not status.
		expect(specTaskTextWithoutStatus("```\n- [x] 1. A\n```\n")).not.toBe(
			specTaskTextWithoutStatus("```\n- [ ] 1. A\n```\n"),
		)
	})
})

// CF-7 (#397): Greenfield writes one `_Issue: #N_` line under each leaf task.
describe("tasks.md meta lines the host writes", () => {
	const ISSUES = [
		{ id: "1.1", key: "Issue", value: "#11" },
		{ id: "1.2", key: "Issue", value: "#12" },
		{ id: "2.1", key: "Issue", value: "#21" },
		{ id: "2.2", key: "Issue", value: "#22" },
	]

	it("writes an _Issue:_ line after each leaf's own lines, CRLF kept, and a second run changes nothing", () => {
		const crlf = TASKS.replace(/\n/g, "\r\n")
		const { edits, missing } = specTaskMetaEdits(crlf, ISSUES)
		expect(missing).toEqual([])
		const after = applySpecTextEdits(crlf, edits)

		expect(after).toBe(
			crlf
				.replace("cart-types_\r\n", "cart-types_\r\n    - _Issue: #11_\r\n")
				.replace("P1, P2_\r\n", "P1, P2_\r\n    - _Issue: #12_\r\n")
				.replace("03-total_\r\n", "03-total_\r\n    - _Issue: #21_\r\n")
				.replace("total.property_\r\n", "total.property_\r\n    - _Issue: #22_\r\n"),
		)
		expect(after.replace(/\r\n/g, "")).not.toContain("\n")
		const tasks = parseTasks(after).tasks
		expect(tasks.filter((task) => task.leaf).map((task) => specTaskMeta(task, "issue"))).toEqual([
			["#11"],
			["#12"],
			["#21"],
			["#22"],
		])
		expect(parseTasks(after).diagnostics).toEqual(parseTasks(crlf).diagnostics)

		expect(specTaskMetaEdits(after, ISSUES)).toEqual({ edits: [], missing: [] })
	})

	it("replaces a task's own _Issue:_ line, whatever its case, rather than adding a second", () => {
		const text = TASKS.replace("total.property_\n", "total.property_\n    - _issue: #5_\n")
		const after = setTaskMetaInText(text, "2.2", "Issue", "#22")!

		expect(after).toBe(text.replace("_issue: #5_", "_issue: #22_"))
		expect(setTaskMetaInText(after, "2.2", "Issue", "#22")).toBe(after)
	})

	it("puts a parent's line before its first child, and never takes a child's line for the parent's", () => {
		const text = setTaskMetaInText(TASKS, "2.1", "Issue", "#21")!
		const after = setTaskMetaInText(text, "2", "Issue", "#2")!

		expect(after.split("\n").slice(15, 19)).toEqual([
			"- [ ] 2. Totals",
			"  - _Depends: 1_",
			"  - _Issue: #2_",
			"  - [ ] 2.1 Recompute the total",
		])
		expect(after).toContain("    - _Issue: #21_\n")
	})

	it("keeps the given order for new lines at one place, and a later update of a key wins", () => {
		const { edits } = specTaskMetaEdits("- [ ] 1. Only\r\n  - _Files: a_", [
			{ id: "1", key: "Issue", value: "#1" },
			{ id: "1", key: "Area", value: "ui" },
			{ id: "1", key: "Issue", value: "#2" },
		])

		expect(edits).toHaveLength(1)
		expect(applySpecTextEdits("- [ ] 1. Only\r\n  - _Files: a_", edits)).toBe(
			"- [ ] 1. Only\r\n  - _Files: a_\r\n  - _Issue: #2_\r\n  - _Area: ui_",
		)
	})

	it("returns the IDs no task line has, and writes the others", () => {
		const { edits, missing } = specTaskMetaEdits(TASKS, [{ id: "9.9", key: "Issue", value: "#9" }, ISSUES[0]!])

		expect(missing).toEqual(["9.9"])
		expect(applySpecTextEdits(TASKS, edits)).toContain("    - _Issue: #11_\n")
		expect(setTaskMetaInText(TASKS, "9.9", "Issue", "#9")).toBeUndefined()
	})

	it("drops what would end the line or its emphasis from the value, and refuses a key the grammar cannot read", () => {
		expect(setTaskMetaInText("- [ ] 1. A\n", "1", "Issue", " #1_`\r\n2 ")).toBe("- [ ] 1. A\n  - _Issue: #12_\n")
		expect(() => setTaskMetaInText("- [ ] 1. A\n", "1", "Issue_x", "#1")).toThrow(/meta key/)
		expect(() => setTaskMetaInText("- [ ] 1. A\n", "1", "", "#1")).toThrow(/meta key/)
	})

	it("is not the host's status: tasks.md with _Issue:_ lines reads differently, so they must be committed", () => {
		const after = applySpecTextEdits(TASKS, specTaskMetaEdits(TASKS, ISSUES).edits)

		expect(specTaskTextWithoutStatus(after)).not.toBe(specTaskTextWithoutStatus(TASKS))
	})
})

describe("schemas", () => {
	it("names, IDs, states and spec.json", () => {
		expect(specNameSchema.safeParse("shopping-cart").success).toBe(true)
		for (const bad of ["Cart", "-cart", "cart_x", "a".repeat(65), "", "../x"]) {
			expect(specNameSchema.safeParse(bad).success, bad).toBe(false)
		}
		for (const id of ["2.3", "C1", "E12", "U2"]) expect(specCriterionIdSchema.safeParse(id).success, id).toBe(true)
		for (const id of ["2", "2.3.1", "X1", "c1", "E"])
			expect(specCriterionIdSchema.safeParse(id).success, id).toBe(false)
		for (const id of ["1", "1.2", "1.2.3"]) expect(specTaskIdSchema.safeParse(id).success, id).toBe(true)
		for (const id of ["1.2.3.4", "1.", "a"]) expect(specTaskIdSchema.safeParse(id).success, id).toBe(false)
		expect(specTaskStateSchema.options).toEqual(["pending", "in_progress", "done"])
		expect(
			specMetaSchema.safeParse({
				version: 1,
				type: "bugfix",
				workflow: "quick",
				createdAt: "2026-10-12T00:00:00Z",
			}).success,
		).toBe(true)
		expect(
			specMetaSchema.safeParse({ version: 2, type: "bugfix", workflow: "quick", createdAt: "x" }).success,
		).toBe(false)
	})
})
