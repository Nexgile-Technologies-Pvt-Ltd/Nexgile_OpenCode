import { describe, expect, test } from 'bun:test'
import type { Step } from '../../schema/index.ts'
import { inTestOrder, lateFor, type StepInTime, type WaitInTime } from '../in-order.ts'

const ask = (id: string) => ({ id, kind: 'ask' }) as unknown as Step
const WORKFLOWS = {
  main: {
    steps: [
      ask('before'),
      { id: 'letters', kind: 'each', steps: [ask('first'), ask('second'), { id: 'pages', kind: 'each', steps: [ask('page')] }, { id: 'inside', kind: 'workflow', workflow: 'inner' }] },
      { id: 'rounds', kind: 'repeat', steps: [ask('sure'), ask('again')] },
    ] as unknown as Step[],
  },
  inner: { steps: [ask('deep')] },
}
const wait = (place: string, from: number, to: number | null = from, ms = 0): WaitInTime => ({ place, from, to, ms })
const step = (place: string, from: number, to: number | null): StepInTime => ({ place, from, to })
const ordered = (waits: WaitInTime[], steps: StepInTime[] = []) => inTestOrder(WORKFLOWS, 'main', steps, waits).map(({ place }) => place)

describe('the order in which a test comes to what a run waited for', () => {
  test('items side by side stand at the same question together, whichever was answered first', () => {
    // every item began at 1, and the second one was answered completely before anybody looked at the first
    const waits = [wait('first/2', 1, 2), wait('second/2', 2, 3), wait('first/1', 1, 4), wait('second/1', 4, 5)]
    expect(ordered(waits)).toEqual(['first/1', 'first/2', 'second/1', 'second/2'])
    expect(ordered([wait('first/10', 1, 2), wait('first/9', 1, 3)])).toEqual(['first/9', 'first/10'])
  })

  test('an item that has nothing to be asked before comes to its second question at once', () => {
    expect(ordered([wait('first/1', 1, 4), wait('second/1', 4, 5), wait('second/2', 1, 6)])).toEqual(['first/1', 'second/2', 'second/1'])
  })

  test('whoever waits for longer in the test comes later to the next question', () => {
    const waits = [wait('first/1', 1, 100, 90), wait('second/1', 100, 101), wait('first/2', 1, 20, 10), wait('second/2', 20, 21)]
    expect(ordered(waits)).toEqual(['first/1', 'first/2', 'second/2', 'second/1'])
    // what comes at once behind another wait comes before what comes later
    expect(ordered([wait('first/1', 1, 2), wait('second/1', 2, 3), wait('first/2', 1, 20, 10), wait('second/2', 20, 21)])).toEqual(['first/1', 'first/2', 'second/1', 'second/2'])
  })

  test('an item that begins when another one is over comes behind it, and so does a round', () => {
    const waits = [wait('first/1', 1, 2), wait('second/1', 2, 3), wait('second/2', 4, 5)]
    expect(ordered(waits)).toEqual(['first/1', 'second/1', 'second/2'])
    expect(ordered([wait('sure/1', 1, 2), wait('again/1', 2, 3), wait('again/2', 4, 5), wait('sure/3', 6, 7), wait('again/3', 7, 8)])).toEqual(['sure/1', 'again/1', 'again/2', 'sure/3', 'again/3'])
  })

  test('the time of a question that has nothing to do with the items changes nothing among them', () => {
    // it is answered between the two, and the list had begun before
    const waits = [wait('second/2', 1, 2), wait('before', 1, 3), wait('second/1', 4, 5)]
    expect(ordered(waits, [step('letters', 1, 9), step('first/1', 1, 4)])).toEqual(['before', 'second/1', 'second/2'])
    // here the list began when it was answered
    expect(ordered([wait('before', 1, 3), wait('second/2', 4, 5), wait('second/1', 6, 7)], [step('letters', 3, 9), step('first/1', 3, 6)])).toEqual(['before', 'second/1', 'second/2'])
  })

  test('lists in lists, and the runs that an item starts', () => {
    const waits = [wait('first/2', 1, 2), wait('page/2/1', 2, 3), wait('inside/2>deep', 3, 4), wait('first/1', 1, 5), wait('page/1/2', 5, 6), wait('page/1/1', 5, 7), wait('inside/1>deep', 7, 8)]
    expect(ordered(waits)).toEqual(['first/1', 'first/2', 'page/1/1', 'page/1/2', 'page/2/1', 'inside/1>deep', 'inside/2>deep'])
  })

  test('two questions of one step stay as they came, and one that is still open stands before nothing', () => {
    const [one, two] = [{ ...wait('first/1/a-1', 1, 2), id: 1 }, { ...wait('first/1/a-2', 1, 2), id: 2 }]
    expect(inTestOrder(WORKFLOWS, 'main', [], [two, one]).map(({ id }) => id)).toEqual([1, 2])
    expect(inTestOrder(WORKFLOWS, 'main', [], [{ ...two, place: 'first/1' }, { ...one, place: 'first/1' }]).map(({ id }) => id)).toEqual([2, 1])
    expect(ordered([wait('first/1', 1, null), wait('second/2', 2, 3)])).toEqual(['first/1', 'second/2'])
    expect(ordered([])).toEqual([])
  })

  test('a step that the workflow does not have any more, and a workflow that is gone', () => {
    expect(ordered([wait('gone/2', 3), wait('gone/1', 1), wait('before', 0)])).toEqual(['before', 'gone/1', 'gone/2'])
    expect(inTestOrder({}, 'main', [], [wait('b', 2), wait('a', 1)]).map(({ place }) => place)).toEqual(['a', 'b'])
  })

  test('is found quickly for as many as a run can have', () => {
    const waits = Array.from({ length: 1_000 }, (_, at) => wait(`${at % 2 === 0 ? 'first' : 'second'}/${1 + Math.floor(at / 2)}`, at, at + 1))
    const started = performance.now()
    expect(ordered(waits)).toHaveLength(1_000)
    expect(performance.now() - started).toBeLessThan(5_000)
  })
})

test('an event that comes too late takes one more than the deadline, and never more than a duration may have', () => {
  expect(['3d', '48h', '30m', '90s', '3650d'].map(lateFor)).toEqual(['4d', '49h', '31m', '91s', '3650d'])
})
