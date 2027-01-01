/**
 * "Check everything" (RDY-3) with the real program as processes of its own: two of them share the checks, and are killed, told to end and without their
 * database again and again. Whatever happens, nothing is left over there that the page does not name.
 */
import { SQL } from 'bun'
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { COPIES } from '../../../../infra/dev/connection-copies/accounts.ts'
import type { Program } from '../program.ts'
import { ChecksWorld } from './checks-world.ts'
import { killAll, killProcess, type OwnProcess } from './own-process.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)

/** These show most things at once, so that a check is over in some seconds. Zendesk tells what has happened only after a minute. */
const NAMES = ['todoist', 'freshdesk', 'zendesk', 'confluence-data-center', 'discord', 'jira-data-center', 'clickup']
let world: ChecksWorld
const running = new Set<OwnProcess>()
beforeAll(async () => {
  world = await ChecksWorld.open(NAMES)
  await world.program.stop()
}, 60_000)
afterAll(async () => {
  killAll()
  await world?.drop()
})
// a test that failed leaves no program behind that would work on the checks of the next one
afterEach(async () => {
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
/** Asks one of the programs until somebody answers. */
async function again(method: string, connection: string, more = '', body?: unknown): Promise<{ status: number; body: any }> {
  for (const last = Date.now() + 60_000; Date.now() < last; await Bun.sleep(30)) {
    const one = [...running][Math.floor(Math.random() * running.size)]
    const answer = one && (await world.ask(method, connection, more, body, { program: { url: one.url } as Program }).catch(() => null))
    if (answer && answer.status < 500) return answer
  }
  throw new Error(`Nobody has answered: ${method} ${connection}${more}`)
}
const lastOf = async (connection: string): Promise<any> => (await again('GET', connection)).body.last
const isOver = ({ state }: any): boolean => !['open', 'leaving'].includes(state)
/** Waits until it is over. What it asks a person to do over there, such as a comment at a word of a page, a person does. */
async function over(connection: string): Promise<any> {
  for (let last = await lastOf(connection); ; last = await lastOf(connection)) {
    if (isOver(last)) return last
    if (last.question && !last.question.isAgreed) {
      await COPIES[connection]!.person!(world.apps, last.question)
      // it may be over by now, or ask something else, since it was given to another program
      expect([204, 409]).toContain((await again('POST', connection, '/answer', { id: last.id, question: last.question.number, does: true })).status)
    }
    await Bun.sleep(100)
  }
}
async function begin(connection: string): Promise<string> {
  const { body: { name } } = await again('POST', connection, '/account')
  const id = crypto.randomUUID()
  // the same id once more is the same check, so it can be sent again when nobody has heard the answer
  const { status, body } = await again('POST', connection, '', { id, what: 'changes', given: world.given[connection], account: name })
  if (status !== 200) throw new Error(`${connection}: ${status} ${JSON.stringify(body)}`)
  return id
}
/** As if half a minute had gone by, in which nobody said that they still work on it. */
const itsTimeIsUp = () => world.t.owner`update connection_checks set held_until = now() where held_by is not null`
/** What stands over there and nobody names. A comment lies in its task, so it goes with that. */
const unsaid = (connection: string, left: Array<{ name: string }>): string[] => world.marks(connection).filter((one) => left.length === 0 || !left.some(({ name }) => one.includes(name) || name.startsWith(/Nexgile check \d+/.exec(one)?.[0] ?? '-')))

test('two programs are killed 50 times in the middle of checks: each check ends, and nothing stays over there without a name', async () => {
  world.way.slow(25)
  let falls = 0
  let working = true
  const ends: Record<string, number> = {}
  const programs = [0, 700].map(async (wait) => {
    await Bun.sleep(wait)
    for (let one = await start(); ; one = await start()) {
      // on a full machine a check needs longer than that: until one has come to its end, each program lives a little longer than the one before
      await Bun.sleep((300 + Math.random() * 900) * (ends.done ? 1 : 1 + falls / 10))
      if (!working && falls >= 50) return
      await end(one)
      falls++
      await itsTimeIsUp()
    }
  })
  let count = 0
  /** How often somebody has pressed the button for each check. */
  const pressed = new Map<string, number>()
  const checks = NAMES.map(async (name) => {
    while (falls < 50) {
      const id = await begin(name)
      const last = await over(name)
      expect([name, last.id]).toEqual([name, id])
      count++
      ends[last.why ?? last.state] = (ends[last.why ?? last.state] ?? 0) + 1
      expect([name, last.why, unsaid(name, last.left)]).toEqual([name, last.why, []])
      // done, or so often killed that nobody begins it once more
      expect([null, 'tries']).toContain(last.why)
      // taking it away is ended in the middle as often as the check itself, so somebody presses the button until it is gone
      await until(`nothing of ${name} is there`, async () => {
        const { left, ...one } = await lastOf(name)
        if (!isOver(one)) return false
        if (left.length > 0) {
          expect([204, 409]).toContain((await again('POST', name, '/clean-up', { id })).status)
          pressed.set(id, (pressed.get(id) ?? 0) + 1)
        }
        return left.length === 0 && world.marks(name).length === 0
        // the search of a Jira on its own servers may not know a new issue for a minute
      }, 90_000)
    }
  })
  await Promise.all(checks)
  working = false
  await Promise.all(programs)
  console.log(`${falls} kills, ${count} checks: ${JSON.stringify(ends)}`)
  expect(ends.done).toBeGreaterThan(0)
  // the record says once how each has ended, and once more for each time that somebody has pressed the button
  const events = await world.t.owner<Array<{ id: string; count: number }>>`select details ->> 'check' as id, count(*)::int as count from area_events where type = 'connection.checked' group by 1`
  expect(events.filter((one) => one.count > 1 + (pressed.get(one.id) ?? 0))).toEqual([])
})

test('somebody stops a check 20 times at any moment: what it has made is gone', async () => {
  const one = await start()
  world.way.slow(15)
  let [stopped, made] = [0, 0]
  await Promise.all(NAMES.slice(0, 5).map(async (name) => {
    for (let round = 0; round < 4; round++) {
      const id = await begin(name)
      await Bun.sleep(Math.random() * 1_500)
      const { status } = await again('POST', name, '/stop', { id })
      expect([204, 409]).toContain(status)
      let last = await lastOf(name)
      for (; !isOver(last); last = await lastOf(name)) await Bun.sleep(50)
      if (last.why === 'asked') stopped++
      made += last.now?.made ?? 0
      expect([name, last.left, world.marks(name)]).toEqual([name, [], []])
    }
  }))
  expect([stopped > 10, made > 10]).toEqual([true, true])
  await end(one)
})

test('a program that is told to end gives its checks back at once, and the next one goes on with them', async () => {
  world.way.slow(60)
  const one = await start()
  const ids = new Map<string, string>()
  for (const name of ['todoist', 'freshdesk', 'confluence-data-center', 'discord']) ids.set(name, await begin(name))
  await until('something is there', async () => (await Promise.all([...ids.keys()].map(lastOf))).filter(({ now }) => now?.made > 0).length > 1)
  await end(one, 'SIGTERM')
  expect(await world.t.owner`select connection from connection_checks where held_by is not null`).toHaveLength(0)
  world.way.slow(0)
  const next = await start()
  const from = performance.now()
  for (const [name, id] of ids) {
    const last = await over(name)
    expect([name, last.id, last.state, last.left, world.marks(name)]).toEqual([name, id, 'done', [], []])
  }
  // nobody has waited for a time to run out
  expect(performance.now() - from).toBeLessThan(25_000)
  await end(next)
})

test('PostgreSQL is away for half a minute: nothing goes out without it, and afterwards the check goes on', async () => {
  world.way.slow(60)
  const one = await start()
  const id = await begin('todoist')
  await until('something is there', async () => (await lastOf('todoist')).now?.made > 0)
  const name = decodeURIComponent(new URL(world.t.env.DB_URL!).pathname.slice(1))
  const outside = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  const heard = () => world.apps.log.filter(({ service }) => service === 'todoist').length
  try {
    await outside.unsafe(`alter database "${name}" allow_connections false`)
    await outside`select pg_terminate_backend(pid) from pg_stat_activity where datname = ${name}`
    // the request that is on its way comes to its end
    await Bun.sleep(1_000)
    const before = heard()
    await Bun.sleep(29_000)
    expect(heard() - before).toBe(0)
    expect(one.child.exitCode).toBeNull()
  } finally {
    await outside.unsafe(`alter database "${name}" allow_connections true`)
    await outside.end()
  }
  const owner = new SQL(world.t.env.DB_OWNER_URL!, { max: 1 })
  await owner.end()
  let last = await lastOf('todoist')
  for (; !isOver(last); last = await lastOf('todoist')) await Bun.sleep(100)
  expect([last.id, last.state, last.left, world.marks('todoist')]).toEqual([id, 'done', [], []])
  await end(one)
})
