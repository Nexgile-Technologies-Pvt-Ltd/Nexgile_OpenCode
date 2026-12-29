/**
 * What an organisation or an area asks of every answer of its agents (SAF-5, docs/agents/sources-of-answers.md): the least share of the sentences that
 * need a source, and what becomes of an answer under it. An agent can ask for the same by itself, in its file.
 */
import { z } from 'zod'
import { BELOW, type Below, LeastSchema, USUAL_BELOW, USUAL_LEAST } from '../schema/answer-sources.ts'

export interface SourcesRule {
  /** "0.8" for 80 %. */
  least: string
  below: Below
}

export const SourcesRuleSchema = z.strictObject({ least: LeastSchema.optional(), below: z.enum(BELOW).optional() })

/** What nobody has written is as in the file of an agent. */
export const sourcesRuleOf = ({ least = USUAL_LEAST, below = USUAL_BELOW }: z.input<typeof SourcesRuleSchema>): SourcesRule => ({ least, below })

/** From the one that lets the most through on: only with `say_so` an answer goes on without a source and without a person. */
export const BELOW_ORDER = ['say_so', 'try_again', 'person'] as const satisfies readonly Below[]

/** `0.8` and `0.80` are the same share. */
const higher = (a: string, b: string): string => (Number(b) > Number(a) ? b : a)

/** Two rules for the same answers: of each part the stricter one. */
export function joinSourcesRules(a: SourcesRule | null, b: SourcesRule | null): SourcesRule | null {
  if (!a || !b) return a ?? b
  return { least: higher(a.least, b.least), below: BELOW_ORDER.indexOf(b.below) > BELOW_ORDER.indexOf(a.below) ? b.below : a.below }
}

/** What `is` lets through and `was` does not. */
export function looserSources(was: SourcesRule | null, is: SourcesRule | null): Array<'all' | 'least' | 'below'> {
  if (!was) return []
  if (!is) return ['all']
  return [...(Number(is.least) < Number(was.least) ? ['least' as const] : []), ...(BELOW_ORDER.indexOf(is.below) < BELOW_ORDER.indexOf(was.below) ? ['below' as const] : [])]
}

/**
 * An agent that asks for sources by itself, under a rule. The higher share holds. With `person` and with `try_again` nobody but a person lets an answer
 * go on that has too few sources, so the agent keeps its own way unless it says `say_so` and the rule does not.
 */
export const underSourcesRule = (own: SourcesRule, rule: SourcesRule | null): SourcesRule =>
  rule === null ? own : { least: higher(own.least, rule.least), below: own.below === 'say_so' ? rule.below : own.below }
