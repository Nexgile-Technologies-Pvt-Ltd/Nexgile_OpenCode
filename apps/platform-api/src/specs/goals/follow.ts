/**
 * What a change of a text does to the goals of its project and to what serves them (SCP-14), in the transaction of that
 * change. Apart from the rest, so that the co-editing service can use it without the routes, as `scope/rows.ts` is.
 *
 * **The goals** are read from the project's product and steering documents (`@nexgile/spec-model/goals`) whenever one of
 * them is stored, made or deleted. What became of a goal is kept as a change, with who wrote it. A document is stored
 * every few seconds while somebody types, so what one person does to a goal within an hour is one change: it is written
 * over until somebody gave a reason for it, or decided about a requirement in between. A goal that is as it was before is
 * no change (an undo, a line that was cut and put in elsewhere).
 *
 * **The links** follow their requirement, as everything beside a text does.
 */
import type { OrgTx } from '@nexgile/db'
import { projectGoals, sameGoal, type ProjectGoal } from '@nexgile/spec-model/goals'
import { followRememberedAnchors, sourceAnchorsOf } from '@nexgile/spec-model'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { recordSpecsEvent, type SpecsEvent, type SpecsEventContext } from '../activity.ts'

/** The documents that hold goals: "Problem and goals" and whatever else a project keeps next to its specs. */
export const GOAL_DOCUMENT_KINDS = ['product', 'steering'] as const
export const hasGoalDocumentKind = (kind: string): boolean => (GOAL_DOCUMENT_KINDS as readonly string[]).includes(kind)

/** What one person writes within this long is one change. */
export const ONE_CHANGE_MS = 60 * 60_000

const lockGoals = (tx: OrgTx, projectId: string) => tx.named('specs.goals.lock')`select pg_advisory_xact_lock(hashtextextended(${`project_goals:${projectId}`}, 0))`

export interface GoalDocumentRow {
  id: string
  name: string | null
  title: string
  markdown: string
}

/** The live documents of a project in which an ID of a goal stands. */
export const goalDocuments = (tx: OrgTx, projectId: string) => tx.named('specs.goals.documents')<GoalDocumentRow>`
  select id, name, title, markdown from spec_documents
  where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = any(${`{${GOAL_DOCUMENT_KINDS.join(',')}}`}::text[]) and deleted_at is null and markdown ~* 'goal-[0-9]'
  order by created_at, id`

interface GoalRow {
  id: string
  number: number
  words: string
  documentId: string | null
  isGone: boolean
}

interface LastChange {
  id: string
  goalId: string
  was: string | null
  now: string | null
  /** Whether what happens now still belongs to it. */
  isOpen: boolean
}

type Who = Pick<SpecsEvent, 'source' | 'actorUserId'>

/** Who wrote what a document says now: also who accepted a suggestion, which the room that stores it does not count as writing. */
export async function writerOf(tx: OrgTx, documentId: string, otherwise: Who): Promise<Who> {
  const [last] = await tx.named('specs.goals.writer')<{ userId: string | null }>`
    select actor_user_id as "userId" from spec_document_updates where org_id = ${tx.orgId} and document_id = ${documentId} order by id desc limit 1`
  return last?.userId ? { source: 'person', actorUserId: last.userId } : otherwise
}

/** The goals of the project are read again; nothing is written while they are as they were. */
export async function followGoalsInTx(tx: OrgTx, ctx: SpecsEventContext, who: Who, projectId: string, at: Date = new Date()): Promise<void> {
  await lockGoals(tx, projectId)
  const written = new Map<number, ProjectGoal>(projectGoals(await goalDocuments(tx, projectId)).map((g) => [g.number, g]))
  const stored = await tx.named('specs.goals.stored')<GoalRow>`
    select id, number, words, document_id as "documentId", gone_at is not null as "isGone" from project_goals where org_id = ${tx.orgId} and project_id = ${projectId}`
  const known = new Map(stored.map((g) => [g.number, g]))

  const added: Array<{ id: string; number: number; words: string; document: string }> = []
  const updated: Array<{ id: string; words: string; document: string | null; gone: boolean }> = []
  const changes: Array<{ goalId: string; was: string | null; now: string | null }> = []
  for (const goal of written.values()) {
    const before = known.get(goal.number)
    if (!before) {
      const id = Bun.randomUUIDv7()
      added.push({ id, number: goal.number, words: goal.words, document: goal.documentId })
      changes.push({ goalId: id, was: null, now: goal.words })
      continue
    }
    if (before.words === goal.words && before.documentId === goal.documentId && !before.isGone) continue
    updated.push({ id: before.id, words: goal.words, document: goal.documentId, gone: false })
    if (before.isGone || !sameGoal(before.words, goal.words)) changes.push({ goalId: before.id, was: before.isGone ? null : before.words, now: goal.words })
  }
  for (const before of stored) {
    if (before.isGone || written.has(before.number)) continue
    // it keeps the document it was in last
    updated.push({ id: before.id, words: before.words, document: before.documentId, gone: true })
    changes.push({ goalId: before.id, was: before.words, now: null })
  }
  if (added.length > 0) {
    await tx.named('specs.goals.insert')`
      insert into project_goals (id, org_id, project_id, number, words, document_id, created_at)
      select g.id, ${tx.orgId}, ${projectId}, g.number, g.words, g.document, ${at} from jsonb_to_recordset((${{ v: added }}::jsonb) -> 'v') as g(id uuid, number int, words text, document uuid)`
  }
  if (updated.length > 0) {
    await tx.named('specs.goals.update')`
      update project_goals g set words = c.words, document_id = c.document, gone_at = case when c.gone then ${at}::timestamptz end
      from jsonb_to_recordset((${{ v: updated }}::jsonb) -> 'v') as c(id uuid, words text, document uuid, gone boolean)
      where g.org_id = ${tx.orgId} and g.id = c.id`
  }
  const fresh = await keepChanges(tx, projectId, who.actorUserId ?? null, changes, at)
  if (fresh.length === 0) return
  const count = (of: (c: (typeof fresh)[number]) => boolean) => fresh.filter(of).length
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.goals.changed',
    objectType: 'spec_project',
    objectId: projectId,
    eventType: 'goals.changed',
    ...who,
    data: { project_id: projectId, added: count((c) => c.was === null), changed: count((c) => c.was !== null && c.now !== null), removed: count((c) => c.now === null) },
  })
}

/** Writes the changes, each over the last one of its goal where it belongs to that; answers those that are new. */
async function keepChanges(tx: OrgTx, projectId: string, userId: string | null, changes: ReadonlyArray<{ goalId: string; was: string | null; now: string | null }>, at: Date) {
  if (changes.length === 0) return []
  const last = await tx.named('specs.goals.last_changes')<LastChange>`
    select distinct on (c.goal_id) c.id, c.goal_id as "goalId", c.was, c.now,
      c.reason is null and c.changed_by is not distinct from ${userId}::uuid and c.changed_at > ${new Date(at.getTime() - ONE_CHANGE_MS)}
        and not exists (select 1 from requirement_goals r where r.org_id = c.org_id and r.goal_id = c.goal_id and coalesce(r.decided_at, r.created_at) >= c.created_at) as "isOpen"
    from goal_changes c where c.org_id = ${tx.orgId} and c.goal_id = any(${`{${changes.map((c) => c.goalId).join(',')}}`}::uuid[]) order by c.goal_id, c.created_at desc, c.id desc`
  const open = new Map(last.filter((c) => c.isOpen).map((c) => [c.goalId, c]))
  const fresh: Array<{ id: string; goal: string; was: string | null; now: string | null }> = []
  const over: Array<{ id: string; now: string | null }> = []
  const undone: string[] = []
  for (const { goalId, was, now } of changes) {
    const before = open.get(goalId)
    if (!before) fresh.push({ id: Bun.randomUUIDv7(), goal: goalId, was, now })
    else if (before.was === null ? now === null : now !== null && sameGoal(before.was, now)) undone.push(before.id)
    else over.push({ id: before.id, now })
  }
  if (undone.length > 0) await tx.named('specs.goals.undone_changes')`delete from goal_changes where org_id = ${tx.orgId} and id = any(${`{${undone.join(',')}}`}::uuid[])`
  if (over.length > 0) {
    await tx.named('specs.goals.go_on_changing')`
      update goal_changes g set now = c.now, changed_at = ${at} from jsonb_to_recordset((${{ v: over }}::jsonb) -> 'v') as c(id uuid, now text) where g.org_id = ${tx.orgId} and g.id = c.id`
  }
  if (fresh.length > 0) {
    await tx.named('specs.goals.insert_changes')`
      insert into goal_changes (id, org_id, project_id, goal_id, was, now, changed_by, changed_at, created_at)
      select c.id, ${tx.orgId}, ${projectId}, c.goal, c.was, c.now, ${userId}::uuid, ${at}, ${at} from jsonb_to_recordset((${{ v: fresh }}::jsonb) -> 'v') as c(id uuid, goal uuid, was text, now text)`
  }
  // a goal that was written and taken out again, and that nothing ever served, was never there
  await tx.named('specs.goals.never_there')`
    delete from project_goals g where g.org_id = ${tx.orgId} and g.project_id = ${projectId} and g.gone_at is not null
      and not exists (select 1 from goal_changes c where c.org_id = g.org_id and c.goal_id = g.id) and not exists (select 1 from requirement_goals r where r.org_id = g.org_id and r.goal_id = g.id)`
  return fresh
}

/** The links of a document follow their requirements from one text to another (the document's row is locked). */
export async function followGoalLinksInTx(tx: OrgTx, input: { documentId: string; kind: SpecDocumentKind; previous: string; markdown: string }): Promise<void> {
  const rows = await tx.named('specs.goals.link_places')<{ id: string; anchor: string; text: string; gone: boolean }>`
    select id, anchor, anchor_text as text, anchor_gone_at is not null as gone from requirement_goals
    where org_id = ${tx.orgId} and document_id = ${input.documentId} order by created_at, id for update`
  const moved = followRememberedAnchors(rows, sourceAnchorsOf(input.previous, input.kind), sourceAnchorsOf(input.markdown, input.kind))
  const changes = rows.flatMap((from, i) => {
    const to = moved[i]!
    return from.anchor === to.anchor && from.text === to.text && from.gone === to.gone ? [] : [{ id: from.id, ...to }]
  })
  if (changes.length === 0) return
  await tx.named('specs.goals.follow_links')`
    update requirement_goals r set anchor = c.anchor, anchor_text = c.text, anchor_gone_at = case when c.gone then coalesce(r.anchor_gone_at, now()) end
    from jsonb_to_recordset((${{ v: changes }}::jsonb) -> 'v') as c(id uuid, anchor text, text text, gone boolean)
    where r.org_id = ${tx.orgId} and r.id = c.id`
}
