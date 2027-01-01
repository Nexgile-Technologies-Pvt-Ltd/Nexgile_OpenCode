/**
 * OLD-5: the rows of the samples (migration `rule_samples`, docs/specs/rule-checks.md). A drawn rule keeps the words it had and is
 * never written again; an answer is never written over: another one of the same person takes its place, and both stay. One that an expert
 * without an account gave in a table (verdict-files/, EAS-6) has their name and the table; `late`: it came after the end of the sample, and
 * does not count.
 *
 * Whoever changes a sample, or what is graded of it, holds its row.
 */
import type { OrgTx } from '@nexgile/db'
import type { RuleGrade, VerdictSure } from '@nexgile/platform-client'
import type { LayerGrades } from '@nexgile/spec-model/rule-samples'
import { uuidArray } from '../work-items/rules.ts'
import type { Grader, Place } from './turn.ts'

export interface SampleRow {
  id: string
  projectId: string
  number: number
  repositoryIds: string[]
  seed: string
  goal: { share: number; within: number }
  population: number
  drawn: number
  first: number
  size: number
  endedBecause: 'enough' | 'all' | 'person' | null
  endedAt: Date | null
  endedBy: string | null
  createdBy: string | null
  createdAt: Date
}

const SAMPLE = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", number, to_jsonb(repository_ids) as "repositoryIds", seed, jsonb_build_object('share', goal_share, 'within', goal_within) as goal, population, drawn,
  first_size as first, size, ended_because as "endedBecause", ended_at as "endedAt", ended_by as "endedBy", created_by as "createdBy", created_at as "createdAt"`

/** The samples of an old system: those that have one of its repositories, the newest first. */
export async function samplesOf(tx: OrgTx, projectId: string, repositoryIds: readonly string[], limit: number): Promise<SampleRow[]> {
  return tx.named('specs.rule_samples.list')<SampleRow>`
    select ${SAMPLE(tx)} from rule_samples where org_id = ${tx.orgId} and project_id = ${projectId} and repository_ids && ${uuidArray(repositoryIds)}::uuid[] order by number desc limit ${limit}`
}

export async function readSample(tx: OrgTx, projectId: string, id: string, opts: { lock?: boolean } = {}): Promise<SampleRow | null> {
  const [row] = await tx.named('specs.rule_samples.read')<SampleRow>`
    select ${SAMPLE(tx)} from rule_samples where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id} ${opts.lock ? tx.fragment`for no key update` : tx.fragment``}`
  return row ?? null
}

/** One draw of a project at a time: its number, and that only one of a system is graded. */
export async function lockDraws(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.rule_samples.lock')`select pg_advisory_xact_lock(hashtextextended(${`rule-samples:${projectId}`}, 0))`
}

export interface LayerRow {
  /** From 1. */
  nth: number
  documentId: string | null
  title: string | null
  money: boolean
  size: number
}

export interface DrawnRule {
  place: number
  layer: number
  isDouble: boolean
  ruleId: string | null
  documentId: string | null
  title: string
  ref: string | null
  heading: string | null
  text: string
  textKey: string
  codeKey: string
}

/** Rows in one statement. */
const AT_ONCE = 500

export async function insertSample(tx: OrgTx, s: Omit<SampleRow, 'number' | 'endedBecause' | 'endedAt' | 'endedBy'>, layers: readonly LayerRow[], rules: readonly DrawnRule[]): Promise<number> {
  const [row] = await tx.named('specs.rule_samples.insert')<{ number: number }>`
    insert into rule_samples (id, org_id, project_id, number, repository_ids, seed, goal_share, goal_within, population, drawn, first_size, size, created_by, created_at, updated_at)
    select ${s.id}, ${tx.orgId}, ${s.projectId}, coalesce(max(number), 0) + 1, ${uuidArray(s.repositoryIds)}::uuid[], ${s.seed}, ${s.goal.share}, ${s.goal.within}, ${s.population}, ${s.drawn}, ${s.first}, ${s.size}, ${s.createdBy}, ${s.createdAt}, ${s.createdAt}
    from rule_samples where org_id = ${tx.orgId} and project_id = ${s.projectId}
    returning number`
  const layerIds = layers.map(() => Bun.randomUUIDv7())
  await tx.named('specs.rule_samples.layers_insert')`
    insert into rule_sample_layers (id, org_id, project_id, sample_id, nth, document_id, title, money, size, created_at)
    select w.id, ${tx.orgId}, ${s.projectId}, ${s.id}, w.nth, w."documentId", w.title, w.money, w.size, ${s.createdAt}
    from jsonb_to_recordset((${{ v: layers.map((l, i) => ({ ...l, id: layerIds[i] })) }}::jsonb) -> 'v') as w(id uuid, nth int, "documentId" uuid, title text, money boolean, size int)`
  for (let i = 0; i < rules.length; i += AT_ONCE) {
    const rows = rules.slice(i, i + AT_ONCE).map((r) => ({ ...r, id: Bun.randomUUIDv7(), layerId: layerIds[r.layer]! }))
    await tx.named('specs.rule_samples.rules_insert')`
      insert into rule_sample_rules (id, org_id, project_id, sample_id, place, layer_id, is_double, rule_id, document_id, title, ref, heading, rule_text, text_key, code_key, created_at)
      select w.id, ${tx.orgId}, ${s.projectId}, ${s.id}, w.place, w."layerId", w."isDouble", w."ruleId", w."documentId", w.title, w.ref, w.heading, w.text, w."textKey", w."codeKey", ${s.createdAt}
      from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v')
        as w(id uuid, place int, "layerId" uuid, "isDouble" boolean, "ruleId" uuid, "documentId" uuid, title text, ref text, heading text, text text, "textKey" text, "codeKey" text)`
  }
  return row!.number
}

export async function writeStanding(tx: OrgTx, s: Pick<SampleRow, 'id' | 'size' | 'endedBecause' | 'endedBy'>, at: Date): Promise<void> {
  await tx.named('specs.rule_samples.standing')`
    update rule_samples set size = ${s.size}, ended_because = ${s.endedBecause}, ended_at = ${s.endedBecause === null ? null : at}, ended_by = ${s.endedBy}, updated_at = ${at} where org_id = ${tx.orgId} and id = ${s.id}`
}

// ── who grades ──────────────────────────────────────────────────────────────

/** Who grades now, in the order they were asked. */
export async function gradersOf(tx: OrgTx, sampleId: string): Promise<Grader[]> {
  return tx.named('specs.rule_samples.graders')<Grader>`
    select user_id as "userId", sample_rule_id as "ruleId", held_until as "heldUntil" from rule_sample_people where org_id = ${tx.orgId} and sample_id = ${sampleId} and removed_at is null order by added_at, id`
}

/** These people grade from now on and nobody else. Answers those who did not before. */
export async function setGraders(tx: OrgTx, sample: Pick<SampleRow, 'id' | 'projectId'>, userIds: readonly string[], by: string, at: Date): Promise<string[]> {
  await tx.named('specs.rule_samples.graders_remove')`
    update rule_sample_people set removed_at = ${at}, sample_rule_id = null, held_until = null where org_id = ${tx.orgId} and sample_id = ${sample.id} and removed_at is null and user_id <> all(${uuidArray(userIds)}::uuid[])`
  const rows = await tx.named('specs.rule_samples.graders_add')<{ id: string }>`
    insert into rule_sample_people as p (id, org_id, project_id, sample_id, user_id, added_by, added_at)
    select w.id, ${tx.orgId}, ${sample.projectId}, ${sample.id}, w."userId", ${by}, ${at} from jsonb_to_recordset((${{ v: userIds.map((userId) => ({ id: Bun.randomUUIDv7(), userId })) }}::jsonb) -> 'v') as w(id uuid, "userId" uuid)
    on conflict (org_id, sample_id, user_id) do update set removed_at = null, added_by = excluded.added_by, added_at = excluded.added_at where p.removed_at is not null
    returning user_id as id`
  return rows.map((r) => r.id)
}

/** The person has this rule before them until then, or none any more. */
export async function hold(tx: OrgTx, sampleId: string, userId: string, held: { ruleId: string; until: Date } | null): Promise<void> {
  await tx.named('specs.rule_samples.hold')`
    update rule_sample_people set sample_rule_id = ${held?.ruleId ?? null}, held_until = ${held?.until ?? null} where org_id = ${tx.orgId} and sample_id = ${sampleId} and user_id = ${userId}`
}

export interface SampleToGrade {
  id: string
  /** The old system on whose page it is graded. */
  systemId: string
  systemName: string
  /** The rules that this person can grade now; of a rule that goes to two people also the second time. */
  waiting: number
  /** The rules of the sample that are to be graded in all, by what is known now. */
  size: number
  askedAt: Date
  /** Null: nobody but themselves, or an account that is gone. */
  askedById: string | null
  askedByName: string | null
}

/** The samples in which a rule waits for this person, as {@link openTo} gives them out, the one they were asked about first before the others. */
export async function samplesToGrade(tx: OrgTx, projectId: string, userId: string, now: Date): Promise<SampleToGrade[]> {
  return tx.named('specs.rule_samples.to_grade')<SampleToGrade>`
    select s.id, y.id as "systemId", y.name as "systemName", n.waiting, s.size, p.added_at as "askedAt", u.id as "askedById", left(u.display_name, 200) as "askedByName"
    from rule_sample_people p
    join rule_samples s on s.org_id = p.org_id and s.id = p.sample_id and s.ended_because is null
    join lateral (
      select o.id, o.name from old_systems o join old_system_repositories r on r.org_id = o.org_id and r.system_id = o.id
      where o.org_id = s.org_id and o.project_id = s.project_id and r.repository_id = any(s.repository_ids) order by o.created_at, o.id limit 1) y on true
    cross join lateral (
      select count(*)::int as waiting from rule_sample_rules r
      where r.org_id = s.org_id and r.sample_id = s.id and r.place <= s.size
        and not exists (select 1 from rule_sample_grades g where g.org_id = r.org_id and g.sample_rule_id = r.id and g.user_id = p.user_id and g.replaced_at is null)
        and not exists (select 1 from rule_sample_people h where h.org_id = r.org_id and h.sample_id = r.sample_id and h.sample_rule_id = r.id and h.user_id <> p.user_id and h.removed_at is null and h.held_until > ${now})
        and (select count(*) from rule_sample_grades g where g.org_id = r.org_id and g.sample_rule_id = r.id and g.replaced_at is null and g.answer <> 'unknown') < case when r.is_double then 2 else 1 end) n
    left join users u on u.id = p.added_by and u.id <> p.user_id
    where p.org_id = ${tx.orgId} and p.project_id = ${projectId} and p.user_id = ${userId} and p.removed_at is null and n.waiting > 0
    order by p.added_at, s.id`
}

// ── the drawn rules and their grades ────────────────────────────────────────

export async function layersOfSample(tx: OrgTx, sampleId: string): Promise<LayerRow[]> {
  return tx.named('specs.rule_samples.layers')<LayerRow>`
    select nth, document_id as "documentId", title, money, size from rule_sample_layers where org_id = ${tx.orgId} and sample_id = ${sampleId} order by nth`
}

export interface GradeRow {
  id: string
  sampleRuleId: string
  userId: string | null
  /** Who gave it in a table, without an account. */
  expert: string | null
  nth: number
  answer: RuleGrade
  right: string | null
  checkId: string | null
  at: Date
  replacedAt: Date | null
}

const GRADE = (tx: OrgTx) => tx.fragment`
  id, sample_rule_id as "sampleRuleId", user_id as "userId", expert_name as expert, nth, answer, right_text as "right", check_id as "checkId", graded_at as at, replaced_at as "replacedAt"`

/** Every drawn rule with what people say of it now, in the order of the draw. */
export async function placesOf(tx: OrgTx, sampleId: string): Promise<Place[]> {
  const rules = await tx.named('specs.rule_samples.places')<Omit<Place, 'grades' | 'late'>>`
    select r.id, r.place, l.nth - 1 as layer, r.is_double as "isDouble" from rule_sample_rules r join rule_sample_layers l on l.org_id = r.org_id and l.id = r.layer_id
    where r.org_id = ${tx.orgId} and r.sample_id = ${sampleId} order by r.place`
  const grades = Map.groupBy(
    await tx.named('specs.rule_samples.grades')<GradeRow & { late: boolean }>`select ${GRADE(tx)}, late from rule_sample_grades where org_id = ${tx.orgId} and sample_id = ${sampleId} and replaced_at is null order by nth, id`,
    (g) => g.sampleRuleId,
  )
  const said = (id: string, isLate: boolean) => (grades.get(id) ?? []).filter((g) => g.late === isLate).map(({ id: grade, userId, expert, nth, answer, right, checkId }) => ({ id: grade, userId, expert, nth, answer, right, checkId }))
  return rules.map((r) => ({ ...r, grades: said(r.id, false), late: said(r.id, true) }))
}

/** What was graded in each layer of these samples, by the answers that count. */
export async function countGrades(tx: OrgTx, sampleIds: readonly string[]): Promise<Map<string, LayerGrades[]>> {
  if (sampleIds.length === 0) return new Map()
  const ids = uuidArray(sampleIds)
  const layers = await tx.named('specs.rule_samples.layer_sizes')<{ id: string; sampleId: string; size: number }>`
    select id, sample_id as "sampleId", size from rule_sample_layers where org_id = ${tx.orgId} and sample_id = any(${ids}::uuid[]) order by sample_id, nth`
  const counted = new Map(
    (await tx.named('specs.rule_samples.count_grades')<{ id: string; graded: number; right: number }>`
      select r.layer_id as id, count(*)::int as graded, (count(*) filter (where g.answer = 'right'))::int as "right"
      from (select distinct on (sample_rule_id) sample_rule_id, answer from rule_sample_grades
            where org_id = ${tx.orgId} and sample_id = any(${ids}::uuid[]) and replaced_at is null and not late and answer <> 'unknown' order by sample_rule_id, nth) g
      join rule_sample_rules r on r.org_id = ${tx.orgId} and r.id = g.sample_rule_id group by 1`).map((c) => [c.id, c]),
  )
  const out = new Map<string, LayerGrades[]>()
  for (const l of layers) out.set(l.sampleId, [...(out.get(l.sampleId) ?? []), { size: l.size, graded: counted.get(l.id)?.graded ?? 0, right: counted.get(l.id)?.right ?? 0 }])
  return out
}

/**
 * How many of these drawn rules have other words in their documents by now, or are gone from them. Each one looks up its rule, and that
 * one its document (`offset 0`), whatever the database guesses: right after many rules were written it read all documents again for each.
 */
export async function countReworded(tx: OrgTx, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0
  const [row] = await tx.named('specs.rule_samples.reworded')<{ rules: number }>`
    select count(*)::int as rules from rule_sample_rules r
    where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(ids)}::uuid[]) and not exists (
      select 1 from feature_rules f
      where f.org_id = r.org_id and f.id = r.rule_id and f.gone_at is null and f.text_key = r.text_key and exists (
        select 1 from spec_documents d where d.org_id = f.org_id and d.id = f.document_id and d.deleted_at is null and d.retired_at is null offset 0)
      offset 0)`
  return row!.rules
}

export interface SampleRuleRow extends Omit<DrawnRule, 'layer'> {
  id: string
  money: boolean
}

export async function sampleRules(tx: OrgTx, sampleId: string, ids: readonly string[]): Promise<Map<string, SampleRuleRow>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.named('specs.rule_samples.rules')<SampleRuleRow>`
    select r.id, r.place, l.money, r.is_double as "isDouble", r.rule_id as "ruleId", r.document_id as "documentId", r.title, r.ref, r.heading, r.rule_text as text, r.text_key as "textKey", r.code_key as "codeKey"
    from rule_sample_rules r join rule_sample_layers l on l.org_id = r.org_id and l.id = r.layer_id
    where r.org_id = ${tx.orgId} and r.sample_id = ${sampleId} and r.id = any(${uuidArray(ids)}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

/** An answer with the table that it stood in, and what was written beside it there. */
export interface GradeInFull extends GradeRow {
  file: { id: string; name: string } | null
  sure: VerdictSure | null
  remark: string | null
}

/** Every answer about these rules, also those that another one took the place of: the newest first. Not those of a table that was taken back. */
export async function gradesOfRules(tx: OrgTx, ids: readonly string[]): Promise<GradeInFull[]> {
  if (ids.length === 0) return []
  return tx.named('specs.rule_samples.grades_of_rules')<GradeInFull>`
    select g.*, x.sure, x.remark, case when f.id is not null then jsonb_build_object('id', f.id, 'name', f.name) end as file
    from (select ${GRADE(tx)} from rule_sample_grades where org_id = ${tx.orgId} and sample_rule_id = any(${uuidArray(ids)}::uuid[])) g
    join rule_sample_grades x on x.org_id = ${tx.orgId} and x.id = g.id
    left join rule_sample_files f on f.org_id = x.org_id and f.id = x.file_id
    where f.state is distinct from 'taken_back' order by g.at desc, g.id desc`
}

/** Keeps an answer. The one that the person gave before stays, and does not count any more. */
export async function writeGrade(tx: OrgTx, sample: Pick<SampleRow, 'id' | 'projectId'>, g: Omit<GradeRow, 'replacedAt' | 'expert'>, before: string | null): Promise<void> {
  if (before) await tx.named('specs.rule_samples.grade_replace')`update rule_sample_grades set replaced_at = ${g.at} where org_id = ${tx.orgId} and id = ${before}`
  await tx.named('specs.rule_samples.grade')`
    insert into rule_sample_grades (id, org_id, project_id, sample_id, sample_rule_id, user_id, nth, answer, right_text, check_id, graded_at)
    values (${g.id}, ${tx.orgId}, ${sample.projectId}, ${sample.id}, ${g.sampleRuleId}, ${g.userId}, ${g.nth}, ${g.answer}, ${g.right}, ${g.checkId}::uuid, ${g.at})`
}

export async function writeCheckOf(tx: OrgTx, gradeId: string, checkId: string): Promise<void> {
  await tx.named('specs.rule_samples.grade_check')`update rule_sample_grades set check_id = ${checkId} where org_id = ${tx.orgId} and id = ${gradeId}`
}
