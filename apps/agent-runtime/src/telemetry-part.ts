/**
 * What goes to the customer's own systems while the program runs (CNS-5): the record as a stream, traces, and numbers. A system that is away
 * holds nothing up. The program works on, says in its log and in its problems that the other one is away, and sends everything later.
 */
import type { ClassDesk } from '@nexgile/agent-runtime/classes'
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import { addTrouble, type AreaTx, endTroubleEverywhere, putReceivers, type ReceiverName, type Store } from '@nexgile/agent-runtime/store'
import { dayCounter } from '@nexgile/agent-runtime/studio-link'
import { eventCounter, Follower, type FollowerOptions, MetricsSender, recordStream, traces, type Receiver, type Service } from '@nexgile/agent-runtime/telemetry'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'
import { VERSION } from './version.ts'

/** How a rule for classes names the systems that get the stream of the record and the traces. */
const TELEMETRY = 'telemetry'
const WORDS: Record<ReceiverName, string> = { record: 'the stream of the record', traces: 'the traces', metrics: 'the numbers', studio: 'the numbers of each day' }

export interface TelemetryPart extends Part {
  /** Whether this program is the one that counts for Studio, of several with one database. */
  readonly studioCounter: { readonly isTaken: boolean }
}

export function telemetryPart({ settings, network, classes, programId, store, log, clock }: { settings: Settings; network: Network; classes: Pick<ClassDesk, 'whyNotIn'>; programId: string; store: Store; log: Log; clock: Clock }): TelemetryPart {
  const { record, openTelemetry } = settings.telemetry
  const service: Service = { version: VERSION, instance: programId }
  const staysHere = async (tx: AreaTx, caseId: string): Promise<boolean> => (await classes.whyNotIn(tx, caseId, TELEMETRY)) !== null
  const makers: Partial<Record<ReceiverName, (salt: Uint8Array) => Receiver>> = {}
  if (record) makers.record = () => recordStream({ store, send: network.fetch, to: record.to, keys: record.personalData ? settings.encryptionKeys : null, staysHere })
  if (openTelemetry?.traces) {
    makers.traces = (salt) => traces({ store, send: network.fetch, target: openTelemetry.target, service, keys: settings.encryptionKeys, salt, staysHere, onRefused: ({ areaId, spans }) => log.warn('spans_refused', { area: areaId, spans }) })
  }

  if (openTelemetry?.metrics) makers.metrics = () => eventCounter(store)
  // counted also before the Runtime is paired, so that Studio then has the days before too
  if (settings.studio) makers.studio = () => dayCounter()

  const saying: Pick<FollowerOptions, 'onAway' | 'onBack' | 'onWorks' | 'onGivenUp' | 'onError'> = {
    onAway({ receiver, code, since, areas }) {
      log.warn('receiver_away', { receiver, code, since: since.toISOString() })
      const message = `The system that gets ${WORDS[receiver]} does not take it (${code}). The events wait in the database and are sent later. Runs go on.`
      const trouble = { code: 'telemetry.away', about: { receiver }, message, at: clock.now() }
      void Promise.all(areas.map((area) => store.inArea(area, (tx) => addTrouble(tx, trouble), 'telemetry.trouble'))).catch((err: unknown) => log.error('telemetry_failed', errorWords(err)))
    },
    onBack: ({ receiver, awayMs }) => log.info('receiver_back', { receiver, awaySeconds: Math.round(awayMs / 1000) }),
    onWorks: (receiver) => void store.asAdministrator((tx) => endTroubleEverywhere(tx, { code: 'telemetry.away', about: { receiver } }), 'telemetry.back').catch((err: unknown) => log.error('telemetry_failed', errorWords(err))),
    onGivenUp: ({ receiver, events }) => log.warn('events_given_up', { receiver, events }),
    onError: (err) => log.error('telemetry_failed', errorWords(err)),
  }

  const working: Array<{ start(): void; stop(): Promise<void> }> = []
  let studio: Follower | undefined
  return {
    name: 'telemetry',
    studioCounter: { get isTaken() { return studio?.isTaken ?? false } },
    async start() {
      const names = Object.keys(makers) as ReceiverName[]
      const known = await store.asAdministrator((tx) => putReceivers(tx, names, clock.now()), 'telemetry.receivers')
      for (const name of names) {
        const { salt, since } = known.get(name)!
        const follower = new Follower({ store, clock, program: programId, receiver: makers[name]!(salt), ...saying })
        working.push(follower)
        if (name === 'studio') studio = follower
        if (name === 'metrics') working.push(new MetricsSender({ store, clock, target: openTelemetry!.target, send: network.fetch, version: VERSION, counter: follower, since, ...saying }))
      }
      for (const one of working) one.start()
    },
    // Without `check`: runs go on when nobody listens
    async stop() {
      await Promise.all(working.map((one) => one.stop()))
    },
  }
}
