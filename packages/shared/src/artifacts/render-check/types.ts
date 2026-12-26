/**
 * The render check (ART-20, #253): the agent's one look at an artifact before
 * it replies, as Claude previews a page before publishing it. The artifact is
 * drawn with no network at phone and desktop width, in light and dark, and
 * comes back as four pictures and a lint list.
 *
 * Ported from the Nexgile Coding Agent's AR-4 (`src/services/browser/renderCheck/`):
 *
 *  - `@nexgile/ui/artifacts/render-check-measure`: what one render measures, inside the page;
 *  - `lint.ts`: the findings, from the measures (pure);
 *  - `report.ts`: the pictures and the lint list as a model reads them, and the
 *    result's words for the version (one fix pass);
 *  - the renders themselves are the host's: Electron main
 *    (`apps/electron/src/main/artifact-render-check.ts`), installed in
 *    server-core with `setArtifactRenderChecker`.
 *
 * Types only here.
 */

/** Phone and desktop width, in CSS pixels. */
export const RENDER_CHECK_WIDTHS: readonly number[] = [390, 1280]

/** The two themes each width is rendered in, in this order. */
export const RENDER_CHECK_THEMES = ["light", "dark"] as const

export type RenderTheme = (typeof RENDER_CHECK_THEMES)[number]

/** Each step's limit (loading, settling, measuring, a picture). */
export const RENDER_CHECK_STEP_TIMEOUT_MS = 10_000

/**
 * The kinds of finding: overflow, cut-off text, colours (outside the tokens or
 * blind to the theme), contrast below WCAG AA, an app that stopped with an error
 * as it loaded (`runtime`) or when a button was clicked (`click`), console
 * errors, loads the check refused, `kit:` files that are not in the kit, a render
 * with nothing on it, React's advice for an app (`react`), design, and a sheet's
 * formulas that show an error (`formula`, read from its content).
 */
export type RenderFindingKind =
	| "overflow"
	| "cut-off"
	| "color"
	| "contrast"
	| "runtime"
	| "click"
	| "console"
	| "blocked"
	| "kit"
	| "empty"
	| "react"
	| "design"
	| "formula"

export const RENDER_FINDING_KINDS: readonly RenderFindingKind[] = [
	"overflow",
	"cut-off",
	"color",
	"contrast",
	"runtime",
	"click",
	"console",
	"blocked",
	"kit",
	"empty",
	"react",
	"design",
	"formula",
]

export interface RenderFinding {
	kind: RenderFindingKind
	/** One line, as the model reads it. */
	text: string
}

export interface RenderPicture {
	width: number
	theme: RenderTheme
	/** Base64, no `data:` prefix. */
	data: string
	mimeType: "image/jpeg"
	/** How much of the page the picture shows, in CSS pixels from its top. */
	height: number
	/** How tall the page is: more than `height` when the picture shows only its top. */
	pageHeight: number
}

export interface RenderCheckResult {
	/** One per width and theme, in that order: phone light, phone dark, desktop light, desktop dark. */
	pictures: RenderPicture[]
	findings: RenderFinding[]
	/** How long the renders took. */
	ms: number
	/** An app's check (ART-73): how many of its buttons the click pass clicked. */
	app?: { clicked: number }
}

/** A color as the page computed it: red, green, blue (0–255) and alpha (0–1). */
export type Rgba = [number, number, number, number]

/** An element past the window's right edge, not inside a box of its own that scrolls or clips. */
export interface WideElement {
	label: string
	width: number
	right: number
}

/** Text a box of the page cuts off, because it hides what does not fit. */
export interface CutText {
	label: string
	text: string
}

/** One element's own text, with the colors it is drawn in. */
export interface MeasuredText {
	/** The element's place among the page's elements: the same element in each theme of one load. */
	key: number
	label: string
	text: string
	/** The text's color, as drawn (`-webkit-text-fill-color`). */
	color: Rgba
	/** What it is drawn on, composited down to the page's canvas; null under a gradient or an image. */
	background: [number, number, number] | null
	/** 24 px and up, or 18.66 px and up in bold: WCAG's large text, which needs 3:1 rather than 4.5:1. */
	large: boolean
	size: number
}

/** A color written in place, outside the tokens: a literal in a property that is not a custom property. */
export interface ColorLiteral {
	/** The rule's selector, or the element for an inline style or an SVG attribute. */
	where: string
	property: string
	value: string
}

/** What one render measures (`MEASURE_RENDER`). */
export interface RenderMeasure {
	/** How wide the page's content is, and the window it scrolls in. */
	content: number
	view: number
	/** The root or the body hides what goes past the right edge. */
	clipped: boolean
	height: number
	/** The outermost elements past the right edge, widest reach first; only when the page is wider than its window. */
	wide: WideElement[]
	cut: CutText[]
	/** Text of an SVG drawing that runs out of its rectangle or past the drawing's edge; absent from a host that does not measure it. */
	spilled?: CutText[]
	texts: MeasuredText[]
	/** Only when asked for (`literals: true`): the style sheets are the same in every render. */
	literals: ColorLiteral[]
	/** What the page paints where nothing else does. */
	canvas: [number, number, number]
	/** Visible elements with text or a picture (at most 1 is counted): 0 is an empty render. */
	painted: number
	/** What the design check reads (ART-57); absent from a host that does not measure it. */
	design?: DesignMeasure
}

/** What makes a page look plain or unfinished (ART-57, #294), from one render. */
export interface DesignMeasure {
	/** Characters of visible text outside drawings: a page with little text is not judged on its type. */
	textChars: number
	/** A style rule or a style attribute sets font-family somewhere (else the text is in the browser's default face). */
	fontChosen: boolean
	/** The body's font-family, as computed. */
	font: string
	/** The size most of the text is set in, by characters, in px. */
	bodySize: number
	/** The largest text on the page, in px. */
	largest: number
	/** Visible elements with a ground of their own, a border or a shadow. */
	surfaces: number
	/** Sections and articles, or h2 headings, whichever is more. */
	sections: number
	/** Some text, ground, border or drawing is in a colour (not a grey). */
	accent: boolean
	/** The reading text with the most characters a line (a paragraph or a list item of several lines). */
	longest?: { chars: number; label: string }
	/** Rounded boxes with a ground or shadow of their own that touch the next one. */
	cramped: string[]
}

/** What the page and the browser reported while it was rendered, all renders together. */
export interface RenderEvents {
	/** Console lines at level `error`, as the page logged them. */
	console: string[]
	/** Uncaught errors, a script that does not parse included: `name: message`, with ` (line n)` when known. */
	pageErrors: string[]
	/** Loads the policy or the check refused: the address (or `eval`, `inline`) and what it was. */
	blocked: Array<{ url: string; directive: string }>
	/** `kit:` files the page names that the kit does not have. */
	missingKit?: string[]
	/** A render that did not finish: a script that never ends, or a page too slow. */
	notes?: string[]
	/** What an `app` artifact's page reported (ART-73); absent for any other type. */
	app?: AppRenderEvents
}

/** An error an app's page reported (`APP_ERRORS_KEY`): `render` is its error boundary's. */
export interface AppRenderError {
	message: string
	phase: "render" | "error" | "rejection"
}

/** What an app's page reported in the render check (ART-73, #315), all loads together. */
export interface AppRenderEvents {
	/** Errors as it loaded, before anyone touched it; each message once. */
	errors: AppRenderError[]
	/** `#root` held nothing (no element, no text) after load: the app rendered nothing. */
	rootEmpty: boolean
	/** React's advice on the app's own JSX (`APP_JSX_CHECK_SOURCE`): keys, controlled inputs. */
	warnings: string[]
	/** The click pass at desktop width: each button whose click ended in an error. */
	clicks: Array<{ button: string; message: string }>
	/** How many buttons the click pass clicked. */
	clicked?: number
}

/** What `MEASURE_RENDER` (`@nexgile/ui/artifacts/render-check-measure`) is given. */
export interface MeasureOptions {
	literals: boolean
	/** At most this many elements are looked at; a design is a few hundred. */
	maxElements: number
	/** The style elements, by a selector, whose sheets are the app's and not read for literals (a deck page's, #1162). */
	skipStyles?: string
	/** The elements, by a selector, whose colours are not the page's: nothing in them is read for literals, neither a sheet, a style attribute nor an SVG paint attribute (Mermaid's diagrams, #1187). */
	skipWithin?: string
}

/** Where an app's page keeps what the check reads (`@nexgile/shared/artifacts/app-check`). */
export interface AppStateKeys {
	errors: string
	warnings: string
}

/** What an app's page shows and reported, read after it loaded (ART-73, #315). */
export interface AppState {
	errors: AppRenderError[]
	warnings: string[]
	/** `#root` holds no element and no text. */
	rootEmpty: boolean
}

/** What the app's click pass (`CLICK_BUTTONS`, ART-73) is given. */
export interface ClickPassOptions {
	/** Where the page keeps its errors (`APP_ERRORS_KEY`). */
	errors: string
	/** At most this many buttons are clicked. */
	maxButtons: number
	/** The pass stops clicking after this long. */
	budgetMs: number
	/** How long after each click to wait for React's render and effects. */
	settleMs: number
}

/** What the app's click pass found. */
export interface ClickPassResult {
	clicked: number
	skipped: number
	failures: Array<{ button: string; message: string }>
}

/** One width in one theme, as the lint reads it. */
export interface RenderOfOne {
	width: number
	theme: RenderTheme
	measure: RenderMeasure
}
