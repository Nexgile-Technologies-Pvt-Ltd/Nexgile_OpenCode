/** Pulling a step (#1506) without a page: what each place says, what is over what, and how fast the view scrolls. */
import { describe, expect, test } from 'bun:test'
import type { PictureStep } from '@nexgile/agent-picture'
import { byDistance, inSight, markAt, markOf, PullStore, scrollSpeed, type Pulling } from '../pull'

const step = (key: string, title = key) => ({ key, title }) as PictureStep
const REFUSED = '"Decide" uses the result of "Read".'
function world(refuses: Record<string, string> = { b: REFUSED }) {
  const asked: string[] = []
  const pulling: Pulling = {
    placesOf: () => ['a', 'b', 'c'].map((key) => ({ key, lane: 'steps', after: key, words: `After ${key}` })),
    checkOf: () => (place) => {
      asked.push(place)
      return refuses[place] ?? null
    },
    onDrop: () => {},
    onGone: () => {},
  }
  const store = new PullStore()
  return { store, pulling, asked, looks: () => ['a', 'b', 'c'].map((key) => store.lookOf(markOf('steps', key))) }
}
const [A, B, C] = ['a', 'b', 'c'].map((key) => markOf('steps', key)) as [string, string, string]

describe('a step that is held', () => {
  test('a place has a light when it has said yes, and one that refuses only says why while the step is over it', () => {
    const { store, pulling, asked, looks } = world()
    expect(looks()).toEqual(['none', 'none', 'none'])
    store.hold('one', step('steps.0', 'One'), pulling)
    expect(looks()).toEqual(['waits', 'waits', 'waits'])
    store.ask([A, B, C], () => asked.length < 2)
    expect(looks()).toEqual(['free', 'refuses', 'waits'])
    store.moveOver(B)
    expect(looks()).toEqual(['free', 'refused', 'waits'])
    expect(store.getHeld()).toEqual({ key: 'steps.0', title: 'One', over: { words: 'After b', problem: REFUSED } })
    // the one under the step says it at once
    store.moveOver(C)
    expect(looks()).toEqual(['free', 'refuses', 'over'])
    expect(asked).toEqual(['a', 'b', 'c'])
    store.moveOver(null)
    expect(store.getHeld()!.over).toBeNull()
  })

  test('letting go gives the place, and nothing over a place that refuses, over none, or over one that is no place', () => {
    const { store, pulling, looks } = world()
    for (const [over, done] of [[A, { step: 'one', place: 'a' }], [B, null], [null, null], ['steps.9 steps', null]] as const) {
      store.hold('one', step('steps.0'), pulling)
      store.moveOver(over)
      expect(store.letGo()).toEqual(done)
      expect([store.name, store.getHeld(), ...looks()]).toEqual([null, null, 'none', 'none', 'none'])
    }
    expect(store.letGo()).toBeNull()
  })

  test('the workflow changes meanwhile: every place is asked again, and the one under the step at once', () => {
    const before = world()
    const { store } = before
    store.hold('one', step('steps.0'), before.pulling)
    store.ask([A, B, C], () => true)
    store.moveOver(A)
    const after = world({ a: REFUSED })
    store.hold('one', step('steps.1'), after.pulling)
    expect(after.asked).toEqual(['a'])
    expect(['a', 'b', 'c'].map((key) => store.lookOf(markOf('steps', key)))).toEqual(['refused', 'waits', 'waits'])
    expect(store.letGo()).toBeNull()
  })

  test('who draws it hears only of what is different', () => {
    const { store, pulling } = world()
    store.hold('one', step('steps.0'), pulling)
    let heard = 0
    const stop = store.subscribe(() => heard++)
    const first = store.getHeld()
    store.ask([A], () => true)
    expect([heard, store.getHeld()]).toEqual([1, first])
    store.ask([A], () => true)
    store.moveOver(null)
    expect(heard).toBe(1)
    stop()
    store.moveOver(A)
    expect(heard).toBe(1)
  })
})

describe('the place under the pointer', () => {
  const marks = [{ mark: 'one', left: 100, right: 300, y: 100 }, { mark: 'two', left: 100, right: 300, y: 220 }, { mark: 'beside', left: 340, right: 540, y: 100 }]
  test('is the nearest line, and none when they are all far away', () => {
    for (const [x, y, mark] of [[200, 100, 'one'], [200, 150, 'one'], [200, 170, 'two'], [330, 100, 'beside'], [200, 28, 'one'], [200, 27, null], [200, 293, null], [20, 100, null], [600, 160, null]] as const) expect([x, y, markAt(marks, x, y)]).toEqual([x, y, mark])
    expect(markAt([], 1, 1)).toBeNull()
  })
  test('a line that has scrolled out of sight is none', () => {
    const seen = { left: 120, top: 110, right: 330, bottom: 700 }
    expect(inSight(marks, seen).map(({ mark }) => mark)).toEqual(['two'])
    expect(inSight(marks, { ...seen, top: 100 }).map(({ mark }) => mark)).toEqual(['one', 'two'])
    expect(inSight(marks, { ...seen, top: 0, right: 341 })).toEqual(marks)
    expect(markAt(inSight(marks, seen), 200, 112)).toBeNull()
  })
  test('and the places are asked from the nearest on', () => {
    expect(byDistance(marks, 200, 215).map(({ mark }) => mark)).toEqual(['two', 'one', 'beside'])
  })
})

test('at an edge the view scrolls, the faster the nearer, and in a small one there is still a middle', () => {
  expect([300, 157, 643].map((at) => scrollSpeed(at, 100, 700))).toEqual([0, 0, 0])
  const up = [150, 120, 100, 40].map((at) => scrollSpeed(at, 100, 700))
  expect(up).toEqual([...up].sort((a, b) => b - a))
  expect([up.at(-1), scrollSpeed(100, 100, 700), scrollSpeed(700, 100, 700), scrollSpeed(900, 100, 700)]).toEqual([-1000, -1000, 1000, 1000])
  expect([scrollSpeed(20, 0, 40), scrollSpeed(0, 0, 0)]).toEqual([0, 0])
})
