import type { PbtFramework } from "./schema.ts"

/**
 * The test trace tag: one line comment immediately above a test declaration,
 * tying the test to a property of a spec and to the criteria it validates.
 *
 * ```
 * // @nexgile-property cart/P2 validates 2.1,2.3        (TS/JS, Java/Kotlin, Rust)
 * # @nexgile-property cart/P2 validates 2.1,2.3         (Python)
 * ```
 *
 * One property per test function. Tags are comments: they are read, never
 * run. The test's name comes from the declaration below the tag; between the
 * two there may be only blank lines, comments, and decorators, annotations or
 * attributes (`@given(…)`, `@Property`, `#[test]`), however many lines those
 * take. A test its source skips (`it.skip`, `@pytest.mark.skip`, `#[ignore]`,
 * `@Disabled`…) is marked `skipped`, so a run that exits 0 never counts it as
 * passed.
 */

export const PBT_TAG_MARKER = "@nexgile-property"

/** The tag itself: spec, property, and the optional `validates` list. */
export const PBT_TAG_REGEX =
	/@nexgile-property\s+([a-z0-9][a-z0-9-]{0,63})\/(P[1-9]\d{0,3})(?:\s+validates\s+((?:\d+\.\d+|AC-[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*-\d{1,6}\.\d{1,4}|[CEU]\d+)(?:\s*,\s*(?:\d+\.\d+|AC-[A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*-\d{1,6}\.\d{1,4}|[CEU]\d+))*))?/

export const pbtLanguages = ["javascript", "python", "jvm", "rust"] as const
export type PbtLanguage = (typeof pbtLanguages)[number]

/**
 * The test name on a declaration line, per language; the first pattern of
 * each is the documented one. A pattern's `name` group, or else its first
 * group, is the name.
 *
 * JavaScript also reads the curried forms of fast-check, Jest and vitest
 * (`test.prop([…])("name", …)`, `it.each(…)("name", …)`, `it.for(…)`,
 * `it.skipIf(…)`, `it.runIf(…)`: `pbtTestNameOf`), and a name runs to the
 * quote that opened it, its escapes undone (`it("doesn't drop items")`). The
 * JVM also reads a jqwik property that returns `boolean`, and a Kotlin name in
 * backticks. Every pattern takes time in proportion to the line, whatever it
 * holds (#371 review N7): a call's modifiers are at most eight (`it.concurrent.skip`).
 */
export const PBT_TEST_NAME_PATTERNS: Record<PbtLanguage, readonly RegExp[]> = {
	javascript: [/\b[xf]?(?:it|test)(?:\.\w+){0,8}\(\s*(?<q>["'\x60])(?<name>(?:\\.|(?!\k<q>)[^\\])+)\k<q>/],
	python: [/def\s+(test_\w+)/],
	jvm: [/(?:void|fun)\s+(\w+)\s*\(/, /\bboolean\s+(\w+)\s*\(/, /\bfun\s+\x60([^\x60]+)\x60\s*\(/],
	rust: [/fn\s+(\w+)\s*\(/],
}

/** A curried JavaScript test call, up to its first argument list: `test.prop(`, `it.each(`, `it.skipIf(`… */
const JS_CURRIED_CALL = /\b[xf]?(?:it|test)(?:\.\w+){0,8}\.(?:prop|each|for|skipIf|runIf)\(/
/** The quoted name a call's second argument list opens with, read where it starts. */
const JS_NAME_AT = /\s*(?<q>["'\x60])(?<name>(?:\\.|(?!\k<q>)[^\\])+)\k<q>/y
const LINE_END = /[\n\r\u2028\u2029]/g

/**
 * The name of a curried call (`test.prop([fc.nat()])("adds", …)`): after the first `)(` that opens with a quoted
 * name, on the call's line. Found with `indexOf` from the first call only, since a later call could only look at
 * fewer of them: the whole line is read once.
 */
function curriedName(text: string): { name: string; match: string } | undefined {
	const call = JS_CURRIED_CALL.exec(text)
	if (!call) return undefined
	const from = call.index + call[0].length
	// A line ends the call's first argument list, where `.` in a pattern stops.
	LINE_END.lastIndex = from
	const limit = LINE_END.exec(text)?.index ?? text.length
	for (let at = text.indexOf(")(", from); at !== -1 && at + 2 <= limit; at = text.indexOf(")(", at + 1)) {
		JS_NAME_AT.lastIndex = at + 2
		const name = JS_NAME_AT.exec(text)?.groups?.name
		if (name) return { name, match: text.slice(call.index, JS_NAME_AT.lastIndex) }
	}
	return undefined
}

/** The library each language's properties are tested with. */
export const PBT_FRAMEWORK_OF_LANGUAGE: Record<PbtLanguage, PbtFramework> = {
	javascript: "fast-check",
	python: "hypothesis",
	jvm: "jqwik",
	rust: "proptest",
}

const EXTENSIONS: Record<string, PbtLanguage> = {
	".ts": "javascript",
	".tsx": "javascript",
	".mts": "javascript",
	".cts": "javascript",
	".js": "javascript",
	".jsx": "javascript",
	".mjs": "javascript",
	".cjs": "javascript",
	".py": "python",
	".java": "jvm",
	".kt": "jvm",
	".rs": "rust",
}

/** The language of a test file, by its extension; undefined for any other file. */
export function pbtLanguageOf(file: string): PbtLanguage | undefined {
	const match = /(\.[A-Za-z]+)$/.exec(file)
	return match ? EXTENSIONS[match[1]!.toLowerCase()] : undefined
}

export interface PbtTag {
	spec: string
	property: string
	/** The tag's `validates` list, when it has one. */
	validates?: string[]
	/** The tag's line, 1-based. */
	line: number
	/** The test it sits above; absent when no test declaration follows it. */
	testName?: string
	testLine?: number
	/** The test's last line, 1-based (Python, by indentation): pytest names a skip by the line it happened on. */
	testEndLine?: number
	/**
	 * The blocks the test is in, outermost first: Python classes, JavaScript `describe` blocks, Rust `mod` blocks
	 * (by indentation); empty at the top level. A runner line names a test with them (`TestJson::test_roundtrip`,
	 * `json::roundtrips`, `cart > adds items`), so two tests of one file with the same name are told apart.
	 * Absent when they are not known: on the JVM, when a block's name cannot be read (`describe.each`), or when the
	 * test sits in something else (a function, a block the indentation does not show).
	 */
	testScope?: string[]
	/**
	 * How many other tests of the file have its name, tagged or not (`def test_roundtrip` in another class, `fn
	 * roundtrips` in another `mod`, `it("adds")` in another `describe`): a runner line that names one of them is
	 * about this test only where its blocks say so (review round 4, NEW-2). Absent when none, and on the JVM.
	 */
	namesakes?: number
	/**
	 * Its source skips the test: `xit`, `it.skip`, `it.todo`, `it.fails`, inside a `describe.skip` or `xdescribe`;
	 * `@pytest.mark.skip`, `@pytest.mark.xfail`, `@unittest.skip`, `@unittest.expectedFailure`, on it or its class,
	 * or a module's `pytestmark`; `#[ignore]`; `@Disabled` or `@Ignore` on it or its class. Never a conditional skip
	 * (`skipIf`, `skipif`), which only the run can tell.
	 */
	skipped?: boolean
}

/** A line comment that holds the marker, in the language's own comment syntax. */
function tagComment(text: string, language: PbtLanguage): boolean {
	const comment = language === "python" ? /^\s*#/ : /^\s*\/\//
	return comment.test(text) && text.includes(PBT_TAG_MARKER)
}

/** Lines that may sit between a tag and its test: comments, decorators, annotations, attributes. */
function skippable(text: string, language: PbtLanguage): "comment" | "decorator" | undefined {
	const trimmed = text.trim()
	if (language === "python") {
		if (trimmed.startsWith("#")) return "comment"
		if (trimmed.startsWith("@")) return "decorator"
		return undefined
	}
	if (/^(?:\/\/|\/\*|\*)/.test(trimmed)) return "comment"
	if (language === "jvm" && trimmed.startsWith("@")) return "decorator"
	if (language === "rust" && trimmed.startsWith("#[")) return "decorator"
	return undefined
}

/** Brackets a line leaves open, to follow a decorator over several lines. */
function openBrackets(text: string): number {
	let depth = 0
	let quote: string | undefined
	for (let i = 0; i < text.length; i++) {
		const char = text[i]!
		if (quote) {
			if (char === "\\") i++
			else if (char === quote) quote = undefined
			continue
		}
		if (char === '"' || char === "'") quote = char
		else if (char === "(" || char === "[" || char === "{") depth++
		else if (char === ")" || char === "]" || char === "}") depth--
		else if (char === "#" && text[i + 1] !== "[") break
	}
	return depth
}

/** The test name on a declaration line, or undefined. */
export function pbtTestNameOf(text: string, language: PbtLanguage): string | undefined {
	return declarationOf(text, language)?.name
}

/** The test name on a declaration line, and the text it was read from, starting at the call or keyword. */
function declarationOf(text: string, language: PbtLanguage): { name: string; match: string } | undefined {
	for (const pattern of PBT_TEST_NAME_PATTERNS[language]) {
		const match = pattern.exec(text)
		const name = match?.groups?.name ?? match?.[1]
		if (match && name)
			return { name: language === "javascript" ? name.replace(/\\(.)/g, "$1") : name, match: match[0] }
	}
	if (language !== "javascript") return undefined
	const curried = curriedName(text)
	return curried ? { name: curried.name.replace(/\\(.)/g, "$1"), match: curried.match } : undefined
}

/** JavaScript modifiers that keep a test, or a suite, from running. */
const JS_SKIPS = new Set(["skip", "todo", "fails", "failing"])

/** `xit`, `it.skip`, `test.concurrent.todo`, `it.fails`, `xdescribe`, `describe.skip`: never `it.skipIf`. */
function jsSkipped(call: string, kinds: string): boolean {
	const match = new RegExp(`^([xf]?)(?:${kinds})((?:\\.\\w+)*)`).exec(call)
	if (!match) return false
	return match[1] === "x" || match[2]!.split(".").some((part) => JS_SKIPS.has(part))
}

/**
 * Decorators, annotations and attributes that keep a test (or a class's tests) from running. Python's stand one
 * to a line; the JVM's and Rust's may share a line with others, or with the declaration.
 */
const SKIP_DECORATORS: Partial<Record<PbtLanguage, RegExp>> = {
	python: /^@(?:(?:pytest\.)?mark\.(?:skip|xfail)|unittest\.(?:skip|expectedFailure))\b/,
	jvm: /(?:^|\s)@(?:[\w.]+\.)?(?:Disabled|Ignore)\b/,
	rust: /#\[ignore\b/,
}

function skipDecorator(text: string, language: PbtLanguage): boolean {
	return SKIP_DECORATORS[language]?.test(text.trim()) ?? false
}

function indentOf(text: string): number {
	return text.length - text.trimStart().length
}

/** The decorators (with comments between them) directly above a line, nearest first, each line's text. */
function decoratorsAbove(lines: readonly string[], index: number, language: PbtLanguage): string[] {
	const out: string[] = []
	for (let i = index - 1; i >= 0; i--) {
		const kind = skippable(lines[i]!, language)
		if (!kind) break
		if (kind === "decorator") out.push(lines[i]!)
	}
	return out
}

/**
 * For each line of a Python file, whether a statement starts on it: not inside a string that spans lines, open
 * brackets, or after a backslash. Its indentation says nothing otherwise (`SAMPLE = """` and the column-0 text
 * after it).
 */
function pythonStatements(lines: readonly string[]): boolean[] {
	const out: boolean[] = []
	let triple: string | undefined
	let depth = 0
	let continued = false
	for (const line of lines) {
		out.push(!triple && depth === 0 && !continued)
		continued = false
		let quote: string | undefined
		let comment = false
		for (let i = 0; i < line.length; i++) {
			const char = line[i]!
			if (triple) {
				if (char === "\\") i++
				else if (line.startsWith(triple, i)) {
					i += 2
					triple = undefined
				}
				continue
			}
			if (quote) {
				if (char === "\\") i++
				else if (char === quote) quote = undefined
				continue
			}
			if (char === "#") {
				comment = true
				break
			}
			if (char === '"' || char === "'") {
				if (line.startsWith(char.repeat(3), i)) {
					triple = char.repeat(3)
					i += 2
				} else quote = char
			} else if (char === "(" || char === "[" || char === "{") depth++
			else if (char === ")" || char === "]" || char === "}") depth = Math.max(0, depth - 1)
		}
		if (!triple && !comment && line.endsWith("\\")) continued = true
	}
	return out
}

/**
 * For each line of a Rust file, whether it starts outside a string (`"…"`, `r#"…"#`, which may span lines) and a
 * block comment: the text of one says nothing by its indentation.
 */
function rustStatements(lines: readonly string[]): boolean[] {
	const out: boolean[] = []
	let quoted = false
	let raw = -1
	let comment = 0
	for (const line of lines) {
		out.push(!quoted && raw < 0 && comment === 0)
		for (let i = 0; i < line.length; i++) {
			const char = line[i]!
			if (comment) {
				if (line.startsWith("*/", i)) {
					comment--
					i++
				} else if (line.startsWith("/*", i)) {
					comment++
					i++
				}
				continue
			}
			if (raw >= 0) {
				if (char === '"' && line.startsWith("#".repeat(raw), i + 1)) {
					i += raw
					raw = -1
				}
				continue
			}
			if (quoted) {
				if (char === "\\") i++
				else if (char === '"') quoted = false
				continue
			}
			if (line.startsWith("//", i)) break
			if (line.startsWith("/*", i)) {
				comment = 1
				i++
				continue
			}
			const opening = /^b?r(#*)"/.exec(line.slice(i, i + 260))
			if (opening && !/\w/.test(line[i - 1] ?? "")) {
				raw = opening[1]!.length
				i += opening[0].length - 1
			} else if (char === '"') quoted = true
			else if (char === "'") {
				// A character literal, not a lifetime: `'"'` must not open a string.
				const literal = /^'(?:\\.[^']*|[^\\'])'/.exec(line.slice(i, i + 16))
				if (literal) i += literal[0].length - 1
			}
		}
	}
	return out
}

/**
 * The lines that open the blocks a line is in, innermost first: each the nearest line above it with less
 * indentation, comments left out, and in Python and Rust only lines a statement starts on (`statements`).
 */
function enclosingLines(
	lines: readonly string[],
	index: number,
	language: PbtLanguage,
	statements?: readonly boolean[],
): number[] {
	const out: number[] = []
	let indent = indentOf(lines[index]!)
	for (let i = index - 1; i >= 0 && indent > 0; i--) {
		const text = lines[i]!
		if (!text.trim() || skippable(text, language) === "comment") continue
		if (statements && !statements[i]) continue
		const own = indentOf(text)
		if (own >= indent) continue
		out.push(i)
		indent = own
	}
	return out
}

/** Whether a test's source keeps it from running, beyond the decorators between its tag and its declaration. */
function skippedAround(
	lines: readonly string[],
	tagIndex: number,
	declarationIndex: number,
	language: PbtLanguage,
	moduleSkipped: boolean,
	statements?: readonly boolean[],
): boolean {
	// Decorators may sit above the tag too.
	if (decoratorsAbove(lines, tagIndex, language).some((text) => skipDecorator(text, language))) return true
	if (language === "rust") return false
	if (language === "python" && moduleSkipped) return true
	for (const index of enclosingLines(lines, declarationIndex, language, statements)) {
		const text = lines[index]!.trim()
		if (language === "javascript") {
			const suite = /^([xf]?(?:describe|suite|context)(?:\.\w+)*)\s*[(`]/.exec(text)
			if (suite && jsSkipped(suite[1]!, "describe|suite|context")) return true
		} else if (/(?:^|\s)class\s/.test(text) || text.startsWith("class ")) {
			if (decoratorsAbove(lines, index, language).some((line) => skipDecorator(line, language))) return true
		}
	}
	return false
}

/** A JavaScript suite call with a quoted name: `describe("cart", …)`, `describe.concurrent('cart', …)`. */
const JS_SUITE =
	/^[xf]?(?:describe|suite|context)(?:\.\w+){0,8}\s*\(\s*(?<q>["'\x60])(?<name>(?:\\.|(?!\k<q>)[^\\])+)\k<q>/

/** A Python statement that opens a block of no name of its own: a test under it is where the block is. */
const PYTHON_PLAIN_BLOCK = /^(?:if|elif|else|try|except|finally|with|async\s+with|for|async\s+for|while|match|case)\b/

/**
 * The blocks a test is in, outermost first (`PbtTag.testScope`): empty at the top level. Undefined when they are
 * not known: on the JVM; when a block's name cannot be read (a suite named by a variable, `describe.each`); or
 * when a line the indentation puts around the test is none of the blocks a runner names a test by or looks through
 * (Python: `class`, `if`, `with`…; Rust: `mod`, `proptest!`; JavaScript: a suite, or a line that opens a block), as
 * the text of a string spanning lines may (review round 4, NEW-2).
 */
function scopeOf(
	lines: readonly string[],
	declarationIndex: number,
	language: PbtLanguage,
	statements?: readonly boolean[],
): string[] | undefined {
	if (language === "jvm") return undefined
	const scope: string[] = []
	for (const index of enclosingLines(lines, declarationIndex, language, statements)) {
		const text = lines[index]!.trim()
		if (language === "python") {
			const cls = /^class\s+(\w+)/.exec(text)
			if (cls) scope.unshift(cls[1]!)
			else if (!PYTHON_PLAIN_BLOCK.test(text)) return undefined
			continue
		}
		if (language === "rust") {
			const mod = /^(?:#\[[^\]]*\]\s*)*(?:pub(?:\([\w\s:]+\))?\s+)?mod\s+(\w+)\s*\{/.exec(text)
			if (mod) scope.unshift(mod[1]!)
			else if (!/^(?:proptest|quickcheck)!\s*\{/.test(text)) return undefined
			continue
		}
		if (/^[xf]?(?:describe|suite|context)\b/.test(text)) {
			const suite = JS_SUITE.exec(text)
			if (!suite?.groups?.name || /^[xf]?(?:describe|suite|context)(?:\.\w+)*\.(?:each|for)\b/.test(text)) {
				return undefined
			}
			scope.unshift(suite.groups.name.replace(/\\(.)/g, "$1"))
		} else if (!/[{(]$/.test(withoutLineComment(text))) return undefined
	}
	return scope
}

/**
 * A line's code before a `//` comment, without the blanks before it. No pattern: one with `\s*` before `//` tries
 * every start in a run of blanks, which takes time in the square of the run's length (review round 5, F6).
 */
function withoutLineComment(text: string): string {
	const at = text.indexOf("//")
	return (at === -1 ? text : text.slice(0, at)).trimEnd()
}

/**
 * A Python test's last line: the end of its signature, then every line indented deeper than `def`, and every line
 * of a statement that started there (the text of a string, the lines in brackets).
 */
function pythonEnd(lines: readonly string[], declarationIndex: number, statements: readonly boolean[]): number {
	let end = declarationIndex
	let depth = openBrackets(lines[end]!)
	while (depth > 0 && end + 1 < lines.length) depth += openBrackets(lines[++end]!)
	const indent = indentOf(lines[declarationIndex]!)
	for (let i = end + 1; i < lines.length; i++) {
		const text = lines[i]!
		if (!statements[i]) {
			end = i
			continue
		}
		if (!text.trim()) continue
		if (indentOf(text) <= indent) break
		end = i
	}
	return end
}

/** How many tests of a file are declared with each name (comments left out; in Python, only statements). */
function declaredNames(
	lines: readonly string[],
	language: PbtLanguage,
	statements?: readonly boolean[],
): Map<string, number> {
	const out = new Map<string, number>()
	lines.forEach((text, index) => {
		if ((statements && !statements[index]) || skippable(text, language) === "comment") return
		const name = declarationOf(text, language)?.name
		if (name !== undefined) out.set(name, (out.get(name) ?? 0) + 1)
	})
	return out
}

/** Every tag of a test file, with the test each one sits above. */
export function parsePbtTags(text: string, language: PbtLanguage): PbtTag[] {
	const lines = text.split(/\r?\n/)
	const tags: PbtTag[] = []
	// pytest: `pytestmark = pytest.mark.skip(…)` at the top level skips every test of the module.
	const moduleSkipped =
		language === "python" &&
		lines.some((line) => /^pytestmark\s*[:=]/.test(line) && /\bmark\.(?:skip|xfail)\b/.test(line))
	const statements =
		language === "python" ? pythonStatements(lines) : language === "rust" ? rustStatements(lines) : undefined
	let declared: Map<string, number> | undefined
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index]!
		if (!tagComment(line, language)) continue
		const match = PBT_TAG_REGEX.exec(line)
		if (!match) continue
		const tag: PbtTag = { spec: match[1]!, property: match[2]!, line: index + 1 }
		if (match[3]) tag.validates = match[3].split(/(?:(?<!\s)\s+)?,\s*/).filter(Boolean)
		const declaration = findDeclaration(lines, index + 1, language)
		if (declaration) {
			tag.testName = declaration.name
			tag.testLine = declaration.line
			if (language === "python" && statements) {
				tag.testEndLine = pythonEnd(lines, declaration.line - 1, statements) + 1
			}
			const scope = scopeOf(lines, declaration.line - 1, language, statements)
			if (scope) tag.testScope = scope
			if (language !== "jvm") {
				declared ??= declaredNames(lines, language, statements)
				const namesakes = (declared.get(declaration.name) ?? 1) - 1
				if (namesakes > 0) tag.namesakes = namesakes
			}
			const skipped = skippedAround(lines, index, declaration.line - 1, language, moduleSkipped, statements)
			if (declaration.skipped || skipped) tag.skipped = true
		}
		tags.push(tag)
	}
	return tags
}

function findDeclaration(
	lines: readonly string[],
	from: number,
	language: PbtLanguage,
): { name: string; line: number; skipped: boolean } | undefined {
	let depth = 0
	let skipped = false
	for (let index = from; index < lines.length; index++) {
		const text = lines[index]!
		if (depth > 0) {
			// Inside a decorator that spans lines.
			depth += openBrackets(text)
			continue
		}
		if (!text.trim()) continue
		// Another tag first: this one sits above no test of its own.
		if (tagComment(text, language)) return undefined
		const kind = skippable(text, language)
		if (kind === "comment") continue
		if (kind === "decorator") {
			if (skipDecorator(text, language)) skipped = true
			// `@Property void adds(…) {`, `#[test] fn adds() {`: annotations and the declaration on one line.
			const inline = language === "python" ? undefined : declarationOf(text, language)
			if (inline) return { name: inline.name, line: index + 1, skipped }
			depth = Math.max(0, openBrackets(text))
			continue
		}
		const declaration =
			declarationOf(text, language) ?? declarationOf(`${text} ${lines[index + 1]?.trim() ?? ""}`, language)
		if (!declaration) return undefined
		if (language === "javascript" && jsSkipped(declaration.match, "it|test")) skipped = true
		return { name: declaration.name, line: index + 1, skipped }
	}
	return undefined
}
