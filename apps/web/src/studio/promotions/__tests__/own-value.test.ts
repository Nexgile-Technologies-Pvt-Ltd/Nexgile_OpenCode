import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { ownIn, ownText } from '../own-value'

setupI18n()

describe('the value of its own that a step has', () => {
  test('a number stays a number, with a point or with a comma', () => {
    const typed = ['2.5', '2,5', ' 1500 ', '1,500.25', '1.500,25', '-3', '0', '٤']
    expect(typed.map((one) => ownIn(1, one))).toEqual([2.5, 2.5, 1500, 1500.25, 1500.25, -3, 0, 4].map((value) => ({ value })))
  })
  test('1.500 is not taken for one and a half without a word', () => {
    expect(ownIn(1000, '1.500')).toEqual({ fault: { key: 'common.number.twoWays', values: { typed: '1.500', large: '1500', small: '1.5' } } })
    expect(ownIn(1000, '1,500')).toEqual({ fault: { key: 'common.number.twoWays', values: { typed: '1,500', large: '1500', small: '1,5' } } })
  })
  test('what is no number says so', () => {
    for (const typed of ['', '  ', 'five', '1e3', '1,2,3']) expect(ownIn(1, typed)).toEqual({ fault: { key: 'studio.ways.edit.number' } })
  })
  test('a text stays a text, and yes or no stays that', () => {
    expect([ownIn('1.500', '1.500'), ownIn('a', ''), ownIn(null, '2,5'), ownIn(true, 'false'), ownIn(false, 'true')]).toEqual([{ value: '1.500' }, { value: '' }, { value: '2,5' }, { value: false }, { value: true }])
  })
  describe('the field as it opens', () => {
    /** The app adds its languages while it runs (`app-strings.ts`). Here they are let in for this test alone. */
    const known = i18n.services.languageUtils as unknown as { supportedLngs: unknown }
    const before = known.supportedLngs
    beforeAll(() => { known.supportedLngs = false })
    afterEach(async () => {
      await i18n.changeLanguage('en')
      for (const language of ['de', 'fr', 'ar']) i18n.removeResourceBundle(language, 'translation')
      known.supportedLngs = before
    })
    test('is read as the same value again, in each language', async () => {
      expect([ownText(1.125), ownText(1000), ownText(null), ownText(true), ownText('1.125')]).toEqual(['1.1250', '1000', '', 'true', '1.125'])
      for (const language of ['en', 'de', 'fr', 'ar']) {
        if (language !== 'en') i18n.addResourceBundle(language, 'translation', { made: 'up' })
        await i18n.changeLanguage(language)
        for (const value of [0, 0.5, 1.125, -2.75, 1000, 123456.789]) expect([language, ownIn(value, ownText(value))]).toEqual([language, { value }])
      }
      await i18n.changeLanguage('de')
      expect(ownText(2.5)).toBe('2,5')
    })
  })
})
