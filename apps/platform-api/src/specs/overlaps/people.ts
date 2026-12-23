/**
 * Who hears that two open specs change the same (IMP-6): the authors of both, once for each pair, and, when an author
 * may not see the other spec's project, the people who manage that project, who are asked to get in touch. A notice
 * names the recipient's own spec and counts the others; which they are is read on the spec's page, with the rights the
 * person has then. Whoever wrote both specs gets one, about the spec that changed.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecsNotifier } from '../../notifications/producers.ts'
import { projectPeople, type ProjectPerson } from '../approvals.ts'
import { managersOf } from '../project-requests/people.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { OpenSpec } from './store.ts'

/** `conflict`: a rule both change; `area`: a feature or file; `reworded`: a wording changed after an agreement. */
export type OverlapNews = 'conflict' | 'area' | 'reworded'

export interface FoundOverlap {
  pairId: string
  other: OpenSpec
  news: OverlapNews
  /** Seen for the first time: the project of someone who may not see the spec is asked once. */
  isNew: boolean
}

/** Who made the spec, or whom it was passed on to since (SGN-9), and who linked its criteria to rules. */
async function writersOf(tx: OrgTx, specIds: readonly string[]): Promise<Map<string, string[]>> {
  const rows = await tx.named('specs.overlaps.writers')<{ specId: string; userId: string }>`
    select s.id as "specId", coalesce(h.owner_user_id, s.created_by) as "userId"
    from specs s left join handover_things h on h.org_id = s.org_id and h.kind = 'spec' and h.object_id = s.id::text and h.state = 'kept'
    where s.org_id = ${tx.orgId} and s.id = any(${uuidArray([...specIds])}::uuid[]) and coalesce(h.owner_user_id, s.created_by) is not null
    union
    select spec_id, created_by from spec_rule_changes where org_id = ${tx.orgId} and spec_id = any(${uuidArray([...specIds])}::uuid[]) and status = 'active' and created_by is not null`
  const byspec = Map.groupBy(rows, (r) => r.specId)
  return new Map([...byspec].map(([id, of]) => [id, of.map((r) => r.userId)]))
}

/** Tells the people of both sides what was found of `spec` and others, in the transaction that keeps it. */
export async function tellAuthors(tx: OrgTx, notifier: SpecsNotifier, input: { spec: OpenSpec; found: readonly FoundOverlap[]; actorId: string | null; at: Date }): Promise<void> {
  const { spec, found, actorId, at } = input
  if (found.length === 0) return
  const peopleOf = new Map<string, Map<string, ProjectPerson>>()
  for (const id of new Set([spec, ...found.map((f) => f.other)].map((s) => s.projectId))) {
    peopleOf.set(id, new Map((await projectPeople(tx, id)).map((p) => [p.userId, p])))
  }
  const writers = await writersOf(tx, [spec.id, ...found.map((f) => f.other.id)])
  const managers = new Map<string, string[]>()
  const managing = async (projectId: string) => {
    if (!managers.has(projectId)) managers.set(projectId, await managersOf(tx, projectId))
    return managers.get(projectId)!
  }
  /** Those of the spec's writers who may still see it; else who manages its project. */
  const authorsOf = async (s: OpenSpec) => {
    const left = (writers.get(s.id) ?? []).filter((id) => peopleOf.get(s.projectId)!.has(id))
    return left.length > 0 ? left : managing(s.projectId)
  }
  const mine = await authorsOf(spec)
  // A new pair is told to whoever caused it too: the job that finds it can be the one of the other author's change.
  // Who changed a wording knows it.
  const tell = (s: OpenSpec, recipients: string[], news: OverlapNews, others: number, key: string) =>
    notifier.notify(tx, {
      orgId: tx.orgId,
      recipients,
      actorId: news === 'reworded' ? actorId : null,
      dedupeKey: `overlap:${key}:${s.id}:${news}:${at.getTime()}`,
      type: `specs.overlap.${news}`,
      payload: { projectId: s.projectId, projectKey: s.projectKey, specSlug: s.slug, others },
    })
  // the changed spec's authors hear of all of a kind at once, and of a pair of their own only this once
  for (const [news, of] of Map.groupBy(found, (f) => f.news)) await tell(spec, mine, news, of.length, 'all')
  for (const f of found) {
    const others = (await authorsOf(f.other)).filter((id) => !mine.includes(id))
    if (others.length > 0) await tell(f.other, others, f.news, 1, f.pairId)
  }

  for (const f of found) {
    if (!f.isNew || f.other.projectId === spec.projectId) continue
    await ask(spec, f.other, f.pairId)
    await ask(f.other, spec, f.pairId)
  }

  /** When someone who writes `blind` may not see the spec `hidden`, the people who manage its project are asked. */
  async function ask(blind: OpenSpec, hidden: OpenSpec, pairId: string): Promise<void> {
    const seers = peopleOf.get(hidden.projectId)!
    const who = (await authorsOf(blind)).find((id) => !seers.has(id))
    if (!who) return
    await notifier.notify(tx, {
      orgId: tx.orgId,
      recipients: await managing(hidden.projectId),
      actorId: null,
      dedupeKey: `overlap:${pairId}:${hidden.id}:asked`,
      type: 'specs.overlap.asked',
      payload: { projectId: hidden.projectId, projectKey: hidden.projectKey, specSlug: hidden.slug, personName: peopleOf.get(blind.projectId)!.get(who)?.displayName ?? null },
    })
  }
}
