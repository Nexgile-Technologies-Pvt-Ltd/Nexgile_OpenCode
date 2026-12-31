/**
 * WIS-4 (#2366): the way to a database in the network of a company, through the relay that runs there (docs/cloud/inner-systems.md). Only the database itself
 * is called so: a service that gives a token for it stands in the open network and is called from here, by the rules of line.ts.
 *
 * What goes to the database is encrypted from here to there, and the relay passes it on without reading it. Two kinds are other: one that the relay signs in to
 * by itself, and one of the web whose paths it looks at. There the relay answers with a certificate of its own authority, which is good for these names alone.
 */
import { request } from 'node:https'
import { isIP, type Socket } from 'node:net'
import { type Duplex, Readable } from 'node:stream'
import { connect as secure } from 'node:tls'
import { type Around, SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { TunnelFailed } from '@nexgile/tunnel'
import { hostOf } from '../relay/systems/rules.ts'
import type { SystemFor } from '../relay/systems/store.ts'

/** Opens a line to the database: `SystemTunnels.dial`. */
export type Dial = (database: { orgId: string; dataConnectionId: string }, to: { host: string; port: number }, signal: AbortSignal) => Promise<Duplex>

/** What the relay does there, as it says it now. */
export interface Relayed {
  /** It answers with a certificate of its own. */
  authority: string | null
  /** It has the account, and nothing that is sent here as one is looked at. */
  signsIn: boolean
}
/** What stands where an account is asked for that the relay has. */
export const RELAY_ACCOUNT = { user: 'the-relay-signs-in', password: 'the-relay-signs-in' } as const

export const relayedOf = ({ kind, signsIn, authority }: Pick<SystemFor, 'kind' | 'signsIn' | 'authority'>): Relayed => ({ signsIn, authority: signsIn || kind === 'https' ? authority : null })

/** It was begun and ended at once, which can be better in a moment. */
const PASSES = new Set(['cut', 'restarting'])

export function relayedLine(dial: Dial, database: Parameters<Dial>[0], at: { host: string; port: number }, direct: Required<Pick<Around, 'fetch'>>): Required<Pick<Around, 'fetch' | 'connect'>> {
  const open = async (to: { host: string; port: number }, signal: AbortSignal): Promise<Socket> => {
    try {
      return asSocket(await dial(database, to, signal))
    } catch (error) {
      if (error instanceof TunnelFailed) throw new SqlFailure('not_sent', 'not_reachable', error.message, PASSES.has(error.code))
      throw error
    }
  }
  return {
    connect: open,
    async fetch(input, init) {
      const url = new URL(typeof input === 'string' || input instanceof URL ? String(input) : input.url)
      if (url.protocol !== 'https:' || url.username || url.password || hostOf(url.hostname) !== at.host || Number(url.port || 443) !== at.port) return direct.fetch(input, init)
      const signal = init?.signal ?? AbortSignal.timeout(MOST_MS)
      return askOver(await open(at, signal), url, init ?? {}, signal)
    },
  }
}
/** For a call that has no end of its own. */
const MOST_MS = 5 * 60_000

/** The drivers set what only a socket of the machine has. And of one of those they hear why it ends before they hear that it is closed; here both would come at once. */
function asSocket(line: Duplex): Socket {
  const same = () => line
  const say = line.emit.bind(line)
  const emit = (name: string | symbol, ...said: unknown[]): boolean => (name === 'close' ? (setImmediate(() => say(name, ...said)), true) : say(name, ...said))
  return Object.assign(line, { emit, setNoDelay: same, setKeepAlive: same, setTimeout: same, ref: same, unref: same }) as unknown as Socket
}

type Init = NonNullable<Parameters<Around['fetch']>[1]>
/** One call over one line. The line ends with it. */
async function askOver(line: Socket, url: URL, init: Init, signal: AbortSignal): Promise<Response> {
  const { ca } = (init as { tls?: { ca?: string } }).tls ?? {}
  const host = url.hostname.replace(/^\[|\]$/g, '')
  // an address has no name to ask for, and the certificate is looked at for the address
  const named = isIP(host) === 0 ? { servername: host } : { host }
  const body = init.body === undefined || init.body === null ? null : Buffer.from(await new Response(init.body).arrayBuffer())
  // whoever asks takes the answer as it is
  const headers = { ...Object.fromEntries(new Headers(init.headers)), host: url.host, 'accept-encoding': 'identity', connection: 'close', ...(body && { 'content-length': String(body.length) }) }
  return new Promise((resolve, reject) => {
    const asked = request(
      { host, path: `${url.pathname}${url.search}`, method: init.method ?? 'GET', headers, signal, createConnection: () => secure({ socket: line, ...named, ...(ca !== undefined && { ca }) }) },
      (answer) => {
        const { statusCode: status = 502 } = answer
        const isEmpty = init.method === 'HEAD' || status === 204 || status === 304
        if (isEmpty) answer.resume()
        const said = Object.entries(answer.headers).flatMap(([name, value]): Array<[string, string]> => (value === undefined ? [] : [value].flat().map((one) => [name, one])))
        resolve(new Response(isEmpty ? null : (Readable.toWeb(answer) as ReadableStream<Uint8Array>), { status, headers: said }))
      },
    )
    asked.on('error', (error) => {
      line.destroy()
      reject(error)
    })
    asked.end(body ?? undefined)
  })
}
