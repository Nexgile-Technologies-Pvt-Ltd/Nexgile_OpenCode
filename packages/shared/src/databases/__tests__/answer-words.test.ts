/** How the numbers of an answer are written, and a value beside the limit that it is held against (USE-6). */
import { describe, expect, test } from 'bun:test'
import { exactInWords, heldInWords, numberInWords } from '../answer-words.ts'

const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, ' ')

describe('a value beside its limit', () => {
  const as = (value: string, limit: string, unit: string | null = '%', language = 'en') => plain(heldInWords(value, limit, unit, language))
  test('is never written as if it were on the other side of it', () => {
    expect(plain(numberInWords('94.996', '%', 'en'))).toBe('95%')
    expect(as('94.996', '95')).toBe('94.996%')
    expect(as('95.004', '95')).toBe('95.004%')
    expect(as('94.999999999999', '95')).toBe('94.999999999999%')
    expect(as('94.6666666667', '95')).toBe('94.67%')
    expect(as('95', '95')).toBe('95%')
    expect(as('95.000', '95')).toBe('95%')
    expect(as('94.996', '94.997')).toBe('94.996%')
    expect(as('0.12345', '0.1232', null)).toBe('0.12345')
    expect(as('0.12345', '0.5', null)).toBe('0.123')
    expect(as('-3.001', '-3', null)).toBe('-3.001')
    expect(as('1234567.891', '1234567.89', null)).toBe('1,234,567.891')
    expect(as('412299.996', '412300', 'EUR')).toBe('€412,299.996')
    expect(as('412299.996', '400000', 'EUR')).toBe('€412,300.00')
    expect(as('1.4', '1', 'JPY')).toBe('¥1.4')
    expect(as('94.996', '95', '%', 'de')).toBe('94,996 %')
    expect(as('12345678901234567', '5', null)).toBe('12,345,678,901,234,567')
  })
  test('the limit has every digit that somebody typed', () => {
    expect(plain(exactInWords('412.125', null, 'de'))).toBe('412,125')
    expect(plain(exactInWords('95.50', '%', 'en'))).toBe('95.5%')
    expect(plain(exactInWords('95.5', 'EUR', 'en'))).toBe('€95.50')
    expect(plain(exactInWords('0.000001', null, 'en'))).toBe('0.000001')
  })
})
