/** Agents of other platforms ask ours a thousand times (OPN-4): how long the lists take, and what the protocol costs beside a start over REST. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type AskedWorld, askedWorld, callerKey, serve } from './asked-world.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(120_000)

let w: AskedWorld
let partner: TestCaller
let other: TestCaller
let builder: TestCaller
let ada: TestCaller
beforeAll(async () => {
  w = await askedWorld()
  ;[partner, other, builder] = [await callerKey(w.program), await callerKey(w.program), await addKey(w.program, 'finance', 'builder')]
  ada = await addPerson(w.program, 'Ada', { finance: ['administrator'] })
  await serve(w.program, ['tells', 'returns'], [partner, other])
})
afterAll(() => w?.drop())

const ask = async (method: string, params: object, who = partner): Promise<any> => {
  const { body } = await call(w.program, who, 'POST', '/a2a/finance/tells', { jsonrpc: '2.0', id: 1, method, params }, { 'a2a-version': '1.0' })
  if (body.error) throw new Error(JSON.stringify(body.error))
  return body.result
}
const send = (n: number | string, more: object = {}, who = partner) => ask('SendMessage', { message: { messageId: `m-${n}`, contextId: `c-${Number(n) % 10}`, role: 'ROLE_USER', parts: [{ data: { order: `O-${n}`, note: 'Broken' } }] }, ...more }, who)
async function timed(times: number, work: (n: number) => Promise<unknown>): Promise<{ p50: number; p95: number }> {
  const took: number[] = []
  for (let n = 0; n < times; n++) {
    const from = performance.now()
    await work(n)
    took.push(performance.now() - from)
  }
  took.sort((a, b) => a - b)
  return { p50: took[Math.floor(times / 2)]!, p95: took[Math.floor(times * 0.95)]! }
}

test('the protocol adds less than 20 ms to a start', async () => {
  let n = 0
  const rest = () => call(w.program, builder, 'POST', '/api/v1/areas/finance/workflows/tells/runs', { input: { order: `R-${++n}`, note: 'Broken' } })
  const a2a = () => ask('SendMessage', { message: { messageId: `p-${++n}`, role: 'ROLE_USER', parts: [{ data: { order: `R-${n}`, note: 'Broken' } }] }, configuration: { returnImmediately: true } }, other)
  // both are warm, and take turns, so that a busy machine is busy for both
  await timed(20, async () => (await rest(), await a2a()))
  const took = { rest: [] as number[], a2a: [] as number[] }
  await timed(100, async () => {
    for (const [name, work] of [['rest', rest], ['a2a', a2a]] as const) {
      const from = performance.now()
      await work()
      took[name].push(performance.now() - from)
    }
  })
  const middle = (all: number[]) => all.sort((a, b) => a - b)[50]!
  const [slow, usual] = [middle(took.a2a), middle(took.rest)]
  console.info(`a start over REST ${usual.toFixed(1)} ms, over A2A ${slow.toFixed(1)} ms (p50 of 100 each)`)
  expect(slow - usual).toBeLessThan(20)
})

test('a result that is too large for a list is named there, and comes with its task', async () => {
  const note = 'ä'.repeat(100_000)
  for (let n = 0; n < 100; n += 25) await Promise.all(Array.from({ length: 25 }, (_, i) => send(2_000 + n + i, {}, other)))
  const { task } = await ask('SendMessage', { message: { messageId: 'large', role: 'ROLE_USER', parts: [{ data: { order: 'large', note } }] } }, other)
  const { tasks } = await ask('ListTasks', { pageSize: 100, includeArtifacts: true }, other)
  expect(tasks[0]).toMatchObject({ id: task.id, status: { state: 'TASK_STATE_COMPLETED', message: { parts: [{ text: 'It has a result that is too large for a list. Ask for this task alone.' }] } } })
  expect(tasks[0].artifacts).toBeUndefined()
  expect(tasks[1].artifacts[0].parts[0].data).toMatchObject({ told: 'Broken' })
  expect((await ask('GetTask', { id: task.id }, other)).artifacts[0].parts[0].data.told).toBe(note)
})

test('1,000 tasks of one caller: each is there once, on pages that miss none, and a page takes less than a second', async () => {
  const from = performance.now()
  for (let n = 0; n < 1_000; n += 50) await Promise.all(Array.from({ length: 50 }, (_, i) => send(n + i, { configuration: { returnImmediately: true } })))
  console.info(`1,000 tasks were taken in ${((performance.now() - from) / 1000).toFixed(1)} s, 50 at once`)
  // what changes goes to the front, so the pages are only read when nothing changes any more
  await until('all of them are over', async () => (await ask('ListTasks', { status: 'TASK_STATE_COMPLETED', pageSize: 1 })).totalSize === 1_000, 60_000)
  const all: any[] = []
  let pages = 0
  for (let token: string | undefined = ''; token !== undefined; pages++) {
    const { tasks, nextPageToken, totalSize } = await ask('ListTasks', { pageSize: 100, ...(token && { pageToken: token }) })
    expect(totalSize).toBe(1_000)
    all.push(...tasks)
    token = nextPageToken || undefined
  }
  expect([pages, new Set(all.map(({ id }) => id)).size]).toEqual([10, 1_000])
  expect((await ask('ListTasks', {}, other)).tasks.every(({ id }: any) => !all.some((one) => one.id === id))).toBe(true)

  const list = await timed(30, () => ask('ListTasks', { pageSize: 100, includeArtifacts: true }))
  const context = await timed(30, () => ask('ListTasks', { contextId: 'c-3', status: 'TASK_STATE_COMPLETED', pageSize: 100 }))
  const one = await timed(30, (n) => ask('GetTask', { id: all[n * 30].id }))
  const page = await timed(30, () => call(w.program, ada, 'GET', '/api/v1/areas/finance/asked'))
  console.info(Object.entries({ 'a page with 100 results': list, 'one context': context, 'one task': one, 'the page of the administrators': page }).map(([name, { p50, p95 }]) => `${name}: ${p50.toFixed(0)} ms, p95 ${p95.toFixed(0)} ms`).join('; '))
  for (const { p95 } of [list, context, one, page]) expect(p95).toBeLessThan(1_000)
  expect((await ask('ListTasks', { contextId: 'c-3' })).totalSize).toBe(100)
})
