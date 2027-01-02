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
    // ...and to one for an allowed name that leads to an address of its own network
    || lower.includes('blocked by the nexgile network policy')
    // ...and where a set of rules says which addresses may be reached (`addressRuledOut`)
    || lower.includes('the rules that hold here do not let it reach ')
}

/**
 * Whether the proxy in front of a request may pass it on and found nobody at the address: a host that does not exist
 * (a mistyped name) or does not answer. Its 502 or 504 is the proxy's, not the server's.
 */
export function unreachableBehindProxy(text: string): boolean {
  return /proxy refused to open a tunnel: 50[234]|connect tunnel failed, response 50[234]|proxy response \(50[234]\)/i.test(text)
}

function hostOf(url: string): string {
  try {
    return new URL(url).host || url
  } catch {
    // Not an address: named as it is
    return url
  }
}

/**
 * Whether the address names a port that a cloud workspace reaches at no host: its egress gateway opens 80 and 443 only,
 * so there the port is the reason of the refusal, and no entry in the network access list helps.
 */
export function onClosedCloudPort(url: string): boolean {
  try {
    // Empty for 80 with http and 443 with https
    return !['', '80', '443'].includes(new URL(url).port)
  } catch {
    return false
  }
}

/** What a person reads instead of the proxy's words: which address, and who can allow it. */
export function networkRefusalText(url: string): string {
  const refused = `The network rules do not let Nexgile reach ${hostOf(url)}.`
  return onClosedCloudPort(url)
    ? `${refused} A cloud workspace reaches ports 80 and 443 only. Elsewhere, ask an admin to allow this address.`
    : `${refused} Ask an admin to allow this address.`
}

/**
 * The words for a request to `url` that failed with `said` on its way: refused by the network rules, or nobody at the
 * address. Null when the failure is another one, which the caller names itself.
 */
export function networkProblemText(said: string, url: string): string | null {
  if (refusedByNetworkRules(said)) return networkRefusalText(url)
  if (unreachableBehindProxy(said)) return `Nexgile could not reach ${hostOf(url)}. Check the address, or try again later.`
  return null
}
