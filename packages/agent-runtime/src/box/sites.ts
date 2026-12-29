/**
 * The way of a program to the sites that its call names (SBX-1): the box has no network, also not then. Inside of it stands a proxy that
 * only the box itself reaches, and each of its lines goes over the standard output of the box to here. Here it is looked at, and only from
 * here somebody connects. So nothing in the box can go around the list.
 *
 * An address inside the company's network is refused also when the name of an allowed site leads there, unless the installation says that this
 * site lies inside.
 */
import { lookup } from 'node:dns/promises'
import { BlockList, connect, isIP, type Socket } from 'node:net'
import { connect as connectSafely } from 'node:tls'
import { isOfSites } from '@nexgile/agent-spec/schema'

const PORTS = [80, 443]
const CONNECT_MS = 10_000
/** Lines at the same time: a page loads its parts over many. */
const MOST_LINES = 100

/** A name of a host, or `*.` and a name for everything below it. */
export const SITE = /^(?:\*\.)?(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

export const isOf = isOfSites

/** What is no place of the internet: this machine, the networks of companies, and where a cloud machine asks for its rights. */
const INSIDE = new BlockList()
for (const [net, size] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) INSIDE.addSubnet(net, size, 'ipv4')
/** Of the sixth version only what is given out to the internet is outside, and of that not what holds an address of the fourth. */
const OUTSIDE_6 = new BlockList()
OUTSIDE_6.addSubnet('2000::', 3, 'ipv6')
const INSIDE_6 = new BlockList()
for (const [net, size] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) INSIDE_6.addSubnet(net, size, 'ipv6')

export function isInside(address: string): boolean {
  if (isIP(address) === 4) return INSIDE.check(address, 'ipv4')
  return !OUTSIDE_6.check(address, 'ipv6') || INSIDE_6.check(address, 'ipv6')
}

export interface SitesOptions {
  /** Hosts whose addresses may lie in the company's own network, written like `sites`. */
  inside: readonly string[]
  /** The proxy that finds a host. Null, or without it: the service goes there itself. */
  proxyOf?: (host: string) => string | null
  /** For tests. */
  resolve?: (host: string) => Promise<string[]>
  ports?: readonly number[]
}

export interface SiteAsk {
  host: string
  port: number
  allowed: boolean
}

export class SiteLines {
  private readonly lines = new Map<number, Socket | null>()
  /** Every host that was asked for, also those that were refused. */
  readonly asked: SiteAsk[] = []

  constructor(
    private readonly sites: readonly string[],
    private readonly options: SitesOptions,
    private readonly say: (head: object, body?: Uint8Array) => Promise<void>,
    private readonly never: readonly string[] = [],
  ) {}

  /** A program in the box wants to reach a host. */
  async open(line: number, name: string, port: number): Promise<void> {
    if (this.lines.has(line)) return
    const host = name.toLowerCase().replace(/\.$/, '')
    const { ports = PORTS } = this.options
    const why = this.lines.size >= MOST_LINES ? 'There are too many lines at the same time.' : !isOf(host, this.sites) || isOf(host, this.never) || isIP(host) !== 0 ? 'This site is not on the list.' : !ports.includes(port) ? `Only the port${ports.length === 1 ? '' : 's'} ${ports.join(' and ')} can be reached.` : null
    if (this.asked.length < 1000) this.asked.push({ host, port, allowed: why === null })
    if (why !== null) return this.say({ do: 'site', line, open: false, why })
    this.lines.set(line, null)
    const socket = await this.connect(host, port).catch((error: unknown) => (error instanceof NotThere ? error.message : 'The site does not answer.'))
    if (typeof socket === 'string' || !this.lines.has(line)) {
      if (typeof socket !== 'string') return void socket.destroy()
      this.lines.delete(line)
      return this.say({ do: 'site', line, open: false, why: socket })
    }
    this.lines.set(line, socket)
    await this.say({ do: 'site', line, open: true })
    socket.on('data', (piece: Buffer) => {
      // the site waits until the box has taken it
      socket.pause()
      void this.say({ do: 'site_data', line }, piece).then(() => socket.resume())
    })
    socket.on('close', () => {
      if (this.lines.delete(line)) void this.say({ do: 'site_end', line })
    })
    // one that came through a proxy has stood still since its answer
    socket.resume()
  }

  data(line: number, body: Uint8Array): void {
    this.lines.get(line)?.write(body)
  }

  end(line: number): void {
    const socket = this.lines.get(line)
    this.lines.delete(line)
    socket?.end()
  }

  close(): void {
    for (const socket of this.lines.values()) socket?.destroy()
    this.lines.clear()
  }

  private async connect(host: string, port: number): Promise<Socket> {
    const { resolve = addressesOf, inside, proxyOf } = this.options
    const addresses = await resolve(host).catch(() => [])
    const proxy = proxyOf?.(host) ?? null
    if (proxy !== null) {
      // many a network does not know the names of the internet itself. One that is known here and leads inside is refused as ever
      if (addresses.length > 0 && !isOf(host, inside) && addresses.every(isInside)) throw new NotThere(LEADS_INSIDE)
      return overProxy(proxy, host, port)
    }
    // the address that was looked at is the one that is called: a name that leads somewhere else a moment later helps nobody
    const address = isOf(host, inside) ? addresses[0] : addresses.find((one) => !isInside(one))
    if (address === undefined) throw new NotThere(addresses.length === 0 ? 'There is no such site.' : LEADS_INSIDE)
    const socket = connect({ host: address, port })
    await opened(socket, 'connect')
    return socket
  }
}

class NotThere extends Error {}
const LEADS_INSIDE = 'The name of this site leads into the network of the company.'
const NO_ANSWER = 'The site does not answer.'

async function opened(socket: Socket, when: 'connect' | 'secureConnect'): Promise<void> {
  socket.setTimeout(CONNECT_MS, () => socket.destroy())
  await new Promise<void>((done, fail) => {
    socket.once(when, done).once('close', () => fail(new NotThere(NO_ANSWER)))
    socket.on('error', () => {})
  })
  socket.setTimeout(0)
}

/** More than any proxy says before the line is there. */
const MOST_ANSWER = 16 * 1024

/** A line through the proxy of the company (https://www.rfc-editor.org/rfc/rfc9110#CONNECT). */
async function overProxy(proxy: string, host: string, port: number): Promise<Socket> {
  const { protocol, hostname, port: at, username, password } = new URL(proxy)
  const isSafe = protocol === 'https:'
  const where = { host: hostname.replace(/^\[(.*)\]$/, '$1'), port: Number(at || (isSafe ? 443 : 80)) }
  const socket = isSafe ? connectSafely({ ...where, ...(isIP(where.host) === 0 && { servername: where.host }) }) : connect(where)
  await opened(socket, isSafe ? 'secureConnect' : 'connect')
  const login = username === '' ? '' : `Proxy-Authorization: Basic ${Buffer.from(`${decodeURIComponent(username)}:${decodeURIComponent(password)}`).toString('base64')}\r\n`
  const { status, rest } = await new Promise<{ status: number; rest: Buffer }>((done, fail) => {
    let kept: Buffer = Buffer.alloc(0)
    const time = setTimeout(() => socket.destroy(), CONNECT_MS)
    const over = () => (clearTimeout(time), fail(new NotThere(NO_ANSWER)))
    const read = (piece: Buffer) => {
      kept = Buffer.concat([kept, piece])
      const end = kept.indexOf('\r\n\r\n')
      if (end < 0) return void (kept.byteLength > MOST_ANSWER && socket.destroy())
      clearTimeout(time)
      socket.pause()
      socket.off('data', read).off('close', over)
      done({ status: Number(/^HTTP\/1\.[01] (\d{3})/.exec(kept.subarray(0, 20).toString('latin1'))?.[1] ?? 0), rest: kept.subarray(end + 4) })
    }
    socket.once('close', over).on('data', read)
    socket.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n${login}\r\n`)
  })
  if (status !== 200) {
    socket.destroy()
    throw new NotThere(status === 407 ? 'The proxy of the company does not take the login of this service.' : status === 403 ? 'The proxy of the company does not let anybody reach this site.' : NO_ANSWER)
  }
  if (rest.byteLength > 0) socket.unshift(rest)
  return socket
}

const addressesOf = async (host: string): Promise<string[]> => (await lookup(host, { all: true })).map(({ address }) => address)
