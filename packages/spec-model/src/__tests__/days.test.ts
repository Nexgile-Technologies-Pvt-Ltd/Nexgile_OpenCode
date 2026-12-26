import { describe, expect, test } from 'bun:test'
import { daysIn, onlyDayIn } from '../days.ts'

const sure = (text: string) => daysIn(text).map((d) => `${d.day}${d.isSure ? '' : '?'}`)

describe('the days a text names (SCP-2)', () => {
  test('in the five writing languages, with the short forms of the months', () => {
    for (const text of [
      'The Supplier shall deliver the report by 31 March 2027.',
      'no later than the 31st of March, 2027',
      'by March 31, 2027',
      'by Mar. 31st 2027',
      'bis zum 31. März 2027',
      'spätestens am 31.03.2027',
      'au plus tard le 31 mars 2027',
      'a más tardar el 31 de marzo de 2027',
      'até 31 de março de 2027',
      '2027-03-31',
      '| 4.2 | Report | 31/03/2027 |',
      '31-3-2027',
    ]) {
      expect({ text, days: sure(text) }).toEqual({ text, days: ['2027-03-31'] })
    }
    expect(sure('le 1er février 2028')).toEqual(['2028-02-01'])
    expect(sure('3 May 2027')).toEqual(['2027-05-03'])
  })

  test('in Chinese, without a space around it, and with the year first (#1117)', () => {
    for (const text of ['乙方应当在2027年3月31日前交付。', '于 2027 年 3 月 31 日 前', '截止2027年03月31号', '2027/3/31 前交付', '截止日期：2027.3.31', '截止2027-3-31。']) expect({ text, days: sure(text) }).toEqual({ text, days: ['2027-03-31'] })
    for (const text of ['2027年3月底前', '每月 5 日前', '30 日内', '2027年2月31日', '12027年3月31日', '2027.3.31.4']) expect({ text, days: sure(text) }).toEqual({ text, days: [] })
  })

  test('a day that can mean two is both, and neither is sure', () => {
    expect(sure('by 03/04/2027')).toEqual(['2027-04-03?', '2027-03-04?'])
    expect(sure('by 03.04.2027')).toEqual(['2027-04-03'])
    expect(sure('by 04/04/2027')).toEqual(['2027-04-04'])
    expect(sure('by 3/31/2027')).toEqual(['2027-03-31'])
    // the same day said again without doubt
    expect(sure('03/04/2027 (3 April 2027)')).toEqual(['2027-04-03', '2027-03-04?'])
  })

  test('what is no day names none: a period, a month alone, a number, a day that no month has', () => {
    for (const text of ['within 30 days after the signature', 'in March 2027', 'by the end of Q1 2027', 'clause 3.4.2027a', 'version 1.2.3', '31 February 2027', '2027-13-01', '30/30/2027', '12 months of 2027', '']) {
      expect({ text, days: sure(text) }).toEqual({ text, days: [] })
    }
  })

  test('the one day of a sentence, or none when it names several or leaves a doubt', () => {
    expect(onlyDayIn('Delivery by 31 March 2027, as agreed on 31.03.2027')).toBe('2027-03-31')
    expect(onlyDayIn('between 1 March 2027 and 31 March 2027')).toBeNull()
    expect(onlyDayIn('by 03/04/2027')).toBeNull()
    expect(onlyDayIn('soon')).toBeNull()
  })
})
