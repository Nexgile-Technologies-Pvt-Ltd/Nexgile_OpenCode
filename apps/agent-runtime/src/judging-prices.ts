/** What the models of an area cost when they judge, and whether they think before they answer. */
import type { JudgingPrices } from '@nexgile/agent-runtime/evals'
import { type ModelPrices, pricesFor } from '@nexgile/agent-runtime/models'
import type { AreaSettingsNow } from './area-settings/kinds.ts'

/** As the settings are now. The prices of the tables of the vendors are asked for once for each role. */
export function judgingPrices(areaSettings: AreaSettingsNow, area: string): JudgingPrices {
  const [models, connections] = [areaSettings.of(area, 'models'), areaSettings.of(area, 'modelConnections')]
  const known = new Map<string, ReturnType<JudgingPrices>>()
  const look: JudgingPrices = async (role) => {
    const choice = Object.hasOwn(models, role) ? models[role]! : null
    const found = choice && (await pricesFor(connections[choice.connection]!, choice)).prices
    return found && { prices: found, thinks: choice!.thinking !== 'off' }
  }
  return (role) => {
    if (!known.has(role)) known.set(role, look(role))
    return known.get(role)!
  }
}

/** What a call of the model with this role costs now, for the limit of money of the rules in words (GRD-4). Null: nobody has said a price for it. */
export const pricesOfRole = (areaSettings: AreaSettingsNow) => async (area: string, role: string): Promise<ModelPrices | null> => (await judgingPrices(areaSettings, area)(role))?.prices ?? null
