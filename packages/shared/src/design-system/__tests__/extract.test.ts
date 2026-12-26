import { describe, it, expect, beforeEach, afterEach } from "bun:test"
import * as fs from "fs/promises"
import * as os from "os"
import * as path from "path"

import { extractDesignSystem } from "../extract"
import { readThemeVariables } from "../cssVariables"
import { readJsObjects } from "../jsObject"

import { TAILWIND_FIXTURE, writeFixture } from "./fixtures"

/**
 * The tokens a codebase defines, read from its Tailwind config, CSS variables
 * and theme files with the exact values they write (AR-10, #1101): what the
 * lookup's third level reads and what "Build a design system from this
 * codebase" writes. Nothing of the project is run.
 */

let root: string

const write = (files: Record<string, string>) => writeFixture(root, files)

beforeEach(async () => {
	root = await fs.mkdtemp(path.join(os.tmpdir(), "ds-extract-"))
})

afterEach(async () => {
	await fs.rm(root, { recursive: true, force: true })
})

describe("extractDesignSystem", () => {
	it("reads a Tailwind config and its CSS variables with their exact values, in both themes", async () => {
		await write(TAILWIND_FIXTURE)

		const found = await extractDesignSystem(root)

		expect(found?.system.tokens).toEqual({
			themes: {
				light: {
					primary: "#0F766E",
					"primary-foreground": "hsl(210 40% 98%)",
					background: "hsl(0 0% 100%)",
					accent: "rgb(15 118 110)",
					sand: "#F5F0E6",
				},
				dark: {
					"primary-foreground": "hsl(222.2 47.4% 11.2%)",
					background: "hsl(222.2 84% 4.9%)",
				},
			},
			fonts: {
				sans: ["Inter"],
				mono: ["JetBrains Mono", "monospace"],
				heading: ["Fraunces", "Georgia", "serif"],
			},
			spacing: { "18": "4.5rem" },
			radius: { lg: "0.5rem", md: "calc(0.5rem - 2px)", base: "0.5rem" },
		})
		expect(found?.system.manifest).toEqual({
			name: "acme-web",
			source: "codebase",
			builtFrom: ["tailwind.config.ts", "src/styles/globals.css"],
			logo: "public/logo.svg",
			components: [
				{ name: "Card", file: "src/components/Card.tsx" },
				{ name: "DatePicker", file: "src/components/date-picker.vue" },
				{ name: "Button", file: "src/components/ui/button.tsx" },
			],
		})
		expect(found?.logoFile).toBe(path.join(root, "public", "logo.svg"))
		expect(found?.disagreements).toEqual([])
	})

	// The theme of a styled-components shop: weights under `fonts`, one folder for each component
	it("takes no weight for a font family, and finds a component in the folder of its name", async () => {
		await write({
			"src/styles/Theme.ts":
				'const Theme = {\n\tcolors: { blue: "#5262A8" },\n\tfonts: { bold: "800", regular: "500", big: "1.5rem", brand: "3270 Mono, monospace" },\n}\nexport default Theme\n',
			"src/components/Field.tsx": "export const Field = 1",
			"src/components/Button/Button.tsx": "export default 1",
			"src/components/Button/Button.test.tsx": "",
			"src/components/Button/index.ts": "",
			"src/components/date-picker/DatePicker.vue": "",
			"src/components/Select/index.tsx": "",
			"src/components/forms/Checkbox.tsx": "",
			"src/components/__mocks__/index.tsx": "",
		})

		const found = await extractDesignSystem(root)

		expect(found?.system.tokens).toEqual({
			themes: { light: { blue: "#5262A8" } },
			fonts: { brand: ["3270 Mono", "monospace"] },
		})
		expect(found?.system.manifest.components).toEqual([
			{ name: "Field", file: "src/components/Field.tsx" },
			{ name: "Button", file: "src/components/Button/Button.tsx" },
			{ name: "Select", file: "src/components/Select/index.tsx" },
			{ name: "DatePicker", file: "src/components/date-picker/DatePicker.vue" },
		])
	})

	it("reads Tailwind 4's @theme block and a dark media query", async () => {
		await write({
			"app.css": `@import "tailwindcss";
@theme {
	--color-primary: oklch(0.6 0.1 180);
	--color-*: initial;
	--font-display: "Satoshi", sans-serif;
	--font-weight-bold: 700;
	--text-sm: 0.875rem;
	--text-sm--line-height: 1.25rem;
	--spacing: 0.25rem;
	--radius-md: 0.375rem;
	--shadow-card: 0 1px 2px rgb(0 0 0 / 0.1);
}
@media (prefers-color-scheme: dark) {
	:root { --color-primary: oklch(0.8 0.1 180); }
}
`,
		})

		const found = await extractDesignSystem(root)

		expect(found?.system.tokens).toEqual({
			themes: { light: { primary: "oklch(0.6 0.1 180)" }, dark: { primary: "oklch(0.8 0.1 180)" } },
			fonts: { display: ["Satoshi", "sans-serif"] },
			type: { sm: "0.875rem" },
			spacing: { base: "0.25rem" },
			radius: { md: "0.375rem" },
			shadow: { card: "0 1px 2px rgb(0 0 0 / 0.1)" },
		})
	})

	// #1233: a stylesheet's `--gap` is the codebase's spacing, as the Look and feel section reads it.
	it("reads --gap and --padding-* as spacing, by their own names", async () => {
		await write({
			"src/site.css": `:root {
	--bg: #fbf8f3;
	--accent: #a3471c;
	--gap: 12px;
	--gap-lg: 24px;
	--padding-card: 1rem;
	--padding-top: auto;
}
`,
		})

		const found = await extractDesignSystem(root)

		expect(found?.system.tokens.spacing).toEqual({ gap: "12px", "gap-lg": "24px", "padding-card": "1rem" })
	})

	it("reads a theme file and a tokens file, and SCSS variables", async () => {
		await write({
			"src/theme.ts": `import { createTheme } from "@mui/material/styles"
export const theme = createTheme({
	palette: { primary: { main: "#1D4ED8", contrastText: "#fff" }, mode: "light" },
	typography: { fontFamily: "Roboto, Arial, sans-serif" },
	shape: { borderRadius: 8 },
})
`,
			"design/tokens.json": JSON.stringify({
				color: { brand: { $value: "#7C3AED", $type: "color" } },
				font: { family: { body: { $value: "Source Sans 3" } } },
			}),
			"src/_variables.scss": "$ink: #111827;\n$link: $ink;\n.a { $local: #000; }\n",
		})

		const found = await extractDesignSystem(root)

		expect(found?.system.tokens.themes?.light).toEqual({
			ink: "#111827",
			link: "#111827",
			primary: "#1D4ED8",
			"primary-contrastText": "#fff",
			brand: "#7C3AED",
		})
		// Both files name a body font: the first file read (shallowest, then by path) is kept, the other is a disagreement.
		expect(found?.system.tokens.fonts).toEqual({ body: ["Source Sans 3"] })
		expect(found?.system.tokens.radius).toEqual({ base: "8px" })
		expect(found?.disagreements).toEqual([
			{
				group: "fonts",
				name: "body",
				kept: { value: "Source Sans 3", file: "design/tokens.json" },
				other: { value: "Roboto, Arial, sans-serif", file: "src/theme.ts" },
			},
		])
	})

	it("keeps the first of two theme files that disagree, the shallower one, and says so", async () => {
		await write({
			"tailwind.config.js": "module.exports = { theme: { colors: { primary: '#0F766E' } } }\n",
			"apps/admin/tailwind.config.js":
				"module.exports = { theme: { colors: { primary: '#2563EB', admin: '#000' } } }\n",
		})

		const found = await extractDesignSystem(root)

		expect(found?.system.tokens.themes?.light).toEqual({ primary: "#0F766E", admin: "#000" })
		expect(found?.disagreements).toEqual([
			{
				group: "colour",
				name: "primary",
				kept: { value: "#0F766E", file: "tailwind.config.js" },
				other: { value: "#2563EB", file: "apps/admin/tailwind.config.js" },
			},
		])
	})

	// #1188: the Tailwind config writes a colour in capitals and the stylesheet in lower case.
	it("sees the same colour written in another letter case, or with other spacing, as no disagreement", async () => {
		await write({
			"tailwind.config.js":
				"module.exports = { theme: { colors: { primary: '#0F766E', ink: '#13201E', shade: 'rgba(15, 118, 110, 0.12)' }, fontFamily: { sans: ['Source Sans 3', 'sans-serif'] } } }\n",
			"src/styles/tokens.css":
				":root {\n  --color-primary: #0f766e;\n  --color-ink: #13201e;\n  --color-shade: RGBA(15,118,110,0.12);\n  --font-sans: 'source sans 3',sans-serif;\n  --color-danger: #B42318;\n}\n",
		})

		const found = await extractDesignSystem(root)

		expect(found?.system.tokens.themes?.light).toMatchObject({
			primary: "#0F766E",
			ink: "#13201E",
			danger: "#B42318",
		})
		expect(found?.disagreements).toEqual([])
	})

	it("still lists a colour two files really give different values", async () => {
		await write({
			"tailwind.config.js": "module.exports = { theme: { colors: { primary: '#0F766E' } } }\n",
			"src/styles/tokens.css": ":root {\n  --color-primary: #115e59;\n}\n",
		})

		const found = await extractDesignSystem(root)

		expect(found?.disagreements).toEqual([
			{
				group: "colour",
				name: "primary",
				kept: { value: "#0F766E", file: "tailwind.config.js" },
				other: { value: "#115e59", file: "src/styles/tokens.css" },
			},
		])
	})

	it("finds nothing in a project with no tokens, and never reads dependencies or a file .nexgileignore keeps out", async () => {
		await write({
			"index.js": "console.log(1)\n",
			"node_modules/ui/tailwind.config.js": "module.exports = { theme: { colors: { primary: '#FF0000' } } }\n",
			"private/theme.json": JSON.stringify({ colors: { primary: "#FF0000" } }),
		})

		const found = await extractDesignSystem(root, {
			allows: (file) => !file.includes(`${path.sep}private${path.sep}`),
		})

		expect(found).toBeUndefined()
	})

	it("looks past what a build leaves behind: folders the .gitignore files name, bin and obj", async () => {
		// A .NET solution built once with the artifacts layout, as dotnet/eShop has it
		const built: Record<string, string> = {}

		for (let i = 0; i < 40; i++)
			for (let j = 0; j < 40; j++) built[`artifacts/obj/Service${i}/File${j}.css`] = ":root { --primary: #FF0000; }\n"
		for (let j = 0; j < 1500; j++) built[`src/Web/obj/file${j}.css`] = ":root { --primary: #00FF00; }\n"

		await write({
			...built,
			".gitignore": "# Build results\n[Aa]rtifacts/\n",
			"src/Web/wwwroot/css/app.css": ":root { --primary: #0F766E; }\n",
		})

		const found = extractDesignSystem(root)

		expect(found?.system.tokens.themes?.light).toEqual({ primary: "#0F766E" })
		expect(found?.system.manifest.builtFrom).toEqual(["src/Web/wwwroot/css/app.css"])
	})

	it("keeps to a .gitignore in a folder of the project, and to an exception from one above it", async () => {
		await write({
			".gitignore": "generated/\n",
			"brand/.gitignore": "!generated/\n",
			"brand/generated/brand.css": ":root { --primary: #0F766E; }\n",
			"site/generated/site.css": ":root { --accent: #FF0000; }\n",
			"site/.gitignore": "/old\n",
			"site/old/old.css": ":root { --border: #FF0000; }\n",
		})

		expect(extractDesignSystem(root)?.system.tokens.themes?.light).toEqual({ primary: "#0F766E" })
	})
})

describe("readJsObjects", () => {
	it("reads ESM, CommonJS and TypeScript config files without running them", () => {
		expect(readJsObjects(`module.exports = { a: "x", b: [1, 2], c: { d: true } }`).exported).toEqual([
			{ a: "x", b: [1, 2], c: { d: true } },
		])
		expect(readJsObjects(`export default defineConfig({ theme: { x: 'y' } })`).exported).toEqual([
			{ theme: { x: "y" } },
		])
		expect(readJsObjects(`const c: Config = { a: \`b\` } as const\nexport default c`).exported).toEqual([
			{ a: "b" },
		])
		expect(readJsObjects(`export default () => ({ a: "b" })`).exported).toEqual([{ a: "b" }])
	})

	it("leaves out what it cannot read: calls, expressions, functions and imports", () => {
		const { exported } = readJsObjects(`const colors = require("tailwindcss/colors")
export default {
	a: colors.teal,
	b: "x" + "y",
	c: (n) => n * 2,
	d() { return 1 },
	e: \`\${x}px\`,
	f: /re/g,
	g: "kept",
}`)

		expect(exported).toEqual([{ g: "kept" }])
	})
})

describe("readThemeVariables", () => {
	it("reads :root and .dark, and leaves a component's own variables out", () => {
		const read = readThemeVariables(
			`:root { --a: 1px; } .card { --b: red; } [data-theme="dark"] { --a: 2px; } :root:not(.dark) { --c: blue; }`,
		)

		expect([...read.light]).toEqual([
			["a", "1px"],
			["c", "blue"],
		])
		expect([...read.dark]).toEqual([["a", "2px"]])
	})
})
