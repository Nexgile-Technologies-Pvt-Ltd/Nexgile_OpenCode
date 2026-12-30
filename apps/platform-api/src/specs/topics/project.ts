/**
 * Which topics a project's documents speak of (SCP-12, docs/specs/missing-topics.md).
 *
 * - The agent says how a topic stands (`recordTopics`, its tool `record_topics`): covered or partly covered with the
 *   words that prove it, missing, or not relevant with why. The words are looked for in the document; without them the
 *   topic is refused, so nothing is called covered that nobody can open.
 * - **A person's word stays.** A topic that a person called not relevant (`excludeTopic`, with a reason) is not asked
 *   again: the agent's list leaves it out and `recordTopics` refuses it, until a person takes that back. The kinds of
 *   system that a person chose stay too.
 * - **Documents change.** Where a proof stands is worked out at each read: its criterion may have another number by now,
 *   and a topic whose words are all gone is `outdated`, not covered.
 *
 * Every change writes one `specs.topic*` event with ids, states and counts, never a note, a reason or a quote. Changes of
 * one project's topics run one after another.
 */
import type { OrgTx } from '@nexgile/db'
import {
  TOPIC_LIMITS,
  type OpenPointState,
  type ProjectTopic,
  type ProjectTopicList,
  type SetTopicSystemsBody,
  type TopicFinding,
  type TopicPlace,
  type TopicState,
} from '@nexgile/platform-client'
import type { QualitySystem } from '@nexgile/spec-model/quality-catalogue'
import { topicsFor } from '@nexgile/spec-model/topic-catalogue'
import type { TopicDocument } from '@nexgile/spec-model/topic-passages'
import { ApiError } from '../../http/errors.ts'
import { requireUnchanged } from '../../http/unchanged.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { uuids } from '../demands/store.ts'
import { touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { isUuid } from '../work-items/rules.ts'
import { finder, judgeTopics, TOPIC_DOCUMENT_KINDS, topicsLeft, topicsWithPassages, type FoundTopic, type RecordedTopics, type TopicsToCheck } from './judge.ts'
import { knownTopics, type KnownTopic } from './own.ts'

/** One check reads this much: the documents that changed last come first. */
const DOCUMENTS_MAX = 2_500
const BYTES_MAX = 16 * 1024 * 1024

interface TopicRow {
  topic: string
  finding: TopicFinding | null
  note: string | null
  places: Array<{ documentId: string; quote: string }>
  checkedAt: Date | null
  excludedReason: string | null
  excludedByName: string | null
  excludedAt: Date | null
  pointNumber: number | null
  pointState: OpenPointState | null
}

interface CheckRow {
  systems: QualitySystem[]
  systemsAt: Date | null
  checkedAt: Date | null
  checkedByName: string | null
}

const checkRow = async (tx: OrgTx, projectId: string): Promise<CheckRow | null> => {
  const [row] = await tx.named('specs.topics.check')<CheckRow>`
    select c.systems, c.systems_at as "systemsAt", c.checked_at as "checkedAt", (select left(u.display_name, 200) from users u where u.id = c.checked_by) as "checkedByName"
    from project_topic_checks c where c.org_id = ${tx.orgId} and c.project_id = ${projectId}`
  return row ?? null
}

const topicRows = (tx: OrgTx, projectId: string) => tx.named('specs.topics.list')<TopicRow>`
  select t.topic, t.finding, t.note, t.places, t.checked_at as "checkedAt", t.excluded_reason as "excludedReason",
    (select left(u.display_name, 200) from users u where u.id = t.excluded_by) as "excludedByName", t.excluded_at as "excludedAt", p.number as "pointNumber", p.state as "pointState"
  from project_topics t left join open_points p on p.org_id = t.org_id and p.id = t.point_id
  where t.org_id = ${tx.orgId} and t.project_id = ${projectId}`

interface DocumentRow extends TopicDocument {
  title: string
  name: string | null
  specSlug: string | null
}

/** Live documents of the project that say something about the product, the one changed last first. */
const documentsOf = (tx: OrgTx, projectId: string, ids: readonly string[] | null) => tx.named('specs.topics.documents')<DocumentRow>`
  select id, kind, markdown, title, name, "specSlug" from (
    select d.id, d.kind, d.markdown, left(coalesce(s.title, d.title), 400) as title, d.name, s.slug as "specSlug", d.updated_at, sum(d.size_bytes) over (order by d.updated_at desc, d.id) as total
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = any(${`{${TOPIC_DOCUMENT_KINDS.join(',')}}`}::text[])
      and (${ids === null} or d.id = any(${uuids(ids ?? [])}::uuid[])) and d.deleted_at is null and d.retired_at is null and (d.spec_id is null or s.deleted_at is null)
  ) d where total <= ${BYTES_MAX} order by updated_at desc, id limit ${DOCUMENTS_MAX}`

function stateOf(row: TopicRow | undefined, places: readonly TopicPlace[]): TopicState {
  if (row?.excludedAt) return 'not_relevant'
  if (!row?.finding) return 'unchecked'
  if (row.finding === 'not_relevant') return 'to_confirm'
  return row.finding !== 'missing' && places.every((p) => p.isGone) ? 'outdated' : row.finding
}

/** A project's topics: those that matter for its kinds of system, each as it stands. */
export async function projectTopics(tx: OrgTx, projectId: string, enabled: boolean): Promise<ProjectTopicList> {
  const check = await checkRow(tx, projectId)
  const rows = new Map((await topicRows(tx, projectId)).map((r) => [r.topic, r]))
  const topics = topicsFor(check?.systems ?? [], await knownTopics(tx))
  const named = topics.flatMap((t) => rows.get(t.id)?.places ?? [])
  const { document, find } = finder(named.length === 0 ? [] : await documentsOf(tx, projectId, named.map((p) => p.documentId)))
  const placeJson = (p: TopicRow['places'][number]): TopicPlace => {
    const at = document(p.documentId)
    const found = find(p.documentId, p.quote)
    return {
      document: at ? { id: at.id, kind: at.kind as NonNullable<TopicPlace['document']>['kind'], title: at.title, name: at.name, specSlug: at.specSlug } : null,
      anchor: found?.anchor ?? null,
      headingPath: found?.headingPath ?? [],
      quote: p.quote,
      isGone: found === null,
    }
  }
  const topicJson = (t: KnownTopic): ProjectTopic => {
    const row = rows.get(t.id)
    const places = (row?.places ?? []).map(placeJson)
    return {
      id: t.id,
      name: t.name,
      question: t.question,
      examples: [...t.examples],
      systems: [...t.systems],
      isOwn: t.isOwn,
      seeAlso: t.seeAlso ?? null,
      state: stateOf(row, places),
      found: row?.finding && row.checkedAt ? { finding: row.finding, note: row.note, places, checkedAt: row.checkedAt.toISOString() } : null,
      excluded: row?.excludedAt ? { reason: row.excludedReason ?? '', byName: row.excludedByName, at: row.excludedAt.toISOString() } : null,
      point: row?.pointNumber && row.pointState ? { number: row.pointNumber, state: row.pointState } : null,
    }
  }
  return {
    enabled,
    systems: check?.systems ?? [],
    isSystemsChosen: check?.systemsAt != null,
    checkedAt: check?.checkedAt?.toISOString() ?? null,
    checkedByName: check?.checkedByName ?? null,
    items: topics.map(topicJson),
  }
}

// ---- what a person says ----

const lockTopics = (tx: OrgTx, projectId: string) => tx.named('specs.topics.lock')`select pg_advisory_xact_lock(hashtextextended(${`project_topics:${projectId}`}, 0))`

async function requireTopic(tx: OrgTx, topic: string): Promise<KnownTopic> {
  const known = (await knownTopics(tx)).find((t) => t.id === topic)
  if (!known) throw new ApiError('not_found')
  return known
}

const rowOf = async (tx: OrgTx, projectId: string, topic: string) => {
  const [row] = await tx.named('specs.topics.get')<{ reason: string | null; pointId: string | null }>`
    select excluded_reason as reason, point_id as "pointId" from project_topics where org_id = ${tx.orgId} and project_id = ${projectId} and topic = ${topic}`
  return row ?? { reason: null, pointId: null }
}

const eventOf = (projectId: string, actor: SpecsChangeActor) => ({ projectId, objectType: 'spec_project', objectId: projectId, eventType: 'topics.changed', ...eventActor(actor), meta: actor.meta })

/** The kinds of system the project is, chosen by a person: the agent keeps to them from now on. */
export async function setSystems(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, { systems, expected }: SetTopicSystemsBody): Promise<void> {
  await lockTopics(tx, projectId)
  const before = await checkRow(tx, projectId)
  requireUnchanged(expected, [...(before?.systems ?? [])])
  if (before?.systemsAt && Bun.deepEquals([...before.systems].sort(), [...systems].sort())) return
  const at = new Date(ctx.now())
  await tx.named('specs.topics.set_systems')`
    insert into project_topic_checks (org_id, project_id, systems, systems_by, systems_at, created_at, updated_at)
    values (${tx.orgId}, ${projectId}, ${`{${systems.join(',')}}`}::text[], ${actor.userId}, ${at}, ${at}, ${at})
    on conflict (org_id, project_id) do update set systems = excluded.systems, systems_by = excluded.systems_by, systems_at = excluded.systems_at, updated_at = excluded.updated_at`
  await recordSpecsEvent(tx, ctx, { ...eventOf(projectId, actor), verb: 'specs.topics.systems_set', data: { project_id: projectId, systems: [...systems] } })
  await touchProject(tx, projectId, at)
}

/** The topic does not matter in this project, and why. 409 `stale_revision` when somebody gave another reason already. */
export async function excludeTopic(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, topic: string, given: string): Promise<void> {
  await requireTopic(tx, topic)
  const reason = await enforceText(tx, given, TOPIC_LIMITS.reasonChars)
  await lockTopics(tx, projectId)
  const before = await rowOf(tx, projectId, topic)
  if (before.reason === reason) return
  if (before.reason !== null) throw new ApiError('stale_revision', 'Somebody said already that this topic does not matter here: look at their reason first.')
  const at = new Date(ctx.now())
  await tx.named('specs.topics.exclude')`
    insert into project_topics (org_id, project_id, topic, excluded_reason, excluded_by, excluded_at, created_at, updated_at)
    values (${tx.orgId}, ${projectId}, ${topic}, ${reason}, ${actor.userId}, ${at}, ${at}, ${at})
    on conflict (org_id, project_id, topic) do update
      set excluded_reason = excluded.excluded_reason, excluded_by = excluded.excluded_by, excluded_at = excluded.excluded_at, updated_at = excluded.updated_at`
  await recordSpecsEvent(tx, ctx, { ...eventOf(projectId, actor), verb: 'specs.topic.excluded', data: { project_id: projectId, topic } })
  await touchProject(tx, projectId, at)
}

/** The topic matters after all: it stands as the agent found it last. */
export async function includeTopic(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, topic: string): Promise<void> {
  await requireTopic(tx, topic)
  await lockTopics(tx, projectId)
  if ((await rowOf(tx, projectId, topic)).reason === null) return
  const at = new Date(ctx.now())
  await tx.named('specs.topics.include')`
    update project_topics set excluded_reason = null, excluded_by = null, excluded_at = null, updated_at = ${at} where org_id = ${tx.orgId} and project_id = ${projectId} and topic = ${topic}`
  await recordSpecsEvent(tx, ctx, { ...eventOf(projectId, actor), verb: 'specs.topic.included', data: { project_id: projectId, topic } })
  await touchProject(tx, projectId, at)
}

/** The open point that somebody made of a topic; null: none. 400 for a number that is no open point of the project. */
export async function setTopicPoint(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, topic: string, number: number | null): Promise<void> {
  await requireTopic(tx, topic)
  await lockTopics(tx, projectId)
  const [point] = number === null ? [] : await tx.named('specs.topics.point')<{ id: string }>`select id from open_points where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${number}`
  if (number !== null && !point) throw new ApiError('validation_failed', 'The project has no such open point.', { details: [{ path: 'point', code: 'custom', message: 'is not an open point of the project' }] })
  const pointId = point?.id ?? null
  if ((await rowOf(tx, projectId, topic)).pointId === pointId) return
  const at = new Date(ctx.now())
  await tx.named('specs.topics.set_point')`
    insert into project_topics (org_id, project_id, topic, point_id, created_at, updated_at) values (${tx.orgId}, ${projectId}, ${topic}, ${pointId}, ${at}, ${at})
    on conflict (org_id, project_id, topic) do update set point_id = excluded.point_id, updated_at = excluded.updated_at`
  await recordSpecsEvent(tx, ctx, { ...eventOf(projectId, actor), verb: 'specs.topic.point_set', data: { project_id: projectId, topic, ...(number === null ? {} : { point: number }) } })
  await touchProject(tx, projectId, at)
}

// ---- what the agent does ----

/** The topics a check goes through, each with the passages of the documents that have its words. Null: which kinds of system the project is, nobody said yet. */
export async function topicsToCheck(tx: OrgTx, projectId: string, asked: readonly QualitySystem[]): Promise<TopicsToCheck | null> {
  const check = await checkRow(tx, projectId)
  const isChosen = check?.systemsAt != null
  const systems = isChosen || asked.length === 0 ? (check?.systems ?? []) : [...asked]
  if (systems.length === 0) return null
  const reasons = new Map((await topicRows(tx, projectId)).flatMap((r) => (r.excludedAt ? [[r.topic, r.excludedReason ?? ''] as const] : [])))
  const documents = await documentsOf(tx, projectId, null)
  const [count] = await tx.named('specs.topics.count_documents')<{ total: number }>`
    select count(*)::int as total from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = any(${`{${TOPIC_DOCUMENT_KINDS.join(',')}}`}::text[]) and d.deleted_at is null and d.retired_at is null and (d.spec_id is null or s.deleted_at is null)`
  return {
    systems,
    isChosen,
    ...topicsWithPassages(await knownTopics(tx), systems, reasons, documents),
    unread: (count?.total ?? documents.length) - documents.length,
  }
}

/**
 * What the agent found, for one or more topics. Those that cannot be taken are refused one by one, with why; the others
 * are kept. Null: which kinds of system the project is, nobody said yet. The caller checked who may do it.
 */
export async function recordTopics(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, systems: readonly QualitySystem[], found: readonly FoundTopic[]): Promise<RecordedTopics | null> {
  await lockTopics(tx, projectId)
  const check = await checkRow(tx, projectId)
  const kinds = check && (check.systemsAt || systems.length === 0) ? check.systems : [...systems]
  if (kinds.length === 0) return null
  const known = await knownTopics(tx)
  const excluded = new Set((await topicRows(tx, projectId)).filter((r) => r.excludedAt).map((r) => r.topic))
  const documents = await documentsOf(tx, projectId, found.flatMap((f) => (f.proofs ?? []).map((p) => p.documentId)).filter(isUuid))
  const { problems, counts, taken } = judgeTopics(found, { known, systems: kinds, excluded, documents })
  if (taken.length > 0) {
    const at = new Date(ctx.now())
    await tx.named('specs.topics.record')`
      insert into project_topics (org_id, project_id, topic, finding, note, places, checked_by, checked_at, created_at, updated_at)
      select ${tx.orgId}, ${projectId}, r.topic, r.finding, r.note, r.places, ${actor.userId}, ${at}, ${at}, ${at}
      from jsonb_to_recordset((${{ v: taken }}::jsonb) -> 'v') as r(topic text, finding text, note text, places jsonb)
      on conflict (org_id, project_id, topic) do update
        set finding = excluded.finding, note = excluded.note, places = excluded.places, checked_by = excluded.checked_by, checked_at = excluded.checked_at, updated_at = excluded.updated_at`
    await tx.named('specs.topics.checked')`
      insert into project_topic_checks (org_id, project_id, systems, checked_by, checked_at, created_at, updated_at)
      values (${tx.orgId}, ${projectId}, ${`{${kinds.join(',')}}`}::text[], ${actor.userId}, ${at}, ${at}, ${at})
      on conflict (org_id, project_id) do update set systems = excluded.systems, checked_by = excluded.checked_by, checked_at = excluded.checked_at, updated_at = excluded.updated_at`
    await recordSpecsEvent(tx, ctx, { ...eventOf(projectId, actor), verb: 'specs.topics.checked', data: { project_id: projectId, ...counts } })
    await touchProject(tx, projectId, at)
  }
  const said = new Set((await topicRows(tx, projectId)).filter((r) => r.finding !== null || r.excludedAt).map((r) => r.topic))
  return { problems, counts, left: topicsLeft(known, kinds, said) }
}
