/** The settings that administrators change in the Console: the reader that every part of the program asks, and the desk where a change is made (BAS-2, #1981). */
import { LiveSettings, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Store } from '@nexgile/agent-runtime/store'
import type { StudioRules } from '@nexgile/agent-runtime/studio-link'
import type { AroundConnections, ServerRules } from './area-settings/connections.ts'
import type { AroundAddresses } from './area-settings/event-addresses.ts'
import type { OrganizationAbove } from './area-settings/memory-services.ts'
import type { AroundSchedules } from './area-settings/schedules.ts'
import { areaSettingKinds, type AreaSettingsNow } from './area-settings/kinds.ts'
import { hasName, SETTINGS_OF_THE_FILE } from './area-settings/names.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import { lookingPart, type Part } from './parts.ts'
import type { Settings } from './settings.ts'

/** Each copy of the Runtime looks for changes so often: one short question for all areas together. */
export const LOOK_EVERY_MS = 2_000

export interface AreaSettingsInProgram {
  areaSettings: AreaSettingsNow
  settingsDesk: SettingsDesk
  part: Part
}

export async function createAreaSettings({ settings, store, clock, log, serverRules, studioRules, above, connections, schedules, eventAddresses, memoryAbove }: { settings: Settings; store: Store; clock: Clock; log: Log; /** Which addresses a page may name. */ serverRules?: ServerRules; /** What the units in Studio say about the content checks (ORG-3). */ studioRules?: Pick<StudioRules, 'contentOf' | 'onChange'>; /** The rules of the organisation (SAF-1). */ above?: (name: string, value: unknown) => unknown; /** What is around the connections. */ connections?: AroundConnections; schedules?: AroundSchedules; eventAddresses?: AroundAddresses; /** Which memory services the rules of the organisation allow. */ memoryAbove?: OrganizationAbove }, everyMs = LOOK_EVERY_MS): Promise<AreaSettingsInProgram> {
  const kinds = areaSettingKinds(settings, clock, serverRules, studioRules, connections, schedules, eventAddresses, memoryAbove)
  const byId = new Map(settings.areas.map((area) => [area.id, area]))
  const isLocked = (area: string, name: string): boolean => hasName(byId.get(area)?.locked ?? [], name)
  const areaSettings: AreaSettingsNow = new LiveSettings({ store, keys: settings.encryptionKeys, clock, kinds, isOn: (area) => hasFeature(settings, area, 'settings'), isLocked, ...(above && { above }), log })
  // before anything asks for a value: a run that goes on right after the start works with the ones of the Console too
  await areaSettings.look()
  const forget = studioRules?.onChange(({ areaId, what }) => void (what === 'content' && areaSettings.renew(areaId, 'content')))
  const settingsDesk = new SettingsDesk({
    store, keys: settings.encryptionKeys, clock, kinds, live: areaSettings, isLocked,
    isOnlyInFile: (name) => (SETTINGS_OF_THE_FILE as readonly string[]).includes(name),
    needsTwo: (area, name) => hasName(byId.get(area)?.twoPeople ?? [], name),
  })

  return { areaSettings, settingsDesk, part: lookingPart('area-settings', () => areaSettings.look(), everyMs, forget) }
}
