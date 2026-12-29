/**
 * Where the systems of the catalogue send what has happened (CNX-3): one address for each connection of an area. The sender has to show that it
 * knows the secret before anything of the event is read, and whoever cannot is told nothing. An event that nobody waits for is taken and
 * forgotten: a system that gets a refusal for each of them stops sending.
 */
import type { Clock, EventFound, NotProvenEvent, SentEvent, WaitingStart } from '../contracts/index.ts'
import { addTrouble, listTriggers, noteAppEvent, type Store } from '../store/index.ts'
import type { AppAsker } from './app-asker.ts'
import { appStartOf } from './rows.ts'
import { isRefusedForGood, type Starts } from './starts.ts'

/** Operators hear of the same thing once in this time: anybody can send what is wrong. */
const TELL_AGAIN_MS = 60_000

export interface AppEventFromSender extends SentEvent {
  areaId: string
  connection: string
}

/** `later`: the sender has to send it again, or the next look finds what it is about. */
export type AppEventResult = { kind: 'taken'; /** Runs that began, or that were there already. */ runs: string[] } | { kind: 'not_proven' } | { kind: 'not_json' } | { kind: 'later' }

export interface AppEventDoorOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  starts: Pick<Starts, 'startByApp'>
  asker: Pick<AppAsker, 'hurry'>
  /** `AppEvents.read` */
  read(areaId: string, connection: string, sent: SentEvent, waiting: readonly WaitingStart[]): Promise<EventFound>
  /** `AppEvents.answerTo` */
  answerTo(areaId: string, connection: string, query: Readonly<Record<string, string | undefined>>): Promise<string | null>
}

const WORDS: Record<NotProvenEvent, (connection: string) => string> = {
  no_events: () => 'Its system sends no events that this area allows. What happens there is asked for now and then.',
  no_secret: (connection) => `Nobody has given the secret with which they are signed. An administrator gives it on the page of the connection "${connection}", or the settings file names its place under "events.secret" of the connection.`,
  short_secret: () => 'Its secret for events has fewer than 24 bytes, and could be guessed. Take a longer one, here and at the system.',
  wrong_secret: (connection) => `It does not bring the secret that the connection "${connection}" has for its events. Perhaps somebody has changed it, and the system still has the one before, or somebody tries.`,
  wrong_signature: () => 'The signature is wrong. Perhaps the system has another secret, something on the way changed the body, or somebody tries.',
  no_sender: (connection) => `The settings of the connection do not say which account sends them. Write it into "areas.<area>.connections.${connection}.settings.fields".`,
  wrong_token: () => 'Its token does not show that the account from the settings sent it, and to this address. Perhaps the subscription over there signs in as another account or for another address, or somebody tries.',
  old_time: () => 'The signature is right, and its time is more than five minutes away from the time of this machine. Perhaps a clock is wrong, the event waited on its way, or somebody sent a copy.',
}

export class AppEventDoor {
  private readonly told = new Map<string, number>()

  constructor(private readonly options: AppEventDoorOptions) {}

  /** Before some systems send anything to an address, they ask it something. Null: nobody here answers to that. */
  async answerTo(areaId: string, connection: string, query: Readonly<Record<string, string | undefined>>): Promise<string | null> {
    return this.options.answerTo(areaId, connection, query)
  }

  /** Rejects with `SecretUnreadable` when the key service is away: the sender comes again later. */
  async take({ areaId, connection, ...sent }: AppEventFromSender): Promise<AppEventResult> {
    const { store, starts, asker, clock, read } = this.options
    const rows = await store.inArea(areaId, (tx) => listTriggers(tx), 'app_events.look')
    const waiting = rows.flatMap((row): WaitingStart[] => {
      const wanted = appStartOf(row)
      return wanted ? [{ trigger: row.id, ...wanted }] : []
    })
    const event = await read(areaId, connection, sent, waiting)
    if (event.kind === 'wait') return { kind: 'later' }
    if (event.kind === 'not_json') return event
    if (event.kind === 'not_proven') {
      if (event.reason) await this.tell(areaId, connection, event.reason)
      return { kind: 'not_proven' }
    }
    if (event.found.length === 0) return { kind: 'taken', runs: [] }
    await store.inArea(areaId, (tx) => noteAppEvent(tx, event.found.map(({ trigger }) => trigger), clock.now()), 'app_events.note')
    const runs: string[] = []
    const toAsk: string[] = []
    const toRenew: string[] = []
    let isLater = false
    // several packages can wait for the same thing, and each of them gets its run
    for (const { trigger, entry, renew } of event.found) {
      if (entry === null) {
        toAsk.push(trigger)
        if (renew) toRenew.push(trigger)
        continue
      }
      const { result } = await starts.startByApp({ areaId, trigger, entry })
      if (result.kind === 'started') runs.push(result.runId)
      // what stands in the way passes, and the next look finds the entry again
      else if (!isRefusedForGood(result.reason)) isLater = true
    }
    if (toAsk.length > 0) await asker.hurry(areaId, toAsk, toRenew)
    return isLater ? { kind: 'later' } : { kind: 'taken', runs }
  }

  private async tell(areaId: string, connection: string, reason: NotProvenEvent): Promise<void> {
    const { store, clock } = this.options
    const at = clock.now()
    const key = JSON.stringify([areaId, connection, reason])
    const last = this.told.get(key)
    if (last !== undefined && at.getTime() - last < TELL_AGAIN_MS) return
    this.told.set(key, at.getTime())
    await store.inArea(areaId, (tx) => addTrouble(tx, { code: 'event.refused', about: { connection, reason }, message: `An event for the connection "${connection}" was refused. ${WORDS[reason](connection)}`, at }), 'app_events.tell')
  }
}
