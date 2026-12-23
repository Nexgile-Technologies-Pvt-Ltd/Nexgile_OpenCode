/**
 * Marks on the entries of an impact report (IMP-1.2, `spec_impact_marks`): **Looked at**, or **Not affected** with the
 * reason, by whom and when.
 *
 * - Everybody has a mark of their own for an entry, so nobody's is lost when two people look at the same.
 * - A mark is about the entry as it was (`print`): it counts in every report in which the entry is the same.
 * - Nothing is written over: a mark that is changed or taken back is ended, so the report of an approval shows those of
 *   that moment (`marksOf` with `at`).
 */
import type { OrgTx } from '@nexgile/db'
import { IMPACT_LIMITS, type ImpactMark, type MarkImpactBody } from '@nexgile/platform-client'
import type { StoredEntry } from './join.ts'

export interface StoredMark {
  key: string
  print: string
  mark: ImpactMark['mark']
  reason: string | null
  by: string | null
  byName: string | null
  at: Date
}
/** By the entry's key, the newest first. */
export type Marks = ReadonlyMap<string, readonly StoredMark[]>

/** The marks of a spec now, or as they were `at` a moment. */
export async function marksOf(tx: OrgTx, specId: string, at: Date | null = null): Promise<Marks> {
  const rows = await tx.named('specs.impact.marks')<StoredMark>`
    select m.entry_key as key, m.print, m.mark, m.reason, m.marked_by as by, left(u.display_name, 200) as "byName", m.marked_at as at
    from spec_impact_marks m left join users u on u.id = m.marked_by
    where m.org_id = ${tx.orgId} and m.spec_id = ${specId}
      and case when ${at}::timestamptz is null then m.ended_at is null else m.marked_at <= ${at}::timestamptz and (m.ended_at is null or m.ended_at > ${at}::timestamptz) end
    order by m.marked_at desc, m.id desc`
  return Map.groupBy(rows, (m) => m.key)
}

type Marked = Pick<StoredEntry, 'key' | 'print'>

export const isOpen = (marks: Marks, e: Marked): boolean => !marks.get(e.key)?.some((m) => m.print === e.print)

/** The reader's own first, then the newest. */
export function marksJson(marks: Marks, e: Marked, userId: string): ImpactMark[] {
  const of = marks.get(e.key) ?? []
  return [...of.filter((m) => m.by === userId), ...of.filter((m) => m.by !== userId)]
    .slice(0, IMPACT_LIMITS.marks)
    .map((m) => ({ mark: m.mark, reason: m.reason, byName: m.byName, at: m.at.toISOString(), isMine: m.by === userId, isChanged: m.print !== e.print }))
}

/** Gives the person's mark to the entries, or takes theirs back; how many of them changed. The caller holds the spec's row. */
export async function setMarks(tx: OrgTx, spec: { id: string; projectId: string }, userId: string, entries: readonly Marked[], { mark, reason = null }: { mark: MarkImpactBody['mark']; reason?: string | null | undefined }, at: Date): Promise<number> {
  const keys = entries.map((e) => e.key)
  const mine = await tx.named('specs.impact.own_marks')<{ id: string; key: string; print: string; mark: string; reason: string | null }>`
    select id, entry_key as key, print, mark, reason from spec_impact_marks
    where org_id = ${tx.orgId} and spec_id = ${spec.id} and marked_by = ${userId} and ended_at is null and entry_key in (select jsonb_array_elements_text((${{ keys }}::jsonb) -> 'keys'))`
  const now = new Map(mine.map((m) => [m.key, m]))
  const changed = entries.filter((e) => {
    const is = now.get(e.key)
    return mark === null ? is !== undefined : !(is && is.print === e.print && is.mark === mark && is.reason === reason)
  })
  if (changed.length === 0) return 0
  const ended = changed.flatMap((e) => now.get(e.key)?.id ?? [])
  if (ended.length > 0) await tx.named('specs.impact.end_marks')`update spec_impact_marks set ended_at = ${at} where org_id = ${tx.orgId} and id in (select jsonb_array_elements_text((${{ ended }}::jsonb) -> 'ended')::uuid)`
  if (mark !== null) {
    const rows = changed.map((e) => ({ id: Bun.randomUUIDv7(), key: e.key, print: e.print }))
    await tx.named('specs.impact.mark')`
      insert into spec_impact_marks (id, org_id, project_id, spec_id, entry_key, print, mark, reason, marked_by, marked_at)
      select v.id, ${tx.orgId}, ${spec.projectId}, ${spec.id}, v.key, v.print, ${mark}, ${reason}, ${userId}, ${at}
      from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as v(id uuid, key text, print text)`
  }
  return changed.length
}
