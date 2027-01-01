/** Made-up settings of an area, one of each sort, over a database (BAS-2, #1981). */
import type { Json } from '../../contracts/index.ts'
import type { RuntimeKeys } from '../../record/case-keys.ts'
import type { AreaTx, Store } from '../../store/index.ts'
import { ManualClock } from '../../testing/index.ts'
import { keyedKind, LiveSettings, type LiveSettingsOptions, oneKind, type SettingApplied, type SettingReading, SettingsDesk } from '../index.ts'

export const keysOf = (...names: string[]): RuntimeKeys => ({ current: names[0]!, keys: new Map(names.map((name, at) => [name, new Uint8Array(32).fill(name.length + at + 1)])) })

export interface Files {
  /** The most, or what stands in no file: 100 holds. */
  most?: number
  /** May not be looser than 10, also when it stands nowhere. */
  rule?: number
  colours?: Record<string, string>
  owners?: string[]
  locked?: string[]
  twoPeople?: string[]
  isOn?: boolean
  /** Doors stand beside those of a page. */
  doors?: Record<string, string>
  hasNoDoors?: boolean
  known?: Record<string, string>
  things?: Record<string, string>
  /** What a change of a door holds before the area. */
  holds?(tx: AreaTx): Promise<void>
}
const NOTHING: Record<string, string> = {}
const withKnown = (things: Record<string, string>, known: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(things).map(([name, says]) => [name, says === '' ? (known[name] ?? '') : says]))
export type DoorSeen = SettingApplied<string>
/** What is around the doors: who goes through them, and what came along with those that a page has taken over from the file. */
export interface AroundDoors {
  usedBy: Record<string, string>
  brought: Array<{ door: string; value: string; by: string }>
}
const number = (value: Json): SettingReading<number> => (typeof value === 'number' ? { ok: true, value } : { ok: false, problems: [{ path: [], message: 'has to be a number' }] })
const larger = (from: number, to: number) => (to > from ? [{ path: [], message: `is more than ${from}` }] : [])

export const kindsOf = (files: Record<string, Files>, doors: DoorSeen[] = [], around: AroundDoors = { usedBy: {}, brought: [] }) => ({
  most: oneKind<number>({
    console: { how: 'stricter', than: 'written', join: Math.min }, looser: larger, second: 'looser', forRuns: 'at_once',
    ofFile: (area) => files[area]?.most ?? 100, isInFile: (area) => files[area]?.most !== undefined, read: (_area, value) => number(value), write: (value) => value,
  }),
  rule: oneKind<number>({
    console: { how: 'stricter', than: 'always', join: Math.min }, looser: larger, second: 'never', forRuns: 'at_once',
    ofFile: (area) => files[area]?.rule ?? 10, isInFile: (area) => files[area]?.rule !== undefined, read: (_area, value) => number(value), write: (value) => value,
  }),
  colours: keyedKind<string>({
    key: /^[a-z]+$/, console: { how: 'free' }, second: 'never', forRuns: 'kept',
    ofFile: (area) => files[area]?.colours ?? {},
    read: (_area, value) => (typeof value === 'string' && value !== 'gone' ? { ok: true, value } : { ok: false, problems: [{ path: ['shade'], message: 'is no colour' }] }),
    // `as front` is the colour of a door, which has to be there
    fits: (_area, value, now) => (value.startsWith('as ') && !Object.hasOwn(now('doors') as object, value.slice(3)) ? [{ path: ['shade'], message: 'is that of no door' }] : []),
    write: (value) => value,
    needs: (_area, would, now, key) => [
      ...(would.wall !== undefined && would.wall === would.door ? [{ path: [], message: `${key} makes the wall and the door the same` }] : []),
      ...((now('rule') as number) < 3 && would.wall === undefined ? [{ path: [], message: 'a strict rule needs a wall' }] : []),
    ],
  }),
  // what is known of a thing, and the things: one without a word of its own takes what is known
  known: keyedKind<string>({
    key: /^[a-z]+$/, console: { how: 'free' }, second: 'never', forRuns: 'kept',
    ofFile: (area) => files[area]?.known ?? NOTHING, read: (_area, value) => ({ ok: true, value: String(value) }), write: (value) => value,
  }),
  things: keyedKind<string>({
    key: /^[a-z]+$/, console: { how: 'free' }, second: 'never', forRuns: 'kept', filled: { from: 'known', with: withKnown },
    ofFile: (area) => files[area]?.things ?? NOTHING, read: (_area, value) => ({ ok: true, value: String(value) }), write: (value) => value,
  }),
  // where each leads: another way needs two people, also when somebody took it away in between
  doors: keyedKind<string>({
    // `own:garden`: also where the file has a door of this name
    key: /^[a-z]+$/, console: { how: 'beside', isInstead: (value) => typeof value === 'string' && value.startsWith('own:') }, second: 'looser', remembers: true, forRuns: 'at_once',
    looser: (from, to) => (to === from ? [] : [{ path: [], message: 'leads elsewhere' }]),
    isThere: (area) => files[area]?.hasNoDoors !== true,
    ofFile: (area) => files[area]?.doors ?? {},
    read: (_area, value) => (typeof value === 'string' ? { ok: true, value: value.replace(/^own:/, '') } : { ok: false, problems: [{ path: [], message: 'is no way' }] }),
    write: (value) => value,
    look: async (_area, value) => (value === 'nowhere' ? [{ path: [], message: 'leads nowhere' }] : []),
    bring: async (_area, door, value) => (value === 'stuck' ? { problems: [{ path: ['key'], message: 'cannot be found' }] } : { write: async (_tx, by) => void around.brought.push({ door, value, by }) }),
    users: async (area) => ({
      hold: async (tx) => files[area]?.holds?.(tx),
      problems: async (_tx, { key, after }) => (after === undefined && around.usedBy[key] ? [{ path: [], message: `${around.usedBy[key]} goes through it.` }] : []),
    }),
    async apply(_tx, change) {
      if (change.after === 'broken') throw new Error('The door broke.')
      doors.push(change)
    },
  }),
  owners: oneKind<string[]>({
    console: { how: 'free' }, second: 'always', forRuns: 'at_once',
    ofFile: (area) => files[area]?.owners ?? [], isInFile: (area) => files[area]?.owners !== undefined,
    read: (_area, value) => (Array.isArray(value) ? { ok: true, value: value as string[] } : { ok: false, problems: [{ path: [], message: 'has to be a list' }] }), write: (value) => value,
  }),
})

export function programOn(store: Pick<Store, 'inArea' | 'asAdministrator'>, files: Record<string, Files> = {}, { keys = keysOf('test'), clock = new ManualClock('2027-01-28T09:00:00Z'), first }: { keys?: RuntimeKeys; clock?: ManualClock; first?: LiveSettingsOptions<ReturnType<typeof kindsOf>>['first'] } = {}) {
  const lines: Array<{ event: string } & Record<string, unknown>> = []
  const has = (area: string, list: 'locked' | 'twoPeople', name: string) => [name, name.split('.')[0]!].some((one) => files[area]?.[list]?.includes(one))
  const doors: DoorSeen[] = []
  const around: AroundDoors = { usedBy: {}, brought: [] }
  const kinds = kindsOf(files, doors, around)
  const isLocked = (area: string, name: string) => has(area, 'locked', name)
  const say = (event: string, details: object) => void lines.push({ event, ...details })
  const live = new LiveSettings({ store, keys, clock, kinds, isOn: (area) => files[area]?.isOn ?? true, isLocked, ...(first && { first }), log: { info: say, warn: say } })
  const desk = new SettingsDesk({ store, keys, clock, kinds, live, isLocked, isOnlyInFile: (name) => name === 'roles', needsTwo: (area, name) => has(area, 'twoPeople', name) })
  return { live, desk, lines, clock, keys, doors, around }
}
