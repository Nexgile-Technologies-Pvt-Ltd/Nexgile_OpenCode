/** What stands beside an entry of a program: its system and the day, and its kind. */
import { expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { fromProgram, kindText } from '../words.ts'

const [en, de] = [textsOf('en'), textsOf('de')]
const berlin = (at: string, texts = en): string => fromProgram(texts, { source: 'CRM', at }, 'Europe/Berlin')

test('the day is the one of the area, also on the two days on which the clocks change', () => {
  // the clocks go on at 01:00 UTC on 29 March, and back at 01:00 UTC on 25 October
  expect(['2026-03-28T22:59:00Z', '2026-03-28T23:00:00Z', '2026-03-29T21:59:00Z', '2026-03-29T22:00:00Z'].map((at) => berlin(at))).toEqual(['CRM, 28 Mar 2026', 'CRM, 29 Mar 2026', 'CRM, 29 Mar 2026', 'CRM, 30 Mar 2026'])
  expect(['2026-10-24T21:59:00Z', '2026-10-24T22:00:00Z', '2026-10-25T22:59:00Z', '2026-10-25T23:00:00Z'].map((at) => berlin(at))).toEqual(['CRM, 24 Oct 2026', 'CRM, 25 Oct 2026', 'CRM, 25 Oct 2026', 'CRM, 26 Oct 2026'])
  expect(berlin('2026-03-28T23:00:00Z', de)).toBe('CRM, 29.03.2026')
})

test('a usual kind has a word in both languages, and one of the area its own', () => {
  expect([kindText(en, 'agreement'), kindText(de, 'agreement'), kindText(en, 'warranty'), kindText(de, 'Garantie')]).toEqual(['Agreement', 'Vereinbarung', 'warranty', 'Garantie'])
})
