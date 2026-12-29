/** Since when a price that people wrote down counts for a model, and who wrote it (CNX-2, #2010). For the page "Models", from the changes of the settings `models.<role>` and `modelFacts.<name>`. */
import { type PartSince, PartsSince } from '@nexgile/agent-runtime/area-settings'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { everyModel, type FactsOfArea, type ModelChoice, ownPrices } from '@nexgile/agent-runtime/models'
import type { AreaSettingsNow } from './area-settings/kinds.ts'

/** The price of this model at this connection, as one text. Two that cost the same give the same text, also where one of them leaves out what goes without saying. */
const partOf = (one: Pick<ModelChoice, 'connection' | 'model' | 'prices'>): string => JSON.stringify([one.connection, one.model, ownPrices({ ...one, ...(one.prices && { prices: { ...one.prices, above: one.prices.above ?? [] } }) } as ModelChoice)])

const isSame = (a: Pick<ModelChoice, 'connection' | 'model'>, b: Pick<ModelChoice, 'connection' | 'model'>): boolean => a.connection === b.connection && a.model === b.model

const isObject = (value: Json | undefined): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every model of a saved value that has a price. An old one is read too when this version, or what else the area has now, would refuse it. */
export function pricesIn(value: Json): string[] {
  if (!isObject(value)) return []
  const { next, levels } = value
  const models = [value, ...(Array.isArray(next) ? next : []), ...(isObject(levels) ? Object.values(levels) : [])]
  return models.flatMap((one) => (isObject(one) && isObject(one.prices) && typeof one.connection === 'string' && typeof one.model === 'string' ? [partOf(one as unknown as ModelChoice)] : []))
}

/** What the settings file of an area says itself. */
export interface OfFile {
  choices: Readonly<Record<string, ModelChoice>>
  facts: FactsOfArea
}

export class PriceDates {
  private readonly since: PartsSince
  private readonly sinceFacts: PartsSince

  constructor(private readonly areaSettings: AreaSettingsNow, private readonly ofFile: (area: string) => OfFile) {
    this.since = new PartsSince({ changes: areaSettings, startsWith: 'models.', partsOf: pricesIn })
    // what an area knows about a model has its price in the same form
    this.sinceFacts = new PartsSince({ changes: areaSettings, startsWith: 'modelFacts.', partsOf: pricesIn })
  }

  /** `role`: null for a model outside of every role. Null: the price stands in the settings file, or the model has none of its own. */
  async of(area: string): Promise<(role: string | null, one: ModelChoice) => Pick<PartSince, 'at' | 'by'> | null> {
    const [since, sinceFacts] = [await this.since.of(area), await this.sinceFacts.of(area)]
    const [stored, file, own, facts] = [this.areaSettings.stored(area), this.ofFile(area), this.areaSettings.ownOf(area, 'models'), this.areaSettings.of(area, 'modelFacts')]
    const holds = (name: string): boolean => {
      const newest = stored.get(name)
      return newest !== undefined && !newest.not && newest.row.value !== null
    }
    const ofFacts = (one: ModelChoice): Pick<PartSince, 'at' | 'by'> | null => {
      const key = Object.keys(facts).find((name) => isSame(facts[name]!, one))
      const found = key !== undefined && holds(`modelFacts.${key}`) ? sinceFacts.get(`modelFacts.${key}`)?.get(partOf(one)) : undefined
      if (!found) return null
      const there = Object.hasOwn(file.facts, key!) ? file.facts[key!]! : null
      return found.isOfFirst && there?.prices && partOf(there) === partOf(one) ? null : { at: found.at, by: found.by }
    }
    return (role, one) => {
      if (!one.prices) return null
      // a role without a price of its own has the one that the area knows
      const written = role !== null && Object.hasOwn(own, role) ? everyModel(own[role]!).some((there) => there.prices && isSame(there, one)) : false
      if (!written) return ofFacts(one)
      const found = holds(`models.${role}`) ? since.get(`models.${role}`)?.get(partOf(one)) : undefined
      if (!found) return null
      // whoever changes another part of what the file says saves its price with it
      if (found.isOfFirst && Object.hasOwn(file.choices, role!) && everyModel(file.choices[role!]!).some((there) => there.prices && partOf(there) === partOf(one))) return null
      return { at: found.at, by: found.by }
    }
  }
}
