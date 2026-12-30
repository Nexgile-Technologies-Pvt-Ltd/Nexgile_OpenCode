/**
 * MCH-9 (#2334): the way from this machine to Nexgile: HTTPS to one address, through the company's proxy when there is one, and with the company's own
 * certificates when its proxy opens the connections. Requests of this program go there and nowhere else, except to Docker on this machine.
 */
import { MachineCertificate, MachineReleaseAnswer, PairMachineResult, type PairMachineBody } from '@nexgile/platform-client/schemas/own-machines'
import { z } from 'zod'

// a newer platform may say more than this program knows
const Paired = z.object({ ...PairMachineResult.shape, certificate: z.object(MachineCertificate.shape) })
const Newest = z.object(MachineReleaseAnswer.shape)

export interface Way {
  /** The origin, such as `https://app.nexgileaidynamics.com`. */
  server: string
  proxy: string | null
  /** What to trust, PEM: the well-known certificates and those of the company. Null: the well-known ones. */
  ca: readonly string[] | null
}

const PROXY_NAMES = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']

/**
 * The proxy of the environment for the way to `server`, or null. It is taken out of the environment at the same time: Bun would send requests to
 * Docker and to the runners of this machine there, too.
 */
export function takeProxy(server: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const proxy = env.HTTPS_PROXY || env.https_proxy || env.ALL_PROXY || env.all_proxy || null
  const isDirect = goesDirect(server, env.NO_PROXY || env.no_proxy || '')
  for (const name of PROXY_NAMES) delete env[name]
  return isDirect ? null : proxy
}

/** NO_PROXY as most programs read it: names with everything below them, `*`, and an address as it stands. */
export function goesDirect(server: string, noProxy: string): boolean {
  const { hostname, port, protocol } = new URL(server)
  const own = port || (protocol === 'http:' ? '80' : '443')
  return noProxy
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .some((entry) => {
      if (entry === '*') return true
      const [, name = '', at] = /^\*?\.?(.*?)(?::(\d+))?$/.exec(entry) ?? []
      return (at === undefined || at === own) && (hostname === name || hostname.endsWith(`.${name}`))
    })
}

/** Nexgile refused, with its own words. */
export class Refused extends Error {
  override readonly name = 'Refused'
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/** Something else answered in the place of Nexgile, or nobody did. */
export class NoWay extends Error {
  override readonly name = 'NoWay'
}

// no connection is kept: one that broke while the network was away would swallow the next request
const send = (way: Way, path: string, init: RequestInit = {}): Promise<Response> =>
  fetch(`${way.server}${path}`, { redirect: 'manual', keepalive: false, ...init, ...(way.proxy ? { proxy: way.proxy } : {}), ...(way.ca ? { tls: { ca: [...way.ca] } } : {}) } as RequestInit)

async function answerOf<T extends z.ZodType>(way: Way, path: string, shape: T, init: RequestInit & { timeoutMs?: number } = {}): Promise<z.infer<T>> {
  const { timeoutMs = 20_000, ...rest } = init
  let res: Response
  let text: string
  try {
    res = await send(way, path, { ...rest, signal: AbortSignal.timeout(timeoutMs) })
    text = await res.text()
  } catch (err) {
    throw new NoWay(`Nobody answered at ${way.server}${way.proxy ? ' through the proxy' : ''} (${err instanceof Error ? ((err as { code?: string }).code ?? err.name) : 'error'}).`)
  }
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    body = null
  }
  if (res.ok) {
    const read = shape.safeParse(body)
    if (read.success) return read.data
  }
  const error = (body as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error
  if (typeof error?.code === 'string' && typeof error.message === 'string') {
    const [first] = Array.isArray(error.details) ? (error.details as Array<{ path?: unknown; message?: unknown }>) : []
    throw new Refused(res.status, error.code, typeof first?.message === 'string' ? `${error.message} (${String(first.path)} ${first.message})` : error.message)
  }
  throw new NoWay(`Something else answered in the place of Nexgile at ${way.server} (${res.status}): a proxy, a sign-in page, or the address is another one.`)
}

export const pairWith = (way: Way, body: PairMachineBody): Promise<PairMachineResult> =>
  answerOf(way, '/api/v1/machines/pair', Paired, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

/** The newest version and its signature; null: this installation serves none. */
export async function newestRelease(way: Way): Promise<z.infer<typeof Newest> | null> {
  try {
    return await answerOf(way, '/api/v1/machines/release', Newest)
  } catch (err) {
    if (err instanceof Refused && err.status === 404) return null
    throw err
  }
}

/** A file of a release, as it comes. */
export async function fileOf(way: Way, name: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
  const res = await send(way, `/api/v1/machines/programs/${encodeURIComponent(name)}`, { signal }).catch((err: unknown) => {
    throw new NoWay(`The file ${name} could not be fetched (${err instanceof Error ? ((err as { code?: string }).code ?? err.name) : 'error'}).`)
  })
  if (!res.ok || !res.body) throw new NoWay(`The file ${name} could not be fetched (${res.status}).`)
  return res.body
}

/** The WebSocket of the machine's connection. */
export function lineSocket(way: Way, path: string): WebSocket {
  const socket = new WebSocket(`${way.server.replace(/^http/, 'ws')}${path}`, { ...(way.proxy ? { proxy: way.proxy } : {}), ...(way.ca ? { tls: { ca: [...way.ca] } } : {}) } as never)
  socket.binaryType = 'arraybuffer'
  return socket
}
