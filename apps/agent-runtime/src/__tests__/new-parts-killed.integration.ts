/**
 * Parts of an area are turned on and off while the real program is killed 50 times at random moments (RDY-1, #2127), and an employee writes to an
 * agent all the time. Every change that somebody asked for is made once, two parts that go together are never half on, and each message has its
 * one answer, also when the part "chat" was off or the program dead in the middle of it.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { HELPER, helpdeskIn, HelpdeskWorld, type Says, wordsOf } from './helpdesk.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(400_000)
const AREA = '/api/v1/areas/finance'
const KILLS = 50
const MESSAGES = 50

const world = new HelpdeskWorld()
let settings = ''
let t: TestInstallation
let ada: TestCaller
let emma: TestCaller
beforeAll(async () => {
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text).replaceAll('features: [chat]', 'features: [files]')), undefined, { off: 'as-written' })
  const program = await t.start({ fetch: world.fetch })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  emma = await addPerson(program, 'Emma', { finance: ['employee'] })
  await helpdeskIn(program)
  await program.stop()
  // the model takes a moment, so that many of them are killed or turned off in the middle
  world.script = async ({ asked }): Promise<Says> => {
    await Bun.sleep(60)
    return `This is the answer to ${/M-\d+/.exec(asked.at(-1)!)![0]}.`
  }
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await world.stop()
})

/** The answer, or null when the program was killed meanwhile. */
const ask = async ({ url }: OwnProcess, who: TestCaller, method: string, path: string, body?: unknown, headers?: Record<string, string>) => call({ url } as Program, who, method, `${AREA}${path}`, body, headers).catch(() => null)

test('killed 50 times at random moments: every change once, no two parts half on, and one answer for each message', async () => {
  const seed = Number(process.env.KILLED_SEED ?? 2127)
  let state = seed
  const random = () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647
  /** What was asked for and answered: the numbers of the two changes. */
  const made: Array<[chat: number, runs: number]> = []
  const talks = new Map<number, string>()
  const refused = { off: 0 }

  async function turning(program: OwnProcess, isOver: () => boolean): Promise<void> {
    while (!isOver()) {
      const on = made.length % 2 === 0
      const [chat, runs] = made.at(-1) ?? [null, null]
      // whoever heard nothing sends the same once more
      const answer = await ask(program, ada, 'POST', '/new-parts', { parts: [{ part: 'chat', on, replaces: chat }, { part: 'runs', on, replaces: runs }], reason: `The ${made.length + 1}. time`, knows: ['stops_conversations', 'stops_runs', 'stops_releases'] })
      if (!answer) return
      expect([answer.status, answer.body.error]).toEqual([200, undefined])
      const numberOf = (name: string): number => answer.body.parts.find(({ part }: { part: string }) => part === name).number
      made.push([numberOf('chat'), numberOf('runs')])
      await Bun.sleep(on ? 250 : 60)
    }
  }
  async function writing(program: OwnProcess, isOver: () => boolean): Promise<void> {
    while (!isOver() && talks.size < MESSAGES) {
      const number = talks.size
      const answer = await ask(program, emma, 'POST', '/conversations', { ...HELPER, text: `M-${number}: is INV-1 paid?` }, { 'idempotency-key': `message ${number}` })
      if (!answer) return
      if (answer.status === 200 || answer.status === 201) talks.set(number, answer.body.conversation)
      else if (answer.status === 404) refused.off++
      else throw new Error(`${answer.status} ${JSON.stringify(answer.body)}`)
      await Bun.sleep(20)
    }
  }

  for (let kills = 0; kills < KILLS; kills++) {
    const program = await startProcess(t, settings, { off: 'as-written' })
    let isOver = false
    const working = Promise.all([turning(program, () => isOver), writing(program, () => isOver)])
    await Bun.sleep(random() * 900)
    await killProcess(program)
    isOver = true
    await working
  }

  const program = await startProcess(t, settings, { off: 'as-written' })
  if (made.length % 2 === 0) {
    let isOver = false
    const working = turning(program, () => isOver)
    await until('they are on', () => made.length % 2 === 1)
    isOver = true
    await working
  }
  await writing(program, () => false)
  expect(talks.size).toBe(MESSAGES)
  await until('each message has its answer', async () => {
    for (const id of talks.values()) if ((await ask(program, emma, 'GET', `/conversations/${id}/messages`))!.body.messages[1]?.state !== 'answered') return false
    return true
  }, 90_000)
  for (const [number, id] of talks) {
    const { messages } = (await ask(program, emma, 'GET', `/conversations/${id}/messages`))!.body
    expect([number, messages.map(wordsOf)]).toEqual([number, [`M-${number}: is INV-1 paid?`, `This is the answer to M-${number}.`]])
  }

  const rows = (await t.owner`select number, name, value::text as value, replaces from area_settings where area_id = 'finance' order by number`) as Array<{ number: number; name: string; value: string; replaces: number | null }>
  // two changes, one after the other, each on top of the one before of its name
  expect(rows.map((row) => ({ ...row }))).toEqual(made.flatMap(([chat, runs], at) => [
    { number: chat, name: 'parts.chat', value: String(at % 2 === 0), replaces: made[at - 1]?.[0] ?? null },
    { number: runs, name: 'parts.runs', value: String(at % 2 === 0), replaces: made[at - 1]?.[1] ?? null },
  ]).toSorted((one, other) => one.number - other.number))
  const [{ count }] = (await t.owner`select count(*)::int as count from area_events where area_id = 'finance' and type = 'setting.changed'`) as [{ count: number }]
  expect(count).toBe(made.length * 2)
  const [{ conversations }] = (await t.owner`select count(*)::int as conversations from conversations where area_id = 'finance'`) as [{ conversations: number }]
  expect(conversations).toBe(MESSAGES)
  console.log(`[new-parts] seed ${seed}: killed ${KILLS} times; ${made.length} times two parts were turned; ${refused.off} messages came while chat was off`)
  expect(made.length).toBeGreaterThan(20)
  expect(refused.off).toBeGreaterThan(5)
  await killProcess(program)
})
