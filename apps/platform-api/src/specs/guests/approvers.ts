/**
 * Guests who approve (SGN-2, docs/specs/guests.md): the Approvers among a spec's guests, with the phases each may
 * approve, for the rules of `approvals.ts`.
 *
 * A guest approves a phase when they were given its document, or the spec, as an Approver. The Design phase takes the
 * spec's API contracts with it (DSI-1), so a guest approves it only while they may see each of them: nobody signs what
 * they cannot read. Their name and mail domain are kept with the approval as they are when it is given.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecPhase } from '@nexgile/platform-client'
import { guestDocuments, guestStay } from '../../authz/guest.ts'
import { ApiError } from '../../http/errors.ts'

export interface GuestApprover {
  userId: string
  displayName: string | null
  domain: string
  phases: ReadonlySet<SpecPhase>
}

const PHASE_KINDS: ReadonlySet<string> = new Set<SpecPhase>(['requirements', 'bugfix', 'design', 'tasks'])
/** The phases among the kinds of the documents somebody was given as an Approver. */
const phasesOf = (kinds: readonly string[], everyContract: boolean): Set<SpecPhase> => new Set(kinds.filter((k): k is SpecPhase => PHASE_KINDS.has(k) && (k !== 'design' || everyContract)))

/**
 * The phases one guest may approve of every spec they were given something of, by spec: what `guestApprovers` says of
 * them, read at once. `contracts`: how many live API contracts each spec has.
 */
export async function guestPhases(tx: OrgTx, userId: string, contracts: ReadonlyMap<string, number>): Promise<Map<string, ReadonlySet<SpecPhase>>> {
  const given = Map.groupBy(
    (await guestDocuments(tx, userId)).filter((d) => d.specId !== null),
    (d) => d.specId!,
  )
  return new Map([...given].map(([specId, docs]) => [specId, phasesOf(docs.filter((d) => d.role === 'approver').map((d) => d.kind), docs.filter((d) => d.kind === 'contract').length === (contracts.get(specId) ?? 0))]))
}

/** The guests who may approve a phase of the spec now, or whether one person may (`userId`). */
export async function guestApprovers(tx: OrgTx, specId: string, userId: string | null = null): Promise<GuestApprover[]> {
  const rows = await tx.named('specs.guests.approvers')<{ userId: string; displayName: string | null; domain: string; phases: string | null; contracts: number; allContracts: number }>`
    with candidates as (
      select distinct g.user_id
      from org_guest_grants gr join org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id and g.ended_at is null
      where gr.org_id = ${tx.orgId} and gr.role = 'approver' and gr.ended_at is null and gr.ends_at > now()
        and (gr.spec_id = ${specId} or gr.document_id in (select d.id from spec_documents d where d.org_id = ${tx.orgId} and d.spec_id = ${specId}))
        and (${userId}::uuid is null or g.user_id = ${userId}::uuid))
    select c.user_id::text as "userId", left(u.display_name, 200) as "displayName", v.email_domain as domain,
      string_agg(v.kind, ',') filter (where v.role = 'approver' and v.kind in ('requirements', 'bugfix', 'design', 'tasks')) as phases,
      count(*) filter (where v.kind = 'contract')::int as contracts,
      (select count(*)::int from spec_documents d where d.org_id = ${tx.orgId} and d.spec_id = ${specId} and d.kind = 'contract' and d.deleted_at is null) as "allContracts"
    from candidates c join users u on u.id = c.user_id cross join lateral guest_documents(c.user_id) v
    where v.spec_id = ${specId}
    group by c.user_id, u.display_name, v.email_domain
    order by c.user_id`
  return rows.flatMap((r) => {
    const phases = phasesOf((r.phases ?? '').split(','), r.contracts === r.allContracts)
    return phases.size > 0 ? [{ userId: r.userId, displayName: r.displayName, domain: r.domain, phases }] : []
  })
}

export interface GuestSigner {
  guestId: string
  domain: string
  name: string
}

/** Who signs: a guest's name and mail domain, kept with the approval. 409 `name_missing` without a name to sign with. */
export async function guestSigner(tx: OrgTx, userId: string): Promise<GuestSigner> {
  const stay = await guestStay(tx, userId)
  if (!stay) throw new ApiError('not_found')
  const [me] = await tx.named('specs.guests.signer')<{ name: string | null }>`select nullif(left(btrim(display_name), 200), '') as name from users where id = ${userId}`
  if (!me?.name) throw new ApiError('conflict', 'Add your name to your account first: an approval shows who gave it.', { details: { reason: 'name_missing' } })
  return { guestId: stay.guestId, domain: stay.emailDomain, name: me.name }
}
