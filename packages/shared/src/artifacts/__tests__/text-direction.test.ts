import { describe, expect, it } from 'bun:test'
import { textDirection } from '../text-direction'

describe('textDirection', () => {
  it('reads Arabic, Hebrew and Persian documents as right to left', () => {
    expect(textDirection('# ترحيب\n\nأهلاً بك في مدرسة النور للغات.')).toBe('rtl')
    expect(textDirection('שלום, השיעורים מתחילים ביום שלישי.')).toBe('rtl')
    expect(textDirection('کلاس‌ها از روز سه‌شنبه شروع می‌شوند.')).toBe('rtl')
  })

  it('reads English and other left-to-right scripts as left to right', () => {
    expect(textDirection('# Launch plan\n\nWe ship on Friday.')).toBe('ltr')
    expect(textDirection('Привет, мир')).toBe('ltr')
    expect(textDirection('')).toBe('ltr')
  })

  it('goes by the prose: code, links and tags do not count', () => {
    const arabicWithCode = 'شرح الأمر التالي بالتفصيل للطلاب الجدد.\n\n```python\nfor order in orders:\n    print(order.amount, order.date, order.customer_name)\n```\n\n[الرابط](https://example.com/a/very/long/english/path/name)'
    expect(textDirection(arabicWithCode)).toBe('rtl')
    expect(textDirection('A note on the word مرحبا in our English guide to greetings.')).toBe('ltr')
    expect(textDirection('<span title="عنوان طويل جدا هنا">Hello there, this is English.</span>')).toBe('ltr')
  })
})
