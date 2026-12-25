import { describe, expect, test } from 'bun:test'
import { languageToWrite } from '../agent-language.ts'

describe('the language an agent writes a document in', () => {
  test('is the document\'s, also one that the writing standard has no words for', () => {
    expect(languageToWrite('# 退款\n\n## Requirements\n\n- 超过 500 元的退款需要主管签字。`OmsOrderServiceImpl.java`\n- 退款在三天内完成。', 'en')).toBe('Chinese')
    expect(languageToWrite('# 返金\n\n注文は500円から送料無料です。返金は三日以内に行います。', 'en')).toBe('Japanese')
    expect(languageToWrite('# Erstattung\n\nDie Erstattung wird innerhalb von drei Tagen gezahlt, und der Kunde bekommt eine Nachricht.', 'en')).toBe('German')
  })
  test('is English where an English document quotes a message of the program', () => {
    expect(languageToWrite('# Coupons\n\n- Claiming a coupon fails with "优惠券不存在" when the coupon does not exist, and the member is told that they can not claim it again.', 'de')).toBe('English')
  })
  test('is the project\'s where the text does not say', () => {
    for (const text of ['', '# 500', 'OK']) expect(languageToWrite(text, 'fr')).toBe('French')
  })
})
