/**
 * What is open in the places outside (APP-4, #2149). Over there a machine or a browser costs money and holds what a step gave it until somebody ends it. So
 * each one stands in a list of this Runtime before it is asked for, and leaves it when it is ended. A program that was killed renews its entries no more:
 * then another one ends what it left behind.
 */
import { randomUUID } from 'node:crypto'
import type { Json } from '../contracts/index.ts'
import {
  addOutsideSession, holdOutsideSessions, removeOutsideSession, type OutsideSessionRow, setOutsideSession, type Store, takeLeftOutsideSessions,
} from '../store/index.ts'
import type { PlaceName } from './kinds.ts'

/** One machine or browser, from before it is asked for until it is ended. */
export interface HeldSession {
  /** Names it in the account over there, too. */
  readonly id: string
  /** What the service calls it. */
  isMade(theirs: string): Promise<void>
  /** Ends it over there. It never rejects: what cannot be ended now is ended later. `wasRefused`: the service has said that it began nothing. */
  end(wasRefused?: boolean): Promise<void>
}
export interface SessionsOfPlace {
  /** `seconds`: so long it lives over there at the most, whatever happens here. */
  begin(seconds: number): Promise<HeldSession>
}

/** What can end the sessions of one account. */
export interface SessionEnder {
  end(theirs: string): Promise<void>
  /** Those that were asked for under this name. */
  find(id: string): Promise<string[]>
}

export interface OutsideSessionsOptions {
  store: Store
  /** With the address and the place of the key that held when the session began. */
  enderOf(session: Pick<OutsideSessionRow, 'areaId' | 'place' | 'settings'>): SessionEnder
  log: { info(event: string, details: Record<string, string | number | boolean | null>): void; warn(event: string, details: Record<string, string | number | boolean | null>): void }
  /** For tests. */
  times?: Partial<typeof TIMES>
}

const TIMES = {
  /** So long an entry belongs to the program that has renewed it last. */
  holdSeconds: 60,
  everyMs: 15_000,
  /** One whose request was lost may still be on its way: it is looked for until then. */
  lostSeconds: 120,
}
/** At once, of all areas. */
const MOST_AT_ONCE = 50

export class OutsideSessions {
  private readonly mine = new Map<string, string>()
  private readonly times: typeof TIMES
  private readonly over = new AbortController()
  private working: Promise<void> = Promise.resolve()

  constructor(private readonly options: OutsideSessionsOptions) {
    this.times = { ...TIMES, ...options.times }
  }

  start(): void {
    this.working = this.look()
  }

  async stop(): Promise<void> {
    this.over.abort()
    await this.working
  }

  /** `settings`: what is needed to end a session, and never a key. */
  of(areaId: string, place: PlaceName, settings: Json): SessionsOfPlace {
    const { store, log } = this.options
    return {
      begin: async (seconds) => {
        const id = randomUUID()
        await store.inArea(areaId, (tx) => addOutsideSession(tx, { id, place, settings, holdSeconds: this.times.holdSeconds, seconds }), 'outside.begin')
        this.mine.set(id, areaId)
        let theirs: string | null = null
        let ending: Promise<void> | null = null
        return {
          id,
          isMade: async (known) => {
            theirs = known
            // without it, it is found by its name
            await store.inArea(areaId, (tx) => setOutsideSession(tx, id, known), 'outside.made').catch((error: unknown) => log.warn('outside_session_not_noted', { area: areaId, why: (error as Error).message }))
          },
          end: (wasRefused = false) => (ending ??= (wasRefused ? this.forget(areaId, id) : this.end({ areaId, id, place, settings, theirs, beganSecondsAgo: 0 })).finally(() => this.mine.delete(id))),
        }
      },
    }
  }

  private async forget(areaId: string, id: string): Promise<void> {
    const { store, log } = this.options
    // whoever looks after what is left finds nothing over there, and takes it away then
    await store.inArea(areaId, (tx) => removeOutsideSession(tx, id), 'outside.end').catch((error: unknown) => log.warn('outside_session_not_noted', { area: areaId, why: (error as Error).message }))
  }

  /** Ends it over there, and only then it leaves the list. */
  private async end({ areaId, id, place, settings, theirs, beganSecondsAgo }: OutsideSessionRow): Promise<void> {
    const { store, enderOf, log } = this.options
    try {
      const ender = enderOf({ areaId, place, settings })
      const all = theirs === null ? await ender.find(id) : [theirs]
      for (const one of all) await ender.end(one)
      // its request was lost, and it may begin yet
      if (all.length === 0 && beganSecondsAgo < this.times.lostSeconds) return
      await store.inArea(areaId, (tx) => removeOutsideSession(tx, id), 'outside.end')
    } catch (error) {
      log.warn('outside_session_not_ended', { area: areaId, place, why: (error as Error).message })
    }
  }

  /** Until the end: says that what this program holds is held, and ends what nobody holds any more. */
  private async look(): Promise<void> {
    const { log } = this.options
    const { signal } = this.over
    while (!signal.aborted) {
      await new Promise<void>((resolve) => {
        const time = setTimeout(resolve, this.times.everyMs)
        signal.addEventListener('abort', () => (clearTimeout(time), resolve()), { once: true })
      })
      if (signal.aborted) return
      await this.round().catch((error: unknown) => log.warn('outside_sessions_not_looked_at', { why: (error as Error).message }))
    }
  }

  /** Gives how many were ended that somebody had left behind. */
  async round(): Promise<number> {
    const { store, log } = this.options
    const { holdSeconds } = this.times
    for (const [area, ids] of Map.groupBy(this.mine.keys(), (id) => this.mine.get(id)!)) await store.inArea(area, (tx) => holdOutsideSessions(tx, ids, holdSeconds), 'outside.hold')
    // whoever takes one holds it for a while, so that two programs do not end the same one
    const left = await store.asAdministrator((tx) => takeLeftOutsideSessions(tx, { holdSeconds, limit: MOST_AT_ONCE }), 'outside.left')
    await Promise.all(left.map((session) => this.end(session)))
    if (left.length > 0) log.info('outside_sessions_ended', { sessions: left.length })
    return left.length
  }
}
