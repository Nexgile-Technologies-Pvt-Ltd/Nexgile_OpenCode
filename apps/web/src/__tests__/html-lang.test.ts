/** WEB-12 step 9: `<html lang>` is the app's language at start and after every change of language. */
import { describe, expect, it } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import { installHtmlLang } from '../html-lang'

/** An i18next stand-in whose resolved language the test changes. */
function fakeI18n(resolved: string | undefined) {
  const listeners = new Set<() => void>()
  return {
    resolvedLanguage: resolved,
    language: resolved ?? '',
    on: (_event: string, listener: () => void) => void listeners.add(listener),
    off: (_event: string, listener: () => void) => void listeners.delete(listener),
    change(language: string) {
      this.resolvedLanguage = language
      this.language = language
      for (const listener of listeners) listener()
    },
    listeners,
  }
}

describe('installHtmlLang', () => {
  it('sets lang from the resolved language at start and on every change, until removed', () => {
    const i18n = fakeI18n('en')
    const root = { lang: '' }
    const remove = installHtmlLang(i18n as never, root)
    expect(root.lang).toBe('en')
    i18n.change('de')
    expect(root.lang).toBe('de')
    remove()
    expect(i18n.listeners.size).toBe(0)
    i18n.change('fr')
    expect(root.lang).toBe('de')
  })

  it('reads English when i18next resolved nothing', () => {
    const root = { lang: 'zz' }
    installHtmlLang(fakeI18n(undefined) as never, root)
    expect(root.lang).toBe('en')
  })

  it('with the app’s i18next: English, also after a change to a language it has no words for', async () => {
    const i18n = setupI18n()
    const root = { lang: '' }
    const remove = installHtmlLang(i18n, root)
    expect(root.lang).toBe('en')
    const before = i18n.language
    await i18n.changeLanguage('xx')
    expect(root.lang).toBe('en')
    remove()
    await i18n.changeLanguage(before)
  })
})
