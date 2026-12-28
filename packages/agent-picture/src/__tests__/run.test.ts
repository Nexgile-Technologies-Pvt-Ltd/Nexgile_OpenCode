/** How a run stands on its picture: which of its times belongs to which step, one round of a loop or all of them, and two pictures beside each other. */
import { describe, expect, test } from 'bun:test'
import { arrange } from '../arrange.ts'
import { beside, besideKey, besideOf } from '../beside.ts'
import { type Picture, pictureOf } from '../picture.ts'
import { type ChosenRounds, loopsAround, RunOnPicture, type StepTime, type TimeState } from '../run.ts'
import { runCardSize } from '../size.ts'

/** Two loops, one inside the other, each with a step that is done when it fails. */
const picture: Picture = pictureOf('', {
  id: 'flow', title: 'Flow',
  steps: [
    { id: 'look', title: 'Look', kind: 'read' },
    {
      id: 'orders', title: 'Each order', kind: 'each', on_failure: { then: 'stop', steps: [{ id: 'tell', title: 'Tell', kind: 'ask' }] },
      steps: [
        { id: 'open', title: 'Open', kind: 'read' },
        { id: 'fit', title: 'Does it fit?', kind: 'choose', branches: [{ id: 'yes', title: 'Yes', steps: [{ id: 'lines', title: 'Each line', kind: 'repeat', steps: [{ id: 'book', title: 'Book', kind: 'action' }] }] }] },
      ],
    },
  ],
  on_failure: { steps: [{ id: 'after', title: 'After', kind: 'ask' }] },
})
const keyOf = (id: string) => picture.steps.find((step) => step.id === id)!.key
const stepOf = (id: string) => picture.steps.find((step) => step.id === id)!
const time = (key: string, state: TimeState = 'done', from = 0, until: number | null = from + 10): StepTime => {
  const [step, ...rest] = key.split('/')
  return { key, step: step!, rounds: rest.filter((part) => !part.startsWith('back')).map(Number), state, startedAt: from, endedAt: until }
}
const chosen = (rounds: Record<string, number>): ChosenRounds => new Map(Object.entries(rounds).map(([id, round]) => [keyOf(id), round]))

test('the loops around a step are those whose rounds it has, and what is done after a loop failed is in none', () => {
  const loops = loopsAround(picture)
  expect(Object.fromEntries(picture.steps.map(({ id, key }) => [id, loops.get(key)!.map((loop) => loop.id).join('/')]))).toEqual({ look: '', orders: '', open: 'orders', fit: 'orders', lines: 'orders', book: 'orders/lines', tell: '', after: '' })
})

describe('a step', () => {
  const run = new RunOnPicture(picture, [
    time('look', 'back', 0), time('look/back-1', 'done', 20, 50), time('orders', 'failed', 60, 500),
    time('open/1', 'done', 60), time('open/2', 'done', 70), time('lines/1', 'done', 80, 120), time('lines/2', 'failed', 90, 400),
    time('book/1/1', 'done', 80), time('book/1/2', 'skipped', 95), time('book/2/1', 'done', 100), time('book/2/2', 'failed', 200, 390),
    time('gone', 'done'),
  ], null)

  test('that was not done is not reached', () => {
    expect(run.standing(stepOf('after'))).toEqual({ state: 'not_reached', times: [], earlier: [], counts: {}, tookMs: null })
  })
  test('that was done once more counts as the last time that it was done', () => {
    const { state, times, earlier, tookMs } = run.standing(stepOf('look'))
    expect([state, times.map(({ key }) => key), earlier.map(({ key }) => key), tookMs]).toEqual(['done', ['look/back-1'], ['look'], 30])
  })
  test('in loops stands as in its worst round, with the time of all of them, or as in the round that is chosen', () => {
    expect(run.standing(stepOf('book'))).toMatchObject({ state: 'failed', counts: { done: 2, skipped: 1, failed: 1 }, tookMs: 220 })
    expect(run.standing(stepOf('book'), chosen({ orders: 1 }))).toMatchObject({ state: 'done', counts: { done: 1, skipped: 1 } })
    expect(run.standing(stepOf('book'), chosen({ orders: 1, lines: 2 }))).toMatchObject({ state: 'skipped', counts: { skipped: 1 } })
    expect(run.standing(stepOf('book'), chosen({ lines: 2 })).times.map(({ key }) => key)).toEqual(['book/1/2', 'book/2/2'])
    expect(run.standing(stepOf('book'), chosen({ orders: 3 })).state).toBe('not_reached')
  })
  test('in a loop that was taken over from another run was taken over with it, and what is done when the loop fails was not', () => {
    const repeat = new RunOnPicture(picture, [time('look', 'taken', 0, null), time('orders', 'taken', 0, null)], null)
    expect(Object.fromEntries(picture.steps.map((step) => [step.id, repeat.standing(step).state]))).toEqual({ look: 'taken', orders: 'taken', open: 'taken', fit: 'taken', lines: 'taken', book: 'taken', tell: 'not_reached', after: 'not_reached' })
    expect(repeat.standing(stepOf('book'))).toMatchObject({ times: [], tookMs: null })
  })
  test('that the picture does not have is told apart', () => {
    expect(run.elsewhere.map(({ key }) => key)).toEqual(['gone'])
  })
})

describe('the rounds of a loop', () => {
  test('have the state of the worst step right in them, and go from their first step to the end of their last one', () => {
    const run = new RunOnPicture(picture, [time('open/2', 'done', 30), time('open/1', 'done', 0), time('lines/1', 'done', 10, 70), time('book/1/1', 'failed', 12), time('lines/2', 'failed', 40, 90)], null)
    expect(run.rounds(stepOf('orders'))).toEqual([{ number: 1, state: 'done', tookMs: 70 }, { number: 2, state: 'failed', tookMs: 60 }])
    expect(run.rounds(stepOf('lines'), chosen({ orders: 1 }))).toEqual([{ number: 1, state: 'failed', tookMs: 10 }])
    expect(run.rounds(stepOf('lines'), chosen({ orders: 2, lines: 7 }))).toEqual([])
  })
  test('that go on are counted until now, and have no length when the run ended before them', () => {
    const times = [time('open/1', 'open', 100, null)]
    expect(new RunOnPicture(picture, times, 400).rounds(stepOf('orders'))).toEqual([{ number: 1, state: 'open', tookMs: 300 }])
    expect(new RunOnPicture(picture, times.map((one) => ({ ...one, state: 'canceled' })), null).rounds(stepOf('orders'))).toEqual([{ number: 1, state: 'canceled', tookMs: null }])
  })
  test('500 of them with 200 steps are counted in a moment', () => {
    const many = Array.from({ length: 100 }, (_, at) => ({ id: `s-${at}`, title: 'S', kind: 'read' }))
    const large = pictureOf('', { id: 'f', title: 'F', steps: [...many, { id: 'loop', title: 'L', kind: 'each', steps: many.map((step) => ({ ...step, id: `in-${step.id}` })) }] })
    const times = Array.from({ length: 500 }, (_, round) => many.map(({ id }, at) => time(`in-${id}/${round + 1}`, 'done', round * 100 + at))).flat()
    const began = performance.now()
    const run = new RunOnPicture(large, times, null)
    for (const step of large.steps) run.standing(step)
    expect(run.rounds(large.steps.find(({ id }) => id === 'loop')!)).toHaveLength(500)
    expect(performance.now() - began).toBeLessThan(1_000)
  })
})

describe('two pictures beside each other', () => {
  const one = arrange(picture, runCardSize)
  const both = beside(one, one)
  test('keep their form, and no two of their parts have one key', () => {
    const { starts } = both
    expect([both.width > 2 * one.width, both.height]).toEqual([true, one.height])
    for (const parts of [both.steps.map(({ step }) => step.key), both.lanes.map(({ lane }) => lane.key), both.lines.map(({ key }) => key)]) expect(new Set(parts).size).toBe(parts.length)
    const move = starts[1].x - one.start.x
    expect(move).toBeGreaterThanOrEqual(one.width)
    for (const [at, { x, y, frame }] of both.steps.slice(one.steps.length).entries()) expect([x, y, frame?.x]).toEqual([one.steps[at]!.x + move, one.steps[at]!.y, one.steps[at]!.frame ? one.steps[at]!.frame!.x + move : undefined])
  })
  test('say whose a step is', () => {
    expect([besideOf(besideKey(0, 'steps.1')), besideOf(besideKey(1, 'steps.1'))]).toEqual([{ side: 0, key: 'steps.1' }, { side: 1, key: 'steps.1' }])
  })
  test('begin in the middle between them', () => {
    expect(both.start.x + both.start.width / 2).toBeCloseTo((both.starts[0].x + both.starts[1].x + both.starts[1].width) / 2, 5)
  })
})

test('a card of a run has room for its title and one line, and that of a loop for one more', () => {
  expect(runCardSize(stepOf('orders')).height - runCardSize(stepOf('look')).height).toBe(24)
})
