/** Runs in the database in which a person said no, each with what they said (QUA-5). */
import type { SQL } from 'bun'

const DAY = 86_400_000
let made = 0
/** Their numbers. `days`: how long ago, before `now`. */
export async function saidNoIn(owner: SQL, now: Date, releaseId: string, reasons: readonly string[], { days = 3, isTest = false, agents = ['agent:refunds'] }: { days?: number; isTest?: boolean; agents?: string[] } = {}): Promise<string[]> {
  const rows = reasons.map((reason, at) => ({ id: `run-${++made}`, reason, at: new Date(now.getTime() - days * DAY + at * 1_000) }))
  await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    const given = sql`select * from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as g (id text, reason text, at timestamptz)`
    await sql`insert into cases (area_id, id, package, workflow, key, run_id, key_until, created_at) select 'finance', id, 'refunds', 'refund', id, id, at, at from (${given}) g`
    await sql`insert into runs (area_id, id, case_id, release_id, package, workflow, state, is_test, started_by_kind, started_by, input, created_at, started_at, ended_at)
      select 'finance', id, id, ${releaseId}, 'refunds', 'refund', 'done', ${isTest}, 'api', 'x', '{}', at, at, at from (${given}) g`
    await sql`insert into run_facts (area_id, run_id, case_id, at, package, workflow, release_id, state, started_by_kind, started_by, worked_ms, uses) select 'finance', id, id, at, 'refunds', 'refund', ${releaseId}, 'done', 'api', 'x', 1, array(select jsonb_array_elements_text(${JSON.stringify(agents)}::text::jsonb)) from (${given}) g`
    await sql`insert into approvals (area_id, id, run_id, request_key, digest, request, role, title, effect, rule, state, created_at, ends_at, ended_at) select 'finance', 'ask-' || id, id, 'k', 'd', '{}', 'lead', 'Book a refund', 'final', 'r', 'refused', at, at, at from (${given}) g`
    await sql`insert into run_events (area_id, run_id, number, key, at, type, v, actor_kind, release_digest, details, digest) select 'finance', id, 1, 'k', at, 'approval.decided', 2, 'system', 'd', jsonb_build_object('approvalId', 'ask-' || id, 'result', 'refused'), ${'a'.repeat(64)} from (${given}) g`
    await sql`insert into decisions (area_id, id, approval_id, person_id, answer, reason, seen_digest, at) select 'finance', 'said-' || id, 'ask-' || id, 'lena', 'no', reason, 'd', at from (${given}) g`
  })
  return rows.map(({ id }) => id)
}
