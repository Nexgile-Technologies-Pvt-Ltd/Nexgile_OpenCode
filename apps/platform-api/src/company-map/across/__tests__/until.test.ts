/** What no source says takes nothing from an answer (until.ts). The sentences themselves: until.integration.ts. */
import { expect, test } from 'bun:test'
import { type AskableTable, checkQuestion } from '@nexgile/agent-spec/asked'
import { untilWhen } from '../until.ts'

const TODAY = '2026-12-30'
const orders = {
  id: 'order', name: 'orders', title: 'Orders', also: [], key: ['no'], zone: 'UTC', connection: 'erp', place: 'sales.orders', seen: { where: null },
  fields: { no: { type: 'integer', agents_may: ['show'] }, ordered_on: { type: 'string', format: 'date', agents_may: ['show', 'group'] } },
} as unknown as AskableTable
const asked = checkQuestion(`select count(*) from orders where ordered_on >= '${TODAY}'`, { tables: [orders], links: [], numbers: [], examples: [], isAcross: true }, { today: TODAY, limit: 10 })
if (!asked.ok) throw new Error(JSON.stringify(asked.problems))
const until = (ask: () => Promise<string[][]>, signal = new AbortController().signal) =>
  untilWhen({ now: () => Date.parse(`${TODAY}T12:00:00Z`) }, { questions: [asked.question], tables: [orders], today: TODAY, key: null, seesSome: () => false, ask, signal })

test('a source that refuses, and one that says nothing in time, leave the answer as it is', async () => {
  expect(await until(async () => [])).toHaveLength(1)
  expect(await until(async () => { throw new Error('not now') })).toEqual([])
  const stop = new AbortController()
  const waits = untilWhen({ now: () => Date.parse(`${TODAY}T12:00:00Z`) }, {
    questions: [asked.question], tables: [orders], today: TODAY, key: null, seesSome: () => false, signal: stop.signal,
    ask: (_, signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => { reject(signal.reason) }) }),
  })
  stop.abort()
  expect(await waits).toEqual([])
})
