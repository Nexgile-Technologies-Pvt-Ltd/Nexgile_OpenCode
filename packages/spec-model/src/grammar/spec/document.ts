import type { SpecDocument, SpecFiles, SpecMeta } from "./schema.ts"
import { parseDesign } from "./design.ts"
import { parseBugfix, parseRequirements, type SpecParseOptions } from "./requirements.ts"
import { parseTasks } from "./tasks.ts"

/**
 * Parse every file a spec has. The type comes from `spec.json`, or, without
 * one (a Kiro spec, a hand-made folder), from whether `bugfix.md` exists.
 * LNG-3: `options.language` is the project's language.
 */
export function parseSpec(
	name: string,
	files: SpecFiles,
	meta?: Pick<SpecMeta, "type" | "workflow">,
	options?: SpecParseOptions,
): SpecDocument {
	return {
		name,
		type: meta?.type ?? (files.bugfix !== undefined ? "bugfix" : "feature"),
		...(meta?.workflow ? { workflow: meta.workflow } : {}),
		...(files.requirements !== undefined ? { requirements: parseRequirements(files.requirements, options) } : {}),
		...(files.bugfix !== undefined ? { bugfix: parseBugfix(files.bugfix, options) } : {}),
		...(files.design !== undefined ? { design: parseDesign(files.design) } : {}),
		...(files.tasks !== undefined ? { tasks: parseTasks(files.tasks) } : {}),
	}
}
