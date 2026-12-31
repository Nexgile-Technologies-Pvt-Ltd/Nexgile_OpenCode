/**
 * SRC-10 (#913): which systems the relay may call. The list is the customer's, in the relay's own file, and nothing that comes
 * from Nexgile or from a document system adds to it: an address that leads elsewhere, also by a redirect, is refused before a
 * connection is made.
 */
export interface HostEntry {
  host: string
  /** Null: the usual one of the way it is called (https 443, ldaps 636, a file share). */
  port: number | null
}

const USUAL_PORTS: Readonly<Record<string, number>> = { 'https:': 443, 'http:': 80, 'ldaps:': 636, 'ldap:': 389, 'smb:': 445, 'postgres:': 5432, 'tcp:': 0 }

/** `wiki.example.test`, `wiki.example.test:8443`, `10.1.2.3`, `[fd00::1]:8443`; null: not a host. No wildcards. */
export function hostEntryOf(text: string): HostEntry | null {
  const [, host, port] = /^(\[[0-9a-f:.]+\]|[a-z0-9_](?:[a-z0-9._-]*[a-z0-9_])?)(?::(\d{1,5}))?$/i.exec(text.trim()) ?? []
  if (!host || Number(port ?? 1) < 1 || Number(port ?? 1) > 65_535) return null
  return { host: host.toLowerCase(), port: port === undefined ? null : Number(port) }
}

export class HostNotListed extends Error {
  override readonly name = 'HostNotListed'
  constructor() {
    // the host is not said: this text can reach a log
    super('This host is not in the list of the relay.')
  }
}

/** What to write under `hosts` so that this address may be called: with its port where it is not the usual one. */
export function entryFor(address: string): string {
  const url = new URL(address)
  const port = url.port === '' || Number(url.port) === USUAL_PORTS[url.protocol] ? '' : `:${url.port}`
  return `${url.hostname.toLowerCase().replace(/\.$/, '')}${port}`
}

/** Whether the list names the host of this address. */
export function isListed(hosts: readonly HostEntry[], address: string | URL): boolean {
  const url = typeof address === 'string' ? URL.parse(address) : address
  if (!url || !(url.protocol in USUAL_PORTS)) return false
  const usual = USUAL_PORTS[url.protocol]!
  const port = url.port === '' ? usual : Number(url.port)
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  return hosts.some((h) => h.host === host && (h.port ?? usual) === port)
}

/** The server of `\\server\share\…` as an address; null for a folder of this computer. */
export function serverOfPath(path: string): string | null {
  const [, server] = /^[\\/]{2}(?:\?[\\/]UNC[\\/])?([^\\/?.][^\\/]*)[\\/]/i.exec(path) ?? []
  return server ? `smb://${server}/` : null
}
