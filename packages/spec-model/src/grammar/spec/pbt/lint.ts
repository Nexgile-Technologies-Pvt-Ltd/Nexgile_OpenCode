import { specCriteria, specOwnCriterionId } from "../criteria.ts"
import {
	SPEC_CRITERION_ID_REGEX,
	type SpecDiagnostic,
	type SpecDocument,
	type SpecFileKind,
	type SpecTask,
} from "../schema.ts"
import { specIdList } from "../tasks.ts"
import { isCorrectnessPropertiesHeading } from "./properties.ts"
import { PBT_BUGFIX_KINDS, PBT_PROPERTY_ID_REGEX, type PbtProperty } from "./schema.ts"
import type { PbtTag } from "./tag.ts"

/**
 * The property checks across a spec's files, run by `lintSpec` (and so by
 * `spec_checkpoint`, Run all and the Problems view). The parser adds PBT103
 * and PBT107 itself; the property index adds PBT106 on the host.
 *
 * | Code   | Fires when |
 * |--------|------------|
 * | PBT101 | (error) `_Properties:_` names an unknown property |
 * | PBT102 | (error) `_Validates:_` names an unknown criterion, or is missing |
 * | PBT103 | (error) a duplicate property ID |
 * | PBT104 | a property no task tests |
 * | PBT105 | a criterion with neither a property nor a `_Not property-testable:_` note (informational) |
 * | PBT106 | a test tag that does not match its property: a `validates` list other than its `_Validates:_`, a property design.md does not define, or no test of its own (`pbtTagDiagnostics`) |
 * | PBT107 | a property written in a form this grammar cannot use as written |
 * | PBT108 | a property task whose `_Requirements:_` is not its properties' `_Validates:_`, or an optional bugfix property task |
 */

/** The property IDs a task's `_Properties:_` lines name, as written. */
export function pbtTaskProperties(task: Pick<SpecTask, "metaLines">): string[] {
	const ids: string[] = []
	for (const meta of task.metaLines) {
		const key = meta.key.trim().toLowerCase()
		if (key === "properties" || key === "property") ids.push(...specIdList(meta.value))
	}
	return [...new Set(ids)]
}

/** Tasks with a `_Properties:_` line: the property tasks. */
export function pbtPropertyTasks(doc: Pick<SpecDocument, "tasks">): SpecTask[] {
	return (doc.tasks?.tasks ?? []).filter((task) => pbtTaskProperties(task).length > 0)
}

/** The properties of a spec, each ID once (the first definition wins; PBT103 names the others). */
export function pbtProperties(doc: Pick<SpecDocument, "design">): PbtProperty[] {
	const seen = new Set<string>()
	return (doc.design?.properties ?? []).filter((property) => !seen.has(property.id) && !!seen.add(property.id))
}

/** A property by ID. */
export function pbtPropertyById(doc: Pick<SpecDocument, "design">, id: string): PbtProperty | undefined {
	return doc.design?.properties.find((property) => property.id === id)
}

/** A property's `_Validates:_` as IDs of this spec (`cart:2.3` → `2.3`), each once. */
export function pbtValidatedCriteria(
	doc: Pick<SpecDocument, "name">,
	property: Pick<PbtProperty, "validates">,
): string[] {
	return [...new Set(property.validates.map((entry) => specOwnCriterionId(doc, entry)))]
}

/** Whether design.md has the `## Correctness Properties` section. */
export function pbtHasPropertiesSection(doc: Pick<SpecDocument, "design">): boolean {
	return !!doc.design?.headings.some(isCorrectnessPropertiesHeading)
}

function metaLine(property: PbtProperty, key: string): number {
	return property.metaLines.find((meta) => meta.key.trim().toLowerCase() === key)?.line ?? property.line
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
	const x = new Set(a)
	const y = new Set(b)
	return x.size === y.size && [...x].every((item) => y.has(item))
}

export function lintPbt(doc: SpecDocument, add: (file: SpecFileKind, diagnostic: SpecDiagnostic) => void): void {
	const all = doc.design?.properties ?? []
	const properties = pbtProperties(doc)
	const byId = new Map(properties.map((property) => [property.id, property]))
	const criteria = specCriteria(doc)
	const criterionIds = new Set(criteria.map(({ criterion }) => criterion.id))
	const criteriaFile = doc.bugfix ? "bugfix.md" : "requirements.md"
	const hasCriteriaFile = !!doc.requirements || !!doc.bugfix

	// ── design.md: what each property validates, and its kind ───────────────
	for (const property of all) {
		const validates = pbtValidatedCriteria(doc, property)
		if (hasCriteriaFile) {
			if (!validates.length) {
				add("design", {
					code: "PBT102",
					severity: "error",
					line: property.line,
					message: `Property ${property.id} has no _Validates:_ line. Name the criteria it validates, such as "_Validates: 2.1, 2.3_".`,
				})
			}
			for (const id of validates) {
				if (SPEC_CRITERION_ID_REGEX.test(id) && criterionIds.has(id)) continue
				add("design", {
					code: "PBT102",
					severity: "error",
					line: metaLine(property, "validates"),
					message: `Property ${property.id} validates criterion ${id.slice(0, 40)}, which ${criteriaFile} does not define.`,
				})
			}
		}
		const kind = property.kind
		if (kind && PBT_BUGFIX_KINDS.includes(kind)) {
			if (doc.type !== "bugfix") {
				add("design", {
					code: "PBT107",
					severity: "warning",
					line: metaLine(property, "kind"),
					message: `Property ${property.id}: _Kind: ${kind}_ belongs to a bugfix spec. Use invariant, transition, error or another kind here.`,
				})
			} else {
				const letter = kind === "fix" ? "E" : "U"
				const other = validates.filter((id) => criterionIds.has(id) && !id.startsWith(letter))
				if (other.length) {
					add("design", {
						code: "PBT107",
						severity: "warning",
						line: metaLine(property, "validates"),
						message: `Property ${property.id} is a ${kind} property, which validates ${kind === "fix" ? "Expected (E)" : "Unchanged (U)"} items; it also names ${other.join(", ")}.`,
					})
				}
			}
		}
	}

	// ── tasks.md: _Properties:_ ──────────────────────────────────────────────
	const tasks = doc.tasks?.tasks ?? []
	const tested = new Set<string>()
	for (const task of tasks) {
		for (const meta of task.metaLines) {
			const key = meta.key.trim().toLowerCase()
			if (key !== "properties" && key !== "property") continue
			for (const id of specIdList(meta.value)) {
				tested.add(id)
				if (PBT_PROPERTY_ID_REGEX.test(id) && byId.has(id)) continue
				add("tasks", {
					code: "PBT101",
					severity: "error",
					line: meta.line,
					message: doc.design
						? `Task ${task.id} names property ${id.slice(0, 40)}, which design.md does not define.`
						: `Task ${task.id} names property ${id.slice(0, 40)}, but the spec has no design.md with a "## Correctness Properties" section.`,
				})
			}
		}
	}

	for (const task of pbtPropertyTasks(doc)) {
		const own = pbtTaskProperties(task)
			.map((id) => byId.get(id))
			.filter((property): property is PbtProperty => !!property)
		if (!own.length) continue
		const union = [...new Set(own.flatMap((property) => pbtValidatedCriteria(doc, property)))].filter((id) =>
			criterionIds.has(id),
		)
		const requirements = task.requirements.map((entry) => specOwnCriterionId(doc, entry))
		if (task.leaf && union.length && !sameSet(requirements, union)) {
			add("tasks", {
				code: "PBT108",
				severity: "warning",
				line:
					task.metaLines.find((meta) => meta.key.toLowerCase().startsWith("requirement"))?.line ?? task.line,
				message: `Task ${task.id} tests ${own.map((property) => property.id).join(", ")}: its _Requirements:_ should be what they validate together (${union.join(", ")}).`,
			})
		}
		if (
			doc.type === "bugfix" &&
			task.optional &&
			own.some((property) => PBT_BUGFIX_KINDS.includes(property.kind!))
		) {
			add("tasks", {
				code: "PBT108",
				severity: "warning",
				line: task.line,
				message: `Task ${task.id} tests the bug's fix and preservation properties, which a bugfix spec runs every time: remove the "*" that makes it optional.`,
			})
		}
	}

	// ── coverage ─────────────────────────────────────────────────────────────
	if (doc.tasks) {
		for (const property of properties) {
			if (property.notTestable !== undefined || tested.has(property.id)) continue
			add("design", {
				code: "PBT104",
				severity: "warning",
				line: property.line,
				message: `No task tests ${property.id}. Name it in a task's _Properties:_ line (an optional task, "- [ ]* …"), or mark it _Not property-testable: <reason>_.`,
			})
		}
	}
	if (hasCriteriaFile && pbtHasPropertiesSection(doc)) {
		const validated = new Set(properties.flatMap((property) => pbtValidatedCriteria(doc, property)))
		for (const { criterion, file } of criteria) {
			// A current-behaviour item describes the defect; nothing validates it.
			if (criterion.kind === "current" || validated.has(criterion.id)) continue
			add(file, {
				code: "PBT105",
				severity: "warning",
				line: criterion.line,
				message: `No property validates ${criterion.id}. Add one, or a property with _Not property-testable: <reason>_ when its behaviour cannot be generated; example tests still cover it.`,
			})
		}
	}
}

/** A test tag as the property index found it, in a repository-relative POSIX file. */
export interface PbtIndexedTag extends PbtTag {
	file: string
}

/**
 * PBT106, reported on design.md (`file: "design"`): test tags of this spec
 * that do not match it. A tag without a `validates` list is not checked
 * against `_Validates:_`.
 */
export function pbtTagDiagnostics(doc: SpecDocument, tags: readonly PbtIndexedTag[]): SpecDiagnostic[] {
	const out: SpecDiagnostic[] = []
	const section = doc.design?.headings.find(isCorrectnessPropertiesHeading)?.line ?? 1
	for (const tag of tags) {
		if (tag.spec !== doc.name) continue
		const where = `${tag.file}:${tag.line}`
		const property = pbtPropertyById(doc, tag.property)
		if (!property) {
			out.push({
				code: "PBT106",
				severity: "warning",
				file: "design",
				line: section,
				message: `The test tag at ${where} names ${tag.property}, which design.md does not define.`,
			})
			continue
		}
		if (tag.testName === undefined) {
			out.push({
				code: "PBT106",
				severity: "warning",
				file: "design",
				line: property.line,
				message: `The test tag of ${property.id} at ${where} is not directly above a test of its own: put it on the line above the test's declaration, one property per test.`,
			})
		}
		if (tag.validates === undefined) continue
		const expected = pbtValidatedCriteria(doc, property)
		if (!sameSet(tag.validates, expected)) {
			out.push({
				code: "PBT106",
				severity: "warning",
				file: "design",
				line: metaLine(property, "validates"),
				message: `The test tag of ${property.id} at ${where} validates ${tag.validates.join(", ") || "nothing"}, but its _Validates:_ names ${expected.join(", ") || "nothing"}. Make the two lists the same.`,
			})
		}
	}
	return out
}
