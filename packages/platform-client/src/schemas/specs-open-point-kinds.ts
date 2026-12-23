/** The kinds and states of an open point (`specs-open-points.ts`), apart from it because a requirement's source names them too. */

/**
 * `contradiction`: two sources, or a source and a document, say different things. `assumption` (REG-4): nobody knows the
 * answer yet, and the team goes on with a guess. `behaviour` (RUL-4): a rule of a feature, which says what the product
 * does today, looks wrong beside what somebody else says.
 */
export const OPEN_POINT_KINDS = ['contradiction', 'assumption', 'behaviour'] as const
export type OpenPointKind = (typeof OPEN_POINT_KINDS)[number]

/** A contradiction and a rule that looks wrong end `decided`, an assumption `confirmed` or `wrong`, all `dismissed` when there was nothing to settle. */
export const OPEN_POINT_STATES = ['proposed', 'open', 'decided', 'confirmed', 'wrong', 'dismissed'] as const
export type OpenPointState = (typeof OPEN_POINT_STATES)[number]
/** The states a point ends in with an answer. */
export const OPEN_POINT_SETTLED_STATES = ['decided', 'confirmed', 'wrong'] as const satisfies readonly OpenPointState[]
/** RUL-4: what a person says of a rule that looks wrong: it stays so (`keep`), the code is wrong (`fix`), or nobody can say yet (`unknown`: the point stays open, with an owner and a date). */
export const RULE_VERDICTS = ['keep', 'fix', 'unknown'] as const
export type RuleVerdict = (typeof RULE_VERDICTS)[number]
/**
 * RUL-4: what the decision that a rule is wrong waits for: `bug`: its bug is open; `declined`: it was declined; `no_bug`:
 * there is none (no longer); `code`: it is resolved, and the lines of code are as they were; `wording`: they are changed,
 * so the rule needs new words; `suggested`: those are suggested in the document; `done`: the rule has other words.
 */
export const RULE_FIX_STAGES = ['no_bug', 'bug', 'declined', 'code', 'wording', 'suggested', 'done'] as const
export type RuleFixStage = (typeof RULE_FIX_STAGES)[number]

/** Whether a point ended with an answer. */
export const isSettledPoint = (state: OpenPointState): boolean => (OPEN_POINT_SETTLED_STATES as readonly OpenPointState[]).includes(state)
