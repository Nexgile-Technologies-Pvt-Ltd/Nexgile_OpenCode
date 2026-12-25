/** Trying drafts of Studio (STU-10) in the program, and the part that ends tries that nobody watches and deletes the old ones. */
import { pause } from '@nexgile/agent-runtime/clock'
import { Tries, type TriesOptions, type TryTimes } from '@nexgile/agent-runtime/tries'
import type { Workflows } from './interpreter-part.ts'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

interface Base extends Omit<TriesOptions, 'areas' | 'cancel'> {
  settings: Pick<Settings, 'areas' | 'models'>
  workflows: Pick<Workflows, 'cancel'>
  log: Log
}

/** The roles of the models of an area, with the name that goes to the vendor. */
export const modelsIn = ({ models }: Pick<Settings, 'models'>, area: string): Array<{ role: string; model: string }> =>
  Object.entries(models.areas[area] ?? {}).map(([role, { model }]) => ({ role, model }))

export function createTries({ settings, workflows, log, ...base }: Base, times?: Partial<TryTimes>): { tries: Tries; part: Part } {
  const { clock } = base
  const tries = new Tries({ ...base, areas: settings.areas.map(({ id, forTests }) => ({ id, forTests, models: modelsIn(settings, id).map(({ role }) => role) })), cancel: (request) => workflows.cancel(request) }, times)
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
