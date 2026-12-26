import type {
	AppRenderEvents,
	CutText,
	MeasuredText,
	RenderEvents,
	RenderFinding,
	RenderFindingKind,
	RenderMeasure,
	RenderOfOne,
	RenderTheme,
} from "./types"

/**
 * The render check's lint list (ART-20, #253; the Coding Agent's AR-4
 * `renderCheck/lint.ts`), from what each render measured and what the page
 * reported: overflow, cut-off text (in a drawing: text that runs out of its box), colors outside the tokens or blind to the
 * theme, contrast below WCAG AA, console errors (a script that does not parse
 * and a render that did not finish included), blocked loads, `kit:` files the
 * kit does not have, and a render with nothing on it. Pure, so every rule is
 * pinned without a browser.
 *
 * A finding the same in both themes of a width, or at both widths, is said
 * once, naming where it holds. Each list is cut short with "and N more", so a
 * broken page gives a list the model can act on in one pass.
 */

/** WCAG 2.x AA: 4.5:1 for text, 3:1 for large text. */
export const AA_TEXT = 4.5
export const AA_LARGE_TEXT = 3

/** Pixels of rounding a page may be wider by before it counts as wider. */
const SLACK_PX = 1
/** Places named per finding before "and N more". */
const NAMED = 3
/** Findings of one kind before "and N more". */
const PER_KIND = 5
/** A finding is one line; a long console message is cut. */
const LINE_MAX = 400

type Rgb = readonly [number, number, number]

function channel(value: number): number {
	const c = value / 255
	return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

function luminance([r, g, b]: Rgb): number {
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

/** WCAG's contrast ratio of two opaque colors, 1 to 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
	const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
	return (light + 0.05) / (dark + 0.05)
}

/** The text's color as it lands on its background: a translucent color is mixed into it. */
function drawn(text: MeasuredText): Rgb | undefined {
	const background = text.background

	if (!background) {
		return undefined
	}

	const [r, g, b, a] = text.color
	return [r * a + background[0] * (1 - a), g * a + background[1] * (1 - a), b * a + background[2] * (1 - a)]
}

function ratioOf(text: MeasuredText): number | undefined {
	const color = drawn(text)
	return color && text.background ? contrastRatio(color, text.background) : undefined
}

const needed = (text: MeasuredText) => (text.large ? AA_LARGE_TEXT : AA_TEXT)

function rgbText(color: readonly number[]): string {
	const [r, g, b] = color.map((part) => Math.round(part))
	const alpha = color[3]
	return alpha !== undefined && alpha < 1
		? `rgba(${r}, ${g}, ${b}, ${Math.round(alpha * 100) / 100})`
		: `rgb(${r}, ${g}, ${b})`
}

/** Two colors a person cannot tell apart: the same to within rounding. */
function same(a: readonly number[], b: readonly number[]): boolean {
	return a.every((part, index) => Math.abs(part - (b[index] ?? part)) <= (index === 3 ? 0.01 : 1))
}

function ratioText(ratio: number): string {
	return `${Math.floor(ratio * 10) / 10}:1`
}

function line(text: string): string {
	return text.length > LINE_MAX ? `${text.slice(0, LINE_MAX - 1)}…` : text
}

function more(count: number, one: string, many: string): string {
	return count > 0 ? `, and ${count} more ${count === 1 ? one : many}` : ""
}

function named(text: MeasuredText): string {
	return `${text.label} "${text.text}"`
}

/** "390 px", "390 and 1280 px". */
function widthsText(widths: Iterable<number>): string {
	const sorted = [...new Set(widths)].sort((a, b) => a - b)
	return sorted.length <= 1 ? `${sorted[0]} px` : `${sorted.slice(0, -1).join(", ")} and ${sorted.at(-1)} px`
}

/** "light", "dark", or nothing when both. */
function themesText(themes: Iterable<RenderTheme>): string {
	const set = new Set(themes)
	return set.size === 1 ? ` in ${[...set][0]}` : ""
}

function byWidth(renders: readonly RenderOfOne[]): Map<number, RenderOfOne[]> {
	const widths = new Map<number, RenderOfOne[]>()

	for (const render of renders) {
		widths.set(render.width, [...(widths.get(render.width) ?? []), render])
	}

	return widths
}

function overflowFindings(renders: readonly RenderOfOne[]): string[] {
	const found: string[] = []

	for (const [width, ofWidth] of byWidth(renders)) {
		const wider = ofWidth.filter(({ measure }) => measure.view > 0 && measure.content > measure.view + SLACK_PX)

		if (wider.length === 0) {
			continue
		}

		const widest = wider.reduce((a, b) => (b.measure.content > a.measure.content ? b : a)).measure
		const content = Math.round(widest.content)
		const view = Math.round(widest.view)
		const how = widest.clipped
			? "and the page cuts off what goes past the right edge"
			: "so the page scrolls sideways"
		const past = widest.wide
			.slice(0, NAMED)
			.map((element) => `${element.label} (${element.width} px wide, to ${element.right} px)`)
		found.push(
			`Overflow at ${width} px${themesText(wider.map(({ theme }) => theme))}: the page is ${content} px wide in a ${view} px window, ${how}.` +
				(past.length > 0
					? ` Past the edge: ${past.join(", ")}${more(widest.wide.length - past.length, "element", "elements")}.`
					: "") +
				" Let it wrap or shrink at this width, or give it a box of its own with overflow-x: auto.",
		)
	}

	return found
}

/** The texts a render lists (cut off, or out of their box in a drawing), one line per place they hold at. */
function textsByPlace(
	renders: readonly RenderOfOne[],
	of: (measure: RenderMeasure) => readonly CutText[],
	say: (where: string, items: string) => string,
	one: string,
	many: string,
): string[] {
	const cut = new Map<string, { label: string; text: string; widths: Set<number>; themes: Set<RenderTheme> }>()

	for (const { width, theme, measure } of renders) {
		for (const item of of(measure)) {
			const key = `${item.label}\u0000${item.text}`
			const entry = cut.get(key) ?? { ...item, widths: new Set<number>(), themes: new Set<RenderTheme>() }
			entry.widths.add(width)
			entry.themes.add(theme)
			cut.set(key, entry)
		}
	}

	// One finding per place it holds: "at 390 px", "at 390 and 1280 px in dark".
	const places = new Map<string, Array<{ label: string; text: string }>>()

	for (const item of cut.values()) {
		const where = `at ${widthsText(item.widths)}${themesText(item.themes)}`
		places.set(where, [...(places.get(where) ?? []), item])
	}

	return [...places.entries()].slice(0, PER_KIND).map(([where, items]) => {
		const shown = items.slice(0, NAMED).map((item) => `${item.label} "${item.text}"`)
		return say(where, `${shown.join("; ")}${more(items.length - shown.length, one, many)}`)
	})
}

function cutFindings(renders: readonly RenderOfOne[]): string[] {
	return [
		...textsByPlace(
			renders,
			(measure) => measure.cut,
			(where, items) =>
				`Cut-off text ${where}: ${items}: its box hides what does not fit. Let the text wrap, or give the box room for it.`,
			"box",
			"boxes",
		),
		...textsByPlace(
			renders,
			(measure) => measure.spilled ?? [],
			(where, items) =>
				`Text out of its box in a drawing ${where}: ${items}: SVG text does not wrap, so it lies over what is beside the box. Widen the box, shorten the text, or break it into lines of its own (<tspan>).`,
			"text",
			"texts",
		),
	]
}

interface Pair {
	light?: MeasuredText
	dark?: MeasuredText
	widths: Set<number>
}

/** Each element's text in light and in dark, at each width. */
function pairs(renders: readonly RenderOfOne[]): Map<string, Pair> {
	const paired = new Map<string, Pair>()

	for (const [width, ofWidth] of byWidth(renders)) {
		const light = ofWidth.find(({ theme }) => theme === "light")?.measure.texts ?? []
		const dark = new Map(
			(ofWidth.find(({ theme }) => theme === "dark")?.measure.texts ?? []).map((text) => [text.key, text]),
		)

		for (const text of light) {
			const other = dark.get(text.key)

			if (!other || other.label !== text.label) {
				continue
			}

			const key = `${text.key}`
			const pair = paired.get(key) ?? { light: text, dark: other, widths: new Set<number>() }
			pair.widths.add(width)
			paired.set(key, pair)
		}
	}

	return paired
}

interface ColorFindings {
	color: string[]
	/**
	 * Text blind to the theme: under WCAG AA in one theme only, so these lines are listed as
	 * contrast (the fix pass's second pass and the card's "Left to fix" take them, #554).
	 */
	blind: string[]
	/** Elements already named as theme-blind, by theme: not named again for contrast there. */
	themeBlind: Record<RenderTheme, Set<number>>
}

/**
 * What the lint list is of. `drawnByApp`: an artifact the app draws from its content (a diagram,
 * slides, a sheet…), not the agent's own page: its layout and colours are the app's, so only what
 * the content itself breaks is named (console errors, blocked loads, an empty render).
 */
export interface LintOptions {
	drawnByApp?: boolean
}

function colorFindings(renders: readonly RenderOfOne[]): ColorFindings {
	const color: string[] = []
	const blindLines: string[] = []
	const themeBlind: Record<RenderTheme, Set<number>> = { light: new Set(), dark: new Set() }

	// Written in place, outside the tokens: the style sheets are the same in every render.
	const literals = renders.find(({ measure }) => measure.literals.length > 0)?.measure.literals ?? []
	const byValue = new Map<string, string[]>()

	for (const literal of literals) {
		byValue.set(literal.value, [...(byValue.get(literal.value) ?? []), `${literal.where} (${literal.property})`])
	}

	const values = [...byValue.entries()]

	if (values.length > 0) {
		const shown = values
			.slice(0, PER_KIND)
			.map(
				([value, places]) =>
					`${value} in ${places.slice(0, 2).join(", ")}${more(places.length - 2, "place", "places")}`,
			)
		color.push(
			`Colors outside the tokens, written in place: ${shown.join("; ")}${more(values.length - shown.length, "color", "colors")}. Make each a :root token with a light and a dark value, and use var().`,
		)
	}

	// Blind to the theme: a color that stays put while the other one changes, and
	// reads in one theme only.
	const paired = pairs(renders)
	const blind = new Map<string, { theme: RenderTheme; text: MeasuredText; ratio: number; widths: Set<number> }[]>()
	let changed = false
	let compared = 0

	for (const pair of paired.values()) {
		const { light, dark } = pair

		if (!light || !dark || !light.background || !dark.background) {
			continue
		}

		compared++

		if (!same(light.color, dark.color) || !same(light.background, dark.background)) {
			changed = true
		}

		const sameText = same(light.color, dark.color)
		const sameGround = same(light.background, dark.background)

		if (sameText === sameGround) {
			continue
		}

		const lightRatio = ratioOf(light) ?? 21
		const darkRatio = ratioOf(dark) ?? 21

		for (const [theme, ratio, readsIn] of [
			["dark", darkRatio, lightRatio],
			["light", lightRatio, darkRatio],
		] as const) {
			const text = theme === "dark" ? dark : light

			if (ratio < needed(text) && readsIn >= needed(text)) {
				const stays = sameText ? `text ${rgbText(text.color)}` : `background ${rgbText(text.background!)}`
				const key = `${theme}\u0000${stays}`
				blind.set(key, [...(blind.get(key) ?? []), { theme, text, ratio, widths: pair.widths }])
				themeBlind[theme].add(text.key)
			}
		}
	}

	for (const [key, items] of [...blind.entries()].slice(0, PER_KIND)) {
		const [theme, stays] = key.split("\u0000") as [RenderTheme, string]
		const other = theme === "dark" ? "light" : "dark"
		const worst = items.reduce((a, b) => (b.ratio < a.ratio ? b : a))
		const shown = items.slice(0, NAMED).map(({ text }) => named(text))
		const there = stays.startsWith("text")
			? `it is ${ratioText(worst.ratio)} on ${rgbText(worst.text.background!)}`
			: `its text ${rgbText(worst.text.color)} is ${ratioText(worst.ratio)} on it`
		// Often a part meant to keep one look (a dark option beside light ones, #554) whose text or
		// ground still reads a token that follows the theme: the kit's headings read --ink, a floating
		// nav --glass, so a color set on the part never reaches them. Name the tokens to set there.
		const fix = stays.startsWith("text")
			? "Give it a value for each theme, or, in a part that keeps one look, set its ground tokens (--paper, --surface, --glass) there to one value too."
			: `Give the background a ${theme} value, or, in a part that keeps one look, set its text tokens (--ink, --ink-muted) there to one value too.`
		blindLines.push(
			`Theme-blind color in ${theme}: the ${stays} stays the same in light and dark, so in ${theme} ${there} and reads only in ${other}: ${shown.join(", ")}${more(items.length - shown.length, "element", "elements")}. ${fix}`,
		)
	}

	if (compared > 0 && !changed) {
		const canvases = renders.map(({ measure }) => measure.canvas)

		if (canvases.every((canvas) => same(canvas, canvases[0]!))) {
			color.push(
				"Theme: the page looks the same in light and dark: no color changes with the theme. That is fine only when the person asked for one look; otherwise give the tokens dark values.",
			)
		}
	}

	return { color, blind: blindLines, themeBlind }
}

function contrastFindings(renders: readonly RenderOfOne[], themeBlind: Record<RenderTheme, Set<number>>): string[] {
	const groups = new Map<
		string,
		{
			theme: RenderTheme
			ratio: number
			texts: Map<number, MeasuredText>
			widths: Set<number>
			color: Rgb
			ground: Rgb
		}
	>()

	for (const { width, theme, measure } of renders) {
		for (const text of measure.texts) {
			const ratio = ratioOf(text)

			if (ratio === undefined || ratio >= needed(text) || themeBlind[theme].has(text.key)) {
				continue
			}

			const color = drawn(text)!
			const key = `${theme}\u0000${rgbText(color)}\u0000${rgbText(text.background!)}\u0000${needed(text)}`
			const group = groups.get(key) ?? {
				theme,
				ratio,
				texts: new Map<number, MeasuredText>(),
				widths: new Set<number>(),
				color,
				ground: text.background!,
			}
			group.texts.set(text.key, text)
			group.widths.add(width)
			groups.set(key, group)
		}
	}

	const sorted = [...groups.entries()].sort(([, a], [, b]) => a.ratio - b.ratio)
	const found = sorted.slice(0, PER_KIND).map(([key, group]) => {
		const aa = key.split("\u0000")[3]
		const texts = [...group.texts.values()]
		const shown = texts.slice(0, NAMED).map(named)
		return `Contrast below WCAG AA in ${group.theme} at ${widthsText(group.widths)}: text ${rgbText(group.color)} on ${rgbText(group.ground)} is ${ratioText(group.ratio)}, and AA needs ${aa}:1: ${shown.join(", ")}${more(texts.length - shown.length, "element", "elements")}.`
	})

	if (sorted.length > PER_KIND) {
		found.push(`Contrast below WCAG AA: ${sorted.length - PER_KIND} more pairs of colors.`)
	}

	return found
}

/** A console line the browser writes for a load the policy refused: a blocked load, not the page's error. */
const REFUSAL_LINE =
	/Content Security Policy|Refused to (?:load|connect|execute|apply|frame|create|evaluate)|Failed to load resource|net::ERR_BLOCKED_BY_CLIENT|net::ERR_INTERNET_DISCONNECTED/i

function consoleFindings(events: RenderEvents): string[] {
	const lines = new Set<string>()
	// ART-73: an app's errors are said once, as runtime or click findings; the console lines the
	// same error wrote (React's own log, the error boundary's, the uncaught error) are not said again
	const said = appErrorMessages(events.app)
	// The page's entry words React's minified errors and keeps the code ("… (React error #31)"); React's
	// own log of the same error still has the minified text, so it is matched by that code
	const saidCodes = new Set(said.flatMap((message) => [...message.matchAll(/\(React error #(\d+)\)/g)].map((match) => match[1]!)))
	const saidElsewhere = (line: string) =>
		said.some((message) => line.includes(message)) || saidCodes.has(/Minified React error #(\d+)\b/.exec(line)?.[1] ?? "")

	for (const note of events.notes ?? []) {
		lines.add(note)
	}

	for (const error of events.pageErrors) {
		if (saidElsewhere(error)) {
			continue
		}

		const parse = /^SyntaxError\b/.test(error) ? " (a script that does not parse)" : ""
		lines.add(`Uncaught ${error}${parse}`)
	}

	for (const message of events.console) {
		if (!REFUSAL_LINE.test(message) && !saidElsewhere(message)) {
			lines.add(`Console error: ${message}`)
		}
	}

	const all = [...lines]
	return [
		...all.slice(0, PER_KIND).map((text) => line(text.replace(/\s+/g, " ").trim())),
		...(all.length > PER_KIND ? [`${all.length - PER_KIND} more console errors.`] : []),
	]
}

const LOAD_KIND: Record<string, string> = {
	"style-src": "a stylesheet",
	"style-src-elem": "a stylesheet",
	"style-src-attr": "a style attribute",
	"img-src": "an image",
	"font-src": "a font",
	"script-src": "a script",
	"script-src-elem": "a script",
	"script-src-attr": "an event handler",
	"connect-src": "a request",
	"media-src": "a video or sound",
	"frame-src": "a frame",
	"child-src": "a frame or worker",
	"worker-src": "a worker",
	"object-src": "a plugin",
	"manifest-src": "a manifest",
	"form-action": "a form submission",
	"base-uri": "a base address",
	request: "a request",
}

function blockedFindings(events: RenderEvents): string[] {
	const seen = new Map<string, string>()

	for (const { url, directive } of events.blocked) {
		// A kit file the kit does not have is named once, as such (kitFindings)
		if (/^kit:?/i.test(url)) {
			continue
		}

		const address =
			url === "eval" ? "eval() or new Function()" : url === "inline" ? "an inline script or style" : url
		const kind = url === "eval" ? "code built from a string" : (LOAD_KIND[directive] ?? "a load")

		if (!seen.has(address)) {
			seen.set(address, kind)
		}
	}

	const all = [...seen.entries()]
	const found = all
		.slice(0, PER_KIND)
		.map(([address, kind]) =>
			line(
				`Blocked load: ${address} (${kind}). An artifact loads nothing from the network or the disk: inline it, take it from the kit (kit:), or leave it out.`,
			),
		)

	if (all.length > PER_KIND) {
		found.push(`${all.length - PER_KIND} more blocked loads.`)
	}

	return found
}

function kitFindings(events: RenderEvents): string[] {
	const missing = [...new Set(events.missingKit ?? [])]

	if (missing.length === 0) {
		return []
	}

	const shown = missing.slice(0, NAMED).map((file) => `kit:${file}`)
	return [
		`Kit file not found: ${shown.join(", ")}${more(missing.length - shown.length, "file", "files")}: the bundled kit has no such file, so nothing loaded. Name a kit file exactly as the artifacts guide lists it, or leave it out.`,
	]
}

function emptyFindings(renders: readonly RenderOfOne[], app?: AppRenderEvents): string[] {
	// An app whose error boundary drew its panel instead is said as a runtime finding
	if (app && app.errors.some((error) => error.phase === "render")) {
		return []
	}

	if (app?.rootEmpty) {
		return [
			"Empty app: #root is empty after load, so the app rendered nothing (App returned null, an empty fragment, or only what a click would show). Render the app's content at rest, before anyone clicks: a first view, or an empty state that says what to do.",
		]
	}

	if (renders.length === 0 || renders.some(({ measure }) => measure.painted > 0)) {
		return []
	}

	return [
		"Empty render: nothing shows at any width or theme, no text and no picture. Check that the content is there at rest, without a click, and that no script error stopped it.",
	]
}

/** The app's error boundary replaced it with its panel as it loaded: the panel is not judged on its design. */
const appStopped = (app: AppRenderEvents | undefined) => !!app?.errors.some((error) => error.phase === "render")

/** The messages of an app's errors (load and clicks), which other findings do not repeat. */
function appErrorMessages(app: AppRenderEvents | undefined): string[] {
	if (!app) {
		return []
	}

	return [...app.errors.map((error) => error.message), ...app.clicks.map((click) => click.message)].filter(
		(message) => message.trim().length >= 3,
	)
}

/** A message as one quoted line. */
const quoted = (message: string) => `"${message.replace(/\s+/g, " ").trim().slice(0, 200)}"`

/**
 * ART-73: an app that stopped with an error as it loaded. The error boundary's (`render`) replaced
 * the whole app with its panel; an uncaught one (`error`, `rejection`) left the app drawn but
 * something on it did not run.
 */
function runtimeFindings(app: AppRenderEvents | undefined): string[] {
	if (!app) {
		return []
	}

	const out = app.errors.slice(0, PER_KIND).map((error) =>
		error.phase === "render"
			? `App error: the app stopped with an error as it loaded: ${quoted(error.message)}. Its error boundary shows "This app stopped with an error" in place of the whole app, so the person sees none of it. Fix the component or effect that throws: check what it reads on the first render (data that is not there yet, a value that is undefined).`
			: `App error: ${error.phase === "rejection" ? "a promise nobody handled was rejected" : "an uncaught error was thrown"} as the app loaded: ${quoted(error.message)}. The app is drawn, but what threw did not finish. Fix it, or catch it where it happens and show the problem in the app.`,
	)

	if (app.errors.length > PER_KIND) {
		out.push(`${app.errors.length - PER_KIND} more app errors as it loaded.`)
	}

	return out
}

/** ART-73: the click pass at desktop width, each button whose click ended in an error. */
function clickFindings(app: AppRenderEvents | undefined): string[] {
	if (!app || app.clicks.length === 0) {
		return []
	}

	const byMessage = new Map<string, string[]>()

	for (const { button, message } of app.clicks) {
		const buttons = byMessage.get(message) ?? []

		if (!buttons.includes(button)) {
			buttons.push(button)
		}

		byMessage.set(message, buttons)
	}

	const all = [...byMessage.entries()]
	const out = all.slice(0, PER_KIND).map(([message, buttons]) => {
		const shown = buttons.slice(0, NAMED).map((button) => `"${button}"`)
		return `Click error: clicking ${shown.join(", ")}${more(buttons.length - shown.length, "button", "buttons")} throws ${quoted(message)}. Each button is clicked once in a fresh load at desktop width; fix its handler (or the render it causes) so a click never ends in an error.`
	})

	if (all.length > PER_KIND) {
		out.push(`${all.length - PER_KIND} more click errors.`)
	}

	return out
}

/** ART-73: React's advice on the app's own JSX; advice, so the version is never held back for it. */
function reactFindings(app: AppRenderEvents | undefined): string[] {
	if (!app) {
		return []
	}

	const all = [...new Set(app.warnings)]
	const out = all.slice(0, PER_KIND).map((warning) => `React advice: ${warning}`)

	if (all.length > PER_KIND) {
		out.push(`${all.length - PER_KIND} more pieces of React advice.`)
	}

	return out
}

/** The ratio of the largest text to the body text below which a page has no type hierarchy. */
export const DESIGN_MIN_SCALE = 1.6
/** Characters a line past which reading text is too wide, at desktop width. */
export const DESIGN_MAX_LINE = 90
/** A page with less text than this (a badge, a drawing, a stub) is not judged on its design. */
export const DESIGN_MIN_TEXT = 200

/**
 * Design findings (ART-57, #294): what makes a page look plain or unfinished, from the desktop
 * render in light (the widest one there is). Each says how to fix it with the design styles and
 * templates. Never more than one of each, and none on a page with little text.
 */
function designFindings(renders: readonly RenderOfOne[]): string[] {
	const widest = [...renders].filter(({ measure }) => measure.design).sort((a, b) => b.width - a.width || (a.theme === "light" ? -1 : 1))[0]
	const design = widest?.measure.design

	if (!widest || !design || widest.measure.painted === 0 || design.textChars < DESIGN_MIN_TEXT) {
		return []
	}

	const out: string[] = []

	if (!design.fontChosen) {
		out.push(
			`Plain type: the page sets no font, so its text is in the browser's default face (${design.font.split(",")[0]?.replace(/["']/g, "").trim() || "Times New Roman"}). Link a design style (\`kit:styles/<style>.css\` then \`kit:ui.css\`, \`<body class="ui">\`), or start from a template (\`create_artifact\` with \`template\`).`,
		)
	}

	if (design.largest > 0 && design.largest < design.bodySize * DESIGN_MIN_SCALE) {
		out.push(
			`Flat type: the largest text is ${Math.round(design.largest)} px against ${Math.round(design.bodySize)} px body text (under ${DESIGN_MIN_SCALE}×), so nothing leads. Give the title a display size (2 to 3× the body) and headings the steps between: the kit's .ui-display, .ui-h1 to .ui-h4.`,
		)
	}

	if (design.surfaces === 0 && design.sections > 1) {
		out.push(
			`Flat page: ${design.sections} sections on one ground, with no card, panel, border or shadow anywhere. Give it structure that suits its style: rules between sections, an alternate section ground (var(--well)), or surfaces (.ui-card, .ui-kpi) where items are separate objects.`,
		)
	}

	if (!design.accent) {
		out.push(
			"Monotone: no accent colour anywhere, only greys. Use the style's var(--accent) for the key figure, links, a highlight or the first chart series (the mono style keeps var(--accent-2) for this).",
		)
	}

	if (widest.width >= 1000 && design.longest && design.longest.chars > DESIGN_MAX_LINE) {
		out.push(
			`Long lines: ${design.longest.label} runs about ${design.longest.chars} characters a line at ${widest.width} px (60 to 80 reads best). Hold reading text to a measure: max-width: 68ch, or .ui-prose in .ui-container--narrow.`,
		)
	}

	if (design.cramped.length > 0) {
		out.push(
			`Cramped: ${design.cramped.slice(0, 3).join("; ")} touch with no gap. Space cards apart (gap: var(--space-4)), with .ui-grid or .ui-stack.`,
		)
	}

	return out
}

/**
 * The lint list: overflow, cut-off text, color (outside the tokens, the same
 * look in both themes), contrast (text blind to the theme first: it fails AA in
 * one theme, so it is a contrast finding the fix pass and the card take, #554,
 * then the rest), an app's errors on load and on a click (ART-73), console
 * errors, blocked loads, missing kit files, an empty render (for an app, an
 * empty #root), React's advice for an app, then design findings (ART-57), in
 * that order. For an artifact the app draws, only console errors, blocked loads,
 * kit files and an empty render.
 */
export function lintRenders(
	renders: readonly RenderOfOne[],
	events: RenderEvents,
	options: LintOptions = {},
): RenderFinding[] {
	const page = !options.drawnByApp
	const colors = page
		? colorFindings(renders)
		: { color: [], blind: [], themeBlind: { light: new Set<number>(), dark: new Set<number>() } }
	const kinds: Array<[RenderFindingKind, string[]]> = [
		["overflow", page ? overflowFindings(renders) : []],
		["cut-off", page ? cutFindings(renders) : []],
		["color", colors.color],
		["contrast", page ? [...colors.blind, ...contrastFindings(renders, colors.themeBlind)] : []],
		["runtime", runtimeFindings(events.app)],
		["click", clickFindings(events.app)],
		["console", consoleFindings(events)],
		["blocked", blockedFindings(events)],
		["kit", kitFindings(events)],
		["empty", emptyFindings(renders, events.app)],
		["react", reactFindings(events.app)],
		["design", page && !appStopped(events.app) ? designFindings(renders) : []],
	]

	return kinds.flatMap(([kind, texts]) => texts.map((text) => ({ kind, text: line(text) })))
}
