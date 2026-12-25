/**
 * What goes to the customer's own systems while the program runs (CNS-5): the record as a stream, and traces. A system that is away holds
 * nothing up. The program works on, says in its log and in its problems that the other one is away, and sends everything later.
 */
import type { Clock } from '@nexgile/agent-runtime/contracts'
import type { Network } from '@nexgile/agent-runtime/http'
import { addTrouble, putReceivers, type ReceiverName, type Store } from '@nexgile/agent-runtime/store'
import { Follower, recordStream, traces, type Receiver, type Service } from '@nexgile/agent-runtime/telemetry'
import { errorWords, type Log } from './log.ts'
import type { Part } from './parts.ts'
import type { Settings } from './settings.ts'
import { VERSION } from './version.ts'

const WORDS: Record<ReceiverName, string> = { record: 'the stream of the record', traces: 'the traces' }

export function telemetryPart({ settings, network, store, log, clock }: { settings: Settings; network: Network; store: Store; log: Log; clock: Clock }): Part {
  const { record, openTelemetry } = settings.telemetry
  const service: Service = { version: VERSION, instance: crypto.randomUUID() }
  const makers: Partial<Record<ReceiverName, (salt: Uint8Array) => Receiver>> = {}
  if (record) makers.record = () => recordStream({ store, send: network.fetch, to: record.to, keys: record.personalData ? settings.encryptionKeys : null })
  if (openTelemetry?.traces) {
    makers.traces = (salt) => traces({ store, send: network.fetch, target: openTelemetry.target, service, keys: settings.encryptionKeys, salt, onRefused: ({ areaId, spans }) => log.warn('spans_refused', { area: areaId, spans }) })
  }

  const follow = (receiver: Receiver): Follower =>
    new Follower({
      store,
      clock,
      program: service.instance,
      receiver,
      onAway({ code, since, areas }) {
        log.warn('receiver_away', { receiver: receiver.name, code, since: since.toISOString() })
        const message = `The system that gets ${WORDS[receiver.name]} does not take it (${code}). The events wait in the database and are sent later. Runs go on.`
        const trouble = { code: 'telemetry.away', about: { receiver: receiver.name }, message, at: clock.now() }
        void Promise.all(areas.map((area) => store.inArea(area, (tx) => addTrouble(tx, trouble), 'telemetry.trouble'))).catch((err: unknown) => log.error('telemetry_failed', errorWords(err)))
      },
      onBack: ({ awayMs }) => log.info('receiver_back', { receiver: receiver.name, awaySeconds: Math.round(awayMs / 1000) }),
      onGivenUp: ({ events }) => log.warn('events_given_up', { receiver: receiver.name, events }),
      onError: (err) => log.error('telemetry_failed', { receiver: receiver.name, ...errorWords(err) }),
    })

  let followers: Follower[] = []
  return {
    name: 'telemetry',
    async start() {
      const names = Object.keys(makers) as ReceiverName[]
      const salts = await store.asAdministrator((tx) => putReceivers(tx, names, clock.now()), 'telemetry.receivers')
      followers = names.map((name) => follow(makers[name]!(salts.get(name)!)))
      for (const follower of followers) follower.start()
    },
    // Without `check`: runs go on when nobody listens
    async stop() {
      await Promise.all(followers.map((follower) => follower.stop()))
    },
  }
}
