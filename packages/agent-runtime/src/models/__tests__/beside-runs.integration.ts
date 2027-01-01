/** What models cost beside the runs (#2215): each answer once, on its day by the clock of the area, whatever asked. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Clock, ModelAnswer, ModelClient, ModelRequest } from '../../contracts/index.ts'
import { type RecordWorld, recordWorld } from '../../record/__tests__/db.ts'
import { sumCostsBesideRuns } from '../../store/index.ts'
import { CostsBesideRuns } from '../beside-runs.ts'

let w: RecordWorld
beforeAll(async () => {
  w = await recordWorld()
})
afterAll(() => w?.drop())

const usage = { input: 1000, output: 50, cacheRead: 200, cacheWrite: 30, estimated: false }
const answer = (costUsd: string | null): ModelAnswer => ({ kind: 'answer', message: { role: 'assistant', text: 'Yes', toolCalls: [], vendor: null }, ended: 'finished', model: { connection: 'own', model: 'a', version: null }, usage, costUsd, tries: [] }) as unknown as ModelAnswer
const failed = (used: boolean): ModelAnswer => ({ kind: 'failed', code: 'server_error', message: 'Away', retryAfterMs: null, model: null, usage: used ? usage : null, costUsd: used ? '0.1' : '0', tries: [] }) as ModelAnswer
const lost: unknown[] = []
const beside = (store = w.t.store, keepMonths = 24) => new CostsBesideRuns({ store, clock: w.clock as unknown as Clock, keepMonths: () => keepMonths, onLost: (_err, what) => void lost.push(what) })
const ask = (models: Pick<ModelClient, 'call'>, areaId = 'finance') => models.call({ areaId } as ModelRequest, new AbortController().signal)
const sums = (from: string, to = from, area = 'finance') => w.t.store.inArea(area, (tx) => sumCostsBesideRuns(tx, { from, to }))

test('each answer counts once, by what it was asked for and on the day of its area, and only when the vendor has worked', async () => {
  w.clock.at = Date.parse('2027-03-04T22:59:00Z')
  const answers = [answer('0.0000004'), answer('0.0000004'), answer(null), failed(true), failed(false)]
  const models = { call: () => Promise.resolve(answers.shift()!) }
  const judges = beside().of(models, 'quality')
  for (let left = answers.length; left > 0; left--) await ask(judges)
  // midnight in Berlin, and an area in New York where it is still the evening
  w.clock.at = Date.parse('2027-03-04T23:01:00Z')
  answers.push(answer('0.25'), answer('0.5'))
  await ask(beside().of(models, 'guard'))
  await ask(beside().of(models, 'guard'), 'sales')
  const quality = { what: 'quality', calls: 4, callsWithoutPrice: 1, tokensIn: 4920, tokensOut: 200, costUsd: '0.1000008' } as const
  const guard = { what: 'guard', calls: 1, callsWithoutPrice: 0, tokensIn: 1230, tokensOut: 50, costUsd: '0.25' } as const
  expect(await sums('2027-03-04')).toEqual({ countedFrom: '2027-03-04', lines: [quality] })
  expect(await sums('2027-03-04', '2027-03-05')).toEqual({ countedFrom: '2027-03-04', lines: [guard, quality] })
  expect(await sums('2027-03-04', '2027-03-04', 'sales')).toEqual({ countedFrom: '2027-03-04', lines: [{ ...guard, costUsd: '0.5' }] })
  expect(lost).toEqual([])
})

test('a hundred calls at the same moment are a hundred, and those of an area that nobody names are none', async () => {
  w.clock.at = Date.parse('2027-03-08T12:00:00Z')
  const models = beside().of({ call: () => Promise.resolve(answer('0.01')) }, 'pages')
  await Promise.all(Array.from({ length: 100 }, () => ask(models)))
  await ask(models, '')
  expect((await sums('2027-03-08')).lines).toMatchObject([{ calls: 100, costUsd: '1' }])
})

test('the rest of the models stays theirs, and who asks gets the answer also when it cannot be counted', async () => {
  class Own {
    private readonly name = 'own'
    call(): Promise<ModelAnswer> {
      return Promise.resolve(answer('0.3'))
    }
    highest(): string {
      return this.name
    }
  }
  const away = { inArea: () => Promise.reject(new Error('The database is away')) } as unknown as typeof w.t.store
  const models = beside(away).of(new Own(), 'signs')
  expect(models.highest()).toBe('own')
  expect(await ask(models)).toMatchObject({ kind: 'answer', costUsd: '0.3' })
  expect(lost).toEqual([{ areaId: 'finance', what: 'signs', costUsd: '0.3' }])
})

test('with the first call of a day, what is older than the months that an area keeps goes', async () => {
  const models = { call: () => Promise.resolve(answer('0.01')) }
  w.clock.at = Date.parse('2027-06-07T12:00:00Z')
  await ask(beside(w.t.store, 3).of(models, 'memory'))
  expect(await sums('2027-01-01', '2027-06-07')).toMatchObject({ countedFrom: '2027-03-08', lines: [{ what: 'pages' }, { what: 'memory' }] })
  w.clock.at = Date.parse('2027-06-08T23:00:00Z')
  await ask(beside(w.t.store, 3).of(models, 'memory'))
  expect(await sums('2027-01-01', '2027-06-09')).toMatchObject({ countedFrom: '2027-06-07', lines: [{ what: 'memory', calls: 2 }] })
})
