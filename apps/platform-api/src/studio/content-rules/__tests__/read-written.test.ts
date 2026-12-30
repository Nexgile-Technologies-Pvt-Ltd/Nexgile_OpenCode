/** SAF-8: the sets of a request before they are kept, where a newer program brings a newer edition of one. */
import { expect, test } from 'bun:test'
import { addsOf, answerOfPoint, findLawSet, type LawSet, pointsOfSet, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import { ApiError } from '../../../http/errors.ts'
import { readWritten } from '../read-written.ts'

const NOW = Date.parse('2026-12-29T10:00:00.000Z')
const old = { edition: 1, adds: { content: { places: { to_model: { email: 'hide' } } } }, by: 'lena', at: '2026-01-02T00:00:00.000Z', answers: { special: { says: 'yes', by: 'lena', at: '2026-01-02T00:00:00.000Z' } } } as const
const newer = (id: 'gdpr'): LawSet => ({ ...findLawSet(id), edition: 2 })
const hand = { by: 'adam', now: NOW, lawOf: () => newer('gdpr') }
const kept: WrittenRules = { sets: { gdpr: old } }

test('a set stays in the edition that was approved, until somebody takes the new one in', () => {
  // whoever changes something else, or says of the old one that it adds more, changes nothing of it
  expect(readWritten({ ...kept, models: { names: ['m-*'] } }, kept, hand)).toEqual({ ...kept, models: { names: ['m-*'] } })
  expect(readWritten({ sets: { gdpr: { ...old, adds: addsOf(findLawSet('gdpr')), by: 'adam' } } }, kept, hand)).toEqual(kept)
  expect(readWritten({ sets: { gdpr: { ...old, edition: 2 } } }, kept, hand)).toEqual({ sets: { gdpr: { edition: 2, adds: addsOf(findLawSet('gdpr')), by: 'adam', at: '2026-12-29T10:00:00.000Z', answers: old.answers } } })
})

test('a newer edition that adds nothing is no reason to write anything', () => {
  const same: WrittenRules = { sets: { gdpr: { ...old, adds: addsOf(findLawSet('gdpr')) } } }
  expect(readWritten({ sets: { gdpr: { ...same.sets!.gdpr!, edition: 2 } } }, same, hand)).toEqual(same)
})

test('an answer to a question that a newer edition has no more stays, and a new one is refused', () => {
  const law: LawSet = { ...newer('gdpr'), rules: findLawSet('gdpr').rules.filter(({ id }) => id !== 'special') }
  const without = { ...hand, lawOf: () => law }
  expect(readWritten({ sets: { gdpr: { ...old, edition: 2 } } }, kept, without).sets!.gdpr!.answers).toEqual(old.answers)
  expect(() => readWritten({ sets: { gdpr: { ...old, edition: 2 } } }, {}, without)).toThrow(ApiError)
})

test('switched off, or never on, nothing of a set is left', () => {
  expect(readWritten({ models: { names: ['m'] } }, kept, hand)).toEqual({ models: { names: ['m'] } })
  expect(readWritten({ sets: {} }, kept, hand)).toEqual({})
})

test('GRD-1: a number of the organisation, a reason why a rule is not about it, and a point without a rule', () => {
  const soc2 = findLawSet('soc2')
  const [own, named] = [true, false].map((isOwn) => soc2.rules.find(({ held }) => held.by === 'fact' && (held.own === true) === isOwn)!.id) as [string, string]
  const [asked, texts] = [soc2.rules.find(({ held }) => held.by === 'person')!.id, soc2.rules.find(({ held }) => held.by === 'texts')!.id]
  const [yours, ours] = [pointsOfSet(soc2).find(({ list, rules }) => list === 'yours' && rules.length === 0)!.id, pointsOfSet(soc2).find(({ rules }) => rules.length > 0)!.id]
  const me = { by: 'adam', now: NOW }
  const write = (answers: object) => readWritten({ sets: { soc2: { edition: soc2.edition, answers: answers as never } } }, {}, me).sets!.soc2!.answers
  const stamp = { by: 'adam', at: '2026-12-29T10:00:00.000Z' }
  const refused = (rule: string, answer: object): string => {
    try {
      write({ [rule]: answer })
    } catch (error) {
      if (error instanceof ApiError) return JSON.stringify((error as ApiError & { details: unknown }).details)
      throw error
    }
    return 'nothing'
  }
  expect(write({ [own]: { says: 'yes', value: 6 }, [named]: { says: 'not_ours', words: ' Another company does it. ' }, [answerOfPoint(yours)]: { says: 'no', words: 'Not yet.' }, [asked]: { says: 'yes', on: '2026-12-30' } })).toEqual({
    [own]: { says: 'yes', value: 6, ...stamp }, [named]: { says: 'not_ours', words: 'Another company does it.', ...stamp }, [answerOfPoint(yours)]: { says: 'no', words: 'Not yet.', ...stamp }, [asked]: { says: 'yes', on: '2026-12-30', ...stamp },
  })
  // the standard's own number is nobody's to change, and a yes to a setting would say what the program measures
  expect(refused(named, { says: 'yes', value: 6 })).toContain(`rules.sets.soc2.answers.${named}.value`)
  for (const rule of [own, named, texts]) expect([rule, refused(rule, { says: 'yes' })]).toEqual([rule, expect.stringContaining('is no question of this set')])
  expect(refused(own, { says: 'no', value: 6 })).toContain('stands with the answer')
  expect(refused(asked, { says: 'yes', value: 6 })).toContain('.value')
  // an auditor asks why
  expect(refused(named, { says: 'not_ours', words: '  ' })).toContain('say why this is not about you')
  expect(refused(asked, { says: 'yes', on: '2027-01-02' })).toContain('still to come')
  expect(refused(own, { says: 'yes', value: 6, on: '2026-12-01' })).toContain('is not for this rule')
  // a point that the product keeps is not one to answer
  for (const point of [answerOfPoint(ours), 'p-no-such-point', 'toString', '__proto__x']) expect([point, refused(point, { says: 'yes' })]).not.toEqual([point, 'nothing'])
})
