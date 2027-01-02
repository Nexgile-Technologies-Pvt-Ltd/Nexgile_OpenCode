/**
 * LRN-2: how often the skills of a project were used in the last twelve months (docs/specs/skills.md#how-often-a-skill-is-used), from
 * `spec_skill_uses`. Numbers only: no chat, document or person is named; an automation is, for everybody of the project sees it.
 *
 * - The uses of a copy that was deleted belong to the copy of the same source that the project has now.
 * - The ratings are EDT-8's, of the same months, with what people wrote about them in documents that are still there.
 */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { SKILL_REASON_MAX_CHARS, SKILL_USE_MONTHS, SKILL_USE_ROWS, type SkillUseList, type SkillUseMonth, type SkillUseRow, type SkillUses } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { firstLine } from '../home-waits/words.ts'
import { suggestedSkill } from './suggestion.ts'
import { compareNames, nameOrder } from '../../text-search/name-order.ts'

const monthOf = (at: Date) => at.toISOString().slice(0, 7)

/** The months that are counted, oldest first, and the first moment of the oldest. */
export function countedMonths(now: Date): { months: string[]; from: Date } {
  const at = (back: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1))
  return { months: Array.from({ length: SKILL_USE_MONTHS }, (_, i) => monthOf(at(SKILL_USE_MONTHS - 1 - i))), from: at(SKILL_USE_MONTHS - 1) }
}

/** The uses of the project since `from`, each with the skill that it belongs to now. */
const usesNow = (tx: OrgTx, projectId: string, from: Date): SqlFragment => tx.fragment`
  live as (select id, skill_source from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'skill' and deleted_at is null),
  uses as (
    select coalesce(own.id, same.id, u.skill_id) as id, u.way, u.automation_id, u.user_id, to_char(u.used_at at time zone 'UTC', 'YYYY-MM') as month
    from spec_skill_uses u
    left join live own on own.id = u.skill_id
    left join live same on own.id is null and same.skill_source = u.source
    where u.org_id = ${tx.orgId} and u.project_id = ${projectId} and u.used_at >= ${from}
  )`

export async function projectSkillUses(tx: OrgTx, projectId: string, now: Date): Promise<SkillUseList> {
  const { months, from } = countedMonths(now)
  const current = months.at(-1)!
  const used = await tx.named('specs.skill_uses.months')<{ id: string; month: string; n: number; people: number }>`
    with ${usesNow(tx, projectId, from)}
    select id, month, count(*)::int as n, count(distinct user_id)::int as people from uses group by id, month`
  const rated = await tx.named('specs.skill_uses.ratings')<{ id: string; up: number; down: number }>`
    select s.id, count(*) filter (where t.agent_rating = 'up')::int as up, count(*) filter (where t.agent_rating = 'down')::int as down
    from spec_comment_threads t cross join lateral unnest(t.rated_skill_ids) as s (id)
    where t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.agent_rating is not null and t.rated_at >= ${from}
    group by s.id`
  const skills = await tx.named('specs.skill_uses.skills')<{ id: string; name: string | null; title: string; deleted: boolean; source: string | null }>`
    select id, name, title, deleted_at is not null as deleted, skill_source as source from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'skill'
      and (deleted_at is null or id = any(${`{${[...new Set([...used, ...rated].map((r) => r.id))].join(',')}}`}::uuid[]))`

  const known = new Map(skills.map((s) => [s.id, s]))
  const liveOf = new Map(skills.flatMap((s) => (s.source && !s.deleted ? [[s.source, s.id] as const] : [])))
  const rows = new Map<string, SkillUseRow>()
  const rowOf = (id: string): SkillUseRow => {
    const s = known.get(id)
    const row = rows.get(id) ?? { skill: { id, name: s?.name ?? null, title: s?.title ?? null, deleted: s?.deleted ?? true }, uses: months.map(() => 0), people: 0, up: 0, down: 0 }
    rows.set(id, row)
    return row
  }
  for (const s of skills) if (!s.deleted) rowOf(s.id)
  for (const u of used) {
    const at = months.indexOf(u.month)
    // a clock that is ahead of this one's by a moment, over the end of a month
    if (at === -1) continue
    const row = rowOf(u.id)
    row.uses[at] = u.n
    if (u.month === current) row.people = u.people
  }
  for (const r of rated) {
    const source = known.get(r.id)?.deleted ? known.get(r.id)!.source : null
    const row = rowOf((source && liveOf.get(source)) || r.id)
    row.up += r.up
    row.down += r.down
  }
  const items = [...rows.values()]
    .sort((a, b) => Number(a.skill.deleted) - Number(b.skill.deleted) || compareNames(a.skill.title, b.skill.title) || (a.skill.id < b.skill.id ? -1 : 1))
    .slice(0, SKILL_USE_ROWS)
  const unused = skills.filter((s) => !s.deleted && s.source !== null && rowOf(s.id).uses.every((n) => n === 0))
  return { months, items, suggestion: await suggestedSkill(tx, projectId, new Map(unused.map((s) => [s.source!, s.id]))) }
}

const AUTOMATIONS = 20
const REASONS = 20

/** The same for one skill, with where it was used and what people wrote with their ratings. `skillId`: a live skill of the project. */
export async function skillUses(tx: OrgTx, projectId: string, skill: { id: string; source: string | null }, now: Date): Promise<SkillUses> {
  const { months, from } = countedMonths(now)
  const used = await tx.named('specs.skill_uses.of_skill')<SkillUseMonth>`
    with ${usesNow(tx, projectId, from)}
    select month, count(*) filter (where way = 'chat')::int as chat, count(*) filter (where way = 'automation')::int as automation,
      count(*) filter (where way = 'job')::int as job, count(*) filter (where way = 'test')::int as test, count(distinct user_id)::int as people
    from uses where id = ${skill.id} group by month`
  const automations = await tx.named('specs.skill_uses.automations')<{ id: string; name: string; uses: number }>`
    with ${usesNow(tx, projectId, from)}
    select a.id, a.name, count(*)::int as uses from uses u join automations a on a.org_id = ${tx.orgId} and a.id = u.automation_id
    where u.id = ${skill.id} group by a.id, a.name order by uses desc, ${nameOrder(tx, tx.fragment`a.name`)}, a.id limit ${AUTOMATIONS}`
  const same = await tx.named('specs.skill_uses.same_skill')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${projectId} and kind = 'skill'
      and (id = ${skill.id} or (deleted_at is not null and skill_source = ${skill.source}))`
  const rated = tx.fragment`t.org_id = ${tx.orgId} and t.project_id = ${projectId} and t.agent_rating is not null and t.rated_at >= ${from}
      and t.rated_skill_ids && ${`{${same.map((d) => d.id).join(',')}}`}::uuid[]`
  const [total] = await tx.named('specs.skill_uses.rated')<{ up: number; down: number }>`
    select count(*) filter (where t.agent_rating = 'up')::int as up, count(*) filter (where t.agent_rating = 'down')::int as down from spec_comment_threads t where ${rated}`
  const reasons = await tx.named('specs.skill_uses.reasons')<{ threadId: string; documentId: string; kind: SpecDocumentKind; name: string | null; title: string; specSlug: string | null; rating: 'up' | 'down'; at: Date; text: string }>`
    select t.id as "threadId", d.id as "documentId", d.kind, d.name, d.title, s.slug as "specSlug", t.agent_rating as rating, t.rated_at as at, said.text
    from spec_comment_threads t
    join spec_documents d on d.org_id = t.org_id and d.id = t.document_id and d.deleted_at is null
    left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    join lateral (
      select c.body as text from spec_comments c
      where c.org_id = t.org_id and c.thread_id = t.id and c.source = 'person' and c.deleted_at is null and c.body ~ '\\S'
      order by (c.id = t.not_a_problem) desc nulls last, c.seq desc limit 1
    ) said on true
    where ${rated} and s.deleted_at is null order by t.rated_at desc, t.id limit ${REASONS}`
  return {
    months: months.map((month) => ({ chat: 0, automation: 0, job: 0, test: 0, people: 0, ...used.find((u) => u.month === month), month })),
    automations,
    ratings: {
      up: total?.up ?? 0,
      down: total?.down ?? 0,
      reasons: reasons.flatMap(({ threadId, rating, text, at, ...document }) => {
        const line = firstLine(text, SKILL_REASON_MAX_CHARS)
        return line ? [{ threadId, document, rating, text: line, at: at.toISOString() }] : []
      }),
    },
  }
}
