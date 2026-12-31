/**
 * What the searches for something else than weaknesses find (SCN-5): their areas in the list of findings, and the kinds of each. A kind is one thing that is repaired
 * in one way. A new one needs its name in `en.json` (`web.security.kind.<id>`), and its words for the agents in platform-api (security/search/profiles).
 */
export const QUALITY_KINDS = {
  /** Work that grows with the data, or that makes others wait. */
  speed: ['query_in_loop', 'call_in_loop', 'work_in_loop', 'large_answer', 'repeated_work', 'blocking_work', 'whole_table_read'],
  /** Code that nothing uses. */
  unused: ['unused_file', 'unused_code', 'only_tests_use', 'never_sent'],
  /** Behaviour that no test looks at. */
  tests: ['untested_rule', 'untested_failure', 'untested_limit', 'untested_access', 'test_checks_nothing'],
  /** What stops people who use a keyboard or a screen reader. */
  accessibility: ['no_name', 'no_keyboard', 'field_without_label', 'focus_lost', 'not_announced', 'wrong_structure', 'only_seen', 'low_contrast'],
} as const satisfies Record<string, readonly string[]>

export type QualityArea = keyof typeof QUALITY_KINDS
export type QualityKind = (typeof QUALITY_KINDS)[QualityArea][number]
export const QUALITY_AREAS = Object.keys(QUALITY_KINDS) as QualityArea[]
export const isQualityArea = (area: string): area is QualityArea => Object.hasOwn(QUALITY_KINDS, area)
