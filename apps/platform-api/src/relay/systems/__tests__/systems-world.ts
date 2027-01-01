/**
 * What the database tests of the systems in a company's network share (MCH-12): the relay's world with the switch on, a workspace whose
 * runner registered, platform-api listening on ports of this process, one or more copies of it, and both ends of a connection, written a
 * second time from the words of the protocol.
 */
import type { RelayOrder, RelaySystem, RelaySystemsBody, RulePlaceRef } from '@nexgile/platform-client'
import { SYSTEMS_TUNNEL_PATH } from '@nexgile/platform-client/internal'
import { TunnelFailed, TunnelStream } from '@nexgile/tunnel'
import type { AppDeps } from '../../../http/deps.ts'
import { MemoryRateLimitStore } from '../../../http/middleware/rate-limit.ts'
import { A, w } from '../../../knowledge/__tests__/sync-world.ts'
import { startServers, WebSocketRouteRegistry, type RunningServers } from '../../../server.ts'
import { clearGit, closeGitWorld, openGitWorld, workspaceWith, type Running } from '../../__tests__/git-world.ts'
import type { MadeUpRelay, Wrong } from '../../__tests__/made-up-relay.ts'
import { app, call, flip, isSystemsOn, ok, paired, relays } from '../../__tests__/relay-world.ts'
import { RelayService } from '../../service.ts'
import { takenHosts } from '../rules.ts'
import { relayTunnelRoute, runnerTunnelRoute } from '../sockets.ts'

export { A, B, log, P, w } from '../../../knowledge/__tests__/sync-world.ts'
export { app, call, flip, ok, paired, relays } from '../../__tests__/relay-world.ts'
export { workspaceWith } from '../../__tests__/git-world.ts'

export const FLAG = 'cloud.private_network'
export const SETS = 'cloud.rule_sets'
/** Tests wait less. */
export const LIMITS = { lineMs: 1_500, askMs: 1_000, lookMs: 300 }

/** One copy of platform-api that listens. */
export interface Copy {
  relays: RelayService
  servers: RunningServers
  publicUrl: string
  internalUrl: string
  stop(): Promise<void>
}
const copies: Copy[] = []

function listen(service: RelayService): Copy {
  const config = { ...app.deps.config, host: '127.0.0.1', port: 0, internalHost: '127.0.0.1', internalPort: 0 }
  const deps: AppDeps = { ...app.deps, config, relays: service }
  const [webSockets, internalWebSockets] = [new WebSocketRouteRegistry(), new WebSocketRouteRegistry()]
  webSockets.register(relayTunnelRoute(deps))
  internalWebSockets.register(runnerTunnelRoute(deps))
  const servers = startServers({ deps, publicApp: app.publicApp, internalApp: app.internalApp, webSockets, internalWebSockets })
  const copy: Copy = {
    relays: service,
    servers,
    publicUrl: `http://127.0.0.1:${servers.public.port}`,
    internalUrl: `http://127.0.0.1:${servers.internal!.port}`,
    async stop() {
      await service.systems.tunnels.close()
      servers.forceClose()
    },
  }
  copies.push(copy)
  return copy
}

export let first: Copy

export async function openSystemsWorld(slug: string): Promise<void> {
  await openGitWorld(slug, { systems: { enabled: isSystemsOn, isTaken: (host) => takenHosts(w.config)(host), rateLimitStore: new MemoryRateLimitStore({ now: () => w.clock.now, cleanupIntervalMs: 0 }), limits: LIMITS } })
  await flip(FLAG, true)
  first = listen(relays)
}
/** A second copy of platform-api on the same database, as they run beside each other. */
export function anotherCopy(limits: object = LIMITS): Copy {
  const deps = (relays as unknown as { deps: ConstructorParameters<typeof RelayService>[0] }).deps
  return listen(new RelayService({ ...deps, systems: { ...deps.systems!, limits } }))
}
export async function closeSystemsWorld(): Promise<void> {
  for (const copy of copies.splice(0)) await copy.stop()
  await closeGitWorld()
}
export async function clearSystems(): Promise<void> {
  await clearGit()
  await w.t.admin`delete from relays`
  await w.t.admin`delete from relay_system_uses`
  await w.t.admin`delete from org_rule_set_places`
  await w.t.admin`delete from org_rule_sets`
  await flip(FLAG, true)
  await flip(SETS, true)
}

// ── sets of rules (CTL-6) ────────────────────────────────────────────────────

/** A set of rules, and where it is given to. */
export async function ruleSet(name: string, ...to: RulePlaceRef[]): Promise<{ id: string; give(...to: RulePlaceRef[]): Promise<void>; takeAll(): Promise<void>; remove(): Promise<void> }> {
  const { id } = ok(await call('POST', '/rule-sets', { name, rules: { mergeWhenReady: false } }), 201) as { id: string }
  const places = async () => ok(await call('GET', `/rule-sets/${id}/places`)).items as { placeId: string }[]
  const give = async (...more: RulePlaceRef[]) => void ok(await call('POST', `/rule-sets/${id}/places`, { to: more }))
  if (to.length > 0) await give(...to)
  return {
    id,
    give,
    async takeAll() {
      for (const place of await places()) ok(await call('DELETE', `/rule-sets/${id}/places/${place.placeId}`), 204)
    },
    remove: async () => void ok(await call('DELETE', `/rule-sets/${id}?expectedVersion=1&evenInUse=true`), 204),
  }
}

// ── what a relay offers ──────────────────────────────────────────────────────

export const PACKAGES: RelaySystem = { ref: 'packages', kind: 'http', name: 'Package server', address: 'http://packages.acme.internal:8081', hosts: ['packages.acme.internal'], port: 8081, reads: true, limited: false, signsIn: true, problem: null }
export const DATABASE: RelaySystem = { ref: 'orders-db', kind: 'tcp', name: 'orders-db', address: 'db.acme.internal:5432', hosts: ['db.acme.internal', '10.1.2.3'], port: 5432, reads: false, limited: false, signsIn: false, problem: null }

export const tell = (relay: MadeUpRelay, systems: RelaySystem[], over: Partial<RelaySystemsBody> = {}, wrong: Wrong = {}) =>
  relay.send('PUT', '/api/v1/relay/systems', JSON.stringify({ version: '1.4.0', systems, authority: null, ...over }), wrong)

/** A relay that offers these systems and was heard of a moment ago. */
export async function offering(...systems: RelaySystem[]): Promise<{ id: string; relay: MadeUpRelay }> {
  const made = await paired()
  const told = await tell(made.relay, systems)
  if (told.status !== 200) throw new Error(`answered ${told.status} ${JSON.stringify(told.body)}`)
  return made
}

export const list = async (query = '') => ok(await call('GET', `/network/systems${query}`))
export async function open(name: string, access: object = { openFor: 'all' }): Promise<any> {
  const system = (await list('?limit=100')).items.find((s: { name: string }) => s.name === name)
  if (!system) throw new Error(`there is no ${name}`)
  return ok(await call('PUT', `/network/systems/${system.id}/access`, { version: system.version, ...access })).system
}

let running = 0
/** A workspace with a runner, and the repositories that it works in. */
export async function workspace(repositories = 1): Promise<Running & { repositoryIds: string[] }> {
  const repositoryIds: string[] = []
  const [installation] = await w.t.admin<{ id: string }[]>`select id from git_installations where org_id = ${A} limit 1`
  const installationId = installation?.id ?? crypto.randomUUID()
  if (!installation) {
    await w.t.admin`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection) values (${installationId}, ${A}, 'github', ${String(700_000 + running)}, 'plant', 'Organization', 'all')`
  }
  for (let i = 0; i < repositories; i++) {
    const id = crypto.randomUUID()
    running++
    await w.t.admin`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, clone_url, html_url, private, synced_at) values (${id}, ${A}, ${installationId}, 'github', ${String(800_000 + running)}, ${`plant/repo-${running}`}, 'main', ${`https://github.com/plant/repo-${running}.git`}, ${`https://github.com/plant/repo-${running}`}, true, now())`
    repositoryIds.push(id)
  }
  return { ...(await workspaceWith(repositoryIds)), repositoryIds }
}

/** The machine of a thread of that workspace (MCH-1), with a runner of its own. */
export async function machineOfThread(of: string): Promise<Running> {
  const machine = await workspace()
  await w.t.admin`delete from workspace_repositories where workspace_id = ${machine.id}`
  await w.t.admin`update workspaces set kind = 'thread', thread_of = ${of} where id = ${machine.id}`
  return machine
}

// ── the two ends ─────────────────────────────────────────────────────────────

const streamOver = (url: string, headers: Record<string, string>, first?: string): Promise<TunnelStream> =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(url.replace(/^http/, 'ws'), { headers } as never)
    socket.binaryType = 'nodebuffer' as never
    const stream = new TunnelStream({ send: (m) => void (socket.readyState === WebSocket.OPEN && socket.send(m as never)), close: () => socket.close(1000) })
    stream.on('error', () => undefined)
    socket.onopen = () => {
      if (first) socket.send(first)
      resolve(stream)
    }
    socket.onmessage = ({ data }: MessageEvent<string | Buffer>) => stream.heard(data)
    socket.onclose = () => stream.lost()
    socket.onerror = () => reject(new Error('the line was refused'))
  })

/** A program's connection, as the runner opens it. */
export const dial = (session: string, host: string, port: number, opts: { person?: string | null; copy?: Copy } = {}): Promise<TunnelStream> =>
  streamOver(`${(opts.copy ?? first).internalUrl}${SYSTEMS_TUNNEL_PATH}`, { authorization: `Bearer ${session}` }, JSON.stringify({ t: 'open', host, port, person: opts.person ?? null }))

/** What a program hears when it is turned down; null: it is open. */
export async function refusalOf(line: Promise<TunnelStream>): Promise<{ code: string; note: string | null } | null> {
  const stream = await line
  try {
    await stream.opened
    return null
  } catch (err) {
    if (err instanceof TunnelFailed) return { code: err.code, note: err.note }
    throw err
  }
}

export type TunnelOrder = Extract<RelayOrder, { do: 'tunnel' }>
export interface Serving {
  orders: TunnelOrder[]
  stop(): Promise<void>
}
/** The relay's program: it asks for work, and opens the line of each connection. `copyOf`: which copy the load balancer gives a line to. */
export function serving(relay: MadeUpRelay, answer: (line: TunnelStream, order: TunnelOrder) => unknown, copyOf: (nth: number) => Copy = () => first): Serving {
  const orders: TunnelOrder[] = []
  const stopping = new AbortController()
  const work = (async () => {
    while (!stopping.signal.aborted) {
      const sent = await relay.work({ free: 0, freeTunnels: 50 }, {}, stopping.signal).catch(() => null)
      for (const order of (sent?.body?.orders ?? []) as TunnelOrder[]) {
        orders.push(order)
        void (async () => {
          for (let nth = 0; nth < 3; nth++) {
            const path = `/api/v1/relay/tunnels/${order.id}`
            const line = await streamOver(`${copyOf(nth).publicUrl}${path}`, relay.headersOf('GET', path, '')).catch(() => null)
            if (!line) return
            const word = await new Promise<string>((resolve) => {
              const heard = line.heard.bind(line)
              line.heard = (message) => {
                line.heard = heard
                resolve(typeof message === 'string' ? (JSON.parse(message) as { t: string }).t : 'bytes')
                heard(message)
              }
              line.once('close', () => resolve('closed'))
            })
            if (word === 'closed') return
            if (word === 'elsewhere') {
              line.destroy()
              continue
            }
            return answer(line, order)
          }
        })()
      }
    }
  })()
  return {
    orders,
    stop: async () => {
      stopping.abort()
      await work
    },
  }
}

/** A system that says back what it hears. */
export const echo = (line: TunnelStream) => {
  line.say({ t: 'ready' })
  line.pipe(line)
}

export async function read(stream: TunnelStream, bytes: number): Promise<Buffer> {
  const parts: Buffer[] = []
  let n = 0
  while (n < bytes) {
    const part = stream.read() as Buffer | null
    if (part) {
      parts.push(part)
      n += part.length
    } else if (stream.destroyed || stream.readableEnded) break
    else await new Promise<void>((resolve) => stream.once('readable', resolve).once('close', resolve).once('end', resolve))
  }
  return Buffer.concat(parts)
}

export const until = async (what: () => unknown, ms = 5_000): Promise<void> => {
  for (const end = Date.now() + ms; Date.now() < end; await Bun.sleep(20)) if (await what()) return
  throw new Error('it did not come about')
}
