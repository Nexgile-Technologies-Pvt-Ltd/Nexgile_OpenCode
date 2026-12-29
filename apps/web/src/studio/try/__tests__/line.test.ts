import { expect, test } from 'bun:test'
import { createInstance } from 'i18next'
import en from '@nexgile/shared/i18n/locales/en.json'
import { lineOf } from '../words'

const i18n = createInstance()
await i18n.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false } })

test('a step whose rounds leave nothing says nothing, and not “[{}]”', () => {
  for (const value of [{}, [{}], [{}, {}], [[{}], {}]]) expect(lineOf(i18n.t, { value }, [])).toBe('')
  expect(lineOf(i18n.t, { value: { booked: 'yes' } }, [])).toBe('booked: yes')
  expect(lineOf(i18n.t, { value: [{ booked: 'yes' }, {}] }, [])).not.toBe('')
  expect(lineOf(i18n.t, { value: 'paid' }, [])).toBe('paid')
})
