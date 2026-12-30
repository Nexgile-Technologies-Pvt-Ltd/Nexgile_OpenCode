/** SWI-2 (#2272): the try of emails that people forward to a project, with real mail servers (specs/connection-tries/plan.ts). */
import type { TryWrong } from '@nexgile/platform-client'
import { failed, type Look, numbersOf, passed, type TryAt, type TryPlan, waiting } from '../../specs/connection-tries/plan.ts'
import { type Refused, refusalsSince } from '../../specs/connection-tries/refusals.ts'
import type { MailRefusal } from './receive.ts'

/** Why an email was not taken, for whoever tries it: who sent it hears no reason. */
const REASONS: Readonly<Record<MailRefusal, TryWrong>> = {
  no_header: 'mail_unreadable',
  no_sender: 'mail_unreadable',
  no_results: 'mail_not_checked',
  spf_failed: 'mail_not_proven',
  dkim_failed: 'mail_not_proven',
  dmarc_failed: 'mail_not_proven',
  not_proven: 'mail_not_proven',
  sent_to_others: 'mail_redirected',
  automatic: 'mail_automatic',
  unknown_address: 'no_address',
  switched_off: 'switched_off',
  busy: 'too_many_requests',
  not_a_member: 'mail_not_a_member',
  may_not_add: 'may_not_add',
  over_day: 'too_many_today',
  full: 'project_full',
  too_large: 'mail_too_large',
  type_off: 'mail_type_off',
  no_words: 'mail_no_words',
}
/** Somebody who may not send there, or whose address nothing proves. */
const STRANGERS: ReadonlySet<string> = new Set<MailRefusal>(['not_a_member', 'may_not_add', 'spf_failed', 'dkim_failed', 'dmarc_failed', 'not_proven'])

const refused = (at: TryAt): Promise<Refused[]> => at.read('refused', (tx) => refusalsSince(tx, 'mail', at.began))

const service = async (at: TryAt): Promise<Look> => (at.deps.config.inboundMail ? passed() : failed('no_mail_service'))

const address = (at: TryAt): Promise<Look> =>
  at.read('addresses', async (tx) => {
    const [row] = await tx.named('specs.connection_tries.mail_addresses')<{ n: number }>`select count(*)::int as n from knowledge_mail_addresses where org_id = ${at.orgId}`
    return Number(row?.n) > 0 ? passed({ addresses: Number(row!.n) }) : waiting('no_address')
  })

async function arrive(at: TryAt): Promise<Look> {
  const n = await at.read('mails', async (tx) => {
    const [row] = await tx.named('specs.connection_tries.mails')<{ n: number }>`select count(*)::int as n from knowledge_mails where org_id = ${at.orgId} and received_at >= ${at.began}`
    return Number(row?.n ?? 0)
  })
  if (n > 0) return passed({ mails: n })
  const [last] = await refused(at)
  return last ? failed(REASONS[last.reason as MailRefusal] ?? 'other', { refused: last.n }) : waiting('no_mail_yet')
}

/** A file that came with an email stands beside it, and can be read. */
const attached = (at: TryAt): Promise<Look> =>
  at.read('attached', async (tx) => {
    const [row] = await tx.named('specs.connection_tries.mail_files')<{ mails: number; ready: number; reading: number; failed: number }>`
      with mails as (select f.id from knowledge_files f join knowledge_mail_addresses a on a.org_id = f.org_id and a.project_id = f.project_id
          join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
          where f.org_id = ${at.orgId} and f.status <> 'deleted' and f.created_at >= ${at.began} and f.source_id is null and v.content_type = 'message/rfc822')
      select (select count(*)::int from mails) as mails, count(*) filter (where c.status = 'ready')::int as ready, count(*) filter (where c.status in ('uploading', 'processing', 'held'))::int as reading,
        count(*) filter (where c.status in ('failed', 'refused'))::int as failed
      from knowledge_files c join mails m on m.id = c.attached_to where c.org_id = ${at.orgId}`
    const { mails, ready, reading, failed: bad } = row!
    if (ready > 0) return passed({ mails, files: ready })
    if (bad > 0) return failed('file_failed')
    return reading > 0 ? waiting('being_read') : mails > 0 ? waiting('nothing_attached') : waiting('no_mail_yet')
  })

async function stranger(at: TryAt): Promise<Look> {
  const n = (await refused(at)).filter((r) => STRANGERS.has(r.reason)).reduce((sum, r) => sum + r.n, 0)
  return n > 0 ? passed({ refused: n }) : waiting('nobody_refused_yet')
}

export const MAIL_TRY: TryPlan = {
  place: 'mail',
  minutes: 30,
  cost: 'nothing',
  needs: ['mail_domain', 'own_mailbox', 'other_mailbox'],
  steps: [{ id: 'service', check: service }, { id: 'address', check: address }, { id: 'arrive', check: arrive }, { id: 'attached', check: attached }, { id: 'stranger', check: stranger }, { id: 'quotes' }],
  // slow: it is there, and cannot be read yet ten minutes later
  numbers: async (tx, orgId, since) => {
    const [row] = await tx.named('specs.connection_tries.mail_numbers')`
      select (select count(*)::int from knowledge_mails m where m.received_at >= ${since} and (${orgId}::uuid is null or m.org_id = ${orgId}::uuid)) as arrived,
        (select coalesce(sum(r.n), 0)::int from connection_refusals r where r.place = 'mail' and r.last_at >= ${since} and (${orgId}::uuid is null or r.org_id = ${orgId}::uuid)) as failed,
        (select count(*)::int from knowledge_mail_addresses a join knowledge_files f on f.org_id = a.org_id and f.project_id = a.project_id and f.folder_id = a.folder_id
          where f.created_at >= ${since} and f.created_at < now() - interval '10 minutes' and f.status in ('uploading', 'processing') and (${orgId}::uuid is null or a.org_id = ${orgId}::uuid)) as slow`
    return numbersOf(row)
  },
}
