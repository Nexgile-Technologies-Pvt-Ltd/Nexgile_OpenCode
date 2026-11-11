// Copied from the Nexgile Coding Agent (packages/types/src/spec/constants.ts at f23a485) for the built-in modes (MSH-02); keep the text in step with it.
/**
 * Spec limits and reserved names. This module imports nothing, so Spec mode's
 * instructions (`spec-workflow-prompt.ts`, loaded by `mode.ts`) can quote them
 * without an import cycle through `batch.ts`.
 */

/** Spec mode's slug: the one mode that writes specs, and the only one offered `spec_checkpoint`. */
export const SPEC_MODE_SLUG = "spec"

/** A bugfix spec above this many criteria is bigger than a defect needs (SPEC105). */
export const SPEC_BUGFIX_MAX_CRITERIA = 8

/** A Quick spec above this many requirements is bigger than a quick change needs (SPEC105). */
export const SPEC_QUICK_MAX_REQUIREMENTS = 6

/**
 * design.md's correctness properties live under this `##` heading, and it is
 * used for nothing else (`pbt/properties.ts` reads them).
 */
export const SPEC_CORRECTNESS_PROPERTIES_HEADING = "Correctness Properties"
