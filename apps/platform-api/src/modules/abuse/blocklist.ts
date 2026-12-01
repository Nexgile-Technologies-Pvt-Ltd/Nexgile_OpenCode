/**
 * The abuse detector's blocklist (OPS-13 step 6): `infra/abuse/blocklist.txt`, mining pools and the Stratum ports.
 *
 * The file is changed only by reviewed pull requests and read once, when the worker role registers `abuse.detect`
 * (main.ts), so a deploy reloads it. A line it cannot read stops the worker from starting rather than silently
 * detecting less (`BlocklistError` names each line); `blocklist.test.ts` parses the repository's file, so CI catches
 * the mistake first.
 *
 * Format, one entry per line (`#` starts a comment):
 * - `host <name>`: the host and every name under it (`host nanopool.org` matches `xmr-eu1.nanopool.org`), or an IP
 *   address, matched exactly;
 * - `port <n>`: every host on that port (1–65535).
 */
import { readFileSync } from 'node:fs'
import { isIP } from 'node:net'
import { fileURLToPath } from 'node:url'

/** `infra/abuse/blocklist.txt` from the repository root (and `/app` in the platform-api image, infra/Dockerfile.api). */
export const BLOCKLIST_FILE = fileURLToPath(new URL('../../../../../infra/abuse/blocklist.txt', import.meta.url))

export interface Blocklist {
  /** Host names (lower case) and IP addresses. */
  readonly hosts: ReadonlySet<string>
  readonly ports: ReadonlySet<number>
}

/** The blocklist has lines it cannot read. */
export class BlocklistError extends Error {
  override readonly name = 'BlocklistError'
  constructor(
    readonly file: string,
    readonly problems: readonly string[],
  ) {
    super(`${file}: ${problems.join('; ')}`)
  }
}

/** A DNS name: labels of letters, digits and `-`, at least two labels, at most 253 characters. */
const HOST_NAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/** A host as the egress gateway logs it, compared with the list: lower case, no trailing dot, no IPv6 brackets. */
export function normalizeHost(host: string): string {
  let h = host.trim().toLowerCase()
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1)
  while (h.endsWith('.')) h = h.slice(0, -1)
  return h
}

/** Parse the file's text; `problems` names each line it could not read (line numbers from 1). */
export function parseBlocklist(text: string): { list: Blocklist; problems: string[] } {
  const hosts = new Set<string>()
  const ports = new Set<number>()
  const problems: string[] = []
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) return
    const at = `line ${i + 1}`
    const parts = line.split(/\s+/)
    if (parts.length !== 2) {
      problems.push(`${at}: expected "host <name>" or "port <number>"`)
      return
    }
    const [kind, value] = parts as [string, string]
    if (kind === 'host') {
      const host = normalizeHost(value)
      if (host !== value) problems.push(`${at}: write the host in lower case, without brackets or a trailing dot`)
      else if (!isIP(host) && !HOST_NAME.test(host)) problems.push(`${at}: "${value.slice(0, 80)}" is not a host name or an IP address`)
      else if (hosts.has(host)) problems.push(`${at}: host ${host} is listed twice`)
      else hosts.add(host)
      return
    }
    if (kind === 'port') {
      const port = /^\d{1,5}$/.test(value) ? Number(value) : NaN
      if (!(port >= 1 && port <= 65_535)) problems.push(`${at}: "${value.slice(0, 20)}" is not a port (1–65535)`)
      else if (ports.has(port)) problems.push(`${at}: port ${port} is listed twice`)
      else ports.add(port)
      return
    }
    problems.push(`${at}: "${kind.slice(0, 20)}" is neither host nor port`)
  })
  return { list: { hosts, ports }, problems }
}

/** Read and parse the blocklist file; throws `BlocklistError` when it cannot be read or has a line it cannot read. */
export function readBlocklist(file: string = BLOCKLIST_FILE): Blocklist {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    throw new BlocklistError(file, [`cannot be read (${(err as NodeJS.ErrnoException).code ?? 'error'})`])
  }
  const { list, problems } = parseBlocklist(text)
  if (problems.length > 0) throw new BlocklistError(file, problems)
  if (list.hosts.size === 0 && list.ports.size === 0) throw new BlocklistError(file, ['lists no host and no port'])
  return list
}

/**
 * What of `host:port` the list blocks: the listed entry (a host, or the host the name is under) and/or the port; null
 * when neither is listed.
 */
export function blockedBy(list: Blocklist, host: string, port: number): { host: string | null; port: number | null } | null {
  const h = normalizeHost(host)
  let matched: string | null = null
  if (list.hosts.has(h)) matched = h
  else if (!isIP(h)) {
    // Every parent name: a.b.pool.example -> b.pool.example -> pool.example
    for (let dot = h.indexOf('.'); dot !== -1 && matched === null; dot = h.indexOf('.', dot + 1)) {
      const parent = h.slice(dot + 1)
      if (list.hosts.has(parent)) matched = parent
    }
  }
  const portHit = list.ports.has(port) ? port : null
  return matched === null && portHit === null ? null : { host: matched, port: portHit }
}
