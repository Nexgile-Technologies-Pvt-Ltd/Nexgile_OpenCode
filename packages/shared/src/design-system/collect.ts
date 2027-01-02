import type { DesignSystemTokens } from "./types"

import type { JsValue } from "./jsObject"

/**
 * Sorting what the code defines into the design system's groups (AR-10,
 * #1101), with each value exactly as written: a Tailwind config's or a
 * theme file's keys (`colors`, `fontFamily`, `spacing`…), and a stylesheet's
 * variable names (`--color-primary`, `--font-sans`, `--radius`…).
 */

export type Group = "colour" | "fonts" | "type" | "spacing" | "radius" | "shadow"
export type Theme = "light" | "dark"

/** One value two files define differently: the first file read is kept. */
export interface Disagreement {
	group: Group
	name: string
	kept: { value: string; file: string }
	other: { value: string; file: string }
}

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const COLOUR_FUNCTION = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(.+\)$/i
const BARE_HSL = /^-?(?:\d*\.)?\d+(?:deg)?\s+-?(?:\d*\.)?\d+%\s+-?(?:\d*\.)?\d+%(?:\s*\/\s*(?:\d*\.)?\d+%?)?$/
const LENGTH = /^(?:-?\d*\.?\d+(?:px|rem|em|%|vw|vh|ch|ex|pt)?|(?:calc|clamp|min|max)\(.+\))$/i

/** A value written as a CSS colour: hex, a colour function, or a `var()` that may name one. */
export function isCssColour(value: string): boolean {
	return HEX.test(value) || COLOUR_FUNCTION.test(value)
}

/** shadcn's `222.2 47.4% 11.2%`, which its Tailwind config wraps as `hsl(var(--x))`: the colour it is. */
export function asColour(value: string): string | undefined {
	if (isCssColour(value)) return value
	return BARE_HSL.test(value) ? `hsl(${value})` : undefined
}

/** A weight or a size kept under a theme's `fonts` (`bold: "800"`): no family starts with a number like that. */
const NOT_A_FAMILY = /^(?:\d+(?:\.\d+)?(?:px|r?em|pt|%)?|normal|bold|bolder|lighter)$/i

/** A font stack written as CSS writes it, as families: quotes and `var()` left out. */
export function fontStack(value: string): string[] {
	const parts: string[] = []
	let depth = 0
	let current = ""

	for (const c of value) {
		if (c === "(") depth++
		else if (c === ")") depth = Math.max(0, depth - 1)

		if (c === "," && depth === 0) {
			parts.push(current)
			current = ""
			continue
		}

		current += c
	}

	parts.push(current)

	return parts
		.map((part) => part.trim().replace(/^["']|["']$/g, ""))
		.filter((part) => part !== "" && !/^var\(/i.test(part))
}

const VAR = /var\(\s*--([A-Za-z0-9_-]+)\s*(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/g

/**
 * `value` with each `var(--name)` it uses replaced by the variable's value,
 * followed as far as the variables go; one the stylesheets do not define
 * keeps its fallback, or stays as it is. Tailwind's `/ <alpha-value>` goes.
 */
export function withVariables(value: string, variables: ReadonlyMap<string, string>, depth = 0): string {
	const replaced = value.replace(VAR, (whole, name: string, fallback?: string) => {
		const found = variables.get(name)

		if (found !== undefined) return depth < 6 ? withVariables(found, variables, depth + 1) : found

		return fallback?.trim() || whole
	})

	return replaced.replace(/\s*\/\s*<alpha-value>\s*/g, "").trim()
}

/** The names `value` uses as `var(--name)`. */
export function variablesUsed(value: string): string[] {
	return [...value.matchAll(VAR)].map((match) => match[1]!)
}

/** Which group a stylesheet variable is, by its name and value, and its name in that group. */
export function classifyVariable(
	name: string,
	value: string,
): { group: Group; name: string; value: string } | undefined {
	const colourName = /^colou?rs?-(.+)$/i.exec(name)?.[1]

	if (colourName) return { group: "colour", name: colourName, value: asColour(value) ?? value }

	const colour = asColour(value)

	if (colour && !/^(?:box-)?shadow/i.test(name)) return { group: "colour", name, value: colour }

	const font = /^font(?:-family)?(?:-(.+))?$/i.exec(name)

	if (font && !/^(?:size|weight|feature|variation|style|stretch|smoothing)/i.test(font[1] ?? "")) {
		return LENGTH.test(value) ? undefined : { group: "fonts", name: font[1] ?? "body", value }
	}

	const type = /^(?:font-size|text)-([A-Za-z0-9]+)$/i.exec(name)

	if (type && LENGTH.test(value)) return { group: "type", name: type[1]!, value }

	// `--gap` and `--padding-*` are spacing too, as the Look and feel section reads them (#1233).
	const spacing = /^(spacing|space|gap|padding)(?:-(.+))?$/i.exec(name)

	if (spacing && LENGTH.test(value)) {
		const [, prefix, rest] = spacing
		const scale = /^spac/i.test(prefix!)
		return { group: "spacing", name: scale ? (rest ?? "base") : rest ? `${prefix}-${rest}` : prefix!, value }
	}

	const radius = /^(?:(?:border-)?radius|rounded)(?:-(.+))?$/i.exec(name)

	if (radius && LENGTH.test(value)) return { group: "radius", name: radius[1] ?? "base", value }

	const shadow = /^(?:box-)?shadow(?:-(.+))?$/i.exec(name)

	if (shadow) return { group: "shadow", name: shadow[1] ?? "base", value }

	return undefined
}

/** A theme object's key that starts a group: `colors`, `fontFamily`, `spacing`, `borderRadius`, `boxShadow`… */
const GROUP_KEYS: Record<string, Group> = {
	colors: "colour",
	colours: "colour",
	color: "colour",
	colour: "colour",
	palette: "colour",
	backgroundcolor: "colour",
	textcolor: "colour",
	bordercolor: "colour",
	fontfamily: "fonts",
	fontfamilies: "fonts",
	fonts: "fonts",
	"font-family": "fonts",
	fontsize: "type",
	fontsizes: "type",
	"font-size": "type",
	spacing: "spacing",
	space: "spacing",
	borderradius: "radius",
	"border-radius": "radius",
	radii: "radius",
	radius: "radius",
	boxshadow: "shadow",
	"box-shadow": "shadow",
	shadows: "shadow",
	shadow: "shadow",
}

/** Keys a theme object holds that are not part of a token's name. */
const NAME_LEFT_OUT = new Set(["DEFAULT", "main", "value", "$value"])

/** Keys of a Tailwind config's or theme file's object that hold no tokens. */
const NOT_TOKENS = new Set([
	"content",
	"plugins",
	"presets",
	"safelist",
	"corePlugins",
	"darkMode",
	"prefix",
	"important",
])

const lengthOf = (value: string | number) => (typeof value === "number" ? (value === 0 ? "0" : `${value}px`) : value)

/**
 * Whether two files give a token the same value (#1188): CSS reads a value without regard to letter
 * case (`#0F766E` is `#0f766e`, `Source Sans 3` is `source sans 3`) or the spacing between its parts,
 * so neither makes a disagreement. Quoted text keeps its case; the token values gathered here have
 * their quotes taken off (font families) or hold none.
 */
export function sameValue(a: string, b: string): boolean {
	const plain = (value: string) =>
		value
			.trim()
			.replace(/\s+/g, " ")
			.replace(/\s*([,/()])\s*/g, "$1")
			.toLowerCase()
	return plain(a) === plain(b)
}

/** The design system's tokens as they are gathered, with which file gave each and where files disagree. */
export class TokenCollector {
	readonly tokens: Required<Pick<DesignSystemTokens, "fonts" | "type" | "spacing" | "radius" | "shadow">> & {
		themes: { light: Record<string, string>; dark: Record<string, string> }
	} = { themes: { light: {}, dark: {} }, fonts: {}, type: {}, spacing: {}, radius: {}, shadow: {} }

	readonly disagreements: Disagreement[] = []
	/** The files that gave at least one token, in the order they first did. */
	readonly files: string[] = []

	private readonly from = new Map<string, { value: string; file: string }>()

	/**
	 * The file each kept token was read from (OpenCode, ART-32: Settings →
	 * Artifacts → Design system names it), keyed `<group>:<name>`, with
	 * `colour:dark:<name>` for a dark colour.
	 */
	sources(): Record<string, string> {
		return Object.fromEntries([...this.from].map(([id, { file }]) => [id, file]))
	}

	constructor(
		/** The variables of every stylesheet read, a `var()` in a value is replaced with. */
		private readonly variables: { light: ReadonlyMap<string, string>; dark: ReadonlyMap<string, string> } = {
			light: new Map(),
			dark: new Map(),
		},
	) {}

	/** Adds one token; the first value a name gets is kept, and a different later one is a disagreement. */
	add(group: Group, name: string, value: string | string[], file: string, theme: Theme = "light"): void {
		if (group === "fonts") {
			const stack = (Array.isArray(value) ? value : fontStack(value))
				.flatMap((entry) =>
					/^var\(/i.test(entry.trim()) ? fontStack(withVariables(entry, this.variables.light)) : [entry],
				)
				.map((entry) => entry.trim().replace(/^["']|["']$/g, ""))
				.filter((entry) => entry !== "" && !/^var\(/i.test(entry) && !NOT_A_FAMILY.test(entry))

			if (stack.length > 0) this.set(group, name, stack.join(", "), file, () => (this.tokens.fonts[name] = stack))
			return
		}

		const text = Array.isArray(value) ? value.join(", ") : value
		const light = withVariables(text, this.variables.light)

		if (group !== "colour") {
			this.set(group, name, light, file, () => (this.tokens[group][name] = light))
			return
		}

		if (theme === "dark") {
			const dark = withVariables(text, new Map([...this.variables.light, ...this.variables.dark]))
			this.set(group, `dark:${name}`, dark, file, () => (this.tokens.themes.dark[name] = dark))
			return
		}

		this.set(group, name, light, file, () => (this.tokens.themes.light[name] = light))

		// A colour made of variables the dark theme sets again is a dark colour too.
		if (variablesUsed(text).some((used) => this.variables.dark.has(used))) {
			const dark = withVariables(text, new Map([...this.variables.light, ...this.variables.dark]))

			if (dark !== light)
				this.set(group, `dark:${name}`, dark, file, () => (this.tokens.themes.dark[name] = dark))
		}
	}

	private set(group: Group, key: string, value: string, file: string, write: () => void): void {
		const id = `${group}:${key}`
		const kept = this.from.get(id)

		if (kept !== undefined) {
			if (!sameValue(kept.value, value))
				this.disagreements.push({ group, name: key, kept, other: { value, file } })

			return
		}

		this.from.set(id, { value, file })
		write()

		if (!this.files.includes(file)) this.files.push(file)
	}

	/** A stylesheet's own variables, each in the group its name and value say. */
	addVariables(variables: { light: ReadonlyMap<string, string>; dark: ReadonlyMap<string, string> }, file: string) {
		for (const [name, value] of variables.light) {
			const found = classifyVariable(name, value)

			if (found) this.add(found.group, found.name, found.value, file)
		}

		for (const [name, value] of variables.dark) {
			const found = classifyVariable(name, value)

			if (found?.group === "colour") this.add("colour", found.name, found.value, file, "dark")
		}
	}

	/**
	 * A Tailwind `theme` object, or a theme or tokens file: the groups its keys
	 * name, and, outside them, any value written as a colour.
	 */
	addObject(value: JsValue, file: string): void {
		this.walk(value, [], undefined, "light", file)
	}

	private walk(value: JsValue, names: string[], group: Group | undefined, theme: Theme, file: string): void {
		if (value === null || value === undefined) return

		if (typeof value === "string" || typeof value === "number") {
			this.leaf(value, names, group, theme, file)
			return
		}

		if (typeof value === "boolean") return

		if (Array.isArray(value)) {
			if (group === "fonts") {
				const first = Array.isArray(value[0]) ? value[0] : value
				const stack = first.filter((entry): entry is string => typeof entry === "string")

				if (stack.length > 0) this.add("fonts", this.name(names, "body"), stack, file)
				return
			}

			if (group === "type" && (typeof value[0] === "string" || typeof value[0] === "number")) {
				this.leaf(value[0], names, group, theme, file)
				return
			}

			if (group === "shadow") {
				value.forEach((entry, index) => this.walk(entry, [...names, String(index)], group, theme, file))
			}

			return
		}

		// MUI: `palette: { mode: "dark", … }`.
		const objectTheme: Theme = value.mode === "dark" ? "dark" : theme

		for (const [key, entry] of Object.entries(value)) {
			const lower = key.toLowerCase()

			if (
				NOT_TOKENS.has(key) ||
				(key.startsWith("$") && key !== "$value") ||
				(key === "mode" && group === "colour")
			) {
				continue
			}

			if (key === "extend") {
				this.walk(entry, names, group, objectTheme, file)
				continue
			}

			const isObject = entry !== null && typeof entry === "object" && !Array.isArray(entry)

			if ((lower === "dark" || lower === "light") && isObject && (group === undefined || group === "colour")) {
				this.walk(entry, names, group, lower, file)
				continue
			}

			if (group === undefined) {
				const last = names[names.length - 1]?.toLowerCase()
				const own = GROUP_KEYS[lower]
				const pair = last ? GROUP_KEYS[`${last}-${lower}`] : undefined

				if (own) {
					this.walk(entry, [], own, objectTheme, file)
					continue
				}

				if (pair) {
					this.walk(entry, [], pair, objectTheme, file)
					continue
				}
			}

			this.walk(entry, [...names, key], group, objectTheme, file)
		}
	}

	private name(names: string[], empty: string): string {
		const kept = names.filter((name) => !NAME_LEFT_OUT.has(name))
		return kept.length > 0 ? kept.join("-") : empty
	}

	private leaf(value: string | number, names: string[], group: Group | undefined, theme: Theme, file: string) {
		if (group === undefined) {
			// Outside a named group, only what is plainly a colour.
			if (typeof value === "string" && names.length > 0 && isCssColour(value)) {
				this.add("colour", this.name(names, "base"), value, file, theme)
			}

			return
		}

		if (group === "colour") {
			if (typeof value === "string" && names.length > 0 && value.trim() !== "") {
				this.add("colour", this.name(names, "base"), value.trim(), file, theme)
			}

			return
		}

		if (group === "fonts") {
			if (typeof value === "string") this.add("fonts", this.name(names, "body"), value, file)
			return
		}

		this.add(group, this.name(names, "base"), lengthOf(value), file)
	}
}
