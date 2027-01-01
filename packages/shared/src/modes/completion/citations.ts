/**
 * Ported verbatim from the Nexgile Coding Agent (src/core/tools/helpers/completionCitations.ts) for attempt_completion's checks
 * (mode parity gap 3). Only the imports differ; agent messages are the adapter's
 * (`./messages.ts`).
 */
import * as fs from "../../utils/guarded-fs-promises.ts"
import * as path from "path"
import { readProjectFile } from "../../agent/core/project-files.ts"

/**
 * A link in a completion that names code and points at a line that does not
 * hold it.
 */
export interface MisplacedCitation {
	/** The link as written, for example [`max()`](src/stats.js:9). */
	link: string
	/**
	 * The name the line must hold, for example `max`: from the link's label, or
	 * from the inline code just before a link labelled with its file. Undefined
	 * for a link that names no code and points past the end of its file.
	 */
	name: string | undefined
	/** The path as written in the link. */
	file: string
	line: number
	/** What that line holds now; undefined when the file is shorter. */
	lineText: string | undefined
	/** The lines that do hold the name (at most three). */
	foundAt: number[]
	/** How many lines the file has. */
	lineCount: number
	/**
	 * Why the link cannot open at all: the folder has no such file (it is on
	 * another branch, in a pull request that is not checked out, deleted, or
	 * never existed), or its path has a space, which shows the link as text.
	 * "absent": a link without a line whose code label the file does not hold
	 * anywhere (a tool's name linked to a schema file).
	 */
	problem?: "missing" | "space" | "absent"
}

// Every link: [`label`](path:line), the form the markdown rules ask for, or a
// link to a file as a whole. A range (path:9-12) or a column (path:9:4) after
// the line is allowed, and the backticks may be missing. The path may hold a
// space, written %20 or (wrongly, which shows the link as text) as is.
const LINK = /!?\[(`[^`\n]*`|[^\]\n]*)\]\(([^()\n]+)\)/g

// The path and the line of a link's target: src/a.ts:12-14, src/a.ts:12:4, src/a.ts#L12.
const TARGET = /^(.+?)(?::(\d+)(?:-(\d+)|:\d+)?)?(?:#.*)?$/

// Targets that are not files in the folder: a web or editor address, an anchor,
// the home folder, or a Windows drive.
const NOT_A_FILE = /^(?:[a-z][a-z0-9+.-]*:\/\/|mailto:|tel:|data:|javascript:|vscode:|command:|#|~|[a-z]:[\\/])/i

// What a path looks like: it has a folder or an extension. Prose in brackets does not.
const LOOKS_LIKE_PATH = /\/|[\w-]\.[A-Za-z0-9]{1,10}$/

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

// A commit id: hex, with a digit and a letter, as `git log --oneline` prints it.
const COMMIT_ID = /^(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}$/

// owner/name, as GitHub Actions and scoped packages are written.
const REFERENCE = /^@?[\w-]+(?:\/[\w.-]+)+$/

// Inline code just before a link, joined to it by a word that places it there:
// "an `escapeValue` helper in [`src/csv.js`](src/csv.js:2)", "`toCsv([], [])`
// to [`test/csv.test.js`](test/csv.test.js:7)", "`MAX_ROWS` ([...](...))". At
// most one word may come between the code and that word.
const CODE_BEFORE_LINK =
	/`([^`\n]+)`((?:[ \t]+[\w'-]+)?[ \t]+(?:in|to|at|on|into|inside)[ \t]+|[ \t]*(?:—|–|:|\(|[ \t]-)[ \t]*)$/

// A single code name, perhaps qualified once and called: `escapeValue`,
// `Inventory.add()`, `toCsv([], [])`. A longer expression names no one line.
const SIMPLE_CODE = /^[A-Za-z_$][\w$]*(?:(?:\.|::|#)[A-Za-z_$][\w$]*)?(?:\([^()]*\))?$/

// Code the sentence says is gone from the line ("removed `oldHelper` from …").
const GONE = /\b(?:remov|delet|drop|strip|replac|renam)\w*\b/i

// Code the clause says is not there: "(no `engines` field in [`package.json`](package.json:1))".
const NOT_THERE = /\b(?:no|not|without|missing|lacks?|lacking|never|nor|neither|none)\b|n't\b/i

// A file the sentence says is gone or moved ("deleted [`old.js`](old.js)").
const FILE_GONE = /\b(?:remov|delet|drop|renam|mov(?:e|ed|es|ing)\b)\w*/i

// Files bigger than this are not read for a check.
const MAX_FILE_BYTES = 2 * 1024 * 1024

/**
 * The name a citation's label promises its line holds: `max()` → max,
 * `Inventory.add()` → add, `MAX_RETRIES` → MAX_RETRIES. Undefined for a label
 * that is a file name (`stats.js`, `src/stats.js`, `stats`) or not a single
 * code name (prose, an expression): those are not checked.
 */
export function citedName(label: string, file: string): string | undefined {
	const trimmed = label.trim()
	const base = path.basename(file.replace(/\\/g, "/"))

	if (!trimmed || trimmed === file || file.endsWith(trimmed) || base.startsWith(trimmed)) {
		return undefined
	}

	// An action or a scoped package: [`dorny/paths-filter`](ci.yml:23) must open
	// the line that uses it. Its version (`@v4`) is left out: a pin by SHA writes
	// the version in a comment. A path to a file or folder is not one.
	const reference = trimmed.replace(/(.)@[\w.-]*$/, "$1")

	const posixFile = file.replace(/\\/g, "/")

	if (
		REFERENCE.test(reference) &&
		!/\.[A-Za-z0-9]+$/.test(reference) &&
		!posixFile.replace(/\.[^./]+$/, "").endsWith(reference) &&
		!posixFile.startsWith(`${reference}/`)
	) {
		return reference
	}

	// A path to another file names no code on this line.
	if (/^[\w@.-]*\/[\w@./-]*\.[A-Za-z0-9]+$/.test(trimmed)) {
		return undefined
	}

	// A commit id is checked like a name, so that a link labelled with one opens a
	// line that holds it (a log entry), whether it starts with a digit or not.
	if (COMMIT_ID.test(trimmed)) {
		return trimmed
	}

	const withoutCall = trimmed.replace(/\([^()]*\)$/, "")
	const name = withoutCall.split(/\.|#|::/).pop() ?? ""

	return IDENTIFIER.test(name) ? name : undefined
}

/**
 * The name the inline code just before a link promises the linked line holds,
 * for a link whose label names no code. Undefined when there is no such code,
 * when it is not a single code name, or when the sentence says it was removed.
 */
function nameBeforeLink(text: string, linkStart: number, file: string): string | undefined {
	const lineStart = text.lastIndexOf("\n", linkStart - 1) + 1
	const before = text.slice(lineStart, linkStart)
	const match = CODE_BEFORE_LINK.exec(before)

	if (!match) {
		return undefined
	}

	const sentenceStart = Math.max(before.lastIndexOf(". ", match.index), before.lastIndexOf("; ", match.index))

	// A live Reviewer wrote "(no `engines` field in [`package.json`](package.json:1))":
	// the line need not hold what the clause says is not there.
	if (GONE.test(before.slice(sentenceStart + 1, match.index)) || NOT_THERE.test(clauseBefore(before, match.index))) {
		return undefined
	}

	// A commit before a link names when the code came, not code the line holds:
	// "The only commit was `f9c432b` in [`src/server.js`](src/server.js:19)".
	const code = match[1]!.trim()

	if (COMMIT_ID.test(code) || /\bcommits?\s*$/i.test(before.slice(0, match.index))) {
		return undefined
	}

	return SIMPLE_CODE.test(code) ? citedName(code, file) : undefined
}

/** The words of `before` from the start of their clause up to `end`. */
function clauseBefore(before: string, end: number): string {
	const start = Math.max(...[". ", "; ", ", ", "("].map((mark) => before.lastIndexOf(mark, end - 1)))

	return before.slice(start + 1, end)
}

function holds(lineText: string, name: string): boolean {
	const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

	return new RegExp(`(^|[^\\w$])${escaped}($|[^\\w$])`).test(lineText)
}

/**
 * Code blocks and inline code that hold a whole link are examples, not links:
 * blanked out (lengths kept, so positions still match the text).
 */
function withoutExamples(text: string): string {
	const blank = (part: string) => part.replace(/[^\n]/g, " ")
	const fenced = text.replace(/^([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?^\1\2[ \t]*$/gm, blank)

	return fenced
		.split("\n")
		.map((line) =>
			line
				.split("`")
				.map((part, index) => (index % 2 === 1 && part.includes("](") ? blank(part) : part))
				.join("`"),
		)
		.join("\n")
}

/**
 * The links in `text` that do not open what they promise, read from the files
 * as they are now. A model that edited a file cites the line its own edit
 * moved the name from (a live Dev run linked `max()` to line 9 after its edit
 * had moved it to line 12), and the reader takes the link as the agent's
 * claim. A line must hold the code name the label gives, or, for a link
 * labelled with its file, the code name written just before the link ("added
 * `toCsv` to [`test/csv.test.js`](test/csv.test.js:7)"); a link that names no
 * code must still point at a line the file has. A link to a file the folder
 * does not have opens nothing (live Code Reviewer and Merge Resolver runs
 * linked a pull request's files from a folder on main), and a path with a raw
 * space shows as text. Only paths inside `cwd` are checked.
 */
export async function findMisplacedCitations(cwd: string, text: string): Promise<MisplacedCitation[]> {
	const found: MisplacedCitation[] = []
	const files = new Map<string, string[] | null | undefined>()
	const seen = new Set<string>()

	if (!cwd) {
		return found
	}

	const scanned = withoutExamples(text)

	for (const match of scanned.matchAll(LINK)) {
		const link = text.slice(match.index!, match.index! + match[0].length)
		const [, rawLabel] = match
		// A title after the path ("path "title"") is not part of it, and a path in
		// angle brackets may hold spaces: the chat shows that form as a link.
		const written = match[2]!.trim().replace(/\s+"[^"]*"$/, "")
		const angled = /^<.*>$/.test(written)
		const target = angled ? written.slice(1, -1) : written
		const parts = TARGET.exec(target)

		if (seen.has(link) || !parts || NOT_A_FILE.test(target)) {
			continue
		}

		seen.add(link)

		const [, rawFile, lineNumber, rangeEnd] = parts
		let file = rawFile!

		try {
			file = decodeURIComponent(rawFile!)
		} catch {
			// A stray % is part of the name.
		}

		const label = rawLabel!.replace(/^`|`$/g, "")
		const line = lineNumber === undefined ? 0 : Number(lineNumber)
		const absolute = path.resolve(cwd, file.replace(/\\/g, "/"))
		const relative = path.relative(cwd, absolute)

		if (relative.startsWith("..") || path.isAbsolute(relative)) {
			continue
		}

		if (!files.has(absolute)) {
			files.set(absolute, await readLines(absolute))
		}

		const lines = files.get(absolute)

		if (lines === null) {
			// No such file or folder here.
			const lineStart = text.lastIndexOf("\n", match.index! - 1) + 1

			if (LOOKS_LIKE_PATH.test(file) && !FILE_GONE.test(text.slice(lineStart, match.index!))) {
				found.push({
					link,
					name: undefined,
					file,
					line,
					lineText: undefined,
					foundAt: [],
					lineCount: 0,
					problem: "missing",
				})
			}

			continue
		}

		if (!angled && /\s/.test(rawFile!)) {
			found.push({
				link,
				name: undefined,
				file,
				line,
				lineText: undefined,
				foundAt: [],
				lineCount: 0,
				problem: "space",
			})
			continue
		}

		// A folder or a file too big to read: nothing more to check.
		if (!lines) {
			continue
		}

		if (line < 1) {
			// A link to the whole file whose label is code must name code the file
			// holds: a live DB Architect result linked [`switch_mode`] (a tool's name)
			// to its schema file. Only a label in backticks claims to be code, and a
			// folder on the path ([`config`](config/app.json)) names no code.
			const codeName = /^`.+`$/.test(rawLabel!.trim()) ? citedName(label, file) : undefined
			const folders = file.replace(/\\/g, "/").split("/").slice(0, -1)
			const lineStart = text.lastIndexOf("\n", match.index! - 1) + 1
			const negated = NOT_THERE.test(clauseBefore(text.slice(lineStart, match.index!), match.index! - lineStart))

			if (codeName && !negated && !folders.includes(codeName) && !lines.some((text) => holds(text, codeName))) {
				found.push({
					link,
					name: codeName,
					file,
					line,
					lineText: undefined,
					foundAt: [],
					lineCount: lines.length,
					problem: "absent",
				})
			}

			continue
		}

		const labelName = citedName(label, file)
		const name = labelName ?? nameBeforeLink(scanned, match.index!, file)
		const lastLine = Math.max(line, Number(rangeEnd ?? lineNumber))
		// Code named before a link is a looser claim than a label: a line next to the
		// one cited will do ("throws a `RangeError` at [...](...:13)" for the `if` above it).
		const slack = labelName === undefined ? 1 : 0
		const lineText = lines[line - 1]

		if (lineText === undefined) {
			// A line the file does not have opens nothing, whatever the link names. A
			// live Dev run linked `module.exports` to line 29 of a 28-line file, and the
			// slack below took line 28 for it.
			const foundAt = name === undefined ? [] : linesHolding(lines, name)

			found.push({ link, name, file, line, lineText, foundAt, lineCount: lines.length })
			continue
		}

		if (name === undefined) {
			// Nothing to look for on the line: it only has to exist.
			continue
		}

		if (lines.slice(Math.max(0, line - 1 - slack), lastLine + slack).some((cited) => holds(cited, name))) {
			continue
		}

		found.push({
			link,
			name,
			file,
			line,
			lineText: lineText.trim(),
			foundAt: linesHolding(lines, name),
			lineCount: lines.length,
		})
	}

	return found
}

/** The first three lines (1-based) that hold `name`. */
function linesHolding(lines: string[], name: string): number[] {
	const foundAt: number[] = []

	for (let index = 0; index < lines.length && foundAt.length < 3; index++) {
		if (holds(lines[index]!, name)) {
			foundAt.push(index + 1)
		}
	}

	return foundAt
}

/** A file's lines; undefined for a folder or a file too big to read, null when nothing is there. */
export async function readLines(file: string): Promise<string[] | null | undefined> {
	let stat: Awaited<ReturnType<typeof fs.stat>>

	try {
		stat = await fs.stat(file)
	} catch {
		return null
	}

	try {
		if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
			return undefined
		}

		const lines = (await readProjectFile(file)).toString("utf8").split(/\r?\n/)

		// A final line break ends the last line; it does not start another one.
		if (lines.length > 1 && lines[lines.length - 1] === "") {
			lines.pop()
		}

		return lines
	} catch {
		return undefined
	}
}

/** The refusal the model reads: each link, what its line holds, and where the name is. */
export function describeMisplacedCitations(citations: MisplacedCitation[]): string {
	const lines = citations.map((citation) => {
		if (citation.problem === "missing") {
			return `- ${citation.link}: this folder has no ${citation.file}.`
		}

		if (citation.problem === "space") {
			return `- ${citation.link}: the path has a space, so the chat shows this as text, not as a link; write each space in the link's path as %20.`
		}

		if (citation.problem === "absent") {
			return COMMIT_ID.test(citation.name ?? "")
				? `- ${citation.link}: \`${citation.name}\` is a commit, not code in ${citation.file}: write it in inline code, and link the file by its path.`
				: `- ${citation.link}: \`${citation.name}\` does not appear in ${citation.file}.`
		}

		const at =
			citation.lineText === undefined
				? `${citation.file} has fewer than ${citation.line} lines (it has ${citation.lineCount})`
				: `line ${citation.line} of ${citation.file} is \`${citation.lineText.slice(0, 120)}\``

		if (citation.name === undefined) {
			return `- ${citation.link}: ${at}.`
		}

		const where =
			citation.foundAt.length === 0
				? COMMIT_ID.test(citation.name)
					? `\`${citation.name}\` is a commit, not code in that file: write it in inline code, and link the file by its path`
					: `\`${citation.name}\` does not appear in that file`
				: `\`${citation.name}\` is on line ${citation.foundAt.join(", ")}`

		return `- ${citation.link}: ${at}; ${where}.`
	})

	return [
		"Not completed: these links in your result would not open what they name: a line or a file that does not hold the code they name, a line the file does not have, or a file this folder does not have:",
		...lines,
		"Links open the files as they are in the folder now. Read the files again if you need to, correct the line numbers (or link the file without a line), and call attempt_completion again with the corrected result. Keep them as links: writing a link as inline code does not correct its line. When the code is on another branch or in a commit that is not checked out, say which, and link the file without a line; when this folder has no such file at all, write its path and line in inline code instead of a link, and say where it is (`src/csv.js` line 5, on branch feature/csv-export). A name no file here holds (a tool, a command, a setting) is inline code, not a link. Change nothing else.",
	].join("\n")
}
