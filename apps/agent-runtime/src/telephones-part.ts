/** Which telephones agents reach (docs/agents/telephone-numbers.md), by what an administrator has said of the area, and by its clock where nobody has. */
import { Telephones } from '@nexgile/agent-runtime/telephones'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { Settings } from './settings.ts'

interface Base {
  settings: Pick<Settings, 'areas'>
  areaSettings: Pick<AreaSettingsNow, 'of'>
}
export function createTelephones({ settings, areaSettings }: Base): Telephones {
  const zones = new Map(settings.areas.map(({ id, timeZone }) => [id, timeZone]))
  return new Telephones({ of: (areaId) => ({ said: areaSettings.of(areaId, 'telephones'), timeZone: zones.get(areaId) ?? 'UTC', holidays: areaSettings.of(areaId, 'workingTime').holidays }) })
}
