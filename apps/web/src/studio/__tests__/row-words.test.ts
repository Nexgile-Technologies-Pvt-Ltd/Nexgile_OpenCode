/** The words for what decided in a table: its rows, and since STP-2 the variant that held for the case. */
import { expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json'
import { createInstance } from 'i18next'
import { decidedBy, ruleWords } from '../row-words'

const i18n = createInstance()
await i18n.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, interpolation: { escapeValue: false } })
const t = i18n.t

test('behind a decision stand its rows, and the variant when one held', () => {
  expect(decidedBy(t, { row: 'small' })).toBe(' (row “small”)')
  expect(decidedBy(t, { row: 'small', variant: 'Austria' })).toBe(' (variant “Austria”, row “small”)')
  expect(decidedBy(t, { row: null, rows: ['a', 'b'], variant: 'Austria' })).toBe(' (variant “Austria”, rows “a” and “b”)')
  expect(decidedBy(t, { row: null, variant: 'Austria' })).toBe(' (variant “Austria”)')
  // the basis is the table that everybody knows
  expect(decidedBy(t, { row: 'small', variant: null })).toBe(' (row “small”)')
  expect(decidedBy(t, { row: null, rows: [] })).toBe('')
})

test('a try says which variant held, by its title, or that the basis counted', () => {
  const titleOf = (id: string) => ({ austria: 'Austria' })[id] ?? id
  expect(ruleWords(t, 'Refund', { by: 'table', row: 'small', variant: 'austria' }, titleOf)).toBe('The rule “Refund” decided, by its row “small”. Its variant “Austria” holds here.')
  expect(ruleWords(t, 'Refund', { by: 'table', row: 'otherwise', variant: null }, titleOf)).toBe('The rule “Refund” decided. No row of its table fits, so the last line counts. No variant holds here, so the basis counts.')
  expect(ruleWords(t, 'Refund', { by: 'table', row: null, rows: { first: ['a'], count: 1 }, variant: 'gone' }, titleOf)).toBe('The rule “Refund” decided, by one row: “a”. Its variant “gone” holds here.')
  expect(ruleWords(t, 'Refund', { by: 'table', row: 'small' })).toBe('The rule “Refund” decided, by its row “small”.')
  expect(ruleWords(t, 'Refund', { by: 'person', row: null })).not.toContain('variant')
})
