/** Where the steps of a try stand on its page (STU-10): each below the one that holds it, has started its run or has asked it, whatever began first. */
import { describe, expect, test } from 'bun:test'
import type { Step } from '@nexgile/agent-spec/schema'
import { inPlace, standingsIn } from '../standing'
import { EVERYTHING, MODEL } from './made-up'

const one = (id: string, more: object = {}) => ({ id, title: id, kind: 'read', ...more }) as unknown as Step
const flows = {
  day: { steps: [
    one('first'),
    one('letters', { kind: 'each', steps: [
      one('letter', { kind: 'workflow', workflow: 'refund', on_failure: { steps: [one('ask')], then: 'continue' } }),
      one('rounds', { kind: 'repeat', steps: [one('look'), one('ways', { kind: 'choose', branches: [{ id: 'a', title: 'a', when: 'true', steps: [one('tell')] }] })] }),
    ] }),
    one('last'),
  ], on_failure: { steps: [one('sorry')] } },
  refund: { steps: [one('read', { kind: 'agent' }), one('sides', { kind: 'parallel', branches: [{ id: 'left', title: 'left', steps: [one('book')] }] })] },
}
const model = { ...MODEL, workflows: flows } as unknown as typeof MODEL
const day = standingsIn(model, { kind: 'workflow', id: 'day' })
const put = (...keys: string[]) => inPlace(keys.map((key) => ({ key })), day).map(({ key }) => key)
/** Any order in which everything still begins after what holds it. */
function mixed(keys: readonly string[], seed: number): string[] {
  const left = [...keys]
  const all: string[] = []
  const holds = (outer: string, inner: string) => HOLDERS.some(([a, b]) => a === outer && b === inner)
  for (let at = seed; left.length > 0; at = (at * 1_103_515_245 + 12_345) % 2_147_483_648) {
    const free = left.filter((key) => !left.some((other) => other !== key && holds(other, key)))
    const next = free[at % free.length]!
    left.splice(left.indexOf(next), 1)
    all.push(next)
  }
  return all
}

const PLACED = [
  'first', 'letters',
  'letter/1', 'letter/1>read', 'letter/1>read/clerk/1', 'letter/1>read/clerk/1/helper/1', 'letter/1>sides', 'letter/1>book',
  'letter/2', 'letter/2>read', 'letter/2>sides', 'letter/2>book', 'ask/2',
  'rounds/2', 'look/2/1', 'ways/2/1', 'tell/2/1', 'look/2/2', 'ways/2/2', 'tell/2/2',
  'letter/10', 'letter/10>read', 'letter/10>read/clerk/1', 'last',
]
const HOLDERS: Array<[outer: string, inner: string]> = PLACED.flatMap((outer, at) => PLACED.slice(at + 1).filter((inner) => {
  if (outer === 'letters') return inner !== 'last'
  if (outer === 'rounds/2') return /^(look|ways|tell)\/2\//.test(inner)
  if (inner === 'last' || outer === 'first') return true
  // what one item did one after the other
  return /\/(\d+)/.exec(outer)?.[1] === /\/(\d+)/.exec(inner)?.[1]
}).map((inner): [string, string] => [outer, inner]))

describe('the steps of a try', () => {
  test('stand below what holds them, item after item, whatever began first', () => {
    const orders = new Set<string>()
    for (let seed = 1; seed <= 200; seed++) {
      const began = mixed(PLACED, seed * 7_919)
      orders.add(began.join())
      expect(put(...began), began.join(' ')).toEqual(PLACED)
    }
    expect(orders.size).toBeGreaterThan(100)
  })

  test('while it runs, a step that is new takes its place, and the others keep theirs', () => {
    const began = mixed(PLACED, 4_711)
    let before: string[] = []
    for (let count = 1; count <= began.length; count++) {
      const now = put(...began.slice(0, count))
      expect(now.filter((key) => key !== began[count - 1])).toEqual(before)
      before = now
    }
  })

  test('to which the run came back stand where they belong, and what came after that below the newest one', () => {
    expect(put('first', 'letters', 'letter/1', 'letter/2', 'letter/1>read', 'letter/2>read', 'letter/1/back-1', 'ask/1', 'letter/1/back-1>read', 'letter/2>sides', 'last')).toEqual([
      'first', 'letters', 'letter/1', 'letter/1>read', 'letter/1/back-1', 'ask/1', 'letter/1/back-1>read', 'letter/2', 'letter/2>read', 'letter/2>sides', 'last',
    ])
    expect(put('letters', 'rounds/1', 'look/1/1', 'rounds/2', 'look/1/2', 'look/1/1/back-1')).toEqual(['letters', 'rounds/1', 'look/1/1', 'look/1/1/back-1', 'look/1/2', 'rounds/2'])
  })

  test('of two agents at the same time have their own helpers below them', () => {
    expect(put('look/1/1', 'look/2/1', 'read', 'last', 'look/2/1/clerk/1', 'read/clerk/1', 'look/1/1/clerk/1', 'read/clerk/1/scout/1', 'read/clerk/2', 'look/1/1/back-1', 'look/1/1/clerk/1/back-1')).toEqual([
      'look/1/1', 'look/1/1/clerk/1', 'look/2/1', 'look/2/1/clerk/1', 'read', 'read/clerk/1', 'read/clerk/1/scout/1', 'read/clerk/2', 'last', 'look/1/1/back-1', 'look/1/1/clerk/1/back-1',
    ])
    // the agent began anew after an error, and what its helpers do then has another key
    expect(put('look/1/1', 'read', 'look/1/1/clerk/1', 'read/clerk/1', 'last', 'look/1/1/attempt-2/clerk/1', 'read/attempt-2/clerk/1', 'read/attempt-3/clerk/1', 'look/1/1/back-1', 'look/1/1/back-1/attempt-2/clerk/1')).toEqual([
      'look/1/1', 'look/1/1/clerk/1', 'look/1/1/attempt-2/clerk/1', 'read', 'read/clerk/1', 'read/attempt-2/clerk/1', 'read/attempt-3/clerk/1', 'last', 'look/1/1/back-1', 'look/1/1/back-1/attempt-2/clerk/1',
    ])
  })

  test('of which the holder is missing stand below the next one that is there', () => {
    // of a long try only the newest steps are kept
    expect(put('letter/2>read', 'letters', 'tell/2/1', 'letter/1', 'letter/1>book', 'sorry')).toEqual(['letter/2>read', 'letters', 'letter/1', 'letter/1>book', 'tell/2/1', 'sorry'])
    expect(put('book/2', 'gone', 'gone>look', 'first')).toEqual(['book/2', 'gone', 'gone>look', 'first'])
    expect(put()).toEqual([])
  })

  test('of a package with every kind of step, and of an agent alone, are all there', () => {
    const keys = ['think', 'think/helper/2', 'think/helper/1', 'every', 'every-look/2', 'every-look/1', 'more', 'more>more', 'more>more>every', 'more>more>every-look/1', 'constructor']
    expect(inPlace(keys.map((key) => ({ key })), standingsIn(EVERYTHING, { kind: 'workflow', id: 'everything' })).map(({ key }) => key)).toEqual([
      'think', 'think/helper/2', 'think/helper/1', 'every', 'every-look/1', 'every-look/2', 'more', 'more>more', 'more>more>every', 'more>more>every-look/1', 'constructor',
    ])
    expect(inPlace([{ key: 'agent' }, { key: 'agent/helper/1' }], standingsIn(MODEL, { kind: 'agent', id: 'letter-reader' }))).toEqual([{ key: 'agent' }, { key: 'agent/helper/1' }])
  })

  test('2,000 of them are put in their places in a moment', () => {
    const many = ['letters', ...Array.from({ length: 500 }, (_, at) => 500 - at).flatMap((item) => [`letter/${item}`]), ...Array.from({ length: 500 }, (_, at) => at + 1).flatMap((item) => [`letter/${item}>read`, `letter/${item}>sides`, `letter/${item}>book`])]
    const began = performance.now()
    const placed = put(...many)
    expect(performance.now() - began).toBeLessThan(200)
    expect(placed.slice(0, 6)).toEqual(['letters', 'letter/1', 'letter/1>read', 'letter/1>sides', 'letter/1>book', 'letter/2'])
    expect(placed).toHaveLength(many.length)
  })
})
