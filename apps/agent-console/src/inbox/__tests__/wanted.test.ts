import { describe, expect, test } from 'bun:test'
import { shownIn, wantedIn, type Written } from '../wanted.ts'

const form = (format: 'decimal' | 'date') => ({ format, currency: null, currencyField: null })
const BEFORE = { input: { amount: '4200.00', rate: 1.125, count: 1500, note: 'as agreed', express: true }, inputFields: { titles: {}, forms: { amount: form('decimal') } } } as unknown as Parameters<typeof shownIn>[0]
const read = (written: Written, language: 'en' | 'de' = 'en') => wantedIn(BEFORE, written, language)
const wanted = (written: Written, language: 'en' | 'de' = 'en') => { const said = read(written, language); return 'wanted' in said ? said.wanted : said }

describe('what somebody would have wanted instead of what an agent asked for', () => {
  test('stands in its fields as it is read again', () => {
    expect(['amount', 'rate', 'count', 'note', 'express'].map((name) => shownIn(BEFORE, name, 'en'))).toEqual(['4200.00', '1.1250', '1500', 'as agreed', true])
    expect(['amount', 'rate', 'count'].map((name) => shownIn(BEFORE, name, 'de'))).toEqual(['4200,00', '1,1250', '1500'])
  })
  test('is nothing when nobody changed a value, or only how it is written', () => {
    expect(wanted({})).toBeNull()
    expect(wanted({ amount: '4,200.00', rate: '1,1250', count: ' 1500 ', note: 'as agreed', express: true })).toBeNull()
  })
  test('a number with a comma or a point is the one that was meant', () => {
    expect(wanted({ amount: '4.100,50', rate: '1,5', count: '900', express: false })).toEqual({ amount: '4100.50', rate: 1.5, count: 900, note: 'as agreed', express: false })
    expect(wanted({ rate: '-2.5' })).toMatchObject({ rate: -2.5 })
  })
  test('`1.000` is never taken for one: it is asked again, and so is what is no number', () => {
    for (const typed of ['1.000', '1,000', '1,250']) for (const name of ['amount', 'rate', 'count']) expect(read({ [name]: typed })).toEqual({ wrong: { name, isUnclear: true } })
    for (const typed of ['', 'less', '1e3']) expect(read({ note: 'x', count: typed })).toEqual({ wrong: { name: 'count', isUnclear: false } })
  })
})
