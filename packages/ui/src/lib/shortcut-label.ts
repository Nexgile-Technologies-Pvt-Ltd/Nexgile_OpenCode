/**
 * A keyboard shortcut as this computer writes it: `⌘+` on a Mac, `Ctrl++` elsewhere. Tooltips
 * named ⌘ on Windows, where the shortcut is Ctrl (the handlers take either key).
 */
export function isApplePlatform(platform: string | undefined = typeof navigator !== 'undefined' ? navigator.platform : undefined): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform ?? '')
}

export function modShortcut(key: string, platform?: string): string {
  return isApplePlatform(platform) ? `⌘${key}` : `Ctrl+${key}`
}
