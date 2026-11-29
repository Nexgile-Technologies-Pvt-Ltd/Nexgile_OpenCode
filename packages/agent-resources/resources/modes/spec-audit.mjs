#!/usr/bin/env node
// Spec Bootstrap — wiki audit script (v2)
//
// Implements all nine audits from the Greenfield Documentation Bootstrap
// workflow (the Spec Bootstrap and Spec Sync modes). Cross-platform
// (Windows / macOS / Linux). The extension ships this file and the two modes
// run it by absolute path; a project may also keep its own copy:
//
//   node scripts/spec-audit.mjs
//   node scripts/spec-audit.mjs --root path/to/project
//   node scripts/spec-audit.mjs --root . --skip operational   (before Phase 5)
//   node scripts/spec-audit.mjs --help
//
// Audits:
//   4.1 Deeplinks       — paths, anchors, [planned] tag, anchor placement, external URL allowlist
//   4.2 Page size       — per-template line caps
//   4.3 Orphans         — unreachable pages (link-resolved, not basename substring)
//   4.4 Forbidden       — vague verbs, scope creep, stricter GAP-ID format, code-fence aware
//   4.5 Provenance      — Sources / Status / Page-size budget headers, all three
//   4.6 Anatomy         — H1 uniqueness, <a id> immediately before each H2, ## Verify block (a wiki
//                         search leaves its own page out; a server command's Expected says "not run";
//                         a Verify command that is only `git grep` or `git ls-files` is run again,
//                         without a shell, and its Expected line must list every path it prints)
//   4.7 Operational     — .nexgilerules, log.md (and its last-synced commit), roadmap.md, archives, transcript
//   4.8 Interview cites — every Q<N> citation resolves to transcript heading
//   4.9 Microservices   — per-service folder completeness (conditional on services/ existing)
//
// Exits 0 if every audit that ran passed, 1 if any failed, 2 on bad arguments.

import { Buffer } from "node:buffer"
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, promises as fs } from "node:fs"
import path from "node:path"
import process from "node:process"

const USAGE = `Usage: node spec-audit.mjs [--root <project folder>] [--skip operational]

Runs the nine wiki audits of the Spec Bootstrap workflow on <project folder>/docs/wiki.

  --root <folder>      project root that contains docs/wiki (default: the current folder)
  --skip operational   skip audit 4.7 (.nexgilerules, docs/log.md, docs/roadmap.md, the
                       workflow archive and the interview transcript). Spec Bootstrap creates
                       most of these in its final phase, so it passes this flag until then.
                       Audit 4.8 still fails if the interview transcript is missing.
  --help               show this help

Exit code: 0 = every audit that ran passed, 1 = an audit failed, 2 = bad arguments.`

const SKIPPABLE_AUDITS = new Set(["operational"])

function usageError(message) {
	console.error(`${message}\n\n${USAGE}`)
	process.exit(2)
}

const args = process.argv.slice(2)
if (args.includes("--help") || args.includes("-h")) {
	console.log(USAGE)
	process.exit(0)
}
const rootIdx = args.indexOf("--root")
if (rootIdx >= 0 && (!args[rootIdx + 1] || args[rootIdx + 1].startsWith("--"))) {
	usageError("--root needs a folder, e.g. --root .")
}
const projectRoot = rootIdx >= 0 ? path.resolve(args[rootIdx + 1]) : process.cwd()
const skipIdx = args.indexOf("--skip")
const skippedAudits = new Set()
if (skipIdx >= 0) {
	const value = args[skipIdx + 1]
	if (!value || value.startsWith("--")) usageError("--skip needs an audit name, e.g. --skip operational")
	for (const name of value.split(",")) {
		if (!SKIPPABLE_AUDITS.has(name)) usageError(`--skip: unknown audit "${name}"`)
		skippedAudits.add(name)
	}
}
const wikiDir = path.join(projectRoot, "docs", "wiki")

// ─── Configuration ───────────────────────────────────────────────────────────

const PAGE_CAPS_BY_BASENAME = {
	"glossary.md": 200,
	"00-catalog.md": 200,
	"01-roles.md": 200,
	"02-scopes.md": 200,
	"fixtures.md": 200,
}

function pageSizeCap(filePath) {
	const relPath = rel(filePath)
	const base = path.basename(relPath)
	// Special case: data/00-overview.md → 150 (per template)
	if (/^docs\/wiki\/data\/00-overview\.md$/.test(relPath)) return 150
	if (relPath.includes("/runbooks/")) return 200
	if (base in PAGE_CAPS_BY_BASENAME) return PAGE_CAPS_BY_BASENAME[base]
	if (base === "00-overview.md") return 200
	return 300
}

const FORBIDDEN_PATTERNS = [
	{ pattern: /\bTBD\b/g, label: "TBD" },
	{ pattern: /\bTODO\b/g, label: "TODO" },
	{ pattern: /\bFIXME\b/g, label: "FIXME" },
	{ pattern: /\bhandles\b/gi, label: "handles" },
	{ pattern: /\bmanages\b/gi, label: "manages" },
	{ pattern: /\bsupports\b/gi, label: "supports" },
	{ pattern: /\bdeals with\b/gi, label: "deals with" },
	{ pattern: /\bbest practices?\b/gi, label: "best practices" },
	{ pattern: /\bindustry[- ]standard\b/gi, label: "industry standard" },
	{ pattern: /\brobust\b/gi, label: "robust" },
	{ pattern: /\bin the future\b/gi, label: "in the future" },
	{ pattern: /\bwill support\b/gi, label: "will support" },
	{ pattern: /\bis planned to\b/gi, label: "is planned to" },
	{ pattern: /see the [a-z]+ docs/gi, label: "see the X docs (vague link)" },
]

// GAP-ID: ≥2-letter category, 1-3 digit number, optional `:descriptor`.
// Matches: [GAP-AUTH-01], [GAP-DATA-12], [GAP-UI-3:schema blocked]
// Rejects: [GAP-A-1], [GAP--1], [GAP-AAAAAAAAA-1]
const GAP_ID_RE = /\[GAP-[A-Z]{2,8}-\d{1,3}(?::[^\]]+)?\]/

const REQUIRED_SERVICE_FILES = ["00-overview.md", "api.md", "data.md", "events.md", "runbook.md"]

// ─── Output helpers ──────────────────────────────────────────────────────────

const colors = {
	reset: "\x1b[0m",
	red: "\x1b[31m",
	green: "\x1b[32m",
	yellow: "\x1b[33m",
	cyan: "\x1b[36m",
	bold: "\x1b[1m",
	dim: "\x1b[2m",
}

function header(text) {
	console.log(`\n${colors.bold}${colors.cyan}${text}${colors.reset}`)
	console.log(colors.dim + "─".repeat(text.length) + colors.reset)
}

function pass(text) {
	console.log(`${colors.green}✓ PASS${colors.reset} ${text}`)
}

function skip(text) {
	console.log(`${colors.yellow}~ SKIP${colors.reset} ${text}`)
}

function fail(text, details = []) {
	console.log(`${colors.red}✗ FAIL${colors.reset} ${text}`)
	for (const detail of details) {
		console.log(`  ${colors.dim}${detail}${colors.reset}`)
	}
}

function rel(p) {
	return path.relative(projectRoot, p).replaceAll("\\", "/")
}

// ─── FS helpers ──────────────────────────────────────────────────────────────

async function walk(dir) {
	const out = []
	let entries
	try {
		entries = await fs.readdir(dir, { withFileTypes: true })
	} catch {
		return out
	}
	for (const entry of entries) {
		const full = path.join(dir, entry.name)
		if (entry.isDirectory()) {
			out.push(...(await walk(full)))
		} else if (entry.isFile() && entry.name.endsWith(".md")) {
			out.push(full)
		}
	}
	return out
}

async function readFileSafe(p) {
	try {
		return await fs.readFile(p, "utf8")
	} catch {
		return null
	}
}

async function fileExists(p) {
	try {
		await fs.access(p)
		return true
	} catch {
		return false
	}
}

async function dirEntries(dir) {
	try {
		return await fs.readdir(dir)
	} catch {
		return []
	}
}

// ─── Markdown helpers ────────────────────────────────────────────────────────

/** Returns per-line booleans: true if the line is inside a fenced code block (or is the fence itself). */
function classifyFences(lines) {
	const inFence = new Array(lines.length).fill(false)
	let fence = false
	for (let i = 0; i < lines.length; i++) {
		const isFence = /^\s*```/.test(lines[i])
		if (isFence) {
			inFence[i] = true
			fence = !fence
		} else {
			inFence[i] = fence
		}
	}
	return inFence
}

/** Number of lines in a file. A final newline ends the last line; it does not start another one. */
function countLines(content) {
	const lines = content.split(/\r?\n/)
	if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop()
	return lines.length
}

function findHeadingLines(lines, inFence, level) {
	const re = new RegExp(`^${"#".repeat(level)} [^#]`)
	const out = []
	for (let i = 0; i < lines.length; i++) {
		if (inFence[i]) continue
		if (re.test(lines[i])) out.push(i)
	}
	return out
}

// ─── Audit 4.1: Deeplinks ────────────────────────────────────────────────────

async function auditDeeplinks(pages, allowedExternalUrls) {
	header("4.1 Deeplink audit")
	const failures = []
	const mdLinkRe = /\[([^\]]+)\]\(([^)#]+)(?:#([^)]+))?\)/g
	// Code-ref: backticked path with optional :line[-line] suffix.
	// Path is anything that looks like a file with an extension (≥1 char after dot, not whitespace).
	const codeRefRe = /`([^`\n]+\.[A-Za-z0-9]{1,8})(?::(\d+(?:-\d+)?))?`/g

	for (const page of pages) {
		const content = await readFileSafe(page)
		if (!content) continue
		const pageDir = path.dirname(page)
		const lines = content.split(/\r?\n/)
		const inFence = classifyFences(lines)

		for (let i = 0; i < lines.length; i++) {
			// Fenced code is an example, not a cross-reference (`handlers[type](event)` is not a link).
			if (inFence[i]) continue
			const line = lines[i]
			// `[planned]` anywhere on the line exempts its links and paths (the target is future work).
			const planned = /\[planned\]/.test(line)

			// Markdown links
			for (const match of line.matchAll(mdLinkRe)) {
				const target = match[2]
				const anchor = match[3]
				// External URL: must be in the allowlist
				if (/^https?:\/\//.test(target)) {
					const cleaned = target.replace(/[.,;)]+$/, "")
					if (!allowedExternalUrls.has(cleaned)) {
						failures.push(`${rel(page)}:${i + 1}: external URL ${cleaned} not in transcript allowlist`)
					}
					continue
				}
				if (target.startsWith("mailto:") || target.startsWith("#")) continue
				if (planned) continue

				// Relative links resolve against the folder of the page that contains them.
				const targetAbs = path.resolve(pageDir, target)
				if (!(await fileExists(targetAbs))) {
					failures.push(`${rel(page)}:${i + 1}: link → ${target} (file not found)`)
					continue
				}
				if (anchor) {
					const targetContent = await readFileSafe(targetAbs)
					if (targetContent && !targetContent.includes(`id="${anchor}"`)) {
						failures.push(`${rel(page)}:${i + 1}: link → ${target}#${anchor} (anchor not found in target)`)
					}
				}
			}

			// Code refs (paths from the project root)
			if (planned) continue
			for (const match of line.matchAll(codeRefRe)) {
				const ref = match[1]
				// Placeholders (`<table>`), globs (`*`, `?`) and prose with spaces are not paths.
				if (/[*?<>\s]/.test(ref)) continue
				// URLs and absolute paths (`/robots.txt` as a route) are not project files.
				if (ref.includes("://") || ref.startsWith("/")) continue
				// Only path-like references are checked: one with a folder (`apps/x/y.ts`) or a
				// `:line` suffix. A bare dotted name is an event, domain, version or dotfile
				// (`user.created`, `example.com`, `.env.local`), not a code reference.
				if (!ref.includes("/") && !match[2]) continue

				const refAbs = path.resolve(projectRoot, ref)
				if (!(await fileExists(refAbs))) {
					failures.push(`${rel(page)}:${i + 1}: code ref → ${ref} (file not found, no [planned] tag)`)
				}
			}
		}

		// Anchor placement (every H2 preceded by <a id>) is enforced in audit 4.6 (anatomy).
	}

	if (failures.length === 0) {
		pass(`${pages.length} pages — every deeplink resolves`)
		return true
	}
	fail(`${failures.length} broken deeplinks`, failures.slice(0, 30))
	if (failures.length > 30) console.log(`  ${colors.dim}… and ${failures.length - 30} more${colors.reset}`)
	return false
}

// ─── Audit 4.2: Page size ────────────────────────────────────────────────────

async function auditPageSize(pages) {
	header("4.2 Page-size audit")
	const failures = []
	for (const page of pages) {
		const content = await readFileSafe(page)
		if (!content) continue
		const lineCount = countLines(content)
		const cap = pageSizeCap(page)
		if (lineCount > cap) {
			failures.push(`${rel(page)}: ${lineCount} lines (cap ${cap})`)
		}
	}
	if (failures.length === 0) {
		pass(`${pages.length} pages — all under their line cap`)
		return true
	}
	fail(`${failures.length} pages exceed cap`, failures)
	return false
}

// ─── Audit 4.3: Orphans ──────────────────────────────────────────────────────

async function auditOrphans(pages) {
	header("4.3 Orphan audit")
	const failures = []
	const referenced = new Set()
	const mdLinkRe = /\[([^\]]+)\]\(([^)#]+)(?:#[^)]+)?\)/g

	for (const page of pages) {
		const content = await readFileSafe(page)
		if (!content) continue
		const pageDir = path.dirname(page)
		const lines = content.split(/\r?\n/)
		const inFence = classifyFences(lines)
		for (let i = 0; i < lines.length; i++) {
			// Same rule as the deeplink audit: a link inside fenced code is an example, not a link.
			if (inFence[i]) continue
			for (const m of lines[i].matchAll(mdLinkRe)) {
				const target = m[2]
				if (/^https?:\/\//.test(target) || target.startsWith("mailto:") || target.startsWith("#")) continue
				const resolved = path.resolve(pageDir, target).replaceAll("\\", "/")
				referenced.add(resolved)
			}
		}
	}

	for (const page of pages) {
		const base = path.basename(page)
		if (base === "00-INDEX.md") continue
		if (!referenced.has(page.replaceAll("\\", "/"))) {
			failures.push(`${rel(page)} (no markdown link from any other page)`)
		}
	}

	if (failures.length === 0) {
		pass(`${pages.length} pages — all reachable via markdown link`)
		return true
	}
	fail(`${failures.length} orphaned pages`, failures.slice(0, 30))
	if (failures.length > 30) console.log(`  ${colors.dim}… and ${failures.length - 30} more${colors.reset}`)
	return false
}

// ─── Audit 4.4: Forbidden patterns ───────────────────────────────────────────

async function auditForbiddenPatterns(pages) {
	header("4.4 Forbidden-pattern scan")
	const failures = []

	for (const page of pages) {
		const content = await readFileSafe(page)
		if (!content) continue
		const lines = content.split(/\r?\n/)
		const inFence = classifyFences(lines)

		for (let i = 0; i < lines.length; i++) {
			const line = lines[i]
			// Code fences are exempt — examples may legitimately use these words
			if (inFence[i]) continue
			// Lines tagged with a well-formed GAP-ID are exempt
			if (GAP_ID_RE.test(line)) continue
			// Lines that simply mention the GAP-ID syntax in an instructional context (e.g. inside the .nexgilerules itself or a how-to) — handled by exempting code fences above.

			for (const { pattern, label } of FORBIDDEN_PATTERNS) {
				pattern.lastIndex = 0
				if (pattern.test(line)) {
					failures.push(`${rel(page)}:${i + 1}: "${label}" — ${line.trim().slice(0, 80)}`)
					break
				}
			}
		}

		// Sloppy GAP-ID: looks like `[GAP-...-...]` but doesn't match the strict format.
		const sloppyGapRe = /\[GAP-[^\]]*\]/g
		for (let i = 0; i < lines.length; i++) {
			if (inFence[i]) continue
			for (const m of lines[i].matchAll(sloppyGapRe)) {
				if (!GAP_ID_RE.test(m[0])) {
					failures.push(`${rel(page)}:${i + 1}: malformed GAP-ID ${m[0]} (expected [GAP-XX-NN])`)
				}
			}
		}
	}

	if (failures.length === 0) {
		pass(`${pages.length} pages — no forbidden patterns`)
		return true
	}
	fail(`${failures.length} forbidden-pattern hits`, failures.slice(0, 30))
	if (failures.length > 30) console.log(`  ${colors.dim}… and ${failures.length - 30} more${colors.reset}`)
	return false
}

// ─── Audit 4.5: Provenance ───────────────────────────────────────────────────

async function auditProvenance(pages) {
	header("4.5 Provenance audit")
	const failures = []

	for (const page of pages) {
		const content = await readFileSafe(page)
		if (!content) continue
		const head = content.split(/\r?\n/).slice(0, 12).join("\n")

		if (!/>\s*\*\*Sources\*\*/.test(head)) {
			failures.push(`${rel(page)}: missing > **Sources** line in first 12 lines`)
		}
		if (!/>\s*\*\*Status\*\*\s*—\s*\[(spec|code|drift)\]/.test(head)) {
			failures.push(`${rel(page)}: missing or malformed > **Status** — [spec|code|drift]`)
		}
		if (!/>\s*\*\*Page-size budget\*\*\s*—\s*used\s+\d+\s*\/\s*\d+\s*lines?/i.test(head)) {
			failures.push(`${rel(page)}: missing or malformed > **Page-size budget** — used N / cap lines`)
		}
	}

	if (failures.length === 0) {
		pass(`${pages.length} pages — provenance triplet (Sources, Status, Page-size budget) present`)
		return true
	}
	fail(`${failures.length} provenance failures`, failures.slice(0, 30))
	if (failures.length > 30) console.log(`  ${colors.dim}… and ${failures.length - 30} more${colors.reset}`)
	return false
}

// ─── Audit 4.6: Page anatomy ─────────────────────────────────────────────────

/** Commands that need a running server or database: a bootstrap or a sync never has one, so never runs them. */
const SERVER_COMMAND_RE =
	/^(?:curl|wget|invoke-webrequest|invoke-restmethod|iwr|irm|psql|mysql|mongosh|redis-cli)(?:\.exe)?$/i

/** Shell words of a command line, quotes removed: `git grep "a b" -- x` → git, grep, a b, --, x. */
function shellWords(command) {
	return (command.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^(["'])([\s\S]*)\1$/, "$2"))
}

/** A path as git reads a pathspec from the project root: forward slashes, no leading `./`, no trailing `/`. */
function normalizePathspec(p) {
	return p
		.replaceAll("\\", "/")
		.replace(/^(?:\.\/)+/, "")
		.replace(/\/+$/, "")
}

/** The path an exclude pathspec leaves out (`:(exclude)x`, `:!x`, `:^x`), or null for any other word. */
function excludedPath(word) {
	const long = word.match(/^:\(([^)]*)\)(.*)$/)
	if (long) return long[1].split(",").includes("exclude") ? normalizePathspec(long[2]) : null
	const short = word.match(/^:([!^/]*):?(.*)$/)
	return short && /[!^]/.test(short[1]) ? normalizePathspec(short[2]) : null
}

const covers = (spec, page) => spec === "" || page === spec || page.startsWith(`${spec}/`)

/** Characters that expand, or that shells read differently, even inside quotes: a line with one anywhere is never run. */
const EXPANDS_RE = /[$`!%\r\n]/
/** Characters that chain or redirect a command: a line with one outside quotes is never run ("a|b" is a git grep pattern). */
const CHAINS_RE = /[;|&<>]/

/** One word that bash and PowerShell read alike: plain characters, "double-quoted" or 'single-quoted' text. */
const PLAIN_WORD = String.raw`(?:[\p{L}\p{N}_./:=+-]|"(?:[^"\\]|\\[^"\\])*"|'[^']*')+`
const PLAIN_COMMAND_RE = new RegExp(String.raw`^${PLAIN_WORD}(?:\s+${PLAIN_WORD})*$`, "u")
const PLAIN_WORD_RE = new RegExp(PLAIN_WORD, "gu")
const QUOTED_RE = /"((?:[^"\\]|\\[^"\\])*)"|'([^']*)'/g
const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g

/**
 * The git arguments of a Verify command the audit runs itself: `git grep` or `git ls-files`
 * and plain words, nothing a shell would chain, redirect or expand. Null for any other command,
 * and for an option that makes git start another program: `-O` / `--open-files-in-pager`,
 * `--textconv` or `--ext-grep`, written in full or abbreviated.
 */
function readOnlyGitArgs(command) {
	const line = command.trim().replace(/^\$\s+/, "")
	if (EXPANDS_RE.test(line) || CHAINS_RE.test(line.replace(QUOTED_RE, "")) || !PLAIN_COMMAND_RE.test(line)) {
		return null
	}
	const words = line.match(PLAIN_WORD_RE).map((w) => w.replace(QUOTED_RE, "$1$2"))
	if (words[0] !== "git" || (words[1] !== "grep" && words[1] !== "ls-files")) return null
	if (words.slice(2).some((w) => /^-[^-]*O|^--(?:op|textc|ext)/.test(w))) return null
	return words.slice(1)
}

/**
 * What `git <args>` prints in the project root, or null if it failed (git grep exits 1 when nothing
 * matches: no output). With core.quotePath=false git prints a path with non-ASCII letters as it is,
 * not quoted and escaped ("src/m\303\263dulo/a.js"), so the path can be found on disk.
 */
function gitOutput(args) {
	try {
		return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
			cwd: projectRoot,
			encoding: "utf8",
			shell: false,
			timeout: 10_000,
			stdio: ["ignore", "pipe", "ignore"],
			windowsHide: true,
		})
	} catch (err) {
		return err.status === 1 && !err.signal ? String(err.stdout ?? "") : null
	}
}

/** A line with its quote, list and bold markers removed, so an Expected line starts with "Expected". */
const expectedLabel = (line) =>
	line
		.trim()
		.replace(/^(?:[>*-]\s*)+/, "")
		.replace(/^\*\*/, "")
const isExpectedLine = (line) => /^Expected\b/i.test(expectedLabel(line))

/**
 * The Expected line at `idx`, with the lines that continue its paragraph and, when nothing
 * follows "Expected:", the fenced block under it, which holds output, not a command.
 * `last` is the index of the last line it takes.
 */
function expectedBlock(lines, inFence, idx, end) {
	const taken = [lines[idx]]
	let last = idx
	const continues = (i) =>
		i < end && !inFence[i] && lines[i].trim() !== "" && !/^#/.test(lines[i]) && !isExpectedLine(lines[i])
	while (continues(last + 1)) taken.push(lines[++last])
	if (/:\s*(?:\*\*)?\s*$/.test(taken.join(" "))) {
		let open = last + 1
		while (open < end && lines[open].trim() === "") open++
		if (open < end && /^\s*```/.test(lines[open])) {
			last = open
			while (last + 1 < end && inFence[last + 1] && !/^\s*```/.test(lines[last + 1])) taken.push(lines[++last])
			if (last + 1 < end && /^\s*```/.test(lines[last + 1])) last++
		}
	}
	return { text: taken.join("\n"), last }
}

/** Whether an Expected line says the command prints nothing: "Expected: no output". */
function saysNoOutput(expected) {
	const said = expectedLabel(expected).replace(/^Expected\b(?:\*\*)?\s*(?:\([^)]*\))?\s*:?\s*(?:\*\*)?/i, "")
	return /^\W*no output\b/i.test(said)
}

/**
 * Whether `text` names `p` as a whole path: "src/a.js:12" and "src/a.js." do, "docs/src/a.js" and
 * "src/a.json" don't. A path with non-ASCII letters may also be written as a terminal's git prints
 * it, quoted with each such byte in octal: "src/m\303\263dulo/a.js".
 */
function namesPath(text, p) {
	const escaped = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
	if (new RegExp(`(?<![\\w./-])(?:\\./)?${escaped}(?![\\w/-]|\\.\\w)`).test(text.replaceAll("\\", "/"))) return true
	const bytes = [...Buffer.from(p, "utf8")]
	if (!bytes.some((b) => b >= 0x80)) return false
	const octal = bytes.map((b) => (b < 0x80 ? String.fromCharCode(b) : `\\${b.toString(8)}`)).join("")
	return text.includes(`"${octal}"`)
}

/** "a, b, c and 2 more" */
const listed = (items) =>
	items.length > 3 ? `${items.slice(0, 3).join(", ")} and ${items.length - 3} more` : items.join(", ")

/**
 * What an Expected line gets wrong about what its commands print when the audit runs them
 * again: a path they print that it does not list, or any output when it says "no output".
 * Only checked when every command since the previous Expected line is a plain git command
 * that ran; `commands` holds their arguments (null for a command the audit does not run).
 */
function expectedOutputProblems(where, commands, expected) {
	if (commands.length === 0 || commands.includes(null)) return []
	const outputs = commands.map(gitOutput)
	if (outputs.includes(null)) return []
	const printed = outputs
		.join("")
		.replace(ANSI_RE, "")
		.split(/\r?\n|\0/)
		.filter((l) => l.trim() !== "")
	// git grep prints "path:line:text" (or the path alone with -l), git ls-files one path per line.
	const paths = [
		...new Set(printed.map((l) => l.split(":")[0]).filter((p) => p && existsSync(path.join(projectRoot, p)))),
	]
	const fix = "(run it again and write Expected from what it prints)"
	if (saysNoOutput(expected)) {
		if (printed.length === 0) return []
		const count = printed.length === 1 ? "1 line" : `${printed.length} lines`
		const from = paths.length > 0 ? `, from ${listed(paths)}` : ""
		return [`${where}: Expected says "no output", but Verify prints ${count}${from} ${fix}`]
	}
	const missing = paths.filter((p) => !namesPath(expected, p))
	return missing.length > 0
		? [`${where}: Verify prints ${listed(missing)}, which its Expected line does not list ${fix}`]
		: []
}

/**
 * The Verify-block problems live bootstraps wrote: a `git grep` over docs/wiki that also
 * searches its own page (so it matches its own Verify line and its Expected line can't be
 * true), a command that needs a running server or database under a plain `Expected:` line
 * (nothing here ran it), and an Expected line written before later pages changed what the
 * command prints (each plain `git grep` / `git ls-files` command is run again to check it).
 */
function verifyBlockProblems(page, lines, inFence, verifyIdx) {
	const problems = []
	let end = lines.length
	for (let i = verifyIdx + 1; i < lines.length; i++) {
		if (!inFence[i] && /^## /.test(lines[i])) {
			end = i
			break
		}
	}
	const pageRel = rel(page)
	let serverCommand = null
	// The commands since the last Expected line: the git arguments the audit may run, or null.
	let commands = []
	for (let i = verifyIdx + 1; i < end; i++) {
		const isFenceLine = /^\s*```/.test(lines[i])
		if (inFence[i] && !isFenceLine) {
			// One command, joined across bash `\`, PowerShell `` ` `` and cmd `^` line continuations.
			let command = lines[i]
			const at = i
			while (/[\\`^]\s*$/.test(command) && i + 1 < end && inFence[i + 1] && !/^\s*```/.test(lines[i + 1])) {
				command = command.replace(/[\\`^]\s*$/, " ") + lines[++i]
			}
			const words = shellWords(command.trim().replace(/^\$\s+/, ""))
			if (words[0] === "git" && words[1] === "grep") {
				const searched = words.filter((w) => !w.startsWith(":")).map(normalizePathspec)
				const excluded = words.map(excludedPath).filter((p) => p !== null)
				const wiki = searched.find((w) => /^docs(?:\/|$)/.test(w) && covers(w, pageRel))
				if (wiki && !excluded.some((x) => covers(x, pageRel))) {
					problems.push(
						`${pageRel}:${at + 1}: Verify searches ${wiki} without leaving this page out, so it matches its own Verify line (add ":(exclude)${pageRel}")`,
					)
				}
			}
			if (words[0] && SERVER_COMMAND_RE.test(words[0]) && !serverCommand) serverCommand = words[0]
			// A blank line or a `#` comment is no command; one split over several lines is never run.
			if (words[0] && !words[0].startsWith("#")) commands.push(i === at ? readOnlyGitArgs(command) : null)
			continue
		}
		if (inFence[i] || !isExpectedLine(lines[i])) continue
		const text = expectedLabel(lines[i])
		if (serverCommand) {
			if (!/^Expected(?:\*\*)?\s*\(not run:/i.test(text)) {
				problems.push(
					`${pageRel}:${i + 1}: Verify runs ${serverCommand}, which needs a running server or database, under a plain "Expected" line (write "Expected (not run: <reason>):")`,
				)
			}
			serverCommand = null
		}
		const expected = expectedBlock(lines, inFence, i, end)
		problems.push(...expectedOutputProblems(`${pageRel}:${i + 1}`, commands, expected.text))
		commands = []
		i = expected.last
	}
	return problems
}

async function auditAnatomy(pages) {
	header("4.6 Page-anatomy audit")
	const failures = []

	for (const page of pages) {
		const content = await readFileSafe(page)
		if (!content) continue
		const base = path.basename(page)
		const lines = content.split(/\r?\n/)
		const inFence = classifyFences(lines)

		// (a) Exactly one H1 (outside code fences)
		const h1s = findHeadingLines(lines, inFence, 1)
		if (h1s.length !== 1) {
			failures.push(`${rel(page)}: expected exactly 1 H1, found ${h1s.length}`)
		}

		// (b) Every H2 has an <a id="..."></a> on the immediately preceding non-blank line
		const h2s = findHeadingLines(lines, inFence, 2)
		for (const idx of h2s) {
			let j = idx - 1
			while (j >= 0 && lines[j].trim() === "") j--
			const anchorRe = /<a\s+id="[a-z0-9-]+"\s*><\/a>/
			if (j < 0 || !anchorRe.test(lines[j])) {
				const title = lines[idx].replace(/^##\s+/, "").trim()
				failures.push(`${rel(page)}:${idx + 1}: H2 "${title}" missing <a id="..."></a> on prior line`)
			}
		}

		// (c) ## Verify block with at least one fenced code block within 25 lines after.
		// 00-INDEX.md is exempt (the canonical index template ships without one).
		if (base !== "00-INDEX.md") {
			const verifyIdx = lines.findIndex((l, i) => !inFence[i] && /^##\s+Verify\b/.test(l))
			if (verifyIdx === -1) {
				failures.push(`${rel(page)}: missing "## Verify" block`)
			} else {
				const window = lines.slice(verifyIdx + 1, verifyIdx + 26)
				if (!window.some((l) => /^\s*```/.test(l))) {
					failures.push(
						`${rel(page)}:${verifyIdx + 1}: "## Verify" has no fenced code/command within 25 lines`,
					)
				}
				// (d) The Verify commands: no search of the page's own folder that finds its own
				// Verify line, no unrun server command under a plain "Expected" line, and no
				// Expected line that a plain git command, run again, no longer matches.
				failures.push(...verifyBlockProblems(page, lines, inFence, verifyIdx))
			}
		}
	}

	if (failures.length === 0) {
		pass(`${pages.length} pages — anatomy contract met (H1×1, H2 anchors, Verify block)`)
		return true
	}
	fail(`${failures.length} anatomy failures`, failures.slice(0, 30))
	if (failures.length > 30) console.log(`  ${colors.dim}… and ${failures.length - 30} more${colors.reset}`)
	return false
}

// ─── Audit 4.7: Operational files ────────────────────────────────────────────

async function findDatedFile(dir, suffixRe) {
	const entries = await dirEntries(dir)
	return entries.find((e) => suffixRe.test(e)) ?? null
}

/**
 * The next Spec Sync starts from the last "Last-synced commit:" line, so a
 * mistyped ID there (a live sync once wrote 39 of its 40 characters) breaks it.
 * The value must be "none" or a full commit ID this repository has. Without
 * git, or outside a repository, only the form is checked.
 */
function lastSyncedCommitProblem(log) {
	const lines = log.split(/\r?\n/)
	let last = null
	lines.forEach((line, i) => {
		const m = line.match(/^\s*Last-synced commit:\s*(\S*)/)
		if (m) last = { value: m[1], line: i + 1 }
	})
	if (!last || last.value === "none") return null
	const where = `docs/log.md:${last.line}: Last-synced commit "${last.value}"`
	if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(last.value)) {
		return `${where} is neither none nor a full commit ID (40 hex characters)`
	}
	const git = spawnSync("git", ["cat-file", "-e", `${last.value}^{commit}`], { cwd: projectRoot, stdio: "ignore" })
	if (git.error) return null
	if (git.status !== 0) {
		const inRepo = spawnSync("git", ["rev-parse", "--git-dir"], { cwd: projectRoot, stdio: "ignore" })
		if (inRepo.status === 0) return `${where} is not a commit in this repository`
	}
	return null
}

async function auditOperationalFiles() {
	header("4.7 Operational-files audit")
	const failures = []

	// .nexgilerules at project root
	if (!(await fileExists(path.join(projectRoot, ".nexgilerules")))) {
		failures.push(`.nexgilerules missing at project root`)
	}

	// docs/log.md with a [bootstrap] entry
	const logPath = path.join(projectRoot, "docs", "log.md")
	if (!(await fileExists(logPath))) {
		failures.push(`docs/log.md missing`)
	} else {
		const log = await readFileSafe(logPath)
		if (log && !/\[bootstrap\]/.test(log)) {
			failures.push(`docs/log.md has no [bootstrap] entry`)
		}
		const synced = log ? lastSyncedCommitProblem(log) : null
		if (synced) failures.push(synced)
	}

	// docs/roadmap.md
	if (!(await fileExists(path.join(projectRoot, "docs", "roadmap.md")))) {
		failures.push(`docs/roadmap.md missing`)
	}

	// docs/sources/external/<date>-spec-bootstrap.md
	const externalDir = path.join(projectRoot, "docs", "sources", "external")
	const archive = await findDatedFile(externalDir, /^\d{4}-\d{2}-\d{2}-spec-bootstrap\.md$/)
	if (!archive) {
		failures.push(`docs/sources/external/<YYYY-MM-DD>-spec-bootstrap.md not found`)
	}

	// docs/sources/transcripts/<date>-bootstrap-interview.md
	const transcriptDir = path.join(projectRoot, "docs", "sources", "transcripts")
	const transcript = await findDatedFile(transcriptDir, /^\d{4}-\d{2}-\d{2}-bootstrap-interview\.md$/)
	if (!transcript) {
		failures.push(`docs/sources/transcripts/<YYYY-MM-DD>-bootstrap-interview.md not found`)
	}

	if (failures.length === 0) {
		pass(`all operational files present (.nexgilerules, log.md, roadmap.md, archives, transcript)`)
		return true
	}
	fail(`${failures.length} operational-file gaps`, failures)
	return false
}

// ─── Audit 4.8: Interview citations ──────────────────────────────────────────

async function loadTranscript() {
	const transcriptDir = path.join(projectRoot, "docs", "sources", "transcripts")
	const name = await findDatedFile(transcriptDir, /^\d{4}-\d{2}-\d{2}-bootstrap-interview\.md$/)
	if (!name) return null
	const fullPath = path.join(transcriptDir, name)
	const content = await readFileSafe(fullPath)
	if (!content) return null
	return { path: fullPath, content }
}

async function loadExternalUrlAllowlist() {
	const transcript = await loadTranscript()
	if (!transcript) return new Set()
	const start = transcript.content.search(/^##\s+External URL allowlist\b/m)
	if (start === -1) return new Set()
	// Section runs from the heading to the next H2, or end of file.
	const tail = transcript.content.slice(start)
	const next = tail.slice(2).search(/^##\s/m) // skip the heading itself
	const section = next === -1 ? tail : tail.slice(0, next + 2)
	const urls = new Set()
	for (const u of section.matchAll(/https?:\/\/[^\s)`'">]+/g)) {
		urls.add(u[0].replace(/[.,;)]+$/, ""))
	}
	return urls
}

async function auditInterviewCitations(pages) {
	header("4.8 Interview-citation audit")
	const transcript = await loadTranscript()
	if (!transcript) {
		if (skippedAudits.has("operational")) {
			// 4.7 did not run, so nothing else reports the missing transcript. It is written
			// right after the interview, before any wiki page, so it must exist by now.
			fail(`docs/sources/transcripts/<YYYY-MM-DD>-bootstrap-interview.md not found`)
			return false
		}
		skip(`no transcript file found (already reported in 4.7)`)
		return true
	}

	const presentQs = new Set()
	for (const m of transcript.content.matchAll(/^##\s+Q(\d+)\b/gm)) {
		presentQs.add(parseInt(m[1], 10))
	}

	const failures = []
	for (const page of pages) {
		const content = await readFileSafe(page)
		if (!content) continue
		const lines = content.split(/\r?\n/)
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i]
			if (!/interview/i.test(line)) continue
			for (const m of line.matchAll(/\bQ(\d+)\b/g)) {
				const q = parseInt(m[1], 10)
				if (!presentQs.has(q)) {
					failures.push(
						`${rel(page)}:${i + 1}: cites interview Q${q} but transcript has no "## Q${q}" heading`,
					)
				}
			}
		}
	}

	if (failures.length === 0) {
		pass(`every interview citation resolves to a transcript Q-heading`)
		return true
	}
	fail(`${failures.length} unresolved interview citations`, failures.slice(0, 30))
	if (failures.length > 30) console.log(`  ${colors.dim}… and ${failures.length - 30} more${colors.reset}`)
	return false
}

// ─── Audit 4.9: Microservices structure ──────────────────────────────────────

async function auditMicroservicesStructure() {
	header("4.9 Microservices structure audit")
	const servicesDir = path.join(wikiDir, "services")
	if (!(await fileExists(servicesDir))) {
		skip(`no docs/wiki/services/ — non-microservices project`)
		return true
	}

	const failures = []
	const entries = await fs.readdir(servicesDir, { withFileTypes: true })

	// Catalog file presence
	const catalogPath = path.join(servicesDir, "00-catalog.md")
	let catalogServices = new Set()
	if (!(await fileExists(catalogPath))) {
		failures.push(`docs/wiki/services/00-catalog.md missing`)
	} else {
		const catalog = await readFileSafe(catalogPath)
		if (catalog) {
			// First column of the catalog table holds service names
			for (const m of catalog.matchAll(/^\|\s*([a-z][a-z0-9-]*)\s*\|/gm)) {
				catalogServices.add(m[1])
			}
		}
	}

	// Per-service folder completeness
	const folderServices = new Set()
	for (const entry of entries) {
		if (!entry.isDirectory()) continue
		const svcName = entry.name
		folderServices.add(svcName)
		const svcDir = path.join(servicesDir, svcName)
		const svcFiles = new Set(await dirEntries(svcDir))
		for (const required of REQUIRED_SERVICE_FILES) {
			if (!svcFiles.has(required)) {
				failures.push(`docs/wiki/services/${svcName}/${required} missing`)
			}
		}
	}

	// Folder ↔ catalog parity
	for (const svc of folderServices) {
		if (catalogServices.size > 0 && !catalogServices.has(svc)) {
			failures.push(`service "${svc}" has folder but is not in 00-catalog.md`)
		}
	}
	for (const svc of catalogServices) {
		if (!folderServices.has(svc)) {
			failures.push(`service "${svc}" is in 00-catalog.md but has no folder`)
		}
	}

	if (failures.length === 0) {
		pass(`microservices structure complete (${folderServices.size} services)`)
		return true
	}
	fail(`${failures.length} microservices-structure gaps`, failures.slice(0, 30))
	if (failures.length > 30) console.log(`  ${colors.dim}… and ${failures.length - 30} more${colors.reset}`)
	return false
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
	console.log(`${colors.bold}Spec Bootstrap — wiki audit${colors.reset}`)
	console.log(`${colors.dim}Project root: ${projectRoot}${colors.reset}`)
	console.log(`${colors.dim}Wiki dir:     ${wikiDir}${colors.reset}`)

	if (!(await fileExists(wikiDir))) {
		console.log(`\n${colors.red}✗ docs/wiki/ does not exist at ${wikiDir}${colors.reset}`)
		console.log(`${colors.dim}Use the Spec Bootstrap mode in Nexgile Code to generate one.${colors.reset}`)
		process.exit(1)
	}

	const pages = await walk(wikiDir)
	if (pages.length === 0) {
		console.log(`\n${colors.yellow}⚠ No markdown files under docs/wiki/.${colors.reset}`)
		process.exit(1)
	}

	const allowedExternalUrls = await loadExternalUrlAllowlist()

	const results = []
	results.push(await auditDeeplinks(pages, allowedExternalUrls))
	results.push(await auditPageSize(pages))
	results.push(await auditOrphans(pages))
	results.push(await auditForbiddenPatterns(pages))
	results.push(await auditProvenance(pages))
	results.push(await auditAnatomy(pages))
	if (skippedAudits.has("operational")) {
		header("4.7 Operational-files audit")
		skip(`skipped (--skip operational) — run without it once Phase 5 has created these files`)
	} else {
		results.push(await auditOperationalFiles())
	}
	results.push(await auditInterviewCitations(pages))
	results.push(await auditMicroservicesStructure())

	const passed = results.filter(Boolean).length
	console.log()
	if (passed === results.length) {
		const summary =
			skippedAudits.size > 0
				? `All ${results.length} audits that ran passed (${pages.length} pages, ${skippedAudits.size} skipped).`
				: `All ${results.length} audits passed (${pages.length} pages).`
		console.log(`${colors.bold}${colors.green}${summary}${colors.reset}`)
		process.exit(0)
	}
	console.log(
		`${colors.bold}${colors.red}${results.length - passed}/${results.length} audits failed.${colors.reset} Fix the issues above and re-run.`,
	)
	process.exit(1)
}

main().catch((err) => {
	console.error(err)
	process.exit(1)
})
