/** Every language at once, for tests. The Console itself must not take this: a start would load what nobody reads. */
import { type Language, learn, type Locale } from './index.ts'
import de from './locales/de.json'
import en from './locales/en.json'

export * from './index.ts'
export const LOCALES: Readonly<Record<Language, Locale>> = { en, de }
for (const [language, locale] of Object.entries(LOCALES)) learn(language as Language, locale)
