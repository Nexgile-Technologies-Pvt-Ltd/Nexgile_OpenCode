/**
 * The topics an organisation added to the product's (SCP-12, docs/specs/missing-topics.md): `organization_topics`
 * (migration 0261). Every member reads them (`org.read`), since every project's list has them; owners and admins change
 * them (`org.update`). A save names the revision it was made from. A deleted topic takes along what projects said of it.
 *
 * Each change is in the audit log (`specs.own_topic.*`) with the topic's id and the changed fields, never its words.
 */
import type { OrgTx } from '@nexgile/db'
import { OwnTopicContent, TOPIC_LIMITS, type OwnTopic, type PutOwnTopicBody } from '@nexgile/platform-client'
import type { QualitySystem } from '@nexgile/spec-model/quality-catalogue'
import { PROJECT_TOPICS, type ProjectTopic as CatalogueTopic } from '@nexgile/spec-model/topic-catalogue'
import { ApiError } from '../../http/errors.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { readSetting } from '../../stored-setting.ts'

/** A topic of the product or of the organisation, as a project's list and the agent's tools use it. */
export interface KnownTopic extends Omit<CatalogueTopic, 'systems' | 'examples'> {
  systems: readonly QualitySystem[]
  examples: readonly string[]
  isOwn: boolean
}

interface OwnRow {
  id: string
  content: unknown
  revision: number
  updatedByName: string | null
  updatedAt: Date
}

const rowsOf = (tx: OrgTx, id: string | null = null) => tx.named('specs.own_topics.list')<OwnRow>`
  select t.id, t.content, t.revision, (select left(u.display_name, 200) from users u where u.id = t.updated_by) as "updatedByName", t.updated_at as "updatedAt"
  from organization_topics t where t.org_id = ${tx.orgId} and (${id}::uuid is null or t.id = ${id}::uuid) order by t.created_at, t.id limit ${TOPIC_LIMITS.ownPerOrg}`

/** The stored words; null for a row that no longer fits, which is left out. */
const contentOf = (row: Pick<OwnRow, 'content'>): OwnTopicContent | null => readSetting(OwnTopicContent, row.content).result.data ?? null

export async function ownTopics(tx: OrgTx): Promise<OwnTopic[]> {
  return (await rowsOf(tx)).flatMap((row) => {
    const topic = contentOf(row)
    return topic ? [{ id: row.id, topic, revision: row.revision, updatedByName: row.updatedByName, updatedAt: row.updatedAt.toISOString() }] : []
  })
}

/** Every topic there is for the organisation: the product's, then its own. */
export async function knownTopics(tx: OrgTx): Promise<KnownTopic[]> {
  return [
    ...PROJECT_TOPICS.map((t) => ({ ...t, isOwn: false })),
    ...(await ownTopics(tx)).map(({ id, topic }) => ({ ...topic, id, words: { en: topic.words.length > 0 ? topic.words : [topic.name], de: [], fr: [] }, isOwn: true })),
  ]
}

/** Changes of one organisation's topics, one after another: its count depends on them. */
const lockTopics = (tx: OrgTx) => tx.named('specs.own_topics.lock')`select pg_advisory_xact_lock(hashtextextended(${`organization_topics:${tx.orgId}`}, 0))`

const auditEntry = (tx: OrgTx, actor: SpecsChangeActor, id: string) => ({
  orgId: tx.orgId,
  actor: { type: 'user' as const, id: actor.userId },
  target: { type: 'own_topic' as const, id },
  outcome: 'success' as const,
  requestId: actor.meta?.requestId ?? null,
  ip: actor.meta?.ip ?? null,
  userAgent: actor.meta?.userAgent ?? null,
})

async function readTopic(tx: OrgTx, id: string): Promise<OwnTopic> {
  const topic = (await ownTopics(tx)).find((t) => t.id === id)
  if (!topic) throw new ApiError('not_found')
  return topic
}

/** 422 `limit_reached` past 50. */
export async function createOwnTopic(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, topic: OwnTopicContent): Promise<OwnTopic> {
  await lockTopics(tx)
  const max = TOPIC_LIMITS.ownPerOrg
  if ((await rowsOf(tx)).length >= max) {
    const limit = 'own_topics_per_org'
    ctx.onLimit?.(limit)
    throw new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
  }
  const id = Bun.randomUUIDv7()
  const at = new Date(ctx.now())
  await tx.named('specs.own_topics.insert')`
    insert into organization_topics (id, org_id, content, created_by, updated_by, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${topic}::jsonb, ${actor.userId}, ${actor.userId}, ${at}, ${at})`
  await ctx.audit.record({ ...auditEntry(tx, actor, id), action: 'specs.own_topic.created', details: {} }, tx)
  return readTopic(tx, id)
}

const FIELDS = ['name', 'question', 'examples', 'systems', 'words'] as const

/** 404 for a topic that is gone, 409 `stale_revision` when it changed meanwhile. A save that changes nothing writes nothing. */
export async function putOwnTopic(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, id: string, body: PutOwnTopicBody): Promise<OwnTopic> {
  await lockTopics(tx)
  const before = await readTopic(tx, id)
  const fields = FIELDS.filter((f) => !Bun.deepEquals(before.topic[f], body.topic[f]))
  if (fields.length === 0) return before
  if (before.revision !== body.revision) {
    throw new ApiError('stale_revision', 'Somebody changed this topic since you opened it: look at it again, then save.', { details: { revision: before.revision } })
  }
  await tx.named('specs.own_topics.put')`
    update organization_topics set content = ${body.topic}::jsonb, revision = revision + 1, updated_by = ${actor.userId}, updated_at = ${new Date(ctx.now())}
    where org_id = ${tx.orgId} and id = ${id}`
  await ctx.audit.record({ ...auditEntry(tx, actor, id), action: 'specs.own_topic.updated', details: { fields } }, tx)
  return readTopic(tx, id)
}

/** Takes the topic away, and with it what every project said of it. */
export async function deleteOwnTopic(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, id: string): Promise<void> {
  await lockTopics(tx)
  const gone = await tx.named('specs.own_topics.delete')<{ id: string }>`delete from organization_topics where org_id = ${tx.orgId} and id = ${id} returning id`
  if (gone.length === 0) throw new ApiError('not_found')
  const projects = await tx.named('specs.own_topics.forget')<{ projectId: string }>`delete from project_topics where org_id = ${tx.orgId} and topic = ${id} returning project_id as "projectId"`
  await ctx.audit.record({ ...auditEntry(tx, actor, id), action: 'specs.own_topic.deleted', details: { projects: projects.length } }, tx)
}
