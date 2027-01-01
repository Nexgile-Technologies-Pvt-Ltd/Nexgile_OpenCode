/** Trying drafts of Studio (STU-10) in the program, and the part that ends tries that nobody watches and deletes the old ones. */
import { pause } from '@nexgile/agent-runtime/clock'
import { writesTexts } from '@nexgile/agent-runtime/models'
import { Tries, type TriesOptions, type TryTimes } from '@nexgile/agent-runtime/tries'
import { choicesNow } from './area-settings/connection-choices.ts'
import type { Workflows } from './interpreter-part.ts'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'
import type { TrySystems } from './try-systems.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

interface Base extends Omit<TriesOptions, 'areas' | 'cancel'> {
  settings: Pick<Settings, 'areas'>
  areaSettings: AreaSettingsNow
  workflows: Pick<Workflows, 'cancel'>
  systems: Pick<TrySystems, 'takeAway'>
  log: Log
}

/** The roles of the models of an area, with the name that goes to the vendor. `writes: false`: no agent can answer with it. */
export const modelsIn = (areaSettings: AreaSettingsNow, area: string): Array<{ role: string; model: string; writes?: false }> =>
  Object.entries(areaSettings.of(area, 'models')).map(([role, choice]) => ({ role, model: choice.model, ...(!writesTexts(role, choice) && { writes: false }) }))

export function createTries({ settings, areaSettings, workflows, systems, log, ...base }: Base, times?: Partial<TryTimes>): { tries: Tries; part: Part } {
  const { clock } = base
  const tries = new Tries({ ...base, choices: choicesNow(settings, areaSettings), areas: settings.areas.map(({ id, forTests }) => ({ id, forTests, get chat() { return hasFeature(settings, id, 'chat') }, get models() { return modelsIn(areaSettings, id).filter(({ writes }) => writes !== false).map(({ role }) => role) } })), cancel: (request) => workflows.cancel(request) }, times)
  const stopped = new AbortController()
  let loop = Promise.resolve()
  const run = async (): Promise<void> => {
    const { signal } = stopped
    let deletedAt = Number.NEGATIVE_INFINITY
    while (!signal.aborted) {
      try {
        const ended = await tries.endLeft()
        if (ended > 0) log.info('tries_ended', { tries: ended })
        const now = clock.now().getTime()
        // or before it: then somebody has put the clock right
        if (Math.abs(now - deletedAt) >= HOUR) {
          const deleted = await tries.deleteOld()
          deletedAt = now
          if (deleted > 0) log.info('tries_deleted', { tries: deleted })
          const takenAway = await systems.takeAway()
          if (takenAway > 0) log.info('try_systems_taken_away', { worlds: takenAway })
        }
      } catch (err) {
        if (!signal.aborted) log.error('tries_failed', errorWords(err))
      }
      await pause(clock, MINUTE, signal).catch(() => {})
    }
  }
  return {
    tries,
    part: {
      name: 'tries',
      start: async () => {
        loop = run()
      },
      stop: async () => {
        stopped.abort()
        await loop
      },
    },
  }
}
