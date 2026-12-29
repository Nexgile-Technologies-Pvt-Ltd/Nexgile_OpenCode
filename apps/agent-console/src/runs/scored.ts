/** What a step that works with scores came to (FLW-6), as a person reads it: each class with its score, the list in its order, the answer that was good enough. And of a step that plans its own work, what came of its jobs. */
import type { Json } from '@nexgile/agent-runtime/contracts'
import { keyNamed, type TextKey } from '../i18n/index.ts'
import { nameIn } from './types.ts'
import { type Fact, placeOf, shortened, type Words } from './words.ts'

type Fields = Readonly<Record<string, Json | undefined>>
const isFields = (value: Json | undefined): value is Fields & Json => typeof value === 'object' && value !== null && !Array.isArray(value)
const fieldsOf = (value: Json | undefined): Fields[] => (Array.isArray(value) ? value.filter(isFields) : [])
const textOf = (value: Json | undefined): string => (typeof value === 'string' ? value : '')

/** More of a list nobody reads in a story. The whole of it is in the event. */
const FIRST = 8
const LONGEST_ENTRY = 160

/** Why nobody works on a plan any more: of the output of a step that plans its own work (FLW-7). */
const PLAN_STOPPED: Readonly<Record<string, TextKey>> = {
  enough: 'runs.scored.plan.enough', rounds: 'runs.scored.plan.rounds', budget: 'runs.scored.plan.budget', time: 'runs.scored.plan.time', planner: 'runs.scored.plan.planner',
}
const STOPPED: Readonly<Record<string, TextKey>> = { good: 'runs.scored.stopped.good', most: 'runs.scored.stopped.most', no_gain: 'runs.scored.stopped.no_gain', budget: 'runs.scored.stopped.budget' }

/** Null: the step is of another kind, or its output is not all there. Then its output is shown field by field. */
export function scoredFacts(stepKey: string, output: Json, words: Words): Fact[] | null {
  const step = nameIn(words.names.steps, placeOf(stepKey).id)
  if (!isFields(output)) return null
  const score = (value: Json | undefined): string => (/^-?\d+(\.\d+)?$/.test(textOf(value)) ? words.number(textOf(value)) : textOf(value))
  const first = (label: TextKey, all: Fact['values']): Fact => ({ label: words.t(label), values: all.slice(0, FIRST), ...(all.length > FIRST && { more: words.t('runs.scored.more', { count: all.length - FIRST }) }) })
  switch (step?.kind) {
    case 'classify': {
      const scores = fieldsOf(output.scores)
      if (scores.length === 0) return null
      const titleOf = (id: string): string => nameIn(step.classes ?? {}, id) ?? id
      return words.facts(
        first('runs.scored.classes', scores.map((one) => ({ name: titleOf(textOf(one.class)), value: score(one.score) }))),
        typeof output.said === 'string' ? words.fact('runs.scored.said', score(output.said)) : null, words.fact('runs.fact.reason', textOf(output.reason)),
      )
    }
    case 'rank': {
      if (!Array.isArray(output.entries)) return null
      const entries = fieldsOf(output.entries)
      if (entries.length === 0) return words.facts(words.fact('runs.fact.output', words.t('runs.scored.nothing')))
      const wordsOf = (entry: Json | undefined): string => shortened(words.fact('runs.fact.output', entry ?? null)?.values.map(({ value }) => value).join(' · ') ?? words.t('runs.none'), LONGEST_ENTRY)
      return [first('runs.scored.order', entries.map((one) => ({ name: String(one.place), value: words.t('runs.scored.entry', { entry: wordsOf(one.entry), score: score(one.score) }) })))]
    }
    case 'improve': {
      if (output.best === undefined || typeof output.score !== 'string') return null
      const isOf = typeof output.most === 'string'
      return words.facts(
        words.fact('runs.scored.best', output.best), words.fact('runs.scored.score', isOf ? words.t('runs.scored.of', { score: score(output.score), most: score(output.most) }) : score(output.score)),
        Object.hasOwn(STOPPED, textOf(output.stopped)) ? words.fact('runs.scored.stopped', words.t(STOPPED[textOf(output.stopped)]!)) : null,
      )
    }
    case 'plan': {
      if (output.result === undefined || typeof output.complete !== 'boolean') return null
      const jobs = fieldsOf(output.jobs).flatMap(({ title, state, workers }) => {
        const key = keyNamed(`runs.job.${textOf(state)}`)
        return [{ name: textOf(title), value: words.t('runs.scored.job', { state: key ? words.t(key) : textOf(state), count: typeof workers === 'number' ? workers : 0 }) }]
      })
      return words.facts(
        words.fact('runs.fact.output', output.result), words.fact('runs.scored.complete', output.complete), words.fact('runs.fact.missing', Array.isArray(output.missing) && output.missing.length > 0 ? output.missing : null), jobs.length > 0 ? first('runs.fact.jobs', jobs) : null,
        Object.hasOwn(PLAN_STOPPED, textOf(output.stopped)) ? words.fact('runs.scored.stopped', words.t(PLAN_STOPPED[textOf(output.stopped)]!)) : null,
      )
    }
    default: return null
  }
}
