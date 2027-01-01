/**
 * Why a call over the network has no answer, in words for whoever runs it: for the systems of an area as for each other service that the Runtime asks.
 */
import { HostNotNamed, ProxyProblem, whyNotNamed } from './problem.ts'

export interface Broken {
  /** `not_sent`: the call never left. `not_known`: it may have arrived. */
  kind: 'not_sent' | 'not_known'
  code: 'not_reachable' | 'not_trusted' | 'proxy_refused' | 'host_refused' | 'connection_lost'
  message: string
  /** The same call can work in a moment. */
  mayPass: boolean
}

/** No connection came about: no address for the name, nobody who listens, no way through the network, or this program may open no more files. */
const NOT_REACHED = /^(EMFILE|ENFILE|ENOBUFS|ECONNREFUSED|ConnectionRefused|ENOTFOUND|EAI_\w+|EHOSTUNREACH|ENETUNREACH|EADDRNOTAVAIL|FailedToOpenSocket)$/
/** The certificate is looked at before anything of the call is sent. */
const NOT_TRUSTED = /CERT|SELF_SIGNED|UNABLE_TO_(GET|VERIFY)|HOSTNAME_MISMATCH/

/** What a `fetch` that rejected says about the call. Whatever is not proven to have stayed here may have arrived. */
export function whyBroken(error: unknown, system: string): Broken {
  const notNamed = causesOf(error).find((one) => one instanceof HostNotNamed)
  if (notNamed) return hostRefused(system, notNamed.host)
  const byProxy = causesOf(error).find((one) => one instanceof ProxyProblem)
  if (byProxy) return noTunnel(byProxy, system)
  const code = codeOf(error)
  if (NOT_REACHED.test(code)) return { kind: 'not_sent', code: 'not_reachable', message: `${system} cannot be reached (${code}).`, mayPass: true }
  if (NOT_TRUSTED.test(code)) return { kind: 'not_sent', code: 'not_trusted', message: `The certificate of ${system} is not trusted (${code}). For a company's own certificate authority, add its certificate to the settings of the network.`, mayPass: false }
  // the way through a proxy is opened before anything of the call is sent
  if (code === 'ERR_PROXY_TUNNEL') return noTunnel(error, system)
  return { kind: 'not_known', code: 'connection_lost', message: `The connection to ${system} broke before the answer was there.`, mayPass: true }
}

/** The same, for whoever has words of its own for a service that does not answer. Null: nobody answers, or the line broke, and no setting of the network decides that. */
export function whyHeldBack(error: unknown, system: string): string | null {
  const { code, message } = whyBroken(error, system)
  return code === 'not_reachable' && codeOf(error) !== 'ERR_PROXY_TUNNEL' || code === 'connection_lost' ? null : asSentence(message)
}

export const asSentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** This program does not call the host, whoever asks: only its settings change that, and it reads them when it starts. */
export const hostRefused = (system: string, host: string): Broken => ({ kind: 'not_sent', code: 'host_refused', message: whyNotNamed(system, host), mayPass: false })

function noTunnel(error: unknown, system: string): Broken {
  if (error instanceof ProxyProblem && error.said === 'away') {
    return { kind: 'not_sent', code: 'not_reachable', message: `The proxy on the way to ${system} cannot be reached, so nothing was sent. Its address stands in "network.proxy" of the settings, or in HTTPS_PROXY.`, mayPass: true }
  }
  const status = error instanceof ProxyProblem ? String(error.said) : /tunnel: (\d{3})\b/.exec(error instanceof Error ? error.message : '')?.[1]
  if (status === '407') return whyProxyRefused((error as { headers?: unknown }).headers, system)
  return noWay(status, system)
}

/** Whoever adds an address does it while the call waits, so it is worth another attempt. */
export const noWay = (status: string | undefined, system: string): Broken =>
  ({ kind: 'not_sent', code: 'not_reachable', message: `The proxy opens no way to ${system}${status === undefined ? '' : ` (HTTP ${status})`}.${status === '403' ? ' Its address has to stand on the list of what this Runtime may reach.' : ''}`, mayPass: true })

/** Many proxies of companies take only the sign-in of a Windows machine, which no other login makes good. */
export function whyProxyRefused(headers: unknown, system: string): Broken {
  const ways = (headers instanceof Headers && headers.get('proxy-authenticate')) || 'Basic'
  const others = ['Negotiate', 'Kerberos', 'NTLM', 'Digest'].filter((way) => new RegExp(`\\b${way}\\b`, 'i').test(ways))
  const why = others.length === 0 || /\bbasic\b/i.test(ways)
    ? 'does not accept the login of the Runtime.'
    : `takes only a login with ${others.join(' or ')}. The Runtime has a name with a password (Basic). Ask for that way, or for a rule that lets this machine through without a login.`
  return { kind: 'not_sent', code: 'proxy_refused', message: `The proxy on the way to ${system} ${why}`, mayPass: false }
}

function codeOf(error: unknown): string {
  for (const { code } of causesOf(error) as { code?: unknown }[]) if (typeof code === 'string' && /^\w{1,60}$/.test(code)) return code
  return ''
}

/** The error and what it was made of. */
function causesOf(error: unknown): object[] {
  const causes: object[] = []
  for (let at = error; typeof at === 'object' && at !== null && causes.length < 20; at = (at as { cause?: unknown }).cause) causes.push(at)
  return causes
}
