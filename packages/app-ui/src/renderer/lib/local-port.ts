const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '0.0.0.0'])

/** The port of an app that runs where the page's workspace is; null for a page of the internet. */
export function localPort(address: string | null | undefined): number | null {
  if (!address) return null
  try {
    const url = new URL(address)
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !(LOCAL.has(url.hostname) || url.hostname.endsWith('.localhost'))) return null
    return Number(url.port) || (url.protocol === 'https:' ? 443 : 80)
  } catch {
    return null
  }
}
