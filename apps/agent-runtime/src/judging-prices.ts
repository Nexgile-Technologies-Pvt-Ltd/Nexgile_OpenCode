/** What the models of an area cost when they judge, and whether they think before they answer. */
import type { JudgingPrices } from '@nexgile/agent-runtime/evals'
import { pricesFor } from '@nexgile/agent-runtime/models'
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
