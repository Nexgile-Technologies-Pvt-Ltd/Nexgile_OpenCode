/**
 * `<html lang>` follows the app's language (WEB-12 step 9): set from `i18n.resolvedLanguage` when the app starts and
 * again on every `languageChanged`, so a screen reader reads the page in the language it is written in. English when
 * i18next resolved none.
 */
import type { i18n as I18n } from 'i18next'

export function installHtmlLang(i18n: Pick<I18n, 'resolvedLanguage' | 'language' | 'on' | 'off'>, root: { lang: string } = document.documentElement): () => void {
  const apply = () => {
    root.lang = i18n.resolvedLanguage || i18n.language || 'en'
  }
  apply()
  i18n.on('languageChanged', apply)
  return () => i18n.off('languageChanged', apply)
}
