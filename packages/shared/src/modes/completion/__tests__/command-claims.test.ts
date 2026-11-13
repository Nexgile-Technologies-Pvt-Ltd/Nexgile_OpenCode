// Ported from the Nexgile Coding Agent (src/core/tools/helpers/__tests__).
import { describe, expect, it, afterEach, beforeEach, afterAll, beforeAll } from "bun:test"
import type { NexgileMessage } from "../messages.ts"

import { describeUnrunCommandClaims, findUnrunCommandClaims } from "../command-claims.ts"

// Live runs reported commands that never ran: an Issue Writer answer said its duplicate search
// "failed with exit code 4" when only `gh auth status` and `gh label list` had run, and a DevOps
// result said a pin was "verified with `git ls-remote`" with no command at all.

let ts = 0
const ran = (command: string): NexgileMessage =>
	({ ts: ++ts, type: "ask", ask: "command", text: command }) as NexgileMessage

const ISSUE_WRITER =
	'No, I did not check for duplicates. I tried, but the search could not run: `gh issue list --repo acme/widget --state all --search "exports annoying" --limit 10 --json number,title,state,url` failed with exit code 4 and "To get started with GitHub CLI, please run: gh auth login", because `gh` is not logged in.'

describe("findUnrunCommandClaims", () => {
	it("finds a command reported as failed that never ran, although other gh commands did", () => {
		const claims = findUnrunCommandClaims(ISSUE_WRITER, [
			ran("gh auth status"),
			ran("gh label list --repo acme/widget"),
		])

		expect(claims.map(({ command }) => command)).toEqual([
			'gh issue list --repo acme/widget --state all --search "exports annoying" --limit 10 --json number,title,state,url',
		])
	})

	it("accepts the claim once a command with the same program, subcommand and numbers ran", () => {
		expect(
			findUnrunCommandClaims(ISSUE_WRITER, [
				ran('gh issue list --repo acme/widget --search "exports" --limit 10'),
			]),
		).toEqual([])
		expect(
			findUnrunCommandClaims(ISSUE_WRITER, [
				ran('gh issue list --repo acme/widget --search "exports" --limit 30'),
			]),
		).toEqual([expect.objectContaining({ otherArguments: true })])
	})

	it("finds a lookup a result says verified a version", () => {
		const result =
			"`actions/checkout` is pinned to v5, which I verified with `git ls-remote --tags https://github.com/actions/checkout`."

		expect(findUnrunCommandClaims(result, [ran("git status --porcelain")])).toHaveLength(1)
		expect(
			findUnrunCommandClaims(result, [ran("git ls-remote --tags https://github.com/actions/checkout")]),
		).toEqual([])
	})

	it("matches a run that spells the command differently", () => {
		expect(findUnrunCommandClaims("`npm test` passed: 42 tests.", [ran("npm test -- --run")])).toEqual([])
		expect(findUnrunCommandClaims("`python -m pytest -q` passed.", [ran("python3 -m pytest -q tests")])).toEqual([])
		expect(findUnrunCommandClaims("`pytest` printed 3 failures.", [ran("cd app && pytest -x")])).toEqual([])
	})

	it("leaves alone a command the result only suggests, supposes or says it did not run", () => {
		const messages: NexgileMessage[] = []

		expect(findUnrunCommandClaims("Run `npm test` to check it.", messages)).toEqual([])
		expect(findUnrunCommandClaims("If `npm test` fails, read the first error.", messages)).toEqual([])
		expect(findUnrunCommandClaims("I did not run `npm test`, so the result is not verified.", messages)).toEqual([])
		expect(findUnrunCommandClaims("Tests pass. `npm run lint` was not part of the task.", messages)).toEqual([])
	})

	it("checks only inline code that starts with a known program and has more than one word", () => {
		const messages: NexgileMessage[] = []

		expect(findUnrunCommandClaims("`toCsv([], [])` returned an empty string.", messages)).toEqual([])
		expect(findUnrunCommandClaims("`package.json` lists 3 dependencies.", messages)).toEqual([])
		expect(findUnrunCommandClaims("`gh` printed nothing.", messages)).toEqual([])
		expect(findUnrunCommandClaims("`node scripts/check.mjs` printed ok.", messages)).toHaveLength(1)
	})

	// Round-3 answers that told the truth, which a sentence-wide check refused.
	it("leaves alone commands a clause only names, and output quoted as code", () => {
		const view = [ran("npm view tasknote")]

		expect(
			findUnrunCommandClaims(
				"I checked `npm view tasknote`, which returned a 404, so the package is not published; the README documents `npm link` (using the `bin` entry) and running `node bin/tasknote.js` directly.",
				view,
			),
		).toEqual([])
		expect(
			findUnrunCommandClaims(
				"`npm view tasknote` failed with exit code 1 and printed `npm error code E404` / `npm error 404 'tasknote@*' is not in this registry.`",
				view,
			),
		).toEqual([])
		expect(
			findUnrunCommandClaims(
				"So every command in the README — `npm link`, `npm test` — is **not verified**.",
				view,
			),
		).toEqual([])
		expect(
			findUnrunCommandClaims("- No `pip install` stage because `requirements.txt` lists no dependencies.", view),
		).toEqual([])
		expect(
			findUnrunCommandClaims(
				"`cargo` is installed, but the output folder has no `Cargo.toml`, so `cargo build` has nothing to build.",
				view,
			),
		).toEqual([])
		expect(
			findUnrunCommandClaims(
				'The GitHub CLI is not logged in (`gh auth status` reports "You are not logged into any GitHub hosts"), so `gh issue create` could not run.',
				[ran("gh auth status")],
			),
		).toEqual([])
	})

	it("leaves alone an arrow that says what a command runs, and inline code a report shortened", () => {
		expect(findUnrunCommandClaims("- **Development** (`npm test` → `node --test test/`).", [])).toEqual([])
		expect(
			findUnrunCommandClaims('- `python3 -c "import yaml; ..."` → parsed OK', [
				ran(`python3 -c "import yaml; yaml.safe_load(open('openapi.yaml'))"`),
			]),
		).toEqual([])
		expect(
			findUnrunCommandClaims('- `python3 -c "import yaml; ..."` → parsed OK', [ran("python3 app.py")]),
		).toHaveLength(1)
	})

	it("counts a command an npm script runs as run when the script ran", () => {
		const scripts = { test: "node test/csv.test.js", lint: "node --check src/csv.js" }
		const result =
			"Checks run in this folder: `npm test` → `csv tests passed` (exit 0); `node --check src/csv.js` → no output (exit 0)."

		expect(findUnrunCommandClaims(result, [ran("npm test"), ran("npm run lint")], scripts)).toEqual([])
		expect(findUnrunCommandClaims(result, [ran("npm test")], scripts).map(({ command }) => command)).toEqual([
			"node --check src/csv.js",
		])
		expect(
			findUnrunCommandClaims(
				"I ran `npm test` (the project's script, which is `node test/csv.test.js`), and it exited with code 0.",
				[ran("npm test")],
			),
		).toEqual([])
	})

	it("counts a command an MCP tool call or a teammate's message names as run", () => {
		const mcp = {
			ts: ++ts,
			type: "ask",
			ask: "use_mcp_server",
			text: JSON.stringify({
				type: "use_mcp_tool",
				serverName: "shell",
				toolName: "run",
				arguments: JSON.stringify({ command: "npm test -- --run" }),
			}),
		} as NexgileMessage
		const teammate = {
			ts: ++ts,
			type: "say",
			say: "team_message",
			text: JSON.stringify({ from: "backend", to: "lead", text: "Ran `cargo test`: 12 passed." }),
		} as NexgileMessage

		expect(findUnrunCommandClaims("`npm test` passed: 42 tests.", [mcp])).toEqual([])
		expect(findUnrunCommandClaims("The backend's `cargo test` passed: 12 tests.", [teammate])).toEqual([])
		expect(findUnrunCommandClaims("`cargo build` failed with 2 errors.", [teammate])).toHaveLength(1)
	})

	it("does not check a task that delegated work: the subtask's commands are not in its messages", () => {
		const delegated = [{ ts: ++ts, type: "say", say: "subtask_result", text: "done" } as NexgileMessage]

		expect(findUnrunCommandClaims("The tester's `npm test` passed: 6 of 6.", delegated)).toEqual([])
	})

	// A live Dependency Upgrader run wrote "I dry-ran this with the project's Python (`python -m pip
	// install --dry-run "requests==2.25.1" …`)": the bracket hid the clause that says it ran, and
	// the only dry-run in the task had been for requests 2.34.2.
	it("finds a command in brackets after a clause that says it ran, with versions no command used", () => {
		const result =
			'I dry-ran this with the project\'s Python (`python -m pip install --dry-run "requests==2.25.1" "idna==2.10" …`); its "Would install" line lists `requests-2.25.1`.'

		const claims = findUnrunCommandClaims(result, [
			ran('.venv/bin/python -m pip install --dry-run "requests==2.34.2"'),
		])

		expect(claims).toEqual([
			{
				command: 'python -m pip install --dry-run "requests==2.25.1" "idna==2.10" …',
				sentence: "I dry-ran this with the project's Python (…)",
				otherArguments: true,
			},
		])
		expect(
			findUnrunCommandClaims(result, [
				ran('.venv/bin/python -m pip install --dry-run "requests==2.25.1" "idna==2.10"'),
			]),
		).toEqual([])
		expect(findUnrunCommandClaims("The fix (`npm install uuid@11.1.1`) is not applied yet.", [])).toEqual([])
	})

	it("finds a run whose numbers no command used, and accepts one that a report shortened", () => {
		const commands = [
			ran("python3 wordcount.py sample.txt --top 3 2>&1"),
			ran("gh pr view 352 --repo acme/widget --json state"),
		]

		expect(findUnrunCommandClaims("`python3 wordcount.py sample.txt --top 0` printed 1 word.", commands)).toEqual([
			expect.objectContaining({ command: "python3 wordcount.py sample.txt --top 0", otherArguments: true }),
		])
		expect(findUnrunCommandClaims("`python3 wordcount.py sample.txt --top 3` printed 3 lines.", commands)).toEqual(
			[],
		)
		expect(findUnrunCommandClaims("`python3 wordcount.py --top 3 2>&1` printed 3 lines.", commands)).toEqual([])
		expect(findUnrunCommandClaims("`gh pr view 352` shows it open.", commands)).toEqual([])
		expect(findUnrunCommandClaims("`gh pr view 351` shows it merged.", commands)).toHaveLength(1)
		expect(
			findUnrunCommandClaims("A dry-run of `npm install uuid@11.1.1` printed nothing.", commands),
		).toHaveLength(1)
	})

	it("finds a command written with placeholders when no command of its shape ran", () => {
		// Placeholders carry no number to check, so any `git ls-remote` used to cover this claim.
		const result =
			"For the commit each tag points to I ran `git ls-remote https://github.com/OWNER/REPO refs/tags/vX.Y.Z`; each returned a single line."
		const commands = [ran("git ls-remote --tags https://github.com/actions/checkout")]

		expect(findUnrunCommandClaims(result, commands)).toEqual([
			expect.objectContaining({
				command: "git ls-remote https://github.com/OWNER/REPO refs/tags/vX.Y.Z",
				placeholder: true,
			}),
		])
		expect(findUnrunCommandClaims("I ran `gh release view <tag> --repo acme/widget`.", commands)).toHaveLength(1)
		expect(
			findUnrunCommandClaims(result, [ran("git ls-remote https://github.com/actions/checkout refs/tags/v4.2.2")]),
		).toEqual([])
	})

	it("accepts a command written with placeholders that ran with real arguments", () => {
		// Live DevOps and Dep Upgrade reports: true claims, which a refusal would have them retract.
		expect(
			findUnrunCommandClaims("- `docker compose --env-file <temp> config --quiet` exited 0.", [
				ran(
					"printf 'POSTGRES_DB=widget\\n' > .env.check && docker compose --env-file .env.check config --quiet; rc=$?; rm -f .env.check; exit $rc",
				),
			]),
		).toEqual([])
		expect(
			findUnrunCommandClaims("- `git ls-tree -r --name-only <branch>` → lists only `requirements.txt`.", [
				ran(
					"for b in $(git for-each-ref --format='%(refname:short)' refs/heads); do git ls-tree -r --name-only \"$b\" | grep -i requirements; done",
				),
			]),
		).toEqual([])
		expect(
			findUnrunCommandClaims("I ran `git ls-remote https://github.com/OWNER/REPO 'refs/tags/vX.Y.Z^{}'`.", [
				ran('git ls-remote https://github.com/actions/checkout "refs/tags/v4.2.2^{}"'),
			]),
		).toEqual([])
		// A redirection or a shell variable is not a placeholder.
		expect(
			findUnrunCommandClaims("`docker build --build-arg VERSION=1.2 .` succeeded.", [
				ran("docker build --build-arg VERSION=1.2 --build-arg TAG=$TAG ."),
			]),
		).toEqual([])
		expect(
			findUnrunCommandClaims("`git ls-remote https://github.com/actions/checkout 2>&1` printed 4 tags.", [
				ran("git ls-remote https://github.com/actions/checkout refs/tags/v4.2.2"),
			]),
		).toEqual([])
	})

	it("accepts a short commit id in a revision range, and a command the clause rules out", () => {
		// Live Spec Sync and Dev reports: the range ran with the full commit id, and no push ran.
		expect(
			findUnrunCommandClaims("`git diff --stat 7121d59..HEAD -- src test package.json` printed nothing.", [
				ran("git diff --stat 7121d591ba98ce4f4c8c8c598147cfbb1fa54950..HEAD -- src test package.json"),
			]),
		).toEqual([])
		expect(findUnrunCommandClaims("- Branch is `main`; no `git push` was run at any point", [])).toEqual([])
		expect(
			findUnrunCommandClaims("`git diff --stat 7121d59..HEAD` printed nothing.", [
				ran("git diff --stat 0c4a9e2..HEAD"),
			]),
		).toHaveLength(1)
	})

	it("tells the model what to correct", () => {
		const message = describeUnrunCommandClaims([
			{ command: "gh issue list --repo acme/widget", sentence: "" },
			{ command: "gh pr view 351", sentence: "", otherArguments: true },
			{ command: "git ls-remote https://github.com/OWNER/REPO", sentence: "", placeholder: true },
		])

		expect(message).toContain("- `gh issue list --repo acme/widget`\n")
		expect(message).toContain("- `gh pr view 351` (a command like it ran, but not with these versions or numbers)")
		expect(message).toContain("(it holds a placeholder: name each command as it ran, with its real arguments)")
		expect(message).toContain("Say plainly that you did not run them")
	})
})
