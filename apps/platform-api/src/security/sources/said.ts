/**
 * The state of a finding goes both ways (SCN-3), where the scanner can be written and an Owner or an Admin switched it on. Whoever said something last is right:
 *
 * - Somebody dismisses an entry at the scanner: the finding is no problem, or accepted, here. They open it again there: it is open here.
 * - Somebody says it here: it is written there (write.ts). Until the scanner itself shows it, what its list says about this entry does not count.
 */
import type { JobQueue, OrgTx } from '@nexgile/db'
import { CODE_FINDING_LIMITS, type CodeFindingState } from '@nexgile/platform-client'
import { type EventRow, type FindingsEnv, inParts, newEvent, writeEvents } from '../findings/take.ts'
import type { ThereNow } from './scanner.ts'
import type { EntryRow, SourceRow } from './store.ts'

export const WRITE_JOB = 'security.source_write'
const DAY = 86_400_000

/** Two at the same moment do it once: one copy holds the scanner (write.ts). */
export const askForWriting = (queue: JobQueue, tx: OrgTx, sourceId: string, at?: Date): Promise<unknown> =>
  queue.enqueue({ kind: WRITE_JOB, orgId: tx.orgId, payload: { sourceId }, maxAttempts: 5, ...(at ? { runAt: at } : {}) }, tx)

/**
 * What a person says here is to stand at the scanners too: noted in the transaction in which it is said, written by a job after it. `ids`: findings whose
 * state is another one now.
 */
export async function noteSaid(tx: OrgTx, { queue, now }: { queue: JobQueue; now: Date }, ids: readonly string[]): Promise<void> {
  const sources = await tx.named('security.source_said')<{ sourceId: string }>`
    with said as (
      select e.project_id, e.key, p.source_id, case when f.state in ('not_a_problem', 'accepted') then f.state else 'open' end as wanted, e.state as there
      from security_source_entries e
        join security_findings f on f.org_id = e.org_id and f.id = e.finding_id and f.state in ('new', 'confirmed', 'not_a_problem', 'accepted')
        join security_source_projects p on p.org_id = e.org_id and p.id = e.project_id join security_sources s on s.org_id = p.org_id and s.id = p.source_id and s.writes_back
      where e.org_id = ${tx.orgId} and e.finding_id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))) and e.state in ('open', 'not_a_problem', 'accepted')),
    noted as (
      update security_source_entries e set wants = case when said.wanted <> said.there then said.wanted end, wants_at = case when said.wanted <> said.there then ${now}::timestamptz end, tries = 0, refused = null
      from said where e.org_id = ${tx.orgId} and e.project_id = said.project_id and e.key = said.key and (e.wants is not null or said.wanted <> said.there) returning said.source_id, e.wants)
    select distinct source_id as "sourceId" from noted where wants is not null order by 1`
  for (const { sourceId } of sources) await askForWriting(queue, tx, sourceId)
}

/** After a reading: what was said there holds here, and what was said here and is still open there is noted to be written. */
export async function followThere(
  tx: OrgTx, env: FindingsEnv & { queue: JobQueue }, source: Pick<SourceRow, 'id' | 'name'>, projectId: string,
  { before, isOpen, looked }: { before: ReadonlyMap<string, EntryRow>; isOpen: ReadonlySet<string>; looked: ReadonlyMap<string, ThereNow> },
): Promise<void> {
  const now = new Date(env.now())
  const there = new Map<string, { state: 'open' | 'not_a_problem' | 'accepted'; said: string | null; until: Date | null }>()
  for (const { key, findingId, state, wants } of before.values()) {
    if (wants !== null) continue
    const quiet = looked.get(key)
    if (quiet?.state === 'not_a_problem' || quiet?.state === 'accepted') there.set(findingId, { state: quiet.state, said: quiet.said, until: quiet.until })
    else if (isOpen.has(key) && (state === 'not_a_problem' || state === 'accepted')) there.set(findingId, { state: 'open', said: null, until: null })
  }
  await sayHere(tx, env, source.name, now, there)

  await tx.named('security.source_note_left')`
    update security_source_entries e set wants = f.state, wants_at = ${now}, tries = 0 from security_findings f
    where e.org_id = ${tx.orgId} and e.project_id = ${projectId} and e.state = 'open' and e.wants is null and e.refused is null and f.org_id = e.org_id and f.id = e.finding_id and f.state in ('not_a_problem', 'accepted')`
  // also what a copy left that was stopped while it wrote
  const [left] = await tx.named('security.source_left')<{ n: number }>`select count(*)::int as n from security_source_entries where org_id = ${tx.orgId} and project_id = ${projectId} and wants is not null`
  if (left!.n > 0) await askForWriting(env.queue, tx, source.id)
}

async function sayHere(tx: OrgTx, env: FindingsEnv, scanner: string, now: Date, there: ReadonlyMap<string, { state: 'open' | 'not_a_problem' | 'accepted'; said: string | null; until: Date | null }>): Promise<void> {
  if (there.size === 0) return
  const rows = await tx.named('security.source_here')<{ id: string; repositoryId: string; state: CodeFindingState; openState: 'new' | 'confirmed' }>`
    select id, repository_id as "repositoryId", state, open_state as "openState" from security_findings
    where org_id = ${tx.orgId} and id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify([...there.keys()])}::text::jsonb))) and state in ('new', 'confirmed', 'not_a_problem', 'accepted') order by id for update`
  const [events, changes]: [EventRow[], Array<Record<string, unknown>>] = [[], []]
  const latest = now.getTime() + CODE_FINDING_LIMITS.acceptedDays * DAY
  for (const { id, repositoryId, state, openState } of rows) {
    const says = there.get(id)!
    const to = says.state === 'open' ? openState : says.state
    // somebody decided about it here already, and there somebody else did the same or the other of the two
    if ((says.state === 'open') === (state === 'new' || state === 'confirmed')) continue
    const ends = to === 'accepted' ? new Date(Math.min(latest, Math.max(now.getTime() + DAY, says.until?.getTime() ?? latest))) : null
    const until = ends?.toISOString().slice(0, 10) ?? null
    changes.push({ id, state: to, reason: to === 'not_a_problem' || to === 'accepted' ? says.said : null, until, ends: until ? `${until}T23:59:59.999Z` : null })
    events.push(newEvent(id, now, 'state', { because: 'said_there', source: { kind: 'scanner', name: scanner }, ...(until ? { until } : {}) }, { from: state, to, reason: says.state === 'open' ? null : says.said }))
    await env.audit.record({ action: 'security.finding_state_changed', orgId: tx.orgId, target: { type: 'security_finding', id }, outcome: 'success', actor: { type: 'system', id: null }, details: { repositoryId, from: state, to, ...(until ? { until } : {}), source: scanner } }, tx)
  }
  await inParts(changes, (json) => tx.named('security.source_say_here')`
    update security_findings f set state = c.state, state_reason = c.reason, state_by = null, state_at = ${now}, accepted_until = c.until, accepted_ends_at = c.ends, version = f.version + 1, changed_at = ${now}
    from jsonb_to_recordset(${json}::text::jsonb) as c(id uuid, state text, reason text, until date, ends timestamptz) where f.org_id = ${tx.orgId} and f.id = c.id`)
  await writeEvents(tx, events)
}
