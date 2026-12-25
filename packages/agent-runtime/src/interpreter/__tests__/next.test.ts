import { describe, expect, test } from 'bun:test'
import type { Step } from '@nexgile/agent-spec/schema'
import { nextSteps, orderOf, orderProblem, stopThatCounts, type Standing, type StopKind } from '../next.ts'
import { randomFrom } from '../../testing/random.ts'

const step = (id: string, after?: string[]): Step => ({ id, title: id, kind: 'read', read: 'invoice', ...(after && { after }) })
const next = (list: Step[], standing: Record<string, Standing> = {}) => nextSteps(orderOf(list), new Map(Object.entries(standing)))

describe('the next steps', () => {
  test('without "after", a list is a sequence', () => {
    const list = [step('a'), step('b'), step('c')]
    expect(next(list)).toEqual({ begin: ['a'], never: [], isOver: false })
    expect(next(list, { a: 'at_work' })).toEqual({ begin: [], never: [], isOver: false })
    expect(next(list, { a: 'finished' })).toEqual({ begin: ['b'], never: [], isOver: false })
    expect(next(list, { a: 'finished', b: 'finished', c: 'finished' })).toEqual({ begin: [], never: [], isOver: true })
  })

  test('an empty list is over at once', () => {
    expect(next([])).toEqual({ begin: [], never: [], isOver: true })
  })

  test('a step with several in "after" waits for all of them, and a skipped one counts as finished', () => {
    const list = [step('a', []), step('b', []), step('c', ['a', 'b'])]
    expect(next(list).begin).toEqual(['a', 'b'])
    expect(next(list, { a: 'finished', b: 'at_work' }).begin).toEqual([])
    expect(next(list, { a: 'finished', b: 'skipped' }).begin).toEqual(['c'])
  })

  test('what comes after a stop never begins, however far away it is, and what stands beside it does', () => {
    const list = [step('last', ['far']), step('a', []), step('near', ['a']), step('far', ['near', 'b']), step('b', []), step('beside', ['b'])]
    expect(next(list, { a: 'stopped', b: 'finished' })).toEqual({ begin: ['beside'], never: ['last', 'near', 'far'], isOver: false })
    expect(next(list, { a: 'stopped', b: 'at_work' })).toEqual({ begin: [], never: ['last', 'near', 'far'], isOver: false })
    expect(next(list, { a: 'stopped', b: 'finished', beside: 'finished' })).toMatchObject({ begin: [], isOver: true })
  })

  test('in 5,000 random lists every step begins once, after all in its "after", and the order of the ends changes nothing', () => {
    const random = randomFrom(1369)
    for (let round = 0; round < 5_000; round++) {
      const list = randomList(random)
      const order = orderOf(list)
      expect(orderProblem(list)).toBeNull()
      const ends = new Map(list.map(({ id }) => [id, random.pick(['finished', 'finished', 'finished', 'skipped', 'stopped'] as const)]))

      const play = (): Map<string, Standing | 'never'> => {
        const standing = new Map<string, Standing>()
        const atWork: string[] = []
        for (;;) {
          const { begin, never, isOver } = nextSteps(order, standing)
          for (const id of begin) {
            expect(standing.has(id)).toBe(false)
            for (const before of order.get(id)!) expect(['finished', 'skipped']).toContain(standing.get(before)!)
            standing.set(id, 'at_work')
            atWork.push(id)
          }
          if (atWork.length === 0) {
            expect(isOver).toBe(true)
            // Nothing is left behind: each step came to its end, or it is said that it never will
            expect([...standing.keys(), ...never].sort()).toEqual([...order.keys()].sort())
            return new Map([...standing, ...never.map(id => [id, 'never'] as const)])
          }
          expect(isOver).toBe(false)
          const [ended] = atWork.splice(random.below(atWork.length), 1)
          standing.set(ended!, ends.get(ended!)!)
        }
      }
      const [first, second] = [play(), play()]
      expect([...first].sort()).toEqual([...second].sort())
      for (const [id, standing] of first) {
        const isCut = order.get(id)!.some(before => ['stopped', 'never'].includes(first.get(before)!))
        expect(standing === 'never').toBe(isCut)
      }
    }
  })
})

/** Up to 12 steps in any order of the file. Each comes after some of those that were made before it. */
function randomList(random: ReturnType<typeof randomFrom>): Step[] {
  const made: Step[] = []
  for (let i = random.below(12); i >= 0; i--) made.push(step(`s${made.length}`, made.map(({ id }) => id).filter(() => random.below(4) === 0)))
  return random.shuffle(made)
}

describe('an order that cannot be', () => {
  test.each([
    ['a circle', [step('a', []), step('b', ['c']), step('c', ['b']), step('d', ['a'])], 'Each of these steps waits for another one of them: "b", "c".'],
    ['a step after itself', [step('a', ['a'])], 'Each of these steps waits for another one of them: "a".'],
    ['an unknown step', [step('a', ['x'])], 'The step "a" comes after "x", which is not in the same list.'],
    ['the same id twice', [step('a'), step('a')], 'Two steps have the same id.'],
  ])('%s is named', (_what, list, problem) => {
    expect(orderProblem(list)).toBe(problem)
  })
})

test('of several stops, the time counts before a failure, a failure before an end, and then the place', () => {
  type End = { [Kind in StopKind | 'finished']: { kind: Kind; at: number } }[StopKind | 'finished']
  const stops: End[] = [{ kind: 'finished', at: 0 }, { kind: 'ended', at: 1 }, { kind: 'failed', at: 2 }, { kind: 'failed', at: 3 }, { kind: 'overdue', at: 4 }, { kind: 'overdue', at: 5 }]
  expect(stopThatCounts(stops)?.at).toBe(4)
  expect(stopThatCounts(stops.slice(0, 4))?.at).toBe(2)
  expect(stopThatCounts(stops.slice(0, 2))?.at).toBe(1)
  expect(stopThatCounts(stops.slice(0, 1))).toBeNull()
})
