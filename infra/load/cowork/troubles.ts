/** What breaks in the walk with many at once (LST-4), each for a time and then whole again. */
import type { Load } from './load.ts'
import type { CoworkWorld } from './world.ts'

export interface Trouble {
  id: string
  /** As the page of the walk says it. */
  what: string
  /** It is there when this is answered. The answer makes it whole again. */
  begin(world: CoworkWorld, load: Load): Promise<() => Promise<unknown>>
  /** How long it stays. */
  ms: number
}

const S = 1_000

/** Messages that each address of a task gets in the same second, at the full hour. */
export const AT_THE_HOUR = 20

export const TROUBLES = {
  hour: {
    id: 'hour', what: 'All schedules fall on the same second', ms: 0,
    // hundreds of schedules in other programs, each of which calls an address. The workspaces that wake then are in full-hour.integration.ts
    begin: async ({ sides }, load) => {
      await Promise.all(sides.flatMap(side => side.addresses.flatMap(address => Array.from({ length: AT_THE_HOUR }, () => load.message(side, address)))))
      return async () => {}
    },
  },
  database: {
    id: 'database', what: 'The database is away for 30 seconds', ms: 0,
    // its machine loses the power: it comes back by itself, with what it had written down
    begin: async ({ database }) => {
      const back = database.away(30 * S)
      return () => back
    },
  },
  api: {
    id: 'api', what: 'One of two programs that answer is killed', ms: 30 * S,
    begin: async ({ api }) => {
      await api[0]!.kill()
      return () => api[0]!.start()
    },
  },
  worker: {
    id: 'worker', what: 'The program that does the jobs is killed', ms: 30 * S,
    begin: async ({ worker }) => {
      await worker.kill()
      return () => worker.start()
    },
  },
  objects: {
    id: 'objects', what: 'The object storage answers 503', ms: 60 * S,
    begin: async ({ objects }) => {
      if (!objects) throw new Error('There is no object storage without Docker.')
      objects.way.fails = { status: 503, headers: { 'content-type': 'application/xml', 'retry-after': '5' }, body: '<?xml version="1.0" encoding="UTF-8"?><Error><Code>SlowDown</Code><Message>Please reduce your request rate.</Message></Error>' }
      return async () => void (objects.way.fails = null)
    },
  },
  git: {
    id: 'git', what: 'The Git host answers 429', ms: 60 * S,
    begin: async ({ github }) => {
      const over = github.fault({ path: /^\/(?!_dev)/, status: 429, headers: { 'retry-after': '20', 'x-ratelimit-remaining': '0' }, body: { message: 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.' } })
      return async () => over()
    },
  },
  clock: {
    id: 'clock', what: 'The clock of two programs jumps ten minutes ahead, and back', ms: 60 * S,
    begin: async ({ api, worker }) => {
      for (const program of [api[0]!, worker]) program.clock(600 * S)
      return async () => {
        for (const program of [api[0]!, worker]) program.clock(0)
      }
    },
  },
  slow: {
    id: 'slow', what: 'The clock of one program goes five minutes behind', ms: 60 * S,
    begin: async ({ api }) => {
      api[1]!.clock(-300 * S)
      return async () => api[1]!.clock(0)
    },
  },
  disk: {
    id: 'disk', what: 'The disk of the database is full', ms: 30 * S,
    begin: async ({ database }) => {
      await database.fill(1)
      return () => database.fill(0)
    },
  },
} as const satisfies Record<string, Trouble>
export type TroubleId = keyof typeof TROUBLES

/** Each once alone, then two together, then three. */
export const ORDER: ReadonlyArray<readonly TroubleId[]> = [
  ['hour'], ['database'], ['api'], ['worker'], ['objects'], ['git'], ['clock'], ['slow'], ['disk'], ['api', 'git'], ['worker', 'database'], ['database', 'objects', 'worker'],
]

/** All of them from now on, each for its time; answers when all is whole again. */
export async function happen(world: CoworkWorld, load: Load, ids: readonly TroubleId[], log: (line: string) => void): Promise<void> {
  await Promise.all(ids.map(async (id) => {
    const trouble: Trouble = TROUBLES[id]
    log(`${trouble.what}: now`)
    const whole = await trouble.begin(world, load)
    await Bun.sleep(trouble.ms)
    await whole()
    log(`${trouble.what}: whole again`)
  }))
}
