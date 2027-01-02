/** A Runtime that knows one key, for the ways in which a call can fail and for what it is asked. That the real one answers so: `command-line.integration.ts` of apps/agent-runtime. */
import { createServer as createHttps } from 'node:https'
import { createServer, type RequestListener, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { partsOfDocument } from '@nexgile/agent-spec/documents'
import type { MissingAccess, MissingAccount, MissingBase } from '../releases.ts'

/** Made up: a real one is random. */
export const KEY = `nxr_${'made-up-key'.padEnd(43, '0')}`
export const RUN = '0199d2c4-7a51-7c3e-9b7e-2f6d1a5b8c90'

const run = {
  id: RUN, caseKey: 'INV-1\u001b[2J\u202e', package: 'refund', workflow: 'refund', state: 'waiting', startedBy: { kind: 'schedule', id: 'nightly', name: null }, isTest: true, createdAt: '2026-12-25T05:00:00.000Z', endedAt: null, deadlineAt: null, costUsd: '0.12',
  waitsFor: [
    { about: 'approval', id: 'a', role: 'finance-lead', people: ['Mia'], name: null, key: null }, { about: 'event', id: 'money', role: null, people: [], name: 'invoice-paid', key: 'INV-1' }, { about: 'time', id: 'rest', role: null, people: [], name: null, key: null },
    { about: 'worker', id: 'c', role: null, people: [], name: 'shop', key: 'get-order', until: null }, { about: 'time', id: 'save', role: null, people: [], name: null, key: 'in_use' },
  ].map((one) => ({ since: '2026-12-25T05:00:01.000Z', until: '2026-12-27T05:00:01.000Z', ...one })),
}
const called = { type: 'model.called', v: 1, step: 's3', role: 'main', usage: null }
const events = [
  ...['s1', 's2', 's3'].map((step) => ({ type: 'step.started', v: 1, step, kind: 'read' })),
  { ...called, model: { connection: 'claude', model: 'made-up-1', version: null }, costUsd: '0.12', failure: null },
  { ...called, model: null, costUsd: null, failure: 'not_set_up' },
].map((event, at) => ({ number: at + 1, at: '2026-12-25T05:00:00.000Z', actor: { kind: 'workflow' }, event, values: 'shown' }))
const error = (status: number, code: string, message: string): Answer => ({ status, body: { error: { code, message, requestId: 'request-1' } } })

/**
 * `newer`: a state, a field and an event that this command line does not know. `older`: it has no runs yet. `busy`: its database is away.
 * `forbids`: the role of the key may not do anything.
 */
export type Mode = 'good' | 'newer' | 'older' | 'busy' | 'forbids'

interface Answer {
  status: number
  body?: unknown
}
export interface Asked {
  method: string
  path: string
  /** What came as JSON. */
  json?: any
}

/** Three versions of one package, and one stop. They change as somebody changes them. */
export class Contents {
  /** What the Runtime says about the tests of a release that it activates all the same. */
  warnings: Array<{ code: string; message: string }> = []
  /** Not there in a Runtime of an older version. */
  missingAccess: MissingAccess[] | undefined = undefined
  missingKeys: string[] | undefined = undefined
  missingAccounts: MissingAccount[] | undefined = undefined
  missingBases: MissingBase[] | undefined = undefined
  /** Null: they are switched off in the area. */
  bases: Map<string, MadeUpBase> | null = new Map()
  /** What it says about the name of each new stop. Without it, it is a Runtime of before, which said nothing. */
  aboutName: { covered: boolean | null; message: string | null; didYouMean: { covers: string; id: string } | null } | undefined = undefined
  /** The Runtime has read the documents of a change only when it was asked so often. */
  looksUntilRead = 0
  /** After the next change, its database is away. */
  isAwayAfterChange = false
  releases = ['1.2.0', '1.1.0', '1.0.0'].map((version, at) => ({
    id: `0199d2c4-7a51-7c3e-9b7e-00000000000${at}`, package: 'refund', version, digest: String(at).repeat(64), signer: 'Finance', signedAt: '2026-12-24T05:00:00.000Z', state: at === 2 ? 'retired' : 'installed', stateReason: at === 2 ? 'It books\ntwice' : null,
    installedAt: '2026-12-24T06:00:00.000Z', installedBy: { id: 'k', name: 'build server' }, bytes: 1000, isActive: at === 1, activated: null, openRuns: at === 1 ? 2 : 0,
  }))
  stops = [{ stopId: STOP, covers: 'tool', id: 'book-refund', form: 'pause', allowsReserve: false, reason: 'Odd\namounts', by: 'mia', byName: 'Mia', at: '2026-12-25T05:00:00.000Z', openRuns: null as number | null, waitingRuns: 1, remindedAt: null }]
}
/** A knowledge base, and what stands in it by the names of its documents. */
export interface MadeUpBase {
  id: string
  title: string
  owner: string
  editors: string[]
  agents: string[]
  needsApproval: boolean
  inUse: number
  latest: number
  may: { search: boolean; change: boolean; set: boolean; give: boolean; approve: boolean }
  documents: Map<string, { title: string; text: string; fields?: Record<string, string[]> }>
}
export const STOP = '0199d2c4-7a51-7c3e-9b7e-0000000000aa'

const refused = (status: number, code: string, reason: string, message: string): Answer => ({ status, body: { error: { code, reason, message, requestId: 'request-1' } } })

function answerReleases(contents: Contents, path: string, { method, json }: Asked, query: URLSearchParams, bytes: Buffer): Answer | null {
  const { releases } = contents
  if (path === '' && method === 'GET') {
    // pages of two, whatever is asked for
    const after = Number(query.get('before') ?? 0)
    const found = releases.filter((one) => !query.has('package') || one.package === query.get('package'))
    return { status: 200, body: { releases: found.slice(after, after + 2), next: after + 2 < found.length ? String(after + 2) : null, space: { releases: 3, bytes: 3000 } } }
  }
  if (path === '' && method === 'POST') {
    if (bytes[0] !== 0x1f) return refused(400, 'bad_request', 'not_a_release', 'This file is no release.')
    return { status: 201, body: { release: releases[0], missingConnections: [], missingModels: [], missingReserves: ['reserve'], missingKeys: contents.missingKeys, missingAccounts: contents.missingAccounts, missingBases: contents.missingBases } }
  }
  const [, id, what] = path.split('/')
  const release = releases.find((one) => one.id === id)
  if (!release) return refused(404, 'not_found', 'not_found', 'There is no such release in this area.')
  if (method === 'GET') return { status: 200, body: release }
  if (what !== 'activate') return null
  const before = releases.find(({ isActive }) => isActive)
  if (json.instead !== undefined && json.instead !== (before?.id ?? null)) return refused(409, 'conflict', 'another_is_active', `Somebody else has activated refund ${before?.version} in the meantime. Look at it, and decide again.`)
  for (const one of releases) one.isActive = one === release
  return { status: 200, body: { release, before: before ?? null, missingReserves: [], warnings: contents.warnings, missingAccess: contents.missingAccess, missingKeys: contents.missingKeys, missingAccounts: contents.missingAccounts, missingBases: contents.missingBases } }
}

/** Each change makes a version, and a text of a comment alone cannot be read. Everything else is as in the real one, for a key with the role builder. */
function answerBases(contents: Contents, path: string, { method, json }: Asked, query: URLSearchParams): Answer | null {
  if (contents.bases === null) return null
  const seen = ({ documents, ...base }: MadeUpBase) => ({ ...base, documents: documents.size })
  const [, id, what, name] = path.split('/')
  if (id === undefined) {
    if (method === 'GET') return { status: 200, body: { bases: [...contents.bases.values()].map(seen), mayMake: true } }
    if (contents.bases.has(json.id)) return refused(409, 'conflict', 'taken', `There is a knowledge base "${json.id}" in this area already.`)
    const made: MadeUpBase = { needsApproval: false, editors: [], ...json, inUse: 0, latest: 0, may: { search: json.editors?.includes('builder') ?? false, change: json.editors?.includes('builder') ?? false, set: false, give: false, approve: false }, documents: new Map() }
    contents.bases.set(json.id, made)
    return { status: 201, body: seen(made) }
  }
  const base = contents.bases.get(id)
  if (!base) return refused(404, 'not_found', 'not_found', 'There is no such knowledge base, or it is not open to you.')
  if (what === undefined) {
    if (method === 'PATCH') Object.assign(base, json)
    return { status: 200, body: seen(base) }
  }
  const isEmpty = ({ text }: { text: string }) => text.replace(/<!--.*?-->/g, '').trim() === ''
  if (what === 'documents') return { status: 200, body: { version: base.latest, documents: [...base.documents].filter(([one, { title }]) => `${one} ${title}`.includes(query.get('search')!)).map(([one, { title }]) => ({ name: one, title })), next: null } }
  if (what === 'document') {
    const { text, fields = {} } = base.documents.get(query.get('name')!)!
    return { status: 200, body: { texts: partsOfDocument({ body: text }).parts, fields } }
  }
  if (what === 'unreadable') return { status: 200, body: { documents: [...base.documents].filter(([, one]) => isEmpty(one)).map(([one]) => ({ name: one, why: 'empty' })) } }
  if (what !== 'changes') return null
  if (method === 'POST') {
    for (const { name: one, ...document } of json.put) base.documents.set(one, document)
    for (const one of json.remove) base.documents.delete(one)
    base.latest++
    if (!base.needsApproval) base.inUse = base.latest
  }
  const isRead = contents.looksUntilRead-- <= 0
  const unreadable = [...base.documents.values()].filter(isEmpty).length
  return { status: name === undefined ? 201 : 200, body: { number: base.latest, endedAt: isRead ? '2026-12-25T05:00:00.000Z' : null, version: isRead ? base.latest : null, waiting: isRead ? 0 : 1, unreadable } }
}

function answerStops(contents: Contents, path: string, { method, json }: Asked): Answer | null {
  if (path === '' && method === 'GET') return { status: 200, body: { stops: contents.stops } }
  if (path === '' && method === 'POST') {
    if (json.covers === 'run' && json.id !== RUN) return error(404, 'not_found', 'There is no such run in this area.')
    const stop = { ...contents.stops[0]!, ...json, id: json.id ?? null, stopId: STOP.replace(/a$/, 'b'), openRuns: ['tool', 'agent'].includes(json.covers) ? null : 7, waitingRuns: 0 }
    contents.stops.push(stop)
    return { status: 201, body: { stop, ...contents.aboutName } }
  }
  if (method !== 'DELETE') return null
  const at = contents.stops.findIndex(({ stopId }) => `/${stopId}` === path)
  if (at < 0) return error(404, 'not_found', 'There is no such stop in this area.')
  contents.stops.splice(at, 1)
  return { status: 204 }
}

function answer(mode: Mode, contents: Contents, url: URL, key: string | undefined, asked: Asked, bytes: Buffer): Answer {
  const { pathname: path, searchParams } = url
  if (path === '/agents/api/v1/openapi.json') return { status: 200, body: { paths: mode === 'older' ? {} : { '/api/v1/areas/{area}/knowledge-bases': { get: {} }, '/api/v1/areas/{area}/runs': { get: {} }, '/api/v1/areas/{area}/runs/{run}': { get: {} }, '/api/v1/areas/{area}/releases/{release}': { get: {} }, '/api/v1/areas/{area}/stops': { post: {} }, '/api/v1/areas/{area}/stops/{stop}': { delete: {} } } } }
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
  const area = '/agents/api/v1/areas/finance'
  const found = mode === 'older' ? null
    : path.startsWith(`${area}/releases`) ? answerReleases(contents, path.slice(`${area}/releases`.length), asked, searchParams, bytes)
    : path.startsWith(`${area}/knowledge-bases`) ? answerBases(contents, path.slice(`${area}/knowledge-bases`.length), asked, searchParams)
    : path.startsWith(`${area}/stops`) ? answerStops(contents, path.slice(`${area}/stops`.length), asked)
    : null
  if (found) return found
  return error(404, 'not_found', path.includes('/runs/') ? 'There is no such run in this area.' : 'There is nothing at this address.')
}

export interface Double {
  /** Its address, with a path as behind a proxy of a company. */
  address: string
  port: number
  contents: Contents
  /** Every request that would change something, in order. */
  changes: Asked[]
  close(): void
}

export async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

export async function startDouble(mode: Mode = 'good', certificate?: { key: string; cert: string }): Promise<Double> {
  const contents = new Contents()
  const changes: Asked[] = []
  const listener: RequestListener = async (request, response) => {
    const parts: Buffer[] = []
    for await (const part of request) parts.push(part as Buffer)
    const bytes = Buffer.concat(parts)
    const url = new URL(request.url!, 'http://x')
    const asked: Asked = { method: request.method!, path: url.pathname, ...(request.headers['content-type'] === 'application/json' ? { json: JSON.parse(bytes.toString()) } : {}) }
    if (asked.method !== 'GET') changes.push(asked)
    const isAway = contents.isAwayAfterChange && changes.length > 0 && asked.method === 'GET'
    const { status, body } = answer(isAway ? 'busy' : mode, contents, url, request.headers.authorization, asked, bytes)
    response.writeHead(status, { 'content-type': 'application/json' }).end(body === undefined ? undefined : JSON.stringify(body))
  }
  const server = certificate ? createHttps(certificate, listener) : createServer(listener)
  const port = await listen(server)
  return { address: `${certificate ? 'https' : 'http'}://127.0.0.1:${port}/agents`, port, contents, changes, close: () => { server.closeAllConnections(); server.close() } }
}
