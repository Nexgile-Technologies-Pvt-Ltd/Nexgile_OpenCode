/** What the routes, the door, the sweep and the runner's events share about preview addresses (SHW-1). */
import { createHash, randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { Preview, PreviewEndReason } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { previewOrigin, type PreviewsConfig } from './settings.ts'
import { markEnded, previewsOfChat, type PreviewRow } from './store.ts'

export const PREVIEWS_FLAG = 'cloud.previews'
/** Paths of ours at an address; the app never gets a request below it. */
export const PREVIEW_PATHS = '/.nexgile'

export const hashOfPass = (pass: string): Uint8Array => createHash('sha256').update(pass).digest()
export const newPass = (): string => randomBytes(32).toString('base64url')

export function previewJson(config: Pick<PreviewsConfig, 'address'>, row: PreviewRow): Preview {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    url: `${previewOrigin(config, row.name)}/`,
    port: row.port,
    sessionId: row.sessionId,
    title: row.title,
    audience: row.audience,
    namesVisitors: row.namesVisitors,
    createdBy: row.createdBy ? { userId: row.createdBy, displayName: row.createdByName } : null,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
    endReason: row.endReason,
  }
}

export type EndedBy = { actor: { type: 'user' | 'api_token' | 'system'; id: string }; userId?: string; requestId?: string | null; ip?: string | null; userAgent?: string | null }

/** Ends an address for everybody, with its row in the audit log. False when it had ended before. */
export async function endPreview(audit: AuditSink, tx: OrgTx, id: string, at: Date, reason: PreviewEndReason, by: EndedBy): Promise<boolean> {
  const ended = await markEnded(tx, id, at, reason, by.userId ?? null)
  if (!ended) return false
  const { actor, requestId = null, ip = null, userAgent = null } = by
  await audit.record({ orgId: tx.orgId, actor, action: 'preview.ended', target: { type: 'preview', id }, outcome: 'success', details: { workspace_id: ended.workspaceId, reason }, requestId, ip, userAgent }, tx)
  return true
}

/** A chat was deleted (the runner's event `session.deleted`): the addresses of its app end. */
export async function endPreviewsOfChat(audit: AuditSink, tx: OrgTx, workspaceId: string, sessionId: string, at: Date): Promise<number> {
  const ids = await previewsOfChat(tx, workspaceId, sessionId)
  for (const id of ids) await endPreview(audit, tx, id, at, 'chat_deleted', { actor: { type: 'system', id: 'runners.events' } })
  return ids.length
}
