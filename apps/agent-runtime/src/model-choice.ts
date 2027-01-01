/**
 * What Studio hears of the models of an area for tests, so that it can propose one for a new agent (BLD-2, docs/agents/models.md#studio-proposes-one): what each role costs, how much
 * it reads and writes, what it can do, the labels of its connection, and how soon it begins. An administrator turns it on with the part `model_choice`.
 */
import { timesOfModels } from '@nexgile/agent-runtime/store'
import type { FactsOfModels } from '@nexgile/agent-runtime/studio-link'
import type { StudioLinkModelFacts } from '@nexgile/agent-spec/studio-link'
import { hasFeature } from './features.ts'
import { errorWords } from './log.ts'
import { catalogueOf } from './model-catalogue.ts'
import type { Runtime } from './runtime.ts'

/** The page of the models reads lists and tests, and Studio is asked every few seconds. */
const KNOWN_FOR_MS = 5 * 60_000
const TIMES_OF_DAYS = 30
/** Out of fewer calls no time is told. */
const LEAST_CALLS = 3

type Base = Parameters<typeof catalogueOf>[0] & Pick<Runtime, 'log'>
const NONE: FactsOfModels = { of: new Map(), rates: {} }

export function modelFactsForStudio(runtimeOf: () => Base): (area: string) => Promise<FactsOfModels> {
  const known = new Map<string, { at: number; settings: unknown; facts: FactsOfModels }>()
  return async (area) => {
    const runtime = runtimeOf()
    const its = runtime.settings.areas.find(({ id }) => id === area)
    if (!its?.forTests || !hasFeature(runtime.settings, area, 'model_choice')) return NONE
    const now = runtime.clock.now().getTime()
    // whoever gives a role another model wants to see it in Studio at once
    const settings = runtime.areaSettings.of(area, 'models')
    const before = known.get(area)
    if (before && before.settings === settings && Math.abs(now - before.at) < KNOWN_FOR_MS) return before.facts
    try {
      const facts = await factsOf(runtime, area)
      known.set(area, { at: now, settings, facts })
      return facts
    } catch (err) {
      // the connection with Studio does not hang on it
      runtime.log.warn('studio_model_facts_failed', { area, ...errorWords(err) })
      return before?.settings === settings ? before.facts : NONE
    }
  }
}

async function factsOf(runtime: Base, area: string): Promise<FactsOfModels> {
  const now = runtime.clock.now()
  const [{ models, connections }, times] = await Promise.all([
    catalogueOf(runtime, area),
    runtime.store.inArea(area, (tx) => timesOfModels(tx, { days: TIMES_OF_DAYS, now }), 'studio.model_facts'),
  ])
  const lines = new Map(connections.map(({ name }, index) => [name, index]))
  const labels = new Map(connections.map((one) => [one.name, one.labels]))
  const found = new Map<string, StudioLinkModelFacts>()
  for (const one of models) {
    for (const { role, as, price } of one.usedIn) {
      // the one that a call begins with
      if (as !== 'first' || !lines.has(one.connection)) continue
      const time = times.find(({ connection, model, day }) => connection === one.connection && model === one.model && day === null)?.firstWord
      found.set(role, {
        ...(price && { price: { input: price.input, output: price.output } }),
        ...(one.reads !== null && { reads: one.reads }),
        ...(one.answers !== null && { answers: one.answers }),
        ...(one.tools && { tools: one.tools.yes }),
        ...(one.pictures && { pictures: one.pictures.yes }),
        labels: [...labels.get(one.connection)!], line: lines.get(one.connection)!,
        ...(one.ends && { ends: one.ends.day }),
        ...(time && time.of >= LEAST_CALLS && { firstWordMs: Math.round(time.half) }),
      })
    }
  }
  // the budgets of agents may be in the currency of the company
  return { of: found, rates: runtime.settings.models.exchangeRates }
}
