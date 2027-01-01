/**
 * A copy of a Runtime that works beside the first one, for example to try an update (docs/agents/copies.md, #2215).
 *
 * The database of a copy has every key of the first one, its bots, its schedules and its open runs, and its people. Started as it is, it does the same work a
 * second time, in the same systems and for the same people. Nobody can see from inside which of the two a program is. But the two cannot have the same address in
 * the browser: so a program writes its own into the database, and one that finds another there does not start before somebody has said what happened.
 */
import { pause } from '../clock/index.ts'
import type { Clock } from '../contracts/index.ts'
import { addAreaEvent } from '../record/index.ts'
import { setStopIn, StopSwitches } from '../stops/index.ts'
import {
  beginNewSeries, endActionsOfWorkers, endAllSessions, endChannelWork, endOpenRecoveries, holdInstallation, listAreas, listConnectionRows, NOTHING_TAKEN, noteApart, noteWhereabouts, putInstallation, readInstallation, readWhereabouts,
  type Store, type TakenApart, takeApart, type Whereabouts,
} from '../store/index.ts'
import { BEAT_EVERY_MS } from './installation.ts'
import { mayMove, readMark } from './mark.ts'

/** Where this program works. `objects`: null for a folder, because two machines have each their own under the same name. */
export interface Place {
  address: string
  objects: string | null
}

/** What makes two addresses the same one: the machine with its port and the path. Whoever takes `https` in the place of `http` has not moved. */
const sameness = (address: string): string => address.replace(/^https?:\/\//, '').replace(/\/+$/, '').toLowerCase()
export const isSameAddress = (one: string, other: string): boolean => sameness(one) === sameness(other)

/**
 * Null: this database works here, or nobody knows yet where it does. Else where it worked before, and until when: the program must not start. A copy that somebody was
 * given to take it to another place (`markForACopy`) may: its areas wait for their operators all the same.
 */
export async function workedElsewhere(store: Store, { address }: Pick<Place, 'address'>): Promise<{ address: string; until: Date } | null> {
  const { at, row } = await store.asAdministrator(async (tx) => ({ at: await readWhereabouts(tx), row: await readInstallation(tx) }), 'installation.whereabouts')
  if (!at?.address || !row || isSameAddress(at.address, address)) return null
  return mayMove(await readMark(store.objects)) ? null : { address: at.address, until: row.beatAt }
}

/** From now on this is where the installation works: a program has started here, or somebody says that it has moved. Gives what stood there before. */
export async function worksHere(store: Store, { address, objects }: Place): Promise<Whereabouts | null> {
  return store.asAdministrator(async (tx) => {
    const before = await readWhereabouts(tx)
    await noteWhereabouts(tx, { address, objects })
    return before
  }, 'installation.works-here')
}

export type SetApart =
  | { kind: 'apart'; areas: Map<string, TakenApart & { /** Each has a stop of its own, until somebody has looked at it. */ connections: number }> }
  | { kind: 'is_apart'; at: Date; from: string }
  /** The database names another address than the one that somebody gave for the first Runtime. */
  | { kind: 'another'; address: string }
  /** That is the address of this one. */
  | { kind: 'itself' }
  | { kind: 'same_objects' }
  /** `where`: what is seen to go on, the database or the object store. */
  | { kind: 'still_works'; where: 'database' | 'objects' }

export interface ApartOptions {
  store: Store
  clock: Clock
  place: Place
  /** The address of the first one. Whoever names it knows which of the two this is: nothing here can be brought back. */
  from: string
  by: string
  /** Tells that a look takes some seconds. */
  onLook?: () => void
}

/**
 * Makes a Runtime of its own out of a copy, before its first start: with everything that it knows, and without a way to anything that the first one has. Every open run
 * ends, and nothing new begins before somebody lifts the stop.
 */
export async function setApart({ store, clock, place, from, by, onLook }: ApartOptions): Promise<SetApart> {
  const look = () => store.asAdministrator(async (tx) => ({ at: await readWhereabouts(tx), row: await readInstallation(tx) }), 'installation.look-apart')
  const { at: known, row } = await look()
  // a copy of a copy names the address of that one, and is a new one
  if (known?.apart && known.address && isSameAddress(known.address, place.address)) return { kind: 'is_apart', ...known.apart }
  if (isSameAddress(from, place.address)) return { kind: 'itself' }
  if (known?.address && !isSameAddress(known.address, from)) return { kind: 'another', address: known.address }
  if (place.objects !== null && known?.objects === place.objects) return { kind: 'same_objects' }
  const mark = await readMark(store.objects)
  if (row) {
    // the first one still counts in its own places, so what does not stand still is not a copy
    onLook?.()
    await pause(clock, 1.5 * BEAT_EVERY_MS)
    if ((await look()).row?.beat !== row.beat) return { kind: 'still_works', where: 'database' }
    if ((await readMark(store.objects))?.beat !== mark?.beat) return { kind: 'still_works', where: 'objects' }
  }
  const at = clock.now()
  const who = `server:${by}`
  // the stops first, so that nothing begins when what comes after them fails
  const open = (await store.asAdministrator((tx) => listAreas(tx), 'installation.areas')).filter(({ closedAt }) => closedAt === null)
  const switches = new StopSwitches({ store, clock })
  const reason = `This Runtime was made from a copy of ${from}. Lift this stop when its connections lead to systems for tests.`
  // somebody asks again after the command was ended on its way
  const isHeld = open[0] !== undefined && (await switches.list(open[0].id)).some((stop) => stop.covers === 'runtime' && stop.reason === reason)
  if (!isHeld) await switches.setForAll({ form: 'end', reason }, by)
  const connections = new Map<string, number>()
  for (const { id: area } of open) {
    // some need no key, and the key of others stands in the settings. So each one waits by itself, also when the stop over everything is lifted
    await store.inArea(area, async (tx) => {
      const names = (await listConnectionRows(tx)).map(({ name }) => name)
      for (const id of names) await setStopIn(tx, clock, { covers: 'connection', id, form: 'pause', reason: `It leads where the Runtime at ${from} works. Lift this stop when it leads to a system for tests.` }, { kind: 'server', name: by })
      connections.set(area, names.length)
    }, 'installation.stop-connections')
  }
  const taken = await store.asAdministrator(async (tx) => {
    const held = await holdInstallation(tx, { life: crypto.randomUUID(), at })
    const gone = await takeApart(tx, { at, by: who })
    await endAllSessions(tx, at)
    await endActionsOfWorkers(tx, at)
    await endChannelWork(tx, at)
    await beginNewSeries(tx, crypto.randomUUID())
    await endOpenRecoveries(tx, { at, by: who })
    const lives = new Set([held.life, ...(mark ? [mark.life, ...mark.known] : []), ...held.known])
    await putInstallation(tx, { ...held, life: crypto.randomUUID(), known: [...lives].slice(0, 200), beatAt: at, isMarked: false, waits: false, other: null })
    await noteApart(tx, { at, from })
    await noteWhereabouts(tx, place)
    return gone
  }, 'installation.set-apart')
  const areas = new Map<string, TakenApart & { connections: number }>()
  for (const area of new Set([...open.map(({ id }) => id), ...taken.keys()])) areas.set(area, { ...(taken.get(area) ?? NOTHING_TAKEN), connections: connections.get(area) ?? 0 })
  for (const { id: area } of open)
    await store.inArea(area, (tx) => addAreaEvent(tx, clock, { type: 'area.apart', v: 1, actor: { kind: 'system' }, details: { by: who, from, ...areas.get(area)! } }), 'installation.tell-apart')
  return { kind: 'apart', areas }
}
