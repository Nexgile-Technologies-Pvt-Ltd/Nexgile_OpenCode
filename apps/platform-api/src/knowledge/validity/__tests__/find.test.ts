/** TRC-4: the days a text says it holds from and until, in English, German and Chinese. */
import { describe, expect, test } from 'bun:test'
import { findDays, findDaysOfPassage, readDay } from '../find.ts'

const inText = (text: string) => {
  const found = findDays('Rules.pdf', text)
  return found && [found.from, found.to]
}

describe('readDay', () => {
  test.each([
    ['2027-07-01', '2027-07-01'],
    ['2027/07/01', '2027-07-01'],
    ['1 July 2027', '2027-07-01'],
    ['1st of July 2027', '2027-07-01'],
    ['July 1st, 2027', '2027-07-01'],
    ['Jul 1, 2027', '2027-07-01'],
    ['1. Juli 2027', '2027-07-01'],
    ['01.07.2027', '2027-07-01'],
    ['1.7.27', '2027-07-01'],
    ['3. März 2028', '2028-03-03'],
    ['2 August 2027', '2027-08-02'],
    ['31/12/2027', '2027-12-31'],
    ['12/31/2027', '2027-12-31'],
    ['05/05/2027', '2027-05-05'],
    // a leap day is one only in a leap year
    ['29 February 2028', '2028-02-29'],
    ['29 February 2027', null],
    ['29.02.2100', null],
    ['31 June 2027', null],
    // the third of April, or the fourth of March
    ['03/04/2027', null],
    ['1 July 1827', null],
  ])('%s', (text, day) => {
    expect(readDay(text, 'from')).toBe(day)
    expect(readDay(text, 'to')).toBe(day)
  })

  test('a month without a day is its first or its last day', () => {
    expect(readDay('July 2027', 'from')).toBe('2027-07-01')
    expect(readDay('February 2028', 'to')).toBe('2028-02-29')
    expect(readDay('Februar 2027', 'to')).toBe('2027-02-28')
  })
})

describe('findDays: the first page of a file', () => {
  test.each([
    ['Valid from 1 July 2027', '2027-07-01', null],
    ['**Valid from:** 2027-07-01', '2027-07-01', null],
    ['Effective date: July 1, 2027', '2027-07-01', null],
    ['This policy is effective as of 1 July 2027.', '2027-07-01', null],
    ['These terms come into force on 1 July 2027 for all customers.', '2027-07-01', null],
    ['The new rates apply with effect from 1st July 2027.', '2027-07-01', null],
    ['Gültig ab 01.07.2027', '2027-07-01', null],
    ['Diese Richtlinie tritt am 1. Juli 2027 in Kraft.', '2027-07-01', null],
    ['Mit Wirkung vom 1. Juli 2027 gilt Folgendes', '2027-07-01', null],
    ['Valid until 30 June 2027', null, '2027-06-30'],
    ['Expiry date: 2027-06-30', null, '2027-06-30'],
    ['Diese Fassung gilt noch bis zum 30. Juni 2027.', null, '2027-06-30'],
    ['Sie tritt mit Ablauf des 30. Juni 2027 außer Kraft.', null, '2027-06-30'],
    // out of force on 1 July: the last day is the one before
    ['Diese Richtlinie tritt am 1. Juli 2027 außer Kraft.', null, '2027-06-30'],
    ['Valid from 1 January 2027 to 31 December 2027', '2027-01-01', '2027-12-31'],
    ['Validity: 01.01.2027 – 31.12.2027', '2027-01-01', '2027-12-31'],
    ['Gültig vom 1. Januar 2027 bis zum 31. Dezember 2027', '2027-01-01', '2027-12-31'],
    ['Valid from 1 January 2027.\n\nIt is valid until 31 December 2027.', '2027-01-01', '2027-12-31'],
    ['| Document | Valid from | Valid until |\n|---|---|---|\n| Refunds | 2027-01-01 | 2027-12-31 |', '2027-01-01', '2027-12-31'],
    ['| Valid from | 2027-01-01 |\n|---|---|\n| Owner | Finance |\n| Version | 3 |', '2027-01-01', null],
    ['Valid from July 2027', '2027-07-01', null],
  ])('%s', (text, from, to) => {
    expect(inText(text)).toEqual([from, to])
  })

  test.each([
    'Refunds are paid within 5 days.',
    // a day without words for it
    'Printed on 1 July 2027. Version of 3 May 2027.',
    // from when what is not said
    'We moved to Berlin from 1 July 2027.',
    'This version is not valid until 1 July 2027.',
    'Diese Preise sind nicht mehr gültig ab 1. Juli 2027.',
    // a list of rates says nothing of the file
    'Rate A: valid from 1 July 2027. Rate B: valid from 1 August 2027.',
    '| Rate | Valid from |\n|---|---|\n| 5 | 2026-01-01 |\n| 2 | 2027-07-01 |',
    'Valid from 03/04/2027',
    // its end is before its start
    'Valid from 1 July 2027, valid until 1 June 2027.',
    'Valid from 31 June 2027',
    '',
  ])('nothing: %s', (text) => {
    expect(inText(text)).toBeNull()
  })

  test('keeps the words that say it, without the marks around them, and at most 200 characters', () => {
    expect(findDays('a.md', '# Refunds\n\n**Valid from:** 1 July 2027 until 31 December 2027.')?.words).toBe('Valid from: 1 July 2027 until 31 December 2027')
    expect(findDays('a.md', 'Valid from 1 January 2027.\n\nIt is valid until 31 December 2027.')?.words).toBe('Valid from 1 January 2027 … valid until 31 December 2027')
  })

  test("reads the file's name when the text names nothing", () => {
    expect(findDays('Price_list_valid_from_2027-07-01.pdf', 'Prices')).toEqual({ from: '2027-07-01', to: null, words: 'valid from 2027-07-01' })
    expect(findDays('Preisliste gueltig bis 30.06.2027.docx', 'Preise')?.to).toBe('2027-06-30')
    expect(findDays('valid from 2027-07-01.pdf', 'Valid from 1 August 2027')?.from).toBe('2027-08-01')
    // several in the text: the name does not decide between them
    expect(findDays('valid from 2027-07-01.pdf', 'Valid from 1 August 2027. Valid from 1 May 2027.')).toBeNull()
  })

  test('a long text is read in a moment', () => {
    const started = performance.now()
    findDays('a.md', 'valid from the '.repeat(2_000) + '1 '.repeat(5_000))
    expect(performance.now() - started).toBeLessThan(1_000)
  })
})

describe('findDaysOfPassage: the words a requirement quotes', () => {
  test.each([
    ['From 1 July 2027 refunds are paid within 2 days.', '2027-07-01', null],
    ['Until 30 June 2027 refunds are paid within 5 days.', null, '2027-06-30'],
    ['Ab dem 1. Juli 2027 beträgt die Frist 2 Tage.', '2027-07-01', null],
    ['Die Frist von 5 Tagen gilt bis 30.06.2027.', null, '2027-06-30'],
    ['Between January and June, from 1 January 2027 to 30 June 2027, 5 days are allowed.', '2027-01-01', '2027-06-30'],
    ['Die Übergangsregel läuft am 30. Juni 2027 aus.', null, '2027-06-30'],
  ])('%s', (quote, from, to) => {
    const found = findDaysOfPassage(quote)
    expect(found && [found.from, found.to]).toEqual([from, to])
  })

  test('nothing where no day stands, or two that begin', () => {
    expect(findDaysOfPassage('Refunds are paid within 5 days from the day of the return.')).toBeNull()
    expect(findDaysOfPassage('5 days from 1 January 2027, 2 days from 1 July 2027')).toBeNull()
  })
})

describe('in Chinese', () => {
  test.each([
    ['2027年7月1日', '2027-07-01', '2027-07-01'],
    ['2027 年 7 月 1 號', '2027-07-01', '2027-07-01'],
    ['2027.7.1', '2027-07-01', '2027-07-01'],
    ['2028年2月', '2028-02-01', '2028-02-29'],
    ['2027年2月29日', null, null],
  ])('readDay %s', (text, from, to) => expect([readDay(text, 'from'), readDay(text, 'to')]).toEqual([from, to]))

  test.each([
    ['本规则自2027年7月1日起施行。', '2027-07-01', null],
    ['本办法自 2027 年 7 月 1 日起生效，原办法同时废止。', '2027-07-01', null],
    ['生效日期：2027-07-01', '2027-07-01', null],
    ['**实施日期**：2027年7月1日', '2027-07-01', null],
    ['有效期至 2027 年 6 月 30 日', null, '2027-06-30'],
    ['有效期：至2027-06-30', null, '2027-06-30'],
    ['失效日期: 2027/06/30', null, '2027-06-30'],
    // out of force from 1 July: the last day is the one before
    ['本规则自2027年7月1日起废止。', null, '2027-06-30'],
    ['有效期：2027年1月1日至2027年12月31日', '2027-01-01', '2027-12-31'],
    ['本协议有效期自2027年1月1日起至2027年12月31日止。', '2027-01-01', '2027-12-31'],
    ['有效期限：2027.1.1—2027.12.31', '2027-01-01', '2027-12-31'],
    ['| 文件 | 生效日期 | 失效日期 |\n|---|---|---|\n| 退货规则 | 2027-01-01 | 2027-12-31 |', '2027-01-01', '2027-12-31'],
    ['本標準自2027年7月起實施', '2027-07-01', null],
  ])('%s', (text, from, to) => expect(inText(text)).toEqual([from, to]))

  test.each([
    '2027年7月1日的会议记录',
    '活动时间：2027年7月1日至2027年7月31日',
    '优惠券有效期为 30 天。',
    '本规则尚未生效，2027年7月1日再讨论。',
    '有效期：2027年1月1日至2027年6月30日。另一批有效期：2027年7月1日至2027年12月31日',
  ])('says nothing: %s', (text) => expect(inText(text)).toBeNull())

  test('a passage that a person picked needs fewer words, and a name says it too', () => {
    expect(findDaysOfPassage('从2027年7月1日到2027年12月31日，运费为 8 元。')).toMatchObject({ from: '2027-07-01', to: '2027-12-31' })
    expect(findDays('运费表 2027年7月1日起执行.xlsx', '运费')).toMatchObject({ from: '2027-07-01', words: '2027年7月1日起执行' })
    expect(findDays('运费表 2027年7月1日.xlsx', '运费')).toBeNull()
  })
})
