import type { SpecDesignFile, SpecHeading } from "./schema.ts"
import { specHeadings, specLines } from "./lines.ts"
import { readCorrectnessProperties } from "./pbt/properties.ts"

/**
 * design.md is free Markdown (Overview, Architecture, Components and
 * Interfaces, Data Models, Error Handling, Testing Strategy are recommended;
 * Mermaid is allowed). The parser returns its headings with the line range of
 * each section, which is what later features build on, and the properties of
 * its `## Correctness Properties` section (`pbt/properties.ts`).
 */

export function parseDesign(text: string): SpecDesignFile {
	const lines = specLines(text)
	const headings = specHeadings(lines)
	const first = headings.find((heading) => heading.level === 1)
	const title = first ? first.text.replace(/^design(?:\s+document)?\s*:?\s*/i, "").trim() || first.text : undefined
	const { properties, diagnostics } = readCorrectnessProperties(lines, headings)
	return { kind: "design", title, headings, lineCount: lines.length, properties, diagnostics }
}

/** The first heading whose text is `name` (case and surrounding spaces ignored), at `level` when given. */
export function findSpecDesignSection(design: SpecDesignFile, name: string, level?: number): SpecHeading | undefined {
	const wanted = name.trim().toLowerCase()
	return design.headings.find(
		(heading) => heading.text.trim().toLowerCase() === wanted && (level === undefined || heading.level === level),
	)
}
