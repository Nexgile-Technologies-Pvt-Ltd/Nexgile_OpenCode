import { asColour } from "./collect"
import type { DesignSystemLookup } from "./types"

/**
 * Colours an artifact uses that the design system in force does not have
 * (OpenCode, ART-32 #265): what the render check (ART-20) reports as a "look"
 * finding, so the agent's one fix pass brings the page back to the system.
 *
 * Colours are compared by value, not by spelling: `#0F766E`, `#0f766e`,
 * `rgb(15 118 110)` and `rgb(15, 118, 110)` are one colour. White, black,
 * greys and `transparent` are always allowed (every system has a paper and
 * an ink), and so is any colour set from a `var(--…)`: only literals count.
 */

export interface OffSystemColour {
	/** The colour as the artifact writes it. */
	value: string
	/** How many times it is written. */
	count: number
}

const COLOUR_LITERAL =
	/#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?)\(\s*[-\d.%\s,/deg]+\)/gi

/** A colour as `r,g,b` (0-255, alpha left out), or undefined when it is not a hex, rgb or hsl colour. */
export function colourKey(value: string): string | undefined {
	const text = value.trim().toLowerCase()
	const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)
	if (hex) {
		const digits = hex[1]!
		const full = digits.length <= 4 ? [...digits.slice(0, 3)].map((d) => d + d).join("") : digits.slice(0, 6)
		return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)).join(",")
	}
	const fn = /^(rgba?|hsla?)\((.*)\)$/.exec(text)
	if (!fn) return undefined
	const parts = fn[2]!
		.replace(/\//g, " ")
		.split(/[\s,]+/)
		.filter(Boolean)
	if (parts.length < 3) return undefined
	const number = (part: string, scale: number) => (part.endsWith("%") ? (parseFloat(part) / 100) * scale : parseFloat(part))
	if (fn[1]!.startsWith("rgb")) {
		const rgb = parts.slice(0, 3).map((part) => Math.round(number(part, 255)))
		return rgb.some(Number.isNaN) ? undefined : rgb.join(",")
	}
	const h = parseFloat(parts[0]!) / 360
	const s = parseFloat(parts[1]!) / 100
	const l = parseFloat(parts[2]!) / 100
	if ([h, s, l].some(Number.isNaN)) return undefined
	const hue = (p: number, q: number, t: number) => {
		const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t
		if (u < 1 / 6) return p + (q - p) * 6 * u
		if (u < 1 / 2) return q
		if (u < 2 / 3) return p + (q - p) * (2 / 3 - u) * 6
		return p
	}
	if (s === 0) return [l, l, l].map((c) => Math.round(c * 255)).join(",")
	const q = l < 0.5 ? l * (1 + s) : l + s - l * s
	const p = 2 * l - q
	return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)].map((c) => Math.round(c * 255)).join(",")
}

/** Whether a colour key is a grey (white and black included): channels within 6 of each other. */
function isNeutral(key: string): boolean {
	const [r, g, b] = key.split(",").map(Number) as [number, number, number]
	return Math.max(r, g, b) - Math.min(r, g, b) <= 6
}

/** The colour keys of every colour the design system in force (and its fallback) defines, both themes. */
export function designSystemColourKeys(lookup: DesignSystemLookup): Set<string> {
	const keys = new Set<string>()
	for (const found of [lookup.found, lookup.fallback]) {
		const themes = found?.system.tokens.themes
		for (const value of [...Object.values(themes?.light ?? {}), ...Object.values(themes?.dark ?? {})]) {
			const colour = asColour(value.trim())
			const key = colour ? colourKey(colour) : undefined
			if (key) keys.add(key)
		}
	}
	return keys
}

/**
 * The colours `content` (HTML, CSS, SVG or a JSON theme) writes that the
 * design system in force does not define, most used first. Empty when no
 * design system is in force.
 */
export function coloursOutsideDesignSystem(content: string, lookup: DesignSystemLookup): OffSystemColour[] {
	if (!lookup.found) return []
	const allowed = designSystemColourKeys(lookup)
	const found = new Map<string, OffSystemColour>()
	for (const match of content.matchAll(COLOUR_LITERAL)) {
		const key = colourKey(match[0])
		if (!key || allowed.has(key) || isNeutral(key)) continue
		const seen = found.get(key)
		if (seen) seen.count++
		else found.set(key, { value: match[0], count: 1 })
	}
	return [...found.values()].sort((a, b) => b.count - a.count)
}

/** The render check's finding text for off-system colours, or undefined when there are none. */
export function offSystemFinding(colours: readonly OffSystemColour[]): string | undefined {
	if (colours.length === 0) return undefined
	const shown = colours.slice(0, 6).map((colour) => colour.value)
	const more = colours.length - shown.length
	return `Uses colours outside the design system in force: ${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}. Use the design system's colours (or its tokens as CSS variables) instead.`
}
