/**
 * SHW-9 (#2347): the address of a test environment as one word, the same in a workspace and on the platform. A sign-in that is kept for the whole
 * organisation holds for the name **and** the address of an environment: one with the same name and another address is another environment.
 *
 * - The scheme and the host in small letters, without a port that is the usual one, as `URL` writes them.
 * - No slash at the end of the path, and nothing after `?` or `#`.
 * - What is on the machine itself (`localhost`, `127.0.0.1`) is another application in each workspace: nobody else's sign-in opens it.
 *
 * Browser-safe: `URL` only.
 */
export const BROWSER_ADDRESS_CHARS = 500

const OWN_MACHINE = /^(?:localhost|.+\.localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\]|\[::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}\])\.?$/

/** Null: no sign-in can be kept for this address for the whole organisation. */
export function browserAddress(given: string | undefined): string | null {
  let url: URL
  try {
    url = new URL((given ?? '').trim())
  } catch {
    return null
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || !url.hostname) return null
  if (OWN_MACHINE.test(url.hostname)) return null
  const address = `${url.origin}${url.pathname.replace(/\/+$/, '')}`
  return address.length <= BROWSER_ADDRESS_CHARS ? address : null
}
