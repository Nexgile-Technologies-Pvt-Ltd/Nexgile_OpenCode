/**
 * A copy of the Runtime that goes to another company, with a part of this one (docs/agents/part-of-a-company.md, #2215). Everything that stays here was deleted from it area by area. What is of
 * the whole Runtime goes last: the designs of emails, the rules of the organisation, the keys that people trusted on the page Studio, and everybody whom no area of the copy names.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { type KeyInUse, keysInUse, STAYS } from '../keys/index.ts'
import { addAreaEvent, type RuntimeKeys } from '../record/index.ts'
import { type HandedOver, handOverRows, listAreas, type OfNoArea, ofNoArea, readInstallation, readWhereabouts, type Store } from '../store/index.ts'
import { BEAT_EVERY_MS } from './installation.ts'

export interface ToHandOver extends OfNoArea {
  /** What goes along. */
  areas: string[]
  /** The address of the Runtime that it was copied from. */
  from: string
  /** A key of that one which something still needs for good, such as the signed lists of before. Nobody hands it over, so the settings of the copy say that it is lost. */
  keyOfFirst: string[]
}
export type LookedOver =
  | ({ kind: 'ready' } & ToHandOver)
  | { kind: 'not_apart' }
  /** Closed or not: their rows are still there, and the settings do not name them. */
  | { kind: 'areas_left'; areas: string[] }
  /** Whoever gets the copy could not open it without a key of the first one, and whoever has that key can open the copy. */
  | { kind: 'key_of_first'; key: string; isFirst: boolean }

export interface HandOverOptions {
  store: Store
  clock: Clock
  keys: RuntimeKeys
  /** The areas that the settings of the copy name. */
  areas: readonly string[]
}

export async function lookOver({ store, keys, areas }: Omit<HandOverOptions, 'clock'>): Promise<LookedOver> {
  const { at, all, has } = await store.asAdministrator(async (tx) => ({ at: await readWhereabouts(tx), all: await listAreas(tx), has: await ofNoArea(tx) }), 'recovery.look-over')
  if (!at?.apart) return { kind: 'not_apart' }
  const left = all.map(({ id }) => id).filter((id) => !areas.includes(id))
  if (left.length > 0) return { kind: 'areas_left', areas: left }
  const ofFirst = (await keysInUse({ store, keys })).filter(({ name }) => name !== null && has.keysOfFirst.includes(name))
  const first = ofFirst.find(({ place }) => place === 'first' || place === 'next' || place === 'still_first') ?? ofFirst.find(needsToOpen)
  if (first) return { kind: 'key_of_first', key: first.name!, isFirst: first.place !== 'behind' }
  return { kind: 'ready', ...has, areas: all.map(({ id }) => id), from: at.apart.from, keyOfFirst: ofFirst.flatMap(({ name, needs }) => (Object.keys(needs).length > 0 ? [name!] : [])) }
}
const needsToOpen = ({ needs }: KeyInUse): boolean => (Object.keys(needs) as Array<keyof typeof needs>).some((need) => !STAYS.includes(need))

/** After `lookOver` has found it ready. `still_works`: a program works with this database, and has in its memory what shall go. */
export async function handOver({ store, clock, areas, by, from, ownerUrl, onLook }: HandOverOptions & { by: string; from: string; ownerUrl: string; onLook?: () => void }): Promise<HandedOver | { kind: 'still_works' }> {
  const look = () => store.asAdministrator((tx) => readInstallation(tx), 'installation.look-apart')
  const before = (await look())!
  onLook?.()
  await pause(clock, 1.5 * BEAT_EVERY_MS)
  if ((await look())!.beat !== before.beat) return { kind: 'still_works' }
  const done = await handOverRows(ownerUrl, before)
  if (done.kind !== 'handed_over') return done
  const { kind: _, ...gone } = done
  for (const area of areas)
    await store.inArea(area, (tx) => addAreaEvent(tx, clock, { type: 'area.handed_over', v: 1, actor: { kind: 'system' }, details: { by: `server:${by}`, from, ...gone } }), 'installation.tell-handed-over')
  return done
}
