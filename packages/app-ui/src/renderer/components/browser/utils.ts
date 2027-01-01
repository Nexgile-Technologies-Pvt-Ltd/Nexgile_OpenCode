import i18n from 'i18next'
/**
 * Shared browser component utilities
 */

/** Room a toolbar tooltip keeps from the window's edges, and from the page under the toolbar. */
export const TOOLBAR_TIP_EDGE = 8

/**
 * The collision padding of a Browser panel toolbar tooltip, which opens under its button. The page
 * and its address bar are native views that Electron draws above the app, so a tooltip reaching
 * into them was cut off: `pageInset` (how far the page reaches up from the window's bottom edge,
 * null while it is not drawn) keeps the tooltip above the page, in the bar between toolbar and page.
 */
export function toolbarTipPadding(pageInset: number | null): { top: number; right: number; bottom: number; left: number } {
  const bottom = pageInset === null ? TOOLBAR_TIP_EDGE : Math.max(TOOLBAR_TIP_EDGE, pageInset + 2)
  return { top: TOOLBAR_TIP_EDGE, right: TOOLBAR_TIP_EDGE, bottom, left: TOOLBAR_TIP_EDGE }
}

export function getHostname(url: string): string {
  try {
    if (url === 'about:blank' || !url) return i18n.t('browser.tab.newTab')
    const parsed = new URL(url)

    if (parsed.protocol === 'file:') {
      const decodedPath = decodeURIComponent(parsed.pathname || '')
      if (!decodedPath || decodedPath === '/' || decodedPath.endsWith('/')) return i18n.t('browser.tab.localFile')

      const normalizedPath = decodedPath.replace(/\/+$/, '')
      const fileName = normalizedPath.split('/').filter(Boolean).at(-1)
      return fileName || i18n.t('browser.tab.localFile')
    }

    const hostname = parsed.hostname.replace(/^www\./, '')
    if (hostname) return hostname

    return parsed.protocol.replace(/:$/, '') || url
  } catch {
    return url
  }
}

/**
 * Compute relative luminance of a CSS color string.
 * Uses a hidden probe element to resolve any CSS color format to RGB,
 * then applies the WCAG luminance formula.
 * Results are cached for performance.
 */
const themeLuminanceCache = new Map<string, number | null>()

export function getThemeLuminance(color: string): number | null {
  if (typeof document === 'undefined' || !document.body) return null

  const cached = themeLuminanceCache.get(color)
  if (cached !== undefined) return cached

  const probe = document.createElement('span')
  probe.style.color = color
  probe.style.position = 'absolute'
  probe.style.opacity = '0'
  probe.style.pointerEvents = 'none'
  probe.style.left = '-9999px'
  document.body.appendChild(probe)

  const computed = getComputedStyle(probe).color
  probe.remove()

  const match = computed.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  if (!match) {
    themeLuminanceCache.set(color, null)
    return null
  }

  const toLinear = (channel: number) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }

  const r = toLinear(Number(match[1]))
  const g = toLinear(Number(match[2]))
  const b = toLinear(Number(match[3]))

  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  themeLuminanceCache.set(color, luminance)
  return luminance
}
