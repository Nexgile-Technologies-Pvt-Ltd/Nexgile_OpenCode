import type { SpecBugfixFile, SpecCriterion, SpecDiagnostic, SpecRequirement, SpecRequirementsFile } from "./schema.ts"
import { headingOf, indentOf, specLines, type SpecLine } from "./lines.ts"
import {
	documentLanguage,
	englishRequirementHeading,
	isTranslatedCriteriaLabel,
	isTranslatedHeading,
	translatedHeadingSource,
	translatedUserStory,
	type SpecLanguage,
} from "../../ears-languages.ts"
import {
	criterionIdFor,
	parseStableCriterionId,
	STABLE_CRITERION_ID_SOURCE,
	STABLE_REQUIREMENT_ID_SOURCE,
} from "../../requirement-ids.ts"
import { readQualityNote, type QualityNote } from "../../quality-note.ts"
import { isVariantLine, LINE_BREAK } from "../../variant-marks.ts"

/**
 * requirements.md and bugfix.md.
 *
 * ```
 * # Requirements: <title>
 * ## Requirement <N>: <title>        ("### Requirement N" also accepted)
 * **User Story:** As a <role>, I want <goal>, so that <benefit>.
 * ### Acceptance Criteria
 * <M>. <EARS sentence>               → criterion <N>.<M>
 * ```
 *
 * GRN-9: a requirement may have a stable ID instead (`requirement-ids.ts`), side by side with numbered ones:
 *
 * ```
 * ## REQ-CHK-003: <title>            ("Requirement REQ-CHK-003: …" also accepted)
 * <M>. <EARS sentence>               → criterion AC-CHK-003.<M>
 * - AC-CHK-003.<M>: <EARS sentence>  → the same, its ID written out (also `**AC-CHK-003.4:**`)
 * ```
 *
 * SCP-5: under a criterion that is a quality target stands its note, `_Quality target: … Measured by: …_`
 * (`../../quality-note.ts`): it is given as `quality` and is not part of the criterion's text.
 *
 * ```
 * # Bugfix: <title>
 * ## Current Behavior
 * - C<n>: WHEN <condition> THEN THE SYSTEM <incorrect behaviour>
 * ## Expected Behavior
 * - E<n>: WHEN <condition> THEN THE SYSTEM SHALL <correct behaviour>
 * ## Unchanged Behavior
 * - U<n>: WHEN <condition> THEN THE SYSTEM SHALL CONTINUE TO <existing behaviour>
 * ```
 *
 * LNG-3: the headings and labels are read in German and French too (`## Anforderung 3: …`, `## Exigence 3 : …`,
 * `ears-languages.ts`); the IDs are the same in every language.
 */

const REQUIREMENT_HEADING = new RegExp(
	`^(?:requirement\\s+(\\d+)\\b|(?:requirement\\s+)?(${STABLE_REQUIREMENT_ID_SOURCE})(?![\\w-]))\\s*(?:[:.\\-–—]\\s*)?(?!\\s)(.*)$`,
	"i",
)
const ACCEPTANCE_HEADING = /^acceptance\s+criteria\b/i
const ACCEPTANCE_LABEL = /^\s*(?:\*\*|__)acceptance\s+criteria:?(?:\*\*|__):?\s*$/i
const USER_STORY = /^\s*(?:\*\*|__)user\s+story:?(?:\*\*|__):?\s*(?!\s)(.*)$/i
const NUMBERED_ITEM = /^ {0,3}(\d+)[.)][ \t]+(?![ \t])(.*)$/
/**
 * A criterion written with its whole ID, `1.2 WHEN …` (also `1.2.`, `1.2:`,
 * `- 1.2 …` or `**1.2** …`), the way design.md and tasks.md name it. At most
 * one space of indent, so a wrapped line that starts with a number such as
 * `1.5 MB` stays part of the criterion above it.
 */
const EXPLICIT_ITEM = /^ ?(?:[-*+][ \t]+)?(?:\*\*|__)?(\d+)\.(\d+)(?:\*\*|__)?[.):]?(?:\*\*|__)?[ \t]+(?![ \t])(.*)$/
/** GRN-9: a criterion with its stable ID written out, in the same forms (`- AC-CHK-003.1: WHEN …`, `**AC-CHK-003.1:** WHEN …`). */
const EXPLICIT_STABLE_ITEM = new RegExp(
	`^ ?(?:[-*+][ \\t]+)?(?:\\*\\*|__)?(${STABLE_CRITERION_ID_SOURCE})(?:\\*\\*|__)?[.):]?(?:\\*\\*|__)?[ \\t]+(?![ \\t])(.*)$`,
	"i",
)
/** A numbered item whose text starts with its stable ID (`1. AC-CHK-003.1: WHEN …`). */
const LEADING_STABLE_ID = new RegExp(`^(?:\\*\\*|__)?(${STABLE_CRITERION_ID_SOURCE})(?:\\*\\*|__)?[.):]?(?:\\*\\*|__)?[ \\t]+(?![ \\t])(.*)$`, "i")
const BUGFIX_HEADING = /^(current|expected|unchanged)\s+behaviou?rs?\b/i
const BUGFIX_ITEM = /^ {0,3}[-*+][ \t]+(?:\*\*|__)?([CEU])(\d+)(?:\*\*|__)?[ \t]*[:.)][ \t]*(?![ \t])(?:(?:\*\*|__)[ \t]*(?![ \t]))?(.*)$/
const BULLET_ITEM = /^ {0,3}[-*+][ \t]+(?![ \t])(.*)$/

type BugfixSection = "current" | "expected" | "unchanged"
type BugfixLetter = "C" | "E" | "U"

const LETTER_OF_SECTION: Record<BugfixSection, BugfixLetter> = { current: "C", expected: "E", unchanged: "U" }
const SECTION_OF_LETTER: Record<BugfixLetter, BugfixSection> = { C: "current", E: "expected", U: "unchanged" }

const TRANSLATED_REQUIREMENTS_TITLE = new RegExp(`^(?:${translatedHeadingSource("document")})\\s*:\\s*`, "iu")
const TRANSLATED_BUGFIX_TITLE = new RegExp(`^(?:${translatedHeadingSource("bugfixDocument")})\\s*:\\s*`, "iu")

/** Text after a `# Requirements:` / `# Bugfix:` heading's label, or the whole heading. */
function documentTitle(text: string, label: RegExp, translated: RegExp): string {
	return text.replace(translated.test(text) ? translated : label, "").trim() || text.trim()
}

/** The section of a bug report a heading opens, in any language. */
function bugfixSectionOf(text: string): BugfixSection | undefined {
	const match = BUGFIX_HEADING.exec(text)
	if (match) return match[1]!.toLowerCase() as BugfixSection
	return (["current", "expected", "unchanged"] as const).find((section) => isTranslatedHeading(section, text))
}

/** What the grammar may be told about a document it does not say itself. */
export interface SpecParseOptions {
	/** LNG-3: the project's language, for a document that does not show its own. */
	language?: SpecLanguage
}

/** LNG-3: the language of a file's criteria, set only when something in the file or the project says one. */
function languageOf(text: string, criteria: readonly SpecCriterion[], options: SpecParseOptions): { language?: SpecLanguage } {
	const { language, source } = documentLanguage(
		text,
		criteria.map((criterion) => criterion.text),
		options.language,
	)
	return source === "default" ? {} : { language }
}

/** Collects the wrapped lines of the criterion being read. */
class CriterionReader {
	private current: SpecCriterion | undefined
	private sawBlank = false

	constructor(private readonly onDone: (criterion: SpecCriterion) => void) {}

	start(criterion: SpecCriterion): void {
		this.finish()
		this.current = criterion
		this.sawBlank = false
	}

	/** Offer a line that is not a heading or a new item; true when it continued the criterion. */
	continue(line: SpecLine): boolean {
		if (!this.current) return false
		if (!line.text.trim()) {
			this.sawBlank = true
			return true
		}
		// After a blank line only an indented line still belongs to the item.
		if (this.sawBlank && indentOf(line.text) < 2) {
			this.finish()
			return false
		}
		this.current.text = `${this.current.text} ${line.text.trim()}`.trim()
		this.current.endLine = line.number
		return true
	}

	/** SCP-5: the note of a quality target under the criterion being read; it stays out of the text. */
	note(quality: QualityNote): void {
		if (this.current) this.current.quality ??= quality
	}

	/** SCP-10: a line about variants after a line break: the break in front of it stays out of the text too. */
	endBreak(): void {
		if (this.current && !this.sawBlank) this.current.text = this.current.text.replace(LINE_BREAK, "$1").trimEnd()
	}

	finish(): void {
		if (this.current) this.onDone(this.current)
		this.current = undefined
	}
}

function duplicate(code: "SPEC101", line: number, message: string): SpecDiagnostic {
	return { code, severity: "error", line, message }
}

/** SPEC112: a criterion written with another requirement's ID (`2.1` or `AC-CHK-002.1` under requirement 3). */
function misnumbered(line: number, written: string, requirementId: string): SpecDiagnostic {
	const label = /^\d+$/.test(requirementId) ? `Requirement ${requirementId}` : requirementId
	return {
		code: "SPEC112",
		severity: "error",
		line,
		message: `This criterion is numbered ${written} under ${label}, so it is not read as a criterion. Number it ${criterionIdFor(requirementId, "<n>")}, or write it as a numbered item ("1. WHEN …").`,
	}
}

export function parseRequirements(text: string, options: SpecParseOptions = {}): SpecRequirementsFile {
	const lines = specLines(text)
	const requirements: SpecRequirement[] = []
	const criteria: SpecCriterion[] = []
	const diagnostics: SpecDiagnostic[] = []
	let title: string | undefined
	let requirement: SpecRequirement | undefined
	let requirementLevel = 0
	let inCriteria = false
	const seenRequirements = new Map<string, number>()
	const seenCriteria = new Map<string, number>()
	const duplicatedRequirements = new Set<SpecRequirement>()
	/** Each requirement's first line of Acceptance Criteria text. */
	const criteriaText = new Map<SpecRequirement, number>()

	const reader = new CriterionReader((criterion) => {
		criteria.push(criterion)
		requirement?.criteria.push(criterion)
		const first = seenCriteria.get(criterion.id)
		if (first === undefined) seenCriteria.set(criterion.id, criterion.line)
		else if (!requirement || !duplicatedRequirements.has(requirement)) {
			diagnostics.push(
				duplicate(
					"SPEC101",
					criterion.line,
					`Criterion ${criterion.id} is defined twice (first at line ${first}). IDs are what is written: renumber explicitly and update every _Requirements:_ that names it.`,
				),
			)
		}
	})

	const closeRequirement = (endLine: number) => {
		reader.finish()
		if (requirement) requirement.endLine = Math.max(requirement.line, endLine)
		requirement = undefined
		inCriteria = false
	}

	for (const line of lines) {
		const heading = headingOf(line)
		if (heading) {
			reader.finish()
			if (heading.level === 1 && title === undefined) {
				title = documentTitle(heading.text, /^requirements(?:\s+document)?\s*:?\s*/i, TRANSLATED_REQUIREMENTS_TITLE)
				continue
			}
			const match = REQUIREMENT_HEADING.exec(heading.text) ?? REQUIREMENT_HEADING.exec(englishRequirementHeading(heading.text))
			if (match && heading.level >= 2 && heading.level <= 4) {
				closeRequirement(line.number - 1)
				const id = match[1] !== undefined ? String(Number(match[1])) : match[2]!.toUpperCase()
				requirement = {
					id,
					title: (match[3] ?? "").trim(),
					line: line.number,
					endLine: line.number,
					criteria: [],
				}
				requirementLevel = heading.level
				requirements.push(requirement)
				const first = seenRequirements.get(id)
				if (first === undefined) seenRequirements.set(id, line.number)
				else {
					duplicatedRequirements.add(requirement)
					diagnostics.push(
						duplicate(
							"SPEC101",
							line.number,
							`${/^\d+$/.test(id) ? `Requirement ${id}` : id} is defined twice (first at line ${first}). IDs are what is written, so nothing was renumbered: renumber explicitly and update every _Requirements:_ that names its criteria.`,
						),
					)
				}
				continue
			}
			if (requirement && (ACCEPTANCE_HEADING.test(heading.text) || isTranslatedHeading("criteria", heading.text))) {
				inCriteria = true
				continue
			}
			if (requirement && heading.level <= requirementLevel) closeRequirement(line.number - 1)
			else inCriteria = false
			continue
		}
		if (line.fenced) {
			reader.finish()
			continue
		}
		if (!requirement) continue
		requirement.endLine = line.number
		// SCP-10: for whom it holds and what differs is no part of a criterion's text (`variant-view.ts` reads it)
		if (isVariantLine(line.text)) {
			reader.endBreak()
			continue
		}
		if (ACCEPTANCE_LABEL.test(line.text) || isTranslatedCriteriaLabel(line.text)) {
			reader.finish()
			inCriteria = true
			continue
		}
		const story = USER_STORY.exec(line.text)?.[1] ?? translatedUserStory(line.text)
		if (story !== null && story !== undefined) {
			reader.finish()
			requirement.userStory = story.trim()
			continue
		}
		const quality = inCriteria ? readQualityNote(line.text) : undefined
		if (quality) {
			reader.note(quality)
			continue
		}
		if (inCriteria && line.text.trim() && !criteriaText.has(requirement)) criteriaText.set(requirement, line.number)
		const item = inCriteria ? NUMBERED_ITEM.exec(line.text) : undefined
		if (item) {
			let id = criterionIdFor(requirement.id, Number(item[1]))
			// GRN-9: `1. AC-CHK-003.1: WHEN …` writes its ID out, and the ID written wins over the list's number
			// (an editor renumbers a list; nobody retypes an ID by accident); the text is what follows it
			const leading = LEADING_STABLE_ID.exec(item[2]!.trim())
			if (leading) {
				const written = parseStableCriterionId(leading[1]!)!
				if (written.requirementId !== requirement.id) {
					reader.finish()
					diagnostics.push(misnumbered(line.number, leading[1]!.toUpperCase(), requirement.id))
					continue
				}
				id = criterionIdFor(requirement.id, written.item)
			}
			reader.start({
				id,
				kind: "acceptance",
				text: (leading ? leading[2]! : item[2]!).trim(),
				line: line.number,
				endLine: line.number,
				requirement: requirement.id,
			})
			continue
		}
		const stable = inCriteria ? EXPLICIT_STABLE_ITEM.exec(line.text) : undefined
		if (stable) {
			const written = parseStableCriterionId(stable[1]!)!
			if (written.requirementId === requirement.id) {
				reader.start({
					id: criterionIdFor(requirement.id, written.item),
					kind: "acceptance",
					text: stable[2]!.trim(),
					line: line.number,
					endLine: line.number,
					requirement: requirement.id,
				})
				continue
			}
			reader.finish()
			diagnostics.push(misnumbered(line.number, stable[1]!.toUpperCase(), requirement.id))
			continue
		}
		const explicit = inCriteria ? EXPLICIT_ITEM.exec(line.text) : undefined
		if (explicit) {
			if (String(Number(explicit[1])) === requirement.id) {
				reader.start({
					id: `${requirement.id}.${Number(explicit[2])}`,
					kind: "acceptance",
					text: explicit[3]!.trim(),
					line: line.number,
					endLine: line.number,
					requirement: requirement.id,
				})
				continue
			}
			// Another requirement's ID: taking it would file the criterion under the
			// wrong requirement, and reading it as wrapped text loses it silently.
			reader.finish()
			diagnostics.push(misnumbered(line.number, `${Number(explicit[1])}.${Number(explicit[2])}`, requirement.id))
			continue
		}
		reader.continue(line)
	}
	closeRequirement(lines.length)
	// Acceptance Criteria with text but nothing read as a criterion: the criteria
	// are in a form this grammar does not read, and every _Requirements:_ and
	// _Validates:_ naming them would be SPEC102 / PBT102 later.
	for (const req of requirements) {
		if (req.criteria.length || !criteriaText.has(req)) continue
		diagnostics.push({
			code: "SPEC112",
			severity: "error",
			line: criteriaText.get(req)!,
			message: `${/^\d+$/.test(req.id) ? `Requirement ${req.id}` : req.id} has Acceptance Criteria, but none is a numbered item, so it has no criteria. Write each one as "1. WHEN …", "2. IF …", and so on.`,
		})
	}
	// A requirement section ends where the last non-blank line of it is.
	for (const req of requirements) {
		while (req.endLine > req.line && !lines[req.endLine - 1]!.text.trim()) req.endLine--
	}
	return { kind: "requirements", title, requirements, criteria, diagnostics, ...languageOf(text, criteria, options) }
}

export function parseBugfix(text: string, options: SpecParseOptions = {}): SpecBugfixFile {
	const lines = specLines(text)
	const criteria: SpecCriterion[] = []
	const diagnostics: SpecDiagnostic[] = []
	const seen = new Map<string, number>()
	let title: string | undefined
	let section: BugfixSection | undefined

	const reader = new CriterionReader((criterion) => {
		criteria.push(criterion)
		const first = seen.get(criterion.id)
		if (first === undefined) seen.set(criterion.id, criterion.line)
		else {
			diagnostics.push(
				duplicate(
					"SPEC101",
					criterion.line,
					`${criterion.id} is defined twice (first at line ${first}). IDs are what is written: renumber explicitly and update every _Requirements:_ that names it.`,
				),
			)
		}
	})

	for (const line of lines) {
		const heading = headingOf(line)
		if (heading) {
			reader.finish()
			if (heading.level === 1 && title === undefined) {
				title = documentTitle(heading.text, /^bug\s*fix(?:\s+spec)?\s*:?\s*/i, TRANSLATED_BUGFIX_TITLE)
				continue
			}
			section = bugfixSectionOf(heading.text)
			continue
		}
		if (line.fenced) {
			reader.finish()
			continue
		}
		if (!section) continue
		if (isVariantLine(line.text)) {
			reader.endBreak()
			continue
		}
		const letter = LETTER_OF_SECTION[section]
		const explicit = BUGFIX_ITEM.exec(line.text)
		if (explicit) {
			const written = explicit[1] as BugfixLetter
			const id = `${written}${Number(explicit[2])}`
			reader.start({
				id,
				kind: SECTION_OF_LETTER[written],
				text: explicit[3]!.trim(),
				line: line.number,
				endLine: line.number,
			})
			if (written !== letter) {
				diagnostics.push({
					code: "SPEC109",
					severity: "warning",
					line: line.number,
					message: `${id} is listed under ${sectionTitle(section)}; ${written} items belong under ${sectionTitle(SECTION_OF_LETTER[written])}.`,
				})
			}
			continue
		}
		const numbered = NUMBERED_ITEM.exec(line.text)
		const bullet = numbered ? undefined : BULLET_ITEM.exec(line.text)
		if (numbered || (bullet && indentOf(line.text) < 2)) {
			// Kiro-style items without a written ID: numbered ones keep their number,
			// plain bullets are counted (the previous item is finished first so it counts).
			reader.finish()
			const number = numbered ? Number(numbered[1]) : criteria.filter((c) => c.kind === section).length + 1
			const id = `${letter}${number}`
			reader.start({
				id,
				kind: section,
				text: (numbered ? numbered[2]! : bullet![1]!).trim(),
				line: line.number,
				endLine: line.number,
			})
			diagnostics.push({
				code: "SPEC109",
				severity: "warning",
				line: line.number,
				message: `This item has no written ID, so it was read as ${id}. Write it as "- ${id}: …" so references to it never move.`,
			})
			continue
		}
		reader.continue(line)
	}
	reader.finish()
	return { kind: "bugfix", title, criteria, diagnostics, ...languageOf(text, criteria, options) }
}

function sectionTitle(section: BugfixSection): string {
	return `${section[0]!.toUpperCase()}${section.slice(1)} Behavior`
}
