/**
 * What an organisation or an area asks of every answer of its agents (SAF-5, docs/agents/sources-of-answers.md): the least share of the sentences that
 * need a source, and what becomes of an answer under it. An agent can ask for the same by itself, in its file.
 */
import { z } from 'zod'
import { type AnswerSources, type AsksMode, BELOW, type Below, type DeedsMode, LeastSchema, USUAL_BELOW, USUAL_LEAST } from '../schema/answer-sources.ts'

export interface SourcesRule {
  /** "0.8" for 80 %. */
  least: string
  below: Below
  /** What an answer says of its own work has to be true. `only`: and no other sentence needs a source. Left out: nobody looks at that by itself. */
  deeds?: DeedsMode
  /** Everything that whoever wrote has asked for is in the answer. `only`: and nothing else is looked at. Left out: nobody looks at that. */
  asks?: AsksMode
}

export const SourcesRuleSchema = z.strictObject({ least: LeastSchema.optional(), below: z.enum(BELOW).optional() })

/** What nobody has written is as in the file of an agent. */
export const sourcesRuleOf = ({ least = USUAL_LEAST, below = USUAL_BELOW }: z.input<typeof SourcesRuleSchema>): SourcesRule => ({ least, below })

/**
 * Each sentence that says that something was done, or will be done, has to be true (docs/agents/sources-of-answers.md#what-was-done). A rule of the same
 * shape says that nothing is left out that was asked (#what-was-asked).
 */
export interface WorkRule { below: Below }
export const WorkRuleSchema = z.strictObject({ below: z.enum(BELOW).optional() })
export const workRuleOf = ({ below = USUAL_BELOW }: z.input<typeof WorkRuleSchema>): WorkRule => ({ below })
/** Of the sentences about the work each one has to be true, and of what was asked nothing may be left out. So there is no other share. */
const EACH = '1'

/** The three of them together, as an answer is held against them. One word says what follows for all: the strictest one. Null: nobody asks for anything. */
export const ruleOfAnswers = (sources: SourcesRule | null, work: WorkRule | null, questions: WorkRule | null): SourcesRule | null =>
  [work && { least: EACH, below: work.below, deeds: 'only' as const }, questions && { least: EACH, below: questions.below, asks: 'only' as const }].reduce<SourcesRule | null>(joinSourcesRules, sources)

/** What an agent or a step asks for in its file. Null: for nothing. */
export const rulesOfAnswer = ({ every_sentence, what_was_done = false, every_question = false, least, below }: AnswerSources): SourcesRule | null => {
  const then = workRuleOf({ ...(below && { below }) })
  return ruleOfAnswers(every_sentence ? sourcesRuleOf({ ...(least && { least }), ...(below && { below }) }) : null, what_was_done ? then : null, every_question ? then : null)
}

/** Whether each sentence needs a source, and not only what is said of the work, or what was asked. */
const isOfSentences = ({ deeds, asks }: SourcesRule): boolean => deeds !== 'only' && asks !== 'only'

/** Of one of them or of both: the higher share of those that ask for a source for every sentence, and what else is looked at. */
function shareOfBoth(a: SourcesRule, b: SourcesRule): Omit<SourcesRule, 'below'> {
  const every = [a, b].filter(isOfSentences)
  const [hasDeeds, hasAsks] = [Boolean(a.deeds || b.deeds), Boolean(a.asks || b.asks)]
  return {
    least: every.length === 0 ? EACH : every.map(({ least }) => least).reduce(higher),
    ...(hasDeeds && { deeds: every.length === 0 ? 'only' as const : 'too' as const }),
    ...(hasAsks && { asks: every.length === 0 && !hasDeeds ? 'only' as const : 'too' as const }),
  }
}

/** From the one that lets the most through on: only with `say_so` an answer goes on without a source and without a person. */
export const BELOW_ORDER = ['say_so', 'try_again', 'person'] as const satisfies readonly Below[]

/** `0.8` and `0.80` are the same share. */
const higher = (a: string, b: string): string => (Number(b) > Number(a) ? b : a)

/** Two rules for the same answers: of each part the stricter one. */
export function joinSourcesRules(a: SourcesRule | null, b: SourcesRule | null): SourcesRule | null {
  if (!a || !b) return a ?? b
  return { ...shareOfBoth(a, b), below: BELOW_ORDER.indexOf(b.below) > BELOW_ORDER.indexOf(a.below) ? b.below : a.below }
}

export const joinWorkRules = (a: WorkRule | null, b: WorkRule | null): WorkRule | null => (!a || !b ? (a ?? b) : { below: isLooserBelow(a.below, b.below) ? a.below : b.below })
const isLooserBelow = (was: Below, is: Below): boolean => BELOW_ORDER.indexOf(is) < BELOW_ORDER.indexOf(was)

/** What `is` lets through and `was` does not. */
export function looserSources(was: SourcesRule | null, is: SourcesRule | null): Array<'all' | 'least' | 'below'> {
  if (!was) return []
  if (!is) return ['all']
  return [...(Number(is.least) < Number(was.least) ? ['least' as const] : []), ...(isLooserBelow(was.below, is.below) ? ['below' as const] : [])]
}
export const looserWork = (was: WorkRule | null, is: WorkRule | null): Array<'all' | 'below'> => (!was ? [] : !is ? ['all'] : isLooserBelow(was.below, is.below) ? ['below'] : [])

/**
 * An agent that asks for sources by itself, under a rule. The higher share holds. With `person` and with `try_again` nobody but a person lets an answer
 * go on that has too few sources, so the agent keeps its own way unless it says `say_so` and the rule does not.
 */
export const underSourcesRule = (own: SourcesRule, rule: SourcesRule | null): SourcesRule =>
  rule === null ? own : { ...shareOfBoth(own, rule), below: own.below === 'say_so' ? rule.below : own.below }
