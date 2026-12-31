/** The words about a test out of a real case, in both languages: every reason of the Runtime has its own. */
import { describe, expect, test } from 'bun:test'
import type { CaseTestProblem } from '@nexgile/agent-runtime/case-tests'
import { textsOf } from '../../i18n/all.ts'
import { byName, plainOf, refusalOf, testPath, waitsText } from '../words.ts'

const en = textsOf('en')
const de = textsOf('de')

describe('why nothing came of it', () => {
  /** `gone` is a page of its own, `not_usable` stands at the fields, and the Runtime answers `still_there` with what it found. */
  const REASONS = Object.keys({
    changed: 0, classed: 0, own: 0, asked: 0, off: 0, is_test: 0, nothing_there: 0, not_looked_at: 0, not_over: 0, canceled: 0, conversation: 0, no_workflow: 0, too_much: 0, refused: 0, no_test: 0,
  } satisfies Record<Exclude<CaseTestProblem['problem'], 'gone' | 'not_usable' | 'still_there'>, 0>)
  test('has a sentence for each reason, and no two are the same', () => {
    for (const texts of [en, de]) {
      const said = [...REASONS, 'others_data'].map((reason) => refusalOf(texts, { reason, say: null, message: 'x' })!.text)
      expect(new Set(said).size).toBe(REASONS.length + 1)
    }
  })
  test('says what a rule or a program has said, as it came, and nothing of the server beside it', () => {
    expect(refusalOf(en, { reason: 'refused', say: 'house rules: no bank accounts', message: 'm' })).toEqual({ text: 'A rule of this area does not let it leave.', more: 'house rules: no bank accounts' })
    expect(refusalOf(en, { reason: 'no_test', say: null, message: 'too long' })?.more).toBe('too long')
    expect(refusalOf(en, { reason: 'own', say: null, message: 'm' })?.more).toBeNull()
  })
  test('is not made up where the page does not know it', () => {
    for (const reason of [null, 'constructor', 'something_new']) expect(refusalOf(en, { reason, say: 'x', message: 'm' })).toBeNull()
  })
})

test('why Studio does not have it yet', () => {
  const reasons = ['away', 'off', 'stopped', 'studio_too_old', 'package_unknown', 'full', 'not_usable']
  for (const texts of [en, de]) expect(new Set(reasons.map((why) => waitsText(texts, why))).size).toBe(reasons.length)
  // a newer Studio can have one that this Console does not know
  expect(waitsText(en, 'toString')).toBe('It waits: toString.')
})

test('a person without a name, the words of a text in pieces, and the addresses', () => {
  expect(byName(en, { by: { name: null } })).toBe(en.t('shell.somebody'))
  expect(plainOf([{ text: 'I am ' }, { text: 'Paula Beispiel', kind: 'name' }])).toBe('I am Paula Beispiel')
  expect([testPath('north pole'), testPath('finance', 'a')]).toEqual(['areas/north%20pole/quality/tests', 'areas/finance/quality/tests/a'])
})
