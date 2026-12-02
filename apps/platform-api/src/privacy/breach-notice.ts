/**
 * The breach notice (OPS-07 step 8, step 4 of docs/runbooks/data-breach.md): `bun run admin breach-notice` tells every
 * owner of each affected organisation, through PLT-12, that a security incident affected its data. The notification
 * `privacy.breach_notice` is mandatory (in-app and email; no preference turns the email off) and carries only the
 * incident's reference, when it was found and the kinds of data; the details follow from support, with the text Aryan
 * approves (OPS-09's comms templates).
 *
 * Without `send` nothing is written: the result says how many owners each organisation has, so the operator checks the
 * list first. Every organisation is checked before anything is sent, so a wrong id sends nothing. With `send`, each
 * organisation's notice and its `admin.breach_notice_sent` audit row are one transaction of that organisation; the
 * notice's dedupe key is the incident and the organisation, so running the command again for the same incident tells
 * nobody twice (and writes no second audit row).
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import type { Notifier } from '../notifications/notify.ts'

export const BREACH_DATA_KINDS = ['personal', 'customer-content', 'credential'] as const
export type BreachDataKind = (typeof BREACH_DATA_KINDS)[number]

/** An incident's reference as the incident timeline names it: letters, digits, `.`, `_` and `-`, at most 64. */
export const INCIDENT_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

export interface BreachNotice {
  orgIds: string[]
  incident: string
  /** When Nexgile found the incident (the runbook's discovery time). */
  detectedAt: Date
  data: BreachDataKind[]
  /** The operator's email address: the audit row's actor. */
  operator: string
  /** False: only count the owners. */
  send: boolean
}

export interface BreachNoticeResult {
  orgId: string
  owners: number
  /** Owners told by this run: 0 without `send`, or when this incident's notice already reached them. */
  told: number
}

export interface BreachNoticeDeps {
  db: Db
  audit: AuditSink
  notifier: Notifier
}

/** An organisation id that names no organisation; nothing was sent. */
export class BreachNoticeOrgNotFound extends Error {
  override readonly name = 'BreachNoticeOrgNotFound'
}

async function ownersOf(tx: OrgTx, orgId: string): Promise<string[] | null> {
  const org = await tx.named('breach_notice.org')<{ id: string }>`select id from organizations where id = ${orgId}`
  if (!org[0]) return null
  const rows = await tx.named('breach_notice.owners')<{ user_id: string }>`select user_id from memberships where org_id = ${orgId} and role = 'owner' order by user_id`
  return rows.map((r) => r.user_id)
}

export async function sendBreachNotice(deps: BreachNoticeDeps, notice: BreachNotice): Promise<BreachNoticeResult[]> {
  const orgIds = [...new Set(notice.orgIds.map((id) => id.toLowerCase()))]
  const counted: BreachNoticeResult[] = []
  for (const orgId of orgIds) {
    const owners = await deps.db.withOrg(orgId, (tx) => ownersOf(tx, orgId), { name: 'breach_notice.count' })
    if (!owners) throw new BreachNoticeOrgNotFound(`no organisation has the id ${orgId}`)
    counted.push({ orgId, owners: owners.length, told: 0 })
  }
  if (!notice.send) return counted
  const results: BreachNoticeResult[] = []
  for (const { orgId } of counted) {
    results.push(
      await deps.db.withOrg(
        orgId,
        async (tx) => {
          const owners = (await ownersOf(tx, orgId)) ?? []
          const sent = await deps.notifier.notify(tx, {
            type: 'privacy.breach_notice',
            orgId,
            recipients: owners,
            payload: { incident: notice.incident, detectedAt: notice.detectedAt.toISOString(), data: notice.data },
            dedupeKey: `privacy.breach_notice:${notice.incident}:${orgId}`,
          })
          const told = Math.max(sent.created, sent.queuedEmails)
          if (told > 0) {
            await deps.audit.record(
              {
                action: 'admin.breach_notice_sent',
                orgId,
                actor: { type: 'operator', id: notice.operator },
                target: { type: 'organization', id: orgId },
                outcome: 'success',
                details: { incident: notice.incident, owners: told, data: notice.data },
              },
              tx,
            )
          }
          return { orgId, owners: owners.length, told }
        },
        { name: 'breach_notice.send' },
      ),
    )
  }
  return results
}
