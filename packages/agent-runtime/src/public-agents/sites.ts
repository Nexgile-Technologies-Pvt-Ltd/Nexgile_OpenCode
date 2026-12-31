/** The websites that may show the window (#2177). A browser holds to them by itself, because the page of the talk names them (`frame-ancestors`). */
import { siteOf } from '@nexgile/agent-spec/public-window'

export { siteOf }

const BELOW = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/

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
