// Ported from the Nexgile Coding Agent (src/core/tools/helpers/__tests__).
import { describe, expect, it, afterEach, beforeEach, afterAll, beforeAll } from "bun:test"
import { execFileSync } from "child_process"
import * as fs from "fs"
import * as os from "os"
import * as path from "path"

import type { NexgileMessage } from "../messages.ts"

import { describeUncheckedActionPins, findUncheckedActionPins } from "../action-pins.ts"

// Live DevOps runs wrote every action version in their workflows from memory, after a
// rule against it, and one claimed a `git ls-remote` it never ran.

const WORKFLOW = [
	"name: CI",
	"on: [push]",
	"jobs:",
	"  test:",
	"    runs-on: ubuntu-latest",
	"    steps:",
	"      - uses: actions/checkout@v5",
	"      - name: Node",
	'        uses: "actions/setup-node@v5"',
	"      - uses: dorny/paths-filter/sub@de90cc6fb38fc0963ad72b210f1f284cd68cea36 # v3.0.2",
	"      - uses: ./.github/actions/local",
	"      - uses: docker://alpine:3.20",
].join("\n")

let ts = 0
const ask = (kind: string, text: string): NexgileMessage =>
	({ ts: ++ts, type: "ask", ask: kind, text }) as NexgileMessage
const wrote = (file: string, content = WORKFLOW) =>
	ask("tool", JSON.stringify({ tool: "newFileCreated", path: file, content }))
const ran = (command: string) => ask("command", command)

describe("findUncheckedActionPins", () => {
	let cwd: string

	beforeEach(() => {
		cwd = fs.mkdtempSync(path.join(os.tmpdir(), "action-pins-"))
		fs.mkdirSync(path.join(cwd, ".github", "workflows"), { recursive: true })
		fs.writeFileSync(path.join(cwd, ".github", "workflows", "ci.yml"), WORKFLOW)
	})

	afterEach(() => {
		fs.rmSync(cwd, { recursive: true, force: true })
	})

	it("lists every action version in a workflow the task wrote that nothing looked up", async () => {
		const found = await findUncheckedActionPins(cwd, [wrote(".github/workflows/ci.yml")])

		expect(found).toEqual([
			{ action: "actions/checkout", ref: "v5", file: ".github/workflows/ci.yml" },
			{ action: "actions/setup-node", ref: "v5", file: ".github/workflows/ci.yml" },
			{
				action: "dorny/paths-filter",
				ref: "de90cc6fb38fc0963ad72b210f1f284cd68cea36",
				file: ".github/workflows/ci.yml",
			},
		])
	})

	it("counts a command or a tool call that names the action as a lookup, but not the write itself", async () => {
		const found = await findUncheckedActionPins(cwd, [
			wrote(".github/workflows/ci.yml"),
			ran("git ls-remote --tags https://github.com/actions/checkout"),
			ask("tool", JSON.stringify({ tool: "webFetch", url: "https://github.com/Dorny/Paths-Filter/releases" })),
		])

		expect(found.map(({ action }) => action)).toEqual(["actions/setup-node"])
	})

	it("leaves alone the versions the last commit already has", async () => {
		const git = (...args: string[]) =>
			execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...args], {
				cwd,
				stdio: "ignore",
			})
		git("init", "-q")
		git("add", ".")
		git("commit", "-q", "-m", "ci")
		fs.writeFileSync(
			path.join(cwd, ".github", "workflows", "ci.yml"),
			`${WORKFLOW}\n      - uses: actions/cache@v4\n`,
		)

		const found = await findUncheckedActionPins(cwd, [
			ask(
				"tool",
				JSON.stringify({ tool: "appliedDiff", path: ".github/workflows/ci.yml", diff: "1 edit operation" }),
			),
		])

		expect(found).toEqual([{ action: "actions/cache", ref: "v4", file: ".github/workflows/ci.yml" }])
	})

	it("has nothing to say when the task wrote no workflow", async () => {
		fs.writeFileSync(path.join(cwd, "app.js"), "// uses: actions/checkout@v5\n")

		expect(await findUncheckedActionPins(cwd, [wrote("app.js", "x")])).toEqual([])
		expect(await findUncheckedActionPins(cwd, [ran("cat .github/workflows/ci.yml")])).toEqual([])
	})

	// Three of four live DevOps runs listed the tags (v7.0.1 …) and then pinned the v4 they
	// remembered.
	it("lists a looked-up pin whose major is older than a stable release the lookup printed", async () => {
		const output = (text: string): NexgileMessage =>
			({ ts: ++ts, type: "say", say: "command_output", text }) as NexgileMessage
		const tags = (...versions: string[]) =>
			versions.map((version, i) => `${String(i).repeat(40).slice(0, 40)}\trefs/tags/${version}`).join("\n")

		const found = await findUncheckedActionPins(cwd, [
			wrote(".github/workflows/ci.yml"),
			ran("git ls-remote --tags https://github.com/actions/checkout"),
			output(tags("v4.2.2", "v5.0.0", "v6.0.0", "v7.0.0-beta.1")),
			ran("git ls-remote --tags https://github.com/actions/setup-node"),
			output(tags("v4.4.0", "v5.0.0")),
			ran("gh api repos/dorny/paths-filter/releases --jq '.[].tag_name'"),
			output('[{"tag_name": "v3.0.2"}, {"tag_name": "v4.0.3"}]'),
		])

		expect(found).toEqual([
			{ action: "actions/checkout", ref: "v5", file: ".github/workflows/ci.yml", newer: "v6.0.0", pinned: "v5" },
			{
				action: "dorny/paths-filter",
				ref: "de90cc6fb38fc0963ad72b210f1f284cd68cea36",
				file: ".github/workflows/ci.yml",
				newer: "v4.0.3",
				pinned: "v3.0.2",
			},
		])

		const message = describeUncheckedActionPins(found)

		expect(message).toContain("- actions/checkout@v5 (v5) in .github/workflows/ci.yml: the lookup lists v6.0.0")
		expect(message).toContain("or say in your result why this project needs the older one")
		expect(message).not.toContain("no command or tool in this task looked up")
	})

	it("tells the model what to look up", () => {
		const message = describeUncheckedActionPins([
			{ action: "actions/checkout", ref: "v5", file: ".github/workflows/ci.yml" },
		])

		expect(message).toContain("- actions/checkout@v5 in .github/workflows/ci.yml")
		expect(message).toContain("git ls-remote --tags --sort=v:refname https://github.com/actions/checkout")
		expect(message).toContain("name them in your result as not checked")
	})
})
