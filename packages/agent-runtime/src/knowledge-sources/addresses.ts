/**
 * The addresses of the pages of a site: one way of writing each of them, so that a page is asked for once, and which of them a source takes. Pure.
 */

/** A longer one is no page that somebody would find again. */
export const LONGEST_ADDRESS = 1_000

/** What campaigns hang on an address. It changes nothing about the page. */
const FOLLOWS_PEOPLE = /^(?:utm_[a-z_]+|gclid|gbraid|wbraid|fbclid|msclkid|yclid|dclid|twclid|igshid|mc_cid|mc_eid|_ga|_gl|_hsenc|_hsmi|mkt_tok)$/i
/** The number of a visit. A site gives a new one with each visit, and without this each page would be there once more each time. */
const OF_A_VISIT = /^(?:jsessionid|phpsessid|sid|sessid|session_?id|aspsessionid[a-z]*|cfid|cftoken|zenid|oscsid|s_?id)$/i
/** So does a number of a visit look, and "sid=12" is the number of a section. */
const LIKE_A_VISIT = /^(?=.*\d)[A-Za-z0-9_.!-]{16,}$/
/** What Cloudflare puts in front of a site for its own use: each email address of the site leads there, and none of it is a page. */
const OF_CLOUDFLARE = '/cdn-cgi/'

/**
 * How an address is written here, or null when it leads to no page: a mail, a script, a file on a disk, a way of Cloudflare. What stands behind `#` is a place in the page. `on`: the page on which it
 * stands. `withRoutes`: a source whose pages are opened in a browser has pages behind `#/` too, because some websites show another page for each of these addresses.
 */
export function pageAddress(written: string, on?: string | URL, withRoutes = false): URL | null {
  const url = URL.parse(written.trim(), on === undefined ? undefined : String(on))
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.hostname === '') return null
  // whoever writes a name and a password into an address has given them to everybody who reads the page
  url.username = ''
  url.password = ''
  url.hash = withRoutes && isRoute(url.hash) ? asWritten(url.hash) : ''
  url.hostname = url.hostname.replace(/\.$/, '')
  url.pathname = asWritten(url.pathname.replace(/;jsessionid=[^/;]*/gi, '')).replace(/\/{2,}/g, '/')
  const all = [...url.searchParams]
  const kept = all.filter(([name, value]) => !FOLLOWS_PEOPLE.test(name) && !(OF_A_VISIT.test(name) && LIKE_A_VISIT.test(value)))
  // whoever takes nothing out changes nothing: some sites read "a+b" and "a%20b" as two things
  if (kept.length < all.length) url.search = new URLSearchParams(kept).toString()
  // "?" with nothing behind it
  if (url.search === '') url.search = ''
  return url.href.length > LONGEST_ADDRESS || url.pathname.startsWith(OF_CLOUDFLARE) ? null : url
}

/** `#/lamp-7` and `#!/lamp-7`. With nothing behind it, it is the page itself. */
const isRoute = (hash: string): boolean => /^#!?\/./.test(hash)
export const hasRoute = (address: string): boolean => isRoute(URL.parse(address)?.hash ?? '')
export const withoutRoute = (address: string): string => address.replace(/#.*$/s, '')

/** The same address is written in one way: letters outside of ASCII as octets, and what needs no such writing as itself. */
export const comparable = (path: string): string => asWritten(path).replace(/[^\x21-\x7E]+/gu, (signs) => encodeURIComponent(signs.toWellFormed()))
const asWritten = (path: string): string =>
  path.replace(/%([0-9a-f]{2})/gi, (written, hex: string) => {
    const sign = String.fromCharCode(Number.parseInt(hex, 16))
    return /[A-Za-z0-9\-._~]/.test(sign) ? sign : written.toUpperCase()
  })

/** Whether a text begins as `pattern` says, or is the whole of it. `*` is any number of signs. Without a regular expression: somebody can write a hundred stars. */
export function withStars(pattern: string, isWhole: boolean): (text: string) => boolean {
  const [first = '', ...others] = pattern.split('*')
  return (text) => {
    if (!text.startsWith(first)) return false
    let at = first.length
    if (others.length === 0) return !isWhole || at === text.length
    const pieces = isWhole ? others.slice(0, -1) : others
    for (const piece of pieces) {
      const found = text.indexOf(piece, at)
      if (found < 0) return false
      at = found + piece.length
    }
    const last = isWhole ? others.at(-1)! : ''
    return text.length - last.length >= at && text.endsWith(last)
  }
}

/**
 * Which pages of a site a source takes. Each entry is a path, `/guides/*`, or a whole address, and `*` stands for anything. An entry without `#` says
 * nothing about what stands behind it.
 */
export interface Taken {
  /** Empty: all of them. */
  take: readonly string[]
  leave: readonly string[]
}

/** What an entry has to look like. */
export const isPattern = (text: string): boolean => /^(?:\/|\*|https?:\/\/[^/\s]+\/)\S*$/.test(text)

function fits(pattern: string, url: URL): boolean {
  const text = (/^https?:/.test(pattern) ? url.origin : '') + url.pathname + url.search + (pattern.includes('#') ? url.hash : '')
  const written = comparable(pattern)
  // "/guides/*" is the page "/guides" too, from which the others go out
  return withStars(written, true)(text) || (written.endsWith('/*') && withStars(written.slice(0, -2), true)(text))
}

export const isTaken = ({ take, leave }: Taken, url: URL): boolean => (take.length === 0 || take.some((one) => fits(one, url))) && !leave.some((one) => fits(one, url))
