/**
 * SRC-13 (#916): the address of a project for forwarded emails. It is the project's key and random letters, so nobody finds
 * one by trying, and a new one says nothing about the one before. Who may send there is decided by who sends (receive.ts):
 * the address alone lets nobody in.
 */
import { randomInt } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import type { KnowledgeMailAddress } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { KnowledgeActor } from '../files.ts'

/** Letters and digits that nobody mixes up when they type an address: no 0 and o, no 1, i and l. */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'
const RANDOM_LETTERS = 12

/** What an address of a project ends with (also the one for its feedback, feedback/mail/address.ts). */
export const randomLetters = (): string => Array.from({ length: RANDOM_LETTERS }, () => LETTERS[randomInt(LETTERS.length)]).join('')
const newLocalPart = (key: string): string => `${key.toLowerCase()}-${randomLetters()}`

export interface MailAddressRow {
  localPart: string
  folderId: string | null
  createdAt: Date
  createdBy: string | null
}

export async function findMailAddress(tx: OrgTx, projectId: string, opts: { lock?: boolean } = {}): Promise<MailAddressRow | null> {
  const [row] = await tx.named('knowledge.mail.address')<MailAddressRow>`
    select local_part as "localPart", folder_id as "folderId", created_at as "createdAt", created_by as "createdBy" from knowledge_mail_addresses
    where org_id = ${tx.orgId} and project_id = ${projectId} ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export const mailAddressJson = (row: MailAddressRow, domain: string): KnowledgeMailAddress => ({ address: `${row.localPart}@${domain}`, createdAt: row.createdAt.toISOString(), createdBy: row.createdBy })

/**
 * The project's address: the one it has, or a new one where it has none, or where `replace` names the one it has. Two people
 * who change it at once make one new address: the second one named one that is gone, and gets the new one.
 */
export async function makeMailAddress(tx: OrgTx, audit: AuditSink, actor: KnowledgeActor, projectId: string, opts: { domain: string; replace: string | undefined; mayChange: boolean }): Promise<MailAddressRow> {
  // whoever comes second waits here, also while there is no row to lock
  const [project] = await tx.named('knowledge.mail.project')<{ key: string }>`select key from spec_projects where id = ${projectId} and org_id = ${tx.orgId} for no key update`
  if (!project) throw new ApiError('not_found')
  const before = await findMailAddress(tx, projectId, { lock: true })
  const replaces = before !== null && opts.replace?.trim().toLowerCase() === `${before.localPart}@${opts.domain}`
  if (before && !replaces) return before
  if (before && !opts.mayChange) throw new ApiError('forbidden', 'Only an Owner or Admin of the project gives it another address.')
  const localPart = newLocalPart(project.key)
  await tx.named('knowledge.mail.make')`
    insert into knowledge_mail_addresses (org_id, project_id, local_part, created_by) values (${tx.orgId}, ${projectId}, ${localPart}, ${actor.userId})
    on conflict (org_id, project_id) do update set local_part = excluded.local_part, created_by = excluded.created_by, created_at = now()`
  await record(tx, audit, actor, projectId, { action: 'specs.knowledge.mail_address_made', details: { project_id: projectId, replaced: before !== null } })
  return (await findMailAddress(tx, projectId))!
}

/** Takes the address away; the emails that came stay as files. */
export async function removeMailAddress(tx: OrgTx, audit: AuditSink, actor: KnowledgeActor, projectId: string): Promise<void> {
  const gone = await tx.named('knowledge.mail.remove')`delete from knowledge_mail_addresses where org_id = ${tx.orgId} and project_id = ${projectId} returning 1`
  if (gone.length > 0) await record(tx, audit, actor, projectId, { action: 'specs.knowledge.mail_address_removed', details: { project_id: projectId } })
}

type Change = { action: 'specs.knowledge.mail_address_made'; details: { project_id: string; replaced: boolean } } | { action: 'specs.knowledge.mail_address_removed'; details: { project_id: string } }

async function record(tx: OrgTx, audit: AuditSink, actor: KnowledgeActor, projectId: string, change: Change): Promise<void> {
  await audit.record(
    { ...change, orgId: tx.orgId, actor: { type: 'user', id: actor.userId }, target: { type: 'spec_project', id: projectId }, outcome: 'success', requestId: actor.meta?.requestId ?? null, ip: actor.meta?.ip ?? null, userAgent: actor.meta?.userAgent ?? null },
    tx,
  )
}
