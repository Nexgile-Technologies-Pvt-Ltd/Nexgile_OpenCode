/** SOU-1: the words of an area of code, and the day a file says it is from. */
import { describe, expect, test } from 'bun:test'
import { AREA_WORDS, areaWords, wordsTogether, writtenDay } from '../source-words.ts'

const words = (name: string, ...paths: string[]) => areaWords({ name, paths: paths.map((path) => ({ path })) })

describe('what an area is about', () => {
  test('the words of its files, the most used first, without those of code', () => {
    expect(words('src/refunds/', 'src/refunds/RefundService.ts', 'src/refunds/refundDeadline.ts', 'src/refunds/index.ts')).toEqual(['refunds', 'deadline'])
    expect(words('app/Http/Controllers/', 'app/Http/Controllers/GiftCardController.php')).toEqual(['gift', 'card'])
  })
  test('each way to write a name', () => {
    expect(words('x', 'src/cust_order-limit.PDFInvoice2.java').toSorted()).toEqual(['cust', 'invoice', 'limit', 'order', 'pdf'])
    expect(words('Rechnungen', 'src/Rechnungsprüfung/Mahnstufe.cs')).toEqual(['mahnstufe', 'rechnungsprüfung', 'rechnungen'])
    expect(words('仕様', 'src/注文管理/index.ts')).toEqual(['注文管理'])
  })
  test('one word for a plural and its word, and none that says nothing', () => {
    expect(words('src/', 'src/index.ts', 'lib/utils/helpers.ts')).toEqual([])
    expect(words('src/', 'src/categories/category.ts', 'src/address/addresses.ts')).toEqual(['categories', 'addresses', 'address'])
  })
  test('no more than the search is asked for', () => {
    const letters = [...'abcdefghijklmnopqrstuvwxyz']
    expect(words('many/', ...letters.flatMap((a) => letters.map((b) => `src/${a}${b}${a}${b}/x.ts`)))).toHaveLength(AREA_WORDS)
  })
  test('two areas that became one have the words of both', () => {
    expect(wordsTogether(['refund', 'deadline'], ['refunds', 'voucher'])).toEqual(['refund', 'deadline', 'voucher'])
    expect(wordsTogether([], ['voucher'])).toEqual(['voucher'])
    expect(wordsTogether()).toEqual([])
  })
})

describe('the day a file says it is from', () => {
  const day = (name: string, begin = '') => writtenDay(name, begin, '2026-12-30')
  test('in its name', () => {
    expect(day('Handbook 2019.pdf')).toBe('2019-01-01')
    expect(day('Handbook_2025-03.docx')).toBe('2025-03-01')
    expect(day('2025_03_14 meeting.vtt')).toBe('2025-03-14')
    expect(day('Protokoll 14.03.2025.docx')).toBe('2025-03-14')
    expect(day('scan-20240229.pdf')).toBe('2024-02-29')
    expect(day('Handbook-2019.pdf')).toBe('2019-01-01')
    expect(day('Handbuch 03.2025.pdf')).toBe('2025-03-01')
    expect(day('handbook_v2_11-2024.pdf')).toBe('2024-11-01')
    expect(day('meeting-10-december-2025.vtt')).toBe('2025-12-10')
    expect(day('Minutes Dec 3, 2026.md')).toBe('2026-12-03')
  })
  test('in its name without a year: the last such day that has been', () => {
    expect(day('meeting-10-december.vtt')).toBe('2026-12-10')
    expect(day('Besprechung 3. März.docx')).toBe('2026-03-03')
    expect(writtenDay('meeting-10-december.vtt', '', '2027-01-04')).toBe('2026-12-10')
    expect(day('Meeting 31 december.vtt')).toBe('2025-12-31')
    expect(day('Top 10 ideas.md')).toBeNull()
    expect(day('Meeting 45 december.md')).toBeNull()
  })
  test('in its first lines, in several languages', () => {
    expect(day('Handbuch.pdf', 'Handbuch\n\nStand: 1. März 2025\n')).toBe('2025-03-01')
    expect(day('Manual.pdf', '# Manual\n\nLast updated: 14 June 2024')).toBe('2024-06-14')
    expect(day('手引き.pdf', '手引き\n発行日：2025年4月1日')).toBe('2025-04-01')
    expect(day('Manual.md', '# Customer service handbook 2019\n\nHello.')).toBe('2019-01-01')
    expect(day('Minutes.md', 'Meeting of 10 December 2026\n\nWe spoke about 2015.')).toBe('2026-12-10')
    expect(day('Protokoll.md', '# Besprechung am 3.12.2026\n')).toBe('2026-12-03')
  })
  test('after the name of who wrote it', () => {
    expect(day('brief.md', '# Invoices\n\nTarn Ltd, finance. Written by Runa Holt, head of finance, 24 November 2026.\n')).toBe('2026-11-24')
    expect(day('Bericht.md', '# Bericht\n\nVerfasst von Runa Holt (24. November 2026)\n')).toBe('2026-11-24')
    expect(day('brief.md', 'Written by the head of finance, who wants 3 things by May.\n')).toBeNull()
  })
  test('none that it does not say', () => {
    expect(day('Handbook.pdf', '# Handbook\n\nWe sold 2015 bags. The limit is 2000 euro.')).toBeNull()
    expect(day('ISO 27001.pdf')).toBeNull()
    expect(day('Order 1234.pdf')).toBeNull()
    expect(day('Plan 2099.pdf')).toBeNull()
    expect(day('v2.2025.1.txt')).toBeNull()
    expect(day('Call 555-2019.txt')).toBeNull()
    expect(day('Contract 17/2019.pdf')).toBeNull()
  })
})
