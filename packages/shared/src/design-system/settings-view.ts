import { artifactThemeFor, kitFontFor, type ArtifactTheme } from "./artifact-theme"
import { DESIGN_SYSTEM_TOKENS_FILE, type DesignSystemLevel, type DesignSystemLookup } from "./types"

/**
 * What Settings → Artifacts → Design system shows (ART-32, #265): the design
 * system in force for a folder, every token with the file it came from.
 * Browser-safe: built in the main process, sent over RPC as is.
 */

export interface DesignSystemViewToken {
	name: string
	value: string
	/** The dark theme's value, for a colour the dark theme sets differently. */
	dark?: string
	/** The file the value was read from: relative to the folder for the code's tokens, else the design system's `tokens.json`. */
	source: string
	/** For a dark value read from another file. */
	darkSource?: string
}

export interface DesignSystemViewFont extends DesignSystemViewToken {
	/** The bundled kit family the artifacts use for it. */
	kitFamily: string
	inKit: boolean
}

export interface DesignSystemViewSystem {
	level: DesignSystemLevel
	/** The design-system folder; for `code`, the project's folder. */
	dir: string
	name?: string
	/** The files the values came from, in the order read. */
	files: string[]
	colours: DesignSystemViewToken[]
	fonts: DesignSystemViewFont[]
	/** Type sizes, spacing, corner radius and shadows, each group by name. */
	groups: { group: "type" | "spacing" | "radius" | "shadow"; tokens: DesignSystemViewToken[] }[]
}

export interface DesignSystemView {
	/** The folder looked up; absent when no folder was given (only the defaults are read). */
	folder?: string
	found?: DesignSystemViewSystem
	/** With the code's tokens in force: the person's or machine's default other artifacts use. */
	fallback?: DesignSystemViewSystem
	problems: string[]
	/** Where "Save as my default" writes. */
	userDir: string
	/** Whether the person has a default already. */
	hasUserDefault: boolean
	/** Where the machine default lives (an administrator writes it). */
	machineDir: string
	/**
	 * The theme an artifact that does not show the app is drawn with (`artifactThemeFor`): a deck's
	 * default theme (ART-33), a page's CSS variables. Absent when no design system is found.
	 */
	artifactTheme?: ArtifactTheme
	/** The theme an artifact that shows the app (a mock-up of its screens) is drawn with. */
	appArtifactTheme?: ArtifactTheme
}

function joinPath(dir: string, file: string): string {
	const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/"
	return dir.endsWith(sep) ? `${dir}${file}` : `${dir}${sep}${file}`
}

/** The view of one found design system. */
export function designSystemViewSystem(found: NonNullable<DesignSystemLookup["found"]>): DesignSystemViewSystem {
	const tokensFile = joinPath(found.dir, DESIGN_SYSTEM_TOKENS_FILE)
	const sourceOf = (id: string) => (found.level === "code" ? (found.sources?.[id] ?? found.system.manifest.builtFrom?.[0] ?? "") : tokensFile)
	const { tokens } = found.system
	const light = tokens.themes?.light ?? {}
	const dark = tokens.themes?.dark ?? {}
	const colours: DesignSystemViewToken[] = Object.entries(light).map(([name, value]) => ({
		name,
		value,
		source: sourceOf(`colour:${name}`),
		...(dark[name] !== undefined && dark[name] !== value && { dark: dark[name], darkSource: sourceOf(`colour:dark:${name}`) }),
	}))
	for (const [name, value] of Object.entries(dark)) {
		if (!(name in light)) colours.push({ name, value, dark: value, source: sourceOf(`colour:dark:${name}`) })
	}
	const fonts: DesignSystemViewFont[] = Object.entries(tokens.fonts ?? {}).map(([name, stack]) => {
		const kit = kitFontFor(stack, name)
		return { name, value: stack.join(", "), source: sourceOf(`fonts:${name}`), kitFamily: kit.kitFamily, inKit: kit.inKit }
	})
	const groups = (["type", "spacing", "radius", "shadow"] as const)
		.map((group) => ({
			group,
			tokens: Object.entries(tokens[group] ?? {}).map(([name, value]) => ({ name, value, source: sourceOf(`${group}:${name}`) })),
		}))
		.filter((entry) => entry.tokens.length > 0)
	const files = found.level === "code" ? (found.system.manifest.builtFrom ?? []) : [tokensFile]
	return {
		level: found.level,
		dir: found.dir,
		...(found.system.manifest.name && { name: found.system.manifest.name }),
		files,
		colours,
		fonts,
		groups,
	}
}

/** The whole view for a lookup. */
export function designSystemView(
	lookup: DesignSystemLookup,
	places: { folder?: string; userDir: string; hasUserDefault: boolean; machineDir: string },
): DesignSystemView {
	return {
		...(places.folder && { folder: places.folder }),
		...(lookup.found && { found: designSystemViewSystem(lookup.found) }),
		...(lookup.fallback && { fallback: designSystemViewSystem(lookup.fallback) }),
		problems: lookup.problems,
		userDir: places.userDir,
		hasUserDefault: places.hasUserDefault,
		machineDir: places.machineDir,
		...withTheme("artifactTheme", artifactThemeFor(lookup)),
		...withTheme("appArtifactTheme", artifactThemeFor(lookup, { showsApp: true })),
	}
}

function withTheme<K extends string>(key: K, theme: ArtifactTheme | undefined): Partial<Record<K, ArtifactTheme>> {
	return theme ? ({ [key]: theme } as Record<K, ArtifactTheme>) : {}
}
