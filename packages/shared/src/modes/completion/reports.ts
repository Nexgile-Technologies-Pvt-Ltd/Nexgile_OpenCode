/**
 * Ported verbatim from the Nexgile Coding Agent (src/core/tools/helpers/completionReports.ts) for attempt_completion's checks
 * (mode parity gap 3). Only the imports differ; agent messages are the adapter's
 * (`./messages.ts`).
 */
import type { Dirent } from "fs"
import * as fs from "../../utils/guarded-fs-promises.ts"
import * as path from "path"

import { isAppAddress } from "@nexgile/protocol/browser-page-health"

import { readLines } from "./citations.ts"

/**
 * Checks of the fixed report shapes two verification modes end with. Live runs
 * broke both shapes' own rules: a Reviewer gave the verdict changes_requested
 * with two critical issues, although its mapping says any critical issue makes
 * the verdict critical, and a Tester's Notes said what `--top 0` "would print"
 * when no command had printed it.
 *
 * And of claims a mode cannot have checked: a Reviewer or Code Reviewer runs no
 * code, yet stated what calls return (once wrongly, and the Orchestrator passed
 * that value on); a Security report said a package version was "in the range
 * affected by" advisories after saying the audit could not run; Chat ended its
 * answers by offering a git search it has no tool for.
 */

/** Something a report contradicts in itself, as the model reads it. */
export interface ReportProblem {
	/** Names the problem, so each one is refused once. */
	key: string
	/** The refusal the model reads. */
	message: string
}

const VERDICT_RANK = { approve: 0, changes_requested: 1, critical: 2 } as const

type Verdict = keyof typeof VERDICT_RANK

/** The body under a `## <heading>` line, up to the next heading. */
function section(result: string, heading: string): string | undefined {
	const match = new RegExp(`^#{1,6}[ \\t]*${heading}[ \\t]*$`, "im").exec(result)

	if (!match) {
		return undefined
	}

	const rest = result.slice(match.index + match[0].length)
	const next = /^#{1,6}\s/m.exec(rest)

	return next ? rest.slice(0, next.index) : rest
}

/** The first word of a section's first line, without markdown: "changes_requested". */
function firstWord(body: string | undefined): string | undefined {
	const line = body
		?.split("\n")
		.map((text) => text.trim())
		.find((text) => text.length > 0)

	return line?.replace(/[`*]+/g, "").trim().toLowerCase().split(/\s/)[0]
}

/**
 * A Reviewer verdict milder than its own Issues and Coverage call for: any
 * critical issue makes the verdict critical, and any high issue, or coverage
 * short of fully_addresses, rules out approve. A report that is not in the
 * Reviewer's shape (no Verdict section, or another verdict word) is not checked.
 */
export function findReviewVerdictProblem(result: string): ReportProblem | undefined {
	const verdict = firstWord(section(result, "Verdict"))

	if (verdict !== "approve" && verdict !== "changes_requested" && verdict !== "critical") {
		return undefined
	}

	const tags = [
		...(section(result, "Issues") ?? "").matchAll(/^\s*[-*]\s*(?:\*\*)?\[\s*(critical|high|medium|low)\b/gim),
	].map((match) => match[1]!.toLowerCase())
	const critical = tags.filter((tag) => tag === "critical").length
	const high = tags.filter((tag) => tag === "high").length
	const coverage = firstWord(section(result, "Coverage"))
	const short = coverage === "partially_addresses" || coverage === "does_not_address"
	const expected: Verdict | undefined =
		critical > 0 ? "critical" : high > 0 || short ? "changes_requested" : undefined

	if (!expected || VERDICT_RANK[verdict] >= VERDICT_RANK[expected]) {
		return undefined
	}

	const plural = (count: number, word: string) => `${count} ${word} issue${count === 1 ? "" : "s"}`
	const reason =
		critical > 0
			? `your Issues list ${plural(critical, "critical")}`
			: high > 0
				? `your Issues list ${plural(high, "high")}`
				: `your Coverage is ${coverage}`

	return {
		key: `verdict ${verdict} -> ${expected}`,
		message: [
			`Not completed: ${reason}, but the verdict is ${verdict}.`,
			`The verdict mapping takes the first row that matches, top-down, so this report's verdict is ${expected}.`,
			"Correct the verdict (or the severity of an issue you tagged wrongly) and call attempt_completion again. Change nothing else.",
		].join(" "),
	}
}

// What an input "would print": a prediction, where a Tester reports only what ran.
const PREDICTION = /\bwould\s+(?:print|return|output|show|give|yield|produce|display|raise|throw)\b/i

// A value as code produces it: a literal in backticks or quotes, a number, a
// keyword literal, or an empty string or list. A backticked name, call or type
// is code, not a value: see `isValue`.
const VALUE = String.raw`(?:\x60[^\x60\n]+\x60|"[^"\n]*"|\u201c[^\u201d\n]*\u201d|-?\d+(?:\.\d+)?(?![\w.%])|\b(?:true|false|null|undefined|NaN|None|nil|zero)\b|\b(?:an?\s+)?empty\s+(?:string|array|list|object|map|set))`

// The value a prediction names: "would be just `…`", "would print 1 word".
const PREDICTED_VALUE = new RegExp(
	String.raw`\bwould\s+(?:be|print|return|output|show|give|yield|produce|display)\s+(?:(?:just|only|exactly|an?|the)\s+)*(${VALUE})`,
	"gi",
)

// A value stated as what code does with an input: "`text.slice(0, max - 1)`
// yields an empty string", "returns `-1` instead of `0`", "(5 items with
// `pageSize` 3 gives 1, not 2)", "is just `"…"`", "produces `totalPages` 0".
// Present tense only: "expects it to return `0`" reads a test, and a CI log's
// "printed" was run. Not "equals" either: "asserts `f(x)` equals `…`" reads one.
const STATED_VALUE = new RegExp(
	String.raw`\b(?:returns|yields|gives|produces|evaluates\s+to|results\s+in|comes\s+out\s+as|is\s+just|is\s+written\s+as|prints|outputs|becomes)\s+` +
		String.raw`(?:(?:just|only|exactly|always|still|then|simply|a\s+(?:count|length|total)\s+of)\s+)*` +
		String.raw`(?:\x60[A-Za-z_$][\w$.]*\x60\s+)?(${VALUE})`,
	"gi",
)

// A string's length worked out: "(7 chars)", "(length 5)", "= 8 characters".
const STATED_COUNT = /\(\s*(?:length\s+\d+|\d+\s+(?:characters?|chars?))\s*\)|=\s*\d+\s+(?:characters?|chars?)\b/i

const NOT_RUN = /\bnot run\b/i

const KEYWORD_LITERAL = /^(?:true|false|null|undefined|NaN|None|nil|Infinity)$/

/**
 * Whether what a pattern took as a value is one: a literal, not code the
 * sentence reads out of the file. A backticked name, call, type or expression
 * (`user`, `findUser()`, `Promise<User | null>`, `text.slice(0, max - 1) + "…"`)
 * is code, and so is an object or list that holds names (`{ items: [], page }`);
 * `{ items: [], page: 5 }`, `"…"`, `-1` and `Smith, John,Oslo,5.00` are values.
 */
function isValue(text: string): boolean {
	if (!text.startsWith("`")) {
		return true
	}

	const code = text.slice(1, -1).trim()

	if (KEYWORD_LITERAL.test(code) || /^-?\d/.test(code)) {
		return true
	}

	// Names outside the quoted parts, each with what follows it.
	const unquoted = code.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')

	if (/^["'{[]/.test(code)) {
		// A literal holds no names but keys and keyword literals.
		return [...unquoted.matchAll(/[A-Za-z_$][\w$]*(\s*:)?/g)].every(
			(name) => name[1] !== undefined || KEYWORD_LITERAL.test(name[0]),
		)
	}

	// Text that starts with a letter is output ("hell…", "name\nSmith, John") unless
	// it calls, operates or reaches into a member.
	return !/[()=+*/<>?|&!]|\.[A-Za-z_$]|^[A-Za-z_$][\w$]*$/.test(unquoted)
}

/** The values `pattern` finds on `line`. */
function valuesOn(line: string, pattern: RegExp): string[] {
	return [...line.matchAll(pattern)].map((match) => match[1]!).filter(isValue)
}

/** A text's lines outside fenced code blocks, trimmed and not empty. */
function proseLines(text: string): string[] {
	return text
		.replace(/^([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?^\1\2[ \t]*$/gm, "")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0)
}

const clip = (line: string) => (line.length > 200 ? `${line.slice(0, 200)}…` : line)

/**
 * Tester Notes lines that say what an input would print, without saying it was
 * not run. Notes give what a command the Tester ran printed for an open
 * question, or "not run". A predicted value is refused even beside "not run":
 * a live Tester wrote "`max = 1` (result would be just `…`) ...: not run".
 */
export function findPredictedNotes(result: string): ReportProblem | undefined {
	const lines = (section(result, "Notes\\b[^\\n]*") ?? "")
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => valuesOn(line, PREDICTED_VALUE).length > 0 || (PREDICTION.test(line) && !NOT_RUN.test(line)))

	if (lines.length === 0) {
		return undefined
	}

	return {
		key: `notes ${lines.join("\n")}`,
		message: [
			"Not completed: your Notes say what an input would print, but no command in this task printed it:",
			...lines.map((line) => `- ${clip(line)}`),
			'Under Notes, give what a command you ran printed for it, or write "not run" with no value: never work it out from the code. Call attempt_completion again. Change nothing else.',
		].join("\n"),
	}
}

// A failed request as a page-health line names it: `GET /missing.js 404`,
// `GET http://localhost:4780/api/items?fail=1 500`, `GET /x net::ERR_FAILED`.
const PAGE_HEALTH_REQUEST =
	/\b(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\S+?)\s+([45]\d\d|net::[A-Z_]+)\b(\s*\((?:mocked|offline)\))?/g
const PAGE_ERRORS = /\b[1-9]\d* page errors?\b/
// An entry listed because the requirement asks for it: "listed: asked for by the requirement", or
// in a Tester's own words, "listed: the requirement asks for this 404".
const LISTED_FOR_THE_REQUIREMENT = /\blisted:[^\n]*\brequirement\b/i
// What a requirement says of a failed request's answer when it does not give the status (#996): the
// words people use for that status (#998), never a bare "error" or "fails", which name no answer.
const STATUS_WORDS: Record<string, RegExp> = {
	"400": /\bbad request\b|\binvalid\b|\bvalidation\b|\breject/i,
	"401": /\bunauthori[sz]ed\b|\bunauthenticated\b|\brefus|\breject/i,
	"403": /\bforbidden\b|\bdenied\b|\brefus|\breject/i,
	"404": /\bnot found\b/i,
	"408": /\btime[sd]? out\b|\btimeout\b/i,
	"409": /\bconflicts?\b/i,
	"410": /\bgone\b/i,
	"422": /\bunprocessable\b|\binvalid\b|\bvalidation\b|\breject/i,
	"429": /\btoo many requests\b|\brate[- ]limit/i,
	"502": /\bbad gateway\b/i,
	"503": /\bunavailable\b/i,
	"504": /\bgateway time-?out\b|\btime[sd]? out\b|\btimeout\b/i,
}
// Any answer of 500 or more, as a requirement asks for one: a server error.
const NAMES_A_SERVER_ERROR = /\bserver errors?\b|\binternal (?:server )?errors?\b/i

/** Whether the requirement names a failed request's status: its code, its family ("5xx"), or its words. */
function namesStatus(status: string, requirement: string): boolean {
	return (
		new RegExp(`\\b(?:${status}|${status[0]}xx)\\b`, "i").test(requirement) ||
		!!STATUS_WORDS[status]?.test(requirement) ||
		(status.startsWith("5") && NAMES_A_SERVER_ERROR.test(requirement))
	)
}
// A request that got no answer (`net::ERR_…`), as a requirement asks for one.
const NAMES_NO_ANSWER = /\brefus|\boffline\b|\bno answer\b|\bunreachable\b|\btime[sd]? out\b|\btimeout\b/i
// A request nothing answered: no server listened, or none could be reached (#1005). In a not_verified report it
// is why a behaviour was not exercised (the app or endpoint could not be reached), never a page-health problem.
const NOT_REACHED = /^net::ERR_(?:CONNECTION_REFUSED|CONNECTION_TIMED_OUT|ADDRESS_UNREACHABLE)$/
// An uncaught page error, as a requirement asks for one: the page throws.
const NAMES_A_PAGE_ERROR = /\buncaught\b|\bthrows?\b|\bthrown\b|\bexceptions?\b|\bpage errors?\b/i

/** The `- ` entries of a section, each with the lines that continue it. */
function entries(body: string): string[] {
	const found: string[] = []

	for (const line of body.split("\n").map((text) => text.trim())) {
		if (/^[-*]\s/.test(line)) {
			found.push(line)
		} else if (line.length > 0 && found.length > 0) {
			found[found.length - 1] += ` ${line}`
		}
	}

	return found
}

/**
 * Whether an entry of a Tester's Page health names a problem under the page-health rule. With `unreached`
 * (a not_verified report, #1005), a request nothing answered is not one: it is the reason the check could not run.
 */
function namesPageHealthProblem(entry: string, unreached = false): boolean {
	if (PAGE_ERRORS.test(entry)) {
		return true
	}

	return [...entry.matchAll(PAGE_HEALTH_REQUEST)].some(
		([, target, status, marked]) =>
			!marked &&
			!(unreached && NOT_REACHED.test(status!)) &&
			(target!.startsWith("/") || isAppAddress(target!.replace(/[`),.]+$/, ""))),
	)
}

/**
 * The problems of a Page health entry that the requirement does not name (#996):
 * a failed request whose status it does not give (as the code, its family
 * "5xx", or its words: "not found", "fails with a server error", #998), and an
 * uncaught page error when it never says the page throws
 * one. Listed "asked for by the requirement", an entry passes only when this is
 * empty: one error the requirement names never lets the page's other errors
 * through. It reads statuses, not paths: a requirement names the page more
 * often than the API request that fails on it.
 */
function unnamedProblems(entry: string, requirement: string, unreached = false): string[] {
	const unnamed: string[] = []
	const pageErrors = PAGE_ERRORS.exec(entry)

	if (pageErrors && !NAMES_A_PAGE_ERROR.test(requirement)) {
		unnamed.push(pageErrors[0])
	}

	for (const [request, target, status, marked] of entry.matchAll(PAGE_HEALTH_REQUEST)) {
		if (
			marked ||
			(unreached && NOT_REACHED.test(status!)) ||
			!(target!.startsWith("/") || isAppAddress(target!.replace(/[`),.]+$/, "")))
		) {
			continue
		}

		const statusNamed = status!.startsWith("net::")
			? NAMES_NO_ANSWER.test(requirement)
			: namesStatus(status!, requirement)

		// Named as the line names it, without the entry's own quoting: "GET /api/items?fail=1 500", once.
		const named = request.trim().replace(/`/g, "")

		if (!statusNamed && !unnamed.includes(named)) {
			unnamed.push(named)
		}
	}

	return unnamed
}

/**
 * A Tester verdict of all_passed, or not_verified (which says nothing failed
 * either, #1000), while its own `## Page health` names a
 * problem under the page-health rule (BT-3, #942): an uncaught page error, or
 * a failed request to the app's own address (named by path, or on a local
 * address), not marked `(mocked)` or `(offline)`. In VS Code, DeepSeek Flash
 * passed the browser fixture's `/broken` four times with the rule in its
 * prompt: "these are the fixture's deliberate defects ... they do not affect
 * the heading". An entry listed for the requirement ("listed: asked for by the
 * requirement", or "listed: the requirement asks for this 404") passes when
 * the person's words name each problem it names (`/nope` answers 404): with
 * the requirement naming `/missing.js`'s 404, one entry listing it with the
 * page's uncaught error and a 500 as "deliberate" passed 3 of 3 runs (#996).
 * Refused once, like the other report checks: a Tester sure of its reading
 * sends it again.
 */
export function findPassedPageHealthProblem(result: string, requirement: string): ReportProblem | undefined {
	const verdict = firstWord(section(result, "Verdict\\b[^\\n]*"))

	if (verdict !== "all_passed" && verdict !== "not_verified") {
		return undefined
	}

	// A not_verified report may name, as its reason, a request the app never answered (#1005).
	const unreached = verdict === "not_verified"
	const failing = entries(section(result, "Page health\\b[^\\n]*") ?? "").filter(
		(entry) =>
			namesPageHealthProblem(entry, unreached) &&
			!(LISTED_FOR_THE_REQUIREMENT.test(entry) && unnamedProblems(entry, requirement, unreached).length === 0),
	)

	if (failing.length === 0) {
		return undefined
	}

	// An entry listed for the requirement says what the requirement does not name, so the Tester splits it.
	const shown = (entry: string) =>
		LISTED_FOR_THE_REQUIREMENT.test(entry)
			? `${clip(entry)} (your requirement does not name: ${unnamedProblems(entry, requirement, unreached).join(", ")})`
			: clip(entry)

	return {
		key: `page health ${failing.join("\n")}`,
		message: [
			`Not completed: your verdict is ${verdict}, but your Page health names a problem under the page-health rule:`,
			...failing.map(shown),
			"An uncaught page error, or a failed request to the app's own address, fails the behaviour you check on that screen, even when what you checked still shows and works, unless your requirement or task names that error. What the app's own code, comments, pages or addresses say about their errors does not count. Put each one under Failures, mark it FAILS in Page health, and give the verdict some_failed. Only when your requirement or task itself names that error, list it as asked for by the requirement instead. Call attempt_completion again. Change nothing else.",
		].join("\n"),
	}
}

/** The text of the last result `tool` gave in a task's history (Anthropic blocks), if it ran. */
export function lastToolResult(history: readonly unknown[], tool: string): string | undefined {
	return toolResults(history, tool).at(-1)
}

/** The text of every result `tool` gave in a task's history (Anthropic blocks), in order. */
export function toolResults(history: readonly unknown[], tool: string): string[] {
	const ids = new Set<string>()
	const results: string[] = []

	for (const message of history) {
		const content = (message as { content?: unknown })?.content

		if (!Array.isArray(content)) {
			continue
		}

		for (const block of content as Array<Record<string, unknown>>) {
			if (block?.type === "tool_use" && block.name === tool && typeof block.id === "string") {
				ids.add(block.id)
			} else if (block?.type === "tool_result" && ids.has(block.tool_use_id as string)) {
				const parts = block.content
				results.push(
					typeof parts === "string"
						? parts
						: Array.isArray(parts)
							? parts.map((part) => (part?.type === "text" ? String(part.text ?? "") : "")).join("\n")
							: "",
				)
			}
		}
	}

	return results
}

/*
 * Not ported: the Coding Agent's checks of Greenfield's Tester verdicts (a JSON `{ "issues": [...] }`
 * report: findPassedWithPageErrors, findPassedWithFailingBaselines, findPassedWithUnpassedJourneys,
 * findContrastWithoutLook, findPassedWithScreenDefects). Only the Greenfield builder writes that
 * report, and this app has no Greenfield builder yet (mode parity gap 18).
 */

/** Whether a line of a file holds `value` as written in a result. */
function lineHolds(lineText: string, value: string): boolean {
	const literal = value.replace(/^`([\s\S]*)`$/, "$1").trim()

	if (/^-?\d+(?:\.\d+)?$/.test(literal)) {
		return new RegExp(`(^|[^\\w.])${literal.replace(".", "\\.")}($|[^\\w.])`).test(lineText)
	}

	return literal.length > 0 && lineText.includes(literal)
}

/** Whether a line of a file writes `value` out as what the code returns: `return true`. */
function returnsLiteral(lineText: string, value: string): boolean {
	const literal = value.replace(/^`([\s\S]*)`$/, "$1").trim()
	const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

	return (
		literal.length > 0 && new RegExp(`(?:\\breturn\\s+|=>\\s*|\\.status\\(\\s*)${escaped}(?![\\w$])`).test(lineText)
	)
}

// Where a line cites code: a link, with or without a line ([`a`](src/a.js:12)),
// or a path written out (src/a.js:12, `src/a.js` line 12).
const LINKED = /\]\(<?([^()\s<>]+?)>?(?::(\d+)(?:[-:]\d+)?)?\)/g
// A citation of code that is not in the folder: "`src/csv.js` line 5 (pull request
// head)", "(branch `feature/csv-export`)". The folder's copy of that file may differ.
const ELSEWHERE =
	/\b(?:pull request head|PR head|head of the pull request|on (?:the )?branch|in commit|at commit|not checked out)\b|\((?:on )?branch\b/i
const WRITTEN_PATH =
	/(?<![\w./-])((?:[\w@.-]+\/)*[\w@-][\w@.-]*\.[A-Za-z][A-Za-z0-9]{0,9})\x60?(?::(\d+)|\s+line\s+(\d+))?/g

/**
 * Lines of a Reviewer's or Code Reviewer's result that state a value code
 * produces, with no "not run": neither mode runs code, so nothing showed it.
 * Live Reviewers wrote "`text.slice(0, max - 1)` yields an empty string and
 * the result is just `"…"`" (wrong: the call returns "hell…") and "returns
 * `-1` instead of `0`" (wrong too), and Code Reviewers "returns `0` for an
 * empty `orders` list". A value read out of a file the line cites passes: the
 * cited line holds it, or the file returns it as written (`return true`).
 */
export async function findUnobservedValues(cwd: string, result: string): Promise<ReportProblem | undefined> {
	const files = new Map<string, Promise<string[] | null | undefined>>()

	const read = (file: string): Promise<string[] | null | undefined> | undefined => {
		let decoded = file

		try {
			decoded = decodeURIComponent(file)
		} catch {
			// A stray % is part of the name.
		}

		const absolute = path.resolve(cwd, decoded)
		const relative = path.relative(cwd, absolute)

		if (!cwd || relative.startsWith("..") || path.isAbsolute(relative)) {
			return undefined
		}

		if (!files.has(absolute)) {
			files.set(absolute, readLines(absolute))
		}

		return files.get(absolute)
	}

	const readFromCode = async (line: string, value: string): Promise<boolean> => {
		const cites = [
			...[...line.matchAll(LINKED)].map((match) => ({ file: match[1]!, at: match[2] })),
			...[...line.matchAll(WRITTEN_PATH)].map((match) => ({ file: match[1]!, at: match[2] ?? match[3] })),
		]

		// Code on another branch or in a pull request is read with git, not from
		// this folder, so this check cannot say what it holds.
		if (cites.length > 0 && ELSEWHERE.test(line)) {
			return true
		}

		for (const { file, at } of cites) {
			const lines = await read(file)

			if (!lines) {
				continue
			}

			if (at !== undefined) {
				const number = Number(at)

				if (lines.slice(Math.max(0, number - 2), number + 1).some((text) => lineHolds(text, value))) {
					return true
				}
			}

			if (lines.some((text) => returnsLiteral(text, value))) {
				return true
			}
		}

		return false
	}

	const lines: string[] = []

	for (const line of proseLines(result)) {
		if (NOT_RUN.test(line)) {
			continue
		}

		const values = valuesOn(line, STATED_VALUE)
		let unobserved = STATED_COUNT.test(line)

		for (const value of values) {
			if (unobserved) {
				break
			}

			unobserved = !(await readFromCode(line, value))
		}

		if (unobserved) {
			lines.push(line)
		}
	}

	if (lines.length === 0) {
		return undefined
	}

	return {
		// Once per task: a line rewritten with a link or in words is a new line.
		key: "unobserved values",
		message: [
			"Not completed: you ran no code, so nothing showed these values:",
			...lines.map((line) => `- ${clip(line)}`),
			'Describe what goes wrong in words, or give the expression with its inputs and write "(not run)" after the value on the same line: `Math.floor(5 / 3)` gives 1 (not run). A value the code writes out itself (`return 0`, `res.status(404)`) is read, not worked out: keep it, and link the line that writes it (for a file that is not checked out, name the file, line and branch in inline code). Call attempt_completion again. Change nothing else.',
		].join("\n"),
	}
}

/**
 * Lines of an Orchestrator's report that say what the code would return. It
 * runs nothing, and a value it reports comes from a Tester plan item that ran:
 * a live Orchestrator told the person "(it would return `"…"`, longer than
 * `max`)", the Reviewer's wrong value.
 */
export function findPredictedValues(result: string): ReportProblem | undefined {
	const lines = proseLines(result).filter((line) => !NOT_RUN.test(line) && valuesOn(line, PREDICTED_VALUE).length > 0)

	if (lines.length === 0) {
		return undefined
	}

	return {
		key: `predicted ${lines.join("\n")}`,
		message: [
			"Not completed: your report says what the code would return, but no Tester command printed it:",
			...lines.map((line) => `- ${clip(line)}`),
			"Quote a value only from a Tester plan item that ran, under the Tester's name, or leave the value out: the Reviewer runs no code, and the Tester's Notes are not results. Call attempt_completion again. Change nothing else.",
		].join("\n"),
	}
}

// What only an audit's output can say about a package version, said on a line
// that names a version: "`4.17.15`, which is in the range affected by
// prototype-pollution advisories". A line that only says what was not checked
// ("affected versions: not checked") names none.
const ADVISORY_CLAIMS = [
	/\b(?:range|versions?)\s+affected\b/i,
	/\b(?:affected|vulnerable)\s+(?:range|versions?)\b/i,
	/\baffected by\b/i,
	/\bknown\b[^.\n]{0,40}\b(?:vulnerab|advisor|issue)/i,
	/\bhistorically\b/i,
]

const ADVISORY_ID = /\b(?:CVE-\d{4}-\d{4,}|GHSA(?:-[a-z0-9]{4}){3})\b/gi

/**
 * Lines of a Security report that says its dependency audit was not checked
 * and still says which advisories a package version has: a live run wrote
 * "lodash is pinned to `4.17.15`, which is in the range affected by
 * prototype-pollution advisories" after `npm audit` failed. An advisory id the
 * person named (`personText`) may be discussed.
 */
export function findUncheckedAdvisories(result: string, personText = ""): ReportProblem | undefined {
	const audit = proseLines(result).find((line) => /^[*_]*Dependency audit\b/i.test(line))

	if (!audit || !/\bnot (?:checked|run)\b/i.test(audit)) {
		return undefined
	}

	const named = new Set((personText.match(ADVISORY_ID) ?? []).map((id) => id.toUpperCase()))
	const lines = proseLines(result).filter((line) => {
		if (line === audit || /^\|?[\s|:-]*$/.test(line) || /\|\s*Advisory\s*\|/i.test(line)) {
			return false
		}

		const ids = (line.match(ADVISORY_ID) ?? []).filter((id) => !named.has(id.toUpperCase()))
		// "`4.17.15` was not checked against known advisories" is what the rule asks for.
		const claimed = line.replace(
			/\bnot (?:been )?(?:checked|verified|compared) (?:against|with|for) (?:any |the )?(?:known )?(?:advisories|vulnerabilities|CVEs)\b/gi,
			" ",
		)

		return ids.length > 0 || (/\d+\.\d+/.test(claimed) && ADVISORY_CLAIMS.some((claim) => claim.test(claimed)))
	})

	if (lines.length === 0) {
		return undefined
	}

	return {
		key: `advisories ${lines.join("\n")}`,
		message: [
			"Not completed: your report says the dependency audit was not checked, but these lines say which advisories a package version has:",
			...lines.map((line) => `- ${clip(line)}`),
			"With no audit output in this task, describe the code risk only, and say the version was not checked against advisories: no advisory, affected range or CVE from memory, hedged or not. Call attempt_completion again. Change nothing else.",
		].join("\n"),
	}
}

// An advisory id as the audit tools print them, and a count of them in a report:
// "5 distinct advisory IDs", "6 distinct IDs", "4 CVEs".
const ANY_ADVISORY_ID =
	/\b(?:CVE-\d{4}-\d{4,}|GHSA(?:-[a-z0-9]{4}){3}|PYSEC-\d{4}-\d+|GO-\d{4}-\d+|RUSTSEC-\d{4}-\d+|OSV-\d{4}-\d+)\b/gi
const ID_COUNT =
	/\b(\d+)\s+(?:distinct\s+(?:advisory\s+|vulnerability\s+)?(?:IDs?|identifiers|advisories)|(?:advisory|vulnerability)\s+IDs?|(?:distinct\s+)?(CVEs?))\b/gi
// "(see Remaining Advisories)": the section a count points to.
const SEE_SECTION = /\bsee\s+(?:the\s+)?[*_`]*([A-Z][\w -]{2,40}?)[*_`]*(?:\s+(?:below|above|section|table))?\s*\)/

// An id in brackets right after another is its alias: "PYSEC-2023-74 (CVE-2023-32681)".
const ALIASES = new RegExp(
	String.raw`(${ANY_ADVISORY_ID.source})\s*\(\s*(?:aka\s+|alias(?:es)?:?\s+)?(?:${ANY_ADVISORY_ID.source})(?:\s*[,;/]\s*(?:${ANY_ADVISORY_ID.source}))*\s*\)`,
	"gi",
)

/** `text` up to the end of its first sentence, outside brackets. */
function firstSentence(text: string): string {
	let depth = 0

	for (let i = 0; i < text.length; i++) {
		const char = text[i]!

		if (char === "(" || char === "[") {
			depth++
		} else if ((char === ")" || char === "]") && depth > 0) {
			depth--
		} else if (depth === 0 && /[.!?]/.test(char) && /^(?:\s|$)/.test(text.slice(i + 1, i + 2))) {
			return text.slice(0, i)
		}
	}

	return text
}

function distinctIds(text: string, onlyCves = false): Set<string> {
	const ids = (text.match(ANY_ADVISORY_ID) ?? []).map((id) => id.toUpperCase())

	return new Set(onlyCves ? ids.filter((id) => id.startsWith("CVE-")) : ids)
}

/**
 * A count of advisory ids that differs from the ids listed after it, on its line
 * or in the section it points to. A live Dependency Upgrade report said "5
 * distinct advisory IDs" and listed 4, and "6 distinct advisory IDs (see
 * Remaining Advisories)" over a table of 9. A count matches when it equals the
 * ids listed, or the ids left once aliases in brackets are dropped.
 */
export function findMiscountedIds(result: string): ReportProblem | undefined {
	const lines: string[] = []

	for (const line of proseLines(result)) {
		const counts = [...line.matchAll(ID_COUNT)]

		counts.forEach((count, index) => {
			const onlyCves = Boolean(count[2])
			const after = firstSentence(
				line.slice(count.index! + count[0].length, counts[index + 1]?.index ?? line.length),
			)
			let listed = after
			let ids = distinctIds(listed, onlyCves)

			if (ids.size === 0) {
				const see = SEE_SECTION.exec(after)
				const heading = see?.[1]?.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

				listed = heading ? (section(result, heading) ?? "") : ""
				ids = distinctIds(listed, onlyCves)
			}

			const stated = Number(count[1])
			const withoutAliases = distinctIds(listed.replace(ALIASES, "$1"), onlyCves)

			if (ids.size > 0 && stated !== ids.size && stated !== withoutAliases.size) {
				lines.push(
					`"${count[0]}", but ${withoutAliases.size === 1 ? "1 id is" : `${withoutAliases.size} ids are`} listed: ${clip(line)}`,
				)
			}
		})
	}

	if (lines.length === 0) {
		return undefined
	}

	return {
		key: `id counts ${lines.join("\n")}`,
		message: [
			"Not completed: these counts differ from the advisory ids listed with them:",
			...lines.map((line) => `- ${line}`),
			"Count the ids you list, or list every id you count, and call attempt_completion again. Change nothing else.",
		].join("\n"),
	}
}

const MARKER_KINDS = ["TODO", "BUG", "PERF", "DIFF"] as const

// The five summary headings a Translate result ends with, as labels or headings.
const SUMMARY_LABEL = /^[#*_\s]*(Files|Markers|Checks|New dependencies|Flagged)[*_]*\s*:?[*_]*\s*/i

/** A Translate summary's section, from its label to the next of the five. */
function summarySection(result: string, label: string): string | undefined {
	const lines = result.split("\n")
	const start = lines.findIndex((line) => SUMMARY_LABEL.exec(line)?.[1]?.toLowerCase() === label.toLowerCase())

	if (start < 0) {
		return undefined
	}

	const body = [lines[start]!.replace(SUMMARY_LABEL, "")]

	for (const line of lines.slice(start + 1)) {
		if (SUMMARY_LABEL.test(line)) {
			break
		}

		body.push(line)
	}

	return body.join("\n")
}

/** The count a Markers section gives for each kind: "0 TODO(port), 4 DIFF(port)" or "DIFF(port): 4". */
function statedMarkerCounts(markers: string): Map<string, number> {
	const counts = new Map<string, number>()
	const before = /\b(\d+)\s*(?:×|x)?\s*(TODO|BUG|PERF|DIFF)\(port\)/g
	const after = /\b(TODO|BUG|PERF|DIFF)\(port\)\s*[:=]?\s*(\d+)\b/g

	if (before.test(markers)) {
		for (const match of markers.matchAll(before)) {
			counts.set(match[2]!, Number(match[1]))
		}
	} else {
		for (const match of markers.matchAll(after)) {
			counts.set(match[1]!, Number(match[2]))
		}
	}

	if (counts.size === 0 && /^\W*(?:none|no markers|0)\b/i.test(markers.trim())) {
		for (const kind of MARKER_KINDS) {
			counts.set(kind, 0)
		}
	}

	return counts
}

/** The target paths a Files section names after each arrow. */
function targetPaths(files: string): string[] {
	const targets: string[] = []

	for (const [, rest] of files.matchAll(/(?:->|→)\s*([^\n;]+)/g)) {
		const target =
			/\]\(<?([^()\s<>]+?)>?(?::\d+(?:[-:]\d+)?)?\)/.exec(rest!)?.[1] ??
			/`([^`\n]+)`/.exec(rest!)?.[1] ??
			/([\w@./-]+\.\w+)/.exec(rest!)?.[1]

		if (target) {
			try {
				targets.push(decodeURIComponent(target))
			} catch {
				targets.push(target)
			}
		}
	}

	return targets
}

/** Every file under `folder`, skipping dependency and VCS folders, up to a limit. */
async function filesUnder(folder: string, limit = 2000): Promise<string[]> {
	const found: string[] = []
	const pending = [folder]

	while (pending.length > 0 && found.length < limit) {
		const dir = pending.pop()!
		let entries: Dirent[]

		try {
			entries = await fs.readdir(dir, { withFileTypes: true })
		} catch {
			continue
		}

		for (const entry of entries) {
			const full = path.join(dir, entry.name)

			if (entry.isDirectory()) {
				if (!["node_modules", ".git", "target", "vendor"].includes(entry.name)) {
					pending.push(full)
				}
			} else if (entry.isFile()) {
				found.push(full)
			}
		}
	}

	return found.sort()
}

/**
 * A Translate summary whose Markers counts differ from the markers in the files
 * it wrote. A live run said "4 DIFF(port)" over target files that held 3. The
 * files counted are those under the folder the Files section's targets share,
 * as the mode's own rule counts them (search_files on the output folder).
 */
export async function findMiscountedMarkers(cwd: string, result: string): Promise<ReportProblem | undefined> {
	const markers = summarySection(result, "Markers")
	const files = summarySection(result, "Files")

	if (!cwd || !markers || !files) {
		return undefined
	}

	const stated = statedMarkerCounts(markers)
	const targets = targetPaths(files)
		.map((target) => path.resolve(cwd, target))
		.filter((target) => {
			const relative = path.relative(cwd, target)
			return relative.length > 0 && !relative.startsWith("..") && !path.isAbsolute(relative)
		})

	if (stated.size === 0 || targets.length === 0) {
		return undefined
	}

	// The deepest folder every target is in.
	let folder = path.dirname(targets[0]!)

	while (!targets.every((target) => target.startsWith(folder + path.sep)) && folder !== cwd) {
		folder = path.dirname(folder)
	}

	if (folder === cwd || path.relative(cwd, folder).startsWith("..")) {
		return undefined
	}

	const held = new Map<string, string[]>(MARKER_KINDS.map((kind) => [kind, []]))

	for (const file of await filesUnder(folder)) {
		const lines = await readLines(file)

		lines?.forEach((line, index) => {
			// A marker is written "DIFF(port): <reason>"; "see the DIFF(port) markers" mentions them.
			for (const match of line.matchAll(/\b(TODO|BUG|PERF|DIFF)\(port\):/g)) {
				held.get(match[1]!)!.push(`${path.relative(cwd, file).split(path.sep).join("/")}:${index + 1}`)
			}
		})
	}

	const wrong = [...stated].filter(([kind, count]) => held.get(kind)!.length !== count)

	if (wrong.length === 0) {
		return undefined
	}

	return {
		key: `markers ${wrong.map(([kind, count]) => `${kind}:${count}`).join(",")}`,
		message: [
			`Not completed: your Markers line differs from the markers the files under ${path.relative(cwd, folder).split(path.sep).join("/")} hold:`,
			...wrong.map(([kind, count]) => {
				const places = held.get(kind)!

				return `- ${kind}(port): you wrote ${count}, the files hold ${places.length}${places.length > 0 ? ` (${places.slice(0, 12).join(", ")}${places.length > 12 ? ", …" : ""})` : ""}`
			}),
			"Count them again with search_files (regex `\\(port\\)`) on the output folder: a marker is a comment written `DIFF(port): <reason>`, and a mention of one is not a marker. Correct the Markers line (and any list of markers that goes with it), and call attempt_completion again. Change nothing else.",
		].join("\n"),
	}
}

// An offer to do more, in the languages the reply-language reminder names.
const OFFER =
	/\b(?:let me know|want me to|would you like me to|shall I|should I|if you want me to|if you(?:'d| would)? like(?: me)?|I can (?:also |then )?(?:apply|change|check|look|search|run|switch|update|add|write|make|create|implement|fix|prepare|draft|show|help)|d[íi]melo|av[íi]same|h[áa]zmelo saber|ind[íi]came|si quieres que (?:lo |la |los |las |te |le )?(?:aplique|cambie|busque|revise|haga|añada|cree|edite|corrija|implemente|modifique|prepare|ejecute|pruebe|mire|compruebe|escriba|genere|actualice)\b|si me lo pides|¿quieres que|(?<!no )puedo (?:también )?(?:aplicar|cambiar|buscar|revisar|hacer|añadir|crear|mostrar|preparar|ayudar|ejecutar|implementar)\w*|sag(?:en Sie)? Bescheid|soll ich|möchtest du,? dass|ich kann (?:auch |dann )?(?:das |es )?(?:anwenden|ändern|suchen|prüfen|ausführen|umsetzen|erstellen|machen)|dis-moi|dites-moi|voulez-vous que|veux-tu que|je peux (?:aussi |ensuite )?(?:appliquer|modifier|chercher|vérifier|lancer|créer|faire)|me avise|quer que eu|fammi sapere|vuoi che)/i

/**
 * An offer in the last paragraph of a Chat answer. Chat answers and stops, and
 * it cannot edit files or run commands: live answers ended "puedo buscarlo en
 * el historial de git si me lo pides" and "dímelo y cambio a modo Code".
 */
export function findClosingOffer(result: string): ReportProblem | undefined {
	const paragraphs = result
		.replace(/^([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?^\1\2[ \t]*$/gm, "")
		.split(/\n\s*\n/)
		.map((paragraph) => paragraph.trim())
		.filter((paragraph) => paragraph.length > 0)
	const last = paragraphs[paragraphs.length - 1]

	if (!last || !OFFER.test(last)) {
		return undefined
	}

	return {
		key: "offer",
		message: [
			"Not completed: your answer ends with an offer:",
			`- ${clip(last)}`,
			"Chat answers and stops, so end with the answer itself: no offer to apply a change, to switch modes or to look further. This mode cannot run commands either, so it cannot search the git history or run tests. Remove the offer and call attempt_completion again. Change nothing else.",
		].join("\n"),
	}
}
