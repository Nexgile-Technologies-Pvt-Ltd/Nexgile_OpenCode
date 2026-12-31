/** EVR-5: the languages of the app as the options of a select, each one in its own words: whoever reads only that one finds it on a page in any other. */
import { APP_LANGUAGE_CODES, APP_LANGUAGES, type AppLanguage } from '@nexgile/shared/i18n/app-languages'

export const nativeName = (code: AppLanguage): string => (code === 'en' ? 'English' : APP_LANGUAGES[code].nativeName)

export function LanguageOptions() {
  return APP_LANGUAGE_CODES.map((code) => <option key={code} value={code} lang={code}>{nativeName(code)}</option>)
}
