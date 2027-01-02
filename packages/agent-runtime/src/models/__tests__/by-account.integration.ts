/** What the calls cost by the account that pays for them (#2215): in the days of its bill, a thousand at once, and while the database is away. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { type CostOfAccount, costsByAccount, type Store, StoreError } from '../../store/index.ts'
import { type CountedCall, CostsByAccount, dayOfBill, zoneOfBill } from '../by-account.ts'

let w: RecordWorld
beforeAll(async () => {
  w = await recordWorld()
})
afterAll(() => w?.drop())

const lost: Array<{ areaId: string; calls: number }> = []
beforeEach(() => void lost.splice(0))
const desk = (store: Store = w.t.store, keepMonths = 24) => new CostsByAccount({ store, keepMonths: () => keepMonths, onLost: (_err, what) => void lost.push(what) })
const call = (more: Partial<CountedCall> = {}): CountedCall => ({
  areaId: 'finance', connection: 'claude', kind: 'anthropic', model: 'made-up-main', at: new Date('2027-03-04T12:00:00Z'),
  usage: { input: 1000, output: 50, cacheRead: 200, cacheWrite: 30, estimated: false }, costUsd: '0.01', ...more,
})
const sums = async (from: string, to = from, area = 'finance') => w.t.store.inArea(area, (tx) => costsByAccount(tx, { from, to }))
const line: CostOfAccount = {
  day: '2027-03-04', connection: 'claude', kind: 'anthropic', model: 'made-up-main', calls: 1, callsWithoutPrice: 0, callsEstimated: 0, callsUnsure: 0,
  tokensIn: 1000, tokensCached: 200, tokensKept: 30, tokensOut: 50, searches: 0, pictures: 0, costUsd: '0.01',
}

test('a day ends where the maker of the model ends it', () => {
  const at = new Date('2027-03-05T07:30:00Z')
  expect([dayOfBill('anthropic', at), dayOfBill('amazon-bedrock', at), dayOfBill('azure-openai', at), dayOfBill('openai-compatible', at)]).toEqual(Array(4).fill('2027-03-05'))
  // half past eleven in the evening in California, and with the summer time an hour later
  expect([dayOfBill('google-gemini', at), dayOfBill('google-vertex', at)]).toEqual(['2027-03-04', '2027-03-04'])
  expect(dayOfBill('google-gemini', new Date('2027-07-05T07:30:00Z'))).toBe('2027-07-05')
  expect(zoneOfBill('google-vertex')).toBe('America/Los_Angeles')
})

test('each call stands with its kinds of tokens, and what nobody can say stands apart', async () => {
  const one = desk()
  const at = new Date('2027-03-05T07:30:00Z')
  one.count(call())
  one.count(call({ at, costUsd: null }))
  one.count(call({ at, usage: { input: 10, output: 1000, cacheRead: 0, cacheWrite: 0, estimated: true }, costUsd: '0.0000004' }))
  one.count(call({ at, usage: null, costUsd: '0', isUnsure: true }))
  // refused, without an area, and on this machine: nobody writes a bill for them
  one.count(call({ at, usage: null, costUsd: '0' }))
  one.count(call({ at, areaId: '' }))
  one.count(call({ at, kind: 'on-this-machine' }))
  one.count(call({ at, connection: 'google', kind: 'google-vertex', usage: null, costUsd: '0.04', pictures: 2 }))
  one.count(call({ at, connection: 'aws', kind: 'amazon-bedrock', model: 'cohere.rerank-v3-5:0', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd: '0.002', searches: 1 }))
  await one.settled()
  const rest = { ...line, tokensIn: 0, tokensCached: 0, tokensKept: 0, tokensOut: 0 }
  expect(await sums('2027-03-04', '2027-03-05')).toEqual({
    countedFrom: '2027-03-04',
    lines: [
      { ...rest, day: '2027-03-05', connection: 'aws', kind: 'amazon-bedrock', model: 'cohere.rerank-v3-5:0', searches: 1, costUsd: '0.002' },
      line,
      { ...line, day: '2027-03-05', calls: 2, callsWithoutPrice: 1, callsEstimated: 1, callsUnsure: 1, tokensIn: 1010, tokensOut: 1050, costUsd: '0.0000004' },
      { ...rest, connection: 'google', kind: 'google-vertex', pictures: 2, costUsd: '0.04' },
    ],
  })
  expect(await sums('2027-03-04', '2027-03-05', 'sales')).toEqual({ countedFrom: null, lines: [] })
  expect(lost).toEqual([])
})

test('two thousand calls of four programs at the same moment, in two areas: each is counted once, in a few transactions', async () => {
  const at = new Date('2027-04-02T12:00:00Z')
  let transactions = 0
  const counting = new Proxy(w.t.store, { get: (of, name) => (name === 'inArea' ? (...args: Parameters<Store['inArea']>) => (transactions++, of.inArea(...args)) : Reflect.get(of, name, of)) })
  const programs = Array.from({ length: 4 }, () => desk(counting))
  for (let i = 0; i < 2000; i++) programs[i % 4]!.count(call({ at, areaId: i % 2 ? 'finance' : 'sales', connection: i % 3 ? 'claude' : 'azure', model: `made-up-${i % 5}` }))
  await Promise.all(programs.map((one) => one.settled()))
  for (const area of ['finance', 'sales']) {
    const { lines } = await sums('2027-04-02', '2027-04-02', area)
    expect(lines).toHaveLength(10)
    expect(lines.reduce((count, { calls }) => count + calls, 0)).toBe(1000)
    expect(lines.reduce((count, { costUsd }) => count + Number(costUsd), 0)).toBeCloseTo(10, 6)
  }
  expect(transactions).toBeLessThanOrEqual(16)
  expect(lost).toEqual([])
})

test('while the database is away, the sums wait for it; what it does not take is lost and said', async () => {
  const at = new Date('2027-05-02T12:00:00Z')
  let refuses: unknown = new StoreError('unreachable', 'made up')
  const store = new Proxy(w.t.store, { get: (of, name) => (name === 'inArea' ? (...args: Parameters<Store['inArea']>) => (refuses ? Promise.reject(refuses) : of.inArea(...args)) : Reflect.get(of, name, of)) })
  const one = desk(store)
  one.count(call({ at }))
  await one.settled()
  one.count(call({ at }))
  await one.settled()
  expect((await sums('2027-05-02')).lines).toEqual([])
  expect(lost).toEqual([])
  refuses = null
  await one.settled()
  expect((await sums('2027-05-02')).lines).toMatchObject([{ calls: 2, costUsd: '0.02' }])
  refuses = new Error('a mistake in the query')
  one.count(call({ at }))
  one.count(call({ at, model: 'another' }))
  await one.settled()
  expect(lost).toEqual([{ areaId: 'finance', calls: 2 }])
  refuses = null
  await one.settled()
  expect((await sums('2027-05-02')).lines).toMatchObject([{ calls: 2 }])
})

test('the sums stay as long as the area keeps what its agents cost', async () => {
  const one = desk(w.t.store, 2)
  one.count(call({ areaId: 'sales', at: new Date('2027-01-31T12:00:00Z') }))
  await one.settled()
  one.count(call({ areaId: 'sales', at: new Date('2027-02-01T12:00:00Z') }))
  await one.settled()
  expect((await sums('2027-01-01', '2027-02-28', 'sales')).lines).toHaveLength(2)
  one.count(call({ areaId: 'sales', at: new Date('2027-04-30T12:00:00Z') }))
  await one.settled()
  expect((await sums('2027-01-01', '2027-02-28', 'sales')).lines).toMatchObject([{ day: '2027-02-01' }])
})
