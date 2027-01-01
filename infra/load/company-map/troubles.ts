/**
 * What breaks in the walk over the company map (PRV-4, #2479), each for a time and then whole again: at a source, between, in the programs that put answers together, in platform-api, and
 * in its database.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { LOGINS, type SystemName } from '../../dev/company/install.ts'
import type { Way } from './doors.ts'
import type { Load } from './load.ts'
import type { MapWorld } from './world.ts'

export interface Trouble {
  id: string
  /** As the page of the walk says it. */
  what: string
  /** The system that it happens to. Without one it happens to the platform. */
  source?: SystemName
  /** It is there when this is answered. The answer makes it whole again. */
  begin(world: MapWorld, load: Load, ms: number): Promise<() => Promise<unknown>>
  /** How long it stays. */
  ms: number
}

const S = 1_000
/** The system that has the most questions. */
const ERP = 'erp' satisfies SystemName

/** Whoever put it right in the system presses Check, as the page for the night says. */
const check = async ({ made: { inside: { connections, x } } }: MapWorld, ...names: SystemName[]): Promise<void> => {
  for (const name of names) await x.call(x.P.admin, 'POST', `${x.at(connections[name])}/check`, undefined, 202)
}

const atTheDoor = (id: string, what: string, way: Way, ms = 20 * S): Trouble => ({
  id, what, source: ERP, ms,
  begin: async ({ doors }) => { await doors.becomes(ERP, way); return () => doors.becomes(ERP, { is: 'open' }) },
})

/** The closed processes in which rows of several sources are put together, by the program that began them. Null: that one is gone. */
export function closedProcesses(): Array<{ pid: number; parent: number }> {
  return readdirSync('/proc').filter((name) => /^\d+$/.test(name)).flatMap((name) => {
    try {
      if (!readFileSync(`/proc/${name}/cmdline`, 'utf8').includes('data-across/src/join/child.ts')) return []
      return [{ pid: Number(name), parent: Number(readFileSync(`/proc/${name}/stat`, 'utf8').split(') ').at(-1)!.split(' ')[1]) }]
    } catch { return [] }
  })
}

export const TROUBLES = {
  away: atTheDoor('away', 'The ERP does not answer', { is: 'shut' }),
  asleep: atTheDoor('asleep', 'The ERP sleeps, and wakes up after 20 seconds', { is: 'asleep' }),
  slow: atTheDoor('slow', 'Each answer of the ERP comes 5 seconds later', { is: 'slow', ms: 5 * S }),
  trickles: atTheDoor('trickles', 'The ERP sends one row each second', { is: 'trickles', bytes: 40 }),
  middle: atTheDoor('middle', 'The ERP is gone in the middle of each answer', { is: 'cut', afterBytes: 1_500 }),
  password: {
    id: 'password', what: 'The CRM and the ERP have another password', source: ERP, ms: 20 * S,
    begin: async (world) => {
      const { sources } = world
      const { name, password } = LOGINS.person
      const becomes = async (word: string) => {
        await sources.erp.unsafe(`alter role ${name} password '${word}'`)
        await sources.erp`select pg_terminate_backend(pid) from pg_stat_activity where usename = ${name}`
      }
      await becomes('another-made-up-one')
      return async () => { await becomes(password); await check(world, 'erp', 'crm') }
    },
  },
  table: {
    id: 'table', what: 'The ERP refuses the table of its orders', source: ERP, ms: 20 * S,
    begin: async (world) => {
      const { erp } = world.sources
      await erp.unsafe(`revoke select on dbo."VBAK" from ${LOGINS.person.name}`)
      return async () => { await erp.unsafe(`grant select on dbo."VBAK" to ${LOGINS.person.name}`); await check(world, 'erp') }
    },
  },
  api: {
    id: 'api', what: 'One of two programs that answer is killed', ms: 15 * S,
    begin: async ({ api }) => { await api[0]!.kill(); return () => api[0]!.start() },
  },
  worker: {
    id: 'worker', what: 'The program that does the jobs is killed, at the full hour', ms: 15 * S,
    begin: async ({ worker }, load) => { await load.fullHour(); await Bun.sleep(3 * S); await worker.kill(); return () => worker.start() },
  },
  closed: {
    id: 'closed', what: 'The closed processes are killed, again and again', ms: 0,
    begin: async (_world, _load) => {
      for (const until = Date.now() + 20 * S; Date.now() < until; await Bun.sleep(100)) for (const { pid } of closedProcesses()) try { process.kill(pid, 'SIGKILL') } catch { /* it ended by itself */ }
      return async () => undefined
    },
  },
  full: {
    id: 'full', what: 'Forty questions at once have to be put together, and there is room for eight', ms: 0,
    begin: async ({ people }, load) => {
      await Promise.all(Array.from({ length: 40 }, (_, n) => load.one(people[n % people.length]!, 2)))
      return async () => undefined
    },
  },
  large: {
    id: 'large', what: 'Three questions with very many keys, beside fifty small ones', ms: 0,
    begin: async ({ people }, load) => {
      const many = load.largest ? [1, 2, 3].map(() => load.chat(undefined, load.largest!.what)) : []
      await Bun.sleep(200)
      await Promise.all([...many, ...Array.from({ length: 50 }, (_, n) => load.one(people[n % people.length]!, 1))])
      return async () => undefined
    },
  },
  database: {
    id: 'database', what: 'The database of the platform is away for 30 seconds', ms: 0,
    begin: async ({ database }) => { const back = database.away(30 * S); return () => back },
  },
  disk: {
    id: 'disk', what: 'The disk of the database of the platform is full', ms: 15 * S,
    begin: async ({ database }) => { await database.fill(1); return () => database.fill(0) },
  },
  runner: {
    id: 'runner', what: 'The runner of a chat is gone in the middle of its questions', ms: 0,
    begin: async (_world, load) => {
      for (let n = 0; n < 10; n++) {
        const gone = new AbortController()
        const asked = load.chat(gone.signal)
        await Bun.sleep(50 + 150 * n)
        gone.abort()
        await asked
      }
      return async () => undefined
    },
  },
  clock: {
    id: 'clock', what: 'The clock of one program goes three minutes ahead, and that of the other one three minutes behind', ms: 20 * S,
    begin: async ({ api, worker }, load) => {
      api[0]!.clock(180 * S)
      worker.clock(-180 * S)
      await load.fullHour()
      return async () => { api[0]!.clock(0); worker.clock(0) }
    },
  },
  update: {
    id: 'update', what: 'The programs are replaced by new ones while people ask, one after the other', ms: 0,
    begin: async (world, load) => {
      const replace = async (by: () => Promise<MapWorld['api'][number]>) => {
        for (const at of [0, 1] as const) {
          const before = world.api[at]!
          // the new one answers before the old one is asked to end, and the old one ends what it has begun
          world.api[at] = await by()
          await before.stop()
        }
        await world.worker.stop()
        await world.worker.start()
      }
      const other = process.env.COMPANY_MAP_OTHER_VERSION
      if (!other) { await replace(() => world.another()); return async () => undefined }
      // back to the other version, and then the update itself: at the end all programs are of this version again
      const first = await world.another(other)
      await load.learnOther(first)
      let isFirst = true
      await replace(async () => { const program = isFirst ? first : await world.another(other); isFirst = false; return program })
      await Bun.sleep(20 * S)
      return async () => { await replace(() => world.another()); load.otherIsGone() }
    },
  },
} as const satisfies Record<string, Trouble>
export type TroubleId = keyof typeof TROUBLES

/** Each once alone, and then two at a time. */
export const ORDER: ReadonlyArray<readonly TroubleId[]> = [
  ...(Object.keys(TROUBLES) as TroubleId[]).map((id) => [id]),
  ['away', 'api'], ['slow', 'database'], ['middle', 'closed'], ['trickles', 'worker'], ['password', 'full'], ['asleep', 'runner'],
]

/** All of them from now on, each for its time; answers when all is whole again, with the moment at which the last one was. */
export async function happen(world: MapWorld, load: Load, ids: readonly TroubleId[], log: (line: string) => void): Promise<number> {
  await Promise.all(ids.map(async (id) => {
    const trouble: Trouble = TROUBLES[id]
    log(`${trouble.what}: now`)
    const whole = await trouble.begin(world, load, trouble.ms)
    await Bun.sleep(trouble.ms)
    await whole()
    log(`${trouble.what}: whole again`)
  }))
  return Date.now()
}
