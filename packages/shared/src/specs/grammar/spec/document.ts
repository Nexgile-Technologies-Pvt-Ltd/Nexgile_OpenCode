import type { SpecDocument, SpecFiles, SpecMeta } from "./schema.ts"
import { parseDesign } from "./design.ts"
import { parseBugfix, parseRequirements } from "./requirements.ts"
import { parseTasks } from "./tasks.ts"

/**
 * Parse every file a spec has. The type comes from `spec.json`, or, without
 * one (a Kiro spec, a hand-made folder), from whether `bugfix.md` exists.
 */
export function parseSpec(name: string, files: SpecFiles, meta?: Pick<SpecMeta, "type" | "workflow">): SpecDocument {
	return {
		name,
		type: meta?.type ?? (files.bugfix !== undefined ? "bugfix" : "feature"),
		...(meta?.workflow ? { workflow: meta.workflow } : {}),
		...(files.requirements !== undefined ? { requirements: parseRequirements(files.requirements) } : {}),
		...(files.bugfix !== undefined ? { bugfix: parseBugfix(files.bugfix) } : {}),
		...(files.design !== undefined ? { design: parseDesign(files.design) } : {}),
		...(files.tasks !== undefined ? { tasks: parseTasks(files.tasks) } : {}),
	}
}
