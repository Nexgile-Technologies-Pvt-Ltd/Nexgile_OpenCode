import { describe, expect, test } from 'bun:test'
import i18next, { type TFunction } from 'i18next'
import { DONE_WHEN_EARLIER, DONE_WHEN_UNANSWERED, NO_CHANGE_CHECK_NOTE, NO_REPORT_CHECK_NOTE, notVerifiedCheckNote } from '@nexgile/shared/threads/verify'
import { testsCheckNote } from '@nexgile/shared/look-back/tests-seen'
import de from '@nexgile/shared/i18n/locales/de.json'
import en from '@nexgile/shared/i18n/locales/en.json'
import { appCheckWords, checkedHow } from '../app-words'

const reader = (language: string, texts: Record<string, string>): TFunction => {
  const one = i18next.createInstance()
  void one.init({ lng: language, initAsync: false, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false }, resources: { [language]: { translation: texts } } })
  return one.t
}
const english = reader('en', en), german = reader('de', de as Record<string, string>)
const found = notVerifiedCheckNote('npm test fails')

describe('what the app wrote into a thread\'s record', () => {
  const notes = [{ kind: 'no_report', note: NO_REPORT_CHECK_NOTE }, { kind: 'no_change', note: NO_CHANGE_CHECK_NOTE }, { kind: 'not_verified', note: notVerifiedCheckNote(undefined) }, { kind: 'not_verified', note: found }] as const
  test('reads in English as it is written', () => {
    for (const one of notes) expect(appCheckWords(english, one)).toBe(one.note)
    for (const how of [DONE_WHEN_UNANSWERED, DONE_WHEN_EARLIER, `${DONE_WHEN_EARLIER}: npm test`]) expect(checkedHow(english, how)).toBe(how)
  })
  test('is in the language of the reader, and what somebody else wrote after it stays', () => {
    for (const one of notes) expect(appCheckWords(german, one)).not.toMatch(/\b(It|its|the|report)\b/)
    expect(appCheckWords(german, notes[3])).toEndWith(': npm test fails')
    expect(appCheckWords(german, notes[2])).toEndWith('.')
    expect(checkedHow(german, DONE_WHEN_UNANSWERED)).not.toBe(DONE_WHEN_UNANSWERED)
    expect(checkedHow(german, `${DONE_WHEN_EARLIER}: npm test: 4 pass`)).toEndWith(': npm test: 4 pass')
    expect(checkedHow(german, DONE_WHEN_EARLIER)).not.toContain('earlier')
  })
  test('what the app saw of the tests reads the same in English, and with its numbers in every other language', () => {
    for (const [kind, state] of [['tests_failed', 'failed'], ['tests_outdated', 'outdated'], ['tests_not_run', 'no_result'], ['tests_not_run', 'not_run']] as const) {
      for (const numbers of state === 'failed' ? [{ failed: 2, total: 14 }, { failed: 0, total: 14 }] : [{ failed: 0, total: 0 }]) {
        const note = testsCheckNote({ state, ...numbers })
        expect(appCheckWords(english, { kind, note })).toBe(note)
        expect(appCheckWords(german, { kind, note })).not.toMatch(/\b(the|tests were|saw)\b/)
        if (numbers.failed) expect(appCheckWords(german, { kind, note })).toMatch(/\b2\b.*\b14\b/)
      }
    }
  })
  test('the words of an agent, and a note of an older version, stay as they are', () => {
    expect(appCheckWords(german, { kind: 'no_change', note: 'An older sentence.' })).toBe('An older sentence.')
    expect(appCheckWords(german, { kind: 'not_verified', note: 'An older sentence.' })).toBe('An older sentence.')
    for (const how of ['npm test', 'Met in an earlier reporting period', '']) expect(checkedHow(german, how)).toBe(how)
  })
})
