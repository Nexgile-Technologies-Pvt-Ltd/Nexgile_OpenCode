/** Other programs follow the runs of an area, and are called when one waits for a person or is over (OPN-2). docs/agents/programs.md is the page. */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import { RunNews, WebhookCalls, WebhookDesk } from '@nexgile/agent-runtime/programs'
import type { StoredRunRecord } from '@nexgile/agent-runtime/record'
import type { OpenNetwork } from '@nexgile/agent-runtime/http'
import type { AreaSecrets } from '@nexgile/agent-runtime/secrets'
import { noteRunNews, setRunNews, type Store } from '@nexgile/agent-runtime/store'
import { hostsInside } from './alert-problems.ts'
import { taskCallOf } from './asked/call-backs.ts'
import { type AreaFeature, hasFeature } from './features.ts'
import type { KeyCaller } from './http/caller.ts'
import type { Log } from './log.ts'
import type { PartsInProgram } from './area-settings-part.ts'
import { AfterParts, type HearsOfParts, onParts } from './new-parts/where-on.ts'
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
  areaSettings: HearsOfParts
  newParts: Pick<PartsInProgram, 'rests'>
  store: Store
  record: StoredRunRecord
  secrets: AreaSecrets
  network: Pick<OpenNetwork, 'fetch' | 'isOverProxy'>
  clock: Clock
  log: Log
  /** There as soon as somebody is called. */
  runtime(): Runtime
}

/** A program with a key of this area reads as much: what belongs to one person alone goes to nobody. */
const readerIn = (area: string): KeyCaller => ({ kind: 'access_key', id: 'webhook', name: 'webhook', area, role: 'operator', worker: null, agent: null, memory: null, guard: null, program: null, madeBy: 'webhook' })

export function createPrograms({ settings, areaSettings, newParts, store, record, secrets, network, clock, log, runtime }: ProgramsBase): { part: Part; programs: Programs } {
  const areasWhere = (isIt: (area: string, feature: AreaFeature) => boolean, ...features: AreaFeature[]) => settings.areas.map(({ id }) => id).filter((id) => features.some((feature) => isIt(id, feature)))
  const isOn = (area: string, feature: AreaFeature): boolean => hasFeature(settings, area, feature)
  const called = (): string[] => areasWhere(isOn, 'programs')
  // agents of other platforms follow their tasks too. Where the part rests, what happened stays there for whoever goes on where they stopped
  const followed = (): string[] => areasWhere((area, feature) => isOn(area, feature) || newParts.rests(area, feature), 'programs', 'a2a')
  const { origin, path } = settings.address
  const sending = { fetch: network.fetch, inside: { insideHosts: hostsInside(settings), isOverProxy: network.isOverProxy } }
  const webhooks = new WebhookDesk({ store, clock, keys: settings.encryptionKeys, secrets, sending, plain: settings.development !== null })
  const calls = new WebhookCalls({
    store, clock, log, get areas() { return called() }, desk: webhooks, sending, record, address: `${origin}${path}`, classes: { whyNotIn: (...asked) => runtime().classes.whyNotIn(...asked) },
    async outputOf({ areaId, runId }, kept) {
      const { events: [told] } = await toldOf(runtime(), { area: areaId, runId }, [kept], readerIn(areaId))
      return told?.values === 'shown' && kept.event.type === 'run.finished' ? { output: kept.event.output } : null
    },
    taskCallOf: async (areaId, of) => await taskCallOf(runtime(), areaId, of),
  })
  const news = new RunNews({ store, clock, log, get areas() { return followed() }, get calling() { return called() }, onCalls: () => calls.wake() })
  const [stopped, closing] = [new AbortController(), new AbortController()]
  const work: Array<Promise<unknown>> = []
  const after = new AfterParts({ clock, log, signal: stopped.signal })
  const isAt = { news: false, calls: false }
  let forget = (): void => {}
  /** Until an area has one of the two, nothing works here. */
  const begin = (): void => {
    if (!isAt.news && followed().length > 0) work.push(news.run(stopped.signal))
    if (!isAt.calls && called().length > 0) work.push(calls.run(stopped.signal))
    Object.assign(isAt, { news: isAt.news || followed().length > 0, calls: isAt.calls || called().length > 0 })
  }
  return {
    // a third of the connections, so that two of three are there for everybody else
    programs: { news, webhooks, reads: new SharedReads(Math.max(1, Math.floor(settings.database.connections / 3))), closing: closing.signal },
    part: {
      name: 'programs',
      start: async () => {
        await store.asAdministrator((tx) => setRunNews(tx, followed(), { series: crypto.randomUUID(), at: clock.now() }), 'programs.set')
        begin()
        forget = onParts(areaSettings, (area) => {
          begin()
          if (followed().includes(area)) after.do(`programs ${area}`, () => store.inArea(area, (tx) => noteRunNews(tx, { series: crypto.randomUUID(), at: clock.now() }), 'programs.note'))
          calls.wake()
        })
      },
      stop: async () => {
        forget()
        closing.abort()
        stopped.abort()
        await Promise.all([...work, after.idle()])
      },
    },
  }
}
