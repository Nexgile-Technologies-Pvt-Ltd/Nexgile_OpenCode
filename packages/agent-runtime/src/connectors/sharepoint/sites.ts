/** Which addresses belong to the sites that the settings name. SharePoint takes capital and small letters for the same. */

/** The host and the path of an address in one form, or null when it is none. */
function placeOf(address: string): { host: string; path: string } | null {
  const url = URL.parse(address)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return null
  // the search gives an address as people read it, so a "%" can be a sign of a name as well
  const path = url.pathname.replace(/(?:%[0-9a-f]{2})+/gi, (signs) => {
    try {
      return decodeURIComponent(signs)
    } catch {
      return signs
    }
  })
  return { host: url.host.toLowerCase(), path: path.normalize('NFC').toLowerCase().replace(/\/+$/, '') }
}

export class Sites {
  private readonly named: ReadonlyArray<{ host: string; path: string }>

  constructor(readonly addresses: readonly string[]) {
    this.named = addresses.flatMap((address) => placeOf(address) ?? [])
  }

  /** Whether this is the address of one of the sites itself, and not of one below it. */
  isNamed(site: string): boolean {
    const place = placeOf(site)
    return place !== null && this.named.some(({ host, path }) => host === place.host && path === place.path)
  }

  /** Whether an address can belong to one of them. A site below a named one has such addresses too, so this alone is not enough to read. */
  mayHold(address: string): boolean {
    const place = placeOf(address)
    return place !== null && this.named.some(({ host, path }) => host === place.host && place.path.startsWith(`${path}/`))
  }
}

/** The site of a modern page, by its address: all of them lie in the library `SitePages`. Null for another address. */
export function siteOfPage(address: string): string | null {
  const at = address.toLowerCase().indexOf('/sitepages/')
  return at < 0 || !/\.aspx$/i.test(address) ? null : address.slice(0, at)
}

/** The host from which the bytes of a file may come: the one of its site, or another one of the same company at Microsoft. */
export function isHostOfSite(host: string, site: string): boolean {
  const own = URL.parse(site)?.host.toLowerCase()
  if (own === undefined) return false
  const other = host.toLowerCase()
  if (other === own) return true
  // "example.sharepoint.com" and "example-my.sharepoint.com"
  const [name, ...rest] = own.split('.')
  const [otherName, ...otherRest] = other.split('.')
  const tenant = (text: string | undefined) => text?.replace(/-(?:my|admin)$/, '')
  return rest.length >= 2 && rest.join('.') === otherRest.join('.') && tenant(name) === tenant(otherName)
}
