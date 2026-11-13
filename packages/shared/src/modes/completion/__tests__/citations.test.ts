// Ported from the Nexgile Coding Agent (src/core/tools/helpers/__tests__).
import { describe, expect, it, afterEach, beforeEach, afterAll, beforeAll } from "bun:test"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"

import { citedName, describeMisplacedCitations, findMisplacedCitations } from "../citations.ts"

// A completion's links name code and open a line. After its own edit, a model
// cites the line the code used to be on: a live Dev run linked `max()` to
// line 9 when its edit had moved it to line 12, in both runs.

const STATS = [
	"// Small statistics helpers.",
	"",
	"function sum(nums) {",
	"\treturn nums.reduce((a, b) => a + b, 0)",
	"}",
	"",
	"function mean(nums) {",
	"\tif (nums.length === 0) return 0",
	"\treturn sum(nums) / nums.length",
	"}",
	"",
	"function max(nums) {",
	"\treturn Math.max(...nums)",
	"}",
	"",
	"module.exports = { sum, mean, max }",
].join("\n")

describe("findMisplacedCitations", () => {
	let cwd: string

	beforeEach(() => {
		cwd = fs.mkdtempSync(path.join(os.tmpdir(), "citations-"))
		fs.mkdirSync(path.join(cwd, "src"))
		fs.writeFileSync(path.join(cwd, "src", "stats.js"), STATS)
	})

	afterEach(() => {
		fs.rmSync(cwd, { recursive: true, force: true })
	})

	it("finds a link to the line the code was on before the edit, and says where it is now", async () => {
		const found = await findMisplacedCitations(cwd, "Added [`max()`](src/stats.js:9) next to `mean`.")

		expect(found).toEqual([
			{
				link: "[`max()`](src/stats.js:9)",
				name: "max",
				file: "src/stats.js",
				line: 9,
				lineText: "return sum(nums) / nums.length",
				foundAt: [12, 13, 16],
				lineCount: 16,
			},
		])
	})

	it("accepts links whose line holds the code they name", async () => {
		const text = [
			"- [`max()`](src/stats.js:12) returns the largest value",
			"- [`mean`](src/stats.js:7) handles an empty list on [`nums.length`](src/stats.js:8)",
			"- [`Stats.sum()`](src/stats.js:3)",
			"- a range: [`max`](src/stats.js:11-13), a column: [`sum`](src/stats.js:9:9)",
		].join("\n")

		expect(await findMisplacedCitations(cwd, text)).toEqual([])
	})

	it("leaves alone links to other folders and web pages, and links that name no code on a line the file has", async () => {
		const text = [
			"[`src/stats.js`](src/stats.js:1)",
			"[`stats.js`](src/stats.js:4)",
			"[`the mean helper`](src/stats.js:2)",
			"[`max()`](../elsewhere/stats.js:2)",
			"[docs](https://example.com/page:2), [mail](mailto:a@example.com), [top](#usage), [home](~/notes.md)",
			"[`src`](src/), [`src/stats.js`](src/stats.js), [`stats`](./src/stats.js#L3)",
		].join("\n")

		expect(await findMisplacedCitations(cwd, text)).toEqual([])
	})

	// Live Code Reviewer and Merge Resolver runs linked a pull request's files from a folder on
	// main, where they do not exist: the links opened nothing.
	it("finds a link to a file this folder does not have, with or without a line", async () => {
		const found = await findMisplacedCitations(
			cwd,
			"The PR adds [`src/csv.js:5`](src/csv.js:5) and [`src/csv.js`](src/csv.js); see [`max()`](src/stats.js:12).",
		)

		expect(found).toEqual([
			expect.objectContaining({
				link: "[`src/csv.js:5`](src/csv.js:5)",
				file: "src/csv.js",
				line: 5,
				problem: "missing",
			}),
			expect.objectContaining({
				link: "[`src/csv.js`](src/csv.js)",
				file: "src/csv.js",
				line: 0,
				problem: "missing",
			}),
		])

		const message = describeMisplacedCitations(found)

		expect(message).toContain("- [`src/csv.js:5`](src/csv.js:5): this folder has no src/csv.js.")
		expect(message).toContain("write its path and line in inline code instead of a link")
	})

	// A live DB Architect result linked [`switch_mode`] (a tool's name) to its schema file.
	it("finds a link without a line whose code label the file does not hold anywhere", async () => {
		fs.mkdirSync(path.join(cwd, "config"))
		fs.writeFileSync(path.join(cwd, "config", "app.json"), '{ "port": 8080 }\n')

		const found = await findMisplacedCitations(
			cwd,
			[
				"- Switch with [`switch_mode`](src/stats.js) to Code.",
				"- [`mean`](src/stats.js), [`Stats.max()`](src/stats.js) and [`config`](config/app.json) are fine.",
				"- So are [here](src/stats.js) and [switch_mode](src/stats.js): prose labels are not code.",
			].join("\n"),
		)

		expect(found).toEqual([
			expect.objectContaining({ link: "[`switch_mode`](src/stats.js)", name: "switch_mode", problem: "absent" }),
		])
		expect(describeMisplacedCitations(found)).toContain(
			"- [`switch_mode`](src/stats.js): `switch_mode` does not appear in src/stats.js.",
		)
		expect(describeMisplacedCitations(found)).toContain(
			"A name no file here holds (a tool, a command, a setting) is inline code",
		)
	})

	it("leaves alone a file the sentence says was deleted or moved, prose in brackets, and examples", async () => {
		const text = [
			"- Deleted [`src/old.js`](src/old.js) and moved [`lib/a.js`](lib/a.js) to `src/a.js`.",
			"- [the next part](as described below)",
			"- Write links as `[name](src/csv.js:5)`.",
			"```md",
			"[`src/csv.js`](src/csv.js:5)",
			"```",
		].join("\n")

		expect(await findMisplacedCitations(cwd, text)).toEqual([])
	})

	// A live Merge Resolver run linked [`src/export settings.js`](src/export settings.js:3): the
	// chat shows a path with a raw space as text, and the old pattern never checked it.
	it("finds a path with a raw space, and checks a path written with %20 or in angle brackets", async () => {
		fs.writeFileSync(path.join(cwd, "src", "export settings.js"), "// Export limits.\nconst MAX_ROWS = 5000\n")

		const found = await findMisplacedCitations(
			cwd,
			[
				"- [`src/export settings.js`](src/export settings.js:2)",
				"- [`MAX_ROWS`](src/export%20settings.js:2) and [`MAX_ROWS`](src/export%20settings.js:1)",
				"- [`src/export settings.js`](<src/export settings.js>)",
			].join("\n"),
		)

		expect(found).toEqual([
			expect.objectContaining({ link: "[`src/export settings.js`](src/export settings.js:2)", problem: "space" }),
			expect.objectContaining({
				link: "[`MAX_ROWS`](src/export%20settings.js:1)",
				name: "MAX_ROWS",
				file: "src/export settings.js",
				foundAt: [2],
			}),
		])
		expect(describeMisplacedCitations(found)).toContain("write each space in the link's path as %20")
	})

	it("finds a link past the end of the file", async () => {
		const [found] = await findMisplacedCitations(cwd, "[`max`](src/stats.js:40)")

		expect(found).toMatchObject({ line: 40, lineText: undefined, foundAt: [12, 13, 16] })
		expect(describeMisplacedCitations([found!])).toContain("src/stats.js has fewer than 40 lines (it has 16)")
	})

	// Live PR Fixer runs linked their fix as [`src/csv.js`](src/csv.js:2) after switching the folder
	// back to main, where that line holds other code, and a Code Reviewer labelled its links with
	// the path and line. A label that is the file names no code, so these went unchecked.
	it("checks a link labelled with its file against the code written just before it", async () => {
		const text = [
			"- Added `max()` to [`src/stats.js`](src/stats.js:9).",
			"- The `mean` helper in [`src/stats.js`](src/stats.js:7) is unchanged.",
			"- `sum` — [`src/stats.js:6`](src/stats.js:6)",
		].join("\n")

		expect(await findMisplacedCitations(cwd, text)).toEqual([
			expect.objectContaining({ link: "[`src/stats.js`](src/stats.js:9)", name: "max", foundAt: [12, 13, 16] }),
			expect.objectContaining({ link: "[`src/stats.js:6`](src/stats.js:6)", name: "sum", foundAt: [3, 9, 16] }),
		])
	})

	it("accepts a link labelled with its file whose line holds the code written before it", async () => {
		const text = [
			"- Added `max()` to [`src/stats.js`](src/stats.js:12).",
			"- `sum` — [`src/stats.js:3`](src/stats.js:3), and `mean` (",
			"  [`src/stats.js`](src/stats.js:7-9))",
		].join("\n")

		expect(await findMisplacedCitations(cwd, text)).toEqual([])
	})

	it("does not look for code the sentence removed, code far from the link, or a longer expression", async () => {
		const text = [
			"- Removed the unused `median` helper in [`src/stats.js`](src/stats.js:2).",
			"- `median` was deleted, and the rest of the helpers stay in [`src/stats.js`](src/stats.js:2).",
			"- `npm test` passes in [`src/stats.js`](src/stats.js:2).",
			"- The same `sum` vs `max` defect I flagged at [`src/stats.js:9`](src/stats.js:9).",
			"- It only uses `Math.max(...nums).toFixed(2).length` in [`src/stats.js`](src/stats.js:12).",
		].join("\n")

		expect(await findMisplacedCitations(cwd, text)).toEqual([])
	})

	it("lets code named before a link sit on a line next to the one cited", async () => {
		expect(
			await findMisplacedCitations(
				cwd,
				"An empty list returns `0` from `mean` ([`src/stats.js`](src/stats.js:8)).",
			),
		).toEqual([])
		expect(await findMisplacedCitations(cwd, "`max` ([`src/stats.js`](src/stats.js:14))")).toEqual([])
		expect(await findMisplacedCitations(cwd, "`max` ([`src/stats.js`](src/stats.js:10))")).toHaveLength(1)
	})

	it("finds a link that names no code past the end of the file, counting a final line break as no line", async () => {
		fs.writeFileSync(path.join(cwd, "src", "short.js"), "const a = 1\nconst b = 2\n")

		const found = await findMisplacedCitations(
			cwd,
			"See [`src/short.js`](src/short.js:3), [`short.js`](src/short.js:2) and [the notes](src/short.js:9).",
		)

		expect(found).toEqual([
			{
				link: "[`src/short.js`](src/short.js:3)",
				name: undefined,
				file: "src/short.js",
				line: 3,
				lineText: undefined,
				foundAt: [],
				lineCount: 2,
			},
			expect.objectContaining({ link: "[the notes](src/short.js:9)", name: undefined, lineCount: 2 }),
		])
		expect(describeMisplacedCitations(found)).toContain(
			"- [`src/short.js`](src/short.js:3): src/short.js has fewer than 3 lines (it has 2).",
		)
		expect(describeMisplacedCitations(found)).toContain("link the file without a line")
	})

	// A live Dev run linked `module.exports` to line 29 of a 28-line file: code named before a link
	// may sit on a line next to the one cited, but a line the file does not have opens nothing.
	it("finds a link past the end of the file when the code it names is on the last line", async () => {
		const found = await findMisplacedCitations(
			cwd,
			"`max` ([`src/stats.js`](src/stats.js:17)), and `module.exports` in [`src/stats.js`](src/stats.js:18).",
		)

		expect(found).toEqual([
			expect.objectContaining({ line: 17, name: "max", lineText: undefined, foundAt: [12, 13, 16] }),
			expect.objectContaining({ line: 18, name: "exports", lineText: undefined, foundAt: [16] }),
		])
		expect(describeMisplacedCitations(found)).toContain(
			"src/stats.js has fewer than 17 lines (it has 16); `max` is on line 12, 13, 16.",
		)
	})

	// A live Reviewer wrote "(no `engines` field in [`package.json`](package.json:1), no `.nvmrc`)" and
	// was told `engines` does not appear in that file, which is what it said.
	it("does not look for code the clause says is not there", async () => {
		fs.writeFileSync(path.join(cwd, "package.json"), '{\n  "name": "stats"\n}\n')

		const text = [
			"- Node version: not pinned (no `engines` field in [`package.json`](package.json:1), no `.nvmrc`).",
			"- There is no [`engines`](package.json) field, and `max` is not exported from [`src/stats.js`](src/stats.js:3).",
		].join("\n")

		expect(await findMisplacedCitations(cwd, text)).toEqual([])
		expect(
			await findMisplacedCitations(
				cwd,
				"Added `engines` to [`package.json`](package.json:1) and [`engines`](package.json).",
			),
		).toEqual([
			expect.objectContaining({ link: "[`package.json`](package.json:1)", name: "engines", foundAt: [] }),
			expect.objectContaining({ link: "[`engines`](package.json)", problem: "absent" }),
		])
	})

	// A live Spec Sync result wrote "The only commit was `f9c432b` in [`src/server.js`](src/server.js:19)"
	// and was told `f9c432b` does not appear in that file; `19884e5` in the same place passed.
	it("does not look for a commit written before a link, and says a commit label is no code", async () => {
		const text = [
			"- The only commit was `f9c432b` in [`src/stats.js`](src/stats.js:12).",
			"- Commit `b09d776`: [`src/stats.js`](src/stats.js:3), and `19884e5` in [`src/stats.js`](src/stats.js:7).",
		].join("\n")

		expect(await findMisplacedCitations(cwd, text)).toEqual([])

		const found = await findMisplacedCitations(cwd, "[`f9c432b`](src/stats.js:12) and [`19884e5`](src/stats.js)")

		expect(found).toEqual([
			expect.objectContaining({ link: "[`f9c432b`](src/stats.js:12)", name: "f9c432b", foundAt: [] }),
			expect.objectContaining({ link: "[`19884e5`](src/stats.js)", problem: "absent" }),
		])
		expect(describeMisplacedCitations(found)).toContain(
			"`f9c432b` is a commit, not code in that file: write it in inline code, and link the file by its path.",
		)
		expect(describeMisplacedCitations(found)).toContain("`19884e5` is a commit, not code in src/stats.js")
	})

	it("tells the model each line as it is now and where the name is", async () => {
		const found = await findMisplacedCitations(cwd, "[`max()`](src/stats.js:9) and [`median`](src/stats.js:3)")
		const message = describeMisplacedCitations(found)

		expect(message).toContain(
			"- [`max()`](src/stats.js:9): line 9 of src/stats.js is `return sum(nums) / nums.length`; `max` is on line 12, 13, 16.",
		)
		expect(message).toContain("`median` does not appear in that file.")
		expect(message).toContain("call attempt_completion again")
	})
})

describe("findMisplacedCitations on a workflow", () => {
	let cwd: string

	beforeEach(() => {
		cwd = fs.mkdtempSync(path.join(os.tmpdir(), "citations-ci-"))
		fs.writeFileSync(
			path.join(cwd, "ci.yml"),
			[
				"name: ci",
				"on: [push]",
				"jobs:",
				"  test:",
				"    runs-on: ubuntu-latest",
				"    steps:",
				"      - uses: actions/checkout@08c6903cd8c0fde910a37f88322edcfb5dd907a8 # v5.0.0",
				"      - uses: dorny/paths-filter@de90cc6fb38fc0963ad72b210f1f284cd68cea36 # v3.0.2",
				"      - run: npm test",
			].join("\n"),
		)
	})

	afterEach(() => {
		fs.rmSync(cwd, { recursive: true, force: true })
	})

	// A live DevOps run linked [`dorny/paths-filter`](ci.yml:26) to a line three below the one
	// that uses it.
	it("checks a link labelled with an action against the line that uses it", async () => {
		expect(
			await findMisplacedCitations(
				cwd,
				"Pinned [`actions/checkout@v5`](ci.yml:7) and [`dorny/paths-filter`](ci.yml:8).",
			),
		).toEqual([])

		expect(await findMisplacedCitations(cwd, "Path filtering uses [`dorny/paths-filter`](ci.yml:9).")).toEqual([
			expect.objectContaining({ name: "dorny/paths-filter", line: 9, foundAt: [8] }),
		])
	})
})

describe("citedName", () => {
	it("takes an action or scoped package a label names, without its version", () => {
		expect(citedName("dorny/paths-filter", "ci.yml")).toBe("dorny/paths-filter")
		expect(citedName("actions/checkout@v4", "ci.yml")).toBe("actions/checkout")
		expect(citedName("@acme/auth-middleware@2.3.0", "package.json")).toBe("@acme/auth-middleware")
	})

	it("has none for a label that is a path to the linked file or its folder", () => {
		expect(citedName("src/utils", "src/utils/index.js")).toBeUndefined()
		expect(citedName("lib/stats", "lib/stats.js")).toBeUndefined()
		expect(citedName("docs/guide.md", "README.md")).toBeUndefined()
	})

	it("takes the code name a label promises", () => {
		expect(citedName("max()", "src/stats.js")).toBe("max")
		expect(citedName("Inventory.add()", "src/inventory.js")).toBe("add")
		expect(citedName("Foo::bar", "src/foo.rs")).toBe("bar")
		expect(citedName("MAX_RETRIES", "config.js")).toBe("MAX_RETRIES")
		expect(citedName("$scope", "app.js")).toBe("$scope")
	})

	it("has none for a file name or for prose", () => {
		expect(citedName("src/stats.js", "src/stats.js")).toBeUndefined()
		expect(citedName("stats.js", "src/stats.js")).toBeUndefined()
		expect(citedName("stats", "src/stats.js")).toBeUndefined()
		expect(citedName("the retry loop", "src/client.js")).toBeUndefined()
		expect(citedName("a + b", "src/stats.js")).toBeUndefined()
	})
})
