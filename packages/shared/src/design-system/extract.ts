import * as fs from "../utils/guarded-fs.ts"
import * as path from "path"

import ignore, { type Ignore } from "ignore"

import type { DesignSystem, DesignSystemComponent } from "./types"

import { TokenCollector, type Disagreement } from "./collect"
import { readThemeVariables } from "./cssVariables"
import { compactTokens, hasTokens } from "./format"
import { readJsObjects, type JsValue } from "./jsObject"
import { readProjectText } from "../agent/core/project-files.ts"

/**
 * The design system a codebase defines (AR-10, #1101), read from its
 * Tailwind config, CSS variables and theme files with the exact values they
 * write: the lookup's third level, and what "Build a design system from this
 * codebase" writes into `.nexgile/design-system/`. Nothing is run and nothing
 * is fetched: the files are read as text, within a bounded walk.
 */

/**
 * Folders never looked in: dependencies, builds, caches and version control. What the project's `.gitignore` files
 * leave out is not looked in either (`gitignoreOf`): a .NET solution that was built once has thousands of files in
 * `artifacts/`, and they would use up the walk's entries before it comes to `src/`.
 */
const SKIPPED_DIRS = new Set([
	"node_modules",
	"bower_components",
	"jspm_packages",
	"vendor",
	"dist",
	"build",
	"out",
	"target",
	"bin",
	"obj",
	"coverage",
	"storybook-static",
	"__pycache__",
	"venv",
	"Pods",
	"DerivedData",
	"agent_generated",
])

const TAILWIND_CONFIG = /^tailwind\.config\.(?:c|m)?(?:js|ts)$/i
const STYLESHEET = /\.(?:css|scss|pcss|postcss)$/i
const NOT_A_THEME_STYLESHEET = /\.(?:module|min)\.(?:css|scss)$/i
const THEME_FILE =
	/^(?:theme|themes|tokens|design-tokens|colors|colours|palette)\.(?:c|m)?(?:js|ts|json)$|\.tokens\.json$/i
const LOGO = /^(?:logo|logomark|logotype|wordmark|brand)(?:[-_.][\w-]+)?\.(svg|png|webp|jpe?g)$/i
const COMPONENT_FILE = /^([A-Za-z][\w-]*)\.(?:tsx|jsx|vue|svelte|astro)$/
const NOT_A_COMPONENT = /\.(?:test|spec|stories|story)\.|^index\./i

export interface ExtractLimits {
	/** How deep the walk goes below the root. */
	maxDepth: number
	/** How many folder entries it looks at in all. */
	maxEntries: number
	/** How many files of each kind it reads. */
	maxFiles: number
	/** The largest file it reads. */
	maxFileBytes: number
	/** How many components it lists. */
	maxComponents: number
}

/** The command's limits: generous, as it runs once at the person's request. */
export const BUILD_LIMITS: ExtractLimits = {
	maxDepth: 6,
	maxEntries: 20_000,
	maxFiles: 40,
	maxFileBytes: 512 * 1024,
	maxComponents: 60,
}

/** The lookup's limits: it runs as a prompt is built, so it stays small. */
export const LOOKUP_LIMITS: ExtractLimits = {
	maxDepth: 4,
	maxEntries: 3_000,
	maxFiles: 12,
	maxFileBytes: 256 * 1024,
	maxComponents: 30,
}

export interface ExtractOptions {
	limits?: ExtractLimits
	/** Whether a file may be read (the task's `.nexgileignore`). Every file, when absent. */
	allows?: (absolutePath: string) => boolean
}

export interface ExtractedDesignSystem {
	/**
	 * The design system: `builtFrom`, each component's `file` and `logo` are
	 * relative to the root, with forward slashes.
	 */
	system: DesignSystem
	/** The logo file, absolute. */
	logoFile?: string
	/** The values two files define differently: the first file read was kept. */
	disagreements: Disagreement[]
	/** The file each token was read from, relative to the root (`TokenCollector.sources`). */
	sources: Record<string, string>
}

interface Found {
	tailwind: string[]
	stylesheets: string[]
	themes: string[]
	logos: string[]
	componentDirs: string[]
	packageJson?: string
}

const toPosix = (file: string) => file.split(path.sep).join("/")

/** Shallower first, then by path: the project's own top-level files before a package's deep in it. */
const byDepthThenPath = (root: string) => (a: string, b: string) => {
	const ra = toPosix(path.relative(root, a))
	const rb = toPosix(path.relative(root, b))
	const da = ra.split("/").length
	const db = rb.split("/").length
	return da !== db ? da - db : ra < rb ? -1 : ra > rb ? 1 : 0
}

/** The patterns of a folder's own `.gitignore`, and the folder they are relative to. */
interface FolderIgnores {
	dir: string
	patterns: Ignore
}

function gitignoreOf(dir: string, maxBytes: number): FolderIgnores | undefined {
	const text = readText(path.join(dir, ".gitignore"), maxBytes)

	return text === undefined ? undefined : { dir, patterns: ignore().add(text) }
}

/** Whether Git leaves a folder out. The `.gitignore` nearest to it that says something about it decides. */
function isIgnoredFolder(folder: string, ignores: readonly FolderIgnores[]): boolean {
	for (let i = ignores.length - 1; i >= 0; i--) {
		const said = ignores[i]!.patterns.test(`${toPosix(path.relative(ignores[i]!.dir, folder))}/`)

		if (said.ignored || said.unignored) return said.ignored
	}

	return false
}

/** The files of each kind under `root`, breadth first, within the limits. */
function findFiles(root: string, limits: ExtractLimits, allows: (file: string) => boolean): Found {
	const found: Found = { tailwind: [], stylesheets: [], themes: [], logos: [], componentDirs: [] }
	let queue: { dir: string; depth: number; ignores: readonly FolderIgnores[] }[] = [{ dir: root, depth: 0, ignores: [] }]
	let seen = 0

	while (queue.length > 0 && seen < limits.maxEntries) {
		const next: typeof queue = []

		for (const { dir, depth, ignores: above } of queue) {
			let entries: import("fs").Dirent[]

			try {
				entries = fs.readdirSync(dir, { withFileTypes: true })
			} catch {
				continue
			}

			entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

			const own = entries.some((entry) => entry.name === ".gitignore" && entry.isFile())
				? gitignoreOf(dir, limits.maxFileBytes)
				: undefined
			const ignores = own ? [...above, own] : above

			for (const entry of entries) {
				if (++seen > limits.maxEntries) break

				const full = path.join(dir, entry.name)

				if (entry.isDirectory()) {
					if (entry.name.startsWith(".") || SKIPPED_DIRS.has(entry.name)) continue

					if (isIgnoredFolder(full, ignores)) continue

					if (entry.name === "components") found.componentDirs.push(full)

					if (depth + 1 <= limits.maxDepth) next.push({ dir: full, depth: depth + 1, ignores })

					continue
				}

				if (!entry.isFile() || !allows(full)) continue

				const name = entry.name

				if (depth === 0 && name === "package.json") found.packageJson = full
				else if (TAILWIND_CONFIG.test(name)) found.tailwind.push(full)
				else if (STYLESHEET.test(name) && !NOT_A_THEME_STYLESHEET.test(name)) found.stylesheets.push(full)
				else if (THEME_FILE.test(name)) found.themes.push(full)
				else if (LOGO.test(name)) found.logos.push(full)
			}
		}

		queue = next
	}

	const order = byDepthThenPath(root)

	return {
		...found,
		tailwind: found.tailwind.sort(order).slice(0, limits.maxFiles),
		themes: found.themes.sort(order).slice(0, limits.maxFiles),
		stylesheets: found.stylesheets.sort(order),
		logos: found.logos.sort(order),
		componentDirs: found.componentDirs.sort(order),
	}
}

function readText(file: string, maxBytes: number): string | undefined {
	try {
		const stat = fs.statSync(file)

		if (!stat.isFile() || stat.size > maxBytes) return undefined

		return readProjectText(file)
	} catch {
		return undefined
	}
}

/** A Tailwind config's `theme` object (with its `extend`), from its export. */
function tailwindTheme(text: string): JsValue | undefined {
	const { exported, constants } = readJsObjects(text)
	const candidates = [...exported, ...[...constants.values()]]

	for (const candidate of candidates) {
		if (candidate && typeof candidate === "object" && !Array.isArray(candidate) && "theme" in candidate) {
			return candidate.theme
		}
	}

	return undefined
}

/** A theme or tokens file's values: its export, else its top-level objects. */
function themeValues(file: string, text: string): JsValue[] {
	if (/\.json$/i.test(file)) {
		try {
			return [JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as JsValue]
		} catch {
			return []
		}
	}

	const { exported, constants } = readJsObjects(text)
	return exported.length > 0 ? exported : [...constants.values()]
}

/** `date-picker` → `DatePicker`. */
const componentName = (base: string) =>
	base
		.split(/[-_]/)
		.filter(Boolean)
		.map((part) => part[0]!.toUpperCase() + part.slice(1))
		.join("")

/** A component's file in the folder that carries its name: `Button/Button.tsx`, else `Button/index.tsx`. */
function fileOfFolder(folder: string, name: string): string | undefined {
	let files: string[]

	try {
		files = fs
			.readdirSync(folder, { withFileTypes: true })
			.filter((entry) => entry.isFile() && COMPONENT_FILE.test(entry.name))
			.map((entry) => entry.name)
			.sort()
	} catch {
		return undefined
	}

	const file =
		files.find((entry) => componentName(COMPONENT_FILE.exec(entry)![1]!) === name) ??
		files.find((entry) => /^index\./i.test(entry))

	return file && path.join(folder, file)
}

/**
 * The components in the project's `components` folders, and their `ui` folders, by name: the files in them,
 * then the folders that hold one component each.
 */
function findComponents(
	root: string,
	dirs: string[],
	limit: number,
	allows: (file: string) => boolean,
): DesignSystemComponent[] {
	const components: DesignSystemComponent[] = []
	const names = new Set<string>()
	const look = [...dirs]
	const folders: string[] = []
	const add = (name: string, file: string) => {
		if (names.has(name) || !allows(file)) return

		names.add(name)
		components.push({ name, file: toPosix(path.relative(root, file)) })
	}

	for (let i = 0; i < look.length && components.length < limit; i++) {
		let entries: import("fs").Dirent[]

		try {
			entries = fs.readdirSync(look[i]!, { withFileTypes: true })
		} catch {
			continue
		}

		entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

		for (const entry of entries) {
			if (components.length >= limit) break

			const full = path.join(look[i]!, entry.name)

			if (entry.isDirectory()) {
				if (entry.name === "ui" && i < dirs.length) look.push(full)
				else if (/^[A-Za-z]/.test(entry.name)) folders.push(full)
				continue
			}

			const match = COMPONENT_FILE.exec(entry.name)

			if (entry.isFile() && match && !NOT_A_COMPONENT.test(entry.name)) add(componentName(match[1]!), full)
		}
	}

	// A folder of a group of components (`components/forms/`) has no file of its name: at most a few are opened in vain
	for (const folder of folders.slice(0, limit * 4)) {
		if (components.length >= limit) break

		const name = componentName(path.basename(folder))
		const file = names.has(name) ? undefined : fileOfFolder(folder, name)

		if (file) add(name, file)
	}

	return components
}

/** The project's name: its `package.json`'s, else its folder's. */
function projectName(root: string, packageJson: string | undefined): string {
	if (packageJson) {
		const text = readText(packageJson, 512 * 1024)

		try {
			const name = text ? (JSON.parse(text) as { name?: unknown }).name : undefined

			if (typeof name === "string" && name.trim()) return name.trim()
		} catch {
			// Not JSON: the folder's name.
		}
	}

	return path.basename(root)
}

/**
 * The design system the code under `root` defines, or undefined when it
 * defines no token the readers find.
 */
export function extractDesignSystem(
	root: string,
	options: ExtractOptions = {},
): ExtractedDesignSystem | undefined {
	const limits = options.limits ?? LOOKUP_LIMITS
	const allows = options.allows ?? (() => true)
	const found = findFiles(root, limits, allows)
	const relative = (file: string) => toPosix(path.relative(root, file))

	// Every stylesheet's theme variables first: a Tailwind config's `hsl(var(--primary))` is read with them.
	const sheets: { file: string; variables: ReturnType<typeof readThemeVariables> }[] = []
	const variables = { light: new Map<string, string>(), dark: new Map<string, string>() }

	// Read in order until enough of them set variables; most of a big project's stylesheets set none.
	for (const file of found.stylesheets.slice(0, limits.maxFiles * 4)) {
		if (sheets.length >= limits.maxFiles) break

		const text = readText(file, limits.maxFileBytes)

		if (text === undefined || (!text.includes("--") && !text.includes("$"))) continue

		const read = readThemeVariables(text, /\.scss$/i.test(file))

		if (read.light.size === 0 && read.dark.size === 0) continue

		sheets.push({ file, variables: read })

		for (const theme of ["light", "dark"] as const) {
			for (const [name, value] of read[theme]) if (!variables[theme].has(name)) variables[theme].set(name, value)
		}
	}

	const collector = new TokenCollector(variables)

	for (const file of found.tailwind) {
		const text = readText(file, limits.maxFileBytes)
		const theme = text === undefined ? undefined : tailwindTheme(text)

		if (theme !== undefined) collector.addObject(theme, relative(file))
	}

	for (const { file, variables: own } of sheets) collector.addVariables(own, relative(file))

	for (const file of found.themes) {
		const text = readText(file, limits.maxFileBytes)

		if (text === undefined) continue

		for (const value of themeValues(file, text)) collector.addObject(value, relative(file))
	}

	const tokens = compactTokens(collector.tokens)

	if (!hasTokens(tokens)) return undefined

	// The logo: an SVG before a picture, the shallowest first.
	const logoFile = [...found.logos].sort((a, b) => Number(!/\.svg$/i.test(a)) - Number(!/\.svg$/i.test(b)))[0]
	const components = findComponents(root, found.componentDirs, limits.maxComponents, allows)

	return {
		system: {
			manifest: {
				name: projectName(root, found.packageJson),
				source: "codebase",
				builtFrom: collector.files,
				...(logoFile && { logo: relative(logoFile) }),
				...(components.length > 0 && { components }),
			},
			tokens,
		},
		...(logoFile && { logoFile }),
		disagreements: collector.disagreements,
		sources: collector.sources(),
	}
}
