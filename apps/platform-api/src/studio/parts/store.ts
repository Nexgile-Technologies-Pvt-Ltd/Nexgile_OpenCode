/** What an organisation chose about the new parts of Studio, in the database (RDY-1; migration 0571_org_studio_parts.sql says what the rows mean). */
import { forNobody, type OrgTx } from '@nexgile/db'
import type { StudioGapsGroup, StudioPerson } from '@nexgile/platform-client'
import { person } from '../projects/store.ts'

export interface PartRow {
  part: string
  isOn: boolean | null
  number: number
  reason: string | null
  turnedBy: StudioPerson | null
  turnedAt: Date | null
  askedFor: string | null
  askedBy: StudioPerson | null
  askedAt: Date | null
}

type Stored = Omit<PartRow, 'turnedBy' | 'askedBy'> & { turnedBy: string | null; turnedByName: string | null; askedBy: string | null; askedByName: string | null }

/** The rows of the organisation, or the one of a part. Who left the organisation is there without a name. */
export async function readParts(tx: OrgTx, part: StudioGapsGroup | null = null): Promise<PartRow[]> {
  const rows = await tx.named('studio.parts.read')<Stored>`
    select p.part, p.is_on as "isOn", p.number, p.reason, p.turned_by as "turnedBy", t.display_name as "turnedByName", p.turned_at as "turnedAt",
      p.asked_for as "askedFor", p.asked_by as "askedBy", a.display_name as "askedByName", p.asked_at as "askedAt"
    from org_studio_parts p
      left join memberships tm on tm.org_id = p.org_id and tm.user_id = p.turned_by left join users t on t.id = tm.user_id
      left join memberships am on am.org_id = p.org_id and am.user_id = p.asked_by left join users a on a.id = am.user_id
    where p.org_id = ${tx.orgId} and (${part}::text is null or p.part = ${part})`
  return rows.map(({ turnedBy, turnedByName, askedBy, askedByName, ...row }) => ({ ...row, turnedBy: person(turnedBy, turnedByName), askedBy: person(askedBy, askedByName) }))
}

/** From here until the end of the transaction nobody else turns a part of this organisation, or asks for one. */
export async function holdParts(tx: OrgTx): Promise<void> {
  await tx.named('studio.parts.hold')`select pg_advisory_xact_lock(hashtextextended(${`studio_parts:${tx.orgId}`}, 0))`
}

export async function writeTurn(tx: OrgTx, part: StudioGapsGroup, to: { isOn: boolean; reason: string; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.parts.turn')`
    insert into org_studio_parts as p (org_id, part, is_on, number, reason, turned_by, turned_at) values (${tx.orgId}, ${part}, ${to.isOn}, 1, ${to.reason}, ${to.userId}, ${to.at})
    on conflict (org_id, part) do update set is_on = excluded.is_on, number = p.number + 1, reason = excluded.reason, turned_by = excluded.turned_by, turned_at = excluded.turned_at`
}

export async function writeAsk(tx: OrgTx, part: StudioGapsGroup, ask: { for: string; userId: string; at: Date }): Promise<void> {
  await tx.named('studio.parts.ask')`
    insert into org_studio_parts (org_id, part, asked_for, asked_by, asked_at) values (${tx.orgId}, ${part}, ${ask.for}, ${ask.userId}, ${ask.at})
    on conflict (org_id, part) do update set asked_for = excluded.asked_for, asked_by = excluded.asked_by, asked_at = excluded.asked_at`
}

/** The Runtimes of customers that are connected with the organisation, whoever asks. */
export async function countRuntimes(tx: OrgTx): Promise<number> {
  const [row] = await forNobody(tx, () => tx.named('studio.parts.runtimes')<{ n: number }>`
    select count(*)::int as n from studio_runtimes where org_id = ${tx.orgId} and stands_for is null and paired_at is not null and taken_back_at is null`)
  return row!.n
}
