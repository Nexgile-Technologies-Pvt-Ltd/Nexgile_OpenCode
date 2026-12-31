/**
 * A change for an agent that is tried (QUA-5, #2045) in the real program, as a process of its own that nobody asks before it goes: it is killed at a
 * random moment again and again, and its database is away in the middle. The next program goes on with what the one before has told. Nothing that was
 * tried is lost or paid twice, the program that tried it asks no model any more, and what all of them spent stays below the limit.
 * `KILLS=50 AWAY_MS=30000` say how much.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { compareChange, type GroupsReport, GroupsReportSchema, type ImproveReport, ImproveReportSchema, type ImproveState, SIGNS_OF_WORK, type WrongGroup } from '@nexgile/agent-spec/improve'
import { cable } from './cable.ts'
import { goodWay, ImproveWorld } from './improve-world.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { until } from './test-runs.ts'

const KILLS = Number(process.env.KILLS ?? 3)
const AWAY_MS = Number(process.env.AWAY_MS ?? 3_000)
setDefaultTimeout(200_000 + KILLS * 60_000 + AWAY_MS)

const w = new ImproveWorld()
let postgres: SQL
let running: OwnProcess
let settings = ''
let group: WrongGroup
/** How long it takes when nobody disturbs it. */
let wholeMs = 0
const databases = async () => ((await postgres`select datname as name from pg_database where datname like 'nexgile_tests_%'`) as Array<{ name: string }>).map(({ name }) => name)
const USD = '5'
const order = () => w.orderChange(group.id, { ways: 2, usd: USD })
async function endOf(id: string): Promise<ImproveReport> {
  const answer = await w.answerOf(id)
  if (!('result' in answer)) throw new Error(JSON.stringify([answer, running.lines.filter(({ level }) => level !== 'info').slice(-3)]))
  return ImproveReportSchema.parse(answer.result)
}

const { TMPDIR } = process.env
beforeAll(async () => {
  process.env.TMPDIR = mkdtempSync(join(tmpdir(), 'nexgile-improving-killed-'))
  await w.open()
  await w.release()
  await w.lowScores(['When is my invoice due?', 'I ask about the invoice again.', 'My invoice did not say anything.'])
  group = await w.groupOf('day')
  postgres = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  await w.program.stop()
  Object.assign(w.t.env, w.env)
  // the process gets its keys from `startProcess`
  settings = w.text().replace(/^releases:\n[^]*$/m, '')
  running = await startProcess(w.t, settings)
  await until('it is connected', () => w.studio.open === 1)
  const began = Date.now()
  await endOf(order())
  wholeMs = Date.now() - began
})
afterAll(async () => {
  killAll()
  await Promise.all([w.close(), postgres?.close()])
  rmSync(process.env.TMPDIR!, { recursive: true, force: true })
  if (TMPDIR === undefined) delete process.env.TMPDIR
  else process.env.TMPDIR = TMPDIR
})
beforeEach(() => {
  w.waysOf = (mistake) => ({ ways: [goodWay(mistake), { why: 'It is shorter.', edits: [{ do: 'say', agent: 'writer', text: 'Say by which day they pay.' }] }] })
})

/** What was tried before stands in what came after, unchanged. */
function expectKept(before: ImproveState, after: ImproveState): void {
  expect(after.cases).toEqual(before.cases)
  expect(after.before.slice(0, before.before.length)).toEqual(before.before)
  for (const [at, way] of (before.ways ?? []).entries()) expect(after.ways![at]).toEqual({ ...way, runs: [...way.runs, ...after.ways![at]!.runs.slice(way.runs.length)] })
  for (const one of before.tests) {
    const now = after.tests.find(({ id, of }) => id === one.id && of === one.of)!
    expect([now.before.slice(0, one.before.length), now.after.slice(0, one.after.length)]).toEqual([one.before, one.after])
  }
}

test(`the program is killed ${KILLS} times at a random moment: each change goes on in the next one, whole, once, and within its money`, async () => {
  let [met, silent] = [0, 0]
  const reached = new Set<string>()
  for (let time = 0; time < KILLS; time++) {
    const id = order()
    await Bun.sleep(Math.random() * wholeMs)
    if (!w.studio.answers.has(id)) met++
    await killProcess(running)
    // the one that tries it was a program of its own. It ends by itself, and what it had at work is all that it still asks
    await Bun.sleep(1_000)
    const { calls } = w.model
    await Bun.sleep(1_000)
    if (w.model.calls === calls) silent++
    const last = w.toldOf(id).at(-1)
    reached.add(!last ? 'nothing' : last.tests.length > 0 ? 'the tests' : last.ways ? 'the ways' : 'the cases')
    w.studio.endLeases()
    running = await startProcess(w.t, settings)
    const { end, state } = await endOf(id)
    const { verdict, isComplete, cases } = compareChange(state)
    expect({ time, end, verdict, isComplete, cases }).toEqual({ time, end: 'all', verdict: 'better', isComplete: true, cases: { before: { good: 0, of: 3 }, after: { good: 3, of: 3 } } })
    if (last) expectKept(last, state)
    expect(Number(state.spentUsd)).toBeGreaterThanOrEqual(Number(last?.spentUsd ?? 0))
    expect(Number(state.spentUsd)).toBeLessThanOrEqual(Number(USD))
    expect(w.studio.answers.get(id)).toHaveLength(1)
    expect(new Set(state.tests.map(({ of, id: name }) => `${of} ${name}`)).size).toBe(state.testsOf)
  }
  console.log(`${KILLS} kills, ${met} of them with a change at work, which had reached ${[...reached].join(', ')}`)
  expect(silent).toBe(KILLS)
  await until('no database of a try is left', async () => (await databases()).length === 0, 60_000)
})

test(`a look that begins by itself is killed ${KILLS} times at a random moment: each mistake is told once, under the number that Studio knows, with all of its cases`, async () => {
  const { script } = w.model
  // long enough for a kill in the middle
  w.model.script = async (asked) => {
    if (asked.system.startsWith('You read what was written about the work of agents')) await Bun.sleep(400)
    return script(asked)
  }
  const known = [{ id: group.id, name: group.name, cause: group.cause, kind: 'other' as const }]
  const look = async (disturbed?: (id: string) => Promise<void>): Promise<GroupsReport> => {
    // as after a night in which all records of before were deleted: every case is asked again
    await w.t.owner`update wrong_cases set group_id = null`
    await w.t.owner`delete from wrong_groups`
    const id = w.orderGroups({ agent: 'writer', days: 30, signs: [...SIGNS_OF_WORK], known })
    await disturbed?.(id)
    const answer = await w.answerOf(id)
    expect(w.studio.answers.get(id)).toHaveLength(1)
    return GroupsReportSchema.parse('result' in answer ? answer.result : answer)
  }
  const began = Date.now()
  const whole = await look()
  const took = Date.now() - began
  expect(whole.groups.map(({ id, cases }) => [id, cases])).toEqual([[group.id, 3]])
  let met = 0
  for (let time = 0; time < KILLS; time++) {
    const { groups, end, waiting, looked, runs } = await look(async (id) => {
      await Bun.sleep(Math.random() * took)
      if (!w.studio.answers.has(id)) met++
      await killProcess(running)
      w.studio.endLeases()
      running = await startProcess(w.t, settings)
    })
    expect({ time, end, waiting, looked, runs, groups }).toEqual({ time, end: whole.end, waiting: whole.waiting, looked: whole.looked, runs: whole.runs, groups: whole.groups })
  }
  w.model.script = script
  console.log(`${KILLS} kills, ${met} of them with a look at work`)
  expect(((await w.t.owner`select count(*)::int as n from wrong_groups`) as Array<{ n: number }>)[0]!.n).toBe(1)
})

test('two copies of the program side by side: a change is tried by one of them, and when one is killed, the other goes on with it', async () => {
  let other = await startProcess(w.t, settings)
  await until('both of them ask Studio', () => w.studio.open === 2, 20_000)
  w.written.length = 0
  const first = order()
  expect(compareChange((await endOf(first)).state).verdict).toBe('better')
  expect([w.written.length, w.studio.answers.get(first)!.length]).toEqual([1, 1])

  // nobody sees from here which of the two has it, so each of them is killed once
  for (const time of [1, 2]) {
    const id = order()
    await until('a way is tried', () => (w.toldOf(id).at(-1)?.ways?.length ?? 0) > 0, 60_000)
    const last = w.toldOf(id).at(-1)!
    await killProcess(running)
    w.studio.endLeases()
    const { state } = await endOf(id)
    expectKept(last, state)
    expect(compareChange(state)).toMatchObject({ verdict: 'better', isComplete: true })
    expect([w.written.length, w.studio.answers.get(id)!.length], 'nobody asked for the ways again').toEqual([1 + time, 1])
    running = other
    other = await startProcess(w.t, settings)
  }
  await killProcess(other)
})

test('it is killed while a model puts the cases together: the next one makes the same groups, with the same names', async () => {
  const { script } = w.model
  let isAsked = false
  // nothing is in a group any more, so all of it is asked again
  await w.t.owner`update wrong_cases set group_id = null`
  w.model.script = async (asked) => {
    if (asked.system.startsWith('You read what was written about the work of agents') && !isAsked) {
      isAsked = true
      await Bun.sleep(3_000)
    }
    return script(asked)
  }
  const id = w.orderGroups()
  await until('the model is asked', () => isAsked, 20_000)
  await killProcess(running)
  w.studio.endLeases()
  running = await startProcess(w.t, settings)
  const answer = await w.answerOf(id)
  w.model.script = script
  const { groups, end, waiting } = GroupsReportSchema.parse('result' in answer ? answer.result : answer)
  expect([end, waiting, groups.map(({ name, cases }) => [name, cases])]).toEqual(['all', 0, [[group.name, 3]]])
  expect(groups[0]!.id).toBe(group.id)
})

test(`the database is away for ${AWAY_MS / 1000} seconds in the middle: the change ends, and nothing that broke counts as good or as failed`, async () => {
  const way = await cable(w.t.env.DB_URL!)
  await killProcess(running, 'SIGTERM')
  const over = Object.fromEntries((['DB_URL', 'DB_OWNER_URL', 'TESTS_URL', 'TESTS_OWNER_URL'] as const).map((name) => [name, way.through(w.t.env[name]!)]))
  try {
    running = await startProcess({ ...w.t, env: { ...w.t.env, ...over } }, settings)
    const id = order()
    await until('two cases were tried', () => (w.toldOf(id).at(-1)?.before.length ?? 0) >= 2 || w.studio.answers.has(id), 60_000)
    way.cut()
    await Bun.sleep(AWAY_MS)
    way.mend()
    w.studio.endLeases()
    const { end, state } = await endOf(id)
    const runs = [...state.before, ...(state.ways ?? []).flatMap((one) => one.runs), ...state.tests.flatMap((one) => [...one.before, ...one.after])]
    console.log(`it ended with "${end}", and ${runs.filter(({ result }) => result === 'unknown').length} of ${runs.length} tries were broken by it`)
    const { verdict, fell } = compareChange(state)
    expect(['all', 'no_cases']).toContain(end)
    // nobody can say how those would have ended, so none of them makes the change worse or better than it is
    expect(fell).toEqual([])
    expect(['better', 'unknown']).toContain(verdict)
    expect(running.child.exitCode).toBeNull()
  } finally {
    await killProcess(running, 'SIGTERM')
    way.close()
    running = await startProcess(w.t, settings)
  }
  expect(compareChange((await endOf(order())).state).verdict).toBe('better')
})
