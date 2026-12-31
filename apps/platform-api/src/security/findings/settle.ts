/** The state of findings after their places changed, or after the thread that repaired them ended (SCN-1). */
import type { OrgTx } from '@nexgile/db'
import type { CodeFindingState } from '@nexgile/platform-client'
import { type Standing, stateAfter } from './states.ts'
import { type EventRow, inParts, newEvent, writeEvents } from './take.ts'

interface Settled extends Standing {
  id: string
  openAt: number
}

export interface SettleDetails {
  because: 'merged' | 'branch' | 'repair_ended' | 'taken_out'
  branch?: string
  commit?: string | null
}

/**
 * Writes the states of these findings again; answers how many have another one now. `endsRepair`: nobody repairs them any more, so what is still there
 * is open again as what it was before.
 */
export async function settle(tx: OrgTx, now: Date, ids: readonly string[], details: SettleDetails, { endsRepair = false } = {}): Promise<number> {
  const events: EventRow[] = []
  await inParts(ids, async (json) => {
    const rows = await tx.named('security.follow_states')<Settled>`
      select f.id, f.state, f.open_state as "openState", f.accepted_ends_at as "acceptedEndsAt",
        (select count(*)::integer from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id and p.gone_at is null) as "openAt"
      from security_findings f where f.org_id = ${tx.orgId} and f.id = any(array(select value::uuid from jsonb_array_elements_text(${json}::text::jsonb))) order by f.id for update of f`
    const changes = rows
      .map((row) => ({ id: row.id, from: row.state, to: stateAfter(endsRepair && row.state === 'in_repair' ? { ...row, state: row.openState } : row, row.openAt > 0, now) }))
      .filter(({ from, to }) => from !== to)
    if (changes.length === 0) return
    await tx.named('security.follow_change')`
      update security_findings f set state = c.state, closed_at = case when c.state = 'repaired' then ${now}::timestamptz end, state_at = ${now}, state_by = null, state_reason = null, accepted_until = null, accepted_ends_at = null,
        opened_at = case when f.state = 'repaired' then ${now}::timestamptz else f.opened_at end, version = f.version + 1, changed_at = ${now}
      from jsonb_to_recordset(${JSON.stringify(changes.map(({ id, to }) => ({ id, state: to satisfies CodeFindingState })))}::text::jsonb) as c(id uuid, state text) where f.org_id = ${tx.orgId} and f.id = c.id`
    for (const { id, from, to } of changes) events.push(newEvent(id, now, 'state', { ...details }, { from, to }))
  })
  await writeEvents(tx, events)
  return events.length
}
