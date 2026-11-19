import * as fs from "fs/promises"
import * as path from "path"

/** Writes `files` (paths with forward slashes, relative to `root`) into `root`. */
export async function writeFixture(root: string, files: Record<string, string>): Promise<void> {
	for (const [name, text] of Object.entries(files)) {
		const file = path.join(root, ...name.split("/"))
		await fs.mkdir(path.dirname(file), { recursive: true })
		await fs.writeFile(file, text, "utf8")
	}
}

/** A shadcn-style project: a Tailwind config that reads CSS variables, both themes, a logo and components. */
export const TAILWIND_FIXTURE: Record<string, string> = {
	"package.json": JSON.stringify({ name: "acme-web" }),
	"tailwind.config.ts": `import type { Config } from "tailwindcss"
import defaultTheme from "tailwindcss/defaultTheme"

// The brand's own colours.
const brand = {
	teal: "#0F766E",
	sand: "#F5F0E6",
}

export default {
	darkMode: "class",
	content: ["./src/**/*.{ts,tsx}"],
	theme: {
		extend: {
			colors: {
				primary: {
					DEFAULT: brand.teal,
					foreground: "hsl(var(--primary-foreground))",
				},
				background: "hsl(var(--background))",
				accent: "rgb(var(--accent) / <alpha-value>)",
				...{ sand: brand.sand },
			},
			fontFamily: {
				sans: ["Inter", ...defaultTheme.fontFamily.sans],
				mono: ['"JetBrains Mono"', "monospace"],
			},
			borderRadius: {
				lg: "var(--radius)",
				md: "calc(var(--radius) - 2px)",
			},
			spacing: { 18: "4.5rem" },
		},
	},
	plugins: [require("tailwindcss-animate")],
} satisfies Config
`,
	"src/styles/globals.css": `@tailwind base;
/* The theme: light, then dark. */
@layer base {
	:root {
		--background: 0 0% 100%;
		--primary-foreground: 210 40% 98%;
		--accent: 15 118 110;
		--radius: 0.5rem;
		--font-heading: "Fraunces", Georgia, serif;
	}
	.dark {
		--background: 222.2 84% 4.9%;
		--primary-foreground: 222.2 47.4% 11.2%;
	}
}
.btn { --btn-pad: 4px; }
`,
	"public/logo.svg": `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>`,
	"src/components/ui/button.tsx": "export function Button() { return null }\n",
	"src/components/Card.tsx": "export function Card() { return null }\n",
	"src/components/Card.test.tsx": "test('card', () => {})\n",
	"src/components/date-picker.vue": "<template><div /></template>\n",
	"node_modules/some-lib/tailwind.config.js": "module.exports = { theme: { colors: { primary: '#FF0000' } } }\n",
}
