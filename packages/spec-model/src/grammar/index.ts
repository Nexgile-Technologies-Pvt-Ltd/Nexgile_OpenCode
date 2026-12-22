/**
 * The Nexgile Coding Agent's spec grammar, ported verbatim (packages/types/src/spec and batch.ts at
 * f23a485): the parsers of requirements.md, bugfix.md, design.md and tasks.md, the EARS and
 * correctness-property linters and the batch-plan checks `lintSpec` runs. `spec_checkpoint` lints
 * with it, so a document the agent's checkpoint refuses is refused here too.
 *
 * Keep these files as they are in the agent (tabs, double quotes); only the import suffixes and the
 * mode-slug helper differ. Added here since: stable IDs (GRN-9) and criteria in German and French (LNG-3).
 */
export * from "./spec/paths.ts"
export * from "./spec/constants.ts"
export * from "./spec/schema.ts"
export { specHeadings, specLines, type SpecLine } from "./spec/lines.ts"
export * from "./spec/requirements.ts"
export * from "./spec/design.ts"
export * from "./spec/tasks.ts"
export * from "./spec/ears.ts"
export * from "./spec/graph.ts"
export * from "./spec/lint.ts"
export * from "./spec/format.ts"
export * from "./spec/document.ts"
export * from "./spec/pbt/schema.ts"
export * from "./spec/pbt/tag.ts"
export * from "./spec/pbt/properties.ts"
export * from "./spec/pbt/lint.ts"
