/**
 * Ported verbatim from the Nexgile Coding Agent (src/core/tools/helpers/completionCommandClaims.ts) for attempt_completion's checks
 * (mode parity gap 3). Only the imports differ; agent messages are the adapter's
 * (`./messages.ts`).
 */
import * as fs from "../../utils/guarded-fs-promises.ts"
import * as path from "path"

import type { NexgileMessage } from "./messages.ts"

/**
 * A command a completion describes as run ("`gh issue list …` failed with exit
 * code 4") that no command in the task ran.
 */
export interface UnrunCommandClaim {
	/** The command as the result quotes it. */
	command: string
	/** The sentence that describes it as run, trimmed. */
	sentence: string
	/** A command of that kind ran, but not with the versions or numbers quoted. */
	otherArguments?: boolean
	/** The quoted command holds a placeholder (`OWNER/REPO`, `vX.Y.Z`, `<tag>`), not what ran. */
	placeholder?: boolean
}

// The programs whose quoted command lines are checked. Anything else in inline
// code (a function call, a file name, a value) is not a command.
const PROGRAMS = new Set([
	"actionlint",
	"bun",
	"bunx",
	"bundle",
	"cargo",
	"cat",
	"composer",
	"curl",
	"deno",
	"docker",
	"dotnet",
	"eslint",
	"find",
	"gh",
	"git",
	"go",
	"govulncheck",
	"gradle",
	"gradlew",
	"grep",
	"hadolint",
	"helm",
	"java",
	"javac",
	"jest",
	"kubectl",
	"ls",
	"make",
	"mongosh",
	"mvn",
	"mvnw",
	"mysql",
	"node",
	"npm",
	"npx",
	"osv-scanner",
	"php",
	"pip",
	"pip-audit",
	"pipx",
	"pnpm",
	"poetry",
	"prettier",
	"psql",
	"pytest",
	"python",
	"rails",
	"rake",
	"redis-cli",
	"rg",
	"ruby",
	"rustc",
	"shellcheck",
	"terraform",
	"tsc",
	"uv",
	"vitest",
	"wget",
	"yarn",
])

// Programs whose second word is a subcommand (`gh issue`, `git ls-remote`): a
// claim about `gh issue list` is not backed by a `gh auth status` that ran.
const SUBCOMMAND_PROGRAMS = new Set([
	"bun",
	"bunx",
	"bundle",
	"cargo",
	"composer",
	"docker",
	"dotnet",
	"gh",
	"git",
	"go",
	"gradle",
	"gradlew",
	"helm",
	"kubectl",
	"make",
	"mvn",
	"mvnw",
	"npm",
	"npx",
	"pip",
	"pipx",
	"pnpm",
	"poetry",
	"rails",
	"terraform",
	"uv",
	"yarn",
])

// Words right after a command that report it ran: "`npm test` passed", "`gh issue
// list …` failed with exit code 4", "`git log` shows 3 commits", "`npm audit` (exit
// 1)", "`npm test` → 4 passed". A few filler words may come between.
const RAN_AFTER =
	/^\s*(?:,\s*which\s+|(?:then|also|again|now|still|first|itself|both|all|only|just|cleanly|successfully|and|it|has|have|had)\s+){0,2}(?:(?:fail(?:s|ed)|exit(?:s|ed)|returned|returns|printed|prints|succeeded|succeeds|passe[sd]|shows|showed|reported|reports|confirmed|confirms|verified|found|finds|listed|lists|gave|gives|errored|crashed|timed out|ran|was run|were run|has been run|completed|produced|says|said|warned|warns)\b|\(\s*exit\b|→|->)/i

// Words right before a command that report it ran: "I ran `npm test`", "verified
// with `git ls-remote …`", "the output of `npm audit`", "a dry-run of `pip install …`".
const RAN_BEFORE =
	/\b(?:ran|re-?ran|dry-?ran|executed|(?:verified|confirmed|checked|tested|dry-?ran)(?:\s+(?:it|this|that|them))?\s+(?:with|using|via|by running)|by running|output of|result of|results of|a dry[- ]run of)\s*$/i

// A clause that says it ran something, for a command named in brackets after it:
// "I dry-ran this with the project's Python (`python -m pip install --dry-run …`)".
const RAN_IN_CLAUSE = /\b(?:ran|re-?ran|dry-?ran|executed|verified|confirmed|checked|tested|tried)\b/i

// A clause that says the command did not run, or only supposes or asks for a run.
const NOT_A_RUN =
	/\b(?:if|unless|whenever|until|did not|didn't|never|not run|wasn't run|weren't run|not been run|could not|couldn't|cannot|can't|would|should|could|might|may|will|must|needs? to|make sure|ensure|expects?|expected|try|please|not verified|unverified|not checked|not tested|untested|not confirmed)\b/i

// A command the words just before rule out: "no `git push` was run", "without `sudo`".
const NONE_BEFORE = /\b(?:no|nor|without)\s*$/i

// Where a clause ends: a sentence end, a comma, colon, semicolon or bracket, a
// dash between words, or a word that joins two clauses.
const CLAUSE_END = /[.!?](?=\s|$)|[;:,()]|\s[—–-]\s|\b(?:but|so|because|although|though|while|whereas)\b/g

// Inline code that quotes what a command printed is not a command: "printed `npm
// error code E404`", "`npm WARN deprecated …`".
const OUTPUT_WORD = /^(?:error|err!|warn|warning|notice|info|verb|http|fatal|error:|warning:|fatal:)$/i
const OUTPUT_BEFORE =
	/\b(?:print(?:ed|s|ing)|output(?:s|ted)?|said|says|saying|message|reads?|reading|error|warning)\s*(?::\s*)?(?:["'“]\s*)?$/i

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

// A placeholder where an argument goes: `OWNER/REPO`, `vX.Y.Z`, `<tag>`. It
// carries no number to check, so any `git ls-remote` that ran used to cover
// `git ls-remote https://github.com/OWNER/REPO refs/tags/vX.Y.Z`. `$VERSION`,
// `${TAG}` and `VERSION=1.2` are shell variables, not placeholders.
const PLACEHOLDER = /<[A-Za-z][\w-]*>|(?<![\w${])(?:OWNER|REPO|ORG|BRANCH|TAG|VERSION)(?![\w=}])|\bv?X\.Y(?:\.Z)?\b/
const PLACEHOLDERS = new RegExp(PLACEHOLDER.source, "g")

// What a placeholder stands for in the command that ran: a quoted argument, or
// a run of non-space characters (`.env.check`, `"$b"`, `actions` in a URL).
const PLACEHOLDER_VALUE = String.raw`(?:"[^"\n]*"|'[^'\n]*'|\S+?)`

/**
 * Whether `text` ran a command of the shape a quoted command with placeholders
 * gives. Live reports wrote `docker compose --env-file <temp> config --quiet`
 * for the `docker compose --env-file .env.check config --quiet` they ran, and
 * `git ls-tree -r --name-only <branch>` for a loop over `"$b"`: true claims,
 * which a refusal would have them retract. Quotes in the quoted command are
 * optional, and any space matches any space.
 */
function ranWithPlaceholders(text: string, command: string): boolean {
	const literal = (part: string) =>
		part
			.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
			.replace(/["']/g, `["']?`)
			.replace(/\s+/g, String.raw`\s+`)
	const pattern = new RegExp(command.split(PLACEHOLDERS).map(literal).join(PLACEHOLDER_VALUE))

	return pattern.test(text)
}

// Programs that run a script or module: `node src/a.js` and `node test/b.js` are
// different commands, and so are `python -m pytest` and `python -m pip`.
const INTERPRETERS = new Set(["deno", "node", "php", "python", "ruby"])
const INLINE_CODE_FLAGS = new Set(["-c", "-e", "--eval", "-p", "--print", "-r"])

function programOf(word: string): string {
	return path.posix
		.basename(word.replace(/\\/g, "/"))
		.toLowerCase()
		.replace(/\.(?:exe|cmd|bat)$/, "")
		.replace(/^python3(?:\.\d+)?$/, "python")
		.replace(/^pip3(?:\.\d+)?$/, "pip")
}

/** A command line's words, split where the shell would split them, with quotes taken off. */
function wordsOf(command: string): string[] {
	return command
		.split(/[\s;&|()]+/)
		.map((word) => word.replace(/^["']+|["']+$/g, "").replace(/^\.\//, ""))
		.filter((word) => word.length > 0)
}

/**
 * The words that identify a command: its program and, for programs that have
 * one, its subcommand (`gh issue`, `npm test`), or the script or module an
 * interpreter runs (`node src/csv.js`, `python -m pytest`).
 */
function signature(command: string): string[] | undefined {
	const words = wordsOf(command.trim().replace(/^\$\s+/, ""))

	while (words.length > 0 && ENV_ASSIGNMENT.test(words[0]!)) {
		words.shift()
	}

	const [first, second] = words

	if (!first || !second || OUTPUT_WORD.test(second)) {
		return undefined
	}

	const program = programOf(first)

	if (!PROGRAMS.has(program)) {
		return undefined
	}

	if (INTERPRETERS.has(program)) {
		const rest = words.slice(1)
		// Code given on the command line (`python -c "…"`, `node -e "…"`) is often
		// shortened in a report: any such run of the interpreter backs it.
		const inline = rest.find((word) => INLINE_CODE_FLAGS.has(word))
		const module = rest.includes("-m") ? rest[rest.indexOf("-m") + 1] : undefined
		const script =
			inline ?? module ?? rest.find((word) => !word.startsWith("-") && /^[\w@~-][\w@~./-]*\.\w+$|\//.test(word))

		return script ? [program, script.toLowerCase()] : [program]
	}

	return SUBCOMMAND_PROGRAMS.has(program) && /^[a-z][a-z0-9-]*$/.test(second)
		? [program, second.toLowerCase()]
		: [program]
}

// A shell redirection (`2>&1`, `> out.txt`, `2>/dev/null`): not part of what ran.
const REDIRECTION = /(?:^|\s)\d*(?:>>?|<)&?\s*\S*/g

/**
 * The words of a quoted command that carry a number, after its program and
 * subcommand: a version (`requests==2.25.1`, `uuid@11.1.1`), a count (`--top 0`),
 * a pull request. A report that changes one describes another run: a live run
 * "dry-ran" `pip install --dry-run "requests==2.25.1"` when the only dry-run had
 * been for 2.34.2. Words after an ellipsis, and code given to `-c` or `-e`, are
 * often shortened in a report and are left out.
 */
function numberedWords(command: string, signatureWords: string[]): string[] {
	const words = wordsOf(
		command
			.trim()
			.replace(/^\$\s+/, "")
			.replace(REDIRECTION, " "),
	)

	while (words.length > 0 && ENV_ASSIGNMENT.test(words[0]!)) {
		words.shift()
	}

	const shortened = words.findIndex((word) => word.includes("…") || word.includes("..."))
	const inline = words.findIndex((word) => INLINE_CODE_FLAGS.has(word))
	const cut = Math.min(...[shortened, inline, words.length].filter((index) => index >= 0))
	const [, ...rest] = words.slice(0, cut)
	const named = new Set(signatureWords.slice(1))

	return rest.filter((word) => /\d/.test(word) && !named.has(word.toLowerCase()))
}

/** Whether every numbered word of a quoted command is in a command that ran. */
function ranWith(ran: string, numbered: string[]): boolean {
	const words = wordsOf(ran.replace(/["']/g, " "))

	// Each end of a revision range on its own: a live report wrote `git diff
	// --stat 7121d59..HEAD` for the `7121d591ba98…..HEAD` it ran.
	return numbered.every((number) =>
		number
			.split(/\.{2,3}/)
			.filter((part) => part.length > 0)
			.every((part) => words.some((word) => word.includes(part))),
	)
}

/** Whether a command that ran has the program, and the subcommand after it when there is one. */
function ranAs(ran: string, [program, subcommand]: string[]): boolean {
	const words = wordsOf(ran)

	for (let i = 0; i < words.length; i++) {
		if (programOf(words[i]!) !== program) {
			continue
		}

		if (!subcommand || words.slice(i + 1).some((word) => word.toLowerCase() === subcommand)) {
			return true
		}
	}

	return false
}

/**
 * Each inline-code span of a line that the words around it report as run, with
 * its clause (inline code left out).
 */
function commandsReportedAsRun(text: string): { command: string; sentence: string }[] {
	const reported: { command: string; sentence: string }[] = []

	for (const line of text.split(/\r?\n/)) {
		const spans = [...line.matchAll(/`([^`\n]+)`/g)]

		if (spans.length === 0) {
			continue
		}

		// Inline code may hold dots and commas: blank it out before looking for clause ends.
		let masked = line

		for (const span of spans) {
			masked =
				masked.slice(0, span.index) + " ".repeat(span[0].length) + masked.slice(span.index! + span[0].length)
		}

		const ends = [...masked.matchAll(CLAUSE_END)].map((end) => ({
			start: end.index!,
			end: end.index! + end[0].length,
			bracket: end[0] === "(",
		}))

		for (const span of spans) {
			const start = span.index!
			const end = start + span[0].length
			const opening = ends.filter((e) => e.end <= start).pop()
			const clauseStart = opening?.end ?? 0
			const clauseEnd = Math.min(masked.length, ...ends.filter((e) => e.start >= end).map((e) => e.start))
			const before = masked.slice(clauseStart, start)
			const clause = masked.slice(clauseStart, clauseEnd)

			// Quoted output, a clause that says it did not run, or "no `git push` was run".
			if (OUTPUT_BEFORE.test(line.slice(0, start)) || NOT_A_RUN.test(clause) || NONE_BEFORE.test(before)) {
				continue
			}

			// A command that opens a bracket belongs to the clause before the bracket.
			if (opening?.bracket && !before.trim()) {
				const outer = masked.slice(ends.filter((e) => e.end <= opening.start).pop()?.end ?? 0, opening.start)

				if (RAN_IN_CLAUSE.test(outer) && !NOT_A_RUN.test(outer)) {
					reported.push({ command: span[1]!, sentence: `${outer} (…)`.replace(/\s+/g, " ").trim() })
					continue
				}
			}

			// "`npm test` → `node --test test/`" says what a command runs, not what it printed.
			const mapsTo = /^\s*(?:→|->)\s*`([^`\n]+)`/.exec(line.slice(end))

			if (mapsTo && signature(mapsTo[1]!)) {
				continue
			}

			if (RAN_AFTER.test(masked.slice(end)) || RAN_BEFORE.test(before)) {
				reported.push({ command: span[1]!, sentence: clause.replace(/\s+/g, " ").trim() })
			}
		}
	}

	return reported
}

/**
 * The commands an npm, pnpm, yarn or bun command line runs through the project's
 * package.json scripts: `npm run lint` runs the lint script's command, and
 * `npm test` the test script's, with their pre and post scripts.
 */
function scriptCommands(ran: string, scripts: Readonly<Record<string, string>>, depth = 0): string[] {
	const words = ran.split(/[\s;&|()]+/).filter((word) => word.length > 0)
	const commands: string[] = []

	for (let i = 0; i < words.length; i++) {
		const program = programOf(words[i]!)

		if (!["npm", "pnpm", "yarn", "bun"].includes(program)) {
			continue
		}

		const next = words[i + 1]
		const name =
			next === "run" || next === "run-script"
				? words[i + 2]
				: next === "test" || next === "t" || next === "tst"
					? "test"
					: next && (program !== "npm" || ["start", "stop", "restart"].includes(next))
						? next
						: undefined

		for (const script of name ? [`pre${name}`, name, `post${name}`] : []) {
			const command = scripts[script]

			if (typeof command === "string") {
				commands.push(command, ...(depth < 2 ? scriptCommands(command, scripts, depth + 1) : []))
			}
		}
	}

	return commands
}

/**
 * The commands a completion describes as run that no command in the task ran.
 * Live runs reported a `gh issue list` that "failed with exit code 4" and a
 * `git ls-remote` lookup that "verified" a pin, with no such command in the
 * task. Only inline code that starts with a known program counts as a
 * command, only when the words next to it report a result ("failed", "exit
 * code", "printed", "passed", "I ran …", "verified with …"), and never in a
 * clause that says it was not run or only supposes it ("if …", "could not").
 * A command an npm script runs counts as run when the script ran (`scripts`
 * is package.json's), and so does one an MCP tool call or a teammate's
 * message names. The versions and numbers a quoted command carries must be in
 * the command that ran. A task that delegated work to a subtask is not
 * checked: the subtask's commands are not in this task's messages.
 */
export function findUnrunCommandClaims(
	result: string,
	messages: readonly NexgileMessage[],
	scripts: Readonly<Record<string, string>> = {},
): UnrunCommandClaim[] {
	const ran: string[] = []

	for (const message of messages) {
		if (message.type === "say" && message.say === "subtask_result") {
			return []
		}

		if (message.partial || !message.text) {
			continue
		}

		if (message.type === "ask" && message.ask === "command") {
			ran.push(message.text, ...scriptCommands(message.text, scripts))
		} else if (
			(message.type === "ask" && message.ask === "use_mcp_server") ||
			(message.type === "say" && message.say === "team_message")
		) {
			// JSON: an MCP server may run a command it is given, and a teammate
			// reports its own runs. Their words count, without the punctuation.
			ran.push(message.text.replace(/\\[nt]|[{}[\]":,`\\]/g, " "))
		}
	}

	const claims: UnrunCommandClaim[] = []
	const seen = new Set<string>()

	for (const { command, sentence } of commandsReportedAsRun(result)) {
		const words = signature(command)

		if (!words || seen.has(command)) {
			continue
		}

		seen.add(command)

		// A command with placeholders names no versions or numbers: it is covered
		// by a command of its shape, not by any command of its kind.
		if (PLACEHOLDER.test(command)) {
			if (!ran.some((text) => ranWithPlaceholders(text, command))) {
				claims.push({ command, sentence, placeholder: true })
			}

			continue
		}

		const sameKind = ran.filter((text) => ranAs(text, words))
		const numbered = numberedWords(command, words)

		if (sameKind.length === 0) {
			claims.push({ command, sentence })
		} else if (!sameKind.some((text) => ranWith(text, numbered))) {
			claims.push({ command, sentence, otherArguments: true })
		}
	}

	return claims
}

/** The scripts in the package.json at `cwd`, or none. */
export async function readPackageScripts(cwd: string): Promise<Record<string, string>> {
	try {
		const parsed: unknown = JSON.parse(await fs.readFile(path.join(cwd, "package.json"), "utf8"))
		const scripts = (parsed as { scripts?: unknown } | null)?.scripts

		if (!scripts || typeof scripts !== "object") {
			return {}
		}

		return Object.fromEntries(
			Object.entries(scripts).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
		)
	} catch {
		return {}
	}
}

/** The refusal the model reads. */
export function describeUnrunCommandClaims(claims: UnrunCommandClaim[]): string {
	return [
		"Not completed: your result describes these commands as run, but no command in this task ran them:",
		...claims.map(
			({ command, otherArguments, placeholder }) =>
				`- \`${command.length > 160 ? `${command.slice(0, 160)}…` : command}\`` +
				(placeholder
					? " (it holds a placeholder: name each command as it ran, with its real arguments)"
					: otherArguments
						? " (a command like it ran, but not with these versions or numbers)"
						: ""),
		),
		"Say plainly that you did not run them, or, for a command that only reads, run it now and report what it printed. Then call attempt_completion again.",
	].join("\n")
}
