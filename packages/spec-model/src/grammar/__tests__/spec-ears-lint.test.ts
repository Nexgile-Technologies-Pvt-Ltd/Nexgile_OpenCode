// npx vitest run src/__tests__/spec-ears-lint.spec.ts

/**
 * The spec linter (#366 §5.4): the EARS checks on each criterion, and the
 * SPEC1xx checks across a spec's files. Every code has a case that fires and
 * one that does not.
 */
import { describe, expect, it } from "bun:test"
import { holdItem, holdOddityItem, type HeldRule } from "../../hold-behavior.ts"
import { lintEars, lintSpec, parseSpec, type SpecCriterionKind, type SpecFiles } from "../index.ts"

const codes = (text: string, kind: SpecCriterionKind = "acceptance") => lintEars(text, kind).map((f) => f.code)

const requirements = (...criteria: string[]) =>
	`# Requirements: X\n\n## Requirement 1: X\n\n### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join("\n")}\n`

const lint = (files: SpecFiles, workflow?: "quick") => lintSpec(parseSpec("cart", files), { workflow })
const codesOf = (files: SpecFiles, workflow?: "quick") => lint(files, workflow).map((d) => d.code)

describe("a criterion with the English keywords and words of another script", () => {
	it("reads the system and the response in Chinese, Japanese, Korean and Russian", () => {
		expect(codes("WHEN 管理员修改团购券 THEN THE 商城系统 SHALL 保持该团购券的优惠金额不变")).toEqual([])
		expect(codes("IF 订单商品金额低于 100.00 元 THEN 商城系统 SHALL 拒绝该订单")).toEqual([])
		expect(codes("WHEN 注文が確定した THEN THE システム SHALL メールを送る")).toEqual([])
		expect(codes("WHEN 주문이 확정되면 THEN THE 시스템 SHALL 메일을 보낸다")).toEqual([])
		expect(codes("WHEN заказ оплачен THEN THE система SHALL отправить письмо")).toEqual([])
	})

	it("still says what is missing", () => {
		expect(lintEars("WHEN 管理员修改团购券 THEN THE 商城系统 SHALL", "acceptance").map((f) => f.message)).toEqual([
			expect.stringContaining("no response after SHALL"),
		])
		expect(lintEars("IF 金额低于 100.00 元 THEN SHALL 拒绝该订单", "acceptance").map((f) => f.message)).toEqual([
			expect.stringContaining("nothing names the system before SHALL"),
		])
		expect(codes("IF 金额低于 100.00 元，THE 商城系统 SHALL 拒绝该订单")).toEqual(["EARS003"])
		expect(codes("THE 商城系统 SHALL 拒绝该订单 WHEN 金额低于 100.00 元")).toEqual(["EARS004"])
	})
})

describe("AC-4: the four examples", () => {
	it("Kiro's and Mavin's forms pass; IF without THEN is EARS003; a vague word is EARS005", () => {
		const diagnostics = lint({
			requirements: requirements(
				"WHEN a user submits invalid data THE SYSTEM SHALL show errors",
				"When mute is selected, the laptop shall suppress all audio output",
				"IF the card is invalid THE SYSTEM SHALL reject it",
				"The page SHALL load fast",
			),
		})
		expect(diagnostics.map((d) => [d.code, d.line])).toEqual([
			["EARS003", 9],
			["EARS005", 10],
		])
		expect(diagnostics.every((d) => d.severity === "warning" && d.file === "requirements")).toBe(true)
		expect(diagnostics[0]!.message).toMatch(/^1\.3: IF without THEN/)
		expect(diagnostics[1]!.message).toContain("fast")
	})
})

describe("EARS checks", () => {
	it("EARS001: no SHALL, except on a Current-behaviour item", () => {
		expect(codes("THE SYSTEM displays the total")).toEqual(["EARS001"])
		expect(codes("THE SYSTEM SHALL display the total")).toEqual([])
		expect(codes("WHEN x THEN THE SYSTEM crashes", "current")).toEqual([])
		expect(lintEars("WHEN x THEN THE SYSTEM keeps it", "unchanged")[0]!.message).toContain("SHALL CONTINUE TO")
	})

	it("EARS002: more than one SHALL", () => {
		expect(codes("THE SYSTEM SHALL save the cart and SHALL email the shopper")).toEqual(["EARS002"])
		expect(codes("WHEN x THEN THE SYSTEM SHALL CONTINUE TO save", "unchanged")).toEqual([])
	})

	it("EARS003: IF without THEN, whether IF opens the sentence, follows a comma or is in capitals", () => {
		expect(codes("IF the card is invalid THE SYSTEM SHALL reject it")).toEqual(["EARS003"])
		expect(codes("If the card is invalid, the system shall reject it")).toEqual(["EARS003"])
		expect(codes("While offline, if a sync fails, the app shall retry it")).toEqual(["EARS003"])
		expect(codes("IF the card is invalid THEN THE SYSTEM SHALL reject it")).toEqual([])
		expect(codes("If the card is invalid, then the system shall reject it")).toEqual([])
	})

	it("EARS004: clause order While → When/If → system → SHALL → response", () => {
		expect(codes("THE SYSTEM SHALL reject the card when it is invalid")).toEqual(["EARS004"])
		expect(codes("WHEN a user saves WHILE offline THE SYSTEM SHALL queue the change")).toEqual(["EARS004"])
		expect(codes("WHEN a user saves THEN SHALL queue the change")).toEqual(["EARS004"])
		expect(codes("WHEN a user saves THE SYSTEM SHALL")).toEqual(["EARS004"])
		expect(lintEars("THE SYSTEM SHALL reject the card if it is invalid", "acceptance")[0]!.message).toContain(
			"the IF clause comes after SHALL",
		)
		expect(codes("WHILE offline, WHEN a user saves THE SYSTEM SHALL queue the change")).toEqual([])
		expect(codes("WHERE the shop sells gift cards THE SYSTEM SHALL accept them")).toEqual([])
		expect(codes("WHEN x THEN THE SYSTEM SHALL save it")).toEqual([])
		// A Current-behaviour item describes the defect: its order is not checked.
		expect(codes("THE SYSTEM crashes when x", "current")).toEqual([])
	})

	it("#1112: a while in small letters inside a trigger in capitals is a word of the trigger", () => {
		expect(codes("WHEN a customer enters the code while paying for an order THEN THE shop SHALL show the balance")).toEqual([])
		expect(codes("IF the code entered while paying is unknown THEN THE shop SHALL refuse it")).toEqual([])
		// with a comma, or when no keyword is in capitals, it may be a clause in the wrong place
		expect(codes("WHEN a user saves, while offline, THE SYSTEM SHALL queue the change")).toEqual(["EARS004"])
		expect(codes("When a user saves while offline, the system shall queue the change")).toEqual(["EARS004"])
	})

	it("EARS004: a comparison and a concession after SHALL are no clause", () => {
		expect(codes("IF a tenant asks for the cost of another tenant THEN THE frontend SHALL answer as if that tenant did not exist")).toEqual([])
		expect(codes("WHEN a user signs out THE SYSTEM SHALL end the session even when the browser is offline")).toEqual([])
		// a time that is asked for, not a condition (#1111)
		expect(codes("WHEN two freezes overlap THEN THE SYSTEM SHALL answer until when the scope is frozen")).toEqual([])
		expect(codes("WHEN a guest asks THEN THE SYSTEM SHALL show since when the room is free")).toEqual([])
		expect(codes("THE SYSTEM SHALL keep the room free until, when the guest comes, WHEN it is paid")).toEqual(["EARS004"])
		expect(codes("THE SYSTEM SHALL answer as before if the store is full")).toEqual(["EARS004"])
	})

	it("EARS004: a condition inside what the system says is no clause of the criterion", () => {
		expect(codes("WHEN a parent asks THEN THE assistant SHALL answer that a loan is late when it is returned after 30 days")).toEqual([])
		expect(codes("THE SYSTEM SHALL tell the reader that the book goes back if nobody fetches it")).toEqual([])
		// a clause of its own: after a comma, in capitals, or where the "that" stands before SHALL
		expect(codes("THE SYSTEM SHALL say that the order is saved, when the shop is closed")).toEqual(["EARS004"])
		expect(codes("THE SYSTEM SHALL say that the order is saved WHEN the shop is closed")).toEqual(["EARS004"])
		expect(codes("WHEN a reader says that a book is lost THE SYSTEM SHALL ask again when it is found")).toEqual(["EARS004"])
	})

	it("the words of a message in quotation marks are not the criterion's own", () => {
		const message = '"I do not know that. Shall I call somebody at the desk who can look at it with you, when you have time?"'
		expect(codes(`WHEN the assistant sends the message ${message} and the reader answers yes THEN THE assistant SHALL call the desk`)).toEqual([])
		expect(codes(`WHEN the assistant has no answer THEN THE assistant SHALL send the message ${message}`)).toEqual([])
		expect(codes('WHEN a 7" tablet is used THEN THE SYSTEM SHALL open quickly on a 7" screen')).toEqual(["EARS005"])
	})

	it("EARS004: a question that the response answers is no clause", () => {
		expect(codes("THE SYSTEM SHALL write who retired a twin, and when, to the audit log")).toEqual([])
		expect(codes("THE SYSTEM SHALL record who changed the rule and when")).toEqual([])
		expect(codes("THE SYSTEM SHALL show when the twin was retired")).toEqual([])
		expect(codes("THE SYSTEM SHALL show who signed WHEN the user opens the page")).toEqual(["EARS004"])
		expect(codes("THE SYSTEM SHALL show the list when the user opens the page")).toEqual(["EARS004"])
		expect(codes("THE SYSTEM SHALL keep the draft and warn when the disk is full")).toEqual(["EARS004"])
	})

	it("a name in quotation marks or in code is no word of the criterion", () => {
		expect(codes('WHEN a user presses "Fast lane" THEN THE SYSTEM SHALL open it')).toEqual([])
		expect(codes("WHEN `fast` is set THEN THE SYSTEM SHALL save it")).toEqual([])
		expect(codes('WHEN x THEN "Order service" SHALL save it')).toEqual([])
		expect(codes('WHEN a user presses "Lane" THEN THE SYSTEM SHALL open it fast')).toEqual(["EARS005"])
	})

	it("EARS005: each vague term, as a whole word only", () => {
		for (const term of [
			"fast",
			"quickly",
			"user-friendly",
			"intuitive",
			"robust",
			"appropriate",
			"etc.",
			"and/or",
			"as needed",
		]) {
			expect(codes(`THE SYSTEM SHALL show the result ${term}`), term).toEqual(["EARS005"])
		}
		expect(lintEars("THE SYSTEM SHALL be fast and robust", "acceptance")[0]!.message).toContain("fast, robust")
		for (const fine of [
			"THE SYSTEM SHALL show breakfast items",
			"THE SYSTEM SHALL fast-forward the branch",
			"THE SYSTEM SHALL show the results within 2 seconds",
		]) {
			expect(codes(fine), fine).toEqual([])
		}
	})

	it("EARS006: an Unchanged item says SHALL CONTINUE TO", () => {
		expect(codes("WHEN x THEN THE SYSTEM SHALL save it", "unchanged")).toEqual(["EARS006"])
		expect(codes("WHEN x THEN THE SYSTEM SHALL CONTINUE TO save it", "unchanged")).toEqual([])
	})
})

const TASKS_HEADER = "# Tasks\n\n"
const leaf = (id: string, lines: string[], indent = "") =>
	`${indent}- [ ] ${id}. Task ${id}\n${lines.map((l) => `${indent}  - ${l}\n`).join("")}`
const complete = (id: string, requirementsLine: string, extra: string[] = []) =>
	leaf(id, [`_Requirements: ${requirementsLine}_`, "_Files: src/a.ts_", "_Verify: pnpm test_", ...extra])
/** Lines indented one level, as a subtask's block. */
const nested = (block: string) => block.replace(/^(?=.)/gm, "  ")

describe("SPEC checks", () => {
	const REQ = requirements("THE SYSTEM SHALL a", "THE SYSTEM SHALL b")

	it("SPEC101 (error): a duplicate ID; none on a clean spec", () => {
		const duplicated = lint({
			requirements: REQ,
			tasks: TASKS_HEADER + complete("1", "1.1") + complete("1", "1.2"),
		})
		expect(duplicated.filter((d) => d.code === "SPEC101")).toEqual([
			expect.objectContaining({ severity: "error", file: "tasks", line: 7 }),
		])
		expect(
			codesOf({ requirements: REQ, tasks: TASKS_HEADER + complete("1", "1.1") + complete("2", "1.2") }),
		).toEqual([])
	})

	it("SPEC102 (error): a criterion that requirements.md does not define; cart:1.1 counts as 1.1", () => {
		const diagnostics = lint({ requirements: REQ, tasks: TASKS_HEADER + complete("1", "1.1, 9.9, cart:1.2") })
		expect(diagnostics).toEqual([
			expect.objectContaining({ code: "SPEC102", severity: "error", file: "tasks", line: 4 }),
		])
		expect(diagnostics[0]!.message).toContain("criterion 9.9")
		// Without requirements.md or bugfix.md there is nothing to check against.
		expect(codesOf({ tasks: TASKS_HEADER + complete("1", "9.9") })).toEqual([])
	})

	it("SPEC103 (error): an unknown task, and every leaf of a cycle", () => {
		const unknown = lint({
			requirements: REQ,
			tasks: TASKS_HEADER + complete("1", "1.1", ["_Depends: 7_"]) + complete("2", "1.2"),
		})
		expect(unknown.map((d) => [d.code, d.line])).toEqual([["SPEC103", 7]])
		expect(unknown[0]!.message).toContain("task 7")

		const cycle = lint({
			requirements: REQ,
			tasks: TASKS_HEADER + complete("1", "1.1", ["_Depends: 2_"]) + complete("2", "1.2", ["_Depends: 1_"]),
		})
		expect(cycle.map((d) => [d.code, d.severity, d.line])).toEqual([
			["SPEC103", "error", 7],
			["SPEC103", "error", 12],
		])
		expect(cycle[0]!.message).toContain("1 → 2 → 1")
		// A leaf that waits for its own parent waits for itself.
		const parent = `${TASKS_HEADER}- [ ] 1. Parent\n${nested(complete("1.1", "1.1, 1.2", ["_Depends: 1_"]))}`
		expect(codesOf({ requirements: REQ, tasks: parent })).toEqual(["SPEC103"])
		expect(
			codesOf({
				requirements: REQ,
				tasks: TASKS_HEADER + complete("1", "1.1") + complete("2", "1.2", ["_Depends: 1_"]),
			}),
		).toEqual([])
	})

	it("SPEC104: a criterion no task references, once tasks.md has tasks; never a Current item", () => {
		const diagnostics = lint({ requirements: REQ, tasks: TASKS_HEADER + complete("1", "1.1") })
		expect(diagnostics).toEqual([expect.objectContaining({ code: "SPEC104", file: "requirements", line: 8 })])
		expect(codesOf({ requirements: REQ })).toEqual([])
		const bugfix =
			"## Current Behavior\n- C1: WHEN x THEN THE SYSTEM fails\n## Expected Behavior\n- E1: WHEN x THEN THE SYSTEM SHALL work\n"
		expect(codesOf({ bugfix, tasks: TASKS_HEADER + complete("1", "E1") })).toEqual([])
	})

	it("SPEC105: a bugfix above 8 criteria, a Quick spec above 6 requirements", () => {
		const items = (n: number) =>
			Array.from({ length: n }, (_, i) => `- E${i + 1}: WHEN x THEN THE SYSTEM SHALL do ${i}`).join("\n")
		expect(codesOf({ bugfix: `## Expected Behavior\n${items(9)}\n` })).toEqual(["SPEC105"])
		expect(codesOf({ bugfix: `## Expected Behavior\n${items(8)}\n` })).toEqual([])
		const many = (n: number) =>
			Array.from(
				{ length: n },
				(_, i) => `## Requirement ${i + 1}: R\n### Acceptance Criteria\n1. THE SYSTEM SHALL do ${i}\n`,
			).join("\n")
		expect(codesOf({ requirements: many(7) }, "quick")).toEqual(["SPEC105"])
		expect(codesOf({ requirements: many(6) }, "quick")).toEqual([])
		expect(codesOf({ requirements: many(7) })).toEqual([])
	})

	it("SPEC106: a leaf without _Requirements:_, or without the _Files:_ or _Verify:_ other leaves have; a parent needs none", () => {
		const diagnostics = lint({
			requirements: REQ,
			tasks: `${TASKS_HEADER}- [ ] 1. Parent\n${nested(complete("1.1", "1.1, 1.2"))}${leaf("2", ["_Requirements: 1.1_", "_Files: a_"])}`,
		})
		expect(diagnostics.map((d) => [d.code, d.line])).toEqual([["SPEC106", 8]])
		expect(diagnostics[0]!.message).toBe("Task 2 has no _Verify:_, which other tasks of the list have.")
		const bare = lint({ requirements: REQ, tasks: TASKS_HEADER + leaf("1", []) }).find((d) => d.code === "SPEC106")
		expect(bare!.message).toBe("Task 1 has no _Requirements:_. No criterion counts as covered by it.")
	})

	// OSS test (#1120): the 23 tasks the Specs agent had written, as its guide asks, were 23 warnings, and each said that
	// "Run all" skips the task. Nothing skips it.
	it("SPEC106: a list whose tasks name no files and no commands is complete", () => {
		expect(
			codesOf({
				requirements: REQ,
				tasks: TASKS_HEADER + leaf("1", ["_Requirements: 1.1_"]) + leaf("2", ["_Requirements: 1.2_", "_Depends: 1_"]),
			}),
		).toEqual([])
	})

	// OSS test (#1111): "Hold today's behaviour" wrote three tasks, and each stood there with a warning
	it("SPEC106: the tasks that hold today's behaviour name no criterion, a task of a person that begins like them does", () => {
		const item = (rules: HeldRule[]) => holdItem({ module: "src/orders", spec: "Orders", rules }).title
		const rule: HeldRule = { ref: "REQ-SHOP-003", text: "An order of 100 EUR or more gets 5 percent off.", isChanged: true, places: [], testCase: null }
		const holds = [item([rule]), item([{ ...rule, testCase: "TC-1" }]), holdOddityItem({ key: "ODD-4", what: "The total is rounded twice.", reason: null, places: [] }).title]
		const task = (id: number, title: string, meta = "") => `- [ ] ${id}. ${title}\n${meta}`
		const others = task(4, "Raise the limit", "  - _Requirements: 1.1, 1.2_\n  - _Files: a_\n  - _Verify: bun test_\n")
		expect(codesOf({ requirements: REQ, tasks: TASKS_HEADER + holds.map((title, i) => task(i + 1, title, "  - _Item: SHOP-1_\n")).join("") + others })).toEqual([])
		expect(codesOf({ tasks: TASKS_HEADER + task(1, "Write tests of the discount") + task(2, "Hold the release") })).toEqual(["SPEC106", "SPEC106"])
	})

	// OSS test (#1111): the task that creates the project said "none of its own", and each word was a criterion nobody had written
	it("a task may say that it has no criterion and waits for nothing, with its reason, and only so", () => {
		const says = (value: string) => leaf("1", [`_Requirements: ${value}_`, "_Depends: none_"])
		for (const value of ["none", "None.", "none of its own — it starts the service of task 9.", "n/a", "—", "`none`"]) {
			expect(codesOf({ requirements: REQ, tasks: TASKS_HEADER + says(value) + leaf("2", ["_Requirements: 1.1, 1.2_"]) })).toEqual([])
		}
		expect(codesOf({ requirements: REQ, tasks: TASKS_HEADER + leaf("1", ["_Requirements: nonesuch, 1.1, 1.2_"]) })).toEqual(["SPEC102"])
		expect(codesOf({ requirements: REQ, tasks: TASKS_HEADER + leaf("1", ["_Requirements: _"]) + leaf("2", ["_Requirements: 1.1, 1.2_"]) })).toContain("SPEC106")
	})

	// #366 QA: "_Files: src/**" with no closing underscore made every leaf
	// SPEC106, and nothing said why.
	it("SPEC106 names a meta line that has no closing underscore", () => {
		const diagnostics = lint({
			requirements: REQ,
			tasks: TASKS_HEADER + leaf("1", ["_Requirements: 1.1, 1.2_", "_Files: src/**", "_Verify: pnpm test_"]),
		})
		expect(diagnostics.map((d) => d.code)).toEqual(["SPEC106"])
		expect(diagnostics[0]!.message).toBe(
			'Task 1 has no _Files:_ (the line "_Files: src/**" has no closing _).',
		)
	})
	it("SPEC106 names every meta line that has no closing underscore", () => {
		const diagnostics = lint({
			requirements: REQ,
			tasks:
				TASKS_HEADER +
				leaf("1", ["_Requirements: 1.1, 1.2_", "_Files: src/**", "_Verify: npm install", "_Verify: npm test"]),
		})
		expect(diagnostics.map((d) => d.code)).toEqual(["SPEC106"])
		expect(diagnostics[0]!.message).toBe(
			'Task 1 has no _Files:_ or _Verify:_ (these lines have no closing _: "_Files: src/**", "_Verify: npm install", "_Verify: npm test").',
		)
	})

	it("SPEC107 (error): a malformed task line", () => {
		const diagnostics = lint({ tasks: `${TASKS_HEADER}- [?] 3. Unknown\n` })
		expect(diagnostics).toEqual([expect.objectContaining({ code: "SPEC107", severity: "error", line: 3 })])
		expect(codesOf({ tasks: `${TASKS_HEADER}- [x] 3. Fine\n` })).toEqual(["SPEC106"])
	})

	it("SPEC108: a _Verify:_ line the batch validator refuses, too many of them, or a _Files:_ entry outside the repository", () => {
		const escaped = lint({
			requirements: REQ,
			tasks:
				TASKS_HEADER +
				leaf("1", ["_Requirements: 1.1, 1.2_", "_Files: src/a.ts_", '_Verify: node -e \\"x\\"_']),
		})
		expect(escaped.map((d) => [d.code, d.line])).toEqual([["SPEC108", 6]])
		expect(escaped[0]!.message).toContain("escaped quotes")
		const tooMany = lint({
			requirements: REQ,
			tasks:
				TASKS_HEADER +
				leaf("1", ["_Requirements: 1.1, 1.2_", "_Files: src/a.ts_", ...Array(6).fill("_Verify: pnpm test_")]),
		})
		expect(tooMany.map((d) => [d.code, d.line])).toEqual([["SPEC108", 11]])
		const outside = lint({
			requirements: REQ,
			tasks:
				TASKS_HEADER + leaf("1", ["_Requirements: 1.1, 1.2_", "_Files: ../other/x.ts_", "_Verify: pnpm test_"]),
		})
		expect(outside.map((d) => d.code)).toEqual(["SPEC108"])
		expect(outside[0]!.message).toContain("leaves the repository")
		expect(
			codesOf({
				requirements: REQ,
				tasks:
					TASKS_HEADER +
					leaf("1", ["_Requirements: 1.1, 1.2_", "_Files: src/**_", '_Verify: pnpm test -- "cart total"_']),
			}),
		).toEqual([])
	})

	it("SPEC110: a _Verify:_ that runs a file only a task it does not wait for writes", () => {
		// The acceptance run's tasks.md: the code leaf was verified by the tests
		// the next leaf writes, so its check failed on every try.
		const tasks = (codeDepends: string[] = []) =>
			TASKS_HEADER +
			leaf("1", [
				"_Requirements: 1.1_",
				"_Files: photo/exif.py_",
				"_Verify: pytest tests/test_exif.py::test_order -q_",
				...codeDepends,
			]) +
			leaf("2", [
				"_Requirements: 1.2_",
				"_Depends: 1_",
				"_Files: tests/test_exif.py_",
				"_Verify: pytest tests/test_exif.py_",
			])
		const found = lint({ requirements: REQ, tasks: tasks() })
		expect(found.map((d) => [d.code, d.line])).toEqual([["SPEC110", 6]])
		expect(found[0]!.message).toBe(
			"Task 1's _Verify:_ runs tests/test_exif.py, which task 2 writes, and task 1 does not wait for it, so the check fails when task 1 is built. Write that file in task 1 (add it to its _Files:_), or verify task 1 with a command that needs no later task's file.",
		)

		// The file in the leaf's own scope, a folder, or a file nobody writes: no finding.
		const own =
			TASKS_HEADER +
			leaf("1", [
				"_Requirements: 1.1, 1.2_",
				"_Files: photo/**, tests/**_",
				"_Verify: pytest tests/test_exif.py_",
			])
		expect(codesOf({ requirements: REQ, tasks: own })).toEqual([])
		const folder =
			TASKS_HEADER +
			leaf("1", ["_Requirements: 1.1_", "_Files: photo/exif.py_", "_Verify: pytest tests/_"]) +
			leaf("2", [
				"_Requirements: 1.2_",
				"_Depends: 1_",
				"_Files: tests/test_exif.py_",
				"_Verify: pytest tests/test_exif.py_",
			])
		expect(codesOf({ requirements: REQ, tasks: folder })).toEqual([])
		const nobody =
			TASKS_HEADER +
			leaf("1", ["_Requirements: 1.1, 1.2_", "_Files: photo/exif.py_", "_Verify: pytest tests/test_x.py_"])
		expect(codesOf({ requirements: REQ, tasks: nobody })).toEqual([])
	})

	it("SPEC110 is quiet when the writer is built first, through a parent's dependency too", () => {
		const tasks =
			TASKS_HEADER +
			leaf("1", ["_Requirements: 1.2_", "_Files: tests/test_exif.py_", "_Verify: pytest tests/test_exif.py_"]) +
			"- [ ] 2. Code\n  - _Depends: 1_\n" +
			nested(
				leaf("2.1", ["_Requirements: 1.1_", "_Files: photo/exif.py_", "_Verify: pytest tests/test_exif.py_"]),
			)
		expect(codesOf({ requirements: REQ, tasks })).not.toContain("SPEC110")
	})

	// Depth test 2026-10-31 (H8): `node --test tests/` fails on Node 21 and later with "Cannot find module".
	it("SPEC113: a _Verify:_ that hands node --test a folder", () => {
		const task = (verify: string) =>
			TASKS_HEADER +
			leaf("1", ["_Requirements: 1.1, 1.2_", "_Files: src/a.js, tests/a.test.js_", `_Verify: ${verify}_`])
		const found = lint({ requirements: REQ, tasks: task("node --test tests/") })
		expect(found.map((d) => [d.code, d.line, d.severity])).toEqual([["SPEC113", 6, "warning"]])
		expect(found[0]!.message).toBe(
			'Task 1\'s _Verify:_ hands node the folder `tests/`: on Node 21 and later `node --test` takes test files or glob patterns, and a folder fails with "Cannot find module" on every try. Write `node --test` alone, which runs the test files it finds by their names (`*.test.js` and the like), or a pattern in quotes, such as `node --test "tests/**/*.test.js"`.',
		)
		for (const verify of [
			"node --test tests",
			"node --test test\\unit",
			"npm ci && node --test tests/",
			"node --test --test-reporter=tap tests/",
		]) {
			expect(codesOf({ requirements: REQ, tasks: task(verify) })).toEqual(["SPEC113"])
		}
		// A file, a pattern, no argument, an option's value, or another program's folder.
		for (const verify of [
			"node --test tests/a.test.js",
			'node --test "tests/**/*.test.js"',
			"node --test",
			"node --test --test-reporter=spec",
			"npx vitest run tests/",
			"pytest tests/",
			"node scripts/check.js tests/",
		]) {
			expect(codesOf({ requirements: REQ, tasks: task(verify) })).toEqual([])
		}
	})

	it("SPEC111: a _Verify:_ whose test filter is in the path of none of the leaf's test files", () => {
		// The library run's "6.1 Add book API": vitest found no test file for "add-book" on any try.
		const task = (verify: string, files = "server/src/catalog/addBook.ts, server/src/catalog/addBook.test.ts") =>
			TASKS_HEADER + leaf("1", ["_Requirements: 1.1, 1.2_", `_Files: ${files}_`, `_Verify: ${verify}_`])
		const found = lint({ requirements: REQ, tasks: task("npm test --workspace server -- add-book") })
		expect(found.map((d) => [d.code, d.line])).toEqual([["SPEC111", 6]])
		expect(found[0]!.message).toBe(
			"Task 1's _Verify:_ picks the tests whose path holds \"add-book\", and none of its test files (server/src/catalog/addBook.test.ts) does, so the test runner finds no test file and the check fails on every try. Filter by a word in the test file's path, or name the test file so its path holds the word.",
		)
		expect(
			codesOf({
				requirements: REQ,
				tasks: task("pnpm --filter web test -- book-detail", "web/src/catalog/BookDetailPage.test.tsx"),
			}),
		).toEqual(["SPEC111"])

		// A word in the path, in any case (vitest and jest both ignore it), a folder's name, or one of several filters.
		for (const verify of [
			"npm test --workspace server -- addbook",
			"npm run test --workspace=server -- catalog --reporter=verbose",
			"npm test -w server -- nothing addBook",
			// Words after an option may be its value; no filter at all; not a package's test script.
			'npm test --workspace server -- -t "adds a book"',
			"npm test --workspace server",
			"npx vitest run add-book",
		]) {
			expect(codesOf({ requirements: REQ, tasks: task(verify) })).toEqual([])
		}
		// No test file named outright: under a glob, or none named, the agent names it.
		expect(
			codesOf({
				requirements: REQ,
				tasks: task("npm test --workspace server -- add-book", "server/src/catalog/**"),
			}),
		).toEqual([])
		expect(
			codesOf({
				requirements: REQ,
				tasks: task("npm test --workspace server -- add-book", "server/src/catalog/addBook.ts"),
			}),
		).toEqual([])
	})

	it("SPEC109: a bugfix item with no written ID", () => {
		expect(codesOf({ bugfix: "## Expected Behavior\n1. WHEN x THEN THE SYSTEM SHALL work\n" })).toEqual(["SPEC109"])
		expect(codesOf({ bugfix: "## Expected Behavior\n- E1: WHEN x THEN THE SYSTEM SHALL work\n" })).toEqual([])
	})

	it("sorts diagnostics by file, then line", () => {
		const diagnostics = lint({
			requirements: requirements("THE SYSTEM is fast", "THE SYSTEM SHALL b"),
			tasks: `${TASKS_HEADER}- [?] 1. x\n`,
		})
		expect(diagnostics.map((d) => `${d.file}:${d.line}:${d.code}`)).toEqual([
			"requirements:7:EARS001",
			"requirements:7:EARS005",
			"tasks:3:SPEC107",
		])
	})
})
