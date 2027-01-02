/** What every client of a warehouse needs before its first call: where it is, whom it trusts, and a token for a service that signs in by itself. */
import { Tokens } from '../../http/tokens.ts'
import type { Around } from '../driver.ts'

interface Placed { host: string; port?: number; tls?: 'verify' | 'off'; ca?: string }

/** `https://acme-eu1.example.test`, without a slash at the end. */
export const baseOf = ({ host, port, tls }: Placed): string => `${tls === 'off' ? 'http' : 'https'}://${host}${port === undefined ? '' : `:${port}`}`

/** The certificate of the company's own authority, for this system alone. */
export const trusting = (fetch: Around['fetch'], { host, ca }: Pick<Placed, 'host' | 'ca'>): Around['fetch'] =>
  ca === undefined ? fetch : (input, init) => fetch(input, new URL(input instanceof Request ? input.url : input).hostname === host ? ({ ...init, tls: { ...(init as { tls?: object } | undefined)?.tls, ca } } as RequestInit) : init)

/** Signs in with the client of a service. `refused`: the token of before was not taken, so a new one is asked for. */
export function byOAuth(system: string, settings: { token_url: string; client_id: string; scope?: string; client_in?: 'header' | 'body' }, secret: string, { fetch, now, kept }: Around): (refused: boolean) => Promise<string> {
  const tokens = (kept.get('tokens') as Tokens | undefined) ?? new Tokens(fetch, now)
  kept.set('tokens', tokens)
  let last: string | null = null
  return async (refused) => (last = (await tokens.of({ settings, secret, system }, refused ? last : null)).access)
}
