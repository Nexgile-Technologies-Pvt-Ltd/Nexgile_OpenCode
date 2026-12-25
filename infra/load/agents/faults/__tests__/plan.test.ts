import { describe, expect, test } from 'bun:test'
import { ACTIONS, faultFor, type FaultKind, isTicket, MOST_CENTS, planOf, type Way } from '../plan.ts'

const OPTIONS = { seed: 7, actions: 2_000, stops: 20 }
const faults = (seed: number, share = 0.3) => {
  const all: Array<[string, Way, number, FaultKind | null]> = []
  for (const order of planOf(OPTIONS).orders.keys()) for (const way of ['write', 'look'] as const) for (const nth of [1, 2]) all.push([order, way, nth, faultFor({ seed, share, speed: 30 }, order, way, nth)?.fault ?? null])
  return all
}

describe('the plan', () => {
  test('is the same for the same seed, and another one for another seed', () => {
    expect(planOf(OPTIONS)).toEqual(planOf(OPTIONS))
    const other = planOf({ ...OPTIONS, seed: 8 })
    expect([...other.orders.values()].map(({ action }) => action)).not.toEqual([...planOf(OPTIONS).orders.values()].map(({ action }) => action))
    expect(other.stops).not.toEqual(planOf(OPTIONS).stops)
  })

  test('a longer run begins with the same orders', () => {
    const [short, long] = [planOf(OPTIONS), planOf({ ...OPTIONS, actions: 4_000 })]
    for (const [id, order] of short.orders) expect(long.orders.get(id)).toEqual(order)
  })

  test('gives each order an account of its own, whose check digits are right', () => {
    const accounts = [...planOf(OPTIONS).orders.values()].map(({ account }) => account)
    expect(new Set(accounts).size).toBe(2_000)
    for (const account of accounts) {
      expect(account).toMatch(/^DE\d{20}$/)
      expect(BigInt(`${account.slice(4)}1314${account.slice(2, 4)}`) % 97n).toBe(1n)
    }
  })

  test('has each action about equally often, cases that need more than their limit, and orders that come twice', () => {
    const { orders, cases } = planOf(OPTIONS)
    const all = [...orders.values()]
    expect(all).toHaveLength(2_000)
    for (const action of ACTIONS) expect(Math.abs(all.filter((one) => one.action === action).length - 2_000 / 6)).toBeLessThan(60)
    const wanted = new Map<string, number>()
    for (const { caseKey, action, cents } of all) if (!isTicket(action)) wanted.set(`${caseKey} ${action}`, (wanted.get(`${caseKey} ${action}`) ?? 0) + cents)
    const share = [...wanted.values()].filter((sum) => sum > MOST_CENTS).length / wanted.size
    expect(share).toBeGreaterThan(0.08)
    expect(share).toBeLessThan(0.7)

    const given = cases.flatMap(({ key, works }) => works.flatMap((work) => work.orders.map((order) => ({ key, work: work.id, order }))))
    expect(new Set(given.map(({ order }) => order)).size).toBe(2_000)
    for (const { key, order } of given) expect(orders.get(order)!.caseKey).toBe(key)
    const twice = given.filter(({ order }, at) => given.findIndex((one) => one.order === order) !== at)
    expect(twice.length).toBeGreaterThan(40)
    expect(twice.length).toBeLessThan(140)
    const same = twice.filter(({ order, work }) => given.filter((one) => one.order === order && one.work === work).length === 2)
    expect(same.length).toBeGreaterThan(10)
    expect(same.length).toBeLessThan(twice.length - 10)
    expect(new Set(cases.flatMap(({ works }) => works.map(({ id }) => id))).size).toBe(400)
  })

  test('stops while something is out, one of the Runtimes or both', () => {
    const { stops } = planOf({ ...OPTIONS, stops: 200 })
    expect(stops).toHaveLength(200)
    expect(stops.map(({ atWrite }) => atWrite)).toEqual(stops.map(({ atWrite }) => atWrite).toSorted((a, b) => a - b))
    expect([stops[0]!.atWrite >= 60, stops.at(-1)!.atWrite <= 1_800]).toEqual([true, true])
    const both = stops.filter(({ which }) => which === 'both').length
    expect(both).toBeGreaterThan(5)
    expect(both).toBeLessThan(45)
  })
})

describe('the faults', () => {
  test('are the same for the same seed, in whatever order the calls come', () => {
    expect(faults(7)).toEqual(faults(7))
    const backwards = faults(7).toReversed().map(([order, way, nth]) => faultFor({ seed: 7, share: 0.3, speed: 30 }, order, way, nth)?.fault ?? null)
    expect(backwards.toReversed()).toEqual(faults(7).map(([, , , fault]) => fault))
    expect(faults(8)).not.toEqual(faults(7))
  })

  test('hit the share of the calls that was asked for, each kind about equally often', () => {
    const all = faults(7)
    const hit = all.filter(([, , , fault]) => fault !== null)
    expect(Math.abs(hit.length / all.length - 0.3)).toBeLessThan(0.015)
    for (const [way, kinds] of [['write', 7], ['look', 5]] as const) {
      const of = Map.groupBy(hit.filter((one) => one[1] === way), ([, , , fault]) => fault)
      expect(of.size).toBe(kinds)
      const each = hit.filter((one) => one[1] === way).length / kinds
      for (const [, some] of of) expect(Math.abs(some.length - each)).toBeLessThan(each * 0.35)
    }
    expect(faults(7, 0).filter(([, , , fault]) => fault !== null)).toEqual([])
  })

  test('take as long as the clock of the run says, some longer than the Runtime waits', () => {
    const late = (speed: number) => [...planOf(OPTIONS).orders.keys()].map((order) => faultFor({ seed: 7, share: 1, speed }, order, 'write', 1)!).filter(({ fault }) => fault === 'late')
    expect(Math.max(...late(1).map(({ after_ms }) => after_ms!))).toBe(12 * 60_000)
    expect(late(60).map(({ after_ms }) => after_ms! * 60)).toEqual(late(1).map(({ after_ms }) => Math.round(after_ms! / 60) * 60))
  })
})
