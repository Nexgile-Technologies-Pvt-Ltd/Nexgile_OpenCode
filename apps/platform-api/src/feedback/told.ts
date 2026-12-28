/**
 * FDB-3: what became of the message to one person (`feedback_told`), and the end of an address
 * (docs/specs/feedback.md#when-it-is-live).
 *
 * The email sender asks before each email whether it may still go out (`mayStillTell`) and writes what became of it in the
 * same transaction as its own outbox row (`noteTold`), so the page never says "sent" of one that was not, and an email whose
 * theme came back, or whose address was deleted meanwhile, stays here.
 *
 * An address goes 90 days after the message (`forgetToldAddresses`, daily), or at once: the person uses the link in the
 * email (`stopTelling`), an Editor deletes it on the feedback's page, or support does with `feedback-find --erase`
 * (`forgetAddress`). The copies in the outbox go with the job `feedback.forget_emails`, which knows ids only.
 */
import { createJobQueue, type Db, type OrgTx, type Tx } from '@nexgile/db'
import type { AuditSink } from '../audit/sink.ts'
import type { JobRegistry } from '../jobs/registry.ts'
import type { Logger } from '../observability/logger.ts'
import { uuidArray, type StoredSubmitter } from './store.ts'

export const TOLD_TYPE = 'feedback.live'
export const TOLD_KEY = 'feedback-told:'
export const FORGET_EMAILS_JOB = 'feedback.forget_emails'
/** An address is kept this long after the message. */
export const TOLD_ADDRESS_DAYS = 90
/** An email that the sender never got to is given up by the outbox after 7 days; then it may be sent again. */
const GIVEN_UP_DAYS = 8
const BATCH = 500
const DAY_MS = 86_400_000

const IN_TX = createJobQueue(
  new Proxy({} as Db, {
    get() {
      throw new Error('feedback emails are forgotten in the transaction of the change only')
    },
  }),
)

// ---- asked by the email sender ----

/** Whether the email may go out now; from then on it is `sending`. */
export async function mayStillTell(tx: OrgTx, toldId: string, address: string): Promise<{ ok: true } | { ok: false; reason: 'not_live' | 'address_gone' }> {
  const [row] = await tx.named('feedback.told_check')<{ state: string; live: boolean; agreed: boolean }>`
    select t.state, l.ended_at is null as live,
      exists (
        select 1 from feedback_told_items x join feedback_items i on i.org_id = x.org_id and i.id = x.item_id
        where x.org_id = t.org_id and x.told_id = t.id and lower(i.submitter ->> 'email') = lower(${address}) and i.submitter ? 'agreedAt') as agreed
    from feedback_told t join feedback_theme_lives l on l.org_id = t.org_id and l.id = t.live_id
    where t.org_id = ${tx.orgId} and t.id = ${toldId} for update of t`
  if (!row || !row.live) return { ok: false, reason: 'not_live' }
  if (!row.agreed || (row.state !== 'waiting' && row.state !== 'sending')) return { ok: false, reason: 'address_gone' }
  await tx.named('feedback.told_sending')`update feedback_told set state = 'sending' where org_id = ${tx.orgId} and id = ${toldId}`
  return { ok: true }
}

/** `later`: a limit holds it back; `refused`: the mail server did not take it, and it is tried again; `not_live`: the person was told nothing. */
export type ToldResult = 'sent' | 'later' | 'refused' | 'not_live' | 'address_gone' | 'failed' | 'bounced' | 'blocked'

const STATE: Readonly<Record<Exclude<ToldResult, 'not_live'>, { state: string; problem: string | null }>> = {
  sent: { state: 'sent', problem: null },
  later: { state: 'waiting', problem: null },
  refused: { state: 'waiting', problem: 'refused' },
  address_gone: { state: 'stopped', problem: null },
  failed: { state: 'failed', problem: 'refused' },
  bounced: { state: 'failed', problem: 'bounced' },
  blocked: { state: 'failed', problem: 'blocked' },
}

/** What became of the emails with these outbox ids, in the sender's transaction. */
export async function noteTold(tx: Tx, outboxIds: readonly string[], result: ToldResult, at: Date): Promise<void> {
  const which = tx.fragment`
    o.id = any(${uuidArray(outboxIds)}::uuid[]) and o.template = ${TOLD_TYPE} and o.org_id = t.org_id and t.id = substr(o.dedupe_key, ${TOLD_KEY.length + 1})::uuid`
  if (result === 'not_live') {
    await tx.named('feedback.told_untold')`delete from feedback_told t using email_outbox o where ${which} and t.state in ('waiting', 'sending')`
    return
  }
  const { state, problem } = STATE[result]
  await tx.named('feedback.told_note')`
    update feedback_told t set state = ${state}, problem = case when ${result} = 'later' then t.problem else ${problem} end, changed_at = ${at}
    from email_outbox o where ${which} and t.state <> 'stopped'`
}

// ---- the end of an address ----

/** Takes who sent it off feedback items with this address (of one project, or of the whole organisation), and stops what was on its way. */
export async function forgetAddress(tx: OrgTx, about: { address: string; projectId?: string | undefined }, now: Date): Promise<{ items: number }> {
  const rows = await tx.named('feedback.forget_address')<{ id: string }>`
    update feedback_items set submitter = submitter - 'name' - 'email' - 'personId' - 'agreedAt'
    where org_id = ${tx.orgId} and submitter ->> 'kind' = 'external' and lower(submitter ->> 'email') = lower(${about.address})
      and (${about.projectId ?? null}::uuid is null or project_id = ${about.projectId ?? null}::uuid)
    returning id`
  await stopEmailsOf(tx, rows.map((r) => r.id), now)
  return { items: rows.length }
}

/** Takes who sent the item off it, and off everything else they sent to the project with the same address. Answers how many items it was. */
export async function forgetSender(tx: OrgTx, item: { id: string; projectId: string; submitter: StoredSubmitter }, now: Date): Promise<number> {
  const s = item.submitter
  if (s.kind !== 'external' || (s.email === undefined && s.name === undefined && s.personId === undefined)) return 0
  if (s.email !== undefined) return (await forgetAddress(tx, { address: s.email, projectId: item.projectId }, now)).items
  await tx.named('feedback.forget_name')`
    update feedback_items set submitter = submitter - 'name' - 'personId' - 'agreedAt' where org_id = ${tx.orgId} and id = ${item.id}`
  return 1
}

/** The emails about these feedback items do not go out any more, and their copies go from the outbox. */
export async function stopEmailsOf(tx: OrgTx, itemIds: readonly string[], now: Date): Promise<void> {
  if (itemIds.length === 0) return
  const told = await tx.named('feedback.told_stop')<{ id: string }>`
    update feedback_told t set forgotten_at = coalesce(t.forgotten_at, ${now}),
      changed_at = case when t.state in ('waiting', 'sending') then ${now} else t.changed_at end,
      problem = case when t.state in ('waiting', 'sending') then null else t.problem end,
      state = case when t.state in ('waiting', 'sending') then 'stopped' else t.state end
    where t.org_id = ${tx.orgId} and t.channel = 'email'
      and t.id in (select x.told_id from feedback_told_items x where x.org_id = ${tx.orgId} and x.item_id = any(${uuidArray(itemIds)}::uuid[]))
    returning t.id`
  for (let i = 0; i < told.length; i += BATCH) {
    await IN_TX.enqueue({ kind: FORGET_EMAILS_JOB, payload: { toldIds: told.slice(i, i + BATCH).map((t) => t.id) }, runAt: now, maxAttempts: 8 }, tx)
  }
}

/** Somebody used the link in the email: they are not written to again, and what we knew of them goes. Answers how many items it was. */
export async function stopTelling(tx: OrgTx, toldId: string, now: Date): Promise<number> {
  const [row] = await tx.named('feedback.told_address')<{ address: string }>`
    select lower(i.submitter ->> 'email') as address from feedback_told_items x join feedback_items i on i.org_id = x.org_id and i.id = x.item_id
    where x.org_id = ${tx.orgId} and x.told_id = ${toldId} and i.submitter ->> 'kind' = 'external' and i.submitter ? 'email' limit 1`
  return row ? (await forgetAddress(tx, { address: row.address }, now)).items : 0
}

/** Deletes the addresses of people whose message is 90 days old, organisation by organisation. Returns how many messages it was. */
export async function forgetToldAddresses(db: Db, nowMs: number): Promise<number> {
  const now = new Date(nowMs)
  await db.system(
    'retention.sweep',
    (tx) => tx.named('feedback.told_given_up')`
      update feedback_told set state = 'failed', problem = 'refused', changed_at = ${now}
      where channel = 'email' and state in ('waiting', 'sending') and changed_at < ${new Date(nowMs - GIVEN_UP_DAYS * DAY_MS)}`,
    { name: 'feedback.told_given_up' },
  )
  let done = 0
  for (;;) {
    const due = await db.system(
      'retention.sweep',
      (tx) => tx.named('feedback.told_due')<{ id: string; orgId: string }>`
        select id, org_id as "orgId" from feedback_told
        where channel = 'email' and state in ('sent', 'failed', 'stopped') and forgotten_at is null and changed_at < ${new Date(nowMs - TOLD_ADDRESS_DAYS * DAY_MS)}
        order by changed_at limit ${BATCH}`,
      { name: 'feedback.told_due' },
    )
    const byOrg = Map.groupBy(due, (d) => d.orgId)
    for (const [orgId, rows] of byOrg) {
      const ids = uuidArray(rows.map((r) => r.id))
      await db.withOrg(
        orgId,
        async (tx) => {
          await tx.named('feedback.told_forget')`
            update feedback_items set submitter = submitter - 'email' - 'agreedAt'
            where org_id = ${orgId} and submitter ->> 'kind' = 'external'
              and id in (select x.item_id from feedback_told_items x where x.org_id = ${orgId} and x.told_id = any(${ids}::uuid[]))`
          await tx.named('feedback.told_forgotten')`update feedback_told set forgotten_at = ${now} where org_id = ${orgId} and id = any(${ids}::uuid[])`
        },
        { name: 'feedback.told_forget' },
      )
    }
    done += due.length
    if (due.length < BATCH) return done
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** main.ts: the copies of a deleted address in the outbox, some seconds after it was deleted. */
export function registerForgetEmailsJob(registry: JobRegistry): void {
  if (registry.has(FORGET_EMAILS_JOB)) return
  registry.register(FORGET_EMAILS_JOB, {
    samplePayload: { toldIds: ['01a2273d-97a2-7000-9e62-918f72541c97'] },
    maxAttempts: 8,
    async handler(payload, ctx) {
      const ids = Array.isArray(payload.toldIds) ? payload.toldIds.filter((id): id is string => typeof id === 'string' && UUID.test(id)) : []
      if (!ctx.orgId || ids.length === 0) throw new Error(`${FORGET_EMAILS_JOB} needs the job's organisation and payload.toldIds`)
      const deleted = await forgetEmails(ctx.db, ctx.orgId, ids)
      ctx.log.info('Emails to people who wrote feedback were deleted', { event: 'feedback.emails_forgotten', org_id: ctx.orgId, deleted })
    },
  })
}

export async function forgetEmails(db: Db, orgId: string, toldIds: readonly string[]): Promise<number> {
  const rows = await db.system(
    'email.send',
    (tx) => tx.named('feedback.forget_emails')<{ id: string }>`
      delete from email_outbox where org_id = ${orgId} and template = ${TOLD_TYPE} and dedupe_key = any(array(select ${TOLD_KEY} || t from jsonb_array_elements_text(${{ ids: toldIds }}::jsonb -> 'ids') t))
      returning id`,
    { name: 'feedback.forget_emails' },
  )
  return rows.length
}

/** What the audit log says when somebody's name and address were deleted: how many items, never whose. */
export async function auditForgotten(tx: OrgTx, audit: AuditSink, what: { projectId: string | null; items: number; by: 'person' | 'link'; actorId: string | null; requestId?: string | null }, log?: Pick<Logger, 'info'>): Promise<void> {
  await audit.record(
    {
      action: 'feedback.sender_forgotten',
      orgId: tx.orgId,
      actor: what.actorId ? { type: 'user', id: what.actorId } : { type: 'anonymous', id: null },
      outcome: 'success',
      details: { project_id: what.projectId, items: what.items, by: what.by },
      ip: null,
      userAgent: null,
      requestId: what.requestId ?? null,
    },
    tx,
  )
  log?.info('The name and address on feedback were deleted', { event: 'feedback.sender_forgotten', items: what.items, by: what.by })
}
