/** A run for each line of a table (#2215): the programs begin the lines of the lists that go on, in the background. docs/agents/start-lists.md is the page. */
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import { SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { StartListDesk, type StartListDeskOptions } from '@nexgile/agent-runtime/start-lists'
import { whereWaits } from '@nexgile/agent-runtime/waiting'
import { ROLES } from '@nexgile/agent-runtime/store'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import { workWhereOn } from './new-parts/where-on.ts'
import type { Part } from './parts.ts'
import { MAY_START } from './runs/may-see.ts'
import type { Settings } from './settings.ts'

export interface StartListTimes {
  /** How often a program looks whether a list waits whose turn it is. */
  everyMs?: number
  /** For so long a list belongs to the program that begins its lines. */
  leaseMs?: number
  /** So many runs of one list work at the same time. */
  atOnce?: number
}
interface StartListsNeeds extends Pick<StartListDeskOptions, 'store' | 'clock' | 'starts'> {
  settings: Pick<Settings, 'areas' | 'encryptionKeys'>
  areaSettings: AreaSettingsNow
  classes: Pick<ClassDesk, 'openOnly'>
  programId: string
  log: Log
}

export function createStartLists({ settings, areaSettings, classes, programId, log, ...rest }: StartListsNeeds, { everyMs = 2_000, ...times }: StartListTimes = {}): { startLists: StartListDesk; part: Part } {
  const startLists = new StartListDesk({
    ...rest, ...times, keys: settings.encryptionKeys, program: programId, mayStart: MAY_START, seesAll: ROLES,
    onError: (error, { areaId, list }) => {
      const details = { area: areaId, list, ...errorWords(error) }
      if (error instanceof SecretUnreadable) log.warn('start_list_unreadable', details)
      else log.warn('start_list_waits', details)
    },
  })
  const where = whereWaits(rest, 'start_lists.where', ['startLists'])
  const run = async (area: string, signal: AbortSignal): Promise<void> => {
    while (!signal.aborted) {
      const became = (await where.isIn(area)) && await classes.openOnly([area], () => startLists.work(area, signal)).catch((error: unknown) => void (signal.aborted || log.warn('start_lists_wait', { area, ...errorWords(error) })))
      if (became !== 'worked') await startLists.waitFor(area, everyMs, signal)
    }
  }
  const work = workWhereOn({ areas: settings.areas, isOn: (area) => hasFeature(settings, area, 'start_lists'), areaSettings, work: run })
  return { startLists, part: { name: 'start-lists', start: async () => work.start(), stop: () => work.stop() } }
}
