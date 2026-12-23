/**
 * What the connectors of document systems (SharePoint SRC-3, Confluence SRC-4) share: a source's connection with its
 * settings, and calls whose problems are the sync's codes.
 *
 * A problem that stays until somebody does something (a token that was revoked, a right that is missing) is written on the
 * connection, where an Owner or Admin sees it, and ends the run as `unauthorized`. One that may pass (a wait that is asked
 * for: `throttled`; no answer: `unavailable`) is tried again by the sync, and leaves the connection alone.
 */
import type { KnowledgeConnectionKind, KnowledgeConnectionProblem } from '@nexgile/platform-client'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { BusyProblem, ConnectionProblem } from '../connections/kinds.ts'
import { noteConnection, openConnection, type ConnectionDeps } from '../connections/service.ts'
import type { ConnectionSession, SessionRequest } from '../connections/session.ts'
import { ConnectorError, type SyncedSource } from './connector.ts'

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

type ReadOptions = Pick<SessionRequest, 'maxRedirects'> & { signal: AbortSignal }

export interface SourceConnection {
  session: ConnectionSession
  /** `knowledge_sources.settings`; the connector knows its shape. */
  settings: unknown
  /** The answer's object; null when it is not there, or not for us (403, 404). */
  get(path: string, opts: ReadOptions): Promise<Json | null>
  /** The bytes as they come; `not_found` when they are not there. */
  download(path: string, opts: ReadOptions): Promise<ReadableStream<Uint8Array>>
  /** The source was listed to its end: nothing is wrong any more. */
  works(): Promise<void>
}

export async function openSourceConnection(deps: ConnectionDeps, source: SyncedSource, kind: KnowledgeConnectionKind): Promise<SourceConnection> {
  const [row] = await deps.db.withOrg(
    source.orgId,
    (tx) => tx.named('knowledge.connections.of_source')<{ connectionId: string | null; settings: unknown }>`
      select connection_id as "connectionId", settings from knowledge_sources where id = ${source.sourceId} and org_id = ${source.orgId}`,
    { name: 'knowledge.connections.of_source' },
  )
  if (!row?.connectionId) throw new ConnectorError('unauthorized')
  const { connectionId, settings } = row
  const calling = async <T>(call: () => Promise<T>): Promise<T> => {
    try {
      return await call()
    } catch (err) {
      if (!(err instanceof ConnectionProblem)) throw err
      if (err instanceof BusyProblem) throw new ConnectorError('throttled', { retryAfter: err.retryAfter })
      if (MAY_PASS.has(err.code)) throw new ConnectorError('unavailable')
      await noteConnection(deps, source.orgId, connectionId, err.code)
      throw new ConnectorError('unauthorized')
    }
  }
  const session = await calling(() => openConnection(deps, source.orgId, connectionId))
  if (session.kind !== kind) throw new ConnectorError('unauthorized')
  const isMissing = (res: SafeResponse) => res.status === 403 || res.status === 404
  return {
    session,
    settings,
    async get(path, opts) {
      const res = await calling(() => session.request(path, { timeoutMs: ANSWER_MS, maxBytes: ANSWER_MAX_BYTES, ...opts }))
      if (isMissing(res)) return null
      if (res.status !== 200) throw new ConnectorError('unavailable')
      try {
        return recordOf(res.json())
      } catch {
        throw new ConnectorError('unavailable')
      }
    },
    async download(path, opts) {
      const res = await calling(() => session.request(path, { timeoutMs: ANSWER_MS, stream: true, headers: { accept: '*/*' }, ...opts }))
      if (isMissing(res)) throw new ConnectorError('not_found')
      if (res.status !== 200 || !res.stream) throw new ConnectorError('unavailable')
      return res.stream
    },
    works: () => noteConnection(deps, source.orgId, connectionId, null),
  }
}
