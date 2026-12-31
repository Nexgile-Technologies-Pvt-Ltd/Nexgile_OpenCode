/**
 * The maps of the talks of programs (GRD-6): what stands behind the signs that a program gets. A map stays here under a number, or the program keeps it, locked,
 * and sends it with the next call. Only the one who began a talk, a program by its key or a person, can go on with it.
 */
import type { CaseRef, HiddenValues, ValueToHide } from '../content-checks/hidden-values.ts'
import { createSealer, type Sealer } from '../content-checks/seal.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { openSecret, sealSecret } from '../secrets/stored.ts'
import { type GuardMapRow, getGuardMap, getGuardMapOfTalk, holdGuardMap, putGuardMap, startGuardMap, type Store } from '../store/index.ts'
import { MapState } from './map-state.ts'
import type { MapKept } from './policy.ts'

export interface MapAsked {
  areaId: string
  /** `access_key:…` or `person:…`. */
  by: string
  kept: MapKept
  minutes: number
  /** From an answer before: its number, or the locked map itself. */
  map?: string | undefined
  /** The program's own name of the talk. */
  talk?: string | undefined
}

/** The map of one call. */
export interface MapInUse {
  values: HiddenValues
  ref: CaseRef
  holdsOrder: boolean
  /** Writes down what is left to write, and gives what the program sends with its next call. Null: the talk has nothing to keep. */
  end(of: { holdsOrder: boolean }): Promise<{ map: string; until: Date } | null>
}

/** `ended`: there is no such map for this caller, or its time is over. `not_here`: the policy wants maps kept in another way. */
export class NoMap extends Error {
  constructor(readonly why: 'ended' | 'not_here') {
    super(why)
  }
}

const LOCKED = 'locked.'
const NUMBER = /^map_[a-z0-9]{32}$/
const newNumber = (): string => `map_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex')}`
/** Later than this it is not written down again that a talk goes on. */
const EXTEND_MS = 60_000

export class GuardMaps {
  private readonly sealer: Sealer
  private readonly now: () => Date

  constructor(private readonly options: { store: Pick<Store, 'inArea'>; keys: RuntimeKeys; clock: { now(): Date } }) {
    this.sealer = createSealer(options.keys)
    this.now = () => options.clock.now()
  }

  async open(asked: MapAsked): Promise<MapInUse> {
    const isLocked = asked.map?.startsWith(LOCKED) === true
    if (asked.kept === 'nowhere') {
      if (asked.map !== undefined) throw new NoMap('not_here')
      return this.nowhere(asked)
    }
    if (isLocked) return this.withProgram(asked)
    if (asked.kept === 'program') {
      if (asked.map !== undefined) throw new NoMap('not_here')
      return this.withProgram(asked)
    }
    return this.here(asked)
  }

  private nowhere({ areaId }: MapAsked): MapInUse {
    // nobody could put back a day that was moved, so no sign shows one
    const state = Object.assign(MapState.begin(), { movedBy: async () => null })
    return { values: state, ref: { areaId, caseId: 'guard' }, holdsOrder: false, end: async () => null }
  }

  private withProgram({ areaId, by, map, minutes }: MapAsked): MapInUse {
    const about = ['guard map of a program', areaId, by]
    let state = MapState.begin()
    if (map !== undefined) {
      const [, keyId = '', bytes = ''] = map.split('.')
      let read: { until: string; state: string }
      try {
        read = JSON.parse(this.sealer.open({ keyId: Buffer.from(keyId, 'base64url').toString(), bytes: new Uint8Array(Buffer.from(bytes, 'base64url')) }, about))
        state = MapState.read(read.state)
      } catch {
        // of another program, changed on its way, or locked with a key that is gone: nobody is told which
        throw new NoMap('ended')
      }
      if (new Date(read.until) <= this.now()) throw new NoMap('ended')
    }
    return {
      values: state,
      ref: { areaId, caseId: 'guard' },
      holdsOrder: state.holdsOrder,
      end: async ({ holdsOrder }) => {
        if (holdsOrder) state.noteOrder()
        if (state.isEmpty) return null
        const until = new Date(this.now().getTime() + minutes * 60_000)
        const { keyId, bytes } = this.sealer.seal(JSON.stringify({ until: until.toISOString(), state: state.write() }), about)
        return { map: `${LOCKED}${Buffer.from(keyId).toString('base64url')}.${Buffer.from(bytes).toString('base64url')}`, until }
      },
    }
  }

  private async here({ areaId, by, map, talk, minutes }: MapAsked): Promise<MapInUse> {
    const { store, keys } = this.options
    const { sealer, now } = this
    const inArea: Store['inArea'] = (area, work, name) => store.inArea(area, work, name)
    const digests = talk === undefined ? null : sealer.digests(talk, ['guard talk', areaId, by])
    if (map !== undefined && !NUMBER.test(map)) throw new NoMap('ended')
    let row: GuardMapRow | null =
      map !== undefined ? await inArea(areaId, (tx) => getGuardMap(tx, { id: map, by, at: now() }), 'guard.map') : digests && (await inArea(areaId, (tx) => getGuardMapOfTalk(tx, { by, digests, at: now() }), 'guard.map_of_talk'))
    if (map !== undefined && row === null) throw new NoMap('ended')
    const open = (one: GuardMapRow): MapState => MapState.read(openSecret(keys, ['guard_map', areaId, one.id], one))
    let state = row ? open(row) : MapState.begin()
    const untilNow = (): Date => new Date(now().getTime() + minutes * 60_000)

    /** Does it to the map as it stands in the database at this moment: another copy of this program may work on the same talk. */
    const change = async (what: (of: MapState) => void): Promise<void> => {
      // before the transaction, so that a talk that begins twice at once gets one map
      const fresh = MapState.begin()
      ;[row, state] = await inArea(areaId, async (tx) => {
        const id = row?.id ?? newNumber()
        const held = row ? await holdGuardMap(tx, row.id) : await startGuardMap(tx, { id, by, talk: digests?.[0] ?? null, ...sealSecret(keys, ['guard_map', areaId, id], fresh.write()), at: now(), until: untilNow() })
        // its time ended between two looks at it
        if (held === null) throw new NoMap('ended')
        const of = open(held)
        what(of)
        const until = new Date(Math.max(held.until.getTime(), untilNow().getTime()))
        if (!of.isChanged) return [{ ...held }, of] as const
        const sealed = sealSecret(keys, ['guard_map', areaId, held.id], of.write())
        await putGuardMap(tx, { id: held.id, ...sealed, until })
        of.isChanged = false
        return [{ ...held, ...sealed, until }, of] as const
      }, 'guard.map_change')
    }

    return {
      values: {
        signsFor: async (_ref: CaseRef, values: readonly ValueToHide[]) => {
          if (values.length === 0) return []
          // mostly the talk knows them all, and nobody waits for anybody
          if (!row || values.some((value) => state.signOf(value) === undefined)) await change((of) => void of.hide(values))
          return values.map((value) => state.signOf(value)!)
        },
        valuesOf: (ref, signs) => state.valuesOf(ref, signs),
        allOf: () => state.allOf(),
        movedBy: async (_ref, { make }) => {
          if (make && row && state.move(false) === null) await change((of) => void of.move(true))
          return state.move(false)
        },
        daysOf: (ref, most) => state.daysOf(ref, most),
        forget: () => state.forget(),
      },
      ref: { areaId, caseId: 'guard' },
      holdsOrder: state.holdsOrder,
      end: async ({ holdsOrder }) => {
        if (holdsOrder && !state.holdsOrder) await change((of) => of.noteOrder())
        if (!row) return null
        // a talk that goes on keeps its map
        if (untilNow().getTime() - row.until.getTime() > Math.min(EXTEND_MS, minutes * 6_000)) await this.extend(areaId, row, untilNow())
        return { map: row.id, until: row.until }
      },
    }
  }

  private async extend(areaId: string, row: GuardMapRow, until: Date): Promise<void> {
    await this.options.store.inArea(areaId, (tx) => putGuardMap(tx, { id: row.id, until }), 'guard.map_goes_on')
    row.until = until
  }
}
