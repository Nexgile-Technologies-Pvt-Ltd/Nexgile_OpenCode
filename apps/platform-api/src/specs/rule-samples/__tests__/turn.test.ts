/** OLD-5: whose turn it is with which rule, which answer counts, and when a sample is enough. */
import { describe, expect, test } from 'bun:test'
import { countingGrade, gradesOf, lookAgain, nextPlace, nobodyKnows, shownFigure, type GradeNow, type Grader, type Place } from '../turn.ts'

const NOW = new Date('2026-12-28T10:00:00Z')
const in15 = new Date(NOW.getTime() + 15 * 60_000)
const ago = new Date(NOW.getTime() - 1)

let ids = 0
const grade = (userId: string | null, answer: GradeNow['answer'], nth = 1): GradeNow => ({ id: `g${++ids}`, userId, expert: null, nth, answer, right: null, checkId: null })
const place = (n: number, grades: GradeNow[] = [], more: Partial<Place> = {}): Place => ({ id: `r${n}`, place: n, layer: 0, isDouble: false, grades, late: [], ...more })
const grader = (userId: string, ruleId: string | null = null, heldUntil: Date | null = ruleId === null ? null : in15): Grader => ({ userId, ruleId, heldUntil })
const next = (places: Place[], me: string, graders: Grader[], size = places.length) => {
  const { place: p, waits } = nextPlace(places, size, me, graders, NOW)
  return p?.id ?? `none: ${waits}`
}

describe('the next rule', () => {
  test('in the order of the draw, and never two people with the same one', () => {
    const places = [place(1), place(2), place(3)]
    expect(next(places, 'ann', [grader('ann'), grader('ben')])).toBe('r1')
    expect(next(places, 'ben', [grader('ann', 'r1'), grader('ben')])).toBe('r2')
    // the lease is over: whoever comes gets it
    expect(next(places, 'ben', [grader('ann', 'r1', ago), grader('ben')])).toBe('r1')
    expect(next(places, 'ben', [grader('ann', 'r1', NOW), grader('ben')])).toBe('r1')
  })

  test('after a reload the same rule again, also when the lease is over and nobody took it', () => {
    const places = [place(1), place(2), place(3)]
    expect(next(places, 'ann', [grader('ann', 'r2')])).toBe('r2')
    expect(next(places, 'ann', [grader('ann', 'r2', ago)])).toBe('r2')
    expect(next(places, 'ann', [grader('ann', 'r2', ago), grader('ben', 'r2')])).toBe('r1')
    // somebody graded it meanwhile
    expect(next([place(1), place(2, [grade('ben', 'right')]), place(3)], 'ann', [grader('ann', 'r2', ago), grader('ben')])).toBe('r1')
  })

  test('only as many as the goal asks for', () => {
    expect(next([place(1, [grade('ann', 'right')]), place(2)], 'ann', [grader('ann')], 1)).toBe('none: none')
    expect(next([place(1, [grade('ann', 'right')]), place(2)], 'ann', [grader('ann')], 2)).toBe('r2')
  })

  test('one that somebody does not know goes to another person', () => {
    const places = [place(1, [grade('ann', 'unknown')])]
    expect(next(places, 'ben', [grader('ann'), grader('ben')])).toBe('r1')
    expect(next(places, 'ann', [grader('ann'), grader('ben')])).toBe('none: unknown')
    // of two that wait, one is not the person's: others have it
    expect(next([...places, place(2)], 'ann', [grader('ann'), grader('ben', 'r2')])).toBe('none: others')
  })

  test('one in ten goes to a second person, never to the same, and never to a third', () => {
    const twice = (grades: GradeNow[]) => [place(1, grades, { isDouble: true })]
    const all = [grader('ann'), grader('ben'), grader('cem')]
    expect(next(twice([]), 'ann', all)).toBe('r1')
    expect(next(twice([grade('ann', 'right')]), 'ann', all)).toBe('none: none')
    expect(next(twice([grade('ann', 'right')]), 'ben', all)).toBe('r1')
    expect(next(twice([grade('ann', 'right'), grade('ben', 'wrong', 2)]), 'cem', all)).toBe('none: none')
    // an answer that says nothing does not take the place of the second one
    expect(next(twice([grade('ann', 'right'), grade('ben', 'unknown', 2)]), 'cem', all)).toBe('r1')
  })
})

describe('which answer counts', () => {
  test('the first one that says something', () => {
    expect(countingGrade(place(1))).toBeNull()
    expect(countingGrade(place(1, [grade('ann', 'unknown')]))).toBeNull()
    expect(countingGrade(place(1, [grade('ann', 'unknown'), grade('ben', 'wrong', 2), grade('cem', 'right', 3)]))?.answer).toBe('wrong')
  })

  test('nobody knows it only when everybody who grades said so', () => {
    const unknown = place(1, [grade('ann', 'unknown'), grade(null, 'unknown', 2)])
    expect(nobodyKnows(unknown, [grader('ann')])).toBe(true)
    expect(nobodyKnows(unknown, [grader('ann'), grader('ben')])).toBe(false)
    expect(nobodyKnows(place(1), [])).toBe(false)
    expect(nobodyKnows(place(1, [grade('ann', 'unknown'), grade('ben', 'right', 2)]), [grader('ann'), grader('ben')])).toBe(false)
  })

  test('only right is right, by layer', () => {
    const places = [place(1, [grade('a', 'right')]), place(2, [grade('a', 'nearly')], { layer: 1 }), place(3, [grade('a', 'handbook')], { layer: 1 }), place(4, [grade('a', 'wrong')]), place(5, [grade('a', 'unknown')]), place(6)]
    expect(gradesOf(places, [40, 60])).toEqual([{ size: 40, graded: 2, right: 1 }, { size: 60, graded: 2, right: 0 }])
  })

  test('no figure of a few rules, unless there are no more', () => {
    expect(shownFigure([{ size: 40, graded: 19, right: 19 }])).toBeNull()
    expect(shownFigure([{ size: 40, graded: 20, right: 19 }])?.share).toBe(0.95)
    expect(shownFigure([{ size: 3, graded: 2, right: 2 }])).toBeNull()
    expect(shownFigure([{ size: 3, graded: 3, right: 2 }])).toEqual({ share: 2 / 3, from: 2 / 3, to: 2 / 3 })
  })
})

describe('when it is enough', () => {
  const goal = { share: 0.97, within: 0.03 }
  /** The first `graded` rules of a draw from 4,000, `wrong` of them not right; the wrong ones last. */
  const drawn = (all: number, graded: number, wrong = 0) => Array.from({ length: all }, (_, i) => place(i + 1, i < graded ? [grade('ann', i < graded - wrong ? 'right' : 'wrong')] : []))
  const ann = [grader('ann')]

  test('it is looked at after each twenty, not between', () => {
    const standing = { goal, first: 160, size: 160 }
    // ten wrong ones of forty ask for far more
    expect(lookAgain(standing, drawn(2_000, 41, 10), [4_000], ann)).toEqual({ size: 160, ended: null })
    const more = lookAgain(standing, drawn(2_000, 40, 10), [4_000], ann)
    expect(more.ended).toBeNull()
    expect(more.size).toBeGreaterThan(500)
  })

  test('one that nobody knows has another one in its place at the next look, long before the others are graded', () => {
    const places = drawn(2_000, 40).map((p) => (p.place > 40 && p.place <= 45 ? place(p.place, [grade('ann', 'unknown')]) : p))
    expect(lookAgain({ goal, first: 160, size: 160 }, places, [4_000], ann)).toEqual({ size: 165, ended: null })
  })

  test('nothing is left to grade and it is not enough: there are more rules, it never stands still', () => {
    // nine rules that nobody knows, all of the same area: 140 grades are not as sure there as 140 of both
    let nth = 0
    const places = Array.from({ length: 1_000 }, (_, i) => {
      const layer = i % 2 === 0 ? 1 : 0
      const isUnknown = layer === 1 && i < 18
      return place(i + 1, i >= 149 ? [] : [grade('ann', isUnknown ? 'unknown' : ++nth % 32 === 0 ? 'wrong' : 'right')], { layer })
    })
    expect(lookAgain({ goal, first: 140, size: 149 }, places, [2_000, 2_000], ann)).toEqual({ size: 169, ended: null })
    // twenty of one area: the 80 grades would do if they were of both, and are as many as the goal asks for
    let of = 0
    const uneven = Array.from({ length: 600 }, (_, i) => {
      const layer = i % 2 === 0 ? 1 : 0
      return place(i + 1, i >= 100 ? [] : [grade('ann', layer === 1 && i < 40 ? 'unknown' : ++of % 2 === 0 ? 'wrong' : 'right')], { layer })
    })
    expect(lookAgain({ goal: { share: 0.9, within: 0.1 }, first: 20, size: 100 }, uneven, [300, 300], ann)).toEqual({ size: 120, ended: null })
  })

  test('never before the number that the goal asked for in the beginning', () => {
    const standing = { goal, first: 160, size: 160 }
    expect(lookAgain(standing, drawn(2_000, 140), [4_000], ann)).toEqual({ size: 160, ended: null })
    expect(lookAgain(standing, drawn(2_000, 160, 5), [4_000], ann)).toEqual({ size: 160, ended: 'enough' })
  })

  test('more when it is not enough by then', () => {
    const { size, ended } = lookAgain({ goal, first: 160, size: 160 }, drawn(2_000, 160, 24), [4_000], ann)
    expect(ended).toBeNull()
    expect(size).toBeGreaterThan(300)
    // and less again when the next ones are right: never fewer than those that somebody has seen
    const seen = (wrong: number) => [...drawn(2_000, 180, wrong).slice(0, 299), place(300, [grade('ann', 'unknown')]), ...drawn(2_000, 0).slice(300)]
    expect(lookAgain({ goal, first: 160, size: 900 }, seen(10), [4_000], ann)).toEqual({ size: 300, ended: null })
    expect(lookAgain({ goal, first: 160, size: 900 }, drawn(2_000, 180, 10), [4_000], ann).size).toBeWithin(200, 300)
    // it is enough: what nobody looked at is no part of it
    expect(lookAgain({ goal, first: 160, size: 900 }, drawn(2_000, 180, 6), [4_000], ann)).toEqual({ size: 180, ended: 'enough' })
    expect(lookAgain({ goal, first: 160, size: 900 }, seen(6), [4_000], ann)).toEqual({ size: 300, ended: 'enough' })
  })

  test('all rules are graded: that is all there is to know', () => {
    expect(lookAgain({ goal, first: 12, size: 12 }, drawn(12, 12, 6), [12], ann)).toEqual({ size: 12, ended: 'all' })
    expect(lookAgain({ goal, first: 12, size: 12 }, drawn(12, 11), [12], ann)).toEqual({ size: 12, ended: null })
  })

  test('rules that nobody knows are replaced by the next ones, and do not count', () => {
    const places = [...drawn(159, 159, 4), place(160, [grade('ann', 'unknown')]), ...drawn(2_000, 0).slice(160)]
    const { size, ended } = lookAgain({ goal, first: 160, size: 160 }, places, [4_000], ann)
    expect(ended).toBeNull()
    expect(size).toBeGreaterThan(160)
    // somebody else may still know it: nothing is over
    expect(lookAgain({ goal, first: 160, size: 160 }, places, [4_000], [...ann, grader('ben')])).toEqual({ size: 160, ended: null })
  })

  test('a sample of which nobody knows one goes on to the end of the draw, and stands there', () => {
    const unknown = (n: number) => place(n, [grade('ann', 'unknown')])
    expect(lookAgain({ goal, first: 2, size: 2 }, [unknown(1), unknown(2), place(3), place(4)], [4], ann)).toEqual({ size: 4, ended: null })
    expect(lookAgain({ goal, first: 2, size: 4 }, [1, 2, 3, 4].map(unknown), [4], ann)).toEqual({ size: 4, ended: null })
  })

  test('the rule that somebody has before them stays in it', () => {
    const { size } = lookAgain({ goal, first: 160, size: 900 }, drawn(2_000, 180, 10), [4_000], [grader('ann', 'r700')])
    expect(size).toBeGreaterThanOrEqual(700)
  })
})
