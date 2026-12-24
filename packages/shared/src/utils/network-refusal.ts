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
    // The answer to a plain http:// request (`sandbox/egress-proxy.ts`)
    || lower.includes('blocked by the nexgile sandbox network policy')
}
