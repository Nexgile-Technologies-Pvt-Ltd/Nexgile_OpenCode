import i18n from 'i18next'

/**
 * A keyboard shortcut as this computer writes it: `⌘+` on a Mac, `Ctrl++` elsewhere (`Strg++` in German). Tooltips
 * named ⌘ on Windows, where the shortcut is Ctrl (the handlers take either key).
 */
export function isApplePlatform(platform: string | undefined = typeof navigator !== 'undefined' ? navigator.platform : undefined): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform ?? '')
}

/** The Ctrl key as the keyboards of the app's language name it: "Strg" on a German one. */
export function ctrlKeyName(language: string | undefined = i18n.resolvedLanguage): string {
  return /^de\b/i.test(language ?? '') ? 'Strg' : 'Ctrl'
}

export function modShortcut(key: string, platform?: string): string {
  return isApplePlatform(platform) ? `⌘${key}` : `${ctrlKeyName()}+${key}`
}
