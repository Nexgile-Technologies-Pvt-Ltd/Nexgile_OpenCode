import { withoutEnd } from "../../text-ends.ts"
import type { SpecHeading } from "./schema.ts"

/**
 * Line access shared by the spec parsers: offsets for exact edits, the line
 * ending each line had, and which lines sit inside fenced code (never headings,
 * criteria or tasks).
 */

export interface SpecLine {
	/** 1-based. */
	number: number
	/** Without the line ending (and without a leading byte-order mark on line 1). */
	text: string
	/** Offset of `text`'s first character in the whole string. */
	start: number
	/** Offset just past `text`, where the line ending starts. */
	end: number
	/** `"\r\n"`, `"\n"`, or `""` on a last line without one. */
	eol: string
	/** Inside a fenced code block, or a fence line itself. */
	fenced: boolean
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** Split text into lines, keeping each line's own ending so an edit can keep CRLF where it was. */
export function specLines(text: string): SpecLine[] {
	const lines: SpecLine[] = []
	let offset = text.charCodeAt(0) === 0xfeff ? 1 : 0
	let fence: string | undefined
	let number = 0
	while (offset <= text.length) {
		const newline = text.indexOf("\n", offset)
		const stop = newline === -1 ? text.length : newline
		const crlf = stop > offset && text[stop - 1] === "\r"
		const end = crlf ? stop - 1 : stop
		const lineText = text.slice(offset, end)
		number++
		let fenced = fence !== undefined
		const opener = FENCE.exec(lineText)
		if (fence === undefined && opener) {
			fence = opener[1]!
			fenced = true
		} else if (fence !== undefined && opener && opener[1]![0] === fence[0] && opener[1]!.length >= fence.length) {
			// A closing fence uses the opener's character, at least as many times, and nothing else.
			if (lineText.trim() === opener[1]) fence = undefined
		}
		lines.push({
			number,
			text: lineText,
			start: offset,
			end,
			eol: newline === -1 ? "" : crlf ? "\r\n" : "\n",
			fenced,
		})
		if (newline === -1) break
		offset = newline + 1
	}
	return lines
}

/** Columns of leading whitespace; a tab counts 4. */
export function indentOf(text: string): number {
	let width = 0
	for (const char of text) {
		if (char === " ") width++
		else if (char === "\t") width += 4
		else break
	}
	return width
}

export interface MarkdownHeading {
	level: number
	text: string
}

/** The heading that a line is, whatever stands around the line; its text without the `#`s that close it. */
export function headingInLine(text: string): MarkdownHeading | undefined {
	const match = /^ {0,3}(#{1,6})(?:[ \t]+(?![ \t])(|.*?(?![ \t]).))?[ \t]*$/.exec(text)
	return match ? { level: match[1]!.length, text: (match[2] ?? "").replace(/(?<![ \t])[ \t]+#+$/, "") } : undefined
}

/** An ATX heading (`## Title`, optional closing `#`s), or undefined. */
export function headingOf(line: SpecLine): MarkdownHeading | undefined {
	const heading = line.fenced ? undefined : headingInLine(line.text)
	return heading && { level: heading.level, text: heading.text.replace(/^#+$/, "").trim() }
}

/**
 * A line `_Key: value_`, its bullet optional. An expression for the whole line tries every way to share its spaces between the value and
 * what stands around it: 4,000 of them took eight seconds.
 */
export function metaLineOf(text: string): { key: string; value: string } | undefined {
	const begins = /^[ \t]*(?:[-*+][ \t]+)?_([A-Za-z][A-Za-z0-9 -]{0,39}?)[ \t]*:/.exec(text)
	if (!begins) return undefined
	const line = withoutEnd(text, " \t")
	return line.endsWith("_") ? { key: begins[1]!.trim(), value: line.slice(begins[0].length, -1).trim() } : undefined
}

/**
 * Every ATX heading outside fenced code, in document order, with the line
 * range of its section: a section runs until the next heading of the same or
 * a higher level, or to the last line.
 */
export function specHeadings(lines: readonly SpecLine[]): SpecHeading[] {
	const headings: SpecHeading[] = []
	for (const line of lines) {
		const heading = headingOf(line)
		if (heading)
			headings.push({ level: heading.level, text: heading.text, line: line.number, endLine: lines.length })
	}
	for (let i = 0; i < headings.length; i++) {
		const current = headings[i]!
		const next = headings.slice(i + 1).find((h) => h.level <= current.level)
		current.endLine = next ? next.line - 1 : lines.length
	}
	return headings
}

/** Markdown emphasis and code marks removed, for reading the words of a line. */
export function plainText(text: string): string {
	return text
		.replace(/`([^`]*)`/g, "$1")
		.replace(/\*\*|__/g, "")
		.replace(/(^|[\s(])[*_](?=\S)|(?<=\S)[*_](?=[\s).,;:!?]|$)/g, "$1")
		.replace(/\s+/g, " ")
		.trim()
}
