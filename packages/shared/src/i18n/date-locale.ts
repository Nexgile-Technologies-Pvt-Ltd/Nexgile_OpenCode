import { enUS } from "date-fns/locale/en-US";
import type { Locale } from "date-fns";
import { LOCALE_REGISTRY, type LanguageCode } from "./registry";

/** EVR-5: the locales of the languages that were loaded (`date-locales.ts`). */
const loaded = new Map<string, Locale>();
export const keepDateLocale = (lang: string, locale: Locale): void => void loaded.set(lang, locale);

/** Get the date-fns Locale matching the current i18n language code. English for a language that is not loaded. */
export function getDateLocale(lang: string): Locale {
  return loaded.get(lang) ?? LOCALE_REGISTRY[lang as LanguageCode]?.dateLocale ?? enUS;
}
