import { afterEach, beforeEach, describe, expect, it } from "bun:test"
import * as fs from "fs/promises"
import * as os from "os"
import * as path from "path"

import { artifactThemeCss, artifactThemeFor, artifactThemeFromSystem, kitFontFor, kitFontStylesheets } from "../artifact-theme"
import { writeDesignSystemFolder } from "../format"
import { lookUpDesignSystem } from "../lookup"
import { coloursOutsideDesignSystem, colourKey, offSystemFinding } from "../off-system"
import { designSystemView } from "../settings-view"
import type { DesignSystemLookup } from "../types"
import { TAILWIND_FIXTURE, writeFixture } from "./fixtures"

/**
 * ART-32 (#265), OpenCode's half: the design system in force becomes an
 * artifact's theme (accent, paper, ink, kit fonts, radius), the render check
 * names colours outside it, and Settings lists every token with its file.
 */

let base: string
let config: string

beforeEach(async () => {
	base = await fs.mkdtemp(path.join(os.tmpdir(), "ds-theme-"))
	config = path.join(base, "config")
})

afterEach(async () => {
	await fs.rm(base, { recursive: true, force: true })
})

const lookupIn = (cwd: string) => lookUpDesignSystem({ cwd, configDir: config, machineDir: path.join(base, "machine") })

describe("artifact theme from the design system", () => {
	it("a Tailwind config's primary '#0f766e' is a new page's accent", async () => {
		const project = path.join(base, "project")
		await writeFixture(project, {
			"tailwind.config.js": "module.exports = { theme: { extend: { colors: { primary: '#0f766e' } } } }\n",
		})
		const lookup = lookupIn(project)
		expect(lookup.found?.level).toBe("code")
		// A page that shows the app uses the code's tokens; with no default, so does any other page.
		const theme = artifactThemeFor(lookup, { showsApp: true })!
		expect(theme.light.accent).toBe("#0f766e")
		expect(artifactThemeFor(lookup)!.light.accent).toBe("#0f766e")
		expect(artifactThemeCss(theme)).toContain("--accent: #0f766e;")
	})

	it("reads roles, fonts mapped to kit families, radius and the dark theme from the shadcn fixture", async () => {
		const project = path.join(base, "project")
		await writeFixture(project, TAILWIND_FIXTURE)
		const lookup = lookupIn(project)
		const theme = artifactThemeFor(lookup, { showsApp: true })!
		expect(theme.light.accent?.toLowerCase()).toBe("#0f766e")
		expect(theme.light.paper).toBeDefined()
		expect(theme.fonts.text?.stack[0]).toBe("Inter")
		// Inter is not in the kit: it stays first, and the kit's sans face stands in for it
		expect(theme.fonts.text?.kitFamily).toBe("IBM Plex Sans")
		expect(theme.fonts.text?.inKit).toBe(false)
		const css = artifactThemeCss(theme)
		expect(css).toContain(":root {")
		if (Object.keys(theme.dark).length > 0) {
			expect(css).toContain('@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {')
			expect(css).toContain(':root[data-theme="dark"] {')
		}
	})

	it("a page that does not show the app uses the person's default over the code's tokens", async () => {
		const project = path.join(base, "project")
		await writeFixture(project, { "tailwind.config.js": "module.exports = { theme: { colors: { primary: '#0f766e' } } }\n" })
		await writeDesignSystemFolder(path.join(config, "design-system"), {
			manifest: { name: "Mine" },
			tokens: { themes: { light: { brand: "#B45309" } } },
		})
		const lookup = lookupIn(project)
		expect(artifactThemeFor(lookup, { showsApp: true })!.light.accent).toBe("#0f766e")
		expect(artifactThemeFor(lookup)!.light.accent).toBe("#B45309")
	})

	it("saving as default and opening a folder without tokens uses the saved default", async () => {
		const tokened = path.join(base, "tokened")
		await writeFixture(tokened, { "tailwind.config.js": "module.exports = { theme: { colors: { primary: '#0f766e' } } }\n" })
		const found = lookupIn(tokened).found!
		await writeDesignSystemFolder(path.join(config, "design-system"), { ...found.system, manifest: { ...found.system.manifest, source: "person" } })

		const empty = path.join(base, "empty")
		await fs.mkdir(empty, { recursive: true })
		const lookup = lookupIn(empty)
		expect(lookup.found?.level).toBe("user")
		expect(artifactThemeFor(lookup)!.light.accent).toBe("#0f766e")
	})

	it("maps a family the kit lacks to the kit family of its kind, keeping it first", () => {
		expect(kitFontFor(["Acme Grotesk", "sans-serif"])).toEqual({ stack: ["Acme Grotesk", "sans-serif"], kitFamily: "IBM Plex Sans", inKit: false })
		expect(kitFontFor(["Brand Serif", "Georgia", "serif"], "heading").kitFamily).toBe("Literata")
		expect(kitFontFor(["Menlo", "monospace"], "mono").kitFamily).toBe("IBM Plex Mono")
		expect(kitFontFor(["fraunces", "serif"])).toMatchObject({ kitFamily: "Fraunces", inKit: true })
		const theme = artifactThemeFromSystem(
			{ manifest: {}, tokens: { fonts: { heading: ["Brand Serif", "serif"], sans: ["Inter"] } } },
			"project",
		)
		expect(artifactThemeCss(theme)).toContain('--font-display: "Brand Serif", Literata, serif;')
		expect(kitFontStylesheets(theme)).toEqual(["kit:fonts/literata.css", "kit:fonts/ibm-plex-sans.css"])
		// Every family the kit lists is matched as its own, with its stylesheet
		expect(kitFontFor(["Work Sans"])).toMatchObject({ kitFamily: "Work Sans", inKit: true })
		expect(kitFontFor(["Source Serif 4"])).toMatchObject({ kitFamily: "Source Serif 4", inKit: true })
		expect(kitFontFor(["JetBrains Mono"], "mono")).toMatchObject({ kitFamily: "JetBrains Mono", inKit: true })
	})
})

describe("colours outside the design system", () => {
	const lookup: DesignSystemLookup = {
		found: {
			level: "project",
			dir: "/p/.nexgile/design-system",
			system: { manifest: {}, tokens: { themes: { light: { primary: "#0F766E", accent: "hsl(38 92% 50%)" }, dark: { primary: "#5EEAD4" } } } },
		},
		problems: [],
	}

	it("sees one colour in any spelling, and allows greys", () => {
		expect(colourKey("#0f766e")).toBe(colourKey("#0F766E"))
		expect(colourKey("rgb(15, 118, 110)")).toBe("15,118,110")
		expect(colourKey("rgb(15 118 110 / 50%)")).toBe("15,118,110")
		const html = `<style>a{color:#0f766e} b{color:rgb(15 118 110)} c{color:#5eead4} d{color:#fff;background:#111} e{color:hsl(38, 92%, 50%)}</style>`
		expect(coloursOutsideDesignSystem(html, lookup)).toEqual([])
	})

	it("reports a literal colour the system lacks, most used first", () => {
		const html = `<style>.hero{background:#7c3aed;color:#7C3AED} .x{color:#2563eb} .y{color:var(--accent)}</style>`
		const off = coloursOutsideDesignSystem(html, lookup)
		expect(off).toEqual([
			{ value: "#7c3aed", count: 2 },
			{ value: "#2563eb", count: 1 },
		])
		expect(offSystemFinding(off)).toContain("outside the design system in force: #7c3aed, #2563eb")
	})

	it("reports nothing when no design system is in force", () => {
		expect(coloursOutsideDesignSystem("<p style='color:#7c3aed'>", { problems: [] })).toEqual([])
	})
})

describe("the Settings view", () => {
	it("lists the source file of each token the code defines", async () => {
		const project = path.join(base, "project")
		await writeFixture(project, TAILWIND_FIXTURE)
		const view = designSystemView(lookupIn(project), { folder: project, userDir: path.join(config, "design-system"), hasUserDefault: false, machineDir: "/etc/nexgile/design-system" })
		const primary = view.found!.colours.find((token) => token.name === "primary")!
		expect(primary.source).toBe("tailwind.config.ts")
		expect(view.found!.fonts.find((font) => font.name === "heading")?.source).toBe("src/styles/globals.css")
		expect(view.found!.groups.find((group) => group.group === "radius")?.tokens.find((token) => token.name === "base")?.source).toBe(
			"src/styles/globals.css",
		)
		expect(view.found!.files).toEqual(["tailwind.config.ts", "src/styles/globals.css"])
		expect(view.found!.fonts.find((font) => font.name === "sans")?.source).toBe("tailwind.config.ts")
		for (const token of [...view.found!.colours, ...view.found!.fonts, ...view.found!.groups.flatMap((group) => group.tokens)]) {
			expect(token.source).not.toBe("")
		}
	})

	it("names the design system's tokens.json for a folder's tokens", async () => {
		const dir = path.join(config, "design-system")
		await writeDesignSystemFolder(dir, { manifest: {}, tokens: { themes: { light: { brand: "#B45309" } } } })
		const empty = path.join(base, "empty")
		await fs.mkdir(empty, { recursive: true })
		const view = designSystemView(lookupIn(empty), { userDir: dir, hasUserDefault: true, machineDir: "/m" })
		expect(view.found!.level).toBe("user")
		expect(view.found!.colours[0]).toEqual({ name: "brand", value: "#B45309", source: path.join(dir, "tokens.json") })
		// The theme artifacts are drawn with travels with the view (a deck's default theme)
		expect(view.artifactTheme?.light.accent).toBe("#B45309")
		expect(view.appArtifactTheme?.light.accent).toBe("#B45309")
	})
})
