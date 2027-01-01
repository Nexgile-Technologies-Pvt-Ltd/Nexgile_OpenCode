/**
 * The one place where the program asks for a setting that people may change in the Console (BAS-2, #1981). First comes what the settings file says,
 * and the newest change from the Console on top of it. The answer comes from memory; every copy of the Runtime looks into the database every
 * two seconds, so a change needs no restart and nobody has to be told of it: a program that is killed right after a change loses nothing.
 *
 * While the database is away the last values hold, and the log says how old they are.
 */
import type { Clock } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { type AreaTx, getSettingsNumberOfRun, listNewestSettings, listOlderSettings, listSettingNumbers, listSettingsAfter, renewSettingsOfRun, type SettingRow, type Store } from '../store/index.ts'
import { isOfFileAlone, kindOf, type NamedKind, type SettingKind, type SettingKinds, type SettingProblem, type SettingReading, type ValueOf, withChange, withoutChange } from './kinds.ts'
import { checkSeal } from './seal.ts'

export interface SettingsLog {
  info(event: string, details: Record<string, string | number | null>): void
  warn(event: string, details: Record<string, string | number | null>): void
}

export interface LiveSettingsOptions<Kinds extends SettingKinds> {
  store: Pick<Store, 'inArea' | 'asAdministrator'>
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  kinds: Kinds
  /** Whether changes from the Console hold in this area at all. */
  isOn(areaId: string): boolean
  /** Whether the settings file locks this name, or its kind: then only the file counts. */
  isLocked(areaId: string, name: string): boolean
  /** What stands above every area, such as the rules of the organisation (SAF-1): makes the value stricter, or gives it back as it is. */
  above?(name: string, value: unknown): unknown
  /**
   * The kind that says what else an area has, such as its parts (RDY-1). It holds also where `isOn` says no, and `take` hears its value before
   * any other change is looked at: whether that one holds can hang on it. `changed`: the names of all that somebody has ever changed there, also
   * of what was taken back since.
   */
  first?: { id: string; take(areaId: string, value: unknown, changed: ReadonlySet<string>): void }
  log: SettingsLog
}

/** Why a change does not hold. `off`, `locked`: the settings file says so, also where it names the same itself. `not_usable`: this version cannot read it, or something it names is gone. */
export type NotHolding = { why: 'off' | 'locked' } | { why: 'not_usable'; problems: SettingProblem[] }

/** The newest change of a name, and what became of it. */
export interface StoredSetting {
  row: SettingRow
  /** Null: this version of the program knows no such name. */
  kind: NamedKind | null
  /** Null: it holds. */
  not: NotHolding | null
}

/** What an area says itself at one moment. */
export interface SettingsThen {
  stored: ReadonlyMap<string, StoredSetting>
  ownOf(name: string): unknown
}

interface Snapshot {
  number: number
  stored: Map<string, StoredSetting>
  values: Map<string, unknown>
}

/** While the database stays away, one line in the log so often. */
const TELL_AGAIN_MS = 60_000
const MOST_RUNS = 5_000
const MOST_OLD = 500

const put = <Key, Value>(map: Map<Key, Value>, key: Key, value: Value, most: number): Value => {
  if (map.size >= most) map.delete(map.keys().next().value!)
  map.set(key, value)
  return value
}

export class LiveSettings<Kinds extends SettingKinds> {
  private readonly areas = new Map<string, Snapshot>()
  private readonly runs = new Map<string, number | null>()
  /** What an area said itself when a run began, and what another kind said beside it. */
  private readonly older = new Map<string, { own: unknown; from: unknown }>()
  /** By what the area says itself: with what another kind has added to it. */
  private readonly fuller = new WeakMap<object, { from: unknown; value: unknown }>()
  private readonly told = new Set<string>()
  private readonly listeners = new Set<(change: { areaId: string; names: string[] }) => void>()
  private looking: Promise<void> | undefined
  private lastLook: Date | null = null
  private saidAt: Date | null = null

  constructor(private readonly options: LiveSettingsOptions<Kinds>) {}

  /** The value that holds now, for `models` all of them by their keys. It comes from memory and never waits. */
  of<Name extends keyof Kinds & string>(areaId: string, name: Name): ValueOf<Kinds[Name]> {
    return this.below(name, this.ownOf(areaId, name), (other) => this.ownOf(areaId, other))
  }

  /** A value of an area with what another kind of it adds, and with what stands above every area. */
  private below<Name extends keyof Kinds & string>(name: Name, own: ValueOf<Kinds[Name]>, other: (name: string) => unknown): ValueOf<Kinds[Name]> {
    const value = this.fill(name, own, other)
    return this.options.above ? (this.options.above(name, value) as ValueOf<Kinds[Name]>) : value
  }

  private fill<Name extends keyof Kinds & string>(name: Name, own: ValueOf<Kinds[Name]>, other: (name: string) => unknown): ValueOf<Kinds[Name]> {
    const { filled } = this.options.kinds[name]!
    if (!filled || typeof own !== 'object' || own === null) return own
    const from = other(filled.from)
    const known = this.fuller.get(own)
    if (known && known.from === from) return known.value as ValueOf<Kinds[Name]>
    const value = filled.with(own, from)
    this.fuller.set(own, { from, value })
    return value as ValueOf<Kinds[Name]>
  }

  /** What the settings of the area alone say, for whoever shows where a value comes from, and for a text that is tried with other rules above the area. No run works with it. */
  ownOf<Name extends keyof Kinds & string>(areaId: string, name: Name): ValueOf<Kinds[Name]> {
    const snapshot = this.areas.get(areaId)
    if (!snapshot || snapshot.number === 0) return this.options.kinds[name]!.ofFile(areaId) as ValueOf<Kinds[Name]>
    if (!snapshot.values.has(name)) snapshot.values.set(name, valueOf(this.options.kinds, name, areaId, snapshot.stored))
    return snapshot.values.get(name) as ValueOf<Kinds[Name]>
  }

  /**
   * The value for a run. Where the kind says that a run keeps what it began with, changes that came later do not reach it, whichever copy of the
   * Runtime works on it. What the settings file says is always that of the running program.
   */
  async ofRun<Name extends keyof Kinds & string>(areaId: string, runId: string | undefined, name: Name): Promise<ValueOf<Kinds[Name]>> {
    if (runId === undefined || this.options.kinds[name]!.forRuns === 'at_once') return this.of(areaId, name)
    const { filled } = this.options.kinds[name]!
    const isOf = (id: string | undefined): boolean => id === name || (filled !== undefined && id === filled.from)
    const began = await this.numberOfRun(areaId, runId)
    // another copy of the Runtime began it with a change that has not come here yet
    if (began !== null && began > (this.areas.get(areaId)?.number ?? 0)) await this.look()
    if (began === null || ![...(this.areas.get(areaId)?.stored.values() ?? [])].some(({ row, kind }) => isOf(kind?.id) && row.number > began)) return this.of(areaId, name)
    const key = JSON.stringify([areaId, name, began])
    let old = this.older.get(key)
    if (!old) {
      const { stored } = this.holding(areaId, await this.options.store.inArea(areaId, (tx) => this.read(tx, areaId, began), 'settings.older'))
      old = put(this.older, key, { own: valueOf(this.options.kinds, name, areaId, stored), from: filled && valueOf(this.options.kinds, filled.from, areaId, stored) }, MOST_OLD)
    }
    const { own, from } = old
    return this.below(name, own as ValueOf<Kinds[Name]>, () => from)
  }

  /** What this run began with was no good, and it has waited for somebody to repair it. From now on it goes on with what holds now, in every copy of the program. */
  async renewRun(areaId: string, runId: string): Promise<void> {
    await this.options.store.inArea(areaId, (tx) => renewSettingsOfRun(tx, runId), 'settings.renew_run')
    this.runs.delete(JSON.stringify([areaId, runId]))
  }

  /** The newest changes from the Console, also those that do not hold, by their names. */
  stored(areaId: string): ReadonlyMap<string, StoredSetting> {
    return this.areas.get(areaId)?.stored ?? new Map()
  }

  /** What holds as this transaction sees it. For whoever makes a change and has to know those of others that came after the last look: nobody is told of them here. */
  async within(tx: AreaTx, areaId: string): Promise<SettingsThen> {
    const { stored } = this.holding(areaId, await this.read(tx, areaId))
    const values = new Map<string, unknown>()
    const ownOf = (name: string): unknown => {
      if (!values.has(name)) values.set(name, valueOf(this.options.kinds, name, areaId, stored))
      return values.get(name)
    }
    return { stored, ownOf }
  }

  /** The changes of the names that begin like this, after the number `after`, the oldest first, and only those that this Runtime has sealed. `last`: the number to go on after. Null: there are no more. */
  async changesAfter(areaId: string, startsWith: string, after: number, limit = 500): Promise<{ rows: SettingRow[]; last: number | null }> {
    const rows = await this.options.store.inArea(areaId, (tx) => listSettingsAfter(tx, startsWith, after, limit), 'settings.changes')
    return { rows: rows.filter((row) => checkSeal(this.options.keys, areaId, row) === 'right'), last: rows.at(-1)?.number ?? null }
  }

  /** The number of the newest change that this copy of the program has seen. 0: there was none. */
  numberOf(areaId: string): number {
    return this.areas.get(areaId)?.number ?? 0
  }

  /** What holds without a change is another one now, such as when Studio said something about it. Whoever listens is told as after a change. */
  renew(areaId: string, ...names: (keyof Kinds & string)[]): void {
    for (const name of names) this.areas.get(areaId)?.values.delete(name)
    this.older.clear()
    for (const listener of this.listeners) listener({ areaId, names })
  }

  /** Is told after a change of these names came to this copy of the program. Returns how to stop that. */
  onChange(listener: (change: { areaId: string; names: string[] }) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Looks once whether something has changed. It rejects when the database does not answer: then the values of before hold. */
  async look(): Promise<void> {
    // who asks while it looks waits for a new look: that one may have begun before the change
    const before = this.looking
    if (before) await before.catch(() => {})
    this.looking ??= this.lookNow().finally(() => (this.looking = undefined))
    await this.looking
  }

  private async lookNow(): Promise<void> {
    const { store, clock, log } = this.options
    const at = clock.now()
    try {
      for (const [areaId, number] of await store.asAdministrator(listSettingNumbers, 'settings.look')) {
        const before = this.areas.get(areaId)
        if (before?.number === number) continue
        const next = this.holding(areaId, number === 0 ? { number, rows: [] } : await store.inArea(areaId, (tx) => this.read(tx, areaId), 'settings.read'), this.options.first)
        this.areas.set(areaId, { ...next, values: new Map() })
        // after a database came back from a backup its numbers begin again, so what was read of them is of no use
        if (before && next.number < before.number) this.older.clear()
        this.tell(areaId, before?.stored, next.stored)
      }
    } catch (err) {
      if (this.lastLook && (!this.saidAt || at.getTime() - this.saidAt.getTime() >= TELL_AGAIN_MS)) {
        this.saidAt = at
        log.warn('settings_not_looked_at', { last_look: this.lastLook.toISOString(), seconds_old: Math.round((at.getTime() - this.lastLook.getTime()) / 1000), says: 'The settings from the Console could not be read. The values of the last look hold.' })
      }
      throw err
    }
    if (this.saidAt) log.info('settings_looked_at_again', { last_look: this.lastLook?.toISOString() ?? null })
    this.saidAt = null
    this.lastLook = at
  }

  /** The newest change of each name that this Runtime has sealed, up to the number `until`. */
  private async read(tx: AreaTx, areaId: string, until?: number): Promise<{ number: number; rows: SettingRow[] }> {
    const all = await listNewestSettings(tx, until)
    const rows: SettingRow[] = []
    for (const newest of all) {
      const row = await this.newestOfOurs(tx, areaId, newest)
      if (row) rows.push(row)
    }
    return { number: Math.max(0, ...all.map(({ number }) => number)), rows }
  }

  /** What becomes of these changes beside the file. `tell`: who hears first what holds of the kind that comes before the others. A look at what held once tells nobody. */
  private holding(areaId: string, { number, rows }: { number: number; rows: SettingRow[] }, tell?: LiveSettingsOptions<Kinds>['first']): { number: number; stored: Map<string, StoredSetting> } {
    const stored = new Map<string, StoredSetting>()
    const put = (isFirst: boolean): void => {
      for (const row of rows) if (this.isFirst(row.name) === isFirst) stored.set(row.name, this.standing(areaId, row))
    }
    put(true)
    tell?.take(areaId, valueOf(this.options.kinds, tell.id, areaId, stored), new Set([...stored.values()].map(({ row }) => row.name.split('.')[1]!)))
    put(false)
    this.lookForGone(areaId, stored)
    return { number, stored }
  }

  private readonly isFirst = (name: string): boolean => this.options.first !== undefined && name.split('.')[0] === this.options.first.id

  private async newestOfOurs(tx: AreaTx, areaId: string, newest: SettingRow): Promise<SettingRow | null> {
    for (let row: SettingRow | undefined = newest; row; ) {
      const seal = checkSeal(this.options.keys, areaId, row)
      if (seal === 'right') return row
      const key = JSON.stringify([areaId, row.number])
      if (!this.told.has(key)) {
        this.told.add(key)
        this.options.log.warn('setting_not_ours', {
          area: areaId, name: row.name, number: row.number,
          why: seal === 'no_key' ? `it was sealed with the key "${row.keyId}", which the settings do not have` : 'its seal does not fit: somebody has written into the database',
        })
      }
      ;[row] = await listOlderSettings(tx, row.name, row.number)
    }
    return null
  }

  private standing(areaId: string, row: SettingRow): StoredSetting {
    const kind = kindOf(this.options.kinds, row.name)
    if ((!this.isFirst(row.name) && !this.options.isOn(areaId)) || kind?.kind.isThere?.(areaId) === false) return { row, kind, not: { why: 'off' } }
    if (this.options.isLocked(areaId, row.name) || (kind && isOfFileAlone(kind, areaId, row.value))) return { row, kind, not: { why: 'locked' } }
    // the file holds, also for a name that this version does not know
    if (row.value === null) return { row, kind, not: null }
    const reading: SettingReading<unknown> = kind ? kind.kind.read(areaId, row.value, kind.key) : { ok: false, problems: [{ path: [], message: 'this version of the Runtime knows no such setting' }] }
    if (!reading.ok) this.sayNotUsable(areaId, row, reading.problems)
    return { row, kind, not: reading.ok ? null : { why: 'not_usable', problems: reading.problems } }
  }

  /** What names something that is not there any more does not hold. */
  private lookForGone(areaId: string, stored: Map<string, StoredSetting>): void {
    const { kinds } = this.options
    const values = new Map<string, unknown>()
    const now = (name: string): unknown => {
      if (!values.has(name)) values.set(name, valueOf(kinds, name, areaId, stored))
      return values.get(name)
    }
    const gone = [...stored].flatMap(([name, one]): Array<[string, StoredSetting]> => {
      const { row, kind, not } = one
      if (!kind?.kind.fits || not !== null || row.value === null) return []
      const reading = kind.kind.read(areaId, row.value, kind.key)
      const problems = reading.ok ? kind.kind.fits(areaId, reading.value, now, kind.key) : []
      if (problems.length === 0) return []
      this.sayNotUsable(areaId, row, problems)
      return [[name, { row, kind, not: { why: 'not_usable', problems } }]]
    })
    for (const [name, one] of gone) stored.set(name, one)
  }

  private sayNotUsable(areaId: string, { name, number }: SettingRow, problems: SettingProblem[]): void {
    const key = JSON.stringify([areaId, number, 'not_usable'])
    if (this.told.has(key)) return
    this.told.add(key)
    this.options.log.warn('setting_not_usable', { area: areaId, name, number, why: problems.slice(0, 5).map(({ path, message }) => [path.join('.'), message].filter((text) => text !== '').join(' ')).join('; '), says: 'What the settings file says holds in its place.' })
  }

  private async numberOfRun(areaId: string, runId: string): Promise<number | null> {
    const key = JSON.stringify([areaId, runId])
    const known = this.runs.get(key)
    if (known !== undefined) return known
    return put(this.runs, key, await this.options.store.inArea(areaId, (tx) => getSettingsNumberOfRun(tx, runId), 'settings.of_run'), MOST_RUNS)
  }

  private tell(areaId: string, before: Map<string, StoredSetting> | undefined, after: Map<string, StoredSetting>): void {
    // at the start nothing has changed for anybody
    if (!before) return
    // a change of before can hold from now on, or no more: a part of the area was turned on or off
    const names = [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name)?.row.number !== after.get(name)?.row.number || before.get(name)?.not?.why !== after.get(name)?.not?.why)
    if (names.some(this.isFirst)) this.older.clear()
    if (names.length > 0) for (const listener of this.listeners) listener({ areaId, names })
  }
}

/** What holds of a kind, with these changes on top of the file. */
function valueOf(kinds: SettingKinds, id: string, areaId: string, stored: ReadonlyMap<string, StoredSetting>): unknown {
  const kind: SettingKind = kinds[id]!
  const own = [...stored.values()].filter((one): one is StoredSetting & { kind: NamedKind } => one.kind?.id === id && one.not === null && one.row.value !== null)
  if (own.length === 0) return kind.ofFile(areaId)
  const read = ({ row, kind: named }: { row: SettingRow; kind: NamedKind }): unknown => {
    const reading = named.kind.read(areaId, row.value!, named.key)
    return reading.ok ? withChange(named, areaId, reading.value) : withoutChange(named, areaId)?.value
  }
  if (!kind.keyed) return read(own[0]!)
  return Object.fromEntries([...Object.entries(kind.ofFile(areaId)), ...own.map((one) => [one.kind.key!, read(one)] as const)])
}
