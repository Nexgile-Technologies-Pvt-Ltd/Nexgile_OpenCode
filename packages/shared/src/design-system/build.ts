import * as fs from "fs"
import * as path from "path"

import { DESIGN_SYSTEM_ASSETS_DIR, type DesignSystem } from "./types"

import type { Disagreement } from "./collect"
import { BUILD_LIMITS, extractDesignSystem } from "./extract"
import { writeDesignSystemFolder } from "./format"
import { projectDesignSystemDir } from "./locations"

/**
 * "Build a design system from this codebase" (AR-10, #1101;
 * `docs/Artifacts_Gap_Analysis.md` §2.8): the Tailwind config, CSS variables
 * and theme files under the project's root, read with their exact values,
 * written into its `.nexgile/design-system/`. The person's own action from
 * the Command Palette, so writing that folder into the project is theirs.
 * Nothing is run and nothing is fetched.
 */

/** A logo larger than this is not copied: the manifest names none. */
const MAX_LOGO_BYTES = 1024 * 1024

export type BuildOutcome =
	| { kind: "nothing" }
	| {
			kind: "written"
			dir: string
			system: DesignSystem
			/** The files the values were read from, relative to the root. */
			builtFrom: string[]
			disagreements: Disagreement[]
	  }

export function buildDesignSystemFromCodebase(root: string): BuildOutcome {
	const extracted = extractDesignSystem(root, { limits: BUILD_LIMITS })

	if (!extracted) return { kind: "nothing" }

	const dir = projectDesignSystemDir(root)
	// The logo as the project has it is copied into the folder, so the folder holds all it names.
	const manifest = { ...extracted.system.manifest }
	delete manifest.logo
	const assets: Record<string, Uint8Array> = {}
	let logo: string | undefined

	if (extracted.logoFile) {
		try {
			const stat = fs.statSync(extracted.logoFile)

			if (stat.size <= MAX_LOGO_BYTES) {
				logo = `${DESIGN_SYSTEM_ASSETS_DIR}/logo${path.extname(extracted.logoFile).toLowerCase()}`
				assets[logo] = fs.readFileSync(extracted.logoFile)
			}
		} catch {
			logo = undefined
		}
	}

	const system: DesignSystem = { manifest: { ...manifest, ...(logo && { logo }) }, tokens: extracted.system.tokens }
	writeDesignSystemFolder(dir, system, assets, extracted.disagreements)

	return {
		kind: "written",
		dir,
		system,
		builtFrom: manifest.builtFrom ?? [],
		disagreements: extracted.disagreements,
	}
}
