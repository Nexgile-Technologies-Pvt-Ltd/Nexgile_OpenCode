import i18n, { type i18n as I18nInstance, type InitOptions } from "i18next";
import { LOCALE_REGISTRY } from "./registry";
import { SUPPORTED_LANGUAGE_CODES } from "./languages";
import { quantityFormatter } from "./quantities";

// i18next's types want each value that a text names, and refuse `t(key, undefined)`. They cannot know ours: keys are
// plain strings here. `lint:i18n:coverage` and the tests look for keys and values that are missing.
declare module "i18next" {
  interface CustomTypeOptions {
    strictInterpolationChecks: false;
  }
}

// Build i18next resources from the locale registry.
const resources = Object.fromEntries(
  Object.entries(LOCALE_REGISTRY).map(([code, entry]) => [
    code,
    { translation: entry.messages },
  ]),
);

/**
 * The options `setupI18n` initialises i18next with. Exported so a separate
 * instance (`i18n.createInstance()`, for a test or a service) behaves exactly
 * like the app's: English fallback, browser detection from `localStorage`
 * then `navigator`, and no HTML escaping (React renders `t()` output as text;
 * text that becomes HTML goes through `tHtml` in `./html.ts`).
 */
export function i18nInitOptions(): InitOptions {
  return {
    resources,
    fallbackLng: "en",
    supportedLngs: [...SUPPORTED_LANGUAGE_CODES],
    // `alwaysFormat` lets `quantityFormatter` write a count with its separators.
    interpolation: { escapeValue: false, alwaysFormat: true },
    initImmediate: false, // synchronous init — resources are bundled inline
    detection: {
      order: ["localStorage", "navigator"],
      caches: ["localStorage"],
      lookupLocalStorage: "i18nextLng",
    },
  } as InitOptions;
}

// Safe as a boolean guard because init is synchronous (initImmediate: false).
// If async init is ever needed, replace with a promise-based singleton.
let initialized = false;

/**
 * Initialize i18next with bundled translations.
 * Call once at app startup. Pass `plugins` to add framework integrations
 * (e.g. initReactI18next for React apps, LanguageDetector for browser apps),
 * and `options` to add to `i18nInitOptions()` (the web app's handling of the
 * strings its build loads later, WEB-12).
 */
export function setupI18n(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  plugins: any[] = [],
  options: InitOptions = {},
): I18nInstance {
  if (initialized) return i18n;

  let instance = i18n.use(quantityFormatter);
  for (const plugin of plugins) {
    instance = instance.use(plugin);
  }

  instance.init({ ...i18nInitOptions(), ...options });

  initialized = true;
  return i18n;
}

export { i18n };
