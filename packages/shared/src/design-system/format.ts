import * as fs from "../utils/guarded-fs.ts"
import * as path from "path"

import {
	DESIGN_SYSTEM_FORMAT_VERSION,
	DESIGN_SYSTEM_MANIFEST_FILE,
	DESIGN_SYSTEM_README_FILE,
	DESIGN_SYSTEM_TOKENS_FILE,
	designSystemManifestSchema,
	designSystemTokensSchema,
	type DesignSystem,
	type DesignSystemTokens,
} from "./types"


import type { Disagreement } from "./collect"
import { mustNotLeadOut, readProjectText } from "../agent/core/project-files.ts"

/**
 * Reading and writing a design-system folder (AR-10, #1101). The format is
 * `@nexgile-code/types`' `design-system.ts`: `design-system.json`,
 * `tokens.json`, `README.md` and `assets/`.
 */

/** A file larger than this is not a design system's JSON: it is not read. */
const MAX_JSON_BYTES = 512 * 1024

export type FolderRead =
	/** No folder, or no `tokens.json` and no `design-system.json` in it. */
	| { kind: "absent" }
	| { kind: "found"; system: DesignSystem }
	/** There, but it cannot be used: why. */
	| { kind: "unusable"; problem: string }

const isMissing = (error: unknown) => {
	const code = (error as NodeJS.ErrnoException | undefined)?.code
	return code === "ENOENT" || code === "ENOTDIR"
}

function readJson(file: string): { value: unknown } | { missing: true } | { problem: string } {
	let raw: string

	try {
		const stat = fs.statSync(file)

		if (!stat.isFile()) {
			return { problem: `${file} is not a file` }
		}

		if (stat.size > MAX_JSON_BYTES) {
			return { problem: `${file} is larger than ${MAX_JSON_BYTES / 1024} KB` }
		}

		raw = readProjectText(file)
	} catch (error) {
		return isMissing(error) ? { missing: true } : { problem: `${file} cannot be read: ${(error as Error).message}` }
	}

	try {
		return { value: JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw) }
	} catch (error) {
		return { problem: `${file} is not valid JSON: ${(error as Error).message}` }
	}
}

const issues = (error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }) =>
	error.issues.map((issue) => `${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`).join("; ")

/** The design system in `dir`, as `FolderRead` says. */
export function readDesignSystemFolder(dir: string): FolderRead {
	const tokensFile = path.join(dir, DESIGN_SYSTEM_TOKENS_FILE)
	const manifestFile = path.join(dir, DESIGN_SYSTEM_MANIFEST_FILE)
	const [tokensRead, manifestRead] = [readJson(tokensFile), readJson(manifestFile)]

	if ("missing" in tokensRead && "missing" in manifestRead) {
		return { kind: "absent" }
	}

	if ("problem" in tokensRead) {
		return { kind: "unusable", problem: tokensRead.problem }
	}

	if ("problem" in manifestRead) {
		return { kind: "unusable", problem: manifestRead.problem }
	}

	if ("missing" in tokensRead) {
		return { kind: "unusable", problem: `${dir} has no ${DESIGN_SYSTEM_TOKENS_FILE}` }
	}

	const tokens = designSystemTokensSchema.safeParse(tokensRead.value)

	if (!tokens.success) {
		return { kind: "unusable", problem: `${tokensFile} is not valid: ${issues(tokens.error)}` }
	}

	const manifest = designSystemManifestSchema.safeParse("value" in manifestRead ? manifestRead.value : {})

	if (!manifest.success) {
		return { kind: "unusable", problem: `${manifestFile} is not valid: ${issues(manifest.error)}` }
	}

	if (!hasTokens(tokens.data)) {
		return { kind: "unusable", problem: `${tokensFile} has no tokens` }
	}

	return { kind: "found", system: { manifest: manifest.data, tokens: tokens.data } }
}

/** Whether the tokens hold at least one value. */
export function hasTokens(tokens: DesignSystemTokens): boolean {
	const maps = [
		tokens.themes?.light,
		tokens.themes?.dark,
		tokens.fonts,
		tokens.type,
		tokens.spacing,
		tokens.radius,
		tokens.shadow,
	]
	return maps.some((map) => map && Object.keys(map).length > 0)
}

/** The tokens with every empty group left out, so the file holds only what was found. */
export function compactTokens(tokens: DesignSystemTokens): DesignSystemTokens {
	const nonEmpty = <T extends object>(map: T | undefined) => (map && Object.keys(map).length > 0 ? map : undefined)
	const light = nonEmpty(tokens.themes?.light)
	const dark = nonEmpty(tokens.themes?.dark)
	const result: DesignSystemTokens = {}

	if (light || dark) {
		result.themes = { ...(light && { light }), ...(dark && { dark }) }
	}

	for (const key of ["fonts", "type", "spacing", "radius", "shadow"] as const) {
		const map = nonEmpty(tokens[key])

		if (map) {
			;(result as Record<string, unknown>)[key] = map
		}
	}

	return result
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

/** One table of a group, or nothing when it is empty. */
function table(title: string, map: Record<string, string> | undefined): string[] {
	const entries = Object.entries(map ?? {})
	return entries.length === 0
		? []
		: [
				`## ${title}`,
				"",
				"| Token | Value |",
				"| --- | --- |",
				...entries.map(([k, v]) => `| ${k} | \`${v}\` |`),
				"",
			]
}

/**
 * The brand book: what the folder holds, for people. Written from the
 * manifest and the tokens, so it never disagrees with them.
 */
export function designSystemReadme(system: DesignSystem, disagreements: readonly Disagreement[] = []): string {
	const { manifest, tokens } = system
	const fonts = Object.entries(tokens.fonts ?? {})
	const components = manifest.components ?? []
	const from = manifest.builtFrom ?? []

	const lines = [
		`# ${manifest.name ? `${manifest.name}: design system` : "Design system"}`,
		"",
		manifest.source === "greenfield"
			? "Written by Nexgile Greenfield from the `## Look and feel` section of the app's approved Design."
			: manifest.source === "codebase"
				? "Built by Nexgile Code from this codebase, with the exact values its files define."
				: "The design system pages made for this project use.",
		"",
		"Pages made for this project (previews, reports, diagrams, dashboards) use these values. What a person",
		"names in a request wins for what it names; everything else comes from here. Edit `tokens.json` and",
		"`design-system.json` to change it: this file describes them.",
		"",
		...(from.length > 0 ? ["Read from:", "", ...from.map((file) => `- \`${file}\``), ""] : []),
		...table("Colours, light theme", tokens.themes?.light),
		...(tokens.themes?.dark
			? table("Colours, dark theme (in place of the light ones)", tokens.themes.dark)
			: tokens.themes?.light
				? ["## Colours, dark theme", "", "None given: pages make one from the light colours.", ""]
				: []),
		...(fonts.length > 0
			? [
					"## Fonts",
					"",
					"Named by family, then the fallbacks. A page takes a face only from the bundled kit; a family the kit does not have uses its fallbacks.",
					"",
					...fonts.map(([role, stack]) => `- ${role}: ${stack.join(", ")}`),
					"",
				]
			: []),
		...table("Type sizes", tokens.type),
		...table("Spacing", tokens.spacing),
		...table("Corner radius", tokens.radius),
		...table("Shadows", tokens.shadow),
		...(components.length > 0
			? [
					"## Components",
					"",
					...components.map(
						(component) =>
							`- ${component.name}${component.file ? `: \`${component.file}\`` : ""}${component.notes ? `: ${component.notes}` : ""}`,
					),
					"",
				]
			: []),
		...(manifest.logo ? ["## Logo", "", `\`${manifest.logo}\``, ""] : []),
		...(disagreements.length > 0
			? [
					"## Where the code disagrees",
					"",
					"These values are defined differently in more than one file. The first file read was kept.",
					"",
					"| Token | Kept | Not used |",
					"| --- | --- | --- |",
					...disagreements.map(
						({ name, kept, other }) =>
							`| ${name} | \`${kept.value}\` (${kept.file}) | \`${other.value}\` (${other.file}) |`,
					),
					"",
				]
			: []),
	]

	return lines.join("\n")
}

/**
 * The folder's files, by name, for `system`: `design-system.json` (with the
 * format's version), `tokens.json` (empty groups left out) and `README.md`.
 */
export function designSystemFiles(
	system: DesignSystem,
	disagreements: readonly Disagreement[] = [],
): Record<string, string> {
	const tokens = compactTokens(system.tokens)
	const manifest = { formatVersion: DESIGN_SYSTEM_FORMAT_VERSION, ...system.manifest }
	return {
		[DESIGN_SYSTEM_MANIFEST_FILE]: json(manifest),
		[DESIGN_SYSTEM_TOKENS_FILE]: json(tokens),
		[DESIGN_SYSTEM_README_FILE]: designSystemReadme({ manifest, tokens }, disagreements),
	}
}

/**
 * Writes `system` into `dir`, each file atomically, and `assets` (a path in
 * the folder, such as `assets/logo.svg`, to its bytes). Files the folder had
 * that are not written here are left as they are.
 */
export function writeDesignSystemFolder(
	dir: string,
	system: DesignSystem,
	assets: Record<string, Uint8Array> = {},
	disagreements: readonly Disagreement[] = [],
): string[] {
	const written: string[] = []

	for (const [relative, bytes] of Object.entries(assets)) {
		const file = path.join(dir, ...relative.split("/"))
		writeFileAtomic(file, bytes)
		written.push(file)
	}

	for (const [name, text] of Object.entries(designSystemFiles(system, disagreements))) {
		const file = path.join(dir, name)
		writeFileAtomic(file, text)
		written.push(file)
	}

	return written
}

/** Writes `data` to `file` through a temporary file and a rename, making its folder first. */
function writeFileAtomic(file: string, data: string | Uint8Array): void {
	mustNotLeadOut(file)
	fs.mkdirSync(path.dirname(file), { recursive: true })
	const temp = `${file}.${process.pid}.${Date.now()}.tmp`
	fs.writeFileSync(temp, data)
	try {
		fs.renameSync(temp, file)
	} catch (error) {
		fs.rmSync(temp, { force: true })
		throw error
	}
}
