import { describe, expect, test } from 'bun:test'
import type { ModelAnswer, ModelRequest } from '../../contracts/index.ts'
import { NoMoneyLeft, PriceUnknown, Purse } from '../purse.ts'

const request = { areaId: 'finance', role: 'judge' } as ModelRequest
const answer = (costUsd: string | null) => ({ kind: 'answered', costUsd }) as unknown as ModelAnswer
function world(limit: number, { price = '0.4', two, atOnce = 1, says = async () => answer('0.1') }: { price?: string; two?: string; atOnce?: number; says?: (request: ModelRequest) => Promise<ModelAnswer> } = {}) {
  const asked: ModelRequest[] = []
  let held = 0
  const purse = new Purse({
    atOnce,
    models: {
      highestCost: async () => ({ kind: 'cost', usd: price, ...(two !== undefined && { usdOfTwo: two }) }),
      call: async (request) => {
        asked.push(request)
        return says(request)
      },
    },
    // another program can come in between
    hold: async (usd) => {
      await Bun.sleep(1)
      if (held + Number(usd) > limit + 1e-9) return false
      held += Number(usd)
      return true
    },
  })
  return { purse, asked }
}

describe('the money for judging', () => {
  test('is set aside before a call, and what the call cost is known afterwards', async () => {
    const { purse, asked } = world(1)
    await purse.call(request)
    await purse.call(request)
    expect(await purse.count()).toEqual({ held: '0.8', spent: '0.2' })
    await expect(purse.call(request)).rejects.toThrow(NoMoneyLeft)
    expect(asked).toHaveLength(2)
    expect(await purse.count()).toEqual({ held: '0.8', spent: '0.2' })
  })
  test('is there for all that are asked at once, or for none: one of two gives no result', async () => {
    const enough = world(0.8, { atOnce: 2 })
    await Promise.all([enough.purse.call(request), enough.purse.call(request)])
    expect(await enough.purse.count()).toEqual({ held: '0.8', spent: '0.2' })
    // a third one comes when they differ
    await expect(enough.purse.call(request)).rejects.toThrow(NoMoneyLeft)
    const tooLittle = world(0.7, { atOnce: 2 })
    expect((await Promise.allSettled([tooLittle.purse.call(request), tooLittle.purse.call(request)])).map(({ status }) => status)).toEqual(['rejected', 'rejected'])
    expect(tooLittle.asked).toHaveLength(0)
    expect(await tooLittle.purse.count()).toEqual({ held: '0', spent: '0' })
  })
  test('one after the other gets the last money, also when both ask at the same moment', async () => {
    const { purse, asked } = world(0.4)
    expect((await Promise.allSettled([purse.call(request), purse.call(request)])).map(({ status }) => status)).toEqual(['fulfilled', 'rejected'])
    expect(asked).toHaveLength(1)
  })
  test('without a price nobody is asked, and a model that costs nothing needs no money', async () => {
    const unknown = new Purse({ atOnce: 1, models: { highestCost: async () => ({ kind: 'price_unknown', model: { connection: 'own', model: 'large', version: null } }) as never, call: async () => answer('0') }, hold: async () => true })
    await expect(unknown.call(request)).rejects.toThrow(PriceUnknown)
    const free = world(0, { price: '0', says: async () => answer('0') })
    await free.purse.call(request)
    expect(await free.purse.count()).toEqual({ held: '0', spent: '0' })
  })
  test('a call that broke off counts as paid, because its vendor may have answered', async () => {
    const { purse } = world(1, { says: async () => Promise.reject(new Error('The line is gone')) })
    await expect(purse.call(request)).rejects.toThrow('The line is gone')
    expect(await purse.count()).toEqual({ held: '0.4', spent: '0.4' })
  })
  test('counts after the last call is over, also when another one was refused before', async () => {
    let end = () => {}
    const { purse } = world(0.4, { says: () => new Promise((done) => (end = () => done(answer('0.3')))) })
    const both = Promise.allSettled([purse.call(request), purse.call(request)])
    await Bun.sleep(10)
    const counted = purse.count()
    end()
    expect(await counted).toEqual({ held: '0.4', spent: '0.3' })
    await both
  })
  test('with a list of models there is money for two of them, or one alone may be paid', async () => {
    const both = world(1, { two: '0.9' })
    await both.purse.call(request)
    expect([both.asked[0]!.onePaid, (await both.purse.count()).held]).toEqual([undefined, '0.9'])
    const one = world(0.5, { two: '0.9' })
    await one.purse.call(request)
    expect([one.asked[0]!.onePaid, (await one.purse.count()).held]).toEqual([true, '0.4'])
  })
})
