/**
 * RPL-1: the answers of a parity plan: its numbers, a page of its items, one item with its history. Everything that a
 * person who may not read the old project's documents must not see is left out here (`Viewer.old`): the words of its
 * rules, now and at the time of a decision, also in the search and in the export. Names and states stay.
 */
import type { OrgTx } from '@nexgile/db'
import {
  PARITY_LIMITS,
  type ParityCounts,
  type ParityDecided,
  type ParityDecision,
  type ParityEntity,
  type ParityEvent,
  type ParityEventKind,
  type ParityItem,
  type ParityItemDetail,
  type ParityItemList,
  type ParityItemsQuery,
  type ParityLevel,
  type ParityLookAgain,
  type ParityPassed,
  type ParityPerson,
  type ParityPlan,
  type ParityShow,
} from '@nexgile/platform-client'
import { likePattern } from '../../automations/test-runs.ts'
import { ApiError } from '../../http/errors.ts'
import { decodeCursor, encodeCursor } from '../../modules/orgs/store.ts'
import { allowedSpecsActions, findLiveProject } from '../authz.ts'
import { uuidArray } from '../work-items/rules.ts'
import { isOld, type ItemRow, type Judged, type TargetRow } from './reconcile.ts'
import { sideState, TARGET, type PlanRow } from './sync.ts'

/** What a person may see and do in a plan. */
export interface Viewer {
  userId: string
  /** Whether they read the documents of the old project: without that they see its names and states only. */
  old: boolean
  oldKey: string | null
  newKey: string
  newName: string
  /** They edit the documents of the plan's project. */
  edit: boolean
  /** An owner or admin of the plan's project: they agree to drops, and delete plans. */
  admin: boolean
}

export async function viewerOf(tx: OrgTx, plan: Pick<PlanRow, 'projectId' | 'oldProjectId'>, actor: { userId: string; scopes?: readonly string[] }, enabled: boolean): Promise<Viewer> {
  const here = await findLiveProject(tx, plan.projectId)
  if (!here) throw new ApiError('not_found')
  const mine = await allowedSpecsActions(tx, actor, here)
  const other = plan.oldProjectId === plan.projectId ? here : plan.oldProjectId ? await findLiveProject(tx, plan.oldProjectId) : null
  const theirs = other === here ? mine : other ? await allowedSpecsActions(tx, actor, other) : { role: null, allowed: [] }
  const old = theirs.allowed.includes('document.read')
  const names = await tx.named('specs.parity.project_names')<{ id: string; key: string; name: string }>`
    select id, key, name from spec_projects where org_id = ${tx.orgId} and id = any(${uuidArray([here.id, ...(other ? [other.id] : [])])}::uuid[])`
  const me = names.find((n) => n.id === here.id)!
  return {
    userId: actor.userId,
    old,
    oldKey: old ? (names.find((n) => n.id === other?.id)?.key ?? null) : null,
    newKey: me.key,
    newName: me.name,
    edit: enabled && mine.allowed.includes('document.edit'),
    admin: enabled && mine.allowed.includes('project.manage'),
  }
}

// ---- numbers ----

/**
 * Whether the item `i` is proved: kept, and its test passed on both systems (a feature: or those of all its rules did).
 * Only what is kept is asked about. The question about a feature's rules, like `GONE_PAIRS` and the search below, reads the
 * plan once and not once for each item: right after a large plan was written the statistics are those of a small table,
 * and PostgreSQL then picks an index that reads the whole organisation for each item.
 */
const PROVED = (tx: OrgTx, planId: string) => {
  type Part = ReturnType<OrgTx['fragment']>
  const passed = (execution: Part, caseId: Part) => tx.fragment`exists (
      select 1 from test_executions e join test_runs r on r.org_id = e.org_id and r.id = e.run_id and r.deleted_at is null
      where e.org_id = ${tx.orgId} and e.id = ${execution} and e.case_id = ${caseId} and e.result = 'pass')`
  const itself = (state: Part, caseId: Part, before: Part, after: Part) => tx.fragment`
    (case when ${state} <> 'kept' or ${caseId} is null or ${before} is null or ${after} is null then false
      else exists (select 1 from test_cases c where c.org_id = ${tx.orgId} and c.id = ${caseId} and c.deleted_at is null) and ${passed(before, caseId)} and ${passed(after, caseId)} end)`
  return tx.fragment`
  (${itself(tx.fragment`i.state`, tx.fragment`i.test_case_id`, tx.fragment`i.old_execution_id`, tx.fragment`i.new_execution_id`)}
    or (i.level = 'feature' and i.state = 'kept' and i.id in (
      select k.parent_id from parity_items k where k.org_id = ${tx.orgId} and k.plan_id = ${planId} and k.level = 'rule' and k.old_name is not null
      group by k.parent_id having bool_and(${itself(tx.fragment`k.state`, tx.fragment`k.test_case_id`, tx.fragment`k.old_execution_id`, tx.fragment`k.new_execution_id`)}))))`
}

/** The items with a pair that is no longer on the new side. */
const GONE_PAIRS = (tx: OrgTx, planId: string) => tx.fragment`(select t.item_id from parity_targets t where t.org_id = ${tx.orgId} and t.plan_id = ${planId} and t.gone is not null)`

const NONE: ParityCounts = { total: 0, kept: 0, changed: 0, dropped: 0, open: 0, proved: 0, lookAgain: 0, waiting: 0, late: 0, gone: 0, added: 0 }

/** The numbers of the plan's features and rules, or of the rules of each of `parents`. */
async function countsBy(tx: OrgTx, planId: string, parents: readonly string[] | null): Promise<Map<string, ParityCounts>> {
  if (parents?.length === 0) return new Map()
  const rows = await tx.named('specs.parity.counts')<ParityCounts & { of: string }>`
    select ${parents ? tx.fragment`i.parent_id::text` : tx.fragment`i.level`} as "of",
      (count(*) filter (where i.state <> 'added'))::int as total,
      (count(*) filter (where i.state = 'kept'))::int as kept,
      (count(*) filter (where i.state = 'changed'))::int as changed,
      (count(*) filter (where i.state = 'dropped'))::int as dropped,
      (count(*) filter (where i.state = 'open'))::int as open,
      (count(*) filter (where ${PROVED(tx, planId)}))::int as proved,
      (count(*) filter (where i.look_again <> '{}'))::int as "lookAgain",
      (count(*) filter (where i.state = 'open' and i.decision = 'dropped' and i.look_again = '{}'))::int as waiting,
      (count(*) filter (where i.state <> 'added' and i.late))::int as late,
      (count(*) filter (where i.old_gone is not null))::int as gone,
      (count(*) filter (where i.state = 'added' and i.id not in ${GONE_PAIRS(tx, planId)}))::int as added
    from parity_items i
    where i.org_id = ${tx.orgId} and i.plan_id = ${planId} ${parents ? tx.fragment`and i.parent_id = any(${uuidArray(parents)}::uuid[])` : tx.fragment``}
    group by 1`
  return new Map(rows.map(({ of, ...counts }) => [of, counts]))
}

/** The plan with its numbers (its items are up to date: `syncPlan`). */
export async function planJson(tx: OrgTx, plan: PlanRow, v: Viewer): Promise<ParityPlan> {
  const counts = await countsBy(tx, plan.id, null)
  const [facts] = await tx.named('specs.parity.plan_facts')<{ asked: boolean; items: number }>`
    select exists (select 1 from parity_items i where i.org_id = ${tx.orgId} and i.plan_id = ${plan.id} and i.state = 'open' and i.decision = 'dropped' and i.look_again = '{}'
        and i.second_id = ${v.userId} and i.decided_by is distinct from ${v.userId}::uuid) as asked,
      (select count(*)::int from parity_items i where i.org_id = ${tx.orgId} and i.plan_id = ${plan.id}) as items`
  const names = await peopleOf(tx, [plan.createdBy])
  const folder = (id: string | null, title: string | null) => (title === null ? null : { id, title })
  return {
    id: plan.id,
    name: plan.name,
    old: {
      project: plan.oldProjectId ? { id: plan.oldProjectId, key: v.oldKey } : null,
      projectName: plan.oldProjectName,
      folder: folder(plan.oldFeatureId, plan.oldFeatureTitle),
      state: await sideState(tx, plan, 'old'),
      mayRead: v.old,
    },
    new: { project: { id: plan.projectId, key: v.newKey }, projectName: v.newName, folder: folder(plan.newFeatureId, plan.newFeatureTitle), state: await sideState(tx, plan, 'new'), mayRead: true },
    features: counts.get('feature') ?? NONE,
    rules: counts.get('rule') ?? NONE,
    full: (facts?.items ?? 0) >= PARITY_LIMITS.itemsPerPlan,
    mayDecide: v.edit && v.old,
    mayAgree: v.old && (v.admin || (facts?.asked ?? false)),
    mayDelete: v.admin,
    version: plan.version,
    createdBy: names(plan.createdBy),
    createdAt: plan.createdAt.toISOString(),
  }
}

// ---- items ----

/** An item as it is answered: `ItemRow` with who decided, and its proof. */
export interface FullItem extends Omit<ItemRow, 'agreed' | 'touched' | 'oldDigest'> {
  reason: string | null
  decidedBy: string | null
  decidedAt: Date | null
  secondId: string | null
  agreedBy: string | null
  agreedAt: Date | null
  createdAt: Date
  proved: boolean
  caseId: string | null
  caseNumber: number | null
  caseTitle: string | null
  oldPassed: ParityPassed | null
  newPassed: ParityPassed | null
  ord: string
}

const PASSED = (tx: OrgTx, execution: ReturnType<OrgTx['fragment']>) => tx.fragment`
  (select jsonb_build_object('executionId', e.id, 'runId', r.id, 'runName', r.name, 'at', to_char(e.finished_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
   from test_executions e join test_runs r on r.org_id = e.org_id and r.id = e.run_id and r.deleted_at is null
   where e.org_id = i.org_id and e.id = ${execution} and e.case_id = c.id and e.result = 'pass')`

const FULL = (tx: OrgTx, planId: string) => tx.fragment`
  i.id, i.level, i.parent_id as "parentId", i.position, i.depth, i.old_feature_id as "oldFeatureId", i.old_rule_id as "oldRuleId", i.old_name as "oldName", i.old_ref as "oldRef", i.old_text as "oldText",
  i.old_gone as "oldGone", i.old_gone_at as "oldGoneAt", i.late, i.state, i.decision, i.judged, i.look_again as "lookAgain", i.look_again_at as "lookAgainAt", i.version,
  i.reason, i.decided_by as "decidedBy", i.decided_at as "decidedAt", i.second_id as "secondId", i.agreed_by as "agreedBy", i.agreed_at as "agreedAt", i.created_at as "createdAt",
  ${PROVED(tx, planId)} as proved, c.id as "caseId", c.number as "caseNumber", c.title as "caseTitle",
  ${PASSED(tx, tx.fragment`i.old_execution_id`)} as "oldPassed", ${PASSED(tx, tx.fragment`i.new_execution_id`)} as "newPassed"`

const FROM = (tx: OrgTx) => tx.fragment`
  from parity_items i
  left join parity_items p on p.org_id = i.org_id and p.plan_id = i.plan_id and p.level = 'feature' and p.id = i.parent_id
  left join test_cases c on c.org_id = i.org_id and c.id = i.test_case_id and c.deleted_at is null`

/** The items of a plan's list in the order of the page: features as in their trees, rules below one another by their feature. */
const ORD = (tx: OrgTx) => tx.fragment`(coalesce(p.position, 0)::bigint * 1000000 + i.position)`

function shown(tx: OrgTx, planId: string, show: ParityShow) {
  switch (show) {
    case 'look_again':
      return tx.fragment`and i.look_again <> '{}'`
    case 'waiting':
      return tx.fragment`and i.state = 'open' and i.decision = 'dropped' and i.look_again = '{}'`
    case 'late':
      return tx.fragment`and i.late`
    case 'gone':
      return tx.fragment`and (i.old_gone is not null or i.id in ${GONE_PAIRS(tx, planId)})`
    case 'proved':
      return tx.fragment`and ${PROVED(tx, planId)}`
    case 'not_proved':
      return tx.fragment`and i.state = 'kept' and not ${PROVED(tx, planId)}`
    default:
      return tx.fragment`and i.state = ${show}`
  }
}

export async function listItems(tx: OrgTx, plan: PlanRow, v: Viewer, query: ParityItemsQuery): Promise<ParityItemList> {
  if (query.parent) {
    const found = await tx.named('specs.parity.parent')<{ id: string }>`select id from parity_items where org_id = ${tx.orgId} and plan_id = ${plan.id} and id = ${query.parent} and level = 'feature'`
    if (found.length === 0) throw new ApiError('not_found')
  }
  const like = likePattern(query.q)
  const words = like
    ? tx.fragment`and (i.old_name ilike ${like} or i.old_ref ilike ${like} ${v.old ? tx.fragment`or i.old_text ilike ${like}` : tx.fragment``}
        or i.id in (select t.item_id from parity_targets t where t.org_id = ${tx.orgId} and t.plan_id = ${plan.id} and (t.name ilike ${like} or t.ref ilike ${like} or t.text ilike ${like})))`
    : tx.fragment``
  const where = tx.fragment`where i.org_id = ${tx.orgId} and i.plan_id = ${plan.id} and i.level = ${query.parent ? 'rule' : query.level}
    ${query.parent ? tx.fragment`and i.parent_id = ${query.parent}` : tx.fragment``} ${query.show ? shown(tx, plan.id, query.show) : tx.fragment``} ${words}`
  const after = decodeCursor(query.cursor)
  const rows = await tx.named('specs.parity.items')<FullItem>`
    select ${FULL(tx, plan.id)}, ${ORD(tx)}::text as ord ${FROM(tx)} ${where}
      ${after ? tx.fragment`and (${ORD(tx)}, i.id) > (${after.us}::bigint, ${after.id}::uuid)` : tx.fragment``}
    order by ${ORD(tx)}, i.id limit ${query.limit + 1}`
  const [count] = await tx.named('specs.parity.items_total')<{ n: number }>`select count(*)::int as n ${FROM(tx)} ${where}`
  const page = rows.slice(0, query.limit)
  const last = page.at(-1)
  return { items: await itemsJson(tx, plan, v, page), nextCursor: rows.length > query.limit && last ? encodeCursor(last.ord, last.id) : null, total: count?.n ?? 0 }
}

/** The items of these ids, in the order of the list. */
export async function itemsOf(tx: OrgTx, plan: PlanRow, ids: readonly string[]): Promise<FullItem[]> {
  if (ids.length === 0) return []
  return tx.named('specs.parity.items_of')<FullItem>`
    select ${FULL(tx, plan.id)}, ${ORD(tx)}::text as ord ${FROM(tx)} where i.org_id = ${tx.orgId} and i.plan_id = ${plan.id} and i.id = any(${uuidArray(ids)}::uuid[]) order by ${ORD(tx)}, i.id`
}

/** Every item of the plan, each feature followed by its rules (the export). */
export async function allItems(tx: OrgTx, plan: PlanRow): Promise<FullItem[]> {
  return tx.named('specs.parity.items_export')<FullItem>`
    select ${FULL(tx, plan.id)}, ${ORD(tx)}::text as ord ${FROM(tx)} where i.org_id = ${tx.orgId} and i.plan_id = ${plan.id}
    order by coalesce(p.position, i.position), coalesce(p.id, i.id), i.level = 'rule', i.position, i.id`
}

export async function targetsOf(tx: OrgTx, itemIds: readonly string[]): Promise<Map<string, TargetRow[]>> {
  const out = new Map<string, TargetRow[]>()
  if (itemIds.length === 0) return out
  const rows = await tx.named('specs.parity.targets')<TargetRow>`
    select ${TARGET(tx)} from parity_targets t where t.org_id = ${tx.orgId} and t.item_id = any(${uuidArray(itemIds)}::uuid[]) order by t.created_at, t.id`
  for (const t of rows) {
    const list = out.get(t.itemId)
    if (list) list.push(t)
    else out.set(t.itemId, [t])
  }
  return out
}

/** The names of people by id; a person whose account is gone is null. */
export async function peopleOf(tx: OrgTx, ids: ReadonlyArray<string | null | undefined>): Promise<(id: string | null | undefined) => ParityPerson | null> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === 'string'))]
  const rows = wanted.length === 0 ? [] : await tx.named('specs.parity.people')<{ id: string; name: string | null }>`select id, display_name as name from users where id = any(${uuidArray(wanted)}::uuid[])`
  const byId = new Map(rows.map((r) => [r.id, { id: r.id, name: r.name }]))
  return (id) => (id ? (byId.get(id) ?? null) : null)
}

/** A drop that a second person has not answered yet. */
export const isWaiting = (i: Pick<FullItem, 'state' | 'decision' | 'lookAgain'>): boolean => i.state === 'open' && i.decision === 'dropped' && i.lookAgain.length === 0

/** Whether this person may answer the drop of `i`: an owner or admin of the project, or the person named, and never who asked. */
export const mayAnswer = (i: Pick<FullItem, 'state' | 'decision' | 'lookAgain' | 'decidedBy' | 'secondId'>, v: Viewer): boolean =>
  isWaiting(i) && v.old && i.decidedBy !== v.userId && (v.admin || i.secondId === v.userId)

const gone = (why: ParityEntity['gone'] extends infer G ? (G extends { why: infer W } ? W | null : never) : never, at: Date | null): ParityEntity['gone'] => (why && at ? { why, at: at.toISOString() } : null)

const wordsThen = (judged: Judged | null, level: ParityLevel, old: boolean) => ({
  oldText: level === 'rule' && old ? (judged?.old.text ?? null) : null,
  newTexts: level === 'rule' ? (judged?.new ?? []).slice(0, PARITY_LIMITS.pairsPerItem).map((t) => ({ ref: t.ref, text: t.text ?? '' })) : [],
})

export async function itemsJson(tx: OrgTx, plan: PlanRow, v: Viewer, rows: readonly FullItem[]): Promise<ParityItem[]> {
  const targets = await targetsOf(tx, rows.map((r) => r.id))
  const rules = await countsBy(tx, plan.id, rows.filter((r) => r.level === 'feature').map((r) => r.id))
  const names = await peopleOf(tx, rows.flatMap((r) => [r.decidedBy, r.secondId, r.agreedBy]))
  return rows.map((i): ParityItem => {
    const decision: ParityDecided | null = i.decision
      ? {
          state: i.decision,
          reason: i.reason,
          by: names(i.decidedBy),
          at: i.decidedAt!.toISOString(),
          second: names(i.secondId),
          agreedBy: names(i.agreedBy),
          agreedAt: i.agreedAt?.toISOString() ?? null,
          ...wordsThen(i.judged, i.level, v.old),
        }
      : null
    return {
      id: i.id,
      level: i.level,
      parentId: i.parentId,
      depth: i.depth,
      old: isOld(i) ? { featureId: i.oldFeatureId, ruleId: i.oldRuleId, name: i.oldName!, ref: i.oldRef, text: v.old ? i.oldText : null, gone: gone(i.oldGone, i.oldGoneAt) } : null,
      new: (targets.get(i.id) ?? []).slice(0, PARITY_LIMITS.pairsPerItem).map((t) => ({ featureId: t.featureId, ruleId: t.ruleId, name: t.name, ref: t.ref, text: t.text, gone: gone(t.gone, t.goneAt) })),
      state: i.state,
      decision,
      lookAgain: i.lookAgain.length > 0 ? { why: i.lookAgain, at: (i.lookAgainAt ?? i.createdAt).toISOString() } : null,
      waiting: isWaiting(i),
      withFeature: i.level === 'rule' && i.state === 'dropped' && i.decision === null,
      proved: i.state === 'kept' && i.proved,
      proof: { testCase: i.caseId ? { id: i.caseId, key: `TC-${i.caseNumber}`, title: i.caseTitle! } : null, old: i.oldPassed, new: i.newPassed },
      since: i.createdAt.toISOString(),
      late: i.late,
      rules: i.level === 'feature' ? (rules.get(i.id) ?? NONE) : null,
      mayAgree: mayAnswer(i, v),
      version: i.version,
    }
  })
}

/** What an entry of the history holds (`parity_events.data`). */
export interface EventData {
  state?: ParityDecision
  reason?: string | null
  why?: ParityLookAgain[]
  secondId?: string | null
  names?: string[]
  judged?: Judged
}

export async function itemDetail(tx: OrgTx, plan: PlanRow, v: Viewer, itemId: string): Promise<ParityItemDetail> {
  const rows = await itemsOf(tx, plan, [itemId])
  if (rows.length === 0) throw new ApiError('not_found')
  const [item] = await itemsJson(tx, plan, v, rows)
  const events = await tx.named('specs.parity.history')<{ id: string; kind: ParityEventKind; userId: string | null; data: EventData; at: Date }>`
    select id, kind, actor_user_id as "userId", data, at from parity_events where org_id = ${tx.orgId} and item_id = ${itemId} order by at desc, id desc limit ${PARITY_LIMITS.historyListed}`
  const names = await peopleOf(tx, events.flatMap((e) => [e.userId, e.data.secondId]))
  return {
    ...item!,
    history: events.map(
      (e): ParityEvent => ({
        id: e.id,
        kind: e.kind,
        by: names(e.userId),
        at: e.at.toISOString(),
        state: e.data.state ?? null,
        reason: e.data.reason ?? null,
        why: e.data.why ?? [],
        second: names(e.data.secondId),
        names: e.data.names ?? [],
        ...wordsThen(e.data.judged ?? null, item!.level, v.old),
      }),
    ),
  }
}
