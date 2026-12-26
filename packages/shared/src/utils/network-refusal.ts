/**
 * Whether a failed request was refused by the network rules in front of it (a cloud workspace's egress gateway, the
 * agent's sandbox, a company's proxy), so that the server never saw it: its 403 says nothing about a key or an account.
 * Browser-safe.
 */
export function refusedByNetworkRules(text: string): boolean {
  const lower = text.toLowerCase()
  return lower.includes('x-nexgile-egress-reason')
    || lower.includes('proxy response (403)')
    || lower.includes('proxy refused to open a tunnel: 403')
    // Git's words for the same (libcurl)
    || lower.includes('connect tunnel failed, response 403')
    // The answer to a plain http:// request (`sandbox/egress-proxy.ts`)
    || lower.includes('blocked by the nexgile sandbox network policy')
}

/** What a person reads instead of the proxy's words: which address, and who can allow it. */
export function networkRefusalText(url: string): string {
  let host = url
  try {
    host = new URL(url).host || url
  } catch {
    // Not an address: named as it is
  }
  return `The network rules do not let Nexgile reach ${host}. Ask an admin to allow this address.`
}
