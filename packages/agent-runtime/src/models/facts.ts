/**
 * What an area knows about a model that the list of the program does not say, or says wrongly (MDL-4): its price, its sizes, what it can and when it ends.
 * It holds for the model at one connection, whatever role it has. What the settings say of the model in a role comes first, then this, then the list.
 */
import { z } from 'zod'
import { endOfModel, type EndOfModel } from './end-of-life.ts'
import { type ModelChoice, modelChoice, type RoleLevels } from './settings.ts'

/** The name of an entry. What it is about stands in its value, because the name of a model can have any sign in it. */
export const FACTS_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
/** Of one area. */
export const MOST_FACTS = 1_000

/** What a role has too, and takes from here when it says nothing itself. */
const OF_ROLES = ['prices', 'contextTokens', 'maxOutputTokens', 'sees'] as const

export const modelFacts = modelChoice
  .pick({ connection: true, model: true, prices: true, contextTokens: true, maxOutputTokens: true, sees: true })
  .extend({
    /** It can call tools. Without it, the list that comes with the program and the test of the model say so. */
    tools: z.boolean().optional(),
    /** Its answer comes piece by piece. */
    streams: z.boolean().optional(),
    /** The last day on which it works, such as `2027-01-22`. */
    ends: z.iso.date('write the day such as 2027-01-22').optional(),
    /** What to take in its place. */
    instead: z.string().min(1).max(2048).optional(),
  })
  .strict()
  .superRefine((facts, context) => {
    const { connection: _, model: __, ...said } = facts
    if (Object.values(said).every((one) => one === undefined)) context.addIssue({ code: 'custom', message: 'says nothing about the model. Write its price, its sizes, what it can, or its last day' })
  })
export type ModelFacts = z.output<typeof modelFacts>
/** By the name of the entry. */
export type FactsOfArea = Readonly<Record<string, ModelFacts>>

type OneModel = Pick<ModelChoice, 'connection' | 'model'>
export const factsOf = (facts: FactsOfArea, { connection, model }: OneModel): ModelFacts | undefined =>
  Object.values(facts).find((one) => one.connection === connection && one.model === model)

/** Two entries about the same model, by their names. */
export const twiceInFacts = (facts: FactsOfArea): Array<{ key: string; other: string }> => {
  const seen = new Map<string, string>()
  return Object.entries(facts).flatMap(([key, { connection, model }]) => {
    const [about, other] = [JSON.stringify([connection, model]), seen.get(JSON.stringify([connection, model]))]
    if (other === undefined) seen.set(about, key)
    return other === undefined ? [] : [{ key, other }]
  })
}

/** The models of each role with what the area knows about them. So a run, a budget and every page have the same price. */
export function withFacts(choices: Readonly<Record<string, ModelChoice>>, facts: FactsOfArea): Readonly<Record<string, ModelChoice>> {
  if (Object.keys(facts).length === 0) return choices
  const byModel = new Map(Object.values(facts).map((one) => [JSON.stringify([one.connection, one.model]), one]))
  const filled = <One extends OneModel>(one: One): One => {
    const known = byModel.get(JSON.stringify([one.connection, one.model]))
    if (!known) return one
    return { ...one, ...Object.fromEntries(OF_ROLES.flatMap((name) => ((one as Partial<ModelFacts>)[name] === undefined && known[name] !== undefined ? [[name, known[name]]] : []))) }
  }
  const ofLevels = (levels: RoleLevels): RoleLevels => ({ ...levels, easy: filled(levels.easy), ...(levels.hard && { hard: filled(levels.hard) }), ...(levels.decides && { decides: filled(levels.decides) }) })
  return Object.fromEntries(Object.entries(choices).map(([role, choice]) => [role, { ...filled(choice), ...(choice.next && { next: choice.next.map(filled) }), ...(choice.levels && { levels: ofLevels(choice.levels) }) }]))
}

/** When a model ends: what the area says comes before the page of its vendor. `from`: who says it. */
export function endFor(connection: Parameters<typeof endOfModel>[0], one: OneModel & Pick<ModelChoice, 'knownAs'>, facts: FactsOfArea): (EndOfModel & { from: 'settings' | 'list' }) | null {
  const own = factsOf(facts, one)
  if (own?.ends !== undefined) return { day: own.ends, isFixed: true, instead: own.instead ?? null, from: 'settings' }
  // a name with its day can end earlier than the one without it, which moves on to a newer model
  const ofItsDay = one.knownAs !== undefined && one.model.startsWith(`${one.knownAs}-`) ? endOfModel(connection, one.model) : null
  const listed = ofItsDay ?? endOfModel(connection, one.knownAs ?? one.model)
  return listed && { ...listed, instead: own?.instead ?? listed.instead, from: 'list' }
}
