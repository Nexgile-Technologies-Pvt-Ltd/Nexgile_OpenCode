/** Other programs follow the runs of an area, and are called when one waits for a person or is over (OPN-2). docs/agents/programs.md is the page. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { RunNews, WebhookCalls, WebhookDesk } from '@nexgile/agent-runtime/programs'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import type { Network } from '@nexgile/agent-runtime/http'
import type { AreaSecrets } from '@nexgile/agent-runtime/secrets'
import { setRunNews, type Store } from '@nexgile/agent-runtime/store'
import { taskCallOf } from './asked/call-backs.ts'
import { type AreaFeature, hasFeature } from './features.ts'
import type { KeyCaller } from './http/caller.ts'
import type { Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Runtime } from './runtime.ts'
import { SharedReads } from './runs/shared-reads.ts'
import { toldOf } from './runs/told.ts'
import type { Settings } from './settings.ts'

export interface Programs {
  /** Says when there may be something new in a run or in an area. */
  news: RunNews
  /** The addresses that are called, for administrators. */
  webhooks: WebhookDesk
  /** What those who follow read from the database. */
  reads: SharedReads
  /** The program stops: whoever follows comes again, to another one. */
  closing: AbortSignal
}

export interface ProgramsBase {
  settings: Pick<Settings, 'address' | 'areas' | 'database' | 'development' | 'encryptionKeys' | 'network'>
  store: Store
  record: StoredRunRecord
  secrets: AreaSecrets
  network: Network
  clock: Clock
  log: Log
  /** There as soon as somebody is called. */
  runtime(): Runtime
}

/** A program with a key of this area reads as much: what belongs to one person alone goes to nobody. */
const readerIn = (area: string): KeyCaller => ({ kind: 'access_key', id: 'webhook', name: 'webhook', area, role: 'operator', worker: null, agent: null, madeBy: 'webhook' })
/** On the machine of a developer, the programs that are called run on it too. */
const DEVELOPER_HOSTS = ['localhost', '127.0.0.1', '::1']

export function createPrograms({ settings, store, record, secrets, network, clock, log, runtime }: ProgramsBase): { part: Part; programs: Programs } {
  const areasWith = (...features: AreaFeature[]) => settings.areas.filter(({ id }) => features.some((feature) => hasFeature(settings, id, feature))).map(({ id }) => id)
  const areas = areasWith('programs')
  // agents of other platforms follow their tasks too
  const followed = areasWith('programs', 'a2a')
  const { origin, path } = settings.address
  const sending = { fetch: network.fetch, inside: { insideHosts: [...settings.network.insideHosts, ...(settings.development ? DEVELOPER_HOSTS : [])] } }
  const webhooks = new WebhookDesk({ store, clock, keys: settings.encryptionKeys, secrets, sending, plain: settings.development !== null })
  const calls = new WebhookCalls({
    store, clock, log, areas, desk: webhooks, sending, record, address: `${origin}${path}`,
    async outputOf({ areaId, runId }, kept) {
      const { events: [told] } = await toldOf(runtime(), { area: areaId, runId }, [kept], readerIn(areaId))
      return told?.values === 'shown' && kept.event.type === 'run.finished' ? { output: kept.event.output } : null
    },
    taskCallOf: async (areaId, of) => await taskCallOf(runtime(), areaId, of),
  })
  const news = new RunNews({ store, clock, log, areas: followed, calling: areas, onCalls: () => calls.wake() })
  const [stopped, closing] = [new AbortController(), new AbortController()]
  let work: Promise<unknown> = Promise.resolve()
  return {
    // a third of the connections, so that two of three are there for everybody else
    programs: { news, webhooks, reads: new SharedReads(Math.max(1, Math.floor(settings.database.connections / 3))), closing: closing.signal },
    part: {
      name: 'programs',
      start: async () => {
        await store.asAdministrator((tx) => setRunNews(tx, followed, { series: crypto.randomUUID(), at: clock.now() }), 'programs.set')
        work = Promise.all([...(followed.length > 0 ? [news.run(stopped.signal)] : []), ...(areas.length > 0 ? [calls.run(stopped.signal)] : [])])
      },
      stop: async () => {
        closing.abort()
        stopped.abort()
        await work
      },
    },
  }
}
