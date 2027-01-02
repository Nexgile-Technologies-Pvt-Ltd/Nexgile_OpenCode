/**
 * What the program looks at by itself. Once an hour: the tools of the MCP servers, whether somebody still answers for each agent, which
 * access keys, certificates, models and approved documents end soon, which settings name an agent that is not there any more, whose access to a business system has to be deleted, and once a day of each ready connection
 * whether its account still works. Once a minute: which sources of the business map are due, which each of them is once a day, which
 * agents are asked whether they answer (`signs` of an area), and which models of a list are tested (`models` of an area).
 * Several programs may do it at the same time.
 */
import { eachOf, pause } from '@nexgile/agent-runtime/clock'
import type { ReadyConnections } from '@nexgile/agent-runtime/connectors/area'
import type { PersonAccess } from '@nexgile/agent-runtime/connectors/person'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Identities } from '@nexgile/agent-runtime/identity'
import type { StoredPages } from '@nexgile/agent-runtime/knowledge'
import type { ModelTests } from '@nexgile/agent-runtime/models'
import type { SignsOfLife } from '@nexgile/agent-runtime/signs'
import type { SourceWatch, ToolWatch } from '@nexgile/agent-runtime/watch'
import { hasFeature } from './features.ts'
import { errorWords, type Log } from './log.ts'
import type { ModelEnds } from './model-ends.ts'
import type { NamesGone } from './names-gone.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** So many areas at the same moment: with hundreds of them, whoever opens a page does not wait behind thousands of questions to the database. Enough that some silent servers hold up nobody. */
const AREAS_AT_ONCE = 20

export function watchPart({ settings, identities, accessKeys, secretEnds, pages, personAccess, readyConnections, tools, sources, signs, modelTests, modelEnds, namesGone, clock, log }: { settings: Settings; identities: Identities; accessKeys: { round(area: string): Promise<void> }; secretEnds: { round(area: string): Promise<void> }; pages: Pick<StoredPages, 'round'>; personAccess: PersonAccess; readyConnections: Pick<ReadyConnections, 'round'>; tools: ToolWatch; sources: SourceWatch; signs: Pick<SignsOfLife, 'round'>; modelTests: Pick<ModelTests, 'round'>; modelEnds: ModelEnds; namesGone: Pick<NamesGone, 'round' | 'listen'>; clock: Clock; log: Log }): Part {
  const stopped = new AbortController()
  let loops: Promise<unknown> = Promise.resolve()
  let deaf: Array<() => void> = []

  const look = async (area: string, isStart: boolean): Promise<void> => {
    const { signal } = stopped
    // a server that does not answer holds up neither the other areas nor the sponsors
    await Promise.all([
      identities.round(area).catch((err: unknown) => log.warn('identities_not_looked_at', { area, ...errorWords(err) })),
      accessKeys.round(area).catch((err: unknown) => log.warn('access_keys_not_looked_at', { area, ...errorWords(err) })),
      secretEnds.round(area).catch((err: unknown) => log.warn('ends_of_secrets_not_looked_at', { area, ...errorWords(err) })),
      modelEnds.round(area).catch((err: unknown) => log.warn('model_ends_not_looked_at', { area, ...errorWords(err) })),
      namesGone.round(area).catch((err: unknown) => log.warn('names_not_looked_at', { area, ...errorWords(err) })),
      pages.round(area).catch((err: unknown) => log.warn('pages_not_looked_at', { area, ...errorWords(err) })),
      personAccess.round(area).catch((err: unknown) => log.warn('person_access_not_looked_at', { area, ...errorWords(err) })),
      readyConnections.round(area, signal).catch((err: unknown) => signal.aborted || log.warn('ready_connections_not_looked_at', { area, ...errorWords(err) })),
      tools.round(area, { isStart, signal }).then(
        ({ changed }) => {
          if (changed > 0) log.warn('tools_changed', { area, entries: changed })
        },
        (err: unknown) => log.warn('tools_not_looked_at', { area, ...errorWords(err) }),
      ),
    ])
  }

  const lookAtSources = (area: string): Promise<unknown> => sources.round(area, stopped.signal).catch((err: unknown) => log.warn('sources_not_looked_at', { area, ...errorWords(err) }))

  /** Only where Studio hears of it, and where the work is real. */
  const isAsked = (area: string): boolean => Boolean(settings.studio) && hasFeature(settings, area, 'signs') && !settings.areas.some(({ id, forTests }) => id === area && forTests)
  const askAgents = async (area: string): Promise<unknown> => isAsked(area) && signs.round(area, stopped.signal).catch((err: unknown) => stopped.signal.aborted || log.warn('agents_not_asked', { area, ...errorWords(err) }))

  // in an area for tests too: there a release shows that it works with each model
  const testModels = (area: string): Promise<unknown> => modelTests.round(area, stopped.signal).catch((err: unknown) => stopped.signal.aborted || log.warn('models_not_tested', { area, ...errorWords(err) }))

  const every = async (ms: number, work: (area: string, isStart: boolean) => Promise<unknown>): Promise<void> => {
    const { signal } = stopped
    for (let isStart = true; !signal.aborted; isStart = false) {
      const next = clock.now().getTime() + ms
      await eachOf(settings.areas, AREAS_AT_ONCE, async ({ id }) => void (signal.aborted || (await work(id, isStart))))
      await pause(clock, Math.min(ms, next - clock.now().getTime()), signal).catch(() => {})
    }
  }

  return {
    name: 'watch',
    // the start of the program does not wait for the systems of others
    start: async () => {
      deaf = [modelEnds.listen(), namesGone.listen()]
      loops = Promise.all([every(HOUR, look), every(MINUTE, lookAtSources), every(MINUTE, askAgents), every(MINUTE, testModels)])
    },
    stop: async () => {
      for (const end of deaf) end()
      stopped.abort()
      await loops
    },
  }
}
