/**
 * RPL-1: the answers of a parity plan: its numbers, a page of its items, one item with its history. Everything that a
 * person who may not read the old project's documents must not see is left out here (`Viewer.old`): the words of its
 * rules, now and at the time of a decision, also in the search and in the export. Names and states stay.
 */
import type { OrgTx } from '@nexgile/db'
import {
  PARITY_LIMITS,
  type ParityCompared,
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
  type ParityLook,
  type ParityLookAgain,
  type ParityPassed,
  type ParityPerson,
  type ParityPlan,
  type ParityProposal,
  type ParityProposalState,
  type ParityShow,
} from '@nexgile/platform-client'
import { numbersThatDiffer } from '@nexgile/spec-model/rule-numbers'
import { likePattern } from '../../automations/test-runs.ts'
import { ApiError } from '../../http/errors.ts'
import { decodeCursor, encodeCursor } from '../../modules/orgs/store.ts'
import { allowedSpecsActions, findLiveProject, isReadOnly, projectPeople, type ProjectPerson } from '../authz.ts'
import { uuidArray } from '../work-items/rules.ts'
import { HOLDS } from '../rule-certainty.ts'
import { nextFolder } from './folders.ts'
import { readProposals, type ProposalRow } from './proposals.ts'
import { isOld, type ItemRow, type Judged, type TargetRow } from './reconcile.ts'
import { digestOf, sideState, TARGET, type PlanRow } from './sync.ts'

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
  /** RPL-9: the system of the plan's own project was switched off, so nobody answers in it. */
  readOnly: boolean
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
    readOnly: await isReadOnly(tx, here.id),
  }
}

/** The people of the projects an answer speaks of, each project read once. */
export function peopleReader(tx: OrgTx): (projectId: string) => Promise<Map<string, ProjectPerson>> {
  const known = new Map<string, Promise<Map<string, ProjectPerson>>>()
  const read = async (id: string) => {
    const project = await findLiveProject(tx, id)
    return project ? projectPeople(tx, project) : new Map<string, ProjectPerson>()
  }
  return (id) => known.get(id) ?? known.set(id, read(id)).get(id)!
}
type PeopleOf = ReturnType<typeof peopleReader>

/** Who can be the second person of a drop: they read both projects. `admin`: also when nobody names them. */
async function seconds(plan: Pick<PlanRow, 'projectId' | 'oldProjectId'>, people: PeopleOf): Promise<{ id: string; admin: boolean }[]> {
  if (!plan.oldProjectId) return []
  const here = await people(plan.projectId)
  const old = await people(plan.oldProjectId)
  return [...here.values()].filter((p) => p.actions.has('document.read') && old.get(p.id)?.actions.has('document.read')).map((p) => ({ id: p.id, admin: p.actions.has('project.manage') }))
}

// ---- numbers ----

/** A run said to be of one system proves nothing of the other (RUL-8). */
const RUN_OF = {
  old: (tx: OrgTx, system: ReturnType<OrgTx['fragment']>) => tx.fragment`coalesce(${system}, 'old') <> 'new'`,
  new: (tx: OrgTx, system: ReturnType<OrgTx['fragment']>) => tx.fragment`coalesce(${system}, 'new') = 'new'`,
}

/**
 * Whether the item `i` is proved: kept, and its test passed on both systems (a feature: or those of all its rules did).
 * What passed is read once for the plan, by the few items that have a test, and not asked about for each item. Neither
 * the time right after a large plan was written, when the statistics are those of a small table, nor a high estimate, at
 * which PostgreSQL compiles the query for a second before it runs (`jit`), makes a page wait then.
 */
const PROVED = (tx: OrgTx, planId: string) => {
  const passed = tx.fragment`(
      select x.id from parity_items x
      join test_cases c on c.org_id = x.org_id and c.id = x.test_case_id and c.deleted_at is null
      join test_executions a on a.org_id = x.org_id and a.id = x.old_execution_id and a.case_id = x.test_case_id and a.result = 'pass'
      join test_runs ar on ar.org_id = a.org_id and ar.id = a.run_id and ar.deleted_at is null and ${RUN_OF.old(tx, tx.fragment`ar.system`)}
      join test_executions b on b.org_id = x.org_id and b.id = x.new_execution_id and b.case_id = x.test_case_id and b.result = 'pass'
      join test_runs br on br.org_id = b.org_id and br.id = b.run_id and br.deleted_at is null and ${RUN_OF.new(tx, tx.fragment`br.system`)}
      where x.org_id = ${tx.orgId} and x.plan_id = ${planId} and x.state = 'kept' and x.test_case_id is not null)`
  return tx.fragment`
  (i.state = 'kept' and (i.id in ${passed} or (i.level = 'feature' and i.id in (
      select k.parent_id from parity_items k where k.org_id = ${tx.orgId} and k.plan_id = ${planId} and k.level = 'rule' and k.old_name is not null
      group by k.parent_id having bool_and(k.id in ${passed})))))`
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

/** The old features with whether the agent, or a person, still has to look at each. */
export interface LookRow {
  id: string
  name: string
  depth: number
  gone: boolean
  left: boolean
  proposal: 'proposed' | 'no_partner' | null
}
export async function looksOf(tx: OrgTx, planId: string): Promise<LookRow[]> {
  return tx.named('specs.parity.looks')<LookRow>`
    select i.id, i.old_name as name, i.depth, i.old_gone is not null as gone,
      i.old_gone is null and i.decision is null and p.id is null and i.id not in (select t.item_id from parity_targets t where t.org_id = ${tx.orgId} and t.plan_id = ${planId}) as left,
      case when p.state is distinct from 'waiting' then null when jsonb_array_length(p.features) > 0 then 'proposed' else 'no_partner' end as proposal
    from parity_items i left join parity_proposals p on p.org_id = i.org_id and p.plan_id = i.plan_id and p.item_id = i.id
    where i.org_id = ${tx.orgId} and i.plan_id = ${planId} and i.level = 'feature' and i.old_name is not null order by i.position, i.id`
}

export function lookJson(rows: readonly LookRow[]): ParityLook {
  const live = rows.filter((r) => !r.gone)
  const next = nextFolder(live)
  const count = (by: (r: LookRow) => boolean) => rows.filter(by).length
  return {
    looked: live.filter((r) => !r.left).length,
    left: live.filter((r) => r.left).length,
    proposed: count((r) => r.proposal === 'proposed'),
    noPartner: count((r) => r.proposal === 'no_partner'),
    next: next === undefined ? null : { id: next, title: next === null ? null : live.find((r) => r.id === next)!.name },
  }
}

/** The plan with its numbers (its items are up to date: `syncPlan`). */
export async function planJson(tx: OrgTx, plan: PlanRow, v: Viewer, people = peopleReader(tx)): Promise<ParityPlan> {
  const counts = await countsBy(tx, plan.id, null)
  const [facts] = await tx.named('specs.parity.plan_facts')<{ asked: boolean; items: number }>`
    select exists (select 1 from parity_items i where i.org_id = ${tx.orgId} and i.plan_id = ${plan.id} and i.state = 'open' and i.decision = 'dropped' and i.look_again = '{}'
        and i.second_id = ${v.userId} and i.decided_by is distinct from ${v.userId}::uuid) as asked,
      (select count(*)::int from parity_items i where i.org_id = ${tx.orgId} and i.plan_id = ${plan.id}) as items`
  const names = await peopleOf(tx, [plan.createdBy])
  const others = v.edit && v.old && !v.readOnly ? (await seconds(plan, people)).filter((p) => p.id !== v.userId) : null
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
    agent: lookJson(await looksOf(tx, plan.id)),
    full: (facts?.items ?? 0) >= PARITY_LIMITS.itemsPerPlan,
    mayDecide: v.edit && v.old,
    mayAgree: v.old && !v.readOnly && (v.admin || (facts?.asked ?? false)),
    ...(others && { othersAgree: others.some((p) => p.admin) ? 'admin' : others.length > 0 ? 'named' : 'nobody' }),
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

const PASSED = (tx: OrgTx, execution: ReturnType<OrgTx['fragment']>, side: 'old' | 'new') => tx.fragment`
  (select jsonb_build_object('executionId', e.id, 'runId', r.id, 'runName', r.name, 'at', to_char(e.finished_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
   from test_executions e join test_runs r on r.org_id = e.org_id and r.id = e.run_id and r.deleted_at is null and ${RUN_OF[side](tx, tx.fragment`r.system`)}
   where e.org_id = i.org_id and e.id = ${execution} and e.case_id = c.id and e.result = 'pass')`

const FULL = (tx: OrgTx, planId: string) => tx.fragment`
  i.id, i.level, i.parent_id as "parentId", i.position, i.depth, i.old_feature_id as "oldFeatureId", i.old_rule_id as "oldRuleId", i.old_name as "oldName", i.old_ref as "oldRef", i.old_text as "oldText",
  i.old_gone as "oldGone", i.old_gone_at as "oldGoneAt", i.late, i.state, i.decision, i.judged, i.look_again as "lookAgain", i.look_again_at as "lookAgainAt", i.version,
  i.reason, i.decided_by as "decidedBy", i.decided_at as "decidedAt", i.second_id as "secondId", i.agreed_by as "agreedBy", i.agreed_at as "agreedAt", i.created_at as "createdAt",
  ${PROVED(tx, planId)} as proved, c.id as "caseId", c.number as "caseNumber", c.title as "caseTitle",
  ${PASSED(tx, tx.fragment`i.old_execution_id`, 'old')} as "oldPassed", ${PASSED(tx, tx.fragment`i.new_execution_id`, 'new')} as "newPassed"`

/** Each item looks its feature and its test case up by their ids, which takes half the time of comparing all with all. */
const FROM = (tx: OrgTx) => tx.fragment`
  from parity_items i
  left join lateral (select x.id, x.position from parity_items x where x.org_id = i.org_id and x.id = i.parent_id and x.plan_id = i.plan_id and x.level = 'feature' limit 1) p on true
  left join lateral (select x.id, x.number, x.title from test_cases x where x.org_id = i.org_id and x.id = i.test_case_id and x.deleted_at is null limit 1) c on true`

/** The items of a plan's list in the order of the page: features as in their trees, rules below one another by their feature. */
const ORD = (tx: OrgTx) => tx.fragment`(coalesce(p.position, 0)::bigint * 1000000 + i.position)`

function shown(tx: OrgTx, planId: string, show: ParityShow) {
  // of a rule: what its feature is
  const feature = tx.fragment`coalesce(i.parent_id, i.id)`
  const waiting = (partner: boolean) => tx.fragment`and i.old_name is not null and ${feature} in (
    select p.item_id from parity_proposals p where p.org_id = ${tx.orgId} and p.plan_id = ${planId} and p.state = 'waiting' and (jsonb_array_length(p.features) > 0) = ${partner})`
  switch (show) {
    case 'proposed':
      return waiting(true)
    case 'no_partner':
      return waiting(false)
    case 'not_looked_at':
      return tx.fragment`and i.old_name is not null and i.old_gone is null and ${feature} in (
        select x.id from parity_items x where x.org_id = ${tx.orgId} and x.plan_id = ${planId} and x.level = 'feature' and x.old_name is not null and x.old_gone is null and x.decision is null
          and x.id not in (select t.item_id from parity_targets t where t.org_id = ${tx.orgId} and t.plan_id = ${planId}) and x.id not in (select p.item_id from parity_proposals p where p.org_id = ${tx.orgId} and p.plan_id = ${planId}))`
    case 'different':
      return tx.fragment`and i.id in (
        select unnest(array[p.item_id, (r ->> 'item')::uuid]) from parity_proposals p cross join lateral jsonb_array_elements(p.rules) r
        where p.org_id = ${tx.orgId} and p.plan_id = ${planId} and p.state <> 'rejected' and r ->> 'result' = 'different')`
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

/**
 * The way that a connection has worked out for a question is kept until the database counts its rows again, about a minute after many came. A plan
 * with 4,000 rules that was made a moment ago was read in the way for ten rules until then: each rule looked at all others, 2 seconds for a page.
 */
const wayForNow = (tx: OrgTx) => tx.named('specs.parity.way_for_now')`select set_config('plan_cache_mode', 'force_custom_plan', true)`

export async function listItems(tx: OrgTx, plan: PlanRow, v: Viewer, query: ParityItemsQuery): Promise<ParityItemList> {
  await wayForNow(tx)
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
  const [count] = await tx.named('specs.parity.items_total')<{ n: number }>`select count(*)::int as n from parity_items i ${where}`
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
  await wayForNow(tx)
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
  isWaiting(i) && v.old && !v.readOnly && i.decidedBy !== v.userId && (v.admin || i.secondId === v.userId)

const gone = (why: ParityEntity['gone'] extends infer G ? (G extends { why: infer W } ? W | null : never) : never, at: Date | null): ParityEntity['gone'] => (why && at ? { why, at: at.toISOString() } : null)

const wordsThen = (judged: Judged | null, level: ParityLevel, old: boolean) => ({
  oldText: level === 'rule' && old ? (judged?.old.text ?? null) : null,
  newTexts: level === 'rule' ? (judged?.new ?? []).slice(0, PARITY_LIMITS.pairsPerItem).map((t) => ({ ref: t.ref, text: t.text ?? '' })) : [],
})

interface NewRule {
  id: string
  documentId: string
  ref: string | null
  text: string
  digest: string
}
/** The agent's proposals of these items' features, with the rules of the new side they name as they are now. */
interface Looks {
  proposals: Map<string, ProposalRow>
  /** The features of the new side that still are there, by id, with their names. */
  features: Map<string, { name: string; rules: NewRule[] }>
  rules: Map<string, NewRule>
  /** Of those that are not there: whether the document is still somewhere in the project. */
  elsewhere: Set<string>
  /** The old rules of these features now, by their items; `digest` is null for one that is gone. */
  old: Map<string, { feature: string; digest: string | null }>
}

async function looksFor(tx: OrgTx, plan: PlanRow, rows: readonly FullItem[]): Promise<Looks> {
  const proposals = await readProposals(tx, plan.id, [...new Set(rows.flatMap((r) => (isOld(r) ? [r.parentId ?? r.id] : [])))])
  const none: Looks = { proposals, features: new Map(), rules: new Map(), elsewhere: new Set(), old: new Map() }
  if (proposals.size === 0) return none
  const ids = [...new Set([...proposals.values()].flatMap((p) => p.features.map((f) => f.id)))]
  // what is on the new side now is in the plan, as a pair or as what is there only
  const there = await tx.named('specs.parity.proposed_features')<{ id: string; name: string }>`
    select distinct t.feature_id as id, t.name from parity_targets t join parity_items i on i.org_id = t.org_id and i.id = t.item_id and i.level = 'feature'
    where t.org_id = ${tx.orgId} and t.plan_id = ${plan.id} and t.feature_id = any(${uuidArray(ids)}::uuid[]) and t.gone is null`
  const live = await tx.named('specs.parity.proposed_rules')<Omit<NewRule, 'digest'>>`
    select id, document_id as "documentId", ref, text from feature_rules where org_id = ${tx.orgId} and document_id = any(${uuidArray(there.map((f) => f.id))}::uuid[]) and gone_at is null and ${HOLDS(tx, tx.fragment`feature_rules`)} order by document_id, position, id`
  const rules = live.map((r) => ({ ...r, digest: digestOf(r.text) }))
  const missing = ids.filter((id) => !there.some((f) => f.id === id))
  const moved = missing.length === 0 ? [] : await tx.named('specs.parity.proposed_elsewhere')<{ id: string }>`
    select id from spec_documents where org_id = ${tx.orgId} and project_id = ${plan.projectId} and id = any(${uuidArray(missing)}::uuid[]) and deleted_at is null`
  const old = await tx.named('specs.parity.compared_digests')<{ id: string; feature: string; digest: string | null }>`
    select id, parent_id as feature, case when old_gone is null then old_digest end as digest from parity_items
    where org_id = ${tx.orgId} and plan_id = ${plan.id} and parent_id = any(${uuidArray([...proposals.keys()])}::uuid[]) and old_name is not null`
  return {
    proposals,
    features: new Map(there.map((f) => [f.id, { name: f.name, rules: rules.filter((r) => r.documentId === f.id) }])),
    rules: new Map(rules.map((r) => [r.id, r])),
    elsewhere: new Set(moved.map((m) => m.id)),
    old: new Map(old.map(({ id, ...r }) => [id, r])),
  }
}

const ruleEntity = (r: NewRule, name: string): ParityEntity => ({ featureId: r.documentId, ruleId: r.id, name, ref: r.ref, text: r.text, gone: null })
/** Rules of the proposed features that the agent compared with none of the old ones. */
const onlyNewOf = (p: ProposalRow, looks: Looks): ParityEntity[] => {
  const compared = new Set(p.rules.flatMap((r) => r.new.map((n) => n.id)))
  return p.features.flatMap((f) => {
    const now = looks.features.get(f.id)
    return (now?.rules ?? []).filter((r) => !compared.has(r.id)).map((r) => ruleEntity(r, now!.name))
  })
}
const comparedNow = (r: ProposalRow['rules'][number], looks: Looks) => looks.old.get(r.item)?.digest === r.digest && r.new.every((n) => looks.rules.get(n.id)?.digest === n.digest)

/** A proposal that a person accepted is shown while the feature is paired as it says. */
const stillSo = (p: ProposalRow, paired: ReadonlySet<string>) => p.state !== 'accepted' || (p.features.length === paired.size && p.features.every((f) => paired.has(f.id)))

function proposalJson(p: ProposalRow, looks: Looks, v: Viewer, names: (id: string | null) => ParityPerson | null): ParityProposal {
  const compared = new Set(p.rules.map((r) => r.item))
  const onlyOld = [...looks.old.entries()].filter(([id, r]) => r.feature === p.itemId && r.digest !== null && !compared.has(id)).length
  const count = (result: 'same' | 'different') => p.rules.filter((r) => r.result === result).length
  return {
    state: p.state,
    with: p.features.map((f) => {
      const now = looks.features.get(f.id)
      return { featureId: f.id, ruleId: null, name: now?.name ?? f.name, ref: null, text: null, gone: now ? null : { why: looks.elsewhere.has(f.id) ? 'moved' : 'deleted', at: p.createdAt.toISOString() } }
    }),
    note: v.old ? p.note : null,
    rules: { same: count('same'), different: count('different'), onlyOld, onlyNew: onlyNewOf(p, looks).length },
    outOfDate: p.rules.some((r) => !comparedNow(r, looks)) || p.features.some((f) => !looks.features.has(f.id)),
    by: names(p.createdBy),
    at: p.createdAt.toISOString(),
  }
}

/** What the agent found for a rule; null when the feature's proposal was refused, or a person paired the rule otherwise. */
function comparedJson(i: FullItem, p: ProposalRow, paired: readonly TargetRow[], looks: Looks, v: Viewer): ParityCompared | null {
  if (p.state === 'rejected' || p.features.length === 0) return null
  const r = p.rules.find((x) => x.item === i.id)
  if (p.state === 'accepted' || paired.length > 0) {
    const as = new Set((r?.new ?? []).map((n) => n.id))
    if (paired.length !== as.size || paired.some((t) => !as.has(t.ruleId ?? ''))) return null
  }
  if (!r) return { result: 'only_old', with: [], note: null, outOfDate: false }
  const found = r.new.flatMap((n) => looks.rules.get(n.id) ?? [])
  return { result: r.result, with: found.map((n) => ruleEntity(n, looks.features.get(n.documentId)?.name ?? '')), note: v.old ? r.note : null, outOfDate: !comparedNow(r, looks) }
}

const cutNumbers = (list: readonly string[]) => list.slice(0, 20).map((n) => ([...n].length > 60 ? `${[...n].slice(0, 59).join('')}…` : n))

export async function itemsJson(tx: OrgTx, plan: PlanRow, v: Viewer, rows: readonly FullItem[]): Promise<ParityItem[]> {
  const targets = await targetsOf(tx, rows.map((r) => r.id))
  const rules = await countsBy(tx, plan.id, rows.filter((r) => r.level === 'feature').map((r) => r.id))
  const looks = await looksFor(tx, plan, rows)
  // only for what the reader cannot answer: nobody else could either
  const others = v.old && !v.readOnly && rows.some((r) => isWaiting(r) && !mayAnswer(r, v)) ? await seconds(plan, peopleReader(tx)) : []
  const isStuck = (r: FullItem) => isWaiting(r) && !others.some((p) => p.id !== r.decidedBy && (p.admin || p.id === r.secondId))
  const names = await peopleOf(tx, [...rows.flatMap((r) => [r.decidedBy, r.secondId, r.agreedBy]), ...[...looks.proposals.values()].map((p) => p.createdBy)])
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
    const paired = targets.get(i.id) ?? []
    const proposal = isOld(i) ? looks.proposals.get(i.parentId ?? i.id) : undefined
    const compared = proposal && i.level === 'rule' ? comparedJson(i, proposal, paired, looks, v) : null
    const facing = paired.length > 0 ? paired.flatMap((t) => (t.gone === null && t.text !== null ? [t.text] : [])) : (compared?.with ?? []).map((w) => w.text ?? '')
    const numbers = v.old && i.level === 'rule' && isOld(i) && facing.length > 0 ? numbersThatDiffer(i.oldText ?? '', facing) : null
    return {
      id: i.id,
      level: i.level,
      parentId: i.parentId,
      depth: i.depth,
      old: isOld(i) ? { featureId: i.oldFeatureId, ruleId: i.oldRuleId, name: i.oldName!, ref: i.oldRef, text: v.old ? i.oldText : null, gone: gone(i.oldGone, i.oldGoneAt) } : null,
      new: paired.slice(0, PARITY_LIMITS.pairsPerItem).map((t) => ({ featureId: t.featureId, ruleId: t.ruleId, name: t.name, ref: t.ref, text: t.text, gone: gone(t.gone, t.goneAt) })),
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
      proposal: proposal && i.level === 'feature' && stillSo(proposal, new Set(paired.map((t) => t.featureId ?? ''))) ? proposalJson(proposal, looks, v, names) : null,
      compared,
      numbers: numbers && { old: cutNumbers(numbers.old), new: cutNumbers(numbers.new) },
      mayAgree: mayAnswer(i, v),
      ...(v.old && !v.readOnly && !mayAnswer(i, v) && isStuck(i) && { nobodyAgrees: true as const }),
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
  /** RPL-1.2: a pair or a decision as the agent proposed it. */
  fromAgent?: boolean
  /** Of a person's change: what it replaced. Only the server reads it (`undoBatch`). */
  before?: Before
  /** `undone`: the batch that was taken back. */
  batch?: string
}

/** What one request replaced on an item, so that it can be taken back. */
export interface Before {
  /** Pairs taken away, those of a feature's rules included. */
  removed?: TargetRow[]
  /** The ids of pairs that were added. */
  added?: string[]
  /** The decision there was (null: none). Absent: the request changed no decision. */
  was?: { decision: ParityDecision; reason: string | null; decidedBy: string | null; decidedAt: string; secondId: string | null; agreedBy: string | null; agreedAt: string | null; judged: Judged } | null
  /** What the state of the agent's proposal was. */
  proposal?: ParityProposalState
}

export async function itemDetail(tx: OrgTx, plan: PlanRow, v: Viewer, itemId: string): Promise<ParityItemDetail> {
  const rows = await itemsOf(tx, plan, [itemId])
  if (rows.length === 0) throw new ApiError('not_found')
  const [item] = await itemsJson(tx, plan, v, rows)
  const events = await tx.named('specs.parity.history')<{ id: string; kind: ParityEventKind; userId: string | null; data: EventData; at: Date }>`
    select id, kind, actor_user_id as "userId", data, at from parity_events where org_id = ${tx.orgId} and item_id = ${itemId} order by at desc, id desc limit ${PARITY_LIMITS.historyListed}`
  const names = await peopleOf(tx, events.flatMap((e) => [e.userId, e.data.secondId]))
  const looks = item!.proposal ? await looksFor(tx, plan, rows) : null
  return {
    ...item!,
    onlyNew: looks ? onlyNewOf(looks.proposals.get(itemId)!, looks).slice(0, PARITY_LIMITS.onlyNewListed) : [],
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
        fromAgent: e.data.fromAgent ?? false,
        ...wordsThen(e.data.judged ?? null, item!.level, v.old),
      }),
    ),
  }
}
