/**
 * Where code of an area runs outside of this network (APP-4, #2149): beside the own sealed box, in the account that an administrator has connected. The boxes
 * over there are looked after as the own ones are, by a keeper for each area, which begins with the first program and ends with the settings that it was made of.
 */
import { BoxKeeper, type KeeperLog, type KeeperOptions } from '../box/keeper.ts'
import type { AskedBoxes, BoxLimits, BoxState, Clock, Json } from '../contracts/index.ts'
import type { Fetch } from '../http/index.ts'
import type { ServiceKeyPlace } from '../secrets/index.ts'
import type { Store } from '../store/index.ts'
import { PlaceProblem } from './ask.ts'
import { E2bApi } from './e2b/api.ts'
import { E2bBoxes } from './e2b/maker.ts'
import type { PlaceName, PlaceUse } from './kinds.ts'
import { OutsideSessions, type OutsideSessionsOptions, type SessionEnder } from './sessions.ts'
import { addressOfPlace, type AnyPlaceSettings, type E2bSettings, type PlaceSettings } from './settings.ts'

/** What a program has where no own service says it: the usual limits of that one (apps/agent-runtime/src/boxes-settings.ts). */
export const USUAL_LIMITS: Readonly<BoxLimits> = { seconds: 60, memory: 512 * 1024 * 1024, processes: 64, disk: 100 * 1024 * 1024, output: 1024 * 1024, files: 100 }

/** A place in which code of an area may run now. */
export interface CodePlace {
  name: 'e2b'
  uses: PlaceUse
  boxes: AskedBoxes
}

export interface OutsidePlacesOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  fetch: Fetch
  /** Null: no administrator has connected it, or somebody above forbids it. It is asked before each program. */
  settingsOf<Name extends PlaceName>(areaId: string, name: Name): PlaceSettings[Name] | null
  /** The key of the account. Rejects when it cannot be read. */
  keyOf(areaId: string, name: PlaceName, key: ServiceKeyPlace): Promise<string>
  /** The own service, whose limits hold over there too. Null: there is none. */
  own: Pick<AskedBoxes, 'state'> | null
  /** The way from here to the sites that a program names. */
  sites: KeeperOptions['sites']
  log: KeeperLog
  /** For tests. */
  times?: { againMs?: number; waitMs?: number; sessions?: OutsideSessionsOptions['times'] }
}

interface Kept {
  made: string
  keeper: BoxKeeper
  limits: BoxLimits
}

const LIMITS_HOLD_MS = 60_000
const AGAIN_MS = 60_000
const WAIT_MS = 60_000
const STOP_LOOK_MS = 100
/** Until a trial that a person watches is over. */
const TRIAL_MS = 120_000

/** What the list of the sessions keeps of the settings. */
interface Account {
  address: string
  key: ServiceKeyPlace
}
const accountOf = (name: PlaceName, settings: AnyPlaceSettings): Account => ({ address: addressOfPlace(name, settings), key: settings.key })

export class OutsidePlaces {
  readonly sessions: OutsideSessions
  private readonly kept = new Map<string, Kept>()
  /** Those whose settings hold no more, until their last program is done. */
  private readonly leaving = new Set<Promise<void>>()
  private ownLimits: { is: BoxLimits; until: number } | null = null
  private isOver = false

  constructor(private readonly options: OutsidePlacesOptions) {
    const { store, log, times } = options
    this.sessions = new OutsideSessions({ store, log, enderOf: ({ areaId, place, settings }) => this.enderOf(areaId, place, settings as unknown as Account), ...(times?.sessions && { times: times.sessions }) })
  }

  start(): void {
    this.sessions.start()
  }

  /** Programs that run over there may come to their end until `deadline`. What is broken off then, its run begins again. */
  async stop(deadline?: Date): Promise<void> {
    const isAtWork = (): boolean => [...this.kept.values()].some(({ keeper }) => keeper.state.atWork > 0)
    while (deadline && isAtWork() && this.options.clock.now() < deadline) await Bun.sleep(STOP_LOOK_MS)
    this.isOver = true
    await Promise.all([...[...this.kept.values()].map(({ keeper }) => keeper.stop()), ...this.leaving])
    await this.sessions.stop()
  }

  private apiOf(areaId: string, name: PlaceName, { address, key }: Account): E2bApi {
    const { fetch, keyOf } = this.options
    return new E2bApi({ fetch, address, key: () => keyOf(areaId, name, key) })
  }
  private enderOf(areaId: string, name: PlaceName, account: Account): SessionEnder {
    return this.apiOf(areaId, name, account)
  }

  /** Where code of this area may run outside now. Null: nowhere. */
  codeOf(areaId: string): CodePlace | null {
    const settings = this.isOver ? null : this.options.settingsOf(areaId, 'e2b')
    if (settings === null) {
      this.leave(areaId)
      return null
    }
    const kept = () => this.keeperOf(areaId, settings)
    return {
      name: 'e2b', uses: settings.uses,
      boxes: {
        run: (call, signal) => kept().keeper.run(call, signal),
        state: async () => {
          const { keeper, limits } = kept()
          Object.assign(limits, await this.limitsNow())
          await keeper.tried
          return keeper.state
        },
      },
    }
  }

  /** How the boxes over there are, without beginning anything. Null: no program of this Runtime has asked for one yet. */
  stateOf(areaId: string): BoxState | null {
    const { keeper } = this.kept.get(areaId) ?? {}
    return keeper?.hasTried ? keeper.state : null
  }

  /** One trial from the inside with settings that perhaps nobody has saved: what a person sees before the place is used. */
  async tryCode(areaId: string, settings: E2bSettings, signal: AbortSignal): Promise<BoxState> {
    const { keeper } = this.make(areaId, settings, await this.limitsNow())
    try {
      const until = AbortSignal.any([signal, AbortSignal.timeout(TRIAL_MS)])
      await Promise.race([keeper.tried, new Promise<void>((resolve) => until.addEventListener('abort', () => resolve(), { once: true }))])
      signal.throwIfAborted()
      return keeper.state
    } finally {
      await keeper.stop()
    }
  }

  /** Whether the service takes this key. Null: it does. */
  async whyNotKey(areaId: string, name: PlaceName, settings: AnyPlaceSettings, key: string, signal: AbortSignal): Promise<PlaceProblem | null> {
    const { fetch } = this.options
    try {
      await new E2bApi({ fetch, address: addressOfPlace(name, settings), key: async () => key }).check(signal)
      return null
    } catch (error) {
      if (error instanceof PlaceProblem) return error
      throw error
    }
  }

  private keeperOf(areaId: string, settings: E2bSettings): Kept {
    const made = JSON.stringify(settings)
    const known = this.kept.get(areaId)
    if (known?.made === made) return known
    this.leave(areaId)
    const kept = { made, ...this.make(areaId, settings, this.ownLimits?.is ?? USUAL_LIMITS) }
    this.kept.set(areaId, kept)
    return kept
  }

  private make(areaId: string, settings: E2bSettings, usual: BoxLimits): Omit<Kept, 'made'> {
    const { clock, log, sites, times } = this.options
    const account = accountOf('e2b', settings)
    const limits = { ...usual }
    const keeper = new BoxKeeper({
      maker: new E2bBoxes({ api: this.apiOf(areaId, 'e2b', account), template: settings.template, limits, sessions: this.sessions.of(areaId, 'e2b', account as unknown as Json) }),
      // a machine that waits costs money, too
      clock, limits, most: settings.atOnce, warm: 0, waitMs: times?.waitMs ?? WAIT_MS, againMs: times?.againMs ?? AGAIN_MS,
      ...(sites && { sites }),
      log: { info: (event, details) => log.info(event, { ...details, area: areaId, place: 'e2b' }), warn: (event, details) => log.warn(event, { ...details, area: areaId, place: 'e2b' }) },
    })
    keeper.start()
    return { keeper, limits }
  }

  /** The programs that run there go on to their end, and no new one begins. */
  private leave(areaId: string): void {
    const known = this.kept.get(areaId)
    if (!known) return
    this.kept.delete(areaId)
    const leaving = (async () => {
      while (known.keeper.state.atWork > 0 && !this.isOver) await Bun.sleep(500)
      await known.keeper.stop()
    })()
    this.leaving.add(leaving)
    void leaving.finally(() => this.leaving.delete(leaving))
  }

  /** What the own service allows. When it is silent, what it has said last. */
  private async limitsNow(): Promise<BoxLimits> {
    if (this.ownLimits && performance.now() < this.ownLimits.until) return this.ownLimits.is
    const said = (await this.options.own?.state().catch(() => null))?.limits ?? this.ownLimits?.is ?? USUAL_LIMITS
    this.ownLimits = { is: { ...said }, until: performance.now() + LIMITS_HOLD_MS }
    return this.ownLimits.is
  }
}
