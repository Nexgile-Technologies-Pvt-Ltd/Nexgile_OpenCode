/** SAF-8: the sets of a request before they are kept, where a newer program brings a newer edition of one. */
import { expect, test } from 'bun:test'
import { addsOf, findLawSet, type LawSet, type WrittenRules } from '@nexgile/agent-spec/content-rules'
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
