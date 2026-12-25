/** A Runtime that knows one key, for the ways in which a call can fail. That the real one answers so: `command-line.integration.ts` of apps/agent-runtime. */
import { createServer as createHttps } from 'node:https'
import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/** Made up: a real one is random. */
export const KEY = `nxr_${'made-up-key'.padEnd(43, '0')}`
export const RUN = '0199d2c4-7a51-7c3e-9b7e-2f6d1a5b8c90'

const run = {
  id: RUN, caseKey: 'INV-1\u001b[2J\u202e', package: 'refund', workflow: 'refund', state: 'waiting', startedBy: { kind: 'schedule', id: 'nightly', name: null }, isTest: true, createdAt: '2026-12-25T05:00:00.000Z', endedAt: null, deadlineAt: null, costUsd: '0.12',
  waitsFor: [{ about: 'approval', id: 'a', role: 'finance-lead', people: ['Mia'], since: '2026-12-25T05:00:01.000Z', until: '2026-12-27T05:00:01.000Z' }],
}
const events = Array.from({ length: 3 }, (_, at) => ({ number: at + 1, at: '2026-12-25T05:00:00.000Z', actor: { kind: 'workflow' }, event: { type: 'step.started', v: 1, step: `s${at + 1}`, kind: 'read' }, values: 'shown' }))
const error = (status: number, code: string, message: string) => ({ status, body: { error: { code, message, requestId: 'request-1' } } })

/**
 * `newer`: a state, a field and an event that this command line does not know. `older`: it has no runs yet. `busy`: its database is away.
 * `forbids`: the role of the key may not do anything.
 */
export type Mode = 'good' | 'newer' | 'older' | 'busy' | 'forbids'

function answer(mode: Mode, url: URL, key: string | undefined): { status: number; body: unknown } {
  const { pathname: path, searchParams } = url
  if (path === '/agents/api/v1/openapi.json') return { status: 200, body: { paths: mode === 'older' ? {} : { '/api/v1/areas/{area}/runs': { get: {} }, '/api/v1/areas/{area}/runs/{run}': { get: {} } } } }
  if (key !== `Bearer ${KEY}`) return error(401, 'not_signed_in', 'This access key is not known here, or it has ended.')
  if (path === '/agents/api/v1/me') return { status: 200, body: { kind: 'access_key', id: 'k', name: 'build server', email: null, areas: [{ id: 'finance', name: 'Finance', roles: ['operator'] }], version: mode === 'newer' ? '9.0.0' : '0.0.0' } }
  if (mode === 'busy') return error(503, 'unavailable', 'The Runtime cannot reach its database now. Try again in a moment.')
  if (mode === 'forbids') return error(403, 'forbidden', 'This needs the role operator in this area.')
  const shown = mode === 'newer' ? { ...run, state: 'thinking', mood: 'good' } : run
  if (mode !== 'older' && path === '/agents/api/v1/areas/finance/runs') return { status: 200, body: { runs: [shown], next: null } }
  if (mode !== 'older' && path === `/agents/api/v1/areas/finance/runs/${RUN}`) return { status: 200, body: { ...shown, release: { version: '1.0.0', digest: 'd'.repeat(64), state: 'installed' }, error: null } }
  if (mode !== 'older' && path === `/agents/api/v1/areas/finance/runs/${RUN}/events`) {
    // two pages, as for a long run
    const after = Number(searchParams.get('after'))
    const page = events.slice(after, after + 2).map((line) => (mode === 'newer' ? { ...line, event: { ...line.event, type: 'step.dreamed' } } : line))
    return { status: 200, body: { events: page, people: {}, keys: {}, state: 'waiting', more: after + 2 < events.length } }
  }
  return error(404, 'not_found', path.includes('/runs/') ? 'There is no such run in this area.' : 'There is nothing at this address.')
}

export interface Double {
  /** Its address, with a path as behind a proxy of a company. */
  address: string
  port: number
  close(): void
}

export async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

export async function startDouble(mode: Mode = 'good', certificate?: { key: string; cert: string }): Promise<Double> {
  const listener: RequestListener = (request, response) => {
    const { status, body } = answer(mode, new URL(request.url!, 'http://x'), request.headers.authorization)
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  }
  const server = certificate ? createHttps(certificate, listener) : createServer(listener)
  const port = await listen(server)
  return { address: `${certificate ? 'https' : 'http'}://127.0.0.1:${port}/agents`, port, close: () => { server.closeAllConnections(); server.close() } }
}
