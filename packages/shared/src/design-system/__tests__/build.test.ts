import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import * as fs from "fs/promises"
import * as os from "os"
import * as path from "path"

import { buildDesignSystemFromCodebase } from "../build"
import { readDesignSystemFolder } from "../format"

import { TAILWIND_FIXTURE, writeFixture } from "./fixtures"

/**
 * "Build a design system from this codebase" (AR-10, #1101) on a fixture
 * with a Tailwind config and CSS variables: `.nexgile/design-system/` holds
 * the code's exact values for both themes, its fonts, spacing, corner radius,
 * components and logo, in the documented format.
 */

let root: string
const dir = () => path.join(root, ".nexgile", "design-system")
const readJson = async (name: string) => JSON.parse(await fs.readFile(path.join(dir(), name), "utf8"))

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "ds-build-"))
})

afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true })
})

describe("buildDesignSystemFromCodebase", () => {
	it("writes tokens.json, design-system.json, README.md and the logo with the code's exact values", async () => {
		await writeFixture(root, TAILWIND_FIXTURE)

		const outcome = await buildDesignSystemFromCodebase(root)

		expect(outcome).toMatchObject({
			kind: "written",
			dir: dir(),
			builtFrom: ["tailwind.config.ts", "src/styles/globals.css"],
		})
		expect((await fs.readdir(dir())).sort()).toEqual(["README.md", "assets", "design-system.json", "tokens.json"])

		const tokens = await readJson("tokens.json")
		expect(tokens.themes.light.primary).toBe("#0F766E")
		expect(tokens.themes.light.background).toBe("hsl(0 0% 100%)")
		expect(tokens.themes.dark.background).toBe("hsl(222.2 84% 4.9%)")
		expect(tokens.fonts).toEqual({
			sans: ["Inter"],
			mono: ["JetBrains Mono", "monospace"],
			heading: ["Fraunces", "Georgia", "serif"],
		})
		expect(tokens.spacing).toEqual({ "18": "4.5rem" })
		expect(tokens.radius).toEqual({ lg: "0.5rem", md: "calc(0.5rem - 2px)", base: "0.5rem" })
		// Groups the code does not define are left out, never written empty.
		expect(Object.keys(tokens).sort()).toEqual(["fonts", "radius", "spacing", "themes"])

		expect(await readJson("design-system.json")).toEqual({
			formatVersion: 1,
			name: "acme-web",
			source: "codebase",
			builtFrom: ["tailwind.config.ts", "src/styles/globals.css"],
			components: [
				{ name: "Card", file: "src/components/Card.tsx" },
				{ name: "DatePicker", file: "src/components/date-picker.vue" },
				{ name: "Button", file: "src/components/ui/button.tsx" },
			],
			logo: "assets/logo.svg",
		})
		expect(String(await fs.readFile(path.join(dir(), "assets", "logo.svg"), "utf8"))).toBe(
			TAILWIND_FIXTURE["public/logo.svg"]!,
		)

		const readme = await fs.readFile(path.join(dir(), "README.md"), "utf8")
		expect(readme).toContain("# acme-web: design system")
		expect(readme).toContain("| primary | `#0F766E` |")
		expect(readme).toContain("- heading: Fraunces, Georgia, serif")
		expect(readme).toContain("`assets/logo.svg`")

		// What it wrote is a design system the lookup reads.
		const read = await readDesignSystemFolder(dir())
		expect(read.kind).toBe("found")
	})

	it("writes nothing for a codebase that defines no tokens", async () => {
		await writeFixture(root, { "index.js": "console.log('hi')\n" })

		expect(await buildDesignSystemFromCodebase(root)).toEqual({ kind: "nothing" })
		await expect(fs.stat(path.join(root, ".nexgile"))).rejects.toThrow()
	})

	it("lists the values two theme files disagree on in README.md, keeping the first", async () => {
		await writeFixture(root, {
			"tailwind.config.js": "module.exports = { theme: { colors: { primary: '#0F766E' } } }\n",
			"packages/admin/tailwind.config.js": "module.exports = { theme: { colors: { primary: '#2563EB' } } }\n",
		})

		const outcome = await buildDesignSystemFromCodebase(root)

		expect(outcome.kind === "written" && outcome.disagreements).toHaveLength(1)
		expect((await readJson("tokens.json")).themes.light.primary).toBe("#0F766E")
		expect(await fs.readFile(path.join(dir(), "README.md"), "utf8")).toContain(
			"| primary | `#0F766E` (tailwind.config.js) | `#2563EB` (packages/admin/tailwind.config.js) |",
		)
	})
})
