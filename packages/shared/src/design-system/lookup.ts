import type { DesignSystem, DesignSystemLookup } from "./types"

import { extractDesignSystem, LOOKUP_LIMITS, type ExtractLimits } from "./extract"
import { readDesignSystemFolder } from "./format"
import { machineDesignSystemDir, projectDesignSystemDir, userDesignSystemDir } from "./locations"

/**
 * The design-system lookup (AR-10, #1101; `docs/Artifacts_Gap_Analysis.md`
 * §7.6), in the report's precedence (§2.5):
 *
 * 1. the person's words in the request: guidance to the model, in the
 *    DESIGN SYSTEM section, never parsed here;
 * 2. the project's `.nexgile/design-system/`;
 * 3. the tokens the project's code defines (Tailwind config, CSS variables,
 *    theme files), read as `extractDesignSystem` reads them;
 * 4. the person's default, `~/.nexgile-opencode/design-system/`;
 * 5. the machine default an administrator sets.
 *
 * The first level that has one is the design system in force; the levels
 * below it are not read, but for one case: with the code's tokens in force,
 * the person's default and then the machine's are read too, as `fallback`.
 * The code's tokens are the app's own look, not a design system anyone set
 * for pages: a page that shows the app uses them, and any other page (a
 * briefing, an explainer, a deck) goes on to the next level, a real design
 * system, when there is one (`designSystemPromptFragment` says which is
 * which). A folder that is there but cannot be used is named in `problems`
 * and the lookup goes on to the next level. Read fresh each time: a design
 * system built or edited mid-chat counts from the next message, as the UI
 * Designer's own look did.
 */

export interface LookupOptions {
	/** The project's root: the task's folder. */
	cwd: string
	/** The app's config folder, which holds the person's default. Default: `resolveConfigDir()`. */
	configDir?: string
	platform?: NodeJS.Platform
	env?: Record<string, string | undefined>
	/** The machine default's folder. Default: `machineDesignSystemDir(platform, env)`. */
	machineDir?: string
	/** Whether a project file may be read (the task's `.nexgileignore`). */
	allows?: (absolutePath: string) => boolean
	limits?: ExtractLimits
	/**
	 * A project design system the lookup passes over, going on to the next
	 * level: Greenfield's own, written from the Look and feel, when the Look
	 * and feel is written again (#1255).
	 */
	passOverProject?: (system: DesignSystem) => boolean
}

export function lookUpDesignSystem(options: LookupOptions): DesignSystemLookup {
	const problems: string[] = []

	/** The design system in folder `dir`, or undefined; one that is there but cannot be used is named in `problems`. */
	const folder = <Level extends "project" | "user" | "machine">(level: Level, dir: string) => {
		const read = readDesignSystemFolder(dir)

		if (read.kind === "found") return { level, dir, system: read.system }

		if (read.kind === "unusable") problems.push(read.problem)

		return undefined
	}

	const project = folder("project", projectDesignSystemDir(options.cwd))

	if (project && !options.passOverProject?.(project.system)) return { found: project, problems }

	let code: ReturnType<typeof extractDesignSystem>
	try {
		code = extractDesignSystem(options.cwd, {
			limits: options.limits ?? LOOKUP_LIMITS,
			...(options.allows && { allows: options.allows }),
		})
	} catch {
		code = undefined
	}

	/** Levels 4 and 5: the person's default, else the machine's. */
	const byDefault = () =>
		folder("user", userDesignSystemDir(options.configDir, options.platform)) ??
		folder("machine", options.machineDir ?? machineDesignSystemDir(options.platform, options.env))

	if (code) {
		const fallback = byDefault()

		return {
			found: { level: "code", dir: options.cwd, system: code.system, sources: code.sources },
			...(fallback && { fallback }),
			problems,
		}
	}

	const found = byDefault()

	return found ? { found, problems } : { problems }
}
