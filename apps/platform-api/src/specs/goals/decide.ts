/**
 * What people and the agent say about the goals of requirements (SCP-14): which goal a requirement serves, what becomes of
 * it when the goal changed, why the goal changed, and what happens to the open work of what was dropped.
 *
 * - **A group is one step.** Every decision names links in the state the person saw; one that somebody else decided about
 *   meanwhile, or whose requirement is gone, is left alone and counted. Nothing is ever decided twice by a double click.
 * - **A goal is chosen by its words.** Whoever keeps 23 requirements for `GOAL-7` read what it says; when it says something
 *   else by now, 409 `stale_revision`.
 * - **Dropping** makes the requirement "not now" on the Scope board (SCP-11), so that nobody plans, tests or builds it, and
 *   leaves its text and its work alone: its open work items are only listed, and a person cancels them.
 *
 * Locks, always in this order: the project's scope, the documents, the links, the work items. The words of a goal are read
 * without a lock: a link that was made for words that change at that moment is affected by the change, as any other.
 *
 * Every change writes one `specs.goals.*` event with ids and counts, never a goal's words, a title or a reason.
 */
import type { OrgTx } from '@nexgile/db'
import { GOALS_LIMITS, type DecideGoalsBody, type DecideGoalWorkBody, type GoalChange, type GoalLinkState, type GoalsDecided, type GoalWorkDecided } from '@nexgile/platform-client'
import { goalId, sameGoal } from '@nexgile/spec-model/goals'
import { exactAnchorId, isAmbiguousAnchor, resolveSourceAnchor, sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import type { z } from 'zod'
import { ApiError } from '../../http/errors.ts'
import { enforceText } from '../../knowledge/personal-data/texts.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { uuids } from '../demands/store.ts'
import { keyOf } from '../scope/board.ts'
import { findRequirement, leaveOut, lockDocuments, lockScope, takeBackIn } from '../scope/store.ts'
import { touchProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { cancelWorkItem, type WorkItemsContext } from '../work-items/service.ts'
import { droppedWork, goalsNow, readChanges, readGoals, requirementDocuments, requirementsNow, requirementTexts, type GoalRow, type GoalsNow, type LinkNow, type RequirementNow } from './store.ts'

const L = GOALS_LIMITS

const stale = (message: string, details: Record<string, unknown>) => new ApiError('stale_revision', message, { details })

/** The goal a person chose, as they read it. One that nothing served leaves nothing behind when it goes, so an ID that is not here is gone too, whoever's it was. */
function chosenGoal(goals: ReadonlyMap<string, GoalRow>, chosen: { goalId: string; words: string }): GoalRow {
  const goal = goals.get(chosen.goalId)
  if (!goal || goal.isGone) throw stale(`${goal ? goalId(goal.number) : 'This goal'} is not in the documents any more: choose another goal.`, { reason: 'goal_gone' })
  if (!sameGoal(goal.words, chosen.words)) throw stale(`${goalId(goal.number)} has other words now: read them first.`, { reason: 'goal_changed' })
  return goal
}

interface Selected {
  requirement: RequirementNow
  link: LinkNow
}

/** The project's goals and requirements while nothing about these links can change: their documents are locked. */
async function lockedNow(tx: OrgTx, projectId: string, documentIds: readonly string[]): Promise<GoalsNow> {
  await lockScope(tx, projectId)
  await lockDocuments(tx, documentIds)
  const wanted = new Set(documentIds)
  return requirementsNow(tx, await readGoals(tx, projectId), (await requirementDocuments(tx, projectId)).filter((d) => wanted.has(d.id)))
}

async function lockLinks(tx: OrgTx, projectId: string, linkIds: readonly string[], from: (state: GoalLinkState) => boolean): Promise<{ now: GoalsNow; selected: Selected[] }> {
  const documents = await tx.named('specs.goals.link_documents')<{ id: string }>`
    select distinct document_id as id from requirement_goals where org_id = ${tx.orgId} and project_id = ${projectId} and id = any(${uuids(linkIds)}::uuid[])`
  const now = await lockedNow(tx, projectId, documents.map((d) => d.id))
  const wanted = new Set(linkIds)
  return { now, selected: now.requirements.flatMap((requirement) => requirement.links.filter((l) => wanted.has(l.id) && from(l.state)).map((link) => ({ requirement, link }))) }
}

const deleteLinks = async (tx: OrgTx, ids: readonly string[]): Promise<void> => {
  if (ids.length > 0) await tx.named('specs.goals.delete_links')`delete from requirement_goals where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`
}

/** These links are a person's word now, for the goal as it reads today; whatever was decided about them before is over. */
const confirmLinks = async (tx: OrgTx, actor: SpecsChangeActor, links: ReadonlyArray<{ id: string; words: string }>, at: Date): Promise<void> => {
  if (links.length === 0) return
  await tx.named('specs.goals.confirm')`
    update requirement_goals r set status = 'accepted', goal_words = c.words, decided_by = ${actor.userId}, decided_at = ${at}, outcome = null, outcome_sha = null, importance_before = null, kept_items = '{}'
    from jsonb_to_recordset((${{ v: links }}::jsonb) -> 'v') as c(id uuid, words text) where r.org_id = ${tx.orgId} and r.id = c.id`
}

interface NewLink {
  requirement: RequirementNow
  goal: GoalRow
  /** The agent's; empty for a person's. */
  reason: string
}

async function insertLinks(tx: OrgTx, actor: SpecsChangeActor, projectId: string, links: readonly NewLink[], by: 'agent' | 'person', at: Date): Promise<void> {
  if (links.length === 0) return
  const isDecided = by === 'person'
  const rows = links.map(({ requirement: { document, requirement }, goal, reason }) => ({ id: Bun.randomUUIDv7(), document: document.id, anchor: requirement.id, text: requirement.title, goal: goal.id, words: isDecided ? goal.words : null, reason }))
  await tx.named('specs.goals.insert_links')`
    insert into requirement_goals (id, org_id, project_id, document_id, anchor, anchor_text, goal_id, status, source, reason, goal_words, created_by, created_at, decided_by, decided_at)
    select r.id, ${tx.orgId}, ${projectId}, r.document, r.anchor, r.text, r.goal, ${isDecided ? 'accepted' : 'proposed'}, ${by}, r.reason, r.words, ${actor.userId}, ${at}, ${isDecided ? actor.userId : null}::uuid, ${isDecided ? at : null}::timestamptz
    from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as r(id uuid, document uuid, anchor text, text text, goal uuid, words text, reason text)`
}

/** Dropped requirements that are not any more are as important as they were. */
const undrop = (tx: OrgTx, actor: SpecsChangeActor, selected: readonly Selected[], at: Date) =>
  takeBackIn(tx, actor, selected.filter((s) => s.link.state === 'dropped').map(({ link }) => ({ documentId: link.documentId, anchor: link.anchor, importance: link.importanceBefore ?? 'unsorted' })), at)

const hasRoom = (r: RequirementNow) => r.links.length < L.perRequirement

function full(ctx: SpecsContext): ApiError {
  const [limit, max] = ['goals_per_requirement' as const, L.perRequirement]
  ctx.onLimit?.(limit)
  return new ApiError('limit_reached', `The limit ${limit} (${max}) is reached.`, { details: { limit, max } })
}

type Parsed = z.output<typeof import('@nexgile/platform-client').DecideGoalsBody>

/** Says that requirements serve a goal: a link that waits, or was declined, becomes the person's own. */
async function linkAll(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: Extract<Parsed, { action: 'link' }>, at: Date): Promise<string[]> {
  const now = await lockedNow(tx, projectId, body.places.map((p) => p.documentId))
  const goal = chosenGoal(now.goals, body)
  const chosen = new Map<string, RequirementNow>()
  for (const place of body.places) {
    const found = findRequirement({ ...place, title: place.title ?? '' }, now.places.get(place.documentId) ?? [])
    const own = found && now.requirements.find((r) => r.key === keyOf(place.documentId, found.id))
    if (own) chosen.set(own.key, own)
  }
  const added: NewLink[] = []
  const confirmed: string[] = []
  for (const requirement of chosen.values()) {
    const link = requirement.links.find((l) => l.goalId === goal.id) ?? requirement.declined.find((l) => l.goalId === goal.id)
    if (link) {
      if (!('state' in link) || link.state !== 'serves') confirmed.push(link.id)
      continue
    }
    if (!hasRoom(requirement)) throw full(ctx)
    added.push({ requirement, goal, reason: '' })
  }
  await insertLinks(tx, actor, projectId, added, 'person', at)
  await confirmLinks(tx, actor, confirmed.map((id) => ({ id, words: goal.words })), at)
  return [...chosen.keys()]
}

/** Keeps requirements for a goal: the one they are linked to, as it reads now, or another one in its place. */
async function keepAll(tx: OrgTx, actor: SpecsChangeActor, projectId: string, body: Extract<Parsed, { action: 'keep' }>, at: Date): Promise<string[]> {
  const { now, selected } = await lockLinks(tx, projectId, body.linkIds, (state) => state === body.from)
  const goal = chosenGoal(now.goals, body)
  await undrop(tx, actor, selected, at)
  const others = selected.filter((s) => s.link.goalId !== goal.id)
  await deleteLinks(tx, others.map((s) => s.link.id))
  const confirmed = new Set(selected.filter((s) => s.link.goalId === goal.id).map((s) => s.link.id))
  const added = new Map<string, NewLink>()
  for (const { requirement } of others) {
    const link = requirement.links.find((l) => l.goalId === goal.id) ?? requirement.declined.find((l) => l.goalId === goal.id)
    if (link) confirmed.add(link.id)
    else added.set(requirement.key, { requirement, goal, reason: '' })
  }
  await insertLinks(tx, actor, projectId, [...added.values()], 'person', at)
  await confirmLinks(tx, actor, [...confirmed].map((id) => ({ id, words: goal.words })), at)
  return selected.map((s) => s.requirement.key)
}

async function setOutcome(tx: OrgTx, actor: SpecsChangeActor, rows: ReadonlyArray<{ id: string; outcome: 'change' | 'drop' | null; sha?: string | null; before?: string | null }>, at: Date): Promise<void> {
  if (rows.length === 0) return
  const values = rows.map(({ id, outcome, sha, before }) => ({ id, outcome, sha: sha ?? null, before: before ?? null }))
  await tx.named('specs.goals.outcome')`
    update requirement_goals r set outcome = c.outcome, outcome_sha = c.sha, importance_before = c.before, kept_items = '{}', decided_by = ${actor.userId}, decided_at = ${at}
    from jsonb_to_recordset((${{ v: values }}::jsonb) -> 'v') as c(id uuid, outcome text, sha text, before text) where r.org_id = ${tx.orgId} and r.id = c.id`
}

/** Applies one decision to a group; answers how many of it were as the person saw them. */
export async function decide(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: DecideGoalsBody): Promise<GoalsDecided> {
  const at = new Date(ctx.now())
  const wanted = body.action === 'link' ? new Set(body.places.map((p) => keyOf(p.documentId, p.anchor))).size : new Set(body.linkIds).size
  const keys = await decided(tx, ctx, actor, projectId, body as Parsed, at)
  const done = keys.length
  if (done > 0) {
    await recordSpecsEvent(tx, ctx, {
      projectId,
      verb: 'specs.goals.decided',
      objectType: 'spec_project',
      objectId: projectId,
      eventType: 'goals.changed',
      ...eventActor(actor),
      meta: actor.meta,
      data: { project_id: projectId, action: body.action, requirements: new Set(keys).size, ...('goalId' in body ? { goal_id: body.goalId } : {}) },
    })
    await touchProject(tx, projectId, at)
  }
  return { done, skipped: Math.max(0, wanted - done) }
}

/** Answers the requirement of each link that it changed. */
async function decided(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, body: Parsed, at: Date): Promise<string[]> {
  if (body.action === 'link') return linkAll(tx, ctx, actor, projectId, body, at)
  if (body.action === 'keep') return keepAll(tx, actor, projectId, body, at)
  const isWanted = (state: GoalLinkState) => (body.action === 'accept' || body.action === 'decline' ? state === 'proposed' : body.action === 'unlink' ? state !== 'proposed' : state === body.from)
  const { selected } = await lockLinks(tx, projectId, body.linkIds, isWanted)
  const ids = selected.map((s) => s.link.id)
  switch (body.action) {
    case 'unlink':
      await undrop(tx, actor, selected, at)
      await deleteLinks(tx, ids)
      break
    case 'accept':
      await confirmLinks(tx, actor, selected.map(({ link }) => ({ id: link.id, words: link.goal.words })), at)
      break
    case 'decline':
      if (ids.length > 0) await tx.named('specs.goals.decline')`update requirement_goals set status = 'declined', decided_by = ${actor.userId}, decided_at = ${at} where org_id = ${tx.orgId} and id = any(${uuids(ids)}::uuid[])`
      break
    case 'change': {
      const texts = await requirementTexts(tx, selected.map((s) => s.link.documentId))
      await undrop(tx, actor, selected, at)
      await setOutcome(tx, actor, selected.map((s) => ({ id: s.link.id, outcome: 'change', sha: texts.get(s.requirement.key)! })), at)
      break
    }
    case 'drop': {
      const before = await leaveOut(tx, actor, projectId, selected.map(({ requirement: r }) => ({ document: r.document, requirement: r.requirement })), at)
      await setOutcome(tx, actor, selected.map((s) => ({ id: s.link.id, outcome: 'drop', before: before.get(s.requirement.key)! })), at)
      break
    }
    case 'reopen':
      await undrop(tx, actor, selected, at)
      await setOutcome(tx, actor, selected.map((s) => ({ id: s.link.id, outcome: null })), at)
      break
  }
  return selected.map((s) => s.requirement.key)
}

/** Why a goal changed, in a person's words. */
export async function explain(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, changeId: string, body: { reason: string | null; was: string | null }): Promise<GoalChange> {
  const [row] = await tx.named('specs.goals.change_lock')<{ goalId: string; reason: string | null }>`
    select goal_id as "goalId", reason from goal_changes where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${changeId} for update`
  if (!row) throw new ApiError('not_found')
  const at = new Date(ctx.now())
  const reason = body.reason && (await enforceText(tx, body.reason, L.reasonChars))
  if (row.reason !== reason) {
    if (row.reason !== body.was) throw stale('Somebody else wrote a reason meanwhile: read it first.', { reason: 'changed' })
    await tx.named('specs.goals.explain')`
      update goal_changes set reason = ${reason}, reason_by = ${reason === null ? null : actor.userId}::uuid, reason_at = ${reason === null ? null : at}::timestamptz where org_id = ${tx.orgId} and id = ${changeId}`
    await recordSpecsEvent(tx, ctx, {
      projectId,
      verb: 'specs.goals.explained',
      objectType: 'spec_project',
      objectId: projectId,
      eventType: 'goals.changed',
      ...eventActor(actor),
      meta: actor.meta,
      data: { project_id: projectId, goal_id: row.goalId, change_id: changeId, has_reason: reason !== null },
    })
    await touchProject(tx, projectId, at)
  }
  return (await readChanges(tx, projectId, changeId)).get(row.goalId)![0]!
}

/** Cancels open work that is only for dropped requirements, or keeps it: then it is not listed again. */
export async function decideWork(tx: OrgTx, ctx: SpecsContext, work: WorkItemsContext, actor: SpecsChangeActor, projectId: string, body: DecideGoalWorkBody): Promise<GoalWorkDecided> {
  await lockScope(tx, projectId)
  const now = await goalsNow(tx, projectId)
  const { items } = await droppedWork(tx, now)
  const wanted = new Map(body.items.map((i) => [i.id, i.version]))
  let waiting = [...wanted.keys()].filter((id) => items.has(id)).sort()
  const at = new Date(ctx.now())
  let done = 0
  const withSubtasks: string[] = []
  if (body.action === 'keep') {
    const kept = new Set(waiting)
    const rows = now.requirements.flatMap((r) => {
      const own = [...kept].filter((id) => items.get(id)!.includes(r.key))
      return own.length === 0 ? [] : r.links.filter((l) => l.state === 'dropped').map((l) => ({ id: l.id, items: own }))
    })
    if (rows.length > 0) {
      await tx.named('specs.goals.keep_items')`
        update requirement_goals r set kept_items = (select array(select distinct unnest(r.kept_items || c.items))) from (
          select x.id, array(select jsonb_array_elements_text(x.items))::uuid[] as items from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v') as x(id uuid, items jsonb)) c
        where r.org_id = ${tx.orgId} and r.id = c.id`
    }
    done = kept.size
  } else {
    // an item with open sub-tasks goes after them, when they are of the group; else it stays
    for (let before = -1; waiting.length > 0 && waiting.length !== before; ) {
      before = waiting.length
      const left: string[] = []
      withSubtasks.length = 0
      for (const id of waiting) {
        const outcome = await cancelOne(tx, work, actor, id, wanted.get(id)!)
        if (outcome === 'done') done++
        else if (outcome !== 'changed') {
          left.push(id)
          withSubtasks.push(outcome.key)
        }
      }
      waiting = left
    }
  }
  if (done > 0) {
    await recordSpecsEvent(tx, ctx, {
      projectId,
      verb: 'specs.goals.work_decided',
      objectType: 'spec_project',
      objectId: projectId,
      eventType: 'goals.changed',
      ...eventActor(actor),
      meta: actor.meta,
      data: { project_id: projectId, action: body.action, items: done },
    })
    await touchProject(tx, projectId, at)
  }
  return { done, skipped: wanted.size - done - withSubtasks.length, withSubtasks }
}

/** `changed`: somebody changed the item since the person looked. A key: it has open sub-tasks. */
async function cancelOne(tx: OrgTx, work: WorkItemsContext, actor: SpecsChangeActor, id: string, version: number): Promise<'done' | 'changed' | { key: string }> {
  try {
    await cancelWorkItem(tx, work, actor, id, version)
    return 'done'
  } catch (err) {
    // both are answered before anything of the item is written
    if (err instanceof ApiError && err.code === 'version_conflict') return 'changed'
    if (err instanceof ApiError && err.code === 'conflict' && (err.details as { reason?: string } | undefined)?.reason === 'has_children') {
      const [row] = await tx.named('specs.goals.item_key')<{ key: string }>`
        select p.key || '-' || w.number as key from work_items w join spec_projects p on p.org_id = w.org_id and p.id = w.project_id where w.org_id = ${tx.orgId} and w.id = ${id}`
      return { key: row!.key }
    }
    throw err
  }
}

// ── the agent ───────────────────────────────────────────────────────────────

export const GOAL_LINK_PROBLEMS = ['goal_not_found', 'document_not_found', 'place_not_found', 'place_repeated', 'full'] as const
export type GoalLinkProblem = (typeof GOAL_LINK_PROBLEMS)[number]
export interface ProposedGoal {
  number: number
  documentId: string
  /** The requirement as its author names it (`resolveSourceAnchor`). */
  anchor: string
  reason: string
}
export type ProposedResult = 'proposed' | 'exists' | 'declined' | GoalLinkProblem

/** The agent proposes goals for requirements; each waits for a person. The caller asked who may do it. */
export async function proposeGoals(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, named: readonly ProposedGoal[]): Promise<ProposedResult[]> {
  const now = await lockedNow(tx, projectId, named.map((n) => n.documentId))
  const byNumber = new Map([...now.goals.values()].filter((g) => !g.isGone).map((g) => [g.number, g]))
  const added: NewLink[] = []
  const texts = new Map<string, ReturnType<typeof sourceAnchorsOf>>()
  for (const { id } of now.documents) {
    const [row] = await tx.named('specs.goals.texts')<{ markdown: string }>`select markdown from spec_documents where org_id = ${tx.orgId} and id = ${id}`
    texts.set(id, sourceAnchorsOf(row!.markdown, 'requirements').filter((a) => a.kind === 'requirement'))
  }
  const results = named.map((n): ProposedResult => {
    const goal = byNumber.get(n.number)
    if (!goal) return 'goal_not_found'
    const places = texts.get(n.documentId)
    if (!places) return 'document_not_found'
    const place = resolveSourceAnchor(n.anchor, places)
    if (!place) return 'place_not_found'
    if (isAmbiguousAnchor(n.anchor, place)) return 'place_repeated'
    const requirement = now.requirements.find((r) => r.key === keyOf(n.documentId, place.id))
    // a requirement of the template that nobody wrote yet
    if (!requirement) return 'place_not_found'
    if (requirement.declined.some((l) => l.goalId === goal.id)) return 'declined'
    if (requirement.links.some((l) => l.goalId === goal.id) || added.some((a) => a.requirement === requirement && a.goal === goal)) return 'exists'
    if (requirement.links.length + added.filter((a) => a.requirement === requirement).length >= L.perRequirement) return 'full'
    added.push({ requirement, goal, reason: n.reason })
    return 'proposed'
  })
  if (results.includes('full')) ctx.onLimit?.('goals_per_requirement')
  if (added.length === 0) return results
  await insertLinks(tx, actor, projectId, added, 'agent', new Date(ctx.now()))
  await recordSpecsEvent(tx, ctx, {
    projectId,
    verb: 'specs.goals.proposed',
    objectType: 'spec_project',
    objectId: projectId,
    eventType: 'goals.changed',
    ...eventActor(actor),
    meta: actor.meta,
    data: { project_id: projectId, proposed: added.length },
  })
  return results
}

/** The places of these documents that a refused proposal can name instead. */
export async function requirementIds(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, string[]>> {
  const rows = await tx.named('specs.goals.texts')<{ id: string; markdown: string }>`select id, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuids(documentIds)}::uuid[]) and kind = 'requirements'`
  return new Map(rows.map((r) => [r.id, sourceAnchorsOf(r.markdown, 'requirements').filter((a) => a.kind === 'requirement').map(exactAnchorId)]))
}
