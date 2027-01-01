/**
 * Canonical locale registry — single source of truth for the app's languages.
 *
 * What is here is in the first script of every app, so it is English only. The
 * other languages (`app-languages.ts`) come in parts, for whoever reads them:
 * `apps/web/build/languages.ts` and docs/translations.md. A saved language that
 * the registry does not have (a `uiLanguage` or `i18nextLng` from before) is
 * ignored and the app shows English.
 */

import type { Locale } from "date-fns";

// ─── Translation resources ───────────────────────────────────────────────────
import enMessages from "./locales/en.json";

// ─── date-fns locales ────────────────────────────────────────────────────────
import { enUS } from "date-fns/locale/en-US";

// ─── Registry ────────────────────────────────────────────────────────────────

interface LocaleEntry {
  nativeName: string;
  messages: Record<string, string>;
  dateLocale: Locale;
}

export const LOCALE_REGISTRY = {
  en: { nativeName: "English", messages: enMessages, dateLocale: enUS },
} satisfies Record<string, LocaleEntry>;

export type LanguageCode = keyof typeof LOCALE_REGISTRY;
