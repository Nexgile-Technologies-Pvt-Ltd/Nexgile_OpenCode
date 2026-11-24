import type { RenderCheckResult, RenderPicture } from "./types"
import { RENDER_CHECK_WIDTHS } from "./types"

/**
 * The render check as a model reads it (ART-20, #253; the Coding Agent's AR-4
 * `renderCheck/report.ts`): which pictures follow the text and in what order,
 * and the lint list. A model that cannot see images gets the lint list only,
 * and is told the pictures were not shown to it.
 *
 * `renderCheckText` is the line a create or update of an artifact returns: the
 * check of that version, and the one fix pass. A version written as that fix
 * is checked too, but its findings are reported, never sent back for another
 * pass, so the check never loops (scheduled runs included).
 */

function pictureName(picture: RenderPicture): string {
	const part =
		picture.pageHeight > picture.height ? ` (the top ${picture.height} px of a ${picture.pageHeight} px page)` : ""
	return `${picture.width} px, ${picture.theme}${part}`
}

export interface RenderCheckReport {
	/** The pictures' line and the lint list. */
	text: string
	/** The pictures, in the order the text names them; empty for a model that cannot see images. */
	images: Array<{ data: string; mimeType: string }>
}

export function renderCheckReport(result: RenderCheckResult, options: { seesImages: boolean }): RenderCheckReport {
	const lines: string[] = []
	const { pictures, findings } = result

	if (pictures.length > 0) {
		if (options.seesImages) {
			lines.push(
				`The pictures are attached after this text, in this order: ${pictures
					.map((picture, index) => `${index + 1}. ${pictureName(picture)}`)
					.join("; ")}.`,
			)
		} else {
			lines.push(
				`Your model cannot see images: the ${pictures.length === 1 ? "picture was" : `${pictures.length} pictures were`} not shown to you, so judge the artifact from this lint list.`,
			)
		}
	}

	if (findings.length === 0) {
		// ART-73: an app is also looked at for errors as it loads and on a click of each button
		const app = result.app
			? ` an error as the app loaded or on a click (${result.app.clicked} ${result.app.clicked === 1 ? "button" : "buttons"} clicked once each), React's advice,`
			: ""
		lines.push(
			`Lint list: no findings (overflow, cut-off text, colors outside the tokens or blind to the theme, contrast below WCAG AA, console errors, blocked loads, kit files, an empty render,${app} a plain or unfinished design).`,
		)
	} else {
		lines.push(
			`Lint list, ${findings.length} ${findings.length === 1 ? "finding" : "findings"}:`,
			...findings.map((finding, index) => `${index + 1}. ${finding.text}`),
		)
	}

	return {
		text: lines.join("\n"),
		images: options.seesImages ? pictures.map((picture) => ({ data: picture.data, mimeType: picture.mimeType })) : [],
	}
}

/** Why a version was not checked. */
export type RenderCheckSkip = "off" | "unavailable" | "failed"

/** "390 and 1280 px". */
function widthsLine(): string {
	const widths = [...RENDER_CHECK_WIDTHS]
	return `${widths.slice(0, -1).join(", ")} and ${widths.at(-1)} px`
}

/** The heading every render check line starts with, as the Checks tab and the tests find it. */
export function renderCheckHeader(version: number): string {
	return `Render check of version ${version}`
}

/** The result's words for a version that was not checked: it was still saved. */
export function renderCheckSkippedText(version: number, why: RenderCheckSkip, detail?: string): string {
	const reason =
		why === "off"
			? "the render check is turned off (Settings, Artifacts, or your organisation's policy)"
			: why === "unavailable"
				? "the render check runs in the desktop app, which is not drawing here"
				: `the check could not draw it${detail ? ` (${detail})` : ""}`
	return `${renderCheckHeader(version)}: not checked, because ${reason}. Version ${version} is saved as it is.`
}

/**
 * The result's words for a checked version: what the look found, and the one fix pass. `fixPass`:
 * this version is itself the fix, so its findings are reported and nothing more is asked.
 */
export function renderCheckText(
	version: number,
	result: RenderCheckResult,
	options: { seesImages: boolean; fixPass?: boolean },
): RenderCheckReport {
	const report = renderCheckReport(result, { seesImages: options.seesImages })
	const head = `${renderCheckHeader(version)} (drawn at ${widthsLine()}, light and dark):`
	const count = result.findings.length
	const verdict =
		count === 0
			? "no findings."
			: `${count} ${count === 1 ? "finding" : "findings"}. Version ${version} is saved as it is.`
	const next =
		count === 0
			? []
			: options.fixPass
				? [
						"This version was your fix pass, so these are reported and not sent back: say in your reply what is left, and never update the artifact again only for them.",
					]
				: [
						"Fix them in one update of this artifact, and keep what the person asked for in so many words. That update is the one fix pass: it is checked too, but whatever it still finds is only reported. Never update the artifact again only to look at it.",
					]
	return { text: [`${head} ${verdict}`, report.text, ...next].join("\n"), images: report.images }
}
