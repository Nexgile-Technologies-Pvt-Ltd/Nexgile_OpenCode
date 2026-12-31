/**
 * What the program knows about each setting that a page of the Console may change (BAS-2, #1981). Whoever adds one writes a kind and nothing else:
 * the store, the list of changes, the second person, the way back and the command that writes a file come from here.
 */
import type { Json } from '../contracts/index.ts'
import type { AreaTx } from '../store/index.ts'

/** What is wrong with a value. No message repeats the value. */
export interface SettingProblem {
  /** Where in the value: `['places', 'to_system', 'email']`. Empty: all of it. */
  path: ReadonlyArray<string | number>
  message: string
}

export type SettingReading<Value> = { ok: true; value: Value } | { ok: false; problems: SettingProblem[] }

interface Common<Value> {
  /**
   * What a page may do beside the file. `free`: any value holds in its place. `stricter`: the two are joined, and what allows more than the file is
   * refused, now and when the file changes later. `than` says what counts as the file: `written`, only what stands there; `always`, also what the
   * program takes by itself when nothing stands there. `beside`: a page adds others beside those of the file, which stay with the file. The Console
   * never shows what the file says of them, because it can name places on the machine. `isInstead`: a value that says of itself that it takes the
   * place of what the file says there. Nobody does that by the way, such as when the file names something later that a page had made before.
   */
  readonly console: { how: 'free' } | { how: 'beside'; isInstead?(value: Json): boolean } | { how: 'stricter'; than: 'written' | 'always'; join(file: Value, own: Value): Value }
  /** The settings file cannot say it, so the command that writes what pages have saved into the file leaves it out: the reason and the person of each change count. */
  readonly onPagesAlone?: true
  /** Where `to` allows more than `from`. Without it, nothing of this kind is stricter or looser. */
  looser?(from: Value, to: Value): SettingProblem[]
  /** When a second administrator has to agree: never, when the new value allows more than the one that holds, or always. The settings file can ask for one always (`twoPeople`). */
  readonly second: 'never' | 'looser' | 'always'
  /** What held before somebody took it away counts for `looser` too: else one administrator alone could take it away and make another in its place. */
  readonly remembers?: true
  /** `kept`: a run that began before a change goes on with the value of before. `at_once`: every run has the new one from then on. */
  readonly forRuns: 'kept' | 'at_once'
  /** Reads a value as the settings file writes it. */
  read(areaId: string, value: Json, key: string | null): SettingReading<Value>
  /**
   * What the value names that has to be there: a setting beside it, which another page can change. Asked wherever `read` is, also of what somebody saved long
   * ago: a value whose place is gone holds no more. `now`: other settings of the area; those of a kind that has this question itself are not held to it.
   */
  fits?(areaId: string, value: Value, now: (name: string) => unknown, key: string | null): SettingProblem[]
  /** The value as the settings file writes it, so that `read` gives the same. It never has a secret. */
  write(value: Value): Json
  /**
   * Fields with the name of a secret that hold none, because `read` takes only words of its own there: `places.to_model.secret` says what happens
   * with keys. What has the shape of a key is refused there too.
   */
  isNoSecret?(path: SettingProblem['path']): boolean
  /** Whether the area has this kind at all: a part that is switched off has none. Without it, every area has it. */
  isThere?(areaId: string): boolean
  /**
   * What the program works with has more in it than what somebody wrote: something that another kind of the area says, such as the price of a model that
   * holds for every role. `ownOf` and the pages for a change never have it, or a change would take it into this value.
   */
  readonly filled?: { from: string; with(value: any, from: any): any }
  /** What only a question outside can tell, such as where a name leads, or what a release has. Asked when somebody changes it or agrees, and not later. */
  look?(areaId: string, value: Value, key: string | null): Promise<SettingProblem[]>
}

/**
 * Who works with a setting of a kind and cannot go on after a change, such as a release that needs a connection. Both are asked in the transaction of
 * the change: `hold` first of all, so that nobody can begin to need it from then on, and `problems` before anything is written.
 */
export interface SettingUsers<Value> {
  hold(tx: AreaTx): Promise<void>
  problems(tx: AreaTx, change: Pick<SettingApplied<Value>, 'key' | 'before' | 'after' | 'by'>): Promise<SettingProblem[]>
  /** Why whoever makes this change may not make it, though they may change settings: a sentence. Null: they may. Asked again when a second administrator agrees, of whoever proposed it. */
  mayNot?(tx: AreaTx, change: Pick<SettingApplied<Value>, 'key' | 'before' | 'after' | 'by'>): Promise<string | null>
  /** What speaks against the change and does not forbid it: whoever makes it, and whoever agrees to it, says that they know. `now`: other settings of the area. */
  doubts?(tx: AreaTx, change: Pick<SettingApplied<Value>, 'key' | 'before' | 'after'>, now: (name: string) => unknown): Promise<SettingDoubt[]>
  /** Whether a second administrator has to agree to this change, because of what else becomes looser with it: beside `second`, and never in place of it. Asked after `problems`, which may have looked at the database for it. */
  asksTwo?(change: Pick<SettingApplied<Value>, 'key' | 'before' | 'after'>): boolean
}

export interface SettingDoubt {
  /** By which a person says that they know: `no_tools`. */
  code: string
  /** For people: what would go wrong, and for whom. */
  message: string
}

/** A change on its way into the database. `before`: what held until now, as far as the Runtime can say. Undefined: nothing did, or does then. */
export interface SettingApplied<Value> {
  areaId: string
  key: string
  before: Value | undefined
  after: Value | undefined
  /** Of this change. */
  number: number
  /** Whoever changed it. */
  by: string
  at: Date
}

/** One setting, such as `content`. */
export interface OneKind<Value> extends Common<Value> {
  readonly keyed: false
  /** What holds without a change: what the file says, or what is taken when it says nothing. */
  ofFile(areaId: string): Value
  /** Whether the file says something. */
  isInFile(areaId: string): boolean
  /** What it needs beside it that is not there. `would`: what would hold after the change. `now`: other settings of the area as they are. Asked when somebody changes it, and not later. */
  needs?(areaId: string, would: Value, now: (name: string) => unknown): SettingProblem[]
}

/** Many of one kind, each with a key behind a dot, such as `models.main`. */
export interface KeyedKind<Value> extends Common<Value> {
  readonly keyed: true
  /** What a key looks like: `^…$`. */
  readonly key: RegExp
  /** What holds without a change. */
  ofFile(areaId: string): Readonly<Record<string, Value>>
  /** Whether the file says it. Without this, it says everything that `ofFile` has. */
  isInFile?(areaId: string, key: string): boolean
  /** As above. `would` has all of them, with the change of `key` in it. */
  needs?(areaId: string, would: Readonly<Record<string, Value>>, now: (name: string) => unknown, key: string): SettingProblem[]
  /** Asked before the database is held, because what it looks at can lie outside of it. A change that takes something away from a user is refused with what `problems` says. */
  users?(areaId: string): Promise<SettingUsers<Value>>
  /**
   * What a value brings along when it takes the place of what the file says: its secrets, which the file has elsewhere. It is asked before the
   * database is held, and `write` is done together with the change.
   */
  bring?(areaId: string, key: string, value: Value): Promise<{ problems: SettingProblem[] } | { write(tx: AreaTx, by: string): Promise<void> }>
  /** What else stands in the database for it. It is written together with the change, so none of the two is ever there alone. */
  apply?(tx: AreaTx, change: SettingApplied<Value>): Promise<void>
}

export type SettingKind<Value = any> = OneKind<Value> | KeyedKind<Value>
export type SettingKinds = Readonly<Record<string, SettingKind>>

/** What the program gets when it asks for a kind: the value, or all of them by their keys. */
export type ValueOf<Kind> = Kind extends KeyedKind<infer Value> ? Readonly<Record<string, Value>> : Kind extends OneKind<infer Value> ? Value : never

export const oneKind = <Value>(kind: Omit<OneKind<Value>, 'keyed'>): OneKind<Value> => ({ keyed: false, ...kind })
export const keyedKind = <Value>(kind: Omit<KeyedKind<Value>, 'keyed'>): KeyedKind<Value> => ({ keyed: true, ...kind })

export interface NamedKind {
  id: string
  kind: SettingKind
  /** Behind the dot. Null: the kind has one value alone. */
  key: string | null
}

/** The kind of a name such as `models.main`. Null: this version of the program knows none. */
export function kindOf(kinds: SettingKinds, name: string): NamedKind | null {
  const dot = name.indexOf('.')
  const [id, key] = dot < 0 ? [name, null] : [name.slice(0, dot), name.slice(dot + 1)]
  const kind = Object.hasOwn(kinds, id) ? kinds[id]! : null
  if (!kind || kind.keyed !== (key !== null) || (kind.keyed && !kind.key.test(key!))) return null
  return { id, kind, key }
}

/** What stands in the file for this name. Undefined: nothing. */
export function inFile({ kind, key }: Pick<NamedKind, 'kind' | 'key'>, areaId: string): { value: unknown } | undefined {
  if (!kind.keyed) return kind.isInFile(areaId) ? { value: kind.ofFile(areaId) } : undefined
  const all = kind.ofFile(areaId)
  return Object.hasOwn(all, key!) && (kind.isInFile?.(areaId, key!) ?? true) ? { value: all[key!] } : undefined
}

/** A value of a page that takes the place of what the file says under the same name. */
export const isInstead = ({ kind }: Pick<NamedKind, 'kind'>, own: Json | null): boolean => own !== null && kind.console.how === 'beside' && kind.console.isInstead?.(own) === true

/** The page adds only what the file does not name: this name is the file's. `own`: the value of the page, which can say that it takes its place. */
export const isOfFileAlone = (named: Pick<NamedKind, 'kind' | 'key'>, areaId: string, own: Json | null): boolean =>
  named.kind.console.how === 'beside' && inFile(named, areaId) !== undefined && !isInstead(named, own)

/** What holds without any change: what the file says, or what the program takes when it says nothing. Undefined: nothing. */
export function withoutChange({ kind, key }: Pick<NamedKind, 'kind' | 'key'>, areaId: string): { value: unknown } | undefined {
  if (!kind.keyed) return { value: kind.ofFile(areaId) }
  const all = kind.ofFile(areaId)
  return Object.hasOwn(all, key!) ? { value: all[key!] } : undefined
}

/** What a value from a page may not be looser than. Undefined: it may be anything. */
export function limitOf({ kind, key }: Pick<NamedKind, 'kind' | 'key'>, areaId: string): { value: unknown } | undefined {
  if (kind.console.how !== 'stricter') return undefined
  return kind.console.than === 'written' ? inFile({ kind, key }, areaId) : withoutChange({ kind, key }, areaId)
}

/** What holds when somebody has set `own`. */
export function withChange({ kind, key }: Pick<NamedKind, 'kind' | 'key'>, areaId: string, own: unknown): unknown {
  const limit = limitOf({ kind, key }, areaId)
  return limit && kind.console.how === 'stricter' ? kind.console.join(limit.value, own) : own
}
