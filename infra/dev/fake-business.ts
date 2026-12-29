#!/usr/bin/env bun
/**
 * The made-up business systems of the agent stack (AFD-5, #1357; port 4151). Development and tests only: with
 * NEXGILE_ENV set to staging or production it exits 1 at once. It listens on 127.0.0.1 and calls nothing.
 *
 *   /ledgerly    a made-up finance system: REST, described by OpenAPI 3.1 at /ledgerly/openapi.json (`fake-business/ledgerly.ts`)
 *   /servicely   a made-up service desk in the shape of the Table API of ServiceNow, with rights for each user (`fake-business/servicely.ts`)
 *   /filely      a made-up archive of documents, which takes and gives files in every way that real systems have (`fake-business/filely.ts`)
 *   /yardly      a made-up system of a freight company that is older than JSON: SOAP, XML, tables and texts (`fake-business/yardly.ts`)
 *
 * No real system answers late, twice or not at all on request. These do. A test orders a fault for the next calls and
 * then compares what the agent said with what was really done:
 *
 *   POST   /_dev/faults         { "fault": "lost_answer", "times": 1, "system"?, "method"?, "path"? } orders a fault (`FAULTS` in fake-business/core.ts)
 *   GET    /_dev/faults         the orders that still wait
 *   DELETE /_dev/faults         takes every order back
 *   GET    /_dev/state          the true state: everything that is in the systems now, and what still waits
 *   GET    /_dev/calls          the last 500 calls: what was asked, the fault, how often the work was done, the status (0: no answer)
 *   POST   /_dev/settle         does the work of every `late` call now, so that a test need not wait. With { "within_ms": 60000 } only
 *                               what would come within a minute, and the rest comes a minute earlier
 *   POST   /_dev/expire_tokens  every access token of Ledgerly and of Servicely ends now
 *   POST   /_dev/accounts       { "system": "servicely", "account": "mia.member" } gives the access of a user, as if they had agreed on the page of its
 *                               sign-in service
 *   GET    /_dev/yardly/keys    the client certificate and the keys to sign with that Yardly knows. They are made when the program starts
 *   POST   /_dev/reset          back to what it starts with
 *   POST   /_dev/worlds         { "start"?: { "ledgerly": { "customers": […], "invoices": […] } } } makes a world: a set of all systems
 *                               below an address of its own (`url`), with its own state, faults, calls and `/_dev`
 *   GET    /_dev/worlds         the worlds that there are
 *   DELETE /_dev/worlds/<id>    takes one away
 *   GET    /_dev                all of this, the sign-ins and the faults, as JSON
 *
 * Usage: bun infra/dev/fake-business.ts [--port 4151] [--tls-port 4159] [--host 127.0.0.1] [--json]
 * With `--tls-port` the systems are reached over TLS too, by whoever shows a client certificate that Yardly knows.
 * With `--json` the first line it prints is `{"url":"http://127.0.0.1:<port>","pid":<pid>}`, for a test that starts it
 * with `--port 0`. A test in this repository's own process uses `startFakeBusiness({ port: 0 })`.
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { BadOrder, BadStart, FAULTS, FaultQueue, isRecord, jsonOf, LATE_AFTER_MS, SYSTEM_NAMES, toJson, wrongShape, type Answer, type Call, type FaultForCall, type FaultKind, type FaultOrder, type MadeUpSystem, type SystemName } from './fake-business/core.ts'
import { createDoor, type TlsVersions } from './fake-business/door.ts'
import { createFilely, DEV_FILELY, type Filely, type FilelyState } from './fake-business/filely.ts'
import { createLedgerly, DEV_LEDGERLY, type Ledgerly } from './fake-business/ledgerly.ts'
import { createServicely, DEV_SERVICELY, SERVICELY_RIGHTS, SERVICELY_TABLES, type Servicely } from './fake-business/servicely.ts'
import { createYardly, DEV_YARDLY, YARDLY_SERVICES, type Yardly } from './fake-business/yardly.ts'
import { YARDLY_SIGN_INS, yardlyKeys } from './fake-business/yardly-sign-ins.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export { FAULT_KINDS, FAULTS, LATE_AFTER_MS, RETRY_AFTER_SECONDS, type FaultKind, type FaultOrder, type SystemName } from './fake-business/core.ts'
export { DEV_FILELY, type FilelyFile, type FilelyState, partsIn, REFUSED_IN_NAMES } from './fake-business/filely.ts'
export { DEV_LEDGERLY, OPERATIONS as LEDGERLY_OPERATIONS } from './fake-business/ledgerly.ts'
export { DEV_SERVICELY, SERVICELY_RIGHTS, SERVICELY_TABLES } from './fake-business/servicely.ts'
export { DEV_YARDLY, type YardlyState } from './fake-business/yardly.ts'
export { YARDLY_SIGN_INS, yardlyKeys, type YardlyKeys } from './fake-business/yardly-sign-ins.ts'

export const FAKE_BUSINESS_PORT = 4151
export const FAKE_BUSINESS_PORT_VARIABLE = 'NEXGILE_DEV_BUSINESS_PORT'

const CALLS_KEPT = 20_000
const CALLS_SHOWN = 500
const LARGEST_BODY = 1024 * 1024
/** Of a request that brings a file: two of the largest ones that the Runtime sends. */
const LARGEST_WITH_FILES = 130 * 1024 * 1024
const mostOf = (path: string): number => (/\/(filely|servicely\/api\/now\/attachment)(\/|$)/.test(path) ? LARGEST_WITH_FILES : LARGEST_BODY)
export const MOST_WORLDS = 1000

/** One call to a system, as `GET /_dev/calls` shows it. It never holds a credential. */
export interface SeenCall {
  seq: number
  at: string
  system: SystemName
  method: string
  /** The path below the system's own, with the query. */
  path: string
  /** How the call signed in. */
  signIn: 'bearer' | 'basic' | 'key' | 'aws' | 'signed' | 'certificate' | 'none'
  /** The `Idempotency-Key` it carried, which is no secret. */
  key: string | null
  /** The fault that was used on it. */
  fault: FaultKind | null
  /** How often the system did the work of this call: 0, 1, or 2 for the fault `twice`. A `late` call counts when its work is done. */
  worked: number
  /** The status that was sent. 0: the connection was closed without an answer. */
  status: number
}

export interface BusinessState {
  ledgerly: unknown
  servicely: unknown
  yardly: unknown
  filely: FilelyState
  calls: { total: number; worked: number }
  waiting: { faults: FaultOrder[]; late: number }
}

export interface FakeBusiness {
  readonly port: number
  /** `http://127.0.0.1:<port>`. */
  readonly url: string
  /** Where each system is reached: `http://127.0.0.1:<port>/ledgerly` and so on. */
  readonly urls: Readonly<Record<SystemName, string>>
  /** `https://localhost:<port>`, when there is a door with TLS. The same systems stand behind it, and each world too. */
  readonly tlsUrl: string | null
  /** The last 20,000 calls to the systems, in order. */
  readonly calls: SeenCall[]
  /** Orders a fault, as `POST /_dev/faults` does. Throws `BadOrder` for a body that is not one. */
  fault(order: { fault: FaultKind; times?: number; system?: SystemName; method?: string; path?: string; pattern?: string; ms?: number; after_ms?: number; retry_after?: number; as?: 'json' | 'text' | 'broken_json' }): FaultOrder
  clearFaults(): number
  state(): BusinessState
  /** Does the work of every `late` call now; the answer is how many there were. `withinMs`: as if so much time had gone by. */
  settle(withinMs?: number): number
  expireTokens(): number
  /** Back to what it starts with. A world stays as it is: a test may be at work in it. */
  reset(): void
  /** Makes a world, as `POST /_dev/worlds` does. Throws `BadStart` for a state that its systems cannot have. */
  openWorld(start?: WorldStart): World
  /** Nobody answers any more, as when a machine is off, and nothing is lost: the work of a call that is `late` is still done. */
  pause(): Promise<void>
  /** Answers again, at the same address and with everything that was there. */
  resume(): Promise<void>
  stop(): Promise<void>
}

/** What systems of a world start with; a system that is not named starts as always. */
export type WorldStart = Partial<Record<SystemName, unknown>>

/** All systems once more, for one test alone. */
export interface World {
  readonly id: string
  /** `http://127.0.0.1:<port>/_worlds/<id>`: the systems are below it, and `/_dev` with the commands for this world alone. */
  readonly url: string
  readonly urls: Readonly<Record<SystemName, string>>
  readonly calls: SeenCall[]
  state(): BusinessState
  close(): void
}

export interface FakeBusinessOptions {
  /** 4151 when it is not given; 0 for a free one. */
  port?: number
  hostname?: string
  now?: () => Date
  log?: (line: string) => void
  /** Opens a second door with TLS at this port, 0 for a free one, which lets in only who shows a certificate of Yardly's authority (`yardlyKeys`). */
  tlsPort?: number
  /** The other door may be one that speaks less, or not yet as much. */
  tlsVersions?: TlsVersions
  /** Asked for each call for which nobody has ordered a fault. The body is as it was sent. */
  faultOf?: (call: Call) => FaultForCall | null
}

const urlsAt = (url: string): Record<SystemName, string> => Object.fromEntries(SYSTEM_NAMES.map(name => [name, `${url}/${name}`])) as Record<SystemName, string>

function signInOf(headers: Record<string, string>, certificate: string | undefined): SeenCall['signIn'] {
  const { authorization = '' } = headers
  if (/^bearer /i.test(authorization)) return 'bearer'
  if (/^basic /i.test(authorization)) return 'basic'
  if (authorization.startsWith('AWS4-')) return 'aws'
  if (headers['x-yardly-signature'] !== undefined) return 'signed'
  if (headers['x-api-key'] !== undefined) return 'key'
  return certificate === undefined ? 'none' : 'certificate'
}

async function bodyOf(request: IncomingMessage, largest: number): Promise<Uint8Array | null> {
  const parts: Buffer[] = []
  let size = 0
  for await (const part of request) {
    size += (part as Buffer).byteLength
    if (size > largest) return null
    parts.push(part as Buffer)
  }
  return Buffer.concat(parts)
}

function send(response: ServerResponse, answer: Answer, head = false): void {
  const isText = typeof answer.body === 'string' || answer.body instanceof Uint8Array
  const bytes = answer.body instanceof Uint8Array ? answer.body : Buffer.from(answer.body === undefined ? '' : isText ? (answer.body as string) : toJson(answer.body))
  // A connection of its own for each call: a client sends a call again by itself when a connection that it used before is cut
  const headers: Record<string, string> = { connection: 'close', ...(answer.body === undefined ? {} : { 'content-type': isText ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8' }), ...answer.headers }
  if (answer.status !== 204 && answer.status !== 304) headers['content-length'] = String(bytes.byteLength)
  response.writeHead(answer.status, headers)
  response.end(head ? undefined : bytes)
}

/** The work of a `late` call. `at`: by `performance.now()`. */
interface LateWork {
  run(): void
  at: number
  timer: ReturnType<typeof setTimeout>
}

/** One set of the systems with its faults, its calls and its commands. `base` is where it is reached. */
function createSystems(options: FakeBusinessOptions & { certificateOf?: (port: number | undefined) => string | undefined }, base: () => string, start: WorldStart = {}, more: Record<string, string> = {}) {
  const now = options.now ?? (() => new Date())
  const ledgerly: Ledgerly = createLedgerly(start.ledgerly)
  const servicely: Servicely = createServicely(start.servicely)
  const yardly: Yardly = createYardly(start.yardly)
  const filely: Filely = createFilely(start.filely)
  const systems: Record<SystemName, MadeUpSystem> = { ledgerly, servicely, yardly, filely }
  const faults = new FaultQueue()
  const calls: SeenCall[] = []
  let total = 0
  let worked = 0
  const late = new Set<LateWork>()

  function doLater(run: () => void, ms: number): void {
    const pending: LateWork = { run, at: performance.now() + ms, timer: setTimeout(() => {
      late.delete(pending)
      run()
    }, ms) }
    late.add(pending)
  }

  function settle(withinMs = Infinity): number {
    const waiting = [...late].sort((a, b) => a.at - b.at)
    late.clear()
    const now = performance.now()
    let done = 0
    for (const { timer, run, at } of waiting) {
      clearTimeout(timer)
      if (at - now > withinMs) doLater(run, at - now - withinMs)
      else {
        run()
        done++
      }
    }
    return done
  }

  function reset(): void {
    for (const entry of late) clearTimeout(entry.timer)
    late.clear()
    faults.clear()
    for (const system of Object.values(systems)) system.reset()
    calls.length = 0
    total = 0
    worked = 0
  }

  const state = (): BusinessState => ({ ledgerly: ledgerly.state(), servicely: servicely.state(), yardly: yardly.state(), filely: filely.state(), calls: { total, worked }, waiting: { faults: faults.waiting(), late: late.size } })

  const help = () => ({
    what: 'Made-up business systems for tests of agents. Nothing here is a real company, person or account.',
    systems: {
      ledgerly: { url: `${base()}/ledgerly`, description: `${base()}/ledgerly/openapi.json`, signIn: { 'X-Api-Key': DEV_LEDGERLY.apiKeys, basic: DEV_LEDGERLY.basic, oauthClientCredentials: { ...DEV_LEDGERLY.oauth, tokenUrl: `${base()}/ledgerly${DEV_LEDGERLY.oauth.tokenPath}` } } },
      servicely: {
        url: `${base()}/servicely`,
        tables: Object.fromEntries(SERVICELY_TABLES.map(table => [table.name, `${base()}/servicely/api/now/table/${table.name}`])),
        fields: `${base()}/servicely/api/now/table/sys_dictionary (the fields of a table: name=<table>; a table that extends another has that one's fields too, see sys_db_object)`,
        signIn: { basic: DEV_SERVICELY.users, oauthPassword: { ...DEV_SERVICELY.oauth, tokenUrl: `${base()}/servicely${DEV_SERVICELY.oauth.tokenPath}` } },
        rights: SERVICELY_RIGHTS,
      },
      yardly: { url: `${base()}/yardly`, descriptions: YARDLY_SERVICES.map(({ path }) => `${base()}/yardly${path}?wsdl`), signIn: { 'X-Api-Key': DEV_YARDLY.apiKey, basic: DEV_YARDLY.basic, ...YARDLY_SIGN_INS, keys: `${base()}/_dev/yardly/keys` } },
      filely: { url: `${base()}/filely`, signIn: { 'X-Api-Key': DEV_FILELY.apiKeys }, largestFile: DEV_FILELY.largestFile },
    },
    faults: FAULTS,
    commands: {
      'POST /_dev/faults': '{ fault, times?, system?, method?, path?, pattern?, ms?, after_ms?, retry_after?, as? } orders a fault for the next `times` calls (1 when it is not given) to a system that match',
      'GET /_dev/faults': 'the orders that still wait',
      'DELETE /_dev/faults': 'takes every order back',
      'GET /_dev/state': 'the true state: everything that is in the systems now, and what still waits',
      'GET /_dev/calls': `the last ${CALLS_SHOWN} calls to the systems`,
      'POST /_dev/settle': '{ within_ms? } does the work of every late call now, or of those that would come within so many milliseconds',
      'POST /_dev/expire_tokens': 'every access token of Ledgerly and of Servicely ends now',
      'POST /_dev/accounts': '{ system, account } gives the access of a user, as if they had agreed on the page of its sign-in service: { access_token, refresh_token, expires_in }. Servicely has such users',
      'GET /_dev/yardly/keys': 'the client certificate and the keys to sign with that Yardly knows, and the authority of its door with TLS',
      'POST /_dev/reset': 'back to what it starts with',
      ...more,
    },
  })

  /** The pages under the server's own name; null for another path. */
  function dev(method: string, path: string, body: Uint8Array): Answer | null {
    if (path === '/healthz') return { status: 200, body: { ok: true, name: 'fake-business', pid: process.pid } }
    if (path !== '/_dev' && !path.startsWith('/_dev/')) return null
    const takes = (allowed: string[], run: () => Answer): Answer => (allowed.includes(method) ? run() : { status: 405, headers: { allow: allowed.join(', ') }, body: { error: `${path} takes ${allowed.join(', ')}` } })
    switch (path) {
      case '/_dev':
        return takes(['GET'], () => ({ status: 200, body: help() }))
      case '/_dev/state':
        return takes(['GET'], () => ({ status: 200, body: state() }))
      case '/_dev/calls':
        return takes(['GET'], () => ({ status: 200, body: { total, calls: calls.slice(-CALLS_SHOWN) } }))
      case '/_dev/faults':
        return takes(['GET', 'POST', 'DELETE'], () => {
          if (method === 'GET') return { status: 200, body: { waiting: faults.waiting() } }
          if (method === 'DELETE') return { status: 200, body: { cleared: faults.clear() } }
          const input = jsonOf(body)
          try {
            const ordered = faults.order(input === undefined ? 'not JSON' : input)
            return { status: 201, body: { ordered, waiting: faults.waiting() } }
          } catch (error) {
            if (!(error instanceof BadOrder)) throw error
            return { status: 400, body: { error: error.message, faults: FAULTS } }
          }
        })
      case '/_dev/settle':
        return takes(['POST'], () => {
          const within = body.byteLength === 0 ? {} : jsonOf(body)
          if (!isRecord(within) || Object.keys(within).some(field => field !== 'within_ms') || !(within.within_ms === undefined || (typeof within.within_ms === 'number' && within.within_ms >= 0))) return { status: 400, body: { error: 'the body is nothing, or { "within_ms": <a number of milliseconds> }' } }
          return { status: 200, body: { done: settle(within.within_ms as number | undefined) } }
        })
      case '/_dev/expire_tokens':
        return takes(['POST'], () => ({ status: 200, body: { ended: ledgerly.expireTokens() + servicely.expireTokens() } }))
      case '/_dev/accounts':
        return takes(['POST'], () => {
          const given = jsonOf(body)
          if (!isRecord(given) || typeof given.system !== 'string' || typeof given.account !== 'string' || Object.keys(given).length !== 2) return { status: 400, body: { error: 'the body is { "system": "servicely", "account": "<the name of a user>" }' } }
          if (given.system !== 'servicely') return { status: 400, body: { error: `${JSON.stringify(given.system.slice(0, 60))} has no accounts of people: servicely has` } }
          const tokens = servicely.tokensOf(given.account, now())
          return tokens ? { status: 200, headers: { 'cache-control': 'no-store' }, body: tokens } : { status: 400, body: { error: `servicely has no user ${JSON.stringify(given.account.slice(0, 60))}. It has ${Object.keys(DEV_SERVICELY.users).join(', ')}` } }
        })
      case '/_dev/yardly/keys':
        return takes(['GET'], () => {
          const { ca, client, signing } = yardlyKeys()
          return { status: 200, headers: { 'cache-control': 'no-store' }, body: { what: 'Made anew each time this program starts. They open nothing but Yardly.', ca, client, signing } }
        })
      case '/_dev/reset':
        return takes(['POST'], () => {
          reset()
          return { status: 200, body: { ok: true } }
        })
      default:
        return { status: 404, body: { error: `not here: GET ${base()}/_dev lists the commands` } }
    }
  }

  /** `path` stands below `base`. */
  async function answer(incoming: IncomingMessage, response: ServerResponse, { method, path, search, body }: Asked): Promise<void> {
    const own = dev(method, path, body)
    if (own) return send(response, own, method === 'HEAD')

    const name = SYSTEM_NAMES.find(n => path === `/${n}` || path.startsWith(`/${n}/`))
    if (!name) return send(response, { status: 404, body: { error: `no system answers at ${path.slice(0, 120)}: there is ${SYSTEM_NAMES.map(n => `/${n}`).join(', ')}, and GET ${base()}/_dev says more` } })
    const system = systems[name]
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries(incoming.headers)) headers[key] = Array.isArray(value) ? value.join(', ') : (value ?? '')
    const certificate = options.certificateOf?.(incoming.socket.remotePort)
    // whoever came over TLS finds the system at that address
    const address = certificate === undefined ? base() : base().replace(/^http:\/\/[^/]+/, `https://${incoming.headers.host}`)
    const below = path.slice(name.length + 1)
    const call: Call = { system: name, method, path: below || '/', sentPath: new URL(`${address}/${name}`).pathname + below, query: new URLSearchParams(search), headers, body, now: now(), base: `${address}/${name}`, ...(certificate !== undefined && { certificate }) }
    const entry: SeenCall = { seq: ++total, at: call.now.toISOString(), system: name, method, path: call.path + (search ? `?${search}` : ''), signIn: signInOf(headers, certificate), key: headers['idempotency-key'] ?? null, fault: null, worked: 0, status: 0 }
    calls.push(entry)
    if (calls.length > CALLS_KEPT) calls.splice(0, calls.length - CALLS_KEPT)

    const work = (at: Date = call.now): Answer => {
      entry.worked++
      worked++
      return system.handle({ ...call, now: at })
    }
    const reply = (result: Answer): void => {
      if (response.destroyed) return
      entry.status = result.status
      send(response, result, method === 'HEAD')
    }

    const fault = faults.take(call) ?? options.faultOf?.(call) ?? null
    entry.fault = fault?.fault ?? null
    if (fault) options.log?.(`[fake-business] ${fault.fault} on ${method} /${name}${call.path}`)
    switch (fault?.fault) {
      case 'error_500':
        return reply(system.failure(500, 'The system failed (the ordered fault error_500). The work was not done.'))
      case 'limit_429':
        return reply({ ...system.failure(429, 'Too many calls (the ordered fault limit_429). The work was not done.'), headers: { 'retry-after': String(fault.retry_after) } })
      case 'late': {
        doLater(() => void work(now()), fault.after_ms ?? LATE_AFTER_MS)
        return reply(system.failure(504, 'No answer in time (the ordered fault late). The work is done later.'))
      }
      case 'lost_answer':
        work()
        return void incoming.socket.destroy()
      case 'twice': {
        const first = work()
        work()
        return reply(first)
      }
      case 'slow': {
        const result = work()
        await new Promise(resolve => setTimeout(resolve, fault.ms))
        return reply(result)
      }
      case 'wrong_shape': {
        work()
        const odd = wrongShape(fault.as ?? 'json')
        return reply({ status: 200, headers: { 'content-type': odd.contentType }, body: odd.body })
      }
      default:
        return reply(work())
    }
  }

  return { faults, calls, state, settle, reset, expireTokens: () => ledgerly.expireTokens() + servicely.expireTokens(), answer }
}

interface Asked { method: string; path: string; search: string; body: Uint8Array }

const WORLD_COMMANDS = {
  'POST /_dev/worlds': '{ start? } makes a world: a set of all systems for one test, below an address of its own, with its own state, faults, calls and commands. `start` names what a system begins with: { ledgerly: { customers, invoices, refunds, suppliers }, servicely: { incident, sc_request, sysapproval_approver, kb_knowledge }, yardly: { deliveries } }',
  'GET /_dev/worlds': 'the worlds that there are',
  'DELETE /_dev/worlds/<id>': 'takes one away',
}

export async function startFakeBusiness(options: FakeBusinessOptions = {}): Promise<FakeBusiness> {
  let origin = ''
  const door = options.tlsPort === undefined ? null : createDoor(options.tlsVersions)
  const withDoor = { ...options, ...(door && { certificateOf: door.certificateOf }) }
  const main = createSystems(withDoor, () => origin, {}, WORLD_COMMANDS)
  const worlds = new Map<string, { world: World; systems: ReturnType<typeof createSystems> }>()

  function openWorld(start: WorldStart = {}): World {
    if (!isRecord(start)) throw new BadStart('start is a JSON object such as { "ledgerly": { "customers": [], "invoices": [] } }')
    const unknown = Object.keys(start).filter(name => !(SYSTEM_NAMES as readonly string[]).includes(name))
    if (unknown.length > 0) throw new BadStart(`no system is called ${unknown.map(name => JSON.stringify(name.slice(0, 60))).join(', ')}: there is ${SYSTEM_NAMES.join(', ')}`)
    if (worlds.size >= MOST_WORLDS) throw new BadStart(`there are ${MOST_WORLDS} worlds already: DELETE /_dev/worlds/<id> takes one away`)
    const id = crypto.randomUUID()
    const url = `${origin}/_worlds/${id}`
    const systems = createSystems(withDoor, () => url, start)
    const world: World = {
      id,
      url,
      urls: urlsAt(url),
      calls: systems.calls,
      state: systems.state,
      close: () => {
        // Work that waits for its time is not done any more
        systems.reset()
        worlds.delete(id)
      },
    }
    worlds.set(id, { world, systems })
    return world
  }

  function devWorlds({ method, path, body }: Asked): Answer | null {
    if (path === '/_dev/worlds') {
      if (method === 'GET') return { status: 200, body: { worlds: [...worlds.values()].map(({ world }) => ({ id: world.id, url: world.url })) } }
      if (method !== 'POST') return { status: 405, headers: { allow: 'GET, POST' }, body: { error: `${path} takes GET, POST` } }
      try {
        const input = jsonOf(body) ?? (body.byteLength === 0 ? {} : undefined)
        if (!isRecord(input) || Object.keys(input).some(field => field !== 'start')) throw new BadStart('the body is a JSON object with one field, "start"')
        const { id, url, urls } = openWorld(input.start as WorldStart | undefined)
        return { status: 201, body: { id, url, urls } }
      } catch (error) {
        if (!(error instanceof BadStart)) throw error
        return { status: 400, body: { error: error.message } }
      }
    }
    const id = /^\/_dev\/worlds\/([^/]+)$/.exec(path)?.[1]
    if (id === undefined) return null
    if (method !== 'DELETE') return { status: 405, headers: { allow: 'DELETE' }, body: { error: `${path} takes DELETE` } }
    const found = worlds.get(id)
    found?.world.close()
    return found ? { status: 200, body: { ok: true } } : { status: 404, body: { error: 'there is no such world' } }
  }

  async function answer(incoming: IncomingMessage, response: ServerResponse): Promise<void> {
    const method = (incoming.method ?? 'GET').toUpperCase()
    // The path as it was sent: `..` is not resolved, so a call cannot leave the system or the world that it names
    const raw = incoming.url ?? '/'
    const mark = raw.indexOf('?')
    const path = mark < 0 ? raw : raw.slice(0, mark)
    const search = mark < 0 ? '' : raw.slice(mark + 1)
    const body = await bodyOf(incoming, mostOf(path))
    if (body === null) return send(response, { status: 413, body: { error: `a body has at most ${mostOf(path)} bytes` } })
    const inWorld = /^\/_worlds\/([^/]*)(.*)$/.exec(path)
    if (inWorld) {
      const found = worlds.get(inWorld[1] as string)
      // A world that was taken away does no work any more, whoever still has its address
      if (!found) return send(response, { status: 404, body: { error: 'there is no such world: it was taken away, or never made' } })
      return found.systems.answer(incoming, response, { method, path: inWorld[2] || '/', search, body })
    }
    const own = devWorlds({ method, path, search, body })
    if (own) return send(response, own, method === 'HEAD')
    return main.answer(incoming, response, { method, path, search, body })
  }

  const server = createServer((incoming, response) => {
    answer(incoming, response).catch((error: unknown) => {
      if (response.destroyed) return
      options.log?.(`[fake-business] failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`)
      if (!response.headersSent) response.writeHead(500, { 'content-type': 'application/json; charset=utf-8', connection: 'close' })
      response.end(JSON.stringify({ error: `the made-up system itself failed: ${error instanceof Error ? error.message : String(error)}` }))
    })
  })
  const hostname = options.hostname ?? '127.0.0.1'
  const listen = (at: number) =>
    new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(at, hostname, () => {
        server.off('error', reject)
        resolve()
      })
    })
  const unlisten = async (): Promise<void> => {
    const closed = new Promise<void>(resolve => server.close(() => resolve()))
    server.closeAllConnections()
    await closed
  }
  await listen(options.port ?? FAKE_BUSINESS_PORT)
  const port = (server.address() as AddressInfo).port
  origin = `http://${hostname.includes(':') ? `[${hostname}]` : hostname}:${port}`

  const tlsUrl = door ? `https://localhost:${await door.open(options.tlsPort!, hostname, port)}` : null

  return {
    port,
    url: origin,
    urls: urlsAt(origin),
    tlsUrl,
    calls: main.calls,
    fault: order => main.faults.order(order),
    clearFaults: () => main.faults.clear(),
    state: main.state,
    settle: main.settle,
    expireTokens: main.expireTokens,
    reset: main.reset,
    openWorld,
    pause: unlisten,
    resume: () => listen(port),
    async stop() {
      main.reset()
      for (const { world } of [...worlds.values()]) world.close()
      await door?.close()
      if (server.listening) await unlisten()
    },
  }
}

export interface FakeBusinessArgs { port: number; tlsPort?: number; hostname: string; json: boolean }

/** `--port`, else the variable's, else 4151. */
export function parseArgs(argv: readonly string[], env: Readonly<Record<string, string | undefined>> = process.env): FakeBusinessArgs {
  const args: FakeBusinessArgs = { port: Number(env[FAKE_BUSINESS_PORT_VARIABLE] || FAKE_BUSINESS_PORT), hostname: '127.0.0.1', json: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--json') args.json = true
    else if (arg === '--port') args.port = Number(argv[++i])
    else if (arg === '--tls-port') args.tlsPort = Number(argv[++i])
    else if (arg === '--host') args.hostname = String(argv[++i])
    else throw new Error(`unknown option ${String(arg).slice(0, 40)}: the options are --port, --tls-port, --host and --json`)
  }
  for (const [name, port] of [['--port', args.port], ['--tls-port', args.tlsPort ?? 0]] as const) if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`${name} ${port} is not a port number`)
  if (!['127.0.0.1', '::1', 'localhost'].includes(args.hostname)) throw new Error(`--host ${args.hostname.slice(0, 60)} is not this machine: the made-up systems listen on 127.0.0.1 or ::1 only`)
  return args
}

if (import.meta.main) {
  const main = async () => {
    refuseOutsideDevelopment('fake-business')
    const args = parseArgs(process.argv.slice(2))
    const business = await startFakeBusiness({ port: args.port, tlsPort: args.tlsPort, hostname: args.hostname, log: line => console.log(line) })
    if (args.json) console.log(JSON.stringify({ url: business.url, ...(business.tlsUrl && { tlsUrl: business.tlsUrl }), pid: process.pid }))
    console.log(`[fake-business] listening on ${business.url}: Ledgerly at /ledgerly, Servicely at /servicely, Yardly at /yardly, Filely at /filely; the sign-ins, the faults and the commands: ${business.url}/_dev${business.tlsUrl ? `; with a client certificate: ${business.tlsUrl}` : ''}`)
    const stop = async () => {
      await business.stop()
      process.exit(0)
    }
    // (the cast: the type settings that check this file know no signal names)
    const signals = process as unknown as { on(event: 'SIGINT' | 'SIGTERM', listener: () => void): void }
    signals.on('SIGINT', () => void stop())
    signals.on('SIGTERM', () => void stop())
  }
  main().catch((error) => {
    console.error(`[fake-business] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
