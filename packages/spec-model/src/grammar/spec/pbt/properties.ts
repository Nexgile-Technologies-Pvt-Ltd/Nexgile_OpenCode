import { normalizeScopePath } from "../../batch.ts"
import { SPEC_CORRECTNESS_PROPERTIES_HEADING } from "../constants.ts"
import { plainText, specHeadings, specLines, type SpecLine } from "../lines.ts"
import type { SpecDiagnostic, SpecHeading } from "../schema.ts"
import {
	PBT_PROPERTY_ID_REGEX,
	pbtPropertyKinds,
	type PbtProperty,
	type PbtPropertyKind,
	type PbtPropertyMetaLine,
} from "./schema.ts"

/**
 * design.md's `## Correctness Properties` section:
 *
 * ```
 * ## Correctness Properties
 *
 * ### Property P<n>: <short name>
 * For any <inputs> where <preconditions>, <universal statement>.
 * - _Validates: 2.1, 2.3_                  (criterion IDs; required)
 * - _Kind: invariant_                      (see `pbtPropertyKinds`)
 * - _Test: tests/cart/cart.pbt.test.ts_    (repository-relative POSIX; written through Spec mode)
 * - _Not property-testable: <reason>_      (instead of _Test:_)
 * ```
 *
 * A property runs from its heading to the next heading of the same or a
 * higher level, so a sub-heading inside one is part of it. Kiro's form is read
 * too, with a warning (PBT107): `### Property 1: <name>` is P1, and a bold
 * `**Validates: Requirements 1.1, 2.3**` line is its `_Validates:_`.
 *
 * Diagnostics: PBT103 (error) a duplicate ID; PBT107 a property this grammar
 * cannot use as written. The linter adds the cross-file checks
 * (`pbt/lint.ts`).
 */

const META_LINE = /^[ \t]*(?:[-*+][ \t]+)?_([A-Za-z][A-Za-z0-9 -]{0,39}?)[ \t]*:[ \t]*(.*?)[ \t]*_[ \t]*$/
/** `Property P1: Name`, `Property 1 — Name` (Kiro), `P1: Name`. */
const PROPERTY_HEADING = /^(?:property[ \t]+(P?)(\d+)|(P)(\d+))\b[ \t]*(?:[:.\-–—][ \t]*)?(.*)$/i
/** `**Validates: Requirements 1.1**`, `Validates: 1.1`: Kiro's line, with its emphasis removed. */
const BARE_VALIDATES = /^validates[ \t]*:[ \t]*(?![ \t])(.*)$/i
/** Words Kiro writes before the IDs (`Requirements 1.1, 2.3`). */
const ID_LIST_WORDS = /^(?:requirements?|criteria|criterion|acceptance)$/i

type KnownKey = "validates" | "kind" | "test" | "notTestable"

const KNOWN_KEYS: Record<string, KnownKey> = {
	validates: "validates",
	validate: "validates",
	kind: "kind",
	test: "test",
	tests: "test",
	"not property-testable": "notTestable",
	"not property testable": "notTestable",
	"not testable": "notTestable",
}

function knownKey(key: string): KnownKey | undefined {
	return KNOWN_KEYS[key.trim().toLowerCase().replace(/\s+/g, " ")]
}

/** The IDs of a `_Validates:_` value: commas, semicolons or spaces separate them; Kiro's "Requirements" is dropped. */
export function pbtIdList(value: string): string[] {
	return value
		.split(/[,;\s]+/)
		.map((part) => part.replace(/^`|`$/g, "").replace(/\.$/, "").trim())
		.filter((part) => part && !ID_LIST_WORDS.test(part))
}

/** A meta value without code marks around the whole of it. */
function unquote(value: string): string {
	const trimmed = value.trim()
	return /^`[^`]+`$/.test(trimmed) ? trimmed.slice(1, -1).trim() : trimmed
}

/** Whether a heading is the reserved `## Correctness Properties` one. */
export function isCorrectnessPropertiesHeading(heading: Pick<SpecHeading, "level" | "text">): boolean {
	return (
		heading.level === 2 &&
		plainText(heading.text).toLowerCase() === SPEC_CORRECTNESS_PROPERTIES_HEADING.toLowerCase()
	)
}

export interface PbtPropertiesParse {
	/** The `## Correctness Properties` headings (normally one). */
	sections: SpecHeading[]
	properties: PbtProperty[]
	diagnostics: SpecDiagnostic[]
}

/** The correctness properties of a design.md text. */
export function parseCorrectnessProperties(text: string): PbtPropertiesParse {
	const lines = specLines(text)
	return readCorrectnessProperties(lines, specHeadings(lines))
}

/** The same, from lines and heading ranges already read (`parseDesign`). */
export function readCorrectnessProperties(
	lines: readonly SpecLine[],
	headings: readonly SpecHeading[],
): PbtPropertiesParse {
	const sections = headings.filter(isCorrectnessPropertiesHeading)
	const properties: PbtProperty[] = []
	const diagnostics: SpecDiagnostic[] = []
	const seen = new Map<string, number>()
	const warn = (line: number, message: string) =>
		diagnostics.push({ code: "PBT107", severity: "warning", line, message })

	for (const section of sections) {
		const inside = headings.filter(
			(heading) =>
				heading.line > section.line && heading.line <= section.endLine && heading.level > section.level,
		)
		let found = 0
		for (const heading of inside) {
			const match = PROPERTY_HEADING.exec(plainText(heading.text))
			if (!match) continue
			// Only the outermost property headings: a deeper one inside a property is part of it.
			if (properties.some((property) => heading.line > property.line && heading.line <= property.endLine)) {
				continue
			}
			found++
			const written = match[1] !== undefined ? `${match[1]}${match[2]}` : `${match[3]}${match[4]}`
			// Kiro numbers its properties without the P.
			const kiro = match[1] === ""
			const id = kiro ? `P${match[2]}` : written
			if (!PBT_PROPERTY_ID_REGEX.test(id)) {
				warn(
					heading.line,
					`"${written}" is not a property ID. Use P1 to P9999, as written: "### Property P1: <name>".`,
				)
				continue
			}
			if (kiro) {
				warn(
					heading.line,
					`Write this property's ID as ${id}: "### Property ${id}: ${match[5] || "<name>"}". _Properties:_ lines and test tags name it that way.`,
				)
			}
			const property = readProperty(lines, heading, id, (match[5] ?? "").trim(), warn)
			properties.push(property)
			const first = seen.get(id)
			if (first === undefined) seen.set(id, heading.line)
			else {
				diagnostics.push({
					code: "PBT103",
					severity: "error",
					line: heading.line,
					message: `Property ${id} is defined twice (first at line ${first}). IDs are what is written: renumber explicitly and update every _Properties:_ line and test tag that names it.`,
				})
			}
		}
		if (!found && hasText(lines, section.line + 1, section.endLine)) {
			warn(
				section.line,
				`This section has no property headings. Write each property under its own "### Property P<n>: <name>" heading, with its _Validates:_ line.`,
			)
		}
	}
	return { sections, properties, diagnostics }
}

function hasText(lines: readonly SpecLine[], from: number, to: number): boolean {
	for (let number = from; number <= to; number++) if (lines[number - 1]?.text.trim()) return true
	return false
}

function readProperty(
	lines: readonly SpecLine[],
	heading: SpecHeading,
	id: string,
	name: string,
	warn: (line: number, message: string) => void,
): PbtProperty {
	const metaLines: PbtPropertyMetaLine[] = []
	const statement: string[] = []
	const validates: string[] = []
	let kind: PbtPropertyKind | undefined
	let test: string | undefined
	let notTestable: string | undefined
	let endLine = heading.line
	const counts: Partial<Record<KnownKey, number>> = {}

	for (let number = heading.line + 1; number <= heading.endLine; number++) {
		const line = lines[number - 1]!
		if (!line.text.trim()) continue
		endLine = number
		// Code examples and sub-headings belong to the property, not to its statement.
		if (line.fenced || /^ {0,3}#{1,6}(?:[ \t]|$)/.test(line.text)) continue
		const meta = META_LINE.exec(line.text)
		const bare = meta
			? undefined
			: BARE_VALIDATES.exec(
					line.text
						.replace(/^[ \t]*(?:[-*+][ \t]+)?/, "")
						.replace(/\*\*|__/g, "")
						.trim(),
				)
		if (!meta && !bare) {
			statement.push(plainText(line.text.replace(/^[ \t]*[-*+][ \t]+/, "")))
			continue
		}
		const key = meta ? meta[1]!.trim() : "Validates"
		const value = (meta ? meta[2]! : bare![1]!).trim()
		metaLines.push({ key, value, line: number })
		const known = knownKey(key)
		if (!known) continue
		counts[known] = (counts[known] ?? 0) + 1
		switch (known) {
			case "validates":
				validates.push(...pbtIdList(value))
				break
			case "kind": {
				const written = unquote(value).toLowerCase()
				const valid = pbtPropertyKinds.find((item) => item === written)
				if (counts.kind! > 1)
					warn(number, `Property ${id} has more than one _Kind:_ line; the first one counts.`)
				else if (valid) kind = valid
				else {
					warn(
						number,
						`_Kind: ${unquote(value).slice(0, 40)}_ is not a property kind. Use one of: ${pbtPropertyKinds.join(", ")}.`,
					)
				}
				break
			}
			case "test": {
				if (counts.test! > 1) {
					warn(number, `Property ${id} has more than one _Test:_ line: one test file tests one property.`)
					break
				}
				const written = unquote(value)
				const normalized = normalizeScopePath(written)
				if (normalized.error) warn(number, `Property ${id}: _Test:_ ${normalized.error}.`)
				else if (/[*?]/.test(normalized.path!)) {
					warn(number, `Property ${id}: _Test:_ names one file, not a pattern ("${written.slice(0, 80)}").`)
				} else test = normalized.path
				break
			}
			case "notTestable":
				notTestable = unquote(value) || "not property-testable"
				break
		}
	}

	if (test !== undefined && notTestable !== undefined) {
		warn(
			heading.line,
			`Property ${id} has both _Test:_ and _Not property-testable:_. Keep _Test:_ when it is tested, or the note when it is not.`,
		)
	}
	const text = statement.filter(Boolean).join(" ").trim()
	if (!text) {
		warn(
			heading.line,
			`Property ${id} states nothing. Write its universal statement under the heading ("For any …").`,
		)
	}
	return {
		id,
		name,
		statement: text,
		validates: [...new Set(validates)],
		...(kind ? { kind } : {}),
		...(test !== undefined ? { test } : {}),
		...(notTestable !== undefined ? { notTestable } : {}),
		line: heading.line,
		endLine,
		metaLines,
	}
}
