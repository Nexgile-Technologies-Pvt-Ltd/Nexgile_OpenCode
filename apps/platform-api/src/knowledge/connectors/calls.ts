/**
 * What a connector does with an answer (SRC-3, SRC-4, SRC-12), and calls whose problems are the sync's codes. It knows no
 * database, because the relay in a company's network (apps/relay, SRC-10) reads its systems with the same code.
 *
 * A problem that stays until somebody does something (a token that was revoked, a right that is missing) is noted, where an
 * Owner or Admin sees it, and ends the run as `unauthorized`. One that may pass (a wait that is asked for: `throttled`; no
 * answer: `unavailable`) is tried again by the sync, and is noted nowhere.
 */
import type { KnowledgeConnectionKind, KnowledgeConnectionProblem } from '@nexgile/platform-client'
import { KNOWLEDGE_EXTENSIONS, knowledgeTypeOfName } from '@nexgile/platform-client/schemas/specs-knowledge'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { BusyProblem, ConnectionProblem } from '../connections/kinds.ts'
import type { ConnectionSession, SessionRequest } from '../connections/session.ts'
import { ConnectorError } from './connector.ts'

const MAY_PASS: ReadonlySet<KnowledgeConnectionProblem> = new Set(['unreachable', 'address_unknown'])
/** One answer has this long; a large space's list of pages takes some seconds. */
const ANSWER_MS = 30_000
/** The largest answer that is read whole: a page of 5 MB, which is Confluence's limit, with its JSON around it. */
const ANSWER_MAX_BYTES = 32 * 1024 * 1024

export type Json = Record<string, unknown>
export const recordOf = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {})
export const listOf = (value: unknown): Json[] => (Array.isArray(value) ? value.filter((v): v is Json => typeof v === 'object' && v !== null) : [])
/** A text or a number as text; null when there is none. */
export const textOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : typeof value === 'number' ? String(value) : null)
export const momentOf = (value: unknown): Date | null => {
  const at = typeof value === 'string' ? new Date(value) : null
  return at && Number.isFinite(at.getTime()) ? at : null
}

const EXTENSION_OF = new Map(Object.entries(KNOWLEDGE_EXTENSIONS).map(([extension, type]) => [type as string, extension]).reverse() as Array<[string, string]>)

/** The name and type of a file as it is copied: the end of its name says more than the browser that sent it did. */
export function namedFile(name: string, mediaType: string | null): { name: string; contentType: string } {
  const known = knowledgeTypeOfName(name)
  if (known) return { name, contentType: known }
  const type = mediaType?.split(';')[0]!.trim().toLowerCase() || 'application/octet-stream'
  // draw.io's unsaved copy of a drawing is one, too, by its type
  const extension = /\.tmp$/i.test(name) ? undefined : EXTENSION_OF.get(type)
  return extension ? { name: `${name}.${extension}`, contentType: type } : { name, contentType: /\.tmp$/i.test(name) ? 'application/octet-stream' : type }
}

type ReadOptions = Pick<SessionRequest, 'maxRedirects' | 'method' | 'headers' | 'body' | 'signedFor' | 'timeoutMs'> & { signal: AbortSignal }

export interface ConnectionReader {
  session: ConnectionSession
  /** The answer with any status but 401, 429 and 5xx, for a connector that tells a 403 from a 404. */
  request(path: string, opts: SessionRequest & { signal: AbortSignal }): Promise<SafeResponse>
  /** The answer's object; null when it is not there, or not for us (403, 404). */
  get(path: string, opts: ReadOptions): Promise<Json | null>
  /** The same for what a token need not have the right to: undefined without it, and the connection works all the same. */
  getIfAllowed(path: string, opts: ReadOptions): Promise<Json | null | undefined>
  /** The bytes as they come; `not_found` when they are not there. */
  download(path: string, opts: ReadOptions): Promise<ReadableStream<Uint8Array>>
  /** The source was listed to its end: nothing is wrong any more. */
  works(): Promise<void>
}

/** `note` is told what stays wrong with the connection, and null when it works. */
export async function connectionReader(open: () => Promise<ConnectionSession>, note: (problem: KnowledgeConnectionProblem | null) => Promise<void>, kind: KnowledgeConnectionKind): Promise<ConnectionReader> {
  const calling = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call()
    } catch (err) {
      if (!(err instanceof ConnectionProblem)) throw err
      if (err instanceof BusyProblem) throw new ConnectorError('throttled', { retryAfter: err.retryAfter })
      if (MAY_PASS.has(err.code)) throw new ConnectorError('unavailable')
      await note(err.code)
      throw new ConnectorError('unauthorized')
    }
  }
  const session = await calling(open)
  if (session.kind !== kind) throw new ConnectorError('unauthorized')
  const answerOf = (res: SafeResponse): Json | null => {
    if (isMissing(res)) return null
    if (res.status !== 200) throw new ConnectorError('unavailable')
    try {
      return recordOf(res.json())
    } catch {
      throw new ConnectorError('unavailable')
    }
  }
  const asked = (path: string, opts: ReadOptions) => session.request(path, { timeoutMs: ANSWER_MS, maxBytes: ANSWER_MAX_BYTES, ...opts })
  const isMissing = (res: SafeResponse) => res.status === 403 || res.status === 404
  return {
    session,
    request: (path, opts) => calling(() => session.request(path, { timeoutMs: ANSWER_MS, ...opts })),
    get: async (path, opts) => answerOf(await calling(() => asked(path, opts))),
    async getIfAllowed(path, opts) {
      const res = await calling(() =>
        asked(path, opts).catch((err: unknown) => {
          if (err instanceof ConnectionProblem && err.code === 'rights_missing') return null
          throw err
        }),
      )
      return res ? answerOf(res) : undefined
    },
    async download(path, opts) {
      const res = await calling(() => session.request(path, { timeoutMs: ANSWER_MS, stream: true, headers: { accept: '*/*' }, ...opts }))
      if (isMissing(res)) throw new ConnectorError('not_found')
      if (res.status !== 200 || !res.stream) throw new ConnectorError('unavailable')
      return res.stream
    },
    works: () => note(null),
  }
}
