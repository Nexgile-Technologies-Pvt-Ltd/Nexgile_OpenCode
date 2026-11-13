import type { SpecBugfixFile, SpecCriterion, SpecDiagnostic, SpecRequirement, SpecRequirementsFile } from "./schema.ts"
import { headingOf, indentOf, specLines, type SpecLine } from "./lines.ts"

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
 * ```
 * # Bugfix: <title>
 * ## Current Behavior
 * - C<n>: WHEN <condition> THEN THE SYSTEM <incorrect behaviour>
 * ## Expected Behavior
 * - E<n>: WHEN <condition> THEN THE SYSTEM SHALL <correct behaviour>
 * ## Unchanged Behavior
 * - U<n>: WHEN <condition> THEN THE SYSTEM SHALL CONTINUE TO <existing behaviour>
 * ```
 */

const REQUIREMENT_HEADING = /^requirement\s+(\d+)\b\s*(?:[:.\-–—]\s*)?(.*)$/i
const ACCEPTANCE_HEADING = /^acceptance\s+criteria\b/i
const ACCEPTANCE_LABEL = /^\s*(?:\*\*|__)acceptance\s+criteria:?(?:\*\*|__):?\s*$/i
const USER_STORY = /^\s*(?:\*\*|__)user\s+story:?(?:\*\*|__):?\s*(.*)$/i
const NUMBERED_ITEM = /^ {0,3}(\d+)[.)][ \t]+(.*)$/
/**
 * A criterion written with its whole ID, `1.2 WHEN …` (also `1.2.`, `1.2:`,
 * `- 1.2 …` or `**1.2** …`), the way design.md and tasks.md name it. At most
 * one space of indent, so a wrapped line that starts with a number such as
 * `1.5 MB` stays part of the criterion above it.
 */
const EXPLICIT_ITEM = /^ ?(?:[-*+][ \t]+)?(?:\*\*|__)?(\d+)\.(\d+)(?:\*\*|__)?[.):]?(?:\*\*|__)?[ \t]+(.*)$/
const BUGFIX_HEADING = /^(current|expected|unchanged)\s+behaviou?rs?\b/i
const BUGFIX_ITEM = /^ {0,3}[-*+][ \t]+(?:\*\*|__)?([CEU])(\d+)(?:\*\*|__)?[ \t]*[:.)][ \t]*(?:\*\*|__)?[ \t]*(.*)$/
const BULLET_ITEM = /^ {0,3}[-*+][ \t]+(.*)$/

type BugfixSection = "current" | "expected" | "unchanged"
type BugfixLetter = "C" | "E" | "U"

const LETTER_OF_SECTION: Record<BugfixSection, BugfixLetter> = { current: "C", expected: "E", unchanged: "U" }
const SECTION_OF_LETTER: Record<BugfixLetter, BugfixSection> = { C: "current", E: "expected", U: "unchanged" }

/** Text after a `# Requirements:` / `# Bugfix:` heading's label, or the whole heading. */
function documentTitle(text: string, label: RegExp): string {
	return text.replace(label, "").trim() || text.trim()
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

	finish(): void {
		if (this.current) this.onDone(this.current)
		this.current = undefined
	}
}

function duplicate(code: "SPEC101", line: number, message: string): SpecDiagnostic {
	return { code, severity: "error", line, message }
}

export function parseRequirements(text: string): SpecRequirementsFile {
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
				title = documentTitle(heading.text, /^requirements(?:\s+document)?\s*:?\s*/i)
				continue
			}
			const match = REQUIREMENT_HEADING.exec(heading.text)
			if (match && heading.level >= 2 && heading.level <= 4) {
				closeRequirement(line.number - 1)
				const id = String(Number(match[1]))
				requirement = {
					id,
					title: (match[2] ?? "").trim(),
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
							`Requirement ${id} is defined twice (first at line ${first}). IDs are what is written, so nothing was renumbered: renumber explicitly and update every _Requirements:_ that names its criteria.`,
						),
					)
				}
				continue
			}
			if (requirement && ACCEPTANCE_HEADING.test(heading.text)) {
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
		if (ACCEPTANCE_LABEL.test(line.text)) {
			reader.finish()
			inCriteria = true
			continue
		}
		const story = USER_STORY.exec(line.text)
		if (story) {
			reader.finish()
			requirement.userStory = story[1]!.trim()
			continue
		}
		if (inCriteria && line.text.trim() && !criteriaText.has(requirement)) criteriaText.set(requirement, line.number)
		const item = inCriteria ? NUMBERED_ITEM.exec(line.text) : undefined
		if (item) {
			reader.start({
				id: `${requirement.id}.${Number(item[1])}`,
				kind: "acceptance",
				text: item[2]!.trim(),
				line: line.number,
				endLine: line.number,
				requirement: requirement.id,
			})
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
			diagnostics.push({
				code: "SPEC112",
				severity: "error",
				line: line.number,
				message: `This criterion is numbered ${Number(explicit[1])}.${Number(explicit[2])} under Requirement ${requirement.id}, so it is not read as a criterion. Number it ${requirement.id}.<n>, or write it as a numbered item ("1. WHEN …").`,
			})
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
			message: `Requirement ${req.id} has Acceptance Criteria, but none is a numbered item, so it has no criteria. Write each one as "1. WHEN …", "2. IF …", and so on.`,
		})
	}
	// A requirement section ends where the last non-blank line of it is.
	for (const req of requirements) {
		while (req.endLine > req.line && !lines[req.endLine - 1]!.text.trim()) req.endLine--
	}
	return { kind: "requirements", title, requirements, criteria, diagnostics }
}

export function parseBugfix(text: string): SpecBugfixFile {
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
				title = documentTitle(heading.text, /^bug\s*fix(?:\s+spec)?\s*:?\s*/i)
				continue
			}
			const match = BUGFIX_HEADING.exec(heading.text)
			section = match ? (match[1]!.toLowerCase() as BugfixSection) : undefined
			continue
		}
		if (line.fenced) {
			reader.finish()
			continue
		}
		if (!section) continue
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
	return { kind: "bugfix", title, criteria, diagnostics }
}

function sectionTitle(section: BugfixSection): string {
	return `${section[0]!.toUpperCase()}${section.slice(1)} Behavior`
}
