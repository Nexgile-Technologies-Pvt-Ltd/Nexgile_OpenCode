/**
 * IMP-11: what the tools of the agents say of a feature that is retired, or will be. Its text stays readable and says what
 * the feature was, so an answer about today's product must not rest on it: the words stand before the text.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsMcpRetirementNote } from '@nexgile/platform-client/mcp-tools'
import { uuidArray } from '../work-items/rules.ts'

/** The retired features among `documentIds`, and those whose end is approved, each with its day. */
export async function retirementNotes(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, SpecsMcpRetirementNote>> {
  if (documentIds.length === 0) return new Map()
  const rows = await tx.named('specs.retirement.notes')<{ id: string; state: 'approved' | 'retired'; day: string }>`
    select d.id, case when d.retired_at is null then 'approved' else 'retired' end as state, coalesce(to_char(d.retired_at at time zone 'UTC', 'YYYY-MM-DD'), r.retire_on::text) as day
    from spec_documents d left join feature_retirements r on r.org_id = d.org_id and r.document_id = d.id and r.state = 'approved'
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(documentIds)}::uuid[]) and d.kind = 'feature' and (d.retired_at is not null or r.id is not null)`
  return new Map(rows.map((r) => [r.id, { state: r.state, on: r.day }]))
}

/** The words before a feature document's text. */
export const retirementText = (note: SpecsMcpRetirementNote): string =>
  note.state === 'retired'
    ? `_(Retired on ${note.on}: the product no longer has this feature since then. The text says what it was.)_`
    : `_(Approved to be retired on ${note.on}. Until that day the feature holds.)_`

/** The same in the line of a search result. */
export const retirementMark = (note: SpecsMcpRetirementNote): string => (note.state === 'retired' ? `, retired on ${note.on}: the product no longer has it` : `, will be retired on ${note.on}`)
