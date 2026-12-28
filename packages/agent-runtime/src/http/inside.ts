/**
 * Calls to an address that somebody typed on a page or sent with a request (OPN-2). The settings of a connection come from whoever runs the
 * installation. An address like this one does not, and the Runtime stands in the company's own network: without a look at it, the address
 * could make the Runtime ask systems there that nobody outside may reach. So a host inside has to stand in the settings (`network.insideHosts`),
 * and the call goes to the very number that was looked at: a name that says another one a moment later leads nowhere else.
 */
import { lookup as ask } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

const NEVER = new BlockList()
const INSIDE = new BlockList()
const put = (list: BlockList, kind: 'ipv4' | 'ipv6', nets: string): void => {
  for (const net of nets.split(' ')) {
    const [address, prefix] = net.split('/')
    list.addSubnet(address!, Number(prefix), kind)
  }
}
// Where a machine in a cloud asks for its own rights, addresses of the own cable, of many receivers at once, and of nobody
put(NEVER, 'ipv4', '0.0.0.0/8 169.254.0.0/16 100.100.100.200/32 192.0.0.0/24 224.0.0.0/4 240.0.0.0/4')
put(NEVER, 'ipv6', '::/128 fe80::/10 fec0::/10 ff00::/8 fd00:ec2::254/128')
put(INSIDE, 'ipv4', '127.0.0.0/8 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 198.18.0.0/15')
put(INSIDE, 'ipv6', '::1/128 fc00::/7')
/** Names of the same places, for a way through a proxy, which looks them up itself. */
const NEVER_NAMED = ['metadata.google.internal', 'metadata.goog', 'instance-data.ec2.internal']

/** `never`: no setting opens it. */
export type Reach = 'outside' | 'inside' | 'never'

/** An address of the old kind in one of the new kind: `::ffff:10.0.0.7`, `64:ff9b::10.0.0.7`, `2002:0a00:0007::`. */
function oldInNew(ip: string): string | null {
  const groups = groupsOf(ip)
  if (groups === null) return null
  const v4 = (high: number, low: number): string => [high >> 8, high & 255, low >> 8, low & 255].join('.')
  const [a, b, c, d, e, f, g, h] = groups as [number, number, number, number, number, number, number, number]
  if (a === 0x2002) return v4(b, c)
  if (a === 0x64 && b === 0xff9b) return v4(g, h)
  return a === 0 && b === 0 && c === 0 && d === 0 && (e === 0 || e === 0xffff) && (f === 0xffff || f === 0) && (e !== 0 || f !== 0 || g !== 0) ? v4(g, h) : null
}

function groupsOf(ip: string): number[] | null {
  const plain = ip.replace(/%.*$/, '').replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_all, ...parts: string[]) => {
    const [a, b, c, d] = parts.slice(0, 4).map(Number) as [number, number, number, number]
    return `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  })
  const [head = '', tail] = plain.split('::')
  const read = (text: string): number[] => (text === '' ? [] : text.split(':').map((one) => Number.parseInt(one, 16)))
  const [first, last] = [read(head), read(tail ?? '')]
  const all = tail === undefined ? first : [...first, ...Array<number>(Math.max(0, 8 - first.length - last.length)).fill(0), ...last]
  return all.length === 8 && all.every((one) => one >= 0 && one <= 0xffff) ? all : null
}

export function reachOf(ip: string): Reach {
  const kind = isIP(ip)
  if (kind === 0) return 'never'
  if (kind === 6) {
    const old = oldInNew(ip)
    if (old !== null) return reachOf(old)
  }
  const family = kind === 4 ? 'ipv4' : 'ipv6'
  return NEVER.check(ip, family) ? 'never' : INSIDE.check(ip, family) ? 'inside' : 'outside'
}

/** Whether a list as in `noProxy` names the host: a name, `.example.com` for all below it, or an address with its port. */
export function isNamed(list: readonly string[], { hostname, host }: Pick<URL, 'hostname' | 'host'>): boolean {
  const name = bare(hostname)
  return list.some((one) => {
    const wanted = one.toLowerCase()
    return wanted === '*' || (wanted.startsWith('.') ? name.endsWith(wanted) || name === wanted.slice(1) : wanted === name || wanted === hostname || wanted === host)
  })
}
const bare = (hostname: string): string => hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()

export interface InsideRules {
  /** `network.insideHosts` */
  insideHosts: readonly string[]
  /** Another way to ask for the numbers of a name, for tests. */
  lookup?(host: string): Promise<string[]>
  /** The environment with the company's proxy (`openNetwork`). */
  env?: Record<string, string | undefined>
}

export type Way =
  /** `init`: for `fetch`, so that it asks exactly this number. Through a proxy it is the address as it was, and the proxy looks the name up. */
  | { kind: 'open'; url: string; init: { headers: Record<string, string>; tls?: object; proxy?: false } }
  /** `inside`: the settings can allow it. `unknown`: nobody knows the name now. */
  | { kind: 'closed'; why: 'inside' | 'never' | 'unknown' }

/** How to call an address, looked at now: call this before each call, and not only when the address was written down. */
export async function wayTo(url: URL, { insideHosts, lookup = numbersOf, env = process.env }: InsideRules): Promise<Way> {
  const name = bare(url.hostname)
  if (NEVER_NAMED.includes(name)) return { kind: 'closed', why: 'never' }
  const isInsideAllowed = isNamed(insideHosts, url)
  const throughProxy = goesThroughProxy(url, env)
  const numbers = isIP(name) ? [name] : name === 'localhost' || name.endsWith('.localhost') ? ['127.0.0.1'] : await lookup(name).catch(() => [])
  if (numbers.length === 0 && !throughProxy) return { kind: 'closed', why: 'unknown' }
  const reaches = numbers.map(reachOf)
  // one number that is not allowed is enough: the next call could go there
  if (reaches.includes('never')) return { kind: 'closed', why: 'never' }
  if (reaches.includes('inside') && !isInsideAllowed) return { kind: 'closed', why: 'inside' }
  if (throughProxy) return { kind: 'open', url: url.href, init: { headers: {} } }
  const [number] = numbers as [string]
  const direct = new URL(url.href)
  direct.hostname = isIP(number) === 6 ? `[${number}]` : number
  return { kind: 'open', url: direct.href, init: { headers: { host: url.host }, proxy: false, ...(url.protocol === 'https:' && !isIP(name) && { tls: { serverName: name } }) } }
}

const numbersOf = async (host: string): Promise<string[]> => (await ask(host, { all: true, verbatim: true })).map(({ address }) => address)

function goesThroughProxy(url: URL, env: Record<string, string | undefined>): boolean {
  const proxy = url.protocol === 'https:' ? (env.HTTPS_PROXY ?? env.https_proxy) : (env.HTTP_PROXY ?? env.http_proxy)
  if (!proxy) return false
  const without = (env.NO_PROXY ?? env.no_proxy ?? '').split(',').map((one) => one.trim()).filter((one) => one !== '')
  // for Bun a name in this list stands for everything below it too
  return !isNamed(without.flatMap((one) => (one === '*' || one.startsWith('.') ? [one] : [one, `.${one}`])), url)
}
