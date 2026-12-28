import { describe, expect, test } from 'bun:test'
import { SETTINGS_OF_PAGES } from '../../../../agent-runtime/src/area-settings/names.ts'
import { LANGUAGES, makeTexts } from '../../i18n/index.ts'
import { LOCALES } from '../../i18n/all.ts'
import { isNamed, listChanges, readValue, settingName, shortValue, writtenValue } from '../words.ts'

const en = makeTexts('en', LOCALES.en)
const de = makeTexts('de', LOCALES.de)

describe('the name of a setting', () => {
  test('each one that a page can change has one in every language', () => {
    for (const name of Object.keys(SETTINGS_OF_PAGES)) {
      expect([name, isNamed(name)]).toEqual([name, true])
      for (const language of LANGUAGES) expect(settingName(makeTexts(language, LOCALES[language]), name)).not.toBe(name)
    }
  })
  test('has what stands behind the dot, and an unknown one stands there as it is', () => {
    expect([settingName(en, 'models.main'), settingName(de, 'models.judge')]).toEqual(['Model “main”', 'Modell „judge“'])
    expect([settingName(en, 'colours.main'), settingName(en, 'constructor'), settingName(en, 'x\u202Ey')]).toEqual(['colours.main', 'constructor', 'x[U+202E]y'])
  })
})

describe('a value', () => {
  test('in one line, in the language of the person', () => {
    expect([shortValue(en, 'a', 12345), shortValue(de, 'a', 12345), shortValue(en, 'a', null), shortValue(en, 'a', undefined), shortValue(en, 'a', false), shortValue(en, 'a', 'x\u200By')]).toEqual(['12,345', '12.345', 'Nothing', 'Nothing', 'false', 'x[U+200B]y'])
    expect([shortValue(en, 'pageOwners', []), shortValue(en, 'pageOwners', ['a', 'b']), shortValue(de, 'pageOwners', ['1', '2', '3', '4', '5', '6'])]).toEqual(['An empty list', 'a, b', '6 Einträge'])
    expect(shortValue(en, 'models.main', { model: 'large', connection: 'house', prices: {} })).toBe('large, over the connection house')
    // only its JSON says these
    for (const value of [{ places: {} }, [{ name: 'x' }]]) expect(shortValue(en, 'content', value)).toBeNull()
    expect(shortValue(en, 'models.main', { model: 1 })).toBeNull()
  })
  test('what went out of a list and what came in', () => {
    expect(listChanges({ before: ['a', 'b'], after: ['b', 'c'] })).toEqual({ added: ['c'], removed: ['a'] })
    for (const sides of [{ before: ['a', 'b'], after: ['b', 'a'] }, { after: ['a'] }, { before: 1, after: ['a'] }, { before: [{}], after: ['a'] }]) expect(listChanges(sides)).toBeNull()
  })
  test('what a person writes: a number is a whole one, everything else is JSON, and the page says what is wrong', () => {
    expect(['45', ' 7 ', '0'].map((text) => readValue(en, text, true))).toEqual([45, 7, 0].map((value) => ({ ok: true, value })))
    for (const text of ['1.5', '-1', '1e3', '0x10', 'x', '１２', '9999999999']) expect([text, readValue(en, text, true)]).toEqual([text, { ok: false, problem: 'Write a whole number.' }])
    for (const isNumber of [true, false]) expect(readValue(en, ' \n', isNumber)).toEqual({ ok: false, problem: 'Write a value first.' })
    expect(readValue(en, 'null', false)).toEqual({ ok: false, problem: 'Write a value first.' })
    expect(readValue(en, writtenValue({ a: ['ü🗓️'] }), false)).toEqual({ ok: true, value: { a: ['ü🗓️'] } })
    expect(readValue(en, '{"a": }', false)).toMatchObject({ ok: false, problem: expect.stringMatching(/^This is not JSON\./) })
  })
})
