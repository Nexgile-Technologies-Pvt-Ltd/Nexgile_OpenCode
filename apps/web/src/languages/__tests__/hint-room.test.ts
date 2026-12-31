import { afterAll, describe, expect, it } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { hintRoom } from '../hint-room'

setupI18n()
afterAll(() => i18n.changeLanguage('en'))
const show = async (language: string) => { i18n.options.supportedLngs = false; await i18n.changeLanguage(language); i18n.resolvedLanguage = language }

describe('EVR-5: room for the hint of a search field', () => {
  it('leaves the fields of the English pages as they are', async () => {
    await show('en')
    expect(hintRoom('Find by title, or paste an address')).toBeUndefined()
  })
  it('grows with the hint, and counts a sign of Chinese, Japanese and Korean twice', async () => {
    await show('de')
    expect(hintRoom('Nach Titel suchen')).toEqual({ minWidth: 'min(calc(100% - 2rem), 12rem)' })
    expect(hintRoom('タイトル')).toEqual({ minWidth: 'min(calc(100% - 2rem), 7.5rem)' })
    expect(hintRoom('한국어')).toEqual({ minWidth: 'min(calc(100% - 2rem), 6.5rem)' })
  })
})
