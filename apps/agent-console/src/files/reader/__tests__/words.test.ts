/** How a reader is called, and a score in words. */
import { expect, test } from 'bun:test'
import { textsOf } from '../../../i18n/all.ts'
import { foundIn, percentOf, readerName } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const reader = (more: object) => ({ kind: 'model' as const, name: 'main', title: null, model: 'eye-1', goesTo: null, ...more }) as Parameters<typeof readerName>[1]

test('each kind of reader has a name that says what it is, also one that is gone', () => {
  expect(readerName(en, reader({ kind: 'here', name: 'here' }))).toBe('The own reader on this machine')
  expect(readerName(en, reader({}))).toBe('“main”, a model that sees (eye-1)')
  expect(readerName(en, reader({ model: null }))).toBe('“main”, which is not in the settings any more')
  expect(readerName(de, reader({ kind: 'service', name: 'azure-document-intelligence', title: 'Azure Document Intelligence' }))).toBe('Azure Document Intelligence')
})

test('a share is rounded down, so that one that is wrong is never hidden', () => {
  expect([percentOf('en', 999, 1000), percentOf('en', 7, 7), percentOf('en', 0, 4), percentOf('de', 561, 615)]).toEqual(['99%', '100%', '0%', '91\u00a0%'])
  // 29 of 50 is 0.58, and 0.58 * 100 is a little less than 58
  expect(percentOf('en', 29, 50)).toBe('58%')
})

test('what was found on one page names only what stood there', () => {
  const kinds = [{ kind: 'handwriting' as const, right: 2, all: 3 }, { kind: 'formulas' as const, right: 0, all: 0 }, { kind: 'ticks' as const, right: 1, all: 1 }]
  expect(foundIn(en, { kinds, madeUp: 0 })).toBe('Handwriting 2 of 3, Boxes to tick 1 of 1')
  expect(foundIn(de, { kinds, madeUp: 0 })).toBe('Handschrift 2 von 3, Kästchen zum Ankreuzen 1 von 1')
})
