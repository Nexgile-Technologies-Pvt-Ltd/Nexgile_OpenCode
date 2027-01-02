/** What agents promise in letters and answers, the days that letters set us, and who has it (#2215, docs/agents/promises.md). An area that has the part `organization_rules` switched off has nothing of it. */
import type { Clock, ContentChecks } from '@nexgile/agent-runtime/contracts'
import { PromiseDesk, Promises, WantedDays } from '@nexgile/agent-runtime/promises'
import type { Store } from '@nexgile/agent-runtime/store'
import { isWorkDay } from '@nexgile/agent-runtime/work-time'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import type { Settings } from './settings.ts'

export function createPromises({ settings, areaSettings, store, clock, content }: { settings: Settings; areaSettings: AreaSettingsNow; store: Store; clock: Clock; content: Pick<ContentChecks, 'reveal'> }): { promises: Promises; wanted: WantedDays; desk: PromiseDesk } {
  const options = {
    store, clock, content, keys: settings.encryptionKeys, countsTests: settings.development !== null,
    isOn: (id: string) => settings.areas.some((area) => area.id === id) && hasFeature(settings, id, 'organization_rules'),
    timeZoneOf: (id: string) => settings.areas.find((area) => area.id === id)!.timeZone,
    worksOn: (id: string, day: string) => isWorkDay(areaSettings.of(id, 'workingTime'), day),
  }
  return { promises: new Promises(options), wanted: new WantedDays(options), desk: new PromiseDesk(options) }
}
