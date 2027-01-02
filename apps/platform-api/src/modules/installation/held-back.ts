/** What the network of a company holds back of an installation's own calls (CTL-10, docs/cloud/single-customer.md#the-network-of-the-company), and whom it lets go straight. */
export type Env = Record<string, string | undefined>

export const said = (name: string, env: Env): string => (env[name] ?? env[name.toLowerCase()] ?? '').trim()

/** NO_PROXY as `fetch` reads it: names with everything below them, `*`, and an address as it stands. */
export function isDirect({ hostname, port }: URL, list: string): boolean {
  return list.split(',').map((one) => one.trim().toLowerCase()).filter(Boolean).some((one) => {
    if (one === '*') return true
    const [, name = '', at] = /^\*?\.?(.*?)(?::(\d+))?$/.exec(one) ?? []
    return (at === undefined || at === (port || '443')) && (hostname === name || hostname.endsWith(`.${name}`))
  })
}

export type HeldBack = 'proxy_refused' | 'proxy_login' | 'proxy_away' | 'certificate'
const WORDS: Readonly<Record<HeldBack, string>> = {
  proxy_refused: 'the proxy of this installation does not let the call through to the host',
  proxy_login: 'the proxy of this installation asks for a login, and the platform has none',
  proxy_away: 'the proxy of this installation cannot be reached',
  certificate: 'the certificate of the host is not trusted here',
}
const NOBODY = /^(?:ECONNREFUSED|ConnectionRefused|ENOTFOUND|EAI_\w+|EHOSTUNREACH|ENETUNREACH|FailedToOpenSocket)$/
const CERTIFICATE = /CERT|SELF_SIGNED|UNABLE_TO_(?:GET|VERIFY)|HOSTNAME_MISMATCH/

/**
 * What the network here had against a call for which `fetch` has no answer: each of these is repaired at another place than at the host. Null: the host itself does not
 * answer, or nobody knows.
 */
export function heldBack(error: unknown, address: string | URL, env: Env = process.env): { why: HeldBack; words: string } | null {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown }
  const is = String(code ?? '')
  const url = new URL(address)
  const isOver = said('HTTPS_PROXY', env) !== '' && !isDirect(url, said('NO_PROXY', env))
  const why: HeldBack | null = is === 'ERR_PROXY_TUNNEL' ? (/\b407\b/.test(String(message)) ? 'proxy_login' : 'proxy_refused')
    : CERTIFICATE.test(is) ? 'certificate'
      // through a proxy nobody but the proxy is called from here
      : isOver && NOBODY.test(is) ? 'proxy_away' : null
  return why && { why, words: WORDS[why] }
}
