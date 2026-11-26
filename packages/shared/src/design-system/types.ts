import { z } from "zod"

/**
 * Design systems (AR-10, #1101): one per project, a personal and a machine
 * default, built from the codebase.
 *
 * A design system is a folder, the same format wherever it lives:
 *
 * ```
 * design-system/
 *   design-system.json   the manifest: name, where it came from, logo, components
 *   tokens.json          the values: colours for the light and the dark theme,
 *                        font families, type sizes, spacing, corner radius, shadows
 *   README.md            the brand book, for people
 *   assets/              the logo, when there is one
 * ```
 *
 * Where it lives, in the order the lookup reads them after the person's own
 * words (`src/services/design-system/lookup.ts`):
 * 1. the project's `.nexgile/design-system/`;
 * 2. no folder: the tokens the project's code defines, read from its Tailwind
 *    config, CSS variables and theme files (nothing written);
 * 3. the person's default, `~/.nexgile-opencode/design-system/`;
 * 4. the machine default an administrator sets, `design-system/` in the
 *    machine Nexgile folder beside the managed catalog (`%PROGRAMDATA%\Nexgile\`,
 *    `/Library/Application Support/Nexgile/`, `/etc/nexgile/`).
 *
 * Every value is a string written as CSS takes it (`#0F766E`,
 * `hsl(222 47% 11%)`, `0.5rem`), copied exactly from where it was found.
 * Fonts are named by family: a page loads a face only from the bundled kit,
 * and a family the kit does not have uses its fallbacks.
 */

/** The folder's name: `.nexgile/design-system/` in a project, `design-system/` in a default's home. */
export const DESIGN_SYSTEM_DIR_NAME = "design-system"

/** The project's design system, relative to the project's root, with forward slashes. */
export const PROJECT_DESIGN_SYSTEM_PATH = ".nexgile/design-system"

export const DESIGN_SYSTEM_MANIFEST_FILE = "design-system.json"
export const DESIGN_SYSTEM_TOKENS_FILE = "tokens.json"
export const DESIGN_SYSTEM_README_FILE = "README.md"
export const DESIGN_SYSTEM_ASSETS_DIR = "assets"

/** The format's version, in `design-system.json`. */
export const DESIGN_SYSTEM_FORMAT_VERSION = 1

/**
 * The title of the system prompt section that names the design system in
 * force (`src/core/prompts/sections/design-system.ts`).
 */
export const DESIGN_SYSTEM_SECTION_TITLE = "DESIGN SYSTEM"

/**
 * The built-in modes that make pages today and so get the DESIGN SYSTEM
 * section: the UI Designer. Only as built in: a custom mode, or one that
 * replaces it by its slug, follows its own instructions. The artifacts
 * section (AR-2, AR-4) includes the same fragment for every page it makes.
 */
export const DESIGN_SYSTEM_MODES: readonly string[] = ["ui-designer"]

const tokenMap = z.record(z.string(), z.string())

export const designSystemTokensSchema = z.object({
	/** Colours by theme. `dark` holds what differs in the dark theme; absent, no dark theme was given. */
	themes: z.object({ light: tokenMap.optional(), dark: tokenMap.optional() }).optional(),
	/** Font families by role (`sans`, `heading`, `mono`…): the family first, then its fallbacks. */
	fonts: z.record(z.string(), z.array(z.string())).optional(),
	/** Font sizes. */
	type: tokenMap.optional(),
	spacing: tokenMap.optional(),
	radius: tokenMap.optional(),
	shadow: tokenMap.optional(),
})

export type DesignSystemTokens = z.infer<typeof designSystemTokensSchema>

/** Who wrote the folder: the "Build a design system from this codebase" command, Greenfield's Look and feel, or a person. */
export const designSystemSourceSchema = z.enum(["codebase", "greenfield", "person"])

export type DesignSystemSource = z.infer<typeof designSystemSourceSchema>

export const designSystemComponentSchema = z.object({
	name: z.string(),
	/** Where the component is in the project, relative to its root, with forward slashes. */
	file: z.string().optional(),
	/** How it looks, in words (Greenfield's Look and feel). */
	notes: z.string().optional(),
})

export type DesignSystemComponent = z.infer<typeof designSystemComponentSchema>

export const designSystemManifestSchema = z.object({
	formatVersion: z.number().int().positive().optional(),
	name: z.string().optional(),
	source: designSystemSourceSchema.optional(),
	/** The files the values were read from, relative to the project's root, with forward slashes. */
	builtFrom: z.array(z.string()).optional(),
	/** The logo, relative to the design-system folder (`assets/logo.svg`). */
	logo: z.string().optional(),
	components: z.array(designSystemComponentSchema).optional(),
})

export type DesignSystemManifest = z.infer<typeof designSystemManifestSchema>

/** A design system: its manifest and its tokens. */
export interface DesignSystem {
	manifest: DesignSystemManifest
	tokens: DesignSystemTokens
}

/** Where the design system in force was found, after the person's words. */
export type DesignSystemLevel = "project" | "code" | "user" | "machine"

/**
 * What the lookup found (`lookUpDesignSystem`), and what the DESIGN SYSTEM
 * section is built with. Lives here so the prompt settings type can name it.
 */
export interface DesignSystemLookup {
	/** Absent: no design system anywhere the lookup reads. */
	found?: {
		level: DesignSystemLevel
		/** The design-system folder; for `code`, the project's root. */
		dir: string
		system: DesignSystem
		/**
		 * OpenCode (ART-32): for `code`, the file each token was read from,
		 * relative to `dir`, keyed `<group>:<name>` (`colour:dark:<name>` for
		 * a dark colour). A folder's tokens all come from its `tokens.json`.
		 */
		sources?: Record<string, string>
	}
	/**
	 * Only with the code's tokens in force (`found.level` "code"): the
	 * person's default or, without one, the machine's, when there is one.
	 * The code's tokens are the app's own look, used for a page that shows the
	 * app; a page that does not (a briefing, an explainer, a deck) passes over
	 * them to this real design system, as the precedence goes on to it.
	 */
	fallback?: {
		level: Extract<DesignSystemLevel, "user" | "machine">
		/** The design-system folder. */
		dir: string
		system: DesignSystem
	}
	/** A design-system folder that is there but could not be used, and why, in the order read. */
	problems: string[]
}

/** What the DESIGN SYSTEM section is built with, for a request whose prompt gets it. */
export interface DesignSystemPromptSettings {
	lookup: DesignSystemLookup
}
