/** The kinds and states of an open point (`specs-open-points.ts`), apart from it because a requirement's source names them too. */

/**
 * `contradiction`: two sources, or a source and a document, say different things. `assumption` (REG-4): nobody knows the
 * answer yet, and the team goes on with a guess. `behaviour` (RUL-4): a rule of a feature, which says what the product
 * does today, looks wrong beside what somebody else says. `oddity` (IMP-7): something the product does that looks wrong and
 * that somebody may rely on, named by its lines of code: no rule of a feature says it.
 */
export const OPEN_POINT_KINDS = ['contradiction', 'assumption', 'behaviour', 'oddity'] as const
export type OpenPointKind = (typeof OPEN_POINT_KINDS)[number]

/** A point's name in a project, `OP-12`: in its address, in documents and for agents. */
export const openPointKey = (number: number): string => `OP-${number}`

/** What is on the page Oddities: what the product does today and looks wrong, whether a rule of a feature says it or not. */
export const ODDITY_KINDS = ['behaviour', 'oddity'] as const satisfies readonly OpenPointKind[]
export const isOddityKind = (kind: OpenPointKind): boolean => (ODDITY_KINDS as readonly OpenPointKind[]).includes(kind)

/** A contradiction and what looks wrong end `decided`, an assumption `confirmed` or `wrong`, all `dismissed` when there was nothing to settle. */
export const OPEN_POINT_STATES = ['proposed', 'open', 'decided', 'confirmed', 'wrong', 'dismissed'] as const
export type OpenPointState = (typeof OPEN_POINT_STATES)[number]
/** The states a point ends in with an answer. */
export const OPEN_POINT_SETTLED_STATES = ['decided', 'confirmed', 'wrong'] as const satisfies readonly OpenPointState[]
/** RUL-4, IMP-7: what a person says of a rule or an oddity: it stays so (`keep`), the code is wrong (`fix`), or nobody can say yet (`unknown`: the point stays open, with an owner and a date). */
export const RULE_VERDICTS = ['keep', 'fix', 'unknown'] as const
export type RuleVerdict = (typeof RULE_VERDICTS)[number]
/**
 * RUL-4: what the decision that a rule is wrong waits for: `bug`: its bug is open; `declined`: it was declined; `no_bug`:
 * there is none (no longer); `code`: it is resolved, and the lines of code are as they were; `wording`: they are changed,
 * so the rule needs new words; `suggested`: those are suggested in the document; `done`: the rule has other words.
 */
export const RULE_FIX_STAGES = ['no_bug', 'bug', 'declined', 'code', 'wording', 'suggested', 'done'] as const
export type RuleFixStage = (typeof RULE_FIX_STAGES)[number]

/** The words of a rule, as they are kept (`FEATURE_RULE_LIMITS`). */
export const RULE_WORDS_CHARS = 4_000

/** Whether a point ended with an answer. */
export const isSettledPoint = (state: OpenPointState): boolean => (OPEN_POINT_SETTLED_STATES as readonly OpenPointState[]).includes(state)
