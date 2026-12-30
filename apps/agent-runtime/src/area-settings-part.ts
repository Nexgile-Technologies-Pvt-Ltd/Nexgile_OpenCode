/** The settings that administrators change in the Console: the reader that every part of the program asks, and the desk where a change is made (BAS-2, #1981). */
import { kindOf, LiveSettings, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import type { Clock, ServiceState } from '@nexgile/agent-runtime/contracts'
import type { Store } from '@nexgile/agent-runtime/store'
import type { StudioRules } from '@nexgile/agent-runtime/studio-link'
import type { AroundConnections, ServerRules } from './area-settings/connections.ts'
import type { AroundAddresses } from './area-settings/event-addresses.ts'
import type { OrganizationAbove } from './area-settings/memory-services.ts'
import type { AroundSchedules } from './area-settings/schedules.ts'
import { areaSettingKinds, type AreaSettingsNow } from './area-settings/kinds.ts'
import { hasName, SETTINGS_OF_THE_FILE, type SettingOfPages } from './area-settings/names.ts'
import { type AreaFeature, hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { AroundParts } from './new-parts/kind.ts'
import { needsNow } from './new-parts/needs.ts'
import { partsNow, type PartsNow } from './new-parts/now.ts'
import { type AroundStops, whatStops } from './new-parts/stops.ts'
import { lookingPart, type Part } from './parts.ts'
import type { Settings } from './settings.ts'

/** Each copy of the Runtime looks for changes so often: one short question for all areas together. */
export const LOOK_EVERY_MS = 2_000

export interface AreaSettingsInProgram {
  areaSettings: AreaSettingsNow
  settingsDesk: SettingsDesk
  /** Which parts the areas have, what they need and what stands still without them (RDY-1). */
  newParts: PartsInProgram
  part: Part
}

export type PartsInProgram = AroundParts & Pick<PartsNow, 'inFile' | 'rests'>

/** What the program has that says more about parts than the settings do. */
export interface AroundNewParts {
  boxes(): Promise<ServiceState | null>
  inUse: AroundStops['inUse']
}

/** Kinds whose values hold on their own, and with which nobody works when this part is off. */
const USED_BY: Readonly<Partial<Record<SettingOfPages, AreaFeature>>> = { budgets: 'budgets', quality: 'quality' }

export async function createAreaSettings({ settings, store, clock, log, serverRules, studioRules, above, connections, schedules, eventAddresses, memoryAbove, aroundParts }: { settings: Settings; store: Store; clock: Clock; log: Log; /** Which addresses a page may name. */ serverRules?: ServerRules; /** What the units in Studio say about the content checks (ORG-3). */ studioRules?: Pick<StudioRules, 'contentOf' | 'onChange'>; /** The rules of the organisation (SAF-1). */ above?: (name: string, value: unknown) => unknown; /** What is around the connections. */ connections?: AroundConnections; schedules?: AroundSchedules; eventAddresses?: AroundAddresses; /** Which memory services the rules of the organisation allow. */ memoryAbove?: OrganizationAbove; aroundParts?: AroundNewParts }, everyMs = LOOK_EVERY_MS): Promise<AreaSettingsInProgram> {
  const parts = partsNow(settings)
  const kindsFor = (of: Settings, now: PartsNow, around?: AroundParts) => areaSettingKinds(of, clock, serverRules, studioRules, connections, schedules, eventAddresses, memoryAbove, { now, ...(around && { around }) })
  const byId = new Map(settings.areas.map((area) => [area.id, area]))
  const partsAround: AroundParts = {
    needs: needsNow({ settings, areaSettings: () => areaSettings, boxes: aroundParts?.boxes ?? (async () => null) }),
    stops: whatStops({
      on: (area) => byId.get(area)?.features ?? [],
      stored: (area) => areaSettings.stored(area),
      stillHold(areaId, then, stored) {
        const isOn = (part: AreaFeature): boolean => then.includes(part)
        const kindsThen = isOn('settings') ? kindsFor({ ...settings, areas: settings.areas.map((area) => (area.id === areaId ? { ...area, features: [...then] } : area)) }, parts) : {}
        return new Set([...stored].flatMap(([name, { row }]) => {
          const named = kindOf(kindsThen, name)
          if (!named || named.kind.isThere?.(areaId) === false || !named.kind.read(areaId, row.value!, named.key).ok) return []
          const part = USED_BY[named.id as SettingOfPages]
          return part === undefined || isOn(part) ? [name] : []
        }))
      },
      inUse: aroundParts?.inUse ?? (async () => []),
    }),
  }
  const kinds = kindsFor(settings, parts, partsAround)
  const isLocked = (area: string, name: string): boolean => hasName(byId.get(area)?.locked ?? [], name)
  const areaSettings: AreaSettingsNow = new LiveSettings({ store, keys: settings.encryptionKeys, clock, kinds, isOn: (area) => hasFeature(settings, area, 'settings'), isLocked, first: { id: 'parts', take: parts.take }, ...(above && { above }), log })
  // before anything asks for a value: a run that goes on right after the start works with the ones of the Console too
  await areaSettings.look()
  const forget = studioRules?.onChange(({ areaId, what }) => void (what === 'content' && areaSettings.renew(areaId, 'content')))
  const settingsDesk = new SettingsDesk({
    store, keys: settings.encryptionKeys, clock, kinds, live: areaSettings, isLocked,
    isOnlyInFile: (name) => (SETTINGS_OF_THE_FILE as readonly string[]).includes(name),
    needsTwo: (area, name) => hasName(byId.get(area)?.twoPeople ?? [], name),
  })

  return { areaSettings, settingsDesk, newParts: { inFile: parts.inFile, rests: parts.rests, ...partsAround }, part: lookingPart('area-settings', () => areaSettings.look(), everyMs, forget) }
}
