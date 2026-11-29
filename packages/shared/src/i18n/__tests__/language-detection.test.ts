/**
 * FND-08 step 7: in a browser (the web app, the desktop renderer), language
 * detection reads `localStorage` (`i18nextLng`) and then `navigator`. While
 * only English exists, every browser language and every saved language of a
 * removed locale resolve to English, as registry.ts promises.
 *
 * Each case builds its own i18next instance with the app's options
 * (`i18nInitOptions`), so the shared instance is never touched.
 */
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import i18next, { type i18n as I18n } from "i18next";
import { i18nInitOptions } from "../setupI18n";
import { SUPPORTED_LANGUAGE_CODES } from "../languages";

class MemoryStorage {
  private items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, String(value));
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
  clear(): void {
    this.items.clear();
  }
}

const storage = new MemoryStorage();
const g = globalThis as Record<string, unknown>;
const hadWindow = Object.hasOwn(g, "window");
const originalWindow = g.window;
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");

let LanguageDetector: new (services?: unknown, options?: unknown) => { detect(): string | null };

function setBrowserLanguages(languages: string[]): void {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { language: languages[0], languages },
  });
}

/** A fresh instance, as the renderer's `setupI18n([LanguageDetector, ...])` builds one. */
function browserInstance(): I18n {
  const instance = i18next.createInstance();
  instance.use(LanguageDetector as never).init(i18nInitOptions());
  return instance;
}

beforeAll(async () => {
  // The detector reads `window.localStorage`; install it before the detector first looks.
  g.window = { localStorage: storage };
  LanguageDetector = (await import("i18next-browser-languagedetector")).default as never;
});

afterAll(() => {
  if (hadWindow) g.window = originalWindow;
  else delete g.window;
  if (originalNavigator) Object.defineProperty(globalThis, "navigator", originalNavigator);
});

describe("browser language detection while only English exists", () => {
  it("only English is supported", () => {
    expect([...SUPPORTED_LANGUAGE_CODES]).toEqual(["en"]);
  });

  it("looks in localStorage first, then at the browser's languages", () => {
    const detection = (i18nInitOptions() as { detection: unknown }).detection;
    setBrowserLanguages(["de-DE", "de"]);
    storage.clear();
    expect(new LanguageDetector(undefined, detection).detect()).toBe("de-DE");
    storage.setItem("i18nextLng", "ja");
    expect(new LanguageDetector(undefined, detection).detect()).toBe("ja");
  });

  it("resolves a de-DE browser with nothing saved to English, and saves en", () => {
    storage.clear();
    setBrowserLanguages(["de-DE", "de"]);
    const i18n = browserInstance();
    expect(i18n.resolvedLanguage).toBe("en");
    expect(i18n.t("common.cancel")).toBe("Cancel");
    expect(storage.getItem("i18nextLng")).toBe("en");
  });

  it("falls back to English for a saved language whose locale was removed", () => {
    for (const removed of ["de", "es", "hu", "ja", "pl", "zh-Hans"]) {
      storage.clear();
      storage.setItem("i18nextLng", removed);
      setBrowserLanguages(["de-DE"]);
      const i18n = browserInstance();
      expect(i18n.resolvedLanguage).toBe("en");
      expect(i18n.t("common.cancel")).toBe("Cancel");
      // The startup cache replaces the removed language with English.
      expect(storage.getItem("i18nextLng")).toBe("en");
    }
  });

  it("prefers the saved language over the browser's, and reads regional English as English", () => {
    storage.clear();
    storage.setItem("i18nextLng", "en-GB");
    setBrowserLanguages(["ja-JP"]);
    expect(browserInstance().resolvedLanguage).toBe("en");
  });

  it("survives a garbled saved value, a script-like value and an empty browser language list", () => {
    for (const saved of ["", "<script>alert(1)</script>", "x".repeat(500), "ar-EG", "he"]) {
      storage.clear();
      if (saved) storage.setItem("i18nextLng", saved);
      setBrowserLanguages([]);
      const i18n = browserInstance();
      expect(i18n.resolvedLanguage).toBe("en");
      expect(i18n.t("common.cancel")).toBe("Cancel");
    }
  });
});
