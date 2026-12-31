/** What the routes, the door, the sweep and the runner's events share about preview addresses (SHW-1). */
import { createHash, randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { type Preview, PREVIEW_PEOPLE_MAX, type PreviewEndReason } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { previewOrigin, type PreviewsConfig } from './settings.ts'
import { markEnded, previewsOfChat, type PreviewRow, type PreviewSort } from './store.ts'

export const PREVIEWS_FLAG = 'cloud.previews'
export const WEB_EDITOR_FLAG = 'cloud.web_editor'
/** The switch that an address goes with. */
export const flagOf = (kind: PreviewSort) => (kind === 'web_editor' ? WEB_EDITOR_FLAG : PREVIEWS_FLAG)
/** Paths of ours at an address; the app never gets a request below it. */
export const PREVIEW_PATHS = '/.nexgile'

export const hashOfPass = (pass: string): Uint8Array => createHash('sha256').update(pass).digest()
export const newPass = (): string => randomBytes(32).toString('base64url')

/** The least that OWASP names for argon2id: a guess costs a few hundredths of a second, and the door 19 MB meanwhile. */
const PASSWORD_COST = { algorithm: 'argon2id', memoryCost: 19_456, timeCost: 2 } as const
export const hashOfPassword = (password: string): Promise<string> => Bun.password.hash(password.normalize('NFC'), PASSWORD_COST)
let nobodys: Promise<string> | undefined
/** Takes as long for an address that has no password, so that nobody learns from the time whether there is one. */
export async function isPassword(password: string, hash: string | null): Promise<boolean> {
  const isRight = await Bun.password.verify(password.normalize('NFC'), hash ?? (await (nobodys ??= hashOfPassword(newPass()))))
  return isRight && hash !== null
}

export function previewJson(config: Pick<PreviewsConfig, 'address'>, row: PreviewRow): Preview {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    url: `${previewOrigin(config, row.name)}/`,
    port: row.port,
    sessionId: row.sessionId,
    title: row.title,
    branch: row.branch,
    audience: row.audience,
    people: row.people.slice(0, PREVIEW_PEOPLE_MAX),
    namesVisitors: row.namesVisitors,
    inPullRequest: row.inPullRequest,
    createdBy: row.createdBy ? { userId: row.createdBy, displayName: row.createdByName } : null,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
    endReason: row.endReason,
    revision: row.revision,
  }
}

export type EndedBy = { actor: { type: 'user' | 'api_token' | 'system'; id: string }; userId?: string; requestId?: string | null; ip?: string | null; userAgent?: string | null }

/** Ends an address for everybody, with its row in the audit log. False when it had ended before. */
export async function endPreview(audit: AuditSink, tx: OrgTx, id: string, at: Date, reason: PreviewEndReason, by: EndedBy): Promise<boolean> {
  const ended = await markEnded(tx, id, at, reason, by.userId ?? null)
  if (!ended) return false
  const { actor, requestId = null, ip = null, userAgent = null } = by
  await audit.record({ orgId: tx.orgId, actor, action: 'preview.ended', target: { type: 'preview', id }, outcome: 'success', details: { workspace_id: ended.workspaceId, reason, ...(ended.kind === 'web_editor' && { kind: ended.kind }) }, requestId, ip, userAgent }, tx)
  return true
}

/** A chat was deleted (the runner's event `session.deleted`): the addresses of its app end. */
export async function endPreviewsOfChat(audit: AuditSink, tx: OrgTx, workspaceId: string, sessionId: string, at: Date): Promise<number> {
  const ids = await previewsOfChat(tx, workspaceId, sessionId)
  for (const id of ids) await endPreview(audit, tx, id, at, 'chat_deleted', { actor: { type: 'system', id: 'runners.events' } })
  return ids.length
}
