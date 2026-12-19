import type { SpecCriterion, SpecDocument } from "./schema.ts"
import { normalizeCriterionId } from "../../requirement-ids.ts"

/**
 * A spec's criteria and how other files name them. Re-exported by `lint.ts`;
 * a module of its own so the property linter (`pbt/lint.ts`), which `lint.ts`
 * calls, can use them without an import cycle.
 */

/** Criteria of a spec, from requirements.md and bugfix.md, with the file each came from. */
export function specCriteria(doc: SpecDocument): { criterion: SpecCriterion; file: "requirements" | "bugfix" }[] {
	return [
		...(doc.requirements?.criteria ?? []).map((criterion) => ({ criterion, file: "requirements" as const })),
		...(doc.bugfix?.criteria ?? []).map((criterion) => ({ criterion, file: "bugfix" as const })),
	]
}

/**
 * A `_Requirements:_` (or `_Validates:_`) entry as an ID of this spec: `cart:2.3` in spec `cart` is `2.3`. A stable
 * criterion ID is kept in capitals, as the grammar keeps it (`ac-chk-001.2` names `AC-CHK-001.2`; GRN-9).
 */
export function specOwnCriterionId(doc: Pick<SpecDocument, "name">, entry: string): string {
	const prefix = `${doc.name}:`
	return normalizeCriterionId(entry.startsWith(prefix) ? entry.slice(prefix.length) : entry)
}
