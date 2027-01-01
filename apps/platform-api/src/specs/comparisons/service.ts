/**
 * RPO-16: features of several projects that are the same capability, and how they differ
 * (docs/specs/compare-systems.md). A look (look.ts) offers pairs; a person says of each whether the two are the same.
 *
 * - Not the same: no look offers the pair again, to anyone, until somebody takes that back.
 * - The same: the two are in one comparison. A comparison of two systems that the person sees and that has one of them
 *   takes the other in; else a new one is made. A person only ever meets comparisons of projects they may read.
 * - An agent compares the rules (compare.ts). The table keeps which rules are in a row and in what they differ; their
 *   words and their evidence are read from the documents each time. A rule that came or changed since is said to have.
 * - A cell without a rule is `not_found`, or `not_compared` while a feature of that system came after the comparison.
 *
 * Audit entries hold ids and counts, never a name or a rule.
 */
import type { OrgTx } from '@nexgile/db'
import {
  COMPARISON_LIMITS,
  isFinalAgentJobStatus,
  type AnsweredPair,
  type AnswerPairBody,
  type ComparedFeature,
  type ComparedRuleOfCell,
  type ComparisonCandidates,
  type ComparisonChange,
  type ComparisonList,
  type ComparisonRefusal,
  type FeatureComparison,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { syncFeatureRules } from '../feature-rules.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { mayChange, readableSystems, readerOf, requireChange, requireSystems, type SystemOf } from './access.ts'
import { readLook, startLook } from './look.ts'
import * as store from './store.ts'

const L = COMPARISON_LIMITS
export const refused = (reason: ComparisonRefusal, message: string) => new ApiError('conflict', message, { details: { reason } })

const entry = (tx: OrgTx, actor: SpecsChangeActor | null) => ({
  orgId: tx.orgId,
  actor: actor ? { type: 'user' as const, id: actor.userId } : { type: 'system' as const, id: null },
  outcome: 'success' as const,
  requestId: actor?.meta?.requestId ?? null,
  ip: actor?.meta?.ip ?? null,
  userAgent: actor?.meta?.userAgent ?? null,
})

/** Writes what happened to a comparison. */
export async function said(tx: OrgTx, ctx: Pick<SpecsContext, 'audit'>, actor: SpecsChangeActor | null, comparisonId: string, change: ComparisonChange, counts: { features?: number; rows?: number; different?: number } = {}): Promise<void> {
  await ctx.audit.record({ ...entry(tx, actor), target: { type: 'feature_comparison', id: comparisonId }, action: 'specs.feature_comparison.changed', details: { change, ...counts } }, tx)
}

// ── pairs ───────────────────────────────────────────────────────────────────

/** What a look found in these projects, for this person. */
export async function candidatesOf(tx: OrgTx, userId: string, projectIds: readonly string[], enabled: boolean): Promise<ComparisonCandidates> {
  const systems = await requireSystems(tx, userId, projectIds)
  const look = await readLook(tx, projectIds)
  const found = look ? await store.pairsOf(tx, look.id) : []
  const refusals = await store.refusalsOf(tx, projectIds)
  const features = await store.featuresById(tx, [...found, ...refusals].flatMap((p) => [p.a, p.b]))
  // together in a comparison that this person sees; of another one nothing is said
  const reader = await readerOf(tx, userId)
  const near = await store.comparisonsWith(tx, reader, found.flatMap((p) => [p.a, p.b]), L.perOrg)
  const members = Map.groupBy(await store.membersOf(tx, near.map((c) => c.id)), (m) => m.comparisonId)
  const together = new Set([...members.values()].flatMap((of) => of.flatMap((x) => of.map((y) => `${x.id}:${y.id}`))))
  const order = (id: string) => projectIds.indexOf(features.get(id)!.projectId)
  const pairOf = ({ a, b }: { a: string; b: string }): [ComparedFeature, ComparedFeature] | null => {
    const [x, y] = [features.get(a), features.get(b)]
    if (!x || !y || order(a) < 0 || order(b) < 0) return null
    return order(a) <= order(b) ? [x, y] : [y, x]
  }
  return {
    enabled,
    mayChange: enabled && mayChange(systems),
    projects: systems.map(projectJson),
    look: look && { state: look.state, error: look.error, features: look.features, read: look.read, isByMeaning: look.isByMeaning, byName: look.byName, at: look.at.toISOString() },
    pairs: found.flatMap((p) => {
      const pair = together.has(`${p.a}:${p.b}`) ? null : pairOf(p)
      return pair ? [{ features: pair, score: Math.round(p.score * 100) / 100, why: p.why, shared: p.shared }] : []
    }),
    refused: refusals.flatMap((r) => {
      const pair = pairOf(r)
      return pair ? [{ features: pair, byName: r.byName, at: r.at.toISOString() }] : []
    }),
  }
}

const projectJson = ({ id, key, name }: SystemOf) => ({ id, key, name })

export async function look(tx: OrgTx, ctx: Pick<SpecsContext, 'now'>, userId: string, projectIds: readonly string[]): Promise<ComparisonCandidates> {
  requireChange(await requireSystems(tx, userId, projectIds))
  await startLook(tx, { projectIds, userId, now: ctx.now() })
  return candidatesOf(tx, userId, projectIds, true)
}

export async function answerPair(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, body: AnswerPairBody): Promise<AnsweredPair> {
  const features = await store.featuresById(tx, body.features)
  const [x, y] = body.features.map((id) => features.get(id))
  if (!x || !y) throw new ApiError('not_found')
  requireChange(await requireSystems(tx, actor.userId, [x.projectId, y.projectId]))
  if (x.projectId === y.projectId) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.features', message: 'must be features of two projects' }] })
  await store.lockComparisons(tx)
  const at = new Date(ctx.now())
  const pair = [x.id, y.id].toSorted() as [string, string]
  const reader = await readerOf(tx, actor.userId)
  const near = (await store.comparisonsWith(tx, reader, pair, L.perOrg)).toReversed()
  const members = Map.groupBy(await store.membersOf(tx, near.map((c) => c.id)), (m) => m.comparisonId)
  const holds = (id: string, feature: string) => (members.get(id) ?? []).some((m) => m.id === feature)
  const both = near.find((c) => holds(c.id, x.id) && holds(c.id, y.id))

  const answered = (answer: AnswerPairBody['answer']) =>
    ctx.audit.record({ ...entry(tx, actor), target: { type: 'spec_document', id: pair[0] }, action: 'specs.feature_pair.answered', details: { other_document_id: pair[1], answer } }, tx)
  if (body.answer === 'open') {
    if (await store.forgetRefusal(tx, pair)) await answered('open')
    return { comparisonId: null }
  }
  if (body.answer === 'different') {
    if (both) throw refused('together', 'These two are compared with each other. Take one out of that comparison first.')
    if (await store.refusePair(tx, pair, actor.userId, at)) await answered('different')
    return { comparisonId: null }
  }

  if (await store.forgetRefusal(tx, pair)) await answered('same')
  if (both) return { comparisonId: both.id }
  // the oldest one with room: its systems and these two are at most three
  const room = await store.roomIn(tx, near.map((c) => c.id))
  const joins = near.find((c) => {
    const of = room.get(c.id)!
    return new Set([...of.projects, x.projectId, y.projectId]).size <= L.systems && of.features < L.features
  })
  if (joins) {
    await store.addFeatures(tx, joins.id, pair, actor.userId, at)
    await said(tx, ctx, actor, joins.id, 'feature_added', { features: 1 })
    return { comparisonId: joins.id }
  }
  if ((await store.countComparisons(tx)) >= L.perOrg) throw limitReached(ctx, 'feature_comparisons_per_org', L.perOrg)
  const id = Bun.randomUUIDv7()
  await store.insertComparison(tx, { id, userId: actor.userId, at })
  await store.addFeatures(tx, id, pair, actor.userId, at)
  await said(tx, ctx, actor, id, 'created', { features: 2 })
  return { comparisonId: id }
}

// ── comparisons ─────────────────────────────────────────────────────────────

/** Every comparison that the person may read and that still has two systems, the newest first. */
export async function listComparisons(tx: OrgTx, userId: string, enabled: boolean): Promise<ComparisonList> {
  const rows = await store.comparisonsWith(tx, await readerOf(tx, userId), null, L.perOrg)
  const members = Map.groupBy(await store.membersOf(tx, rows.map((r) => r.id)), (m) => m.comparisonId)
  const projects = await readableSystems(tx, userId, [...members.values()].flat().map((m) => m.projectId))
  return {
    enabled,
    items: rows.flatMap((r) => {
      const systems = [...Map.groupBy(members.get(r.id) ?? [], (m) => m.projectId)].flatMap(([id, of]) => {
        const project = projects.get(id)
        return project ? [{ project: projectJson(project), features: of.map(featureJson) }] : []
      })
      if (systems.length < 2) return []
      return [{ id: r.id, systems, isRunning: r.isRunning, comparedAt: r.comparedAt?.toISOString() ?? null, rows: r.rows, different: r.different, onlyInOne: r.onlyInOne, createdAt: r.createdAt.toISOString() }]
    }),
  }
}

const featureJson = ({ id, name, title, projectId }: ComparedFeature): ComparedFeature => ({ id, name, title, projectId })

/** A comparison with what the person may do with it. */
export interface OpenComparison {
  row: store.ComparisonRowOf
  members: store.MemberRow[]
  /** In the order in which they came into it. */
  systems: SystemOf[]
}

/** 404 when the person may not read one of its projects, or there is none. */
export async function openComparison(tx: OrgTx, userId: string, id: string, opts: { lock?: boolean } = {}): Promise<OpenComparison> {
  const row = await store.readComparison(tx, await readerOf(tx, userId), id, opts)
  if (!row) throw new ApiError('not_found')
  const members = await store.membersOf(tx, [row.id])
  const systems = await requireSystems(tx, userId, [...new Set(members.map((m) => m.projectId))])
  return { row, members, systems }
}

/** The rules of its features by their document, each document read up to its text. */
export async function rulesOf(tx: OrgTx, members: readonly store.MemberRow[], at: Date): Promise<Map<string, store.RuleRow[]>> {
  for (const m of members) await syncFeatureRules(tx, m.id, at)
  return Map.groupBy(await store.rulesIn(tx, members.map((m) => m.id)), (r) => r.documentId)
}

export async function comparisonJson(tx: OrgTx, ctx: Pick<SpecsContext, 'now'>, userId: string, { row, members, systems }: OpenComparison, enabled: boolean, hasAgent: boolean): Promise<FeatureComparison> {
  const rules = await rulesOf(tx, members, new Date(ctx.now()))
  const documents = members.map((m) => m.id)
  const cells = Map.groupBy(await store.cellsOf(tx, row.id), (c) => c.rowId)
  const evidence = await store.evidenceOf(tx, documents)
  const job = await store.jobOf(tx, row.jobId)
  const projectOf = new Map(members.map((m) => [m.id, m.projectId]))
  // a system with a feature that nobody compared: what is not in the table may be in that one
  const unread = new Set(members.filter((m) => m.comparedAt === null).map((m) => m.projectId))
  const ruleJson = (c: store.CellRow): ComparedRuleOfCell => {
    const named = evidence.get(c.id)
    return { id: c.id, documentId: c.documentId, ref: c.ref, text: c.text, since: c.gone ? 'gone' : c.textKey === c.comparedKey ? null : 'reworded', evidence: named?.places ?? [], moreEvidence: (named?.total ?? 0) - (named?.places.length ?? 0) }
  }
  const inTable = new Set([...cells.values()].flat().map((c) => c.id))
  const left = members.flatMap((m) => (rules.get(m.id) ?? []).filter((r) => !inTable.has(r.id)).map((r) => ({ projectId: m.projectId, id: r.id, documentId: r.documentId, ref: r.ref, text: r.text })))
  const running = job !== null && !isFinalAgentJobStatus(job.status)
  const change = enabled && mayChange(systems)
  return {
    id: row.id,
    enabled,
    mayChange: change,
    // an agent compares them: where the organisation uses no AI, the features stand beside each other
    mayCompare: change && hasAgent && !running && systems.length > 1,
    systems: systems.map((s) => ({ project: projectJson(s), features: members.filter((m) => m.projectId === s.id).map((m) => ({ ...featureJson(m), rules: rules.get(m.id)?.length ?? 0, isCompared: m.comparedAt !== null })) })),
    job: job && {
      id: job.id,
      projectId: job.projectId,
      status: job.status,
      errorCode: job.errorCode,
      byName: job.byName,
      at: job.at.toISOString(),
      mayStop: running && (job.requestedBy === userId || systems.some((s) => s.id === job.projectId && s.manages)),
    },
    comparedAt: row.comparedAt?.toISOString() ?? null,
    comparedByName: row.comparedByName,
    rows: (await store.rowsOf(tx, row.id)).flatMap((r) => {
      const of = systems.map((s) => (cells.get(r.id) ?? []).filter((c) => projectOf.get(c.documentId) === s.id))
      // of a feature that is in the trash, or in an archived project
      if (of.every((list) => list.length === 0)) return []
      return [
        {
          id: r.id,
          about: r.about,
          result: r.result,
          note: r.note,
          cells: systems.map((s, i) => ({ projectId: s.id, state: of[i]!.length > 0 ? ('found' as const) : unread.has(s.id) ? ('not_compared' as const) : ('not_found' as const), rules: of[i]!.map(ruleJson) })),
        },
      ]
    }),
    left: left.slice(0, L.rules),
    moreLeft: Math.max(0, left.length - L.rules),
    createdByName: row.createdByName,
    createdAt: row.createdAt.toISOString(),
  }
}

export async function removeFeature(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, comparisonId: string, documentId: string): Promise<OpenComparison> {
  const open = await openComparison(tx, actor.userId, comparisonId, { lock: true })
  requireChange(open.systems)
  const id = documentId.toLowerCase()
  const rest = open.members.filter((m) => m.id !== id)
  if (rest.length < open.members.length && new Set(rest.map((m) => m.projectId)).size < 2) throw refused('needs_two', 'A comparison needs features of two systems. Delete the comparison instead.')
  // the pages before the table, as whoever writes in one of them has them: the answer below reads the rules of those that stay
  await rulesOf(tx, rest, new Date(ctx.now()))
  if (!(await store.takeOut(tx, comparisonId, id, new Date(ctx.now())))) throw new ApiError('not_found')
  await said(tx, ctx, actor, comparisonId, 'feature_removed', { features: 1 })
  return openComparison(tx, actor.userId, comparisonId)
}

export async function removeComparison(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, comparisonId: string): Promise<void> {
  const open = await openComparison(tx, actor.userId, comparisonId, { lock: true })
  requireChange(open.systems)
  await store.deleteComparison(tx, comparisonId)
  await said(tx, ctx, actor, comparisonId, 'deleted')
}
