/**
 * What the program looks at once an hour: the tools of the MCP servers, and whether somebody still answers for each agent. Several programs
 * may do it at the same time.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Identities } from '@nexgile/agent-runtime/identity'
import type { ToolWatch } from '@nexgile/agent-runtime/watch'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

const HOUR = 3_600_000

export function watchPart({ settings, identities, tools, clock, log }: { settings: Settings; identities: Identities; tools: ToolWatch; clock: Clock; log: Log }): Part {
  const stopped = new AbortController()
  let loop = Promise.resolve()

  const look = async (area: string, isStart: boolean): Promise<void> => {
    const { signal } = stopped
    // a server that does not answer holds up neither the other areas nor the sponsors
    await Promise.all([
      identities.round(area).catch((err: unknown) => log.warn('identities_not_looked_at', { area, ...errorWords(err) })),
      tools.round(area, { isStart, signal }).then(
        ({ changed }) => {
          if (changed > 0) log.warn('tools_changed', { area, entries: changed })
        },
        (err: unknown) => log.warn('tools_not_looked_at', { area, ...errorWords(err) }),
      ),
    ])
  }

  const run = async (): Promise<void> => {
    const { signal } = stopped
    for (let isStart = true; !signal.aborted; isStart = false) {
      const next = new Date(clock.now().getTime() + HOUR)
      await Promise.all(settings.areas.map(({ id }) => look(id, isStart)))
      await clock.waitUntil(next, signal).catch(() => {})
    }
  }

  return {
    name: 'watch',
    // the start of the program does not wait for the systems of others
    start: async () => {
      loop = run()
    },
    stop: async () => {
      stopped.abort()
      await loop
    },
  }
}
