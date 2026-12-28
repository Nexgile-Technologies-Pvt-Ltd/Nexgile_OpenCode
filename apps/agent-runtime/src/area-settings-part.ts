/** The settings that administrators change in the Console: the reader that every part of the program asks, and the desk where a change is made (BAS-2, #1981). */
import { LiveSettings, SettingsDesk } from '@nexgile/agent-runtime/area-settings'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Store } from '@nexgile/agent-runtime/store'
import type { ServerRules } from './area-settings/connections.ts'
import { areaSettingKinds, type AreaSettingsNow } from './area-settings/kinds.ts'
import { hasName, SETTINGS_OF_THE_FILE } from './area-settings/names.ts'
import { hasFeature } from './features.ts'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

/** Each copy of the Runtime looks for changes so often: one short question for all areas together. */
const LOOK_EVERY_MS = 2_000

export interface AreaSettingsInProgram {
  areaSettings: AreaSettingsNow
  settingsDesk: SettingsDesk
  part: Part
}

export async function createAreaSettings({ settings, store, clock, log, serverRules }: { settings: Settings; store: Store; clock: Clock; log: Log; /** Which addresses a page may name. */ serverRules?: ServerRules }, everyMs = LOOK_EVERY_MS): Promise<AreaSettingsInProgram> {
  const kinds = areaSettingKinds(settings, clock, serverRules)
  const byId = new Map(settings.areas.map((area) => [area.id, area]))
  const isLocked = (area: string, name: string): boolean => hasName(byId.get(area)?.locked ?? [], name)
  const areaSettings: AreaSettingsNow = new LiveSettings({ store, keys: settings.encryptionKeys, clock, kinds, isOn: (area) => hasFeature(settings, area, 'settings'), isLocked, log })
  // before anything asks for a value: a run that goes on right after the start works with the ones of the Console too
  await areaSettings.look()
  const settingsDesk = new SettingsDesk({
    store, keys: settings.encryptionKeys, clock, kinds, live: areaSettings, isLocked,
    isOnlyInFile: (name) => (SETTINGS_OF_THE_FILE as readonly string[]).includes(name),
    needsTwo: (area, name) => hasName(byId.get(area)?.twoPeople ?? [], name),
  })

  let timer: ReturnType<typeof setTimeout> | undefined
  let isStopped = false
  let looking: Promise<unknown> = Promise.resolve()
  const next = (): void => {
    timer = setTimeout(() => {
      // while the database is away the values of before hold, and the reader says so in the log
      looking = areaSettings.look().catch(() => {}).finally(() => {
        if (!isStopped) next()
      })
    }, everyMs)
  }
  return {
    areaSettings, settingsDesk,
    part: {
      name: 'area-settings',
      async start() {
        next()
      },
      async stop() {
        isStopped = true
        clearTimeout(timer)
        await looking
      },
    },
  }
}
