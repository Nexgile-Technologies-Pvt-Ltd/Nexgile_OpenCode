/**
 * One letter to two addresses (#2215, docs/agents/the-same-letter.md), with the whole program and its real engine, over HTTP: one run has it, and nobody has to read it a second time. Where a
 * run begins with it all the same, whoever sees that run hears of the one before. What counts as the same letter is in `packages/agent-runtime/src/came-again/__tests__/same-letter.test.ts`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { activeTwoAddresses, LETTER } from './same-letter-flow.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let t: TestInstallation
let program: Program
const who = {} as Record<'olga' | 'lea' | 'cleo' | 'key', TestCaller>
beforeAll(async () => {
  t = await createInstallation(withFeatures('runs'))
  program = await t.start()
  who.olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  who.lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  who.cleo = await addPerson(program, 'Cleo', { finance: ['clerk'] })
  who.key = await addKey(program, 'finance', 'operator')
  await activeTwoAddresses(program)
})
afterAll(() => t?.drop())

const ask = (by: TestCaller, method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => call(program, by, method, `/api/v1/areas/finance/${path}`, body) as never
const get = async (path: string, by = who.olga) => {
  const answer = await ask(by, 'GET', path)
  if (answer.status !== 200) throw new Error(`${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
let count = 0
const send = async (to: 'service' | 'info', email: string, more: object = {}) => {
  const { status, body } = await call(program, who.key, 'POST', `/api/v1/events/finance.orders.returns.${to}`, { order: `T-${++count}`, email, text: LETTER, ...more })
  if (status !== 202) throw new Error(`${status} ${JSON.stringify(body)}`)
  return body as { runId: string; isNew: boolean; cameAs?: number }
}
const asked = async (run: string) => {
  let found: any
  await until('somebody is asked', async () => (found = (await get('inbox?limit=100', who.lea)).entries.find((one: any) => one.run === run)) !== undefined, 10_000)
  return found
}

test('one run has it, whoever answers hears of nothing new, and the page of the run says over which start it came too', async () => {
  const first = await send('service', 'Anna Weber <anna@kunde.test>')
  expect(first.isNew).toBe(true)
  await asked(first.runId)
  expect(await send('info', 'anna@kunde.test')).toEqual({ runId: first.runId, isNew: false, cameAs: 1 })

  const waits = await asked(first.runId)
  expect([waits.hasCameAgain, (await get(`questions/${waits.id}`, who.lea)).cameAgain]).toEqual([false, null])
  const run = await get(`runs/${first.runId}`)
  expect([run.cameAgain, run.letterBefore]).toEqual([{ came: 1, read: 0, toRead: 0, run: first.runId }, undefined])
  const { things, toRead } = (await get(`runs/${first.runId}/came-again`)).cameAgain
  expect([toRead, things]).toEqual([0, [{
    number: 1, at: expect.any(String), start: 'orders.returns.info', startTitle: 'Info', by: { kind: 'event', id: 'orders.returns.info', name: null }, waits: false, hasMore: false, onlyThanks: false, sameLetter: true, differs: [],
  }]])
  expect((await get('runs?with=facts&has=came_again')).runs).toEqual([])
  // the answer counts, and one that says anything else begins a run
  expect((await ask(who.lea, 'POST', `questions/${waits.id}/answer`, { answer: { words: 'A new one is on its way' } })).body).toMatchObject({ outcome: 'taken' })
  await until('it is over', async () => (await get(`runs/${first.runId}`)).state === 'done')
  expect((await send('info', 'anna@kunde.test', { text: LETTER.replace('a new one', 'my money back') })).isNew).toBe(true)
  // to the same address once more: Anna asks again, and whoever works on it hears what became of it
  const again = await send('info', 'anna@kunde.test')
  expect([again.isNew, (await get(`runs/${again.runId}`)).letterBefore]).toEqual([true, { at: expect.any(String), run: first.runId, state: 'done' }])
})

test('the run with it was canceled: another one begins, and whoever sees the one before finds the way there', async () => {
  const first = await send('service', 'ben@kunde.test')
  await asked(first.runId)
  expect((await ask(who.olga, 'POST', 'stops', { covers: 'run', id: first.runId, form: 'end', reason: 'For a test' })).status).toBeLessThan(300)
  await until('it is canceled', async () => (await get(`runs/${first.runId}`)).state === 'canceled')
  const second = await send('info', 'ben@kunde.test')
  expect([second.isNew, second.runId === first.runId]).toEqual([true, false])
  expect((await get(`runs/${second.runId}`)).letterBefore).toEqual({ at: expect.any(String), run: first.runId, state: 'canceled' })
  // and the next one stands with the run that is there now
  expect(await send('service', 'ben@kunde.test')).toEqual({ runId: second.runId, isNew: false, cameAs: 1 })
  // whoever sees no run of the area hears nothing of either
  expect((await ask(who.cleo, 'GET', `runs/${second.runId}`)).status).toBe(404)
})

test('five of them come over both addresses in the same moment: each gets its answer', async () => {
  const answers = await Promise.all(Array.from({ length: 10 }, (_, index) => send(index % 2 ? 'info' : 'service', 'cara@kunde.test')))
  // what comes over the same address twice begins two, as it always did. None is turned away, and no run has two of one address
  const began = answers.filter(({ isNew }) => isNew).map(({ runId }) => runId)
  expect(new Set(began).size).toBe(began.length)
  expect(new Set(answers.map(({ runId }) => runId)).size).toBe(began.length)
  expect(began.length).toBeGreaterThanOrEqual(5)
  for (const run of began) {
    const of = answers.flatMap(({ runId }, index) => (runId === run ? [index % 2] : []))
    expect(of.length).toBe(new Set(of).size)
  }
})
