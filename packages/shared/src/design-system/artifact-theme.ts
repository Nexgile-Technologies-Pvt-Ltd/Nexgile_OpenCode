import { ARTIFACT_KIT_FONTS } from "../artifacts/kit-catalog"
import { asColour, fontStack, sameValue } from "./collect"
import type { DesignSystem, DesignSystemLookup } from "./types"

/**
 * The design system in force as an artifact's theme (OpenCode, ART-32 #265):
 * the colours, fonts (mapped to the bundled kit's families), corner radius and
 * spacing an `html` starter, a `slides` deck, a `design` canvas and a `data`
 * dashboard start from. The agent is told the same system in words
 * (`designSystemPromptFragment`); this is the deterministic half, for the
 * renderers and starters, so a deck or dashboard made with no colours of its
 * own still looks like the project.
 *
 * Only what the design system gives is set: every other value stays the
 * ART-12 artifact token's (`packages/ui/src/styles/artifact-theme.css`).
 */

/** The ART-12 token names a design system can set, as CSS custom properties. */
export const ARTIFACT_THEME_VARIABLES = {
	accent: "--accent",
	paper: "--paper",
	ink: "--ink",
	muted: "--ink-muted",
	rule: "--rule",
	fontDisplay: "--font-display",
	fontText: "--font-text",
	fontMono: "--font-mono",
	radius: "--radius",
} as const

export type ArtifactThemeRole = "accent" | "paper" | "ink" | "muted" | "rule"

/** One theme's colours by role; absent where the design system names none. */
export type ArtifactThemeColours = Partial<Record<ArtifactThemeRole, string>>

export interface ArtifactThemeFont {
	/** The family and fallbacks as the design system writes them. */
	stack: string[]
	/** The bundled kit family this stack uses: its own first family when the kit has it, else the kit family of its kind. */
	kitFamily: string
	/** Whether the design system's own first family is in the kit. */
	inKit: boolean
}

export interface ArtifactTheme {
	/** Where the values came from (the lookup's level). */
	level: NonNullable<DesignSystemLookup["found"]>["level"]
	name?: string
	light: ArtifactThemeColours
	/** Only what the dark theme sets differently. */
	dark: ArtifactThemeColours
	/** Further brand colours (not the roles above), in the order written, for a chart palette or a second accent. */
	extra: string[]
	fonts: { display?: ArtifactThemeFont; text?: ArtifactThemeFont; mono?: ArtifactThemeFont }
	radius?: string
}

/**
 * The OFL families the bundled kit (ART-09, `artifacts/kit-catalog.ts` `ARTIFACT_KIT_FONTS`)
 * ships, by kind. A family a design system names that is not here falls back to
 * the kit family of its kind.
 */
export const KIT_FONT_FAMILIES = {
	serif: ARTIFACT_KIT_FONTS.filter((font) => font.role !== "data" && !font.stack.includes("sans-serif")).map((font) => font.family),
	sans: ARTIFACT_KIT_FONTS.filter((font) => font.role !== "data" && font.stack.includes("sans-serif")).map((font) => font.family),
	mono: ARTIFACT_KIT_FONTS.filter((font) => font.role === "data").map((font) => font.family),
}

/** The kit family used when a stack's own family is not in the kit, by kind. */
export const KIT_FONT_DEFAULTS = { serif: "Literata", sans: "IBM Plex Sans", mono: "IBM Plex Mono", display: "Fraunces" } as const

const ALL_KIT_FAMILIES: readonly string[] = [...KIT_FONT_FAMILIES.serif, ...KIT_FONT_FAMILIES.sans, ...KIT_FONT_FAMILIES.mono]

type FontKind = "serif" | "sans" | "mono"

function kindOf(stack: readonly string[], role: string): FontKind {
	const words = `${role} ${stack.join(" ")}`.toLowerCase()
	if (/\bmono|code|courier|consolas|menlo\b/.test(words)) return "mono"
	if (/\bserif\b/.test(words.replace(/sans-serif/g, "")) || /georgia|times|garamond|playfair|merriweather|lora|fraunces|literata/.test(words)) return "serif"
	return "sans"
}

/** The kit family for a font stack: its first family the kit has, else the kit family of its kind. */
export function kitFontFor(stack: readonly string[], role = ""): ArtifactThemeFont {
	const own = stack.find((family) => ALL_KIT_FAMILIES.some((kit) => sameValue(kit, family)))
	const first = stack[0]
	const inKit = first !== undefined && ALL_KIT_FAMILIES.some((kit) => sameValue(kit, first))
	const kitFamily = own ? ALL_KIT_FAMILIES.find((kit) => sameValue(kit, own))! : KIT_FONT_DEFAULTS[kindOf(stack, role)]
	return { stack: [...stack], kitFamily, inKit }
}

/** Colour names by role, most specific first; a name is matched without case and with `-`/`_`/`.` alike. */
const ROLE_NAMES: Record<ArtifactThemeRole, RegExp[]> = {
	accent: [/^(primary|brand|accent)(-default|-500|-600)?$/, /^(primary|brand|accent)(-|$)/, /^(main|theme)(-|$)/],
	paper: [/^(background|bg|paper|surface|canvas|base-100|base)(-default)?$/, /^(background|bg|surface)(-|$)/],
	ink: [/^(foreground|fg|ink|text|on-background|on-surface|base-content)(-default|-primary)?$/, /^(text|foreground)(-|$)/],
	muted: [/^(muted-foreground|text-muted|text-secondary|muted|secondary-foreground|subtle)$/, /muted|subtle/],
	rule: [/^(border|rule|divider|outline|line|stroke)(-default)?$/, /^(border|divider)(-|$)/],
}

const normaliseName = (name: string) => name.toLowerCase().replace(/[_.\s]+/g, "-")

function pickRoles(colours: Record<string, string>): { roles: ArtifactThemeColours; used: Set<string> } {
	const entries = Object.entries(colours)
		.map(([name, value]) => [name, asColour(value.trim())] as const)
		.filter((entry): entry is readonly [string, string] => entry[1] !== undefined)
	const roles: ArtifactThemeColours = {}
	const used = new Set<string>()
	for (const role of Object.keys(ROLE_NAMES) as ArtifactThemeRole[]) {
		for (const pattern of ROLE_NAMES[role]) {
			const hit = entries.find(([name]) => !used.has(name) && pattern.test(normaliseName(name)))
			if (hit) {
				roles[role] = hit[1]
				used.add(hit[0])
				break
			}
		}
	}
	return { roles, used }
}

const FONT_ROLES: Record<"display" | "text" | "mono", RegExp> = {
	display: /^(display|heading|headings|title|serif|brand)/,
	text: /^(sans|body|text|base|default|ui)/,
	mono: /^(mono|code)/,
}

/** The theme a design system gives an artifact. */
export function artifactThemeFromSystem(system: DesignSystem, level: ArtifactTheme["level"]): ArtifactTheme {
	const { tokens, manifest } = system
	const lightColours = tokens.themes?.light ?? {}
	const darkColours = tokens.themes?.dark ?? {}
	const light = pickRoles(lightColours)
	const dark = pickRoles(darkColours)
	const extra = Object.entries(lightColours)
		.filter(([name]) => !light.used.has(name))
		.map(([, value]) => asColour(value.trim()))
		.filter((value): value is string => value !== undefined)

	const fonts: ArtifactTheme["fonts"] = {}
	const fontEntries = Object.entries(tokens.fonts ?? {})
	for (const role of ["display", "text", "mono"] as const) {
		const hit = fontEntries.find(([name]) => FONT_ROLES[role].test(normaliseName(name)))
		if (hit) fonts[role] = kitFontFor(hit[1], hit[0])
	}
	// One family named without a role is the text face.
	if (!fonts.text && fontEntries.length > 0 && !fonts.display && !fonts.mono) fonts.text = kitFontFor(fontEntries[0]![1], fontEntries[0]![0])

	const radiusEntry =
		Object.entries(tokens.radius ?? {}).find(([name]) => /^(default|base|md|DEFAULT|radius)$/i.test(name)) ??
		Object.entries(tokens.radius ?? {})[0]

	return {
		level,
		...(manifest.name && { name: manifest.name }),
		light: light.roles,
		dark: dark.roles,
		extra,
		fonts,
		...(radiusEntry && { radius: radiusEntry[1] }),
	}
}

/**
 * The theme an artifact gets from the lookup, or undefined when no design
 * system is in force. `showsApp`: the artifact shows the app itself (a screen,
 * a mock-up); the code's own tokens count only then, as the prompt fragment
 * says, and every other artifact goes on to the person's or machine's default.
 */
export function artifactThemeFor(lookup: DesignSystemLookup, options: { showsApp?: boolean } = {}): ArtifactTheme | undefined {
	const found = lookup.found
	if (!found) return undefined
	if (found.level === "code" && !options.showsApp) {
		// A page that does not show the app: the person's or the machine's default, else the code's
		// tokens (better than nothing for a project's own pages; the agent is told to choose).
		const fallback = lookup.fallback
		if (fallback) return artifactThemeFromSystem(fallback.system, fallback.level)
	}
	return artifactThemeFromSystem(found.system, found.level)
}

function fontValue(font: ArtifactThemeFont): string {
	const quote = (family: string) => (/^[\w-]+$/.test(family) && !/\s/.test(family) ? family : `"${family.replace(/"/g, "")}"`)
	const families = font.inKit ? font.stack : [font.stack[0]!, font.kitFamily, ...font.stack.slice(1)]
	return [...new Set(families)].map(quote).join(", ")
}

/**
 * The theme as CSS custom properties on the ART-12 token names: light values
 * on `:root`, dark values under `prefers-color-scheme: dark` guarded by
 * `:root:not([data-theme="light"])` and under `:root[data-theme="dark"]`, the
 * page contract's shape. For an `html` starter's `<style>`.
 */
export function artifactThemeCss(theme: ArtifactTheme): string {
	const declarations = (colours: ArtifactThemeColours) =>
		(Object.keys(colours) as ArtifactThemeRole[]).map((role) => `  ${ARTIFACT_THEME_VARIABLES[role]}: ${colours[role]};`)
	const root = [...declarations(theme.light)]
	if (theme.fonts.display) root.push(`  ${ARTIFACT_THEME_VARIABLES.fontDisplay}: ${fontValue(theme.fonts.display)};`)
	if (theme.fonts.text) root.push(`  ${ARTIFACT_THEME_VARIABLES.fontText}: ${fontValue(theme.fonts.text)};`)
	if (theme.fonts.mono) root.push(`  ${ARTIFACT_THEME_VARIABLES.fontMono}: ${fontValue(theme.fonts.mono)};`)
	if (theme.radius) root.push(`  ${ARTIFACT_THEME_VARIABLES.radius}: ${theme.radius};`)
	const blocks = [`:root {\n${root.join("\n")}\n}`]
	const dark = declarations(theme.dark)
	if (dark.length > 0) {
		const body = dark.map((line) => `  ${line}`).join("\n")
		blocks.push(`@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n${body}\n  }\n}`)
		blocks.push(`:root[data-theme="dark"] {\n${dark.join("\n")}\n}`)
	}
	return blocks.join("\n")
}

/** The kit stylesheet names (`kit:fonts/<slug>.css`) a theme's fonts need. */
export function kitFontStylesheets(theme: ArtifactTheme): string[] {
	const slugs = Object.values(theme.fonts)
		.filter((font): font is ArtifactThemeFont => font !== undefined)
		.map((font) => {
			const file = ARTIFACT_KIT_FONTS.find((kit) => sameValue(kit.family, font.kitFamily))?.file
			return `kit:${file ?? `fonts/${font.kitFamily.toLowerCase().replace(/\s+/g, "-")}.css`}`
		})
	return [...new Set(slugs)]
}
