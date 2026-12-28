/** Which addresses belong to the sites that the settings name. SharePoint takes capital and small letters for the same. */

/** The names in the path of an address or of an item, as people read them. The search gives such a path as it is, so a "%" can be a sign of a name as well. */
export const readablePath = (path: string): string => path.replace(/(?:%[0-9a-f]{2})+/gi, (signs) => {
  try {
    return decodeURIComponent(signs)
  } catch {
    return signs
  }
})

/** The host and the path of an address in one form, or null when it is none. */
function placeOf(address: string): { host: string; path: string } | null {
  const url = URL.parse(address)
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return null
  return { host: url.host.toLowerCase(), path: readablePath(url.pathname).normalize('NFC').toLowerCase().replace(/\/+$/, '') }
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

  /** The site in which an address lies: of two, the one below the other. Null: in none of them. */
  siteOf(address: string): string | null {
    const place = placeOf(address)
    const holding = this.addresses.flatMap((site) => {
      const own = placeOf(site)
      return place && own?.host === place.host && place.path.startsWith(`${own.path}/`) ? [{ site, length: own.path.length }] : []
    })
    return holding.sort((a, b) => b.length - a.length)[0]?.site ?? null
  }

  /** Whether an address can belong to one of them. A site below a named one has such addresses too, so this alone is not enough to read. */
  mayHold(address: string): boolean {
    const place = placeOf(address)
    return place !== null && this.named.some(({ host, path }) => host === place.host && place.path.startsWith(`${path}/`))
  }
}

/** The names of the folders from one address to another one below it, or null when it does not lie there. */
export function foldersBelow(above: string, address: string): string[] | null {
  const [from, to] = [placeOf(above), placeOf(address)]
  if (!from || !to || from.host !== to.host || !`${to.path}/`.startsWith(`${from.path}/`)) return null
  const parts = readablePath(new URL(address).pathname).split('/').filter((part) => part !== '')
  return parts.slice(from.path.split('/').filter((part) => part !== '').length)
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
