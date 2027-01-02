/**
 * "Check everything" of a database, an index, a model and a service that looks at texts (RDY-4) with the real program as processes of its own: two of
 * them share the checks, and are killed, told to end and without their database again and again. Whatever happens, nothing is left over there that the
 * page does not name.
 */
import type { ProofKind } from '@nexgile/agent-runtime/proof'
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { killAll, killProcess, type OwnProcess } from './own-process.ts'
import { type Given, ProofsWorld } from './proofs-world.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(600_000)

let world: ProofsWorld
/** The schema that the script of the page has made. */
let schema = ''
const running = new Set<OwnProcess>()
beforeAll(async () => {
  world = await ProofsWorld.open()
  schema = await world.tables()
  await world.program.stop()
}, 120_000)
afterAll(async () => {
  killAll()
  await world?.drop()
})
// a test that failed leaves no program behind that would work on the checks of the next one
afterEach(async () => {
  world.store.settle()
  for (const one of [...running]) await end(one)
})
const start = async (): Promise<OwnProcess> => {
  const one = await world.ownProcess()
  running.add(one)
  return one
}
const end = async (one: OwnProcess, signal?: 'SIGTERM'): Promise<void> => {
  running.delete(one)
  await killProcess(one, signal)
}
type Place = readonly [kind: ProofKind, name: string]
/** Asks one of the programs until somebody answers. */
async function again(method: string, [kind, name]: Place, more = '', body?: unknown): Promise<{ status: number; body: any }> {
  for (const last = Date.now() + 60_000; Date.now() < last; await Bun.sleep(30)) {
    const one = [...running][Math.floor(Math.random() * running.size)]
    const answer = one && (await world.ask(method, kind, name, more, body, { program: { url: one.url } as Program }).catch(() => null))
    if (answer && answer.status < 500) return answer
  }
  throw new Error(`Nobody has answered: ${method} ${name}${more}`)
}
const lastOf = async (place: Place): Promise<any> => (await again('GET', place)).body.last
const isOver = ({ state }: any): boolean => !['open', 'leaving'].includes(state)
const overOf = async (place: Place): Promise<any> => {
  let last = await lastOf(place)
  for (; !isOver(last); last = await lastOf(place)) await Bun.sleep(100)
  return last
}
const givenOf = ([kind]: Place): Given => (kind === 'index' ? { makes: true } : kind === 'database' ? { schema } : { costs: true })
async function begin(place: Place): Promise<string> {
  const id = crypto.randomUUID()
  const typed = place[0] === 'index' ? (await again('GET', place)).body.can.place : null
  // the same id once more is the same check, so it can be sent again when nobody has heard the answer
  const { status, body } = await again('POST', place, '', { id, given: givenOf(place), place: typed })
  if (status !== 200) throw new Error(`${place[1]}: ${status} ${JSON.stringify(body)}`)
  return id
}
const ALL: Place[] = [['index', 'handbooks'], ['database', 'shop'], ['model', 'main'], ['cloud-check', 'safety']]
const INDEX = ALL[0]!
/** As if half a minute had gone by, in which nobody said that they still work on it. */
const itsTimeIsUp = () => world.t.owner`update connection_proofs set held_until = now() where held_by is not null`

test('two programs are killed 50 times in the middle of checks: each check ends, and nothing stays over there without a name', async () => {
  let falls = 0
  const programs = [0, 700].map(async (wait) => {
    await Bun.sleep(wait)
    for (let one = await start(); ; one = await start()) {
      await Bun.sleep(300 + Math.random() * 900)
      // the last ones stay, and end what is open. On a slow machine no check is done in the second that the others live
      if (falls >= 50) return
      await end(one)
      falls++
      await itsTimeIsUp()
    }
  })
  const ends: Record<string, number> = {}
  let count = 0
  /** How often somebody has pressed the button for each check. */
  const pressed = new Map<string, number>()
  const checks = ALL.map(async (place) => {
    while (falls < 50) {
      const id = await begin(place)
      const last = await overOf(place)
      expect([place[1], last.id]).toEqual([place[1], id])
      count++
      ends[last.why ?? last.state] = (ends[last.why ?? last.state] ?? 0) + 1
      // done, or so often killed that nobody begins it once more
      expect([null, 'tries']).toContain(last.why)
      if (place !== INDEX) {
        expect(last.left).toEqual([])
        continue
      }
      expect((await world.there()).filter((one) => !last.left.includes(one))).toEqual([])
      // taking it away is ended in the middle as often as the check itself, so somebody presses the button until it is gone
      await until('nothing of the index is there', async () => {
        const one = await lastOf(place)
        if (!isOver(one)) return false
        if (one.left.length > 0) {
          expect([204, 409]).toContain((await again('POST', place, '/clean-up', { id })).status)
          pressed.set(id, (pressed.get(id) ?? 0) + 1)
        }
        return one.left.length === 0 && (await world.there()).length === 0
      }, 90_000)
    }
  })
  await Promise.all(checks)
  await Promise.all(programs)
  console.log(`${falls} kills, ${count} checks: ${JSON.stringify(ends)}`)
  // on a slow machine none may be done in the second that a program lives; the last ones stay, and what begins now is done
  for (const place of ALL) {
    await begin(place)
    const { state, why, left } = await overOf(place)
    expect([place[1], state, why, left]).toEqual([place[1], 'done', null, []])
  }
  // the record says once how each has ended, and once more for each time that somebody has pressed the button
  const events = await world.t.owner<Array<{ id: string; count: number }>>`select details ->> 'check' as id, count(*)::int as count from area_events where type = 'connection.checked' group by 1`
  expect(events.filter((one) => one.count > 1 + (pressed.get(one.id) ?? 0))).toEqual([])
})

test('somebody stops a check 20 times at any moment: what it has made is gone', async () => {
  const one = await start()
  let [stopped, made] = [0, 0]
  for (let round = 0; round < 20; round++) {
    const id = await begin(INDEX)
    await Bun.sleep(Math.random() * 1_500)
    expect([204, 409]).toContain((await again('POST', INDEX, '/stop', { id })).status)
    const last = await overOf(INDEX)
    if (last.why === 'asked') stopped++
    made += last.now?.made ?? 0
    expect([last.left, await world.there()]).toEqual([[], []])
  }
  expect([stopped > 10, made > 10]).toEqual([true, true])
  await end(one)
})

test('a program that is told to end gives its checks back at once, and the next one goes on with them', async () => {
  world.store.order({ fault: 'unavailable', times: 10_000, path: '/points' })
  const one = await start()
  const ids = new Map<Place, string>()
  for (const place of ALL) ids.set(place, await begin(place))
  await until('something is there', async () => (await lastOf(INDEX)).now?.made > 0)
  await end(one, 'SIGTERM')
  expect(await world.t.owner`select name from connection_proofs where held_by is not null`).toHaveLength(0)
  world.store.settle()
  const next = await start()
  const from = performance.now()
  for (const [place, id] of ids) {
    const last = await overOf(place)
    expect([place[1], last.id, last.state, last.left]).toEqual([place[1], id, 'done', []])
  }
  expect(await world.there()).toEqual([])
  // nobody has waited for a time to run out
  expect(performance.now() - from).toBeLessThan(45_000)
  await end(next)
})

test('PostgreSQL is away for half a minute: nothing goes out without it, and afterwards the check goes on', async () => {
  world.store.order({ fault: 'unavailable', times: 10_000, path: '/points' })
  const one = await start()
  const id = await begin(INDEX)
  await until('something is there', async () => (await lastOf(INDEX)).now?.made > 0)
  const name = decodeURIComponent(new URL(world.t.env.DB_URL!).pathname.slice(1))
  const outside = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  try {
    await outside.unsafe(`alter database "${name}" allow_connections false`)
    await outside`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name}`
    // the request that is on its way comes to its end
    await Bun.sleep(3_000)
    world.store.settle()
    const before = await world.there()
    await Bun.sleep(27_000)
    // nothing new is made whose name could not be written down
    expect((await world.there()).filter((made) => !before.includes(made))).toEqual([])
    expect(one.child.exitCode).toBeNull()
  } finally {
    await outside.unsafe(`alter database "${name}" allow_connections true`)
    await outside.end()
  }
  const last = await overOf(INDEX)
  expect([last.id, last.state, last.left, await world.there()]).toEqual([id, 'done', [], []])
  await end(one)
})
