/**
 * Reads the object literals of a JavaScript or TypeScript config file without
 * running it (AR-10, #1101): a Tailwind config or a theme file is the
 * project's code, and nothing of the project is run to build its design
 * system. Strings, numbers, nested objects and arrays are kept; a name that
 * points at another top-level `const` object in the same file is followed
 * (`colors: brand`, `primary: brand.teal`, `...brand`); a call is read as
 * its first object argument (`createTheme({...})`, `defineConfig({...})`);
 * an arrow function as the object it returns. Everything else (imports,
 * expressions, functions) is left out, never guessed.
 */

export type JsValue = string | number | boolean | null | JsValue[] | { [key: string]: JsValue }

/** What `readJsObjects` finds: the exported value(s), and the file's top-level object constants. */
export interface JsObjects {
	/** `export default …` and `module.exports = …`, resolved. */
	exported: JsValue[]
	/** Every top-level `const|let|var NAME = {…}` (or `[…]`), resolved, by name. */
	constants: Map<string, JsValue>
}

type Token = (
	| { t: "str"; v: string }
	| { t: "num"; v: number }
	| { t: "id"; v: string }
	| { t: "p"; v: string }
	/** A template literal with `${}` in it, or a regular expression: a value we do not read. */
	| { t: "other" }
) & {
	/** A line break comes before it: at the top level, where a statement without its `;` ends. */
	nl?: boolean
}

const PUNCT3 = ["..."]
const PUNCT2 = ["=>", "?.", "??", "==", "!=", "<=", ">=", "&&", "||", "**", "++", "--", "+=", "-="]

/** The file as tokens; comments and whitespace left out. Bounded by the text's length. */
export function tokenize(text: string): Token[] {
	const tokens: Token[] = []
	let i = 0
	const n = text.length
	let newline = false

	const add = (token: Token) => {
		if (newline) token.nl = true
		newline = false
		tokens.push(token)
	}

	const lastSignificant = () => tokens[tokens.length - 1]

	while (i < n) {
		const c = text[i]!

		if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f" || c === "\v" || c === "\ufeff") {
			if (c === "\n") newline = true
			i++
			continue
		}

		if (c === "/" && text[i + 1] === "/") {
			const end = text.indexOf("\n", i)
			i = end === -1 ? n : end + 1
			newline = true
			continue
		}

		if (c === "/" && text[i + 1] === "*") {
			const end = text.indexOf("*/", i + 2)
			if (text.slice(i, end === -1 ? n : end).includes("\n")) newline = true
			i = end === -1 ? n : end + 2
			continue
		}

		if (c === '"' || c === "'") {
			let value = ""
			let j = i + 1

			while (j < n && text[j] !== c && text[j] !== "\n") {
				if (text[j] === "\\" && j + 1 < n) {
					const next = text[j + 1]!
					value += next === "n" ? "\n" : next === "t" ? "\t" : next
					j += 2
					continue
				}

				value += text[j]
				j++
			}

			add({ t: "str", v: value })
			i = j + 1
			continue
		}

		if (c === "`") {
			let value = ""
			let j = i + 1
			let interpolated = false

			while (j < n && text[j] !== "`") {
				if (text[j] === "\\" && j + 1 < n) {
					value += text[j + 1]
					j += 2
					continue
				}

				if (text[j] === "$" && text[j + 1] === "{") {
					interpolated = true
					let depth = 1
					j += 2

					while (j < n && depth > 0) {
						if (text[j] === "{") depth++
						else if (text[j] === "}") depth--
						j++
					}

					continue
				}

				value += text[j]
				j++
			}

			add(interpolated ? { t: "other" } : { t: "str", v: value })
			i = j + 1
			continue
		}

		if (c === "/") {
			// A regular expression where a value is expected: after an operator or an opening bracket.
			const before = lastSignificant()
			const valueExpected = !before || (before.t === "p" && !")]}".includes(before.v))

			if (valueExpected) {
				let j = i + 1
				let inClass = false

				while (j < n && text[j] !== "\n") {
					if (text[j] === "\\") {
						j += 2
						continue
					}

					if (text[j] === "[") inClass = true
					else if (text[j] === "]") inClass = false
					else if (text[j] === "/" && !inClass) break
					j++
				}

				j++

				while (j < n && /[a-z]/i.test(text[j]!)) j++

				add({ t: "other" })
				i = j
				continue
			}
		}

		if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(text[i + 1] ?? ""))) {
			const match =
				/^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*)?\.?\d[\d_]*(?:[eE][+-]?\d+)?)n?/.exec(
					text.slice(i, i + 64),
				)
			const raw = match?.[0] || c
			add({ t: "num", v: Number(raw.replace(/_/g, "").replace(/n$/, "")) })
			i += raw.length
			continue
		}

		if (/[A-Za-z_$À-￿]/.test(c)) {
			let j = i + 1

			while (j < n && /[A-Za-z0-9_$À-￿]/.test(text[j]!)) j++

			add({ t: "id", v: text.slice(i, j) })
			i = j
			continue
		}

		const three = text.slice(i, i + 3)

		if (PUNCT3.includes(three)) {
			add({ t: "p", v: three })
			i += 3
			continue
		}

		const two = text.slice(i, i + 2)

		if (PUNCT2.includes(two)) {
			add({ t: "p", v: two })
			i += 2
			continue
		}

		add({ t: "p", v: c })
		i++
	}

	return tokens
}

/** A value as parsed, before names are followed. */
type Raw =
	| { k: "lit"; v: string | number | boolean | null }
	| { k: "obj"; entries: [string, Raw][]; spreads: Raw[] }
	| { k: "arr"; items: Raw[]; spreads: Raw[] }
	| { k: "ref"; path: string[] }
	| { k: "unknown" }

const UNKNOWN: Raw = { k: "unknown" }
const OPEN: Record<string, string> = { "{": "}", "[": "]", "(": ")" }
const isP = (token: Token | undefined, v: string) => token?.t === "p" && token.v === v
const isId = (token: Token | undefined, v?: string) => token?.t === "id" && (v === undefined || token.v === v)

class Parser {
	constructor(private readonly tokens: Token[]) {}

	/** The index after the bracket that closes the one at `i`. */
	skipBalanced(i: number): number {
		const stack: string[] = []

		for (let j = i; j < this.tokens.length; j++) {
			const token = this.tokens[j]!

			if (token.t !== "p") continue

			if (OPEN[token.v]) {
				stack.push(OPEN[token.v]!)
			} else if (token.v === stack[stack.length - 1]) {
				stack.pop()

				if (stack.length === 0) return j + 1
			}
		}

		return this.tokens.length
	}

	/**
	 * The index of the next `,` `;` or closing bracket at this depth: where an
	 * expression ends. At the top level (`top`), a name on a new line ends it
	 * too: a statement written without its `;`.
	 */
	skipExpression(i: number, top = false): number {
		let j = i

		while (j < this.tokens.length) {
			const token = this.tokens[j]!

			if (top && j > i && token.nl && token.t === "id") return j

			if (token.t === "p") {
				if (OPEN[token.v]) {
					j = this.skipBalanced(j)
					continue
				}

				if (",;)]}".includes(token.v)) return j
			}

			j++
		}

		return j
	}

	/** The index after a type: `Config`, `const`, `typeof x`, `Record<string, string>`, `Theme[]`, `A | B`. */
	private skipType(i: number): number {
		let j = i

		if (isId(this.tokens[j], "typeof") || isId(this.tokens[j], "keyof")) j++

		while (this.tokens[j]?.t === "id") {
			j++

			if (isP(this.tokens[j], "<")) {
				for (let depth = 0; j < this.tokens.length; j++) {
					if (isP(this.tokens[j], "<")) depth++
					else if (isP(this.tokens[j], ">")) depth--

					if (depth === 0) {
						j++
						break
					}
				}
			}

			while (isP(this.tokens[j], "[") && isP(this.tokens[j + 1], "]")) j += 2

			if (!isP(this.tokens[j], ".") && !isP(this.tokens[j], "|") && !isP(this.tokens[j], "&")) break

			j++
		}

		return j
	}

	/** One value starting at `i`, and the index after it. `top`: a statement's value, at the top level. */
	value(i: number, top = false): { raw: Raw; next: number } {
		const { raw, next } = this.primary(i)
		const after = this.tokens[next]

		if (after === undefined || (after.t === "p" && ",;)]}".includes(after.v))) {
			return { raw, next }
		}

		// `{…} as const`, `{…} satisfies Config`: the value, its type left out.
		if (isId(after, "as") || isId(after, "satisfies")) {
			return { raw, next: this.skipType(next + 1) }
		}

		// A statement written without its `;`: the next line starts another.
		if (top && after.nl && after.t !== "p") {
			return { raw, next }
		}

		// Any other expression (`a + b`, `x ? y : z`): not read.
		return { raw: UNKNOWN, next: this.skipExpression(next, top) }
	}

	private primary(i: number): { raw: Raw; next: number } {
		const token = this.tokens[i]

		if (!token) return { raw: UNKNOWN, next: i }

		if (token.t === "str") return { raw: { k: "lit", v: token.v }, next: i + 1 }

		if (token.t === "num") return { raw: { k: "lit", v: token.v }, next: i + 1 }

		if (isP(token, "-") && this.tokens[i + 1]?.t === "num") {
			return { raw: { k: "lit", v: -(this.tokens[i + 1] as { v: number }).v }, next: i + 2 }
		}

		if (isP(token, "{")) return this.object(i)

		if (isP(token, "[")) return this.array(i)

		if (isP(token, "(")) {
			const close = this.skipBalanced(i)

			// An arrow function: the value its body returns, when the body is a value.
			if (isP(this.tokens[close], "=>")) {
				return this.arrowBody(close + 1)
			}

			// A value in brackets: `({ … })`.
			const inner = this.value(i + 1)
			return { raw: isP(this.tokens[inner.next], ")") ? inner.raw : UNKNOWN, next: close }
		}

		if (token.t === "id") {
			if (token.v === "true" || token.v === "false")
				return { raw: { k: "lit", v: token.v === "true" }, next: i + 1 }

			if (token.v === "null" || token.v === "undefined") return { raw: { k: "lit", v: null }, next: i + 1 }

			if (token.v === "new" || token.v === "function" || token.v === "class" || token.v === "async") {
				return { raw: UNKNOWN, next: this.skipExpression(i + 1) }
			}

			// `name => …`
			if (isP(this.tokens[i + 1], "=>")) return this.arrowBody(i + 2)

			const path = [token.v]
			let j = i + 1

			while ((isP(this.tokens[j], ".") || isP(this.tokens[j], "?.")) && this.tokens[j + 1]?.t === "id") {
				path.push((this.tokens[j + 1] as { v: string }).v)
				j += 2
			}

			// A call: its first object or array argument.
			if (isP(this.tokens[j], "(")) {
				const close = this.skipBalanced(j)
				let k = j + 1
				let found: Raw = UNKNOWN

				while (k < close - 1) {
					const arg = this.value(k)

					if (found === UNKNOWN && (arg.raw.k === "obj" || arg.raw.k === "arr")) found = arg.raw

					k = arg.next

					if (isP(this.tokens[k], ",")) k++
					else break
				}

				return { raw: found, next: close }
			}

			if (isP(this.tokens[j], "[")) return { raw: UNKNOWN, next: this.skipExpression(j) }

			return { raw: { k: "ref", path }, next: j }
		}

		return { raw: UNKNOWN, next: this.skipExpression(i + 1) }
	}

	private arrowBody(i: number): { raw: Raw; next: number } {
		if (isP(this.tokens[i], "{")) {
			// A block body: not read.
			return { raw: UNKNOWN, next: this.skipBalanced(i) }
		}

		return this.value(i)
	}

	private object(i: number): { raw: Raw; next: number } {
		const close = this.skipBalanced(i)
		const entries: [string, Raw][] = []
		const spreads: Raw[] = []
		let j = i + 1

		while (j < close - 1) {
			const token = this.tokens[j]!

			if (isP(token, ",")) {
				j++
				continue
			}

			if (isP(token, "...")) {
				const spread = this.value(j + 1)
				spreads.push(spread.raw)
				j = spread.next
				continue
			}

			let key: string | undefined

			if (token.t === "str" || token.t === "id") key = String(token.v)
			else if (token.t === "num") key = String(token.v)
			else if (isP(token, "[")) j = this.skipBalanced(j) - 1

			// get/set/async before a method name.
			if (
				token.t === "id" &&
				["get", "set", "async"].includes(token.v) &&
				(this.tokens[j + 1]?.t === "id" || this.tokens[j + 1]?.t === "str")
			) {
				j = this.skipExpression(j + 1)
				continue
			}

			const after = this.tokens[j + 1]

			if (isP(after, ":")) {
				const parsed = this.value(j + 2)

				if (key !== undefined) entries.push([key, parsed.raw])

				j = parsed.next
				continue
			}

			if (isP(after, "(")) {
				// A method: left out.
				const params = this.skipBalanced(j + 1)
				j = isP(this.tokens[params], "{") ? this.skipBalanced(params) : this.skipExpression(params)
				continue
			}

			if ((isP(after, ",") || isP(after, "}")) && token.t === "id") {
				entries.push([token.v, { k: "ref", path: [token.v] }])
				j++
				continue
			}

			j = this.skipExpression(j + 1)
		}

		return { raw: { k: "obj", entries, spreads }, next: close }
	}

	private array(i: number): { raw: Raw; next: number } {
		const close = this.skipBalanced(i)
		const items: Raw[] = []
		const spreads: Raw[] = []
		let j = i + 1

		while (j < close - 1) {
			if (isP(this.tokens[j], ",")) {
				j++
				continue
			}

			if (isP(this.tokens[j], "...")) {
				const spread = this.value(j + 1)
				spreads.push(spread.raw)
				// Kept in place, as a marker the resolver fills in.
				items.push({ k: "arr", items: [], spreads: [spread.raw] })
				j = spread.next
				continue
			}

			const parsed = this.value(j)
			items.push(parsed.raw)
			j = parsed.next === j ? j + 1 : parsed.next
		}

		return { raw: { k: "arr", items, spreads: [] }, next: close }
	}
}

/** The deepest a name is followed into another: a cycle (`a = { ...b }`, `b = { ...a }`) stops here. */
const MAX_DEPTH = 8

/** The top-level values of a JavaScript or TypeScript file, as `JsObjects` says. */
export function readJsObjects(text: string): JsObjects {
	const tokens = tokenize(text)
	const parser = new Parser(tokens)
	const rawConstants = new Map<string, Raw>()
	const rawExported: Raw[] = []
	let depth = 0
	let i = 0

	while (i < tokens.length) {
		const token = tokens[i]!

		if (token.t === "p") {
			if (token.v === "{" || token.v === "(" || token.v === "[") depth++
			else if (token.v === "}" || token.v === ")" || token.v === "]") depth = Math.max(0, depth - 1)
			i++
			continue
		}

		if (depth === 0 && token.t === "id" && ["const", "let", "var"].includes(token.v) && tokens[i + 1]?.t === "id") {
			const name = (tokens[i + 1] as { v: string }).v
			let j = i + 2

			// A type annotation, up to its `=`.
			if (isP(tokens[j], ":")) {
				while (j < tokens.length && !isP(tokens[j], "=") && !isP(tokens[j], ";")) {
					j = tokens[j]!.t === "p" && OPEN[(tokens[j] as { v: string }).v] ? parser.skipBalanced(j) : j + 1
				}
			}

			if (isP(tokens[j], "=")) {
				const parsed = parser.value(j + 1, true)
				rawConstants.set(name, parsed.raw)
				i = parsed.next
				continue
			}

			i = j
			continue
		}

		if (depth === 0 && isId(token, "export") && isId(tokens[i + 1], "default")) {
			const parsed = parser.value(i + 2, true)
			rawExported.push(parsed.raw)
			i = parsed.next
			continue
		}

		if (
			depth === 0 &&
			isId(token, "module") &&
			isP(tokens[i + 1], ".") &&
			isId(tokens[i + 2], "exports") &&
			isP(tokens[i + 3], "=")
		) {
			const parsed = parser.value(i + 4, true)
			rawExported.push(parsed.raw)
			i = parsed.next
			continue
		}

		i++
	}

	const resolved = new Map<string, JsValue | undefined>()

	const lookup = (path: string[], level: number): JsValue | undefined => {
		const [head, ...rest] = path
		const raw = head === undefined ? undefined : rawConstants.get(head)

		if (raw === undefined) return undefined

		let value: JsValue | undefined

		if (resolved.has(head!)) {
			value = resolved.get(head!)
		} else {
			resolved.set(head!, undefined)
			value = resolve(raw, level + 1)
			resolved.set(head!, value)
		}

		for (const key of rest) {
			if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined
			value = (value as Record<string, JsValue>)[key]
		}

		return value
	}

	const resolve = (raw: Raw, level: number): JsValue | undefined => {
		if (level > MAX_DEPTH) return undefined

		switch (raw.k) {
			case "lit":
				return raw.v
			case "unknown":
				return undefined
			case "ref":
				return lookup(raw.path, level)
			case "arr": {
				const out: JsValue[] = []

				for (const item of raw.items) {
					if (item.k === "arr" && item.items.length === 0 && item.spreads.length === 1) {
						const spread = resolve(item.spreads[0]!, level + 1)

						if (Array.isArray(spread)) out.push(...spread)

						continue
					}

					const value = resolve(item, level + 1)

					if (value !== undefined) out.push(value)
				}

				return out
			}
			case "obj": {
				const out: Record<string, JsValue> = {}

				for (const spread of raw.spreads) {
					const value = resolve(spread, level + 1)

					if (value && typeof value === "object" && !Array.isArray(value)) Object.assign(out, value)
				}

				for (const [key, entry] of raw.entries) {
					const value = resolve(entry, level + 1)

					if (value !== undefined) out[key] = value
				}

				return out
			}
		}
	}

	const constants = new Map<string, JsValue>()

	for (const name of rawConstants.keys()) {
		const value = lookup([name], 0)

		if (value !== undefined && typeof value === "object" && value !== null) constants.set(name, value)
	}

	const exported = rawExported
		.map((raw) => resolve(raw, 0))
		.filter((value): value is JsValue => value !== undefined && value !== null)

	return { exported, constants }
}
