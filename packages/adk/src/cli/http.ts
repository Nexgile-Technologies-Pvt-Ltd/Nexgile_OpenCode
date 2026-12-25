/** Calls to a server that somebody named: through the company's proxy, and with the certificates that this machine trusts. */
import { request as httpRequest, type ClientRequest, type IncomingMessage, type RequestOptions } from 'node:http'
import { Agent, request as httpsRequest } from 'node:https'
// not by its name: Node.js before 22.15 does not have `getCACertificates`, and a program that names it would not start there
import * as tls from 'node:tls'
import { whyNoAnswer } from '../why-no-answer.ts'
import type { Surroundings } from './command.ts'
import { CommandError, EXIT, wrongUse } from './exit.ts'

const isThisMachine = (host: string): boolean => host === 'localhost' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host)

/** For the messages about an address: an example, what is secret, how to give that instead, and what may do without https. */
interface Example {
  address: string
  key: string
  how: string
  what: string
}

/** The address as it was given, without its last `/`. No message repeats one that is wrong: it may have a password in it. */
export function addressOf(text: string, from: string, example: Example): URL {
  const url = URL.canParse(text) ? new URL(text) : null
  if (!url || !/^https?:$/.test(url.protocol)) throw wrongUse(`${from} is no address. Write it as ${example.address}.`)
  if (url.username || url.password || url.search || url.hash) throw wrongUse(`${from} has more than an address in it. Write it as ${example.address}, and ${example.how}.`)
  if (url.protocol === 'http:' && !isThisMachine(url.hostname)) throw wrongUse(`${from} begins with http://, and others in the network could read ${example.key}. Use https://. Only ${example.what} on this machine may do without.`)
  url.pathname = url.pathname.replace(/\/+$/, '')
  return url
}

/** Nothing came for too long. */
export class NoAnswer extends Error {
  readonly code = 'ETIMEDOUT'
}

/** Why no answer came, in words. Neither the address of the proxy nor its login is in them. */
export function noAnswer(err: unknown, whom: string, env: Surroundings['env']): CommandError {
  const { code = 'unknown error', statusCode } = err as NodeJS.ErrnoException & { statusCode?: number }
  const why = code === 'ERR_PROXY_TUNNEL' ? `the proxy refused the connection${statusCode === undefined ? '' : ` with the status ${statusCode}`}` : whyNoAnswer(code)
  // Node.js before 22.21 does not know the option, and says nothing about it
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number)
  const isBlind = (env.HTTPS_PROXY || env.https_proxy) && (major < 22 || (major === 22 && minor < 21) || (major === 24 && minor < 5) || major === 23)
  return new CommandError(EXIT.notReachable, 'not_reachable', `Cannot reach ${whom}: ${why} (${code}).${isBlind ? ` A proxy is set, and Node.js ${process.versions.node} does not use it. Node.js 22.21 and later does.` : ''}`)
}

function certificates(): tls.ConnectionOptions['ca'] {
  // also those of the system, where a company puts its own. Node.js alone takes only its own list and NODE_EXTRA_CA_CERTS
  return typeof tls.getCACertificates === 'function' ? [...tls.getCACertificates('default'), ...tls.getCACertificates('system')] : undefined
}

export type Send = (path: string, options: RequestOptions, answered: (response: IncomingMessage) => void) => ClientRequest

/** Starts requests below one address. No redirect is followed. */
export function sender(base: URL, env: Surroundings['env']): Send {
  const address = base.href.replace(/\/$/, '')
  if (base.protocol === 'http:') return (path, options, answered) => httpRequest(`${address}${path}`, options, answered)
  // a key for this machine never goes to a proxy
  const agent = new Agent({ keepAlive: true, ca: certificates(), ...(isThisMachine(base.hostname) ? {} : { proxyEnv: env }) } as ConstructorParameters<typeof Agent>[0])
  return (path, options, answered) => httpsRequest(`${address}${path}`, { ...options, agent }, answered)
}
