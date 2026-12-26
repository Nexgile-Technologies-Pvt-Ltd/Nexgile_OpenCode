import { describe, expect, it } from "bun:test"

import { AA_LARGE_TEXT, AA_TEXT, contrastRatio, lintRenders } from "../lint"
import { renderCheckReport, renderCheckSkippedText, renderCheckText } from "../report"
import { passInstruction, stickyFindings } from "../../fix-passes"
import {
	RENDER_FINDING_KINDS,
	type DesignMeasure,
	type MeasuredText,
	type RenderEvents,
	type RenderMeasure,
	type RenderOfOne,
	type RenderTheme,
} from "../types"

/**
 * The render check's lint list (ART-20, #253; ported from the Coding Agent's AR-4 lint.spec.ts),
 * rule by rule, from measures written by hand: what each render of a page would measure, without a
 * browser. `apps/electron/e2e/artifacts-render-check.e2e.ts` pins the measures on real pages.
 */

const WHITE: [number, number, number] = [255, 255, 255]
const DARK: [number, number, number] = [17, 20, 24]

function text(key: number, overrides: Partial<MeasuredText> = {}): MeasuredText {
	return {
		key,
		label: "p",
		text: `Text ${key}`,
		color: [20, 20, 20, 1],
		background: WHITE,
		large: false,
		size: 16,
		...overrides,
	}
}

function measure(overrides: Partial<RenderMeasure> = {}): RenderMeasure {
	return {
		content: 390,
		view: 390,
		clipped: false,
		height: 900,
		wide: [],
		cut: [],
		texts: [],
		literals: [],
		canvas: WHITE,
		painted: 1,
		...overrides,
	}
}

/** A page that follows the theme: dark text on white in light, light text on near-black in dark. */
function themed(width: number, theme: RenderTheme, overrides: Partial<RenderMeasure> = {}): RenderOfOne {
	const light = theme === "light"
	return {
		width,
		theme,
		measure: measure({
			content: width,
			view: width,
			canvas: light ? WHITE : DARK,
			texts: [
				text(1, {
					label: "h1",
					text: "Settings",
					color: light ? [20, 20, 20, 1] : [240, 240, 240, 1],
					background: light ? WHITE : DARK,
				}),
			],
			...overrides,
		}),
	}
}

const FOUR = (overrides: (width: number, theme: RenderTheme) => Partial<RenderMeasure> = () => ({})) =>
	[390, 1280].flatMap((width) =>
		(["light", "dark"] as const).map((theme) => themed(width, theme, overrides(width, theme))),
	)

const noEvents = (): RenderEvents => ({ console: [], pageErrors: [], blocked: [] })

/** What a bare HTML page measures: no font set, every text one size, nothing on a surface, all grey. */
const PLAIN: DesignMeasure = {
	textChars: 900,
	fontChosen: false,
	font: '"Times New Roman"',
	bodySize: 16,
	largest: 20,
	surfaces: 0,
	sections: 3,
	accent: false,
	longest: { chars: 142, label: "p" },
	cramped: [],
}

/** What a page on a design style measures. */
const DESIGNED: DesignMeasure = {
	textChars: 2400,
	fontChosen: true,
	font: '"Public Sans", sans-serif',
	bodySize: 16,
	largest: 56,
	surfaces: 14,
	sections: 4,
	accent: true,
	longest: { chars: 68, label: "p" },
	cramped: [],
}

describe("contrastRatio", () => {
	it("is WCAG's ratio: 21:1 black on white, 1:1 for one color, the same either way round", () => {
		expect(contrastRatio([0, 0, 0], WHITE)).toBeCloseTo(21, 5)
		expect(contrastRatio([119, 119, 119], [119, 119, 119])).toBe(1)
		expect(contrastRatio([34, 34, 34], DARK)).toBeCloseTo(contrastRatio(DARK, [34, 34, 34]), 10)
		// #767676 on white is the classic AA edge.
		expect(contrastRatio([118, 118, 118], WHITE)).toBeGreaterThan(AA_TEXT)
		expect(contrastRatio([119, 119, 119], WHITE)).toBeLessThan(AA_TEXT)
		expect(AA_LARGE_TEXT).toBe(3)
	})
})

describe("lintRenders", () => {
	it("finds nothing on a page that fits, follows the theme and reports nothing", () => {
		expect(lintRenders(FOUR(), noEvents())).toEqual([])
		expect(renderCheckReport({ pictures: [], findings: [], ms: 1 }, { seesImages: true }).text).toBe(
			"Lint list: no findings (overflow, cut-off text, colors outside the tokens or blind to the theme, contrast below WCAG AA, console errors, blocked loads, kit files, an empty render, a plain or unfinished design).",
		)
	})

	it("names an overflow at the width it holds, once for both themes, with what goes past the edge", () => {
		const findings = lintRenders(
			FOUR((width) =>
				width === 390 ? { content: 1216, wide: [{ label: "table.grid", width: 1200, right: 1216 }] } : {},
			),
			noEvents(),
		)

		expect(findings).toEqual([
			{
				kind: "overflow",
				text: "Overflow at 390 px: the page is 1216 px wide in a 390 px window, so the page scrolls sideways. Past the edge: table.grid (1200 px wide, to 1216 px). Let it wrap or shrink at this width, or give it a box of its own with overflow-x: auto.",
			},
		])
	})

	it("says a page that hides its overflow cuts it off, and lets a pixel of rounding pass", () => {
		const clipped = lintRenders(
			FOUR((width) => (width === 390 ? { content: 500, clipped: true } : { content: 1281 })),
			noEvents(),
		)

		expect(clipped).toHaveLength(1)
		expect(clipped[0]!.text).toContain(
			"Overflow at 390 px: the page is 500 px wide in a 390 px window, and the page cuts off what goes past the right edge.",
		)
	})

	it("names cut-off text once, with every width and theme it holds at", () => {
		const cut = [{ label: "span.name", text: "Alexandra Konstantinopoulou-Richardson" }]
		const everywhere = lintRenders(
			FOUR(() => ({ cut })),
			noEvents(),
		)
		const phoneOnly = lintRenders(
			FOUR((width) => (width === 390 ? { cut } : {})),
			noEvents(),
		)

		expect(everywhere).toEqual([
			{
				kind: "cut-off",
				text: 'Cut-off text at 390 and 1280 px: span.name "Alexandra Konstantinopoulou-Richardson": its box hides what does not fit. Let the text wrap, or give the box room for it.',
			},
		])
		expect(phoneOnly[0]!.text.startsWith('Cut-off text at 390 px: span.name "Alexandra')).toBe(true)
	})

	it("names text that runs out of its box in a drawing, as a finding of its own the fix pass still repairs", () => {
		const spilled = [
			{ label: "text.sub", text: "search-wildcard-updater · SearchActor" },
			{ label: "text", text: "“connection” shard region" },
			{ label: "text", text: "搜索服务" },
			{ label: "text", text: "a fourth" },
		]
		const findings = lintRenders(
			FOUR(() => ({ spilled })),
			noEvents(),
		)

		expect(findings).toEqual([
			{
				kind: "cut-off",
				text: 'Text out of its box in a drawing at 390 and 1280 px: text.sub "search-wildcard-updater · SearchActor"; text "“connection” shard region"; text "搜索服务", and 1 more text: SVG text does not wrap, so it lies over what is beside the box. Widen the box, shorten the text, or break it into lines of its own (<tspan>).',
			},
		])
		expect(stickyFindings(findings)).toEqual(findings)
	})

	it("names a theme-blind text color, the one that stays #222 in both themes, in the theme it fails", () => {
		const findings = lintRenders(
			FOUR((_, theme) => ({
				texts: [
					text(1, {
						label: "td",
						text: "Invoice 1042",
						color: [34, 34, 34, 1],
						background: theme === "light" ? WHITE : DARK,
					}),
				],
			})),
			noEvents(),
		)

		// Named once, as theme-blind, and it is contrast under AA (#554): the fix pass's second pass
		// and the card's "Left to fix" take it, as they take any other contrast finding.
		expect(findings).toEqual([
			{
				kind: "contrast",
				text: 'Theme-blind color in dark: the text rgb(34, 34, 34) stays the same in light and dark, so in dark it is 1.1:1 on rgb(17, 20, 24) and reads only in light: td "Invoice 1042". Give it a value for each theme, or, in a part that keeps one look, set its ground tokens (--paper, --surface, --glass) there to one value too.',
			},
		])
		expect(stickyFindings(findings)).toEqual(findings)
		expect(passInstruction("fix", findings)).toContain("Fix only that finding in one more update")
	})

	it("names a theme-blind background, the one that stays white while its text turns light", () => {
		const findings = lintRenders(
			FOUR((_, theme) => ({
				texts: [
					text(1, {
						label: "div.card",
						text: "Plan",
						color: theme === "light" ? [20, 20, 20, 1] : [240, 240, 240, 1],
						background: WHITE,
					}),
				],
			})),
			noEvents(),
		)

		expect(findings.map(({ kind }) => kind)).toEqual(["contrast"])
		expect(findings[0]!.text).toContain(
			"Theme-blind color in dark: the background rgb(255, 255, 255) stays the same in light and dark, so in dark its text rgb(240, 240, 240) is 1.1:1 on it and reads only in light",
		)
		// A ground that stays put may be a part meant to keep one look (#554): its text tokens must stay too
		expect(findings[0]!.text).toEndWith(
			"Give the background a dark value, or, in a part that keeps one look, set its text tokens (--ink, --ink-muted) there to one value too.",
		)
	})

	it("names colors written in place, outside the tokens, by value and where", () => {
		const literals = [
			{ where: "body", property: "color", value: "#222" },
			{ where: "td", property: "color", value: "#222" },
			{ where: ".badge", property: "background-color", value: "rgb(0, 128, 0)" },
		]
		const findings = lintRenders(
			FOUR((width, theme) => (width === 390 && theme === "light" ? { literals } : {})),
			noEvents(),
		)

		expect(findings).toEqual([
			{
				kind: "color",
				text: "Colors outside the tokens, written in place: #222 in body (color), td (color); rgb(0, 128, 0) in .badge (background-color). Make each a :root token with a light and a dark value, and use var().",
			},
		])
	})

	it("says a page that looks the same in light and dark has no dark values", () => {
		const findings = lintRenders(
			FOUR(() => ({ canvas: WHITE, texts: [text(1, { color: [20, 20, 20, 1], background: WHITE })] })),
			noEvents(),
		)

		expect(findings).toEqual([
			{
				kind: "color",
				text: "Theme: the page looks the same in light and dark: no color changes with the theme. That is fine only when the person asked for one look; otherwise give the tokens dark values.",
			},
		])
	})

	it("names contrast below AA by theme and colors, with large text held to 3:1", () => {
		const grey: MeasuredText["color"] = [150, 150, 150, 1]
		const findings = lintRenders(
			FOUR((_, theme) =>
				theme === "light"
					? {
							texts: [
								text(1, { label: "h1", text: "Settings", color: [20, 20, 20, 1] }),
								text(2, { label: "p.hint", text: "Runs every test", color: grey }),
								// 2.9:1 large text fails; 3.0:1 would pass.
								text(3, { label: "h2", text: "Runner", color: grey, large: true, size: 24 }),
							],
						}
					: {},
			),
			noEvents(),
		)

		expect(findings.map(({ kind }) => kind)).toEqual(["contrast", "contrast"])
		expect(findings[0]!.text).toBe(
			'Contrast below WCAG AA in light at 390 and 1280 px: text rgb(150, 150, 150) on rgb(255, 255, 255) is 2.9:1, and AA needs 4.5:1: p.hint "Runs every test".',
		)
		expect(findings[1]!.text).toContain('and AA needs 3:1: h2 "Runner"')
	})

	it("mixes a translucent text color into its background before it measures", () => {
		const findings = lintRenders(
			FOUR((_, theme) => (theme === "light" ? { texts: [text(1, { color: [0, 0, 0, 0.3] })] } : {})),
			noEvents(),
		)

		expect(findings[0]!.text).toContain("text rgb(179, 179, 179) on rgb(255, 255, 255)")
	})

	it("measures no contrast on a gradient or an image", () => {
		expect(
			lintRenders(
				FOUR((_, theme) =>
					theme === "light" ? { texts: [text(1, { color: [250, 250, 250, 1], background: null })] } : {},
				),
				noEvents(),
			),
		).toEqual([])
	})

	it("names console errors and a script that does not parse, and not the refusals of loads", () => {
		const findings = lintRenders(FOUR(), {
			console: [
				"Missing row data",
				"Refused to load the stylesheet 'https://fonts.googleapis.com/css2?family=Inter' because it violates the following Content Security Policy directive",
				"Failed to load resource: net::ERR_BLOCKED_BY_CLIENT",
			],
			pageErrors: ["SyntaxError: Unexpected token '{' (line 42)", "TypeError: rows is undefined (line 51)"],
			blocked: [],
		})

		expect(findings).toEqual([
			{
				kind: "console",
				text: "Uncaught SyntaxError: Unexpected token '{' (line 42) (a script that does not parse)",
			},
			{ kind: "console", text: "Uncaught TypeError: rows is undefined (line 51)" },
			{ kind: "console", text: "Console error: Missing row data" },
		])
	})

	it("names each blocked load once, with what it was", () => {
		const findings = lintRenders(FOUR(), {
			console: [],
			pageErrors: [],
			blocked: [
				{ url: "https://fonts.googleapis.com/css2?family=Inter", directive: "style-src-elem" },
				{ url: "https://fonts.googleapis.com/css2?family=Inter", directive: "request" },
				{ url: "https://example.com/logo.png", directive: "img-src" },
				{ url: "eval", directive: "script-src" },
			],
		})

		expect(findings.map(({ text }) => text)).toEqual([
			"Blocked load: https://fonts.googleapis.com/css2?family=Inter (a stylesheet). An artifact loads nothing from the network or the disk: inline it, take it from the kit (kit:), or leave it out.",
			"Blocked load: https://example.com/logo.png (an image). An artifact loads nothing from the network or the disk: inline it, take it from the kit (kit:), or leave it out.",
			"Blocked load: eval() or new Function() (code built from a string). An artifact loads nothing from the network or the disk: inline it, take it from the kit (kit:), or leave it out.",
		])
	})

	it("lists the kinds in one order, cuts a long list short, and keeps each finding to one line", () => {
		const findings = lintRenders(
			FOUR((width) => (width === 390 ? { content: 800, cut: [{ label: "span", text: "x" }] } : {})),
			{
				console: Array.from({ length: 8 }, (_, index) => `Error number ${index} ${"x".repeat(600)}`),
				pageErrors: [],
				blocked: [{ url: "https://cdn.example.com/a.js", directive: "script-src-elem" }],
			},
		)
		const kinds = findings.map(({ kind }) => kind)

		expect([...new Set(kinds)]).toEqual(["overflow", "cut-off", "console", "blocked"])
		expect([...new Set(kinds)]).toEqual(RENDER_FINDING_KINDS.filter((kind) => kinds.includes(kind)))
		expect(kinds.filter((kind) => kind === "console")).toHaveLength(6)
		expect(findings.find(({ text }) => text === "3 more console errors.")).toBeDefined()
		expect(findings.every(({ text }) => text.length <= 400 && !text.includes("\n"))).toBe(true)
	})

	it("finds every kind but an empty render on one page, in the order the check names them", () => {
		const findings = lintRenders(
			FOUR((width, theme) => ({
				...(width === 390 ? { content: 900 } : {}),
				cut: [{ label: "span.name", text: "A long name" }],
				literals: [{ where: "td", property: "color", value: "#222" }],
				design: PLAIN,
				texts: [
					text(1, { label: "td", color: [34, 34, 34, 1], background: theme === "light" ? WHITE : DARK }),
					text(2, {
						label: "p.hint",
						color: theme === "light" ? [160, 160, 160, 1] : [90, 90, 90, 1],
						background: theme === "light" ? WHITE : DARK,
					}),
				],
			})),
			{
				console: ["Boom"],
				pageErrors: [],
				blocked: [{ url: "https://example.com/a.png", directive: "img-src" }],
				missingKit: ["fonts/inter.css"],
			},
		)

		// The app kinds (ART-73) come only with an app's events: see "app artifacts" below.
		// `formula` is never a render's: server-core's sheetFormulaFinding reads it from a sheet's content
		const appKinds = ["runtime", "click", "react"]
		expect([...new Set(findings.map(({ kind }) => kind))]).toEqual(
			RENDER_FINDING_KINDS.filter((kind) => kind !== "empty" && kind !== "formula" && !appKinds.includes(kind)),
		)
	})

	it("names a kit file the kit does not have once, and not again as a blocked load", () => {
		const findings = lintRenders(FOUR(), {
			console: [],
			pageErrors: [],
			blocked: [{ url: "kit", directive: "style-src-elem" }],
			missingKit: ["fonts/inter.css", "fonts/inter.css", "chart.min.js"],
		})

		expect(findings).toEqual([
			{
				kind: "kit",
				text: "Kit file not found: kit:fonts/inter.css, kit:chart.min.js: the bundled kit has no such file, so nothing loaded. Name a kit file exactly as the artifacts guide lists it, or leave it out.",
			},
		])
	})

	it("names an empty render once, only when no render painted anything", () => {
		expect(lintRenders(FOUR(() => ({ painted: 0, texts: [] })), noEvents())).toEqual([
			{
				kind: "empty",
				text: "Empty render: nothing shows at any width or theme, no text and no picture. Check that the content is there at rest, without a click, and that no script error stopped it.",
			},
		])
		expect(lintRenders(FOUR((width) => ({ painted: width === 390 ? 0 : 1 })), noEvents())).toEqual([])
	})

	it("names a render that did not finish as a console finding, never as an error", () => {
		const findings = lintRenders(FOUR(), { ...noEvents(), notes: ["The artifact did not finish drawing at 390 px: Loading took longer than 10 s."] })
		expect(findings).toEqual([{ kind: "console", text: "The artifact did not finish drawing at 390 px: Loading took longer than 10 s." }])
	})

	it("for an artifact the app draws, names only what its content breaks", () => {
		const findings = lintRenders(
			FOUR((width) => ({
				...(width === 390 ? { content: 1000, wide: [{ label: "img", width: 1000, right: 1000 }] } : {}),
				literals: [{ where: "svg", property: "fill", value: "#123456" }],
				texts: [text(1, { color: [200, 200, 200, 1], background: WHITE })],
			})),
			{ console: ["Parse error on line 2"], pageErrors: [], blocked: [] },
			{ drawnByApp: true },
		)

		expect(findings).toEqual([{ kind: "console", text: "Console error: Parse error on line 2" }])
	})
})

describe("renderCheckReport", () => {
	const picture = (width: number, theme: RenderTheme, pageHeight = 900) => ({
		width,
		theme,
		data: "AAAA",
		mimeType: "image/jpeg" as const,
		height: Math.min(pageHeight, 1600),
		pageHeight,
	})
	const result = {
		pictures: [
			picture(390, "light", 2400),
			picture(390, "dark", 2400),
			picture(1280, "light"),
			picture(1280, "dark"),
		],
		findings: [{ kind: "overflow" as const, text: "Overflow at 390 px: …" }],
		ms: 900,
	}

	it("names the four pictures in the order they follow, then the lint list", () => {
		const report = renderCheckReport(result, { seesImages: true })

		expect(report.text).toBe(
			[
				"The pictures are attached after this text, in this order: 1. 390 px, light (the top 1600 px of a 2400 px page); 2. 390 px, dark (the top 1600 px of a 2400 px page); 3. 1280 px, light; 4. 1280 px, dark.",
				"Lint list, 1 finding:",
				"1. Overflow at 390 px: …",
			].join("\n"),
		)
		expect(report.images).toEqual(Array(4).fill({ data: "AAAA", mimeType: "image/jpeg" }))
	})

	it("gives a model that cannot see images the lint list only, and says so", () => {
		const report = renderCheckReport(result, { seesImages: false })

		expect(report.images).toEqual([])
		expect(report.text).toBe(
			[
				"Your model cannot see images: the 4 pictures were not shown to you, so judge the artifact from this lint list.",
				"Lint list, 1 finding:",
				"1. Overflow at 390 px: …",
			].join("\n"),
		)
	})
})

describe("renderCheckText", () => {
	const result = (findings: Array<{ kind: "overflow"; text: string }> = []) => ({ pictures: [], findings, ms: 10 })

	it("says a clean version has no findings, and asks for nothing", () => {
		const { text, images } = renderCheckText(2, result(), { seesImages: false })
		expect(text.split("\n")[0]).toBe("Render check of version 2 (drawn at 390 and 1280 px, light and dark): no findings.")
		expect(text).not.toContain("fix pass")
		expect(images).toEqual([])
	})

	it("asks for one fix pass on the first version, and only reports on the fix pass itself (no loop)", () => {
		const first = renderCheckText(1, result([{ kind: "overflow", text: "Overflow at 390 px: …" }]), { seesImages: false })
		expect(first.text).toContain("Render check of version 1 (drawn at 390 and 1280 px, light and dark): 1 finding. Version 1 is saved as it is.")
		expect(first.text).toContain("Fix them in one update of this artifact")
		expect(first.text).toContain("That update is the one fix pass")

		const fix = renderCheckText(2, result([{ kind: "overflow", text: "Overflow at 390 px: …" }]), { seesImages: false, fixPass: true })
		expect(fix.text).toContain("This version was your fix pass, so these are reported and not sent back")
		expect(fix.text).not.toContain("Fix them in one update")
	})

	it("says why a version was not checked", () => {
		expect(renderCheckSkippedText(3, "off")).toBe(
			"Render check of version 3: not checked, because the render check is turned off (Settings, Creations, or your organisation's policy). Version 3 is saved as it is.",
		)
		expect(renderCheckSkippedText(1, "unavailable")).toContain("not checked, because the render check is not available where this agent runs")
		expect(renderCheckSkippedText(1, "unavailable")).not.toContain("desktop")
		expect(renderCheckSkippedText(1, "failed", "the window closed")).toContain("not checked, because the check could not draw it (the window closed)")
	})
})

describe("design findings (ART-57)", () => {
	const designOf = (findings: ReturnType<typeof lintRenders>) => findings.filter(({ kind }) => kind === "design").map(({ text }) => text)

	it("names each way a bare page looks unfinished, once, from the desktop render", () => {
		const findings = designOf(lintRenders(FOUR(() => ({ design: { ...PLAIN, cramped: ["div.card and div.card"] } })), noEvents()))
		expect(findings.map((text) => text.split(":")[0])).toEqual(["Plain type", "Flat type", "Flat page", "Monotone", "Long lines", "Cramped"])
		expect(findings[0]).toContain("default face (Times New Roman)")
		expect(findings[0]).toContain("kit:styles/<style>.css")
		expect(findings[1]).toContain("the largest text is 20 px against 16 px body text")
		expect(findings[4]).toContain("p runs about 142 characters a line at 1280 px")
	})

	it("finds nothing on a designed page, nor on what the app draws, nor without a design measure", () => {
		expect(designOf(lintRenders(FOUR(() => ({ design: DESIGNED })), noEvents()))).toEqual([])
		expect(designOf(lintRenders(FOUR(() => ({ design: PLAIN })), noEvents(), { drawnByApp: true }))).toEqual([])
		expect(designOf(lintRenders(FOUR(), noEvents()))).toEqual([])
		expect(designOf(lintRenders(FOUR(() => ({ design: { ...PLAIN, textChars: 120 } })), noEvents()))).toEqual([])
	})

	it("reads long lines only at desktop width, and a single-section page as allowed to be flat", () => {
		const phoneOnly = [themed(390, "light", { design: { ...DESIGNED, longest: { chars: 120, label: "p" } } })]
		expect(designOf(lintRenders(phoneOnly, noEvents()))).toEqual([])
		expect(designOf(lintRenders(FOUR(() => ({ design: { ...DESIGNED, surfaces: 0, sections: 1 } })), noEvents()))).toEqual([])
	})
})

describe("app artifacts (ART-73)", () => {
	const app = (overrides: Partial<NonNullable<RenderEvents["app"]>> = {}): RenderEvents => ({
		console: [],
		pageErrors: [],
		blocked: [],
		app: { errors: [], rootEmpty: false, warnings: [], clicks: [], ...overrides },
	})

	it("finds nothing in an app that loaded, rendered and took every click", () => {
		expect(lintRenders(FOUR(), app({ clicked: 4 }))).toEqual([])
	})

	it("says once that the error boundary stopped the app as it loaded, not again as console lines", () => {
		const events = app({ errors: [{ message: "Cannot read properties of undefined (reading 'list')", phase: "render" }] })
		events.console.push(
			"TypeError: Cannot read properties of undefined (reading 'list')\n    at App",
			"The app stopped with an error: TypeError: Cannot read properties of undefined (reading 'list')",
		)
		const findings = lintRenders(FOUR(), events)

		expect(findings.map(({ kind }) => kind)).toEqual(["runtime"])
		expect(findings[0]!.text).toContain(`stopped with an error as it loaded: "Cannot read properties of undefined (reading 'list')"`)
		expect(findings[0]!.text).toContain("in place of the whole app")
	})

	it("does not repeat React's minified log of an error the page already worded, matched by its code", () => {
		const minified = "Error: Minified React error #31; visit https://reactjs.org/docs/error-decoder.html?invariant=31&args[]=object for the full message"
		const events = app({ errors: [{ message: "Objects are not valid as a React child (found: object). Render a field of it instead. (React error #31)", phase: "render" }] })
		events.console.push(minified, `The app stopped with an error: ${minified}`, "Error: Minified React error #130; visit https://reactjs.org/docs/error-decoder.html?invariant=130")
		const findings = lintRenders(FOUR(), events)

		expect(findings.map(({ kind }) => kind)).toEqual(["runtime", "console"])
		expect(findings[1]!.text).toContain("#130")
		expect(findings[1]!.text).not.toContain("#31;")
	})

	it("says an uncaught error and a rejection on load are not the error boundary's", () => {
		const findings = lintRenders(
			FOUR(),
			app({
				errors: [
					{ message: "timer broke", phase: "error" },
					{ message: "no data", phase: "rejection" },
				],
			}),
		)

		expect(findings.map(({ kind }) => kind)).toEqual(["runtime", "runtime"])
		expect(findings[0]!.text).toContain('an uncaught error was thrown as the app loaded: "timer broke"')
		expect(findings[1]!.text).toContain('a promise nobody handled was rejected as the app loaded: "no data"')
	})

	it("names the buttons whose click throws, grouped by error, and drops the uncaught line it wrote", () => {
		const events = app({
			clicks: [
				{ button: "Archive done", message: "No archive" },
				{ button: "Archive all", message: "No archive" },
				{ button: "Export", message: "Not ready" },
			],
		})
		events.pageErrors.push("Error: No archive (line 1)")
		const findings = lintRenders(FOUR(), events)

		expect(findings.map(({ kind }) => kind)).toEqual(["click", "click"])
		expect(findings[0]!.text).toContain('clicking "Archive done", "Archive all" throws "No archive"')
		expect(findings[1]!.text).toContain('clicking "Export" throws "Not ready"')
	})

	it("says an empty #root instead of an empty render", () => {
		const findings = lintRenders(FOUR(() => ({ painted: 0, texts: [] })), app({ rootEmpty: true }))

		expect(findings.map(({ kind }) => kind)).toEqual(["empty"])
		expect(findings[0]!.text).toContain("#root is empty after load")
	})

	it("still says an empty render for an app whose root holds only empty elements", () => {
		const findings = lintRenders(FOUR(() => ({ painted: 0, texts: [] })), app())

		expect(findings.map(({ kind }) => kind)).toEqual(["empty"])
		expect(findings[0]!.text).toContain("Empty render")
	})

	it("gives React's advice once each, after the other findings", () => {
		const findings = lintRenders(FOUR(), app({ warnings: ["keys please", "keys please", "inputs please"], clicks: [{ button: "Go", message: "x1" }] }))

		expect(findings.map(({ kind }) => kind)).toEqual(["click", "react", "react"])
		expect(findings[1]!.text).toBe("React advice: keys please")
	})

	it("does not judge the error panel's design", () => {
		const findings = lintRenders(FOUR(() => ({ design: PLAIN })), app({ errors: [{ message: "boom", phase: "render" }] }))

		expect(findings.map(({ kind }) => kind)).toEqual(["runtime"])
	})
})
