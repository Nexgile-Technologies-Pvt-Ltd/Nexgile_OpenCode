/**
 * The custom properties a stylesheet defines for the page's themes (AR-10,
 * #1101): `:root`, `html`, `:host`, Tailwind 4's `@theme` and a light
 * selector for the light theme; a block whose selector or enclosing at-rule
 * names dark (`.dark`, `[data-theme="dark"]`,
 * `@media (prefers-color-scheme: dark)`) for the dark theme. A variable set
 * on any other selector (a component's own) is left out. SCSS top-level
 * `$name: value;` variables count as the light theme's.
 */

export interface ThemeVariables {
	/** By name, without the leading `--` (or `$`), in the order they are first defined. */
	light: Map<string, string>
	dark: Map<string, string>
}

const DARK = /\bdark\b/i
const LIGHT_SELECTOR = /^(?::root|html|:host|body)?(?:\.light|\[data-(?:theme|mode|color-scheme)=["']?light["']?\])?$/i

/** A selector without its `:not(…)` parts: `:root:not(.dark)` is the light theme's. */
const withoutNot = (selector: string) => selector.replace(/:not\([^)]*\)/gi, "").trim()

const isDark = (selector: string) => DARK.test(withoutNot(selector))

const isLight = (selector: string) => {
	const bare = withoutNot(selector)
	return bare !== "" ? LIGHT_SELECTOR.test(bare) : /:not\(/i.test(selector)
}

/** The text without its comments, strings kept. */
function withoutComments(css: string): string {
	let out = ""
	let i = 0

	while (i < css.length) {
		const c = css[i]!

		if (c === "/" && css[i + 1] === "*") {
			const end = css.indexOf("*/", i + 2)
			i = end === -1 ? css.length : end + 2
			out += " "
			continue
		}

		if (c === '"' || c === "'") {
			let j = i + 1

			while (j < css.length && css[j] !== c && css[j] !== "\n") j += css[j] === "\\" ? 2 : 1

			out += css.slice(i, j + 1)
			i = j + 1
			continue
		}

		out += c
		i++
	}

	return out
}

/** The index after the `}` that closes the block opened at `open`. */
function blockEnd(css: string, open: number): number {
	let depth = 0

	for (let i = open; i < css.length; i++) {
		const c = css[i]

		if (c === '"' || c === "'") {
			let j = i + 1

			while (j < css.length && css[j] !== c && css[j] !== "\n") j += css[j] === "\\" ? 2 : 1

			i = j
			continue
		}

		if (c === "{") depth++
		else if (c === "}") {
			depth--

			if (depth === 0) return i + 1
		}
	}

	return css.length
}

/** The `--name: value` declarations written directly in `body`, outside its nested blocks. */
function declarations(body: string): [string, string][] {
	const out: [string, string][] = []
	let flat = ""
	let i = 0

	while (i < body.length) {
		if (body[i] === "{") {
			i = blockEnd(body, i)
			flat += ";"
			continue
		}

		flat += body[i]
		i++
	}

	for (const part of flat.split(";")) {
		const match = /^\s*--([A-Za-z0-9_-]+)\s*:\s*([\s\S]*?)\s*$/.exec(part)

		if (match && match[2]) {
			out.push([match[1]!, match[2].replace(/\s*!important$/i, "").replace(/\s+/g, " ")])
		}
	}

	return out
}

type Theme = "light" | "dark" | undefined

/** Which theme a block's variables belong to, from its selector and the at-rules around it. */
function themeOf(prelude: string, enclosing: Theme): Theme {
	const selectors = prelude
		.split(",")
		.map((selector) => selector.trim())
		.filter(Boolean)

	if (prelude.trim().startsWith("@")) {
		// `@media (prefers-color-scheme: dark)`, `@layer base`, `@theme`: the blocks inside decide, in its theme.
		if (/^@theme\b/i.test(prelude.trim())) return "light"

		return DARK.test(prelude) ? "dark" : enclosing
	}

	if (selectors.some(isDark)) return "dark"

	if (selectors.length > 0 && selectors.every(isLight)) {
		return enclosing ?? "light"
	}

	return undefined
}

function walk(css: string, enclosing: Theme, atRule: boolean, into: ThemeVariables): void {
	let i = 0
	let prelude = ""

	while (i < css.length) {
		const c = css[i]!

		if (c === "{") {
			const end = blockEnd(css, i)
			const body = css.slice(i + 1, end - 1)
			const head = prelude.trim()
			const isAt = head.startsWith("@")
			const theme = isAt ? themeOf(head, enclosing) : themeOf(head, atRule ? enclosing : undefined)

			if (isAt && !/^@theme\b/i.test(head)) {
				walk(body, theme, true, into)
			} else {
				if (theme) {
					const map = theme === "dark" ? into.dark : into.light

					for (const [name, value] of declarations(body)) {
						if (!map.has(name)) map.set(name, value)
					}
				}

				// Nested rules (CSS nesting, SCSS): `.dark &`, `&.dark`, `:root { .dark & { … } }`.
				if (body.includes("{")) walk(body, theme, false, into)
			}

			prelude = ""
			i = end
			continue
		}

		if (c === ";" || c === "}") {
			prelude = ""
			i++
			continue
		}

		prelude += c
		i++
	}
}

/** The SCSS variables a file sets at its top level: `$primary: #0f766e;`. */
function scssVariables(css: string): [string, string][] {
	const out: [string, string][] = []
	let depth = 0
	let statement = ""

	for (const c of css) {
		if (c === "{") {
			depth++
			statement = ""
			continue
		}

		if (c === "}") {
			depth = Math.max(0, depth - 1)
			statement = ""
			continue
		}

		if (c === ";") {
			const match = depth === 0 ? /^\s*\$([A-Za-z0-9_-]+)\s*:\s*([\s\S]+?)\s*$/.exec(statement) : null

			if (match) {
				out.push([match[1]!, match[2]!.replace(/\s*!(default|global)\s*/g, "").replace(/\s+/g, " ")])
			}

			statement = ""
			continue
		}

		statement += c
	}

	return out
}

/** The theme variables of one stylesheet. `scss`: its top-level `$` variables count too. */
export function readThemeVariables(css: string, scss = false): ThemeVariables {
	const into: ThemeVariables = { light: new Map(), dark: new Map() }
	const text = withoutComments(css)
	walk(text, undefined, false, into)

	if (scss) {
		const sassValues = new Map<string, string>()

		for (const [name, value] of scssVariables(text)) {
			// `$accent: $primary;`: the value it names, when it was set above.
			const resolved = value.replace(/\$([A-Za-z0-9_-]+)/g, (whole, ref: string) => sassValues.get(ref) ?? whole)
			sassValues.set(name, resolved)

			if (!resolved.includes("$") && !into.light.has(name)) into.light.set(name, resolved)
		}
	}

	return into
}
