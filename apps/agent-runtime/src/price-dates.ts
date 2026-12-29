/** Since when a price that people wrote down counts for a model, and who wrote it (CNX-2, #2010). For the page "Models", from the changes of the settings `models.<role>`. */
import { type PartSince, PartsSince } from '@nexgile/agent-runtime/area-settings'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { everyModel, type ModelChoice, ownPrices } from '@nexgile/agent-runtime/models'
import type { AreaSettingsNow } from './area-settings/kinds.ts'

/** The price of this model at this connection, as one text. Two that cost the same give the same text, also where one of them leaves out what goes without saying. */
const partOf = (one: Pick<ModelChoice, 'connection' | 'model' | 'prices'>): string => JSON.stringify([one.connection, one.model, ownPrices({ ...one, ...(one.prices && { prices: { ...one.prices, above: one.prices.above ?? [] } }) } as ModelChoice)])

const isObject = (value: Json | undefined): value is { [key: string]: Json } => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Every model of a saved value that has a price. An old one is read too when this version, or what else the area has now, would refuse it. */
export function pricesIn(value: Json): string[] {
  if (!isObject(value)) return []
  const { next, levels } = value
  const models = [value, ...(Array.isArray(next) ? next : []), ...(isObject(levels) ? Object.values(levels) : [])]
  return models.flatMap((one) => (isObject(one) && isObject(one.prices) && typeof one.connection === 'string' && typeof one.model === 'string' ? [partOf(one as unknown as ModelChoice)] : []))
}

export class PriceDates {
  private readonly since: PartsSince

  constructor(private readonly areaSettings: AreaSettingsNow, private readonly choicesOfFile: (area: string) => Readonly<Record<string, ModelChoice>>) {
    this.since = new PartsSince({ changes: areaSettings, startsWith: 'models.', partsOf: pricesIn })
  }

  /** Null: the price stands in the settings file, or the model has none of its own. */
  async of(area: string): Promise<(role: string, one: ModelChoice) => Pick<PartSince, 'at' | 'by'> | null> {
    const [since, stored, file] = [await this.since.of(area), this.areaSettings.stored(area), this.choicesOfFile(area)]
    return (role, one) => {
      const newest = stored.get(`models.${role}`)
      if (!one.prices || !newest || newest.not || newest.row.value === null) return null
      const found = since.get(`models.${role}`)?.get(partOf(one))
      if (!found) return null
      // whoever changes another part of what the file says saves its price with it
      if (found.isOfFirst && Object.hasOwn(file, role) && everyModel(file[role]!).some((there) => there.prices && partOf(there) === partOf(one))) return null
      return { at: found.at, by: found.by }
    }
  }
}
