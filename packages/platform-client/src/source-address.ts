/**
 * CTL-7 (#2387): the address of a source as one word, the same in a workspace and on the platform. What an administrator chose for a
 * source holds for its address (`schemas/person-sources.ts`), in each workspace that has it: a source that somebody points elsewhere is
 * another source, and nobody's sign-in goes there.
 *
 * - The scheme and the host in small letters, without a port that is the usual one, as `URL` writes them.
 * - No slash at the end of the path, and nothing after `#`.
 * - An MCP server keeps what stands after `?`, because it can be a part of its address. An API's base address has nothing there. One that
 *   carries a key there is no source for this: whoever has the address is signed in already, and it would be shown and kept as an address.
 *
 * Browser-safe: `URL` only.
 */
export const SOURCE_ADDRESS_CHARS = 500

const KEY_IN_ADDRESS = /key|token|secret|pass|auth|credential|sig(?:nature)?$|^sas$|jwt/i

export type SourceAddressKind = 'mcp' | 'api'

/** Null: this is no address that a person can sign in at from the platform. `isDevelopment`: an address without TLS on the development machine. */
export function sourceAddress(kind: SourceAddressKind, given: string, isDevelopment: (url: URL) => boolean = () => false): string | null {
  let url: URL
  try {
    url = new URL(given.trim())
  } catch {
    return null
  }
  if (url.username || url.password || !url.hostname) return null
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isDevelopment(url))) return null
  if (kind === 'mcp' && [...url.searchParams.keys()].some((name) => KEY_IN_ADDRESS.test(name))) return null
  const address = `${url.origin}${url.pathname.replace(/\/+$/, '')}${kind === 'mcp' ? url.search : ''}`
  return address.length <= SOURCE_ADDRESS_CHARS ? address : null
}

/**
 * The full address of a call: an MCP server's own, or a path below an API's. Null when the path leads anywhere else, however it is
 * written (`..`, `%2e%2e`, `//other.host`, a full address).
 */
export function addressBelow(kind: SourceAddressKind, address: string, path: string): string | null {
  if (kind === 'mcp') return path === '' ? address : null
  if (!path.startsWith('/') || /[\0-\x20\\]/.test(path)) return null
  let url: URL
  try {
    url = new URL(`${address}${path}`)
  } catch {
    return null
  }
  const base = new URL(address)
  const root = base.pathname.replace(/\/+$/, '')
  if (url.origin !== base.origin || url.username || url.password) return null
  if (url.pathname !== root && !url.pathname.startsWith(`${root}/`)) return null
  // what a server behind it may still read as a way up
  if (/(?:^|\/)(?:\.|%2e){2}(?:\/|%2f|%5c|$)/i.test(url.pathname)) return null
  url.hash = ''
  return url.href
}
