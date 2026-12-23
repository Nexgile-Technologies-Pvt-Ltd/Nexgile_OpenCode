/**
 * What the agent does with goals (SCP-14): it reads the requirements that serve none yet, a page at a time, and proposes
 * goals for them. A proposal is no goal: a person accepts it on the page Goals, and one that a person declined is not
 * proposed again.
 */
import type { OrgTx } from '@nexgile/db'
import { GOALS_LIMITS } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { exactAnchorId, isAmbiguousAnchor, resolveSourceAnchor, sourceAnchorsOf } from '@nexgile/spec-model/source-anchors'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { uuids } from '../demands/store.ts'
import { keyOf } from '../scope/board.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { insertLinks, lockedNow, type NewLink } from './decide.ts'
import { goalsNow, requirementBodies, type GoalRow } from './store.ts'

const L = GOALS_LIMITS

export interface GoalsToLink {
  goals: GoalRow[]
  /** Requirements that serve no goal, and that nobody proposed one for: from the cursor on, at most a page. `place` names this one alone, also where two have one number. */
  requirements: Array<{ documentId: string; specTitle: string; place: string; title: string; text: string; declined: number[] }>
  /** All of them. */
  without: number
  /** Requirements of the project, and those with a proposal that waits. */
  total: number
  waiting: number
  nextCursor: string | null
}

/** Null: the cursor names no place of the project. */
export async function goalsToLink(tx: OrgTx, projectId: string, cursor: string | undefined, isListed = true): Promise<GoalsToLink | null> {
  const now = await goalsNow(tx, projectId)
  const isWithout = now.requirements.map((r) => r.links.length === 0)
  const from = cursor === undefined ? 0 : now.requirements.findIndex((r) => r.key === cursor)
  if (from < 0) return null
  const page: typeof now.requirements = []
  let next = from
  for (; isListed && next < now.requirements.length && page.length < SPECS_MCP_LIMITS.goalRequirements; next++) if (isWithout[next]) page.push(now.requirements[next]!)
  // the cursor is the next one that still has none
  while (isListed && next < now.requirements.length && !isWithout[next]) next++
  const repeated = new Set(now.requirements.map((r) => r.key))
  const bodies = await requirementBodies(tx, page.map((r) => r.document.id))
  return {
    goals: [...now.goals.values()].filter((g) => !g.isGone),
    requirements: page.map((r) => ({
      documentId: r.document.id,
      specTitle: r.document.specTitle,
      place: repeated.has(`${r.key}~2`) ? `${r.requirement.id}~1` : r.requirement.id,
      title: r.requirement.title,
      text: bodies.get(r.key) ?? '',
      declined: r.declined.map((l) => now.goals.get(l.goalId)!).filter((g) => !g.isGone).map((g) => g.number),
    })),
    without: isWithout.filter(Boolean).length,
    total: now.requirements.length,
    waiting: now.requirements.filter((r) => r.links.some((l) => l.state === 'proposed')).length,
    nextCursor: isListed ? (now.requirements[next]?.key ?? null) : null,
  }
}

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
