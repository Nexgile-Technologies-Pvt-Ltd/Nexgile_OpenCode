import * as fs from "../utils/guarded-fs.ts"
import * as path from "path"

import { DESIGN_SYSTEM_ASSETS_DIR, type DesignSystem, type DesignSystemLookup } from "./types"

import type { Disagreement } from "./collect"
import { BUILD_LIMITS, extractDesignSystem } from "./extract"
import { writeDesignSystemFolder } from "./format"
import { projectDesignSystemDir } from "./locations"
import { readProjectBytes } from "../agent/core/project-files.ts"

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
	const logo = logoCopy(extracted.logoFile)
	const system: DesignSystem = { manifest: { ...manifest, ...(logo && { logo: logo.name }) }, tokens: extracted.system.tokens }
	writeDesignSystemFolder(dir, system, logo ? { [logo.name]: logo.bytes } : {}, extracted.disagreements)

	return {
		kind: "written",
		dir,
		system,
		builtFrom: manifest.builtFrom ?? [],
		disagreements: extracted.disagreements,
	}
}

type Found = NonNullable<DesignSystemLookup["found"]>

/** The copy of a logo that a design-system folder holds: its path in the folder and its bytes; none that cannot be read or is too large. */
function logoCopy(file: string | undefined): { name: string; bytes: Uint8Array } | undefined {
	if (!file) return undefined

	try {
		if (fs.statSync(file).size > MAX_LOGO_BYTES) return undefined

		return { name: `${DESIGN_SYSTEM_ASSETS_DIR}/logo${path.extname(file).toLowerCase()}`, bytes: readProjectBytes(file) }
	} catch {
		return undefined
	}
}

/** The file `found` names as its logo, when it lies in the folder it was found in (a link out of there does not count). */
function logoFileOf(found: Found): string | undefined {
	const { logo } = found.system.manifest

	if (!logo) return undefined

	try {
		const file = fs.realpathSync(path.join(found.dir, ...logo.split("/")))
		const inFolder = path.relative(fs.realpathSync(found.dir), file)
		return inFolder.startsWith("..") || path.isAbsolute(inFolder) ? undefined : file
	} catch {
		return undefined
	}
}

/**
 * "Save as my default": `found` written into `dir`, the person's own folder. That folder serves every project, so it
 * holds a copy of the logo. Of the components it keeps those that say how they look: a name and a file of the project
 * that they came from say nothing in another project.
 */
export function saveDesignSystemAsDefault(found: Found, dir: string): void {
	const { logo: _named, components = [], ...manifest } = found.system.manifest
	const logo = logoCopy(logoFileOf(found))
	const described = components.filter((component) => component.notes).map(({ name, notes }) => ({ name, notes }))
	const system: DesignSystem = {
		manifest: {
			...manifest,
			source: "person",
			...(logo && { logo: logo.name }),
			...(described.length > 0 && { components: described }),
		},
		tokens: found.system.tokens,
	}
	writeDesignSystemFolder(dir, system, logo ? { [logo.name]: logo.bytes } : {})
}
