/** MCH-12 (#2337): the way from the relay to a system, and what a person reads when there is none. The host is looked up in `hosts` of the file first, as for everything else. */
import { isIP, connect as connectNet } from 'node:net'
import type { Duplex } from 'node:stream'
import { connect as connectTls } from 'node:tls'
import { HostNotListed, isListed, type HostEntry } from '../hosts.ts'
import type { System } from './config.ts'

const CONNECT_MS = 10_000

export type SystemProblem = 'unreachable' | 'address_unknown' | 'certificate_unknown' | 'credential_refused' | 'host_not_listed' | 'wrong_answer'

/** Why the system cannot be used. `message` is what a person at a program reads. */
export class SystemFailed extends Error {
  override readonly name = 'SystemFailed'
  constructor(
    readonly problem: SystemProblem,
    message: string,
  ) {
    super(message)
  }
}

export const urlOf = ({ kind, host, port }: Pick<System, 'kind' | 'host' | 'port'>): string => `${kind}://${host.includes(':') ? `[${host}]` : host}:${port}`

/** The system's word for itself in a sentence. */
export const titleOf = (system: Pick<System, 'hosts'>): string => system.hosts[0]!

export function failureOf(err: unknown, title: string): SystemFailed {
  if (err instanceof SystemFailed) return err
  if (err instanceof HostNotListed) return new SystemFailed('host_not_listed', `The relay may not call ${title}: its host is not in the list of the relay's file.`)
  const word = `${(err as { code?: unknown } | null)?.code ?? ''}`
  if (/ENOTFOUND|EAI_AGAIN|DNS/i.test(word)) return new SystemFailed('address_unknown', `The relay does not know the address of ${title}.`)
  if (/CERT|SELF_SIGNED|UNABLE_TO|ALTNAME/i.test(word) || /certificate|altname/i.test((err as Error | null)?.message ?? '')) return new SystemFailed('certificate_unknown', `The relay does not trust the certificate of ${title}.`)
  return new SystemFailed('unreachable', `${title} does not answer the relay.`)
}

export interface ConnectDeps {
  hosts: readonly HostEntry[]
  /** What to trust besides the well-known authorities. */
  ca?: string[] | undefined
  connectMs?: number
}

/** A connection to the system, with TLS where its address says so. Throws a `SystemFailed`. */
export async function connectTo(system: System, deps: ConnectDeps, title = titleOf(system)): Promise<Duplex> {
  if (!isListed(deps.hosts, urlOf(system))) throw failureOf(new HostNotListed(), title)
  const { host, port } = system
  return settled(system.kind === 'https' ? connectTls({ host, port, ...(isIP(host) ? {} : { servername: host }), ALPNProtocols: ['http/1.1'], ...(deps.ca ? { ca: deps.ca } : {}) }) : connectNet({ host, port }), system.kind === 'https' ? 'secureConnect' : 'connect', title, deps.connectMs)
}

/** TLS over a connection that is open already, as a database asks for it. */
export const securedOver = (socket: Duplex, host: string, title: string, deps: ConnectDeps & { isVerified: boolean }): Promise<Duplex> =>
  settled(connectTls({ socket: socket as never, ...(isIP(host) ? { host } : { servername: host }), rejectUnauthorized: deps.isVerified, ...(deps.ca ? { ca: deps.ca } : {}) }), 'secureConnect', title, deps.connectMs)

function settled(socket: Duplex, event: 'connect' | 'secureConnect', title: string, ms = CONNECT_MS): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const over = (err: unknown) => {
      clearTimeout(timer)
      socket.off(event, good).off('error', over).off('close', closed)
      // what comes after nobody waits is no failure of the program
      socket.on('error', () => undefined)
      if (err === null) return resolve(socket)
      socket.destroy()
      reject(failureOf(err, title))
    }
    const good = () => over(null)
    const closed = () => over(new Error('closed'))
    const timer = setTimeout(() => over(new Error('timeout')), ms)
    socket.once(event, good).once('error', over).once('close', closed)
  })
}
