/** From which address of the network a request came, for the limits of people without an account (#2177). It is written down nowhere. */
import type { Settings } from '../settings.ts'

const peers = new WeakMap<Request, string>()
/** The program at the other end of the line: a browser, or the proxy in front of this Runtime. */
export function notePeer(request: Request, address: string | undefined): void {
  if (address !== undefined) peers.set(request, address)
}

/**
 * The visitor, seen through as many proxies as the settings name. Each of them writes behind the list in `X-Forwarded-For` who has come to it, so
 * only what the own proxies have written counts: everything before that the visitor can have written.
 */
export function cameFrom(request: Request, { proxies }: Pick<Settings, 'proxies'>): string {
  const peer = peers.get(request) ?? 'unknown'
  if (!proxies) return peer
  const said = (request.headers.get('x-forwarded-for') ?? '').split(',').map((one) => one.trim()).filter((one) => one !== '')
  return said.at(-proxies) ?? said[0] ?? peer
}

/** A proxy says who has come to it, and nobody has said in the settings that there is one: then all visitors look like one network. */
export const isProxyUnsaid = (request: Request, { proxies }: Pick<Settings, 'proxies'>): boolean => proxies === null && request.headers.has('x-forwarded-for')
