/**
 * 50 letters and 50 changes of the model in the Console, while the real program is killed again and again (BAS-2, #1981). Each change is made
 * once and none is lost, each letter goes out once, and each run works to its end with the model that held when it began.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { LETTER_FILES, writesBack } from './letter-out.ts'
import { activate } from './orders.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(240_000)
const AREA = '/api/v1/areas/finance'
const MANY = 50
const numberIn = (text: string): string => /L-\d+-/.exec(text)![0]

let settings = ''
let t: TestInstallation
let model: ScriptedModelServer
let vendor: Bun.Server<undefined>
let office: Bun.Server<undefined>
let ada: TestCaller
let otto: TestCaller
let lea: TestCaller
/** The letters that went out, in their order. */
const given: Array<{ number: string; body: JsonObject }> = []
/** By letter: the models that were asked about it. */
const asked = new Map<string, Set<string>>()
/** How many changes somebody has heard of. */
let changes = 0
/** The calls of runs for which the model was changed since their beginning. */
let late = 0

beforeAll(async () => {
  model = startScriptedModel()
  model.script = writesBack
  vendor = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const text = await request.text()
      const number = numberIn(text)
      const { model: name } = JSON.parse(text) as { model: string }
      if (name !== `change-${changes}`) late++
      const isFirst = !asked.has(number)
      asked.set(number, (asked.get(number) ?? new Set()).add(name))
      // it is asked again a moment later, and by then the model of the area is another one
      if (isFirst) return Response.json({ error: { message: 'Too busy.' } }, { status: 503 })
      const { pathname } = new URL(request.url)
      const answer = await fetch(`${model.url}${pathname.slice('/v1'.length)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: text })
      return new Response(await answer.arrayBuffer(), { status: answer.status, headers: { 'content-type': answer.headers.get('content-type')! } })
    },
  })
  office = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const number = decodeURIComponent(new URL(request.url).pathname.split('/').at(-1)!)
      if (request.method === 'GET') {
        const letter = given.find((one) => one.number === number)
        return letter ? Response.json({ number, ...letter.body }) : Response.json({ error: 'There is no such letter.' }, { status: 404 })
      }
      given.push({ number, body: (await request.json()) as JsonObject })
      // long enough for a kill between the letter and the answer to it
      await Bun.sleep(40)
      return Response.json({})
    },
  })
  t = await createInstallation(
    (text) =>
      (settings = `${text.replace('    roles:\n', `    features: [settings]\n    connections:\n      post: { kind: http, settings: { url: "${office.url.origin}", sign_in: none } }\n    roles:\n`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${vendor.url.origin}/v1", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
network: { noProxy: [127.0.0.1] }
`),
  )
  const program = await t.start({ env: t.env })
  await activate(program, LETTER_FILES)
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const)
    await program.runtime.identities.put('finance', { kind, package: 'orders', id, sponsor: lea.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
  await program.stop()
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await model?.stop()
  await vendor?.stop(true)
  await office?.stop(true)
})

/** The answer, or null when the program was killed meanwhile. */
const ask = async ({ url }: OwnProcess, who: TestCaller, method: string, path: string, body?: unknown, headers?: Record<string, string>) => callProgram({ url } as Program, who, method, `${AREA}${path}`, body, headers).catch(() => null)

test('killed at random moments: every change is there once, every letter goes out once, and no run changes its model', async () => {
  const seed = Number(process.env.KILLED_SEED ?? 1981)
  let state = seed
  const random = () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647
  const runs = new Map<string, string>()
  const done = new Set<string>()

  async function work(program: OwnProcess, isOver: () => boolean): Promise<void> {
    while (!isOver()) {
      // whoever heard nothing sends the same once more
      if (changes < MANY && runs.size >= changes) {
        const answer = await ask(program, ada, 'PUT', '/settings/models.main', { value: { connection: 'own', model: `change-${changes + 1}`, prices: { input: '3.00', output: '15.00' } }, replaces: changes === 0 ? null : changes, reason: `The ${changes + 1}. one` })
        if (answer) {
          expect([answer.status, answer.body]).toEqual([200, { state: 'changed', number: changes + 1, proposal: null }])
          changes++
        }
      }
      if (runs.size < changes) {
        const number = `L-${runs.size}-`
        const answer = await ask(program, otto, 'POST', '/workflows/reply/runs', { input: { number, letter: `Good morning, this is ${number}. I live at Lindenstraße 1, 10117 Berlin. My name is Oliver Whitcombe. I was born on 9 November 1940.` } }, { 'idempotency-key': `letter ${number}` })
        if (answer && answer.status < 300) runs.set(number, answer.body.runId)
      }
      const inbox = await ask(program, lea, 'GET', '/inbox')
      for (const { id } of (inbox?.body.entries ?? []) as Array<{ id: string }>) await ask(program, lea, 'POST', `/approvals/${id}/decide`, { answer: 'yes' })
      for (const run of runs.values()) if (!done.has(run) && (await ask(program, otto, 'GET', `/runs/${run}`))?.body.state === 'done') done.add(run)
      await Bun.sleep(5)
    }
  }

  let kills = 0
  for (; kills < 10 || (changes < MANY && kills < 40); kills++) {
    const program = await startProcess(t, settings)
    let isOver = false
    const working = work(program, () => isOver)
    // now and then long enough to take over what the one before has left behind
    await Bun.sleep(kills % 6 === 5 ? 10_200 + random() * 1_000 : 200 + random() * 1_300)
    await killProcess(program)
    isOver = true
    await working
  }
  const program = await startProcess(t, settings)
  let isOver = false
  const working = work(program, () => isOver)
  await until('all runs are over', () => done.size === MANY, 90_000)
  isOver = true
  await working
  console.log(`seed ${seed}: killed ${kills} times; ${late} calls of runs that began before the newest change`)
  expect(late).toBeGreaterThan(20)

  const rows = (await t.owner`select number, replaces, value->>'model' as model from area_settings order by number`) as Array<{ number: number; replaces: number | null; model: string }>
  expect(rows.map((row) => ({ ...row }))).toEqual(Array.from({ length: MANY }, (_, i) => ({ number: i + 1, replaces: i === 0 ? null : i, model: `change-${i + 1}` })))
  const [{ count }] = (await t.owner`select count(*)::int as count from area_events where area_id = 'finance' and type = 'setting.changed'`) as [{ count: number }]
  expect(count).toBe(MANY)

  expect(given.map(({ number }) => number).toSorted()).toEqual([...runs.keys()].toSorted())
  for (const [number, id] of runs) {
    const [{ began }] = (await t.owner`select settings_number as began from runs where id = ${id}`) as [{ began: number }]
    expect([number, [...asked.get(number)!]]).toEqual([number, [`change-${began}`]])
  }
  await killProcess(program)
})
