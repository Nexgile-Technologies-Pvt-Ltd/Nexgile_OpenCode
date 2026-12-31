/** How an adapter reaches its system: over a ready connection of the catalogue, or over a document system from which knowledge bases read. */
import { googleReasonOf } from '@nexgile/document-systems/google-drives'
import type { SystemAnswer, SystemSession } from '@nexgile/document-systems/session'
import { BusyProblem } from '@nexgile/document-systems/problems'
import type { JsonObject } from '../../contracts/index.ts'
import { LinkedRefused } from '../../contracts/linked-files.ts'
import type { ReadsAs } from '../app/connector.ts'
import { siteOf } from '../document-systems/settings.ts'
import { CallFailure } from '../failure.ts'
import type { AsksBox } from './box.ts'
import { type Asks, type PartCame, partIn, pathOf, type Query, rangeOf, virusIn, type Way, wrongPlace } from './way.ts'

/** The part of an app at which its files are asked for. */
const AT: Readonly<Record<string, { api: string; store: string }>> = { 'microsoft-365': { api: 'api', store: 'files' }, 'google-workspace': { api: 'drive', store: 'files' }, box: { api: 'api', store: 'files' } }

/** In a description, what somebody has said stands behind a name. */
const requestOf = ({ fixed, said }: Way): { path: string; values: JsonObject } => ({ path: fixed.map((part, at) => part + (at < said.length ? `{said_${at}}` : '')).join(''), values: Object.fromEntries(said.map((one, at) => [`said_${at}`, one])) })

export function asksOfApp({ ask, mayRead }: ReadsAs, app: string): AsksBox {
  const { api, store } = AT[app]!
  const came = async (work: () => ReturnType<ReadsAs['ask']>, from: number, to: number): Promise<PartCame> => {
    try {
      const { status, file, headerOf } = await work()
      if (status === 404 || status === 412 || status === 416 || file === null) return { kind: 'other' }
      const headers = new Headers()
      for (const name of ['content-range', 'content-length']) if (headerOf(name) !== null) headers.set(name, headerOf(name)!)
      return await partIn({ status, headers, body: new Response(file.bytes as Uint8Array<ArrayBuffer>).body }, from, to)
    } catch (error) {
      // it was asked for a part, and everything is on its way
      if (error instanceof CallFailure && error.code === 'too_large') return { kind: 'whole' }
      throw error
    }
  }
  return {
    mayRead: ({ drive }) => mayRead({ library: drive }),
    async json(way, query = {}) {
      const { path, values } = requestOf(way)
      const { status, value } = await ask({ method: 'GET', at: api, path, query: { ...query } }, values, { takes: [404] })
      return status === 404 ? null : (value as JsonObject)
    },
    async leadsTo(way, from, to) {
      const { path, values } = requestOf(way)
      const { status, headerOf } = await ask({ method: 'GET', at: api, path, headers: { range: rangeOf(from, to) } }, values, { takes: [302] })
      if (status === 202) return null
      const link = headerOf('location')
      if (link === null) throw new TypeError('The system did not say where the file lies.')
      return link
    },
    part(at, from, to) {
      const headers = { range: rangeOf(from, to) }
      const how = { asFile: to - from, takes: [404, 412, 416] }
      if ('address' in at) return came(() => ask({ method: 'GET', at: store, path: '/', headers }, {}, { ...how, link: at.address }), from, to)
      const { path, values } = requestOf(at.way)
      return came(() => ask({ method: 'GET', at: api, path, query: { ...at.query }, headers }, values, how), from, to)
    },
  }
}

const withQuery = (path: string, query: Query): string => (Object.keys(query).length === 0 ? path : `${path}?${new URLSearchParams(query).toString()}`)
const PART_MS = 60_000

/** `sites`: those of SharePoint that the settings of the connection name. Null: they name none. */
export function asksOfSession(session: SystemSession, sites: readonly string[] | null, signal?: AbortSignal): Asks {
  const refused = (answer: SystemAnswer): LinkedRefused => {
    if (googleReasonOf(answer) === 'cannotDownloadAbusiveFile') return virusIn('this file')
    return new LinkedRefused('not_allowed', `The account of the connection may not read this (HTTP ${answer.status}).`)
  }
  const patient = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work()
    } catch (error) {
      if (error instanceof BusyProblem) throw new LinkedRefused('away', error.message, /^\d+$/.test(error.retryAfter ?? '') ? Number(error.retryAfter) * 1000 : null)
      throw error
    }
  }
  return {
    mayRead({ site }) {
      if (sites !== null && !sites.some((one) => siteOf(one) === siteOf(site))) throw wrongPlace(`The settings of the connection do not name the site ${site}, so nothing is read there.`)
    },
    json: (way, query = {}) => patient(async () => {
      const answer = await session.request(withQuery(pathOf(way), query), { ...(signal && { signal }) })
      if (answer.status === 404) return null
      if (answer.status !== 200) throw refused(answer)
      const value = answer.json()
      if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new LinkedRefused('away', 'The system gave an answer that nobody can read.')
      return value as JsonObject
    }),
    part: (at, from, to) => patient(async (): Promise<PartCame> => {
      const ends = AbortSignal.any([AbortSignal.timeout(PART_MS), ...(signal ? [signal] : [])])
      const isSigned = 'way' in at
      const answer = await session.request(isSigned ? withQuery(pathOf(at.way), at.query ?? {}) : at.address, { headers: { accept: '*/*', range: rangeOf(from, to) }, stream: true, signal: ends, ...(!isSigned && { unsigned: true }) })
      // an address that has ended says so with 401 or 403, and with a page
      if (!isSigned && [401, 403, 404, 410].includes(answer.status)) return { kind: 'other' }
      if (answer.status >= 400 && ![404, 412, 416].includes(answer.status)) throw refused(answer)
      return partIn({ status: answer.status, headers: answer.headers, body: (answer.stream ?? null) as Response['body'] }, from, to)
    }).catch((error: unknown) => {
      signal?.throwIfAborted()
      if (error instanceof Error && error.name === 'TimeoutError') throw new LinkedRefused('away', 'The system did not give this part of the file in time.')
      throw error
    }),
  }
}
