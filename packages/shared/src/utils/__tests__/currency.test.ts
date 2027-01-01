import { describe, expect, test } from 'bun:test'
import { currencyCode, currencyFormatCode, currencyOfFormatCode, currencyPrefix, formatMoney, parseMoney, parseTypedNumber } from '../currency.ts'

describe('amounts of money', () => {
  test('a currency by its code or sign, US dollars without one', () => {
    expect(['EUR', 'eur', ' € ', '£', '¥', '₹'].map(currencyCode)).toEqual(['EUR', 'EUR', 'EUR', 'GBP', 'JPY', 'INR'])
    expect([undefined, null, '', 'euros', 7, '<b>'].map(currencyCode)).toEqual(Array(6).fill('USD'))
  })

  test('shown in its own sign and with its own cents', () => {
    expect(formatMoney(1234.5, 'EUR', { locale: 'en-US' })).toBe('€1,234.50')
    expect(formatMoney(1234.5, undefined, { locale: 'en-US', whole: true })).toBe('$1,235')
    expect(formatMoney(-1200, 'JPY', { locale: 'en-US' })).toBe('-¥1,200')
    expect(currencyPrefix('GBP') + '5').toBe('£5')
    expect(currencyPrefix('CHF') + '5').toBe('CHF 5')
  })

  test('typed with the sign or the code before or after it, and with a decimal comma', () => {
    const typed = (text: string) => { const money = parseMoney(text); return money && [money.value, money.currency] }
    expect(typed('$1,234.50')).toEqual([1234.5, 'USD'])
    expect(typed('€12.50')).toEqual([12.5, 'EUR'])
    expect(typed('€12,50')).toEqual([12.5, 'EUR'])
    expect(typed('1.234,50 €')).toEqual([1234.5, 'EUR'])
    expect(typed('-£3')).toEqual([-3, 'GBP'])
    expect(typed('£-3')).toEqual([-3, 'GBP'])
    expect(typed('CHF 1,200')).toEqual([1200, 'CHF'])
    expect(typed('.5 €')).toEqual([0.5, 'EUR'])
    for (const text of ['ICE 501', 'TOP 10', '€', '€1,2,3', '12.50', 'EURO 5', '€ five', '€1.2.3']) expect({ text, money: parseMoney(text) }).toEqual({ text, money: undefined })
  })

  test('a comma before three digits stands between thousands', () => {
    expect(['1,234', '1.234', '1,23', '1.234.567,8', '12,3456', '', '.', '1234.5'].map(parseTypedNumber)).toEqual([1234, 1.234, 1.23, 1234567.8, undefined, undefined, undefined, 1234.5])
  })

  test('the number format of a spreadsheet file, there and back', () => {
    expect(currencyFormatCode('EUR')).toBe('"€"#,##0.00')
    expect(currencyFormatCode('JPY')).toBe('"¥"#,##0')
    expect(currencyFormatCode('CHF', { whole: true })).toBe('"CHF "#,##0')
    // every one that there is: Canadian dollars are no US dollars, and yuan no yen
    for (const code of Intl.supportedValuesOf('currency')) expect(currencyOfFormatCode(currencyFormatCode(code))).toBe(code)
    expect(currencyOfFormatCode('#,##0.00\\ [$€-407]')).toBe('EUR')
    expect(currencyOfFormatCode('[$CHF] #,##0.00')).toBe('CHF')
    expect(currencyOfFormatCode('_($* #,##0.00_)')).toBe('USD')
    // As Excel writes them: by the country where several have one sign
    const written = { '[$$-409]#,##0.00': 'USD', '[$$-1009]#,##0.00': 'CAD', '[$$-C09]#,##0.00': 'AUD', '[$¥-804]#,##0.00': 'CNY', '[$¥-411]#,##0': 'JPY', '[$R$-416] #,##0.00': 'BRL', '#,##0.00\\ [$zł-415]': 'PLN', '#,##0.00\\ [$kr-41D]': 'SEK', '#,##0.00 [$kr.-406]': undefined, '"XY$"0': undefined, '[$constructor-409]0': undefined }
    for (const [code, currency] of Object.entries(written)) expect([code, currencyOfFormatCode(code)]).toEqual([code, currency])
    // Only a language, and plain numbers
    expect(['[$-409]d-mmm-yy;@', '[$-F800]dddd, mmmm dd, yyyy', '#,##0.00', '0.0%'].map(currencyOfFormatCode)).toEqual(Array(4).fill(undefined))
  })
})
