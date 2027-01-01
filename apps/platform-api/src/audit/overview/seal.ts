/**
 * Whether the log of an organisation is whole (SEE-6): the last check of its hash chain (verify.ts), and a new one for whoever asks. The weekly check of all
 * chains writes its result here too. A check reads the whole chain, so it is a job (`audit.prove`); what is asked for twice is checked once.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { AuditSeal } from '@nexgile/platform-client'
import { displayNames } from '../search.ts'
import { type ChainVerifyResult, PLATFORM_CHAIN_ID, verifyChain } from '../verify.ts'

export const AUDIT_PROVE_JOB = 'audit.prove'
/** Checks that stay to be read, for each organisation. */
const KEPT = 20
/** After so long, a check that nobody finished counts as given up: whoever asks again gets a new one. */
export const PROOF_GIVEN_UP_SECONDS = 3600

interface Row {
  state: 'waits' | 'whole' | 'broken' | 'stopped'
  by: string | null
  asked: Date
  ended: Date | null
  events: string | null
  seq: string | null
  until: Date | null
  brokenSeq: string | null
  brokenAt: Date | null
  why: string | null
}

export async function readSeal(tx: OrgTx, now: Date): Promise<AuditSeal> {
  const rows = await tx.named('audit.seal_proofs')<Row>`
    select state, asked_by::text as by, asked_at as asked, ended_at as ended, rows_checked::text as events, last_seq::text as seq, until_at as until,
      broken_seq::text as "brokenSeq", broken_at as "brokenAt", why
    from audit_proofs where org_id = ${tx.orgId} order by asked_at desc, id desc limit ${KEPT}`
  const proof = rows.find(({ state }) => state === 'whole' || state === 'broken')
  const last = rows[0]
  const waits = last?.state === 'waits' && last.asked.getTime() > now.getTime() - PROOF_GIVEN_UP_SECONDS * 1000 ? last : null
  const [since] = await tx.named('audit.seal_since')<{ sealed: string; unsealed: string }>`
    select greatest(coalesce((select seq from audit_chain_heads where chain_id = ${tx.orgId}), 0) - ${proof?.seq ?? '0'}::bigint, 0)::text as sealed,
      (select count(*) from audit_events where chain_id = ${tx.orgId} and org_id = ${tx.orgId} and seq is null)::text as unsealed`
  const names = await displayNames(tx, [proof, waits].map((row) => ({ actor_type: 'user', actor_id: row?.by ?? null })))
  const by = (row: Row) => (row.by === null ? null : { id: row.by, name: names.get(row.by) ?? null })
  return {
    proof: proof ? {
      isWhole: proof.state === 'whole', at: proof.ended!.toISOString(), by: by(proof), isWeekly: proof.by === null, events: Number(proof.events ?? 0), until: proof.until?.toISOString() ?? null,
      broken: proof.brokenSeq === null ? null : { number: Number(proof.brokenSeq), at: proof.brokenAt?.toISOString() ?? null, why: proof.why as NonNullable<NonNullable<AuditSeal['proof']>['broken']>['why'] },
    } : null,
    waits: waits && { since: waits.asked.toISOString(), by: by(waits) },
    isStopped: last?.state === 'stopped' || (last?.state === 'waits' && waits === null),
    since: { sealed: Number(since?.sealed ?? 0), unsealed: Number(since?.unsealed ?? 0) },
  }
}

/** Notes that somebody wants a check. Null: one waits already, or is at work. */
export async function askForProof(tx: OrgTx, id: string, by: string | null, now: Date): Promise<string | null> {
  const [row] = await tx.named('audit.proof_ask')`
    insert into audit_proofs (id, org_id, asked_by, asked_at, state) values (${id}, ${tx.orgId}, ${by}, ${now}, 'waits')
    on conflict (org_id) where state = 'waits' do nothing returning id`
  return row ? id : null
}

async function keepNewest(db: Db, orgId: string): Promise<void> {
  await db.system('audit.prove', (tx) => tx.named('audit.proof_keep')`
    delete from audit_proofs where org_id = ${orgId} and state <> 'waits' and id not in (
      select id from audit_proofs where org_id = ${orgId} and state <> 'waits' order by asked_at desc, id desc limit ${KEPT})`, { name: 'audit.proof_keep' })
}

const stateOf = (result: ChainVerifyResult): 'whole' | 'broken' => (result.ok ? 'whole' : 'broken')

/** What the weekly check found. The platform's own chain has no organisation that could read it. */
export async function noteWeeklyProof(db: Db, result: ChainVerifyResult, now: Date): Promise<void> {
  const { chainId } = result
  if (chainId === PLATFORM_CHAIN_ID) return
  await db.system('audit.prove', (tx) => tx.named('audit.proof_weekly')`
    insert into audit_proofs (id, org_id, asked_at, ended_at, state, rows_checked, last_seq, until_at, broken_seq, broken_at, why)
    select ${Bun.randomUUIDv7()}, id, ${now}, ${now}, ${stateOf(result)}, ${result.rows}, ${result.lastSeq}, ${result.untilAt ?? null}::timestamptz,
      ${result.brokenAtSeq ?? null}::bigint, ${result.brokenAt ?? null}::timestamptz, ${result.why ?? null}
    from organizations where id = ${chainId}`, { name: 'audit.proof_weekly' })
  await keepNewest(db, chainId)
}

/** Does the check that somebody asked for. Null: it is done already, or its organisation is gone. */
export async function prove(db: Db, orgId: string, now: () => Date): Promise<ChainVerifyResult | null> {
  const [waits] = await db.system('audit.prove', (tx) => tx.named('audit.proof_next')<{ id: string }>`select id from audit_proofs where org_id = ${orgId} and state = 'waits'`, { name: 'audit.proof_next' })
  if (!waits) return null
  const result = await verifyChain(db, orgId)
  await db.system('audit.prove', (tx) => tx.named('audit.proof_end')`
    update audit_proofs set state = ${stateOf(result)}, ended_at = ${now()}, rows_checked = ${result.rows}, last_seq = ${result.lastSeq}, until_at = ${result.untilAt ?? null}::timestamptz,
      broken_seq = ${result.brokenAtSeq ?? null}::bigint, broken_at = ${result.brokenAt ?? null}::timestamptz, why = ${result.why ?? null}
    where id = ${waits.id} and state = 'waits'`, { name: 'audit.proof_end' })
  await keepNewest(db, orgId)
  return result
}

/** It could not be done: whoever asked reads that, and can ask again. Before `before`: one that a server left behind. */
export async function giveUpProof(db: Db, now: Date, only: { orgId: string } | { before: Date }): Promise<void> {
  const [orgId, before] = 'orgId' in only ? [only.orgId, now] : [null, only.before]
  await db.system('audit.prove', (tx) => tx.named('audit.proof_stop')`
    update audit_proofs set state = 'stopped', ended_at = ${now} where state = 'waits' and (${orgId}::uuid is null or org_id = ${orgId}::uuid) and asked_at <= ${before}`, { name: 'audit.proof_stop' })
}
