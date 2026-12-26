/**
 * What the program looks at by itself. Once an hour: the tools of the MCP servers, whether somebody still answers for each agent, which
 * access keys and approved documents end soon, and whose access to a business system has to be deleted. Once a minute: which sources of the business map are due, which each of them is once a day.
 * Several programs may do it at the same time.
 */
import { pause } from '@nexgile/agent-runtime/clock'
import type { PersonAccess } from '@nexgile/agent-runtime/connectors/person'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Identities } from '@nexgile/agent-runtime/identity'
import type { StoredPages } from '@nexgile/agent-runtime/knowledge'
import type { SourceWatch, ToolWatch } from '@nexgile/agent-runtime/watch'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

export function watchPart({ settings, identities, accessKeys, pages, personAccess, tools, sources, clock, log }: { settings: Settings; identities: Identities; accessKeys: { round(area: string): Promise<void> }; pages: Pick<StoredPages, 'round'>; personAccess: PersonAccess; tools: ToolWatch; sources: SourceWatch; clock: Clock; log: Log }): Part {
  const stopped = new AbortController()
  let loops: Promise<unknown> = Promise.resolve()

  const look = async (area: string, isStart: boolean): Promise<void> => {
    const { signal } = stopped
    // a server that does not answer holds up neither the other areas nor the sponsors
    await Promise.all([
      identities.round(area).catch((err: unknown) => log.warn('identities_not_looked_at', { area, ...errorWords(err) })),
      accessKeys.round(area).catch((err: unknown) => log.warn('access_keys_not_looked_at', { area, ...errorWords(err) })),
      pages.round(area).catch((err: unknown) => log.warn('pages_not_looked_at', { area, ...errorWords(err) })),
      personAccess.round(area).catch((err: unknown) => log.warn('person_access_not_looked_at', { area, ...errorWords(err) })),
      tools.round(area, { isStart, signal }).then(
        ({ changed }) => {
          if (changed > 0) log.warn('tools_changed', { area, entries: changed })
        },
        (err: unknown) => log.warn('tools_not_looked_at', { area, ...errorWords(err) }),
      ),
    ])
  }

  const lookAtSources = (area: string): Promise<unknown> => sources.round(area, stopped.signal).catch((err: unknown) => log.warn('sources_not_looked_at', { area, ...errorWords(err) }))

  const every = async (ms: number, work: (area: string, isStart: boolean) => Promise<unknown>): Promise<void> => {
    const { signal } = stopped
    for (let isStart = true; !signal.aborted; isStart = false) {
      const next = clock.now().getTime() + ms
      await Promise.all(settings.areas.map(({ id }) => work(id, isStart)))
      await pause(clock, Math.min(ms, next - clock.now().getTime()), signal).catch(() => {})
    }
  }

  return {
    name: 'watch',
    // the start of the program does not wait for the systems of others
    start: async () => {
      loops = Promise.all([every(HOUR, look), every(MINUTE, lookAtSources)])
    },
    stop: async () => {
      stopped.abort()
      await loops
    },
  }
}
