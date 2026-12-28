import { expect, test } from 'bun:test'
import { bandHolds, bandsOf, digestOfClasses, pointsFrom, setRightByOthers, setSharesRight, worthOf, type MarkedCase } from '../index.ts'

/** Always the same numbers from 0 to 1. */
function chance(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    let mixed = Math.imul(state ^ (state >>> 12), 0x297a2d39)
    mixed ^= mixed >>> 15
    return (mixed >>> 0) / 2 ** 32
  }
}
/** Letters that a model decides which is surer than it is right: with 0.95 it is right in 80 of 100. */
function tooSure(count: number, seed: number): MarkedCase[] {
  const next = chance(seed)
  return Array.from({ length: count }, () => {
    const said = 0.4 + 0.6 * Math.sqrt(next())
    return { said, right: next() < said ** 3 }
  })
}
const above = (cases: readonly MarkedCase[], from: number) => cases.filter(({ said }) => said > from)
const shareRight = (cases: readonly MarkedCase[]) => cases.filter(({ right }) => right).length / cases.length

test('between two points a score goes in a straight line, and outside of them it stays', () => {
  const points = [{ said: 50, right: 30 }, { said: 90, right: 70 }]
  expect([0, 0.5, 0.7, 0.9, 1].map((said) => Number(worthOf(said, points).toFixed(6)))).toEqual([0.3, 0.3, 0.5, 0.7, 0.7])
  expect(worthOf(0.4, [{ said: 80, right: 60 }])).toBe(0.6)
})

test('the class stays the same, and the others share what the first one loses', () => {
  const [first, second, third] = setSharesRight([{ class: 'a', share: 0.9 }, { class: 'b', share: 0.08 }, { class: 'c', share: 0.02 }], [{ said: 90, right: 70 }])
  expect([first!.class, first!.share]).toEqual(['a', 0.7])
  expect(second!.share).toBeCloseTo(0.24)
  expect(third!.share).toBeCloseTo(0.06)
  // no other class is surer than the one that was chosen
  expect(setSharesRight([{ class: 'a', share: 0.9 }, { class: 'b', share: 0.1 }], [{ said: 90, right: 30 }]).map(({ share }) => share)).toEqual([0.3, 0.3])
  // it was sure of nothing else, so nobody knows how to share it
  expect(setSharesRight([{ class: 'a', share: 1 }, { class: 'b', share: 0 }, { class: 'c', share: 0 }], [{ said: 100, right: 80 }]).map(({ share }) => Number(share.toFixed(6)))).toEqual([0.8, 0.1, 0.1])
})

test('200 marked letters make a curve with which "over 0.9" is right in at least 85 of 100, also for letters that nobody marked', () => {
  let before = 0
  let cases = 0
  let right = 0
  for (let seed = 1; seed <= 40; seed++) {
    const points = pointsFrom(tooSure(200, seed))
    const next = tooSure(1_000, seed + 1_000)
    before += shareRight(above(next, 0.9))
    const sure = above(next.map((one) => ({ ...one, said: worthOf(one.said, points) })), 0.9)
    cases += sure.length
    right += sure.filter((one) => one.right).length
  }
  expect(before / 40).toBeLessThan(0.87)
  expect(right / cases).toBeGreaterThanOrEqual(0.85)
})

test('a higher score never stands for a lower share, and the points rise', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const points = pointsFrom(tooSure(50 + seed * 3, seed))
    expect(points.length).toBeLessThanOrEqual(10)
    points.forEach(({ said, right }, index) => {
      expect(Number.isInteger(said) && Number.isInteger(right) && right >= 0 && right <= 100).toBe(true)
      if (index > 0) expect([said > points[index - 1]!.said, right >= points[index - 1]!.right]).toEqual([true, true])
    })
  }
})

test('few cases, all with the same score, all right and all wrong', () => {
  const same = (said: number, right: number, wrong: number): MarkedCase[] => [...Array.from({ length: right }, () => ({ said, right: true })), ...Array.from({ length: wrong }, () => ({ said, right: false }))]
  // 50 of 50 is no promise for the next one
  expect(pointsFrom(same(1, 50, 0))).toEqual([{ said: 100, right: 98 }])
  expect(pointsFrom(same(1, 0, 50))).toEqual([{ said: 100, right: 1 }])
  expect(pointsFrom(same(0.8, 3, 1))).toEqual([{ said: 80, right: 66 }])
  expect(pointsFrom([{ said: 0.8, right: true }])).toEqual([{ said: 80, right: 66 }])
})

test('from the bands a person sees whether "0.8" is right 8 times in 10', () => {
  const cases = [...Array.from({ length: 10 }, (_, at) => ({ said: 0.8, right: at < 8 })), ...Array.from({ length: 20 }, (_, at) => ({ said: 0.95, right: at < 14 })), { said: 0.4999, right: false }, { said: 1, right: true }]
  const bands = bandsOf(cases)
  expect(bands.map(({ from, to, cases: count, right }) => [from, to, count, right])).toEqual([[0.9, 1, 21, 15], [0.8, 0.9, 10, 8], [0.7, 0.8, 0, 0], [0.6, 0.7, 0, 0], [0.5, 0.6, 0, 0], [0, 0.5, 1, 0]])
  expect(bands.map(bandHolds)).toEqual([false, true, null, null, null, null])
  // as it is written: 0.899 is "0.89"
  expect(bandsOf([{ said: 0.8999, right: true }])[1]!.cases).toBe(1)
  expect(bandsOf([{ said: 0.29 / 1 + 0.61, right: true }])[0]!.cases).toBe(1)
})

test('a curve is looked at with cases that it was not made from', () => {
  const cases = tooSure(200, 7)
  const set = setRightByOthers(cases)
  expect(set.map(({ right }) => right)).toEqual(cases.map(({ right }) => right))
  const [last] = pointsFrom(cases).slice(-1)
  expect(Math.max(...set.map(({ said }) => said))).toBeGreaterThan(last!.right / 100 - 0.15)
  // chance alone: the class is right in one half of the cases whatever the model says. No curve makes something surer of it
  const next = chance(3)
  const chanceOnly = setRightByOthers(Array.from({ length: 200 }, () => ({ said: next(), right: next() < 0.5 })))
  expect(above(chanceOnly, 0.9)).toEqual([])
  expect(setRightByOthers([{ said: 0.7, right: true }])).toEqual([{ said: 0.7, right: true }])
})

test('the digest of the classes changes with each word that a model reads, and with nothing else', () => {
  const step = { title: 'What is it?', classes: [{ id: 'a', title: 'A', description: 'One' }, { id: 'b', title: 'B', description: 'Two' }], model: 'small' }
  const digest = digestOfClasses(step)
  expect(digest).toMatch(/^sha256:[0-9a-f]{64}$/)
  expect(digestOfClasses({ ...step, question: 'What is it?' })).toBe(digest)
  expect(digestOfClasses({ ...step, classes: [{ ...step.classes[0]!, examples: [] }, step.classes[1]!] })).toBe(digest)
  const others = [{ ...step, question: 'Which one?' }, { ...step, model: 'main' }, { ...step, votes: 5 }, { ...step, classes: step.classes.toReversed() }, { ...step, classes: [{ ...step.classes[0]!, description: 'one' }, step.classes[1]!] }, { ...step, classes: [{ ...step.classes[0]!, examples: ['x'] }, step.classes[1]!] }]
  expect(new Set([digest, ...others.map(digestOfClasses)]).size).toBe(others.length + 1)
})
