/** The websites that may show the window (#2177). A browser holds to them by itself, because the page of the talk names them (`frame-ancestors`). */

const HOST = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const BELOW = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/

/**
 * What an administrator has typed, as a browser names a website: `https://shop.example`. A path behind it is left out, because a window is for the
 * whole website. `https://*.shop.example` is every website below it. Null: it is none.
 */
export function siteOf(typed: string): string | null {
  const text = typed.trim()
  const isBelow = /^(?:https?:\/\/)?\*\./i.test(text)
  try {
    const whole = /^https?:\/\//i.test(text) ? text : `https://${text}`
    const url = new URL(isBelow ? whole.replace('*.', '') : whole)
    const isIp = /^[\d.]+$|^\[/.test(url.hostname)
    if (url.username !== '' || url.password !== '' || (!isIp && !HOST.test(url.hostname))) return null
    // every website of a whole ending is nobody's
    if (isBelow && (isIp || !url.hostname.includes('.'))) return null
    // a word alone is mostly a slip, and only this machine has such a name
    if (!isIp && !url.hostname.includes('.') && url.hostname !== 'localhost') return null
    return `${url.protocol}//${isBelow ? '*.' : ''}${url.host}`
  } catch {
    return null
  }
}

/** Whether a browser names a website so. What somebody else has written there is nothing for the page of an administrator. */
export const isOrigin = (text: string): boolean => !text.includes('*') && siteOf(text) === text

/** Whether a page of this website may show the window. `origin`: as the browser says it. */
export function isSiteOf(sites: readonly string[], origin: string): boolean {
  return sites.some((site) => {
    const at = site.indexOf('*.')
    if (at < 0) return site === origin
    const [begin, end] = [site.slice(0, at), site.slice(at + 1)]
    return origin.startsWith(begin) && origin.endsWith(end) && BELOW.test(origin.slice(begin.length, -end.length))
  })
}
