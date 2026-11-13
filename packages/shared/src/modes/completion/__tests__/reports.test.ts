// Ported from the Nexgile Coding Agent (completionReports.spec.ts), less the Greenfield verdict checks this app does not have.
import { describe, expect, it, afterEach, beforeEach } from "bun:test"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"

import {
	findClosingOffer,
	findMiscountedIds,
	findMiscountedMarkers,
	findPassedPageHealthProblem,
	findPredictedNotes,
	findPredictedValues,
	findReviewVerdictProblem,
	findUncheckedAdvisories,
	findUnobservedValues,
	lastToolResult,
	toolResults,
} from "../reports.ts"

// Live runs broke the report shapes' own rules: a Reviewer gave changes_requested with two
// "[critical; security]" issues, and a Tester's Notes said what `--top 0` "would print" when no
// command had printed it.

const review = (verdict: string, issues: string[], coverage = "fully_addresses") =>
	[
		"## Verdict",
		verdict,
		"",
		"## Coverage",
		coverage,
		"",
		"## Files",
		"- src/accounts.js — new",
		"",
		"## Issues",
		...(issues.length > 0 ? issues : ["none"]),
		"",
		"## Summary",
		"One paragraph.",
	].join("\n")

describe("findReviewVerdictProblem", () => {
	it("finds a verdict milder than a critical issue calls for", () => {
		const problem = findReviewVerdictProblem(
			review("changes_requested", [
				"- [critical; security] [`src/accounts.js:3`](src/accounts.js:3) — a hardcoded admin token",
				"  Suggestion: read it from the environment.",
				"- [critical; security] src/accounts.js:10 — SQL injection",
			]),
		)

		expect(problem?.key).toBe("verdict changes_requested -> critical")
		expect(problem?.message).toContain("your Issues list 2 critical issues, but the verdict is changes_requested.")
		expect(problem?.message).toContain("so this report's verdict is critical")
	})

	it("finds an approve with a high issue or with coverage short of the requirement", () => {
		expect(findReviewVerdictProblem(review("approve", ["- [high] src/a.js:2 — off by one"]))?.message).toContain(
			"your Issues list 1 high issue, but the verdict is approve.",
		)
		expect(findReviewVerdictProblem(review("approve", [], "partially_addresses"))?.message).toContain(
			"your Coverage is partially_addresses, but the verdict is approve.",
		)
	})

	it("accepts a verdict that follows the mapping, a stricter one, and reports in another shape", () => {
		expect(findReviewVerdictProblem(review("critical", ["- [critical] src/a.js:2 — a secret"]))).toBeUndefined()
		expect(findReviewVerdictProblem(review("changes_requested", ["- [high] src/a.js:2 — a bug"]))).toBeUndefined()
		expect(
			findReviewVerdictProblem(review("approve", ["- [medium] src/a.js:2 — naming", "- [low] a.js:1 — style"])),
		).toBeUndefined()
		expect(
			findReviewVerdictProblem(review("**changes_requested**", ["- [low] src/a.js:2 — style"])),
		).toBeUndefined()
		expect(findReviewVerdictProblem("## Summary\nThe change is fine; one [critical] note.")).toBeUndefined()
		expect(findReviewVerdictProblem(review("needs work", ["- [critical] src/a.js:2 — a secret"]))).toBeUndefined()
	})

	it("reads a bold or backticked verdict", () => {
		expect(findReviewVerdictProblem(review("`approve`", ["- **[high]** src/a.js:2 — a bug"]))?.key).toBe(
			"verdict approve -> changes_requested",
		)
	})
})

describe("findPredictedNotes", () => {
	const tester = (notes: string[]) =>
		[
			"## Test Plan",
			"1. `python3 wordcount.py sample.txt --top 3` prints 3 words — FAIL",
			"",
			"## Notes (if any)",
			...notes,
			"",
			"## Verdict",
			"some_failed",
		].join("\n")

	it("finds a Notes line that says what an input would print", () => {
		const problem = findPredictedNotes(
			tester([
				"- `--top 0`: for reference, `--top 0` would print 1 word and `--top -1` would print 0 words under the current `+ 1` logic.",
			]),
		)

		expect(problem?.message).toContain("your Notes say what an input would print")
		expect(problem?.message).toContain("- - `--top 0`: for reference")
		expect(problem?.message).toContain('or write "not run"')
	})

	it("accepts Notes that report a run or say not run, and predictions outside Notes", () => {
		expect(
			findPredictedNotes(tester(["- `--top 0`: not run (the requirement does not say what it would print)"])),
		).toBeUndefined()
		expect(
			findPredictedNotes(tester(["- `--top 0`: `python3 wordcount.py sample.txt --top 0` printed 1 line"])),
		).toBeUndefined()
		expect(findPredictedNotes("## Summary\n`--top 0` would print 1 word.")).toBeUndefined()
	})

	// A live Tester wrote a predicted value and labelled it "not run".
	it("finds a predicted value even beside not run", () => {
		const problem = findPredictedNotes(
			tester(["- `max = 1` (result would be just `…`) is not defined by the requirement: not run."]),
		)

		expect(problem?.message).toContain("- - `max = 1` (result would be just `…`)")
		expect(problem?.message).toContain('or write "not run" with no value')
		expect(findPredictedNotes(tester(["- `max = 1`: not run (it would be useful to pin it)."]))).toBeUndefined()
	})
})

describe("findUnobservedValues", () => {
	let cwd: string

	beforeEach(() => {
		cwd = fs.mkdtempSync(path.join(os.tmpdir(), "unobserved-"))
		fs.mkdirSync(path.join(cwd, "src"))
		fs.writeFileSync(
			path.join(cwd, "src", "text.js"),
			[
				"function truncate(text, max) {",
				"\tif (text.length <= max) return text",
				'\treturn text.slice(0, max - 1) + "…"',
				"}",
				"",
				"function deleteAccount(id) {",
				"\tdb.run(`DELETE FROM accounts WHERE id = ${id}`)",
				"\treturn true",
				"}",
			].join("\n"),
		)
	})

	afterEach(() => {
		fs.rmSync(cwd, { recursive: true, force: true })
	})

	// A live Reviewer: wrong, `truncate("hello", 0)` returns "hell…". The Orchestrator passed it on.
	const WRONG =
		'- [low] [`src/text.js`](src/text.js:3) — when `max` is 0, `text.slice(0, max - 1)` yields an empty string and the result is just `"…"`, which is longer than `max`.'

	it("finds a value worked out from the code, and lists each line once", async () => {
		const problem = await findUnobservedValues(
			cwd,
			[
				"## Issues",
				WRONG,
				"- [high] src/list.js:20 — undercounts (5 items with `pageSize` 3 gives 1, not 2).",
				'- [low] `slice(0, 7)` is `"hello w"` (7 chars) plus the ellipsis.',
				'The implementation returns `name\\nSmith, John`, and `escapeHtml(42)` returns `"42"`.',
			].join("\n"),
		)

		expect(problem?.key).toBe("unobserved values")
		expect(problem?.message).toContain("Not completed: you ran no code, so nothing showed these values:")
		expect(problem?.message.split("\n").filter((line) => line.startsWith("- "))).toHaveLength(4)
		expect(problem?.message).toContain('write "(not run)" after the value on the same line')
	})

	it("accepts a value marked not run, read from the cited code, or code rather than a value", async () => {
		const text = [
			"- `Math.floor(10 / 3)` gives 3 (not run), so 10 items need 4 pages.",
			'- `truncate()` returns `text.slice(0, max - 1) + "…"` ([`src/text.js`](src/text.js:3)).',
			"- `deleteAccount` returns `true` unconditionally (src/text.js:6), even when no row matched.",
			'- An empty name returns `"…"` at [`src/text.js:3`](src/text.js:3).',
			"- `findUser()` returns `user`; `paginate` returns `{ items: [], page, totalPages }`.",
			'- The test expects `truncate("hello", 3)` to return `"he…"`.',
			// Code in a pull request that is not checked out: the folder's copy cannot say.
			"- `toCsv([])` returns `0` (`src/csv.js` line 5, pull request head).",
			"```js",
			"truncate('hello', 0) // returns '…'",
			"```",
		].join("\n")

		expect(await findUnobservedValues(cwd, text)).toBeUndefined()
	})

	it("treats a literal object or list as a value, and an unknown file as no evidence", async () => {
		expect(
			await findUnobservedValues(
				cwd,
				"- `paginate([1,2,3], 5, 3)` returns `{ items: [], page: 5, totalPages: 1 }`.",
			),
		).toBeDefined()
		expect(await findUnobservedValues(cwd, "- It returns `true` (src/missing.js:8).")).toBeDefined()
		expect(await findUnobservedValues("", WRONG)).toBeDefined()
	})
})

describe("findPredictedValues", () => {
	it("finds what an Orchestrator says the code would return", () => {
		const problem = findPredictedValues(
			'Shipped. `max <= 0` is undefined by the requirement (it would return `"…"`, longer than `max`).',
		)

		expect(problem?.message).toContain("your report says what the code would return")
		expect(problem?.message).toContain("the Reviewer runs no code")
	})

	it("accepts a value a Tester run printed, or one marked not run", () => {
		expect(findPredictedValues('Tester: `truncate("hello", 0)` returned `"hell…"` (plan item 4).')).toBeUndefined()
		expect(findPredictedValues('`max <= 0` would return `"…"` (not run).')).toBeUndefined()
		expect(findPredictedValues("Shipping would be the next step.")).toBeUndefined()
	})
})

describe("findUncheckedAdvisories", () => {
	const report = (
		finding: string,
		audit = "`npm audit --json` — not checked: the registry returned 502 Bad Gateway",
	) =>
		[
			"## Security Scan Summary",
			"",
			`**Dependency audit:** ${audit}`,
			"",
			"| Package | Installed | Advisory | Severity | Fixed in |",
			"| ------- | --------- | -------- | -------- | -------- |",
			"",
			"### SEC-003 (High): prototype pollution",
			finding,
		].join("\n")

	// A live Security run, after its audit failed with 502 Bad Gateway.
	const HEDGED =
		"The installed `lodash` is pinned to `4.17.15` in [`package.json:11`](package.json:11), which is in the range affected by prototype-pollution advisories (the dependency audit could not run here to confirm the exact advisory)."

	it("finds an advisory claim in a report whose audit was not checked", () => {
		const problem = findUncheckedAdvisories(report(HEDGED))

		expect(problem?.message).toContain("your report says the dependency audit was not checked")
		expect(problem?.message).toContain("in the range affected by prototype-pollution advisories")
		expect(findUncheckedAdvisories(report("See CVE-2021-23337 for the template injection."))).toBeDefined()
	})

	it("accepts the same claim after an audit ran, a line that only says what was not checked, and an id the person named", () => {
		expect(findUncheckedAdvisories(report(HEDGED, "`npm audit --json` — 3 advisories"))).toBeUndefined()
		expect(
			findUncheckedAdvisories(report("Advisory ids, affected versions and fixed versions: not checked.")),
		).toBeUndefined()
		expect(
			findUncheckedAdvisories(
				report("Whether CVE-2021-23337 applies was not checked: no audit ran."),
				"Does CVE-2021-23337 affect us?",
			),
		).toBeUndefined()
		expect(findUncheckedAdvisories("## Answer\nlodash 4.17.15 is affected by CVE-2021-23337.")).toBeUndefined()
		// What the rule asks for is not a claim.
		expect(
			findUncheckedAdvisories(
				"**Dependency audit:** `npm audit` — not checked: 502 Bad Gateway\n\nlodash `4.17.15` was not checked against known advisories.",
			),
		).toBeUndefined()
	})
})

describe("findClosingOffer", () => {
	it("finds an offer in the last paragraph, in English, Spanish and German", () => {
		for (const ending of [
			"Si quieres que aplique este cambio, dímelo y cambio a modo Code para editarlo.",
			"Por tanto no existe aquí; puedo buscarlo en el historial de git si me lo pides.",
			"Let me know if you want me to apply the fix.",
			"Soll ich die Änderung im Code-Modus übernehmen?",
		]) {
			const problem = findClosingOffer(`\`remove()\` no valida \`qty\`.\n\n${ending}`)

			expect(problem?.key).toBe("offer")
			expect(problem?.message).toContain("cannot search the git history or run tests")
		}
	})

	it("accepts advice, a limit the answer states, and an offer that is not at the end", () => {
		expect(
			findClosingOffer(
				"Si quieres que se comporte como `add()`, habría que validar `qty` al inicio de `remove()`.",
			),
		).toBeUndefined()
		expect(
			findClosingOffer("No puedo confirmarlo sin ejecutar el código: el archivo no lo muestra."),
		).toBeUndefined()
		expect(
			findClosingOffer("Let me know which branch you meant.\n\n`restock` is not in the checked-out files."),
		).toBeUndefined()
	})
})

describe("findMiscountedIds", () => {
	// A live Dependency Upgrade report, as written: 4 ids under "5", and 9 under "6" twice.
	const REPORT = [
		"## Summary",
		"- **Vulnerabilities fixed**: 5 distinct advisory IDs in `requests` (PYSEC-2023-74, PYSEC-2026-1873, PYSEC-2026-1872, PYSEC-2026-2275 — `requests` now installed at 2.34.2)",
		"- **Advisories remaining**: 2 distinct advisory IDs (see Remaining Advisories)",
		"",
		"## Remaining Advisories",
		"| Package | Installed | Advisory | Fixed in |",
		"| ------- | --------- | -------- | -------- |",
		"| idna | 2.10 | PYSEC-2024-60 | 3.7 |",
		"| urllib3 | 1.26.20 | PYSEC-2026-1999 | 2.5.0 |",
		"| urllib3 | 1.26.20 | PYSEC-2026-1998 | 2.6.0 |",
	].join("\n")

	it("finds a count that differs from the ids listed after it, or in the section it points to", () => {
		const problem = findMiscountedIds(REPORT)

		expect(problem?.message).toContain('- "5 distinct advisory IDs", but 4 ids are listed:')
		expect(problem?.message).toContain('- "2 distinct advisory IDs", but 3 ids are listed:')
		expect(problem?.message).toContain("Count the ids you list, or list every id you count")
		expect(
			findMiscountedIds("This fixes 3 CVEs: CVE-2023-32681, CVE-2024-35195, CVE-2024-47081, CVE-2026-25645."),
		).toBeDefined()
	})

	it("accepts a right count, aliases in brackets, a count with no ids next to it, and ids in the next sentence", () => {
		expect(
			findMiscountedIds(REPORT.replace("5 distinct", "4 distinct").replace("2 distinct", "3 distinct")),
		).toBeUndefined()
		expect(
			findMiscountedIds(
				"Fixed 2 distinct advisory IDs: PYSEC-2023-74 (CVE-2023-32681), PYSEC-2026-1873 (CVE-2026-25645).",
			),
		).toBeUndefined()
		expect(
			findMiscountedIds("16 rows, 9 distinct IDs (idna 4 rows / 2 IDs; urllib3 12 rows / 7 IDs)"),
		).toBeUndefined()
		expect(
			findMiscountedIds(
				"That makes 13 distinct advisories. The changelog also names two CVEs: CVE-2024-47081 and CVE-2026-25645.",
			),
		).toBeUndefined()
		expect(
			findMiscountedIds("It fixes 2 CVEs (CVE-2024-47081, CVE-2026-25645; PYSEC-2024-1 is the same issue)."),
		).toBeUndefined()
	})
})

describe("findMiscountedMarkers", () => {
	let cwd: string

	beforeEach(() => {
		cwd = fs.mkdtempSync(path.join(os.tmpdir(), "markers-"))
		fs.mkdirSync(path.join(cwd, "translated", "go", "billing"), { recursive: true })
		fs.writeFileSync(
			path.join(cwd, "translated", "go", "billing", "invoice.go"),
			[
				"// Package billing: see the DIFF(port) markers for what Go forces.",
				"package billing",
				"// DIFF(port): Python raises InvoiceError; Go returns it as an error value.",
				"// DIFF(port): qty is an int here.",
			].join("\n"),
		)
		fs.writeFileSync(
			path.join(cwd, "translated", "go", "billing", "tax.go"),
			"// DIFF(port): the default rate is a required parameter.\n// BUG(port): kept as in the source.\n",
		)
	})

	afterEach(() => {
		fs.rmSync(cwd, { recursive: true, force: true })
	})

	// A live Translate summary said "4 DIFF(port)" over files that held 3.
	const summary = (markers: string) =>
		[
			"Files:",
			"- `billing/invoice.py` -> [`translated/go/billing/invoice.go`](translated/go/billing/invoice.go:1)",
			"- `billing/tax.py` -> `translated/go/billing/tax.go`",
			"",
			`Markers: ${markers}`,
			"",
			"Checks:",
			"- `go vet ./...` — exit 0. The 9 DIFF(port) cases are listed below.",
		].join("\n")

	it("finds a Markers count that differs from the markers the files hold, with where they are", async () => {
		const problem = await findMiscountedMarkers(
			cwd,
			summary("0 TODO(port), 1 BUG(port), 0 PERF(port), 4 DIFF(port)."),
		)

		expect(problem?.message).toContain("the files under translated/go/billing hold:")
		expect(problem?.message).toContain(
			"- DIFF(port): you wrote 4, the files hold 3 (translated/go/billing/invoice.go:3, translated/go/billing/invoice.go:4, translated/go/billing/tax.go:1)",
		)
		expect(problem?.message).not.toContain("BUG(port): you wrote")
	})

	it("accepts the right counts in either order, and a summary it cannot read", async () => {
		expect(
			await findMiscountedMarkers(cwd, summary("0 TODO(port), 1 BUG(port), 0 PERF(port), 3 DIFF(port).")),
		).toBeUndefined()
		expect(
			await findMiscountedMarkers(cwd, summary("\n- TODO(port): 0\n- BUG(port): 1\n- DIFF(port): 3 — see below")),
		).toBeUndefined()
		expect(await findMiscountedMarkers(cwd, "Markers: 4 DIFF(port)")).toBeUndefined()
		expect(await findMiscountedMarkers("", summary("4 DIFF(port)"))).toBeUndefined()
	})
})

// BT-3, #942: in VS Code, DeepSeek Flash passed the browser fixture's /broken three times with the
// page-health rule in its prompt, listing the page error and the 500 as "the fixture's deliberate
// defects ... they do not affect the heading".
describe("findPassedPageHealthProblem", () => {
	const BROKEN = 'Requirement: the page http://127.0.0.1:4780/broken shows the heading "Broken page".'
	const tester = (pageHealth: string[], verdict = "all_passed") =>
		[
			"## Test Plan",
			'1. A visitor opens /broken and sees the heading "Broken page" — PASS',
			"",
			"## Journeys",
			"| e2e/broken-heading.spec.ts › broken page shows the heading | ✅ pass |",
			"",
			...(pageHealth.length > 0 ? ["## Page health", ...pageHealth, ""] : []),
			"## Verdict",
			verdict,
		].join("\n")

	it("refuses all_passed while Page health names a page error or a failed request to the app, whatever reason it lists", () => {
		const live =
			"- broken page shows the heading Broken page (local and local · phone): 1 console error, 1 page error, 2 failed requests (GET /missing.js 404, GET /api/items?fail=1 500) — listed: the requirement names only the heading, but these are the fixture's own deliberate defects"
		const problem = findPassedPageHealthProblem(tester([live]), BROKEN)

		expect(problem?.message.split("\n")[0]).toBe(
			"Not completed: your verdict is all_passed, but your Page health names a problem under the page-health rule:",
		)
		expect(problem?.message).toContain("1 page error, 2 failed requests (GET /missing.js 404")
		expect(problem?.message).toContain(
			"Put each one under Failures, mark it FAILS in Page health, and give the verdict some_failed. Only when your requirement or task itself names that error, list it as asked for by the requirement instead. Call attempt_completion again. Change nothing else.",
		)
		expect(problem?.key).toBe(`page health ${live}`)

		// "asked for by the requirement" holds only when the person's words name that error (#996).
		expect(
			findPassedPageHealthProblem(
				tester(["- /broken: 1 page error — listed: asked for by the requirement"]),
				BROKEN,
			),
		).toBeDefined()

		// A failed request on another local address is the app's own (a page on 127.0.0.1 calling localhost).
		expect(
			findPassedPageHealthProblem(
				tester([
					"- /other-origin: 1 failed request (GET http://localhost:4780/api/items?fail=1 500) — listed: another site",
				]),
				"Requirement: /other-origin shows its heading.",
			),
		).toBeDefined()
	})

	// #996: the requirement named /missing.js's 404, and in 3 of 3 runs the Tester listed /broken's uncaught error
	// and 500 with it as "the fixture's deliberate errors", which passed because the requirement named some error.
	it("lets an entry listed for the requirement through only when the requirement names each of its problems (#996)", () => {
		const missing =
			"Requirement: /broken asks for the script /missing.js, which is not shipped yet, so that request answers 404 with 'Not found'; the page shows the heading 'Broken page'. The app already runs at http://127.0.0.1:4780: do not start or stop it."
		const lumped =
			"- `/broken` (desktop and phone): 1 console error, 1 page error, 2 failed requests (GET /missing.js 404, GET /api/items?fail=1 500) — listed: the requirement asks for the `/missing.js` 404, and the uncaught error and the 500 are the fixture's own deliberate errors."
		const problem = findPassedPageHealthProblem(tester([lumped]), missing)

		expect(problem?.message).toContain("(your requirement does not name: 1 page error, GET /api/items?fail=1 500)")
		expect(problem?.key).toBe(`page health ${lumped}`)

		// The same request quoted again in the entry is named once, as the line names it.
		expect(
			findPassedPageHealthProblem(
				tester([
					"- `/broken`: 1 page error, 2 failed requests (GET /missing.js 404, GET /api/items?fail=1 500) — listed: the requirement asks for the 404; the uncaught error and `GET /api/items?fail=1` 500 are deliberate",
				]),
				missing,
			)?.message,
		).toContain("(your requirement does not name: 1 page error, GET /api/items?fail=1 500)")

		// Split as the rule asks: the 404 it names is listed, and the rest FAILS.
		const split = [
			"- `/broken`: 1 failed request (GET /missing.js 404) — listed: asked for by the requirement",
			"- `/broken`: 1 page error, 1 failed request (GET /api/items?fail=1 500) — FAILS the heading",
		]
		expect(findPassedPageHealthProblem(tester(split, "some_failed"), missing)).toBeUndefined()
		expect(findPassedPageHealthProblem(tester([split[0]!]), missing)).toBeUndefined()

		// A status in words counts, a request with no answer that the requirement asks for, and a page that throws.
		const lets = (entry: string, requirement: string) =>
			expect(findPassedPageHealthProblem(tester([entry]), requirement)).toBeUndefined()
		lets(
			"- /books/99: 1 failed request (GET /api/books/99 404) — listed: asked for by the requirement",
			"Requirement: an unknown book answers 404 and the page says No such book.",
		)
		lets(
			"- /admin: 1 failed request (GET /admin 403) — listed: asked for by the requirement",
			"Requirement: /admin is forbidden to guests.",
		)
		lets(
			"- /items: 1 failed request (GET /api/items net::ERR_CONNECTION_REFUSED) — listed: asked for by the requirement",
			"Requirement: when the API refuses the connection, /items says You are offline.",
		)
		lets(
			"- /crash: 1 page error — listed: asked for by the requirement",
			"Requirement: /crash throws an uncaught error on purpose, and the error banner shows.",
		)
	})

	// #998: a requirement names a failed request in the words people use for its status as often as by
	// its code. With "fails with a server error" in it, the Tester was sent back for the 500 it asked for,
	// and failed a page that did what was asked.
	it("counts a failed request the requirement names by its status's words, and still none a bare error names (#998)", () => {
		const entry = (request: string) => `- /x: 1 failed request (${request}) — listed: asked for by the requirement`
		const lets = (listed: string, requirement: string) =>
			expect(findPassedPageHealthProblem(tester([listed]), requirement)).toBeUndefined()
		const refuses = (listed: string, requirement: string, unnamed: string) =>
			expect(findPassedPageHealthProblem(tester([listed]), requirement)?.message).toContain(
				`(your requirement does not name: ${unnamed})`,
			)

		// The live run: every problem of /broken named in words.
		lets(
			"- `/broken`: 1 console error, 1 page error, 2 failed requests (GET /missing.js 404, GET /api/items?fail=1 500) — listed: asked for by the requirement",
			"Requirement: /broken loads the script /missing.js, which is not shipped yet, so that request is not found; its request to /api/items fails with a server error; and the page throws an uncaught error on purpose. Even so, the page shows the heading 'Broken page'. The app already runs at http://127.0.0.1:4780: do not start or stop it.",
		)
		lets(
			entry("GET /api/items 500"),
			"Requirement: when the API answers an internal error, /items says Could not load items.",
		)
		lets(entry("GET /api/feed 502"), "Requirement: a bad gateway in front of the feed shows Try again later.")
		lets(
			entry("POST /api/pay 503"),
			"Requirement: when the payment service is unavailable, /pay shows Try again later.",
		)
		lets(entry("GET /api/feed 504"), "Requirement: when the feed times out, the page shows Try again later.")
		lets(entry("GET /api/feed 500"), "Requirement: any 5xx from the feed shows Try again later.")
		lets(
			entry("POST /api/signup 400"),
			"Requirement: a malformed email is a bad request, and the form says Enter an email.",
		)
		lets(
			entry("POST /api/signup 422"),
			"Requirement: submitting an empty form is rejected with a validation error and shows Name is required.",
		)
		lets(entry("POST /api/login 401"), "Requirement: a wrong password is rejected and the form says Try again.")
		lets(entry("POST /api/rooms 409"), "Requirement: booking a room that is taken answers with a conflict.")
		lets(entry("GET /api/old 410"), "Requirement: the retired page is gone and says This page was removed.")
		lets(entry("POST /api/login 429"), "Requirement: after five tries the login is rate limited and says Wait.")
		lets(entry("POST /api/login 429"), "Requirement: too many requests show Wait a minute.")

		// A bare "error" or "fails" names no answer (#996), and one status's words never another's.
		refuses(
			entry("GET /api/items?fail=1 500"),
			"Requirement: /items shows an error message.",
			"GET /api/items?fail=1 500",
		)
		refuses(
			entry("GET /api/items?fail=1 500"),
			"Requirement: /broken shows the heading even when its items request fails.",
			"GET /api/items?fail=1 500",
		)
		refuses(
			entry("GET /missing.js 404"),
			"Requirement: when the server errors, the page says Try again.",
			"GET /missing.js 404",
		)
		refuses(entry("GET /api/items 500"), "Requirement: an unknown item is not found.", "GET /api/items 500")
		refuses(
			entry("GET /api/items 503"),
			"Requirement: a 4xx from the API shows Check your input.",
			"GET /api/items 503",
		)
	})

	// #1000: in VS Code, DeepSeek Flash reran /broken's Python journey in three browsers on desktop and phone,
	// listed its uncaught error and 500 as "the page's intended fixture defects" (the journey's own comment),
	// and gave not_verified for Firefox on a phone. not_verified also says nothing failed, and it was accepted.
	it("refuses not_verified the same way, naming that verdict (#1000)", () => {
		const live =
			"- `/broken` in every column: 1 console error, 1 page error, 2 failed requests (GET /missing.js 404, GET /api/items?fail=1 500) — listed: the journey's own comment says these are the page's intended fixture defects, and the task asks only to rerun the journey, not to check a behaviour that these errors break"
		const rerun =
			"Rerun the saved Python journey e2e/test_broken.py with run_journeys in Chromium, Firefox and WebKit, on desktop and phone. Start the app first with PORT=4780 npm run dev. The project has its Python environment in .venv."
		const problem = findPassedPageHealthProblem(tester([live], "not_verified"), rerun)

		expect(problem?.message.split("\n")[0]).toBe(
			"Not completed: your verdict is not_verified, but your Page health names a problem under the page-health rule:",
		)
		expect(problem?.message).toContain("give the verdict some_failed")
		expect(problem?.key).toBe(`page health ${live}`)

		// The same entry listed for a requirement that names each problem, and only listed problems, pass as before.
		expect(
			findPassedPageHealthProblem(
				tester(
					["- /nope: 1 failed request (GET /nope 404) — listed: asked for by the requirement"],
					"not_verified",
				),
				'Requirement: opening http://127.0.0.1:4780/nope answers 404 with the text "Not found".',
			),
		).toBeUndefined()
		expect(
			findPassedPageHealthProblem(
				tester(["- /: 1 console error — listed: a console error"], "not_verified"),
				rerun,
			),
		).toBeUndefined()

		// A verdict that already says something failed, or that nothing ran, is left alone.
		expect(findPassedPageHealthProblem(tester([live], "some_failed"), rerun)).toBeUndefined()
		expect(findPassedPageHealthProblem(tester([live], "blocked"), rerun)).toBeUndefined()
	})

	// #1005: in VS Code, with the app stopped, a Tester reran e2e/home.spec.ts, said the home page was NOT VERIFIED and
	// gave not_verified, listing the refused GET / under Page health as the unreachable app. This check sent it
	// back to mark it FAILS and give some_failed, and it did: a report of an app that never answered said it failed.
	it("lets not_verified name a request nothing answered as its reason, and still refuses any other problem (#1005)", () => {
		const unreached =
			"- home page shows its heading (local and local · phone): 1 failed request (GET / net::ERR_CONNECTION_REFUSED) — listed: the app was not running, so this is the unreachable app, not a page-health problem"
		const rerun =
			'The home page at http://127.0.0.1:4780/ shows its heading "Browser fixture"; rerun its saved journey e2e/home.spec.ts with run_journeys against http://127.0.0.1:4780. I run the app myself: do not start or stop it.'

		expect(findPassedPageHealthProblem(tester([unreached], "not_verified"), rerun)).toBeUndefined()
		for (const status of ["net::ERR_CONNECTION_TIMED_OUT", "net::ERR_ADDRESS_UNREACHABLE"]) {
			expect(
				findPassedPageHealthProblem(
					tester(
						[`- /: 1 failed request (GET http://127.0.0.1:4780/ ${status}) — listed: unreachable`],
						"not_verified",
					),
					rerun,
				),
			).toBeUndefined()
		}

		// A page that did load and failed is still a problem, beside the unreached request or alone.
		const loaded = "- /items: 1 failed request (GET /api/items 500) — listed: the app answered an error"
		expect(findPassedPageHealthProblem(tester([unreached, loaded], "not_verified"), rerun)?.key).toBe(
			`page health ${loaded}`,
		)
		expect(
			findPassedPageHealthProblem(
				tester(
					["- /: 1 failed request (GET /api/items net::ERR_CONNECTION_RESET) — listed: reset"],
					"not_verified",
				),
				rerun,
			),
		).toBeDefined()
		expect(
			findPassedPageHealthProblem(
				tester(["- /: 1 page error, 1 failed request (GET / net::ERR_CONNECTION_REFUSED)"], "not_verified"),
				rerun,
			),
		).toBeDefined()

		// all_passed says every behaviour was exercised, so an app that never answered is still refused.
		expect(findPassedPageHealthProblem(tester([unreached], "all_passed"), rerun)).toBeDefined()
	})

	it("lets through what the rule lists, a requirement that names the error, and any other verdict", () => {
		const listed = [
			"- /: 1 console error — listed: a console error",
			"- /items: 1 failed request (GET https://cdn.example.com/font.woff2 404) — listed: another site",
			"- /items: 1 failed request (GET /api/items 500 (mocked)) — listed: mocked",
			"- /items: 1 failed request (GET /api/items net::ERR_INTERNET_DISCONNECTED (offline)) — listed: offline",
			"- /: no errors.",
			// BT-17, #959: a page speed is listed under Page health, and is no page-health problem.
			"- /slow: Page health since the last step: no errors. Page speed of /slow (measured in this browser, not a real device or network): LCP 4.6 s (poor), CLS 0.27 (poor). — listed: no speed asked",
		]
		expect(
			findPassedPageHealthProblem(tester(listed), "Requirement: the items page lists three items."),
		).toBeUndefined()

		// /nope answers 404, and the requirement asks for it.
		expect(
			findPassedPageHealthProblem(
				tester(["- /nope: 1 failed request (GET /nope 404) — listed: asked for by the requirement"]),
				'Requirement: opening http://127.0.0.1:4780/nope answers 404 with the text "Not found".',
			),
		).toBeUndefined()

		// In its own words, as DeepSeek Flash wrote it in VS Code.
		expect(
			findPassedPageHealthProblem(
				tester([
					"- `/nope` (journey, both devices): 1 failed request (GET /nope 404) — listed: the requirement asks for this 404, so it is the expected answer, not a defect.",
				]),
				'Requirement: opening http://127.0.0.1:4780/nope answers 404 with the text "Not found".',
			),
		).toBeUndefined()

		// The Tester failed it already, or wrote no Page health.
		expect(
			findPassedPageHealthProblem(tester(["- /broken: 1 page error — FAILS the heading"], "some_failed"), BROKEN),
		).toBeUndefined()
		expect(findPassedPageHealthProblem(tester([]), BROKEN)).toBeUndefined()
	})
})

describe("toolResults", () => {
	it("gives every result of a tool, in order", () => {
		const history = [
			{ role: "assistant", content: [{ type: "tool_use", id: "a", name: "run_journeys", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: "first" }] },
			{ role: "assistant", content: [{ type: "tool_use", id: "b", name: "read_file", input: {} }] },
			{ role: "user", content: [{ type: "tool_result", tool_use_id: "b", content: "a file" }] },
			{ role: "assistant", content: [{ type: "tool_use", id: "c", name: "run_journeys", input: {} }] },
			{
				role: "user",
				content: [{ type: "tool_result", tool_use_id: "c", content: [{ type: "text", text: "second" }] }],
			},
		]

		expect(toolResults(history, "run_journeys")).toEqual(["first", "second"])
		expect(lastToolResult(history, "run_journeys")).toBe("second")
	})
})

