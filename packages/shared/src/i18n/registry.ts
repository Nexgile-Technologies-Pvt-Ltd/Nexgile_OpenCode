/**
 * Canonical locale registry — single source of truth for the app's languages.
 *
 * What is here is in the first script of every app, so it is English only. The
 * other languages (`app-languages.ts`) come in parts, for whoever reads them:
 * `apps/web/build/languages.ts` and docs/translations.md. A saved language that
 * the registry does not have (a `uiLanguage` or `i18nextLng` from before) is
 * ignored and the app shows English. How dates are written is in
 * `date-locale.ts`, which a page loads when it has a date to write.
 */

// ─── Translation resources ───────────────────────────────────────────────────
import enMessages from "./locales/en.json";

// ─── Registry ────────────────────────────────────────────────────────────────

interface LocaleEntry {
  nativeName: string;
  messages: Record<string, string>;
}

export const LOCALE_REGISTRY = {
  en: { nativeName: "English", messages: enMessages },
} satisfies Record<string, LocaleEntry>;

export type LanguageCode = keyof typeof LOCALE_REGISTRY;
