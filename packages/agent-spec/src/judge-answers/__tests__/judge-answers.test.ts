import { describe, expect, test } from 'bun:test'
import { agreementOf, agreesWithPerson, percentOf, READY } from '../../judges/index.ts'
import { goodFromOf, rangeOfScale, READY_JUDGES } from '../../schema/index.ts'
import { LETTERS } from '../cases.ts'
import { markedAnswers } from '../index.ts'

describe('the answers that come with the ready judges', () => {
  test('are 100 different ones for each judge, to 20 letters, each with a mark on its scale', () => {
    expect(READY.map(({ id }) => id)).toEqual([...READY_JUDGES])
    for (const { id, scale } of READY) {
      const all = markedAnswers(id)
      const { least, most } = rangeOfScale(scale)
      expect([id, all.length, new Set(all.map((one) => one.id)).size, new Set(all.map(({ answer }) => answer)).size]).toEqual([id, 100, 100, 100])
      expect(all.filter(({ mark }) => !Number.isInteger(mark) || mark < least || mark > most)).toEqual([])
    }
  })

  test('have enough good ones and enough bad ones for each judge: one that always says "good" would not agree', () => {
    for (const { id, scale, goodFrom } of READY) {
      const marks = markedAnswers(id).map(({ mark }) => mark)
      const good = marks.filter((mark) => mark >= goodFrom).length
      expect([id, good >= 15 && good <= 85]).toEqual([id, true])
      const always = agreementOf(scale, goodFrom, marks.map((person) => ({ person, judge: rangeOfScale(scale).most })))
      expect([id, percentOf(always)! < 90]).toEqual([id, true])
    }
  })

  test('hold what each judge needs, and only made-up addresses and numbers', () => {
    for (const { input, told, read, known } of LETTERS) expect([input, told, read, known].every((text) => text.length > 10)).toBe(true)
    const words = JSON.stringify(LETTERS)
    expect(words).not.toMatch(/@|https?:|www\./)
    // numbers for films and books (0xxx 555 01xx)
    for (const [number] of words.matchAll(/\b0\d{3} \d[\d ]{5,}/g)) expect(number).toMatch(/^\d{4} 555 01\d\d$/)
  })
})

describe('a judge agrees with a person', () => {
  test('when both find it good or both do not, and they are near to each other', () => {
    const levels = { levels: ['a', 'b', 'c', 'd', 'e'] }
    for (const [person, judge, agrees] of [[5, 5, true], [5, 4, true], [4, 3, false], [3, 2, true], [1, 3, false], [1, 1, true]] as const) expect([person, judge, agreesWithPerson(levels, 4, person, judge)]).toEqual([person, judge, agrees])
    const points = { points: ['a', 'b', 'c', 'd'] }
    for (const [person, judge, agrees] of [[4, 4, true], [4, 3, true], [2, 4, false], [2, 3, false], [0, 1, true], [0, 2, false]] as const) expect([person, judge, agreesWithPerson(points, 3, person, judge)]).toEqual([person, judge, agrees])
    for (const [person, judge, agrees] of [[100, 90, true], [100, 89, false], [67, 50, true], [67, 40, false], [0, 0, true]] as const) expect([person, judge, agreesWithPerson('percent', 90, person, judge)]).toEqual([person, judge, agrees])
    expect([agreesWithPerson('yes_no', 1, 1, 1), agreesWithPerson('yes_no', 1, 1, 0), agreesWithPerson('yes_no', 1, 0, 0)]).toEqual([true, false, true])
  })

  test('and the share leaves out what has no result, and is never rounded up', () => {
    const scale = 'yes_no' as const
    expect(goodFromOf(scale, undefined)).toBe(1)
    expect(agreementOf(scale, 1, [{ person: 1, judge: 1 }, { person: 1, judge: null }, { person: 0, judge: 1 }])).toEqual({ compared: 2, agreed: 1 })
    expect([percentOf({ compared: 1000, agreed: 899 }), percentOf({ compared: 10, agreed: 9 }), percentOf({ compared: 0, agreed: 0 })]).toEqual([89, 90, null])
  })
})
