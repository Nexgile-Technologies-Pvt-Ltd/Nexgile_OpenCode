/**
 * RUL-9: the plans that compare all old specs of a folder or a connected source with today's documents
 * (docs/specs/old-specs.md).
 *
 * - `createPlan` sorts the files and costs nothing. A person then says what the comparison may cost and starts it
 *   (`startPlan`); the worker makes one run after another (work.ts). Stopping lets the run at work end; starting again
 *   goes on with the next file, and tries the files again that failed.
 * - A folder or a source has one plan in a project (409 `plan_exists`). Deleting it takes its results; the open points stay.
 * - A person sees the files that they may read (the policies of `knowledge_files`), and only those are counted for them.
 * - Whoever changes a plan holds its row. Audit entries and activity hold ids, codes and counts, never a name or a statement.
 */
import type { OrgTx } from '@nexgile/db'
import {
  OLD_SPEC_LIMITS,
  OLD_SPEC_VERDICTS,
  type CreateOldSpecPlanBody,
  type ListOldSpecFindingsQuery,
  type OldSpecFile,
  type OldSpecFinding,
  type OldSpecFindings,
  type OldSpecKindCounts,
  type OldSpecPlace,
  type OldSpecPlan,
  type OldSpecPlanHead,
  type OldSpecPlans,
  type OldSpecRefusal,
  type OldSpecVerdict,
  type OldSystemNumbers,
  type OpenPointState,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { knowledgeActionsAt, knowledgeReadScopes } from '../../knowledge/authz.ts'
import { inScopes } from '../../knowledge/shared/rule.ts'
import { peopleOf } from '../parity/reads.ts'
import { estimateOf } from '../recovery/estimate.ts'
import { codeLinesUrl } from '../rule-evidence/rows.ts'
import type { RuleWithCode } from '../rule-verdicts/evidence.ts'
import type { SpecsChangeActor, SpecsContext } from '../store.ts'
import { uuidArray } from '../work-items/rules.ts'
import { addressesOf, NOWHERE } from './addresses.ts'
import { countKinds, differencesOf } from './differences.ts'
import { said } from './events.ts'
import { lookAtRules, retryRules, ruleRunCosts } from './rules.ts'
import { ruleRunsLeft, rulesLeft, type KnownRule, type SortedRules } from './sort-rules.ts'
import { runsLeft, sortFiles, type SortedFile } from './sort.ts'
import { deletePlanRow, filesNow, insertPlan, listPlans, planOfPlace, readFiles, readPlan, writeFiles, writePlan, type CodePlace, type FileRow, type PlanRow } from './store.ts'
import { queueWork, sortNow } from './work.ts'
import { compareNames } from '../../text-search/name-order.ts'

const L = OLD_SPEC_LIMITS
const refused = (reason: OldSpecRefusal, message: string, details: Record<string, unknown> = {}) => new ApiError('conflict', message, { details: { reason, ...details } })
const iso = (at: Date | null) => at?.toISOString() ?? null

export interface OldSpecsViewer {
  userId: string
  enabled: boolean
  /** An agent compares: without one nothing new begins. What was found before is still read and decided. */
  hasAgent: boolean
  mayRun: boolean
  /** Whether the rules of the code are looked for in the old files too (OLD-4). */
  rulesOn: boolean
}

// ---- where old specs can be ----

/** The folders of the project and of the organisation with the files in them and below, and the connected sources, as far as the person may read files there. */
export async function placesOf(tx: OrgTx, projectId: string, userId: string): Promise<OldSpecPlace[]> {
  const scopes = await knowledgeReadScopes(tx, userId, projectId)
  const folders = await tx.named('specs.old_specs.folders')<{ id: string; parentId: string | null; name: string; organisation: boolean; files: number }>`
    select d.id, d.parent_id as "parentId", d.name, d.project_id is null as organisation,
      (select count(*)::int from knowledge_files f where f.org_id = d.org_id and f.folder_id = d.id and f.status <> 'deleted' and f.withdrawn_at is null and ${inScopes(tx, scopes, projectId)}) as files
    from knowledge_folders d where d.org_id = ${tx.orgId} and (d.project_id = ${scopes.projectId}::uuid or (${scopes.org} and d.project_id is null))`
  const sources = await tx.named('specs.old_specs.sources')<{ id: string; name: string; organisation: boolean; files: number }>`
    select s.id, s.name, s.project_id is null as organisation, count(f.id)::int as files from knowledge_sources s
      join knowledge_files f on f.org_id = s.org_id and f.source_id = s.id and f.status <> 'deleted' and f.withdrawn_at is null and ${inScopes(tx, scopes, projectId)}
    where s.org_id = ${tx.orgId} group by s.id, s.name, s.project_id`
  const byId = new Map(folders.map((f) => [f.id, f]))
  const above = (id: string): typeof folders => {
    const path: typeof folders = []
    for (let f = byId.get(id); f && path.length < 20; f = f.parentId ? byId.get(f.parentId) : undefined) path.unshift(f)
    return path
  }
  const whole = new Map<string, number>()
  for (const f of folders) for (const a of above(f.id)) whole.set(a.id, (whole.get(a.id) ?? 0) + f.files)
  return [
    ...folders.map((f): OldSpecPlace => ({ kind: 'folder', id: f.id, path: above(f.id).map((a) => a.name.slice(0, 400)), organisation: f.organisation, files: whole.get(f.id) ?? 0 })),
    ...sources.map((s): OldSpecPlace => ({ kind: 'source', id: s.id, path: [s.name.slice(0, 400)], organisation: s.organisation, files: s.files })),
  ]
    .filter((p) => p.files > 0)
    .sort((a, b) => a.kind.localeCompare(b.kind) || Number(a.organisation) - Number(b.organisation) || compareNames(a.path.join('\n'), b.path.join('\n')))
    .slice(0, 2_000)
}

// ---- changes ----

export async function createPlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, { place }: CreateOldSpecPlanBody): Promise<PlanRow> {
  const id = place.id.toLowerCase()
  const found = (await placesOf(tx, projectId, actor.userId)).find((p) => p.kind === place.kind && p.id === id)
  const at = { folderId: place.kind === 'folder' ? id : null, sourceId: place.kind === 'source' ? id : null }
  if (!found) {
    // empty, of another project, hidden or gone: nothing says which
    throw refused('no_files', 'There is no file here that you can read.')
  }
  if ((await listPlans(tx, projectId)).length >= L.plans) throw refused('too_many_plans', `A project has at most ${L.plans} of these comparisons: delete one first.`, { max: L.plans })
  const now = new Date(ctx.now())
  const planId = Bun.randomUUIDv7()
  if (!(await insertPlan(tx, { id: planId, projectId, ...at, name: found.path.join(' / ').slice(0, 400), createdBy: actor.userId, at: now }))) {
    throw refused('plan_exists', 'The files of this place are compared already.', { planId: (await planOfPlace(tx, projectId, at))?.id })
  }
  const plan = (await readPlan(tx, planId))!
  const { rows, tooMany } = await sortNow(tx, plan, actor.userId, now, { added: true })
  await writePlan(tx, { ...plan, tooMany }, now)
  await said(tx, ctx, actor, plan, 'created', { files: rows.length })
  return { ...plan, tooMany }
}

async function openPlan(tx: OrgTx, projectId: string, id: string): Promise<PlanRow> {
  const plan = await readPlan(tx, id, { projectId, lock: true })
  if (!plan) throw new ApiError('not_found')
  return plan
}

/** How far the rules of the code were looked for in the files; null: that direction is switched off. None while the plan has no file to look in. */
async function rulesOf(tx: OrgTx, plan: PlanRow, rows: readonly FileRow[], viewer: Pick<OldSpecsViewer, 'rulesOn'>, at: Date, read?: () => Promise<readonly RuleWithCode[]>): Promise<SortedRules['rules'] | null> {
  if (!viewer.rulesOn) return null
  return rows.every((r) => r.state === 'left_out' || r.state === 'failed') ? [] : (await lookAtRules(tx, plan, rows, at, await read?.())).rules
}
export type Rules = SortedRules['rules'] | null

const rulesJson = (rules: Rules): OldSpecPlan['rules'] =>
  rules && { all: rules.length, looked: rules.filter((r) => r.state === 'same' || r.state === 'differs' || r.state === 'only_code').length, failed: rules.filter((r) => r.state === 'failed').length }

/** `rulesOf` for the page of an old system, which asks for it in two places and reads it once. `read`: the rules of the project with their code. */
export const lookedRules = async (tx: OrgTx, plan: PlanRow, viewer: Pick<OldSpecsViewer, 'rulesOn'>, at: Date, read: () => Promise<readonly RuleWithCode[]>): Promise<Rules> =>
  rulesOf(tx, plan, await readFiles(tx, plan.id), viewer, at, read)

/** The numbers of a plan for the page of its old system (OLD-1): those of its own page, and what is counted of its differences. `looked`: what `lookedRules` says. */
export async function comparisonNumbers(tx: OrgTx, plan: PlanRow, at: Date, looked: () => Promise<Rules>): Promise<Pick<OldSystemNumbers<'compare'>, 'files' | 'compared' | 'rules' | 'same'> & { kinds: OldSpecKindCounts }> {
  const rows = await readFiles(tx, plan.id)
  const known = await looked()
  const rules = rulesJson(known)
  const { all, same } = await differencesOf(tx, plan, at)
  return { files: rows.filter((r) => r.state !== 'left_out').length, compared: rows.filter((r) => r.state === 'done').length, rules: rules && { all: rules.all, looked: rules.looked, left: rulesLeft(known!) }, kinds: countKinds(all), same }
}

/** Whether a start has something to do: files or rules that wait or failed, or files that are new or have other words. */
const hasMore = (plan: PlanRow, rows: readonly FileRow[], newFiles: number, rules: Rules) => plan.state !== 'done' || newFiles > 0 || [...rows, ...(rules ?? [])].some((r) => r.state === 'waiting' || r.state === 'failed')
const mayStart = (plan: PlanRow, rows: readonly FileRow[], newFiles: number, rules: Rules) => plan.state !== 'running' && hasMore(plan, rows, newFiles, rules)

/** Starts the comparison, or goes on with it, for at most this much money in all. `ready` refuses while the project's agent has no AI connection. */
export async function startPlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, ready: () => Promise<unknown>, projectId: string, id: string, budgetUsd: number, rulesOn: boolean): Promise<PlanRow> {
  const plan = await openPlan(tx, projectId, id)
  const rows = await readFiles(tx, id)
  if (!mayStart(plan, rows, await newFilesOf(tx, plan, rows, actor.userId), await rulesOf(tx, plan, rows, { rulesOn }, new Date(ctx.now())))) throw refused('plan_state', plan.state === 'running' ? 'The files are being compared already.' : 'Everything is compared.', { state: plan.state })
  if (budgetUsd <= plan.spentUsd) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.budgetUsd', message: `must be more than the ${plan.spentUsd.toFixed(2)} US dollars that were spent` }] })
  await ready()
  const at = new Date(ctx.now())
  await writeFiles(tx, plan, rows.filter((r) => r.state === 'failed').map((r) => ({ ...r, state: 'waiting' as const, tries: 0, error: null })), at)
  await retryRules(tx, id, at)
  const { rows: files, tooMany } = await sortNow(tx, plan, actor.userId, at, { added: true })
  const next: PlanRow = { ...plan, tooMany, state: 'running', pause: null, error: null, budgetUsd, failures: 0, startedBy: actor.userId, startedAt: plan.startedAt ?? at, endedAt: null }
  await writePlan(tx, next, at)
  await queueWork(tx, id)
  await said(tx, ctx, actor, plan, plan.startedAt === null ? 'started' : 'continued', { files: files.length })
  return next
}

/** Starts no more runs; the one at work ends and keeps what it finds. */
export async function stopPlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string): Promise<PlanRow> {
  const plan = await openPlan(tx, projectId, id)
  if (plan.state !== 'running' && plan.state !== 'paused') throw refused('plan_state', 'Nothing is being compared.', { state: plan.state })
  const next: PlanRow = { ...plan, state: 'stopped', pause: null, error: null }
  await writePlan(tx, next, new Date(ctx.now()))
  await said(tx, ctx, actor, plan, 'stopped')
  return next
}

/** Takes the plan and its results away. The open points stay. */
export async function deletePlan(tx: OrgTx, ctx: SpecsContext, actor: SpecsChangeActor, projectId: string, id: string): Promise<void> {
  const plan = await openPlan(tx, projectId, id)
  if (!mayDelete(plan)) throw refused('plan_state', 'Stop the comparison first, and let the run at work end.', { state: plan.state })
  await deletePlanRow(tx, id)
  await said(tx, ctx, actor, plan, 'deleted')
}
const mayDelete = (plan: PlanRow) => plan.state !== 'running' && plan.agentJobId === null

// ---- answers ----

/** What the comparison says of a file, once nothing of it is left to compare. */
export function verdictOf(f: Pick<FileRow, 'state' | 'copyOf' | 'covered'>, differs: number): OldSpecVerdict {
  if (f.state === 'left_out' || f.state === 'failed') return f.state
  if (f.state !== 'done') return 'waiting'
  if (f.copyOf !== null) return 'copy'
  if (differs > 0) return 'differs'
  return f.covered ? 'agrees' : 'nothing_covered'
}

type Counted = { planFileId: string; differs: number; onlyOld: number }
const countsOf = (verdicts: readonly OldSpecVerdict[]) => Object.fromEntries(OLD_SPEC_VERDICTS.map((v) => [v, verdicts.filter((x) => x === v).length])) as Record<OldSpecVerdict, number>

async function findingCounts(tx: OrgTx, planId: string): Promise<Map<string, Counted>> {
  const rows = await tx.named('specs.old_specs.finding_counts')<Counted>`
    select plan_file_id as "planFileId", count(*) filter (where kind = 'differs')::int as differs, count(*) filter (where kind = 'only_old')::int as "onlyOld"
    from old_spec_findings where org_id = ${tx.orgId} and plan_id = ${planId} group by plan_file_id`
  return new Map(rows.map((r) => [r.planFileId, r]))
}

/** Files that were added to the place or have other words since they were sorted last; none while a plan works, because a person can go on only once it is done. */
async function newFilesOf(tx: OrgTx, plan: PlanRow, rows: readonly FileRow[], userId: string): Promise<number> {
  if (plan.state === 'running') return 0
  const before = new Map(rows.map((r) => [r.fileId, r]))
  const { rows: after } = sortFiles(rows, await filesNow(tx, plan, userId), [])
  return after.filter((r) => r.state === 'waiting' && (before.get(r.fileId)?.state !== 'waiting' || before.get(r.fileId)?.version !== r.version)).length
}

const headOf = (plan: PlanRow, verdicts: readonly OldSpecVerdict[]): OldSpecPlanHead => ({
  id: plan.id,
  name: plan.name,
  kind: plan.folderId !== null ? 'folder' : plan.sourceId !== null ? 'source' : null,
  state: plan.state,
  pause: plan.pause,
  error: plan.error,
  createdAt: plan.createdAt.toISOString(),
  counts: countsOf(verdicts),
})

export async function plansJson(tx: OrgTx, projectId: string, viewer: OldSpecsViewer): Promise<OldSpecPlans> {
  const plans: OldSpecPlanHead[] = []
  for (const plan of await listPlans(tx, projectId)) {
    const found = await findingCounts(tx, plan.id)
    plans.push(headOf(plan, (await readFiles(tx, plan.id)).map((f) => verdictOf(f, found.get(f.id)?.differs ?? 0))))
  }
  const enabled = viewer.enabled && viewer.hasAgent
  const mayRun = enabled && viewer.mayRun
  return { plans, places: mayRun ? await placesOf(tx, projectId, viewer.userId) : [], enabled, mayRun }
}

const sum = <T>(rows: readonly T[], of: (row: T) => number) => rows.reduce((n, r) => n + of(r), 0)

/** `looked`: what `lookedRules` says, for a caller that has it. */
export async function planJson(tx: OrgTx, plan: PlanRow, viewer: OldSpecsViewer, at: Date, looked?: () => Promise<Rules>): Promise<OldSpecPlan> {
  const rows = await readFiles(tx, plan.id)
  const found = await findingCounts(tx, plan.id)
  const names = new Map(rows.map((r) => [r.fileId, r.name]))
  const marks = await marksOf(tx, viewer.userId, rows.map((r) => r.fileId))
  const files = rows.map((r): OldSpecFile => {
    const { differs = 0, onlyOld = 0 } = found.get(r.id) ?? {}
    const mark = marks.get(r.fileId)
    return {
      id: r.id,
      file: { id: r.fileId, name: r.name.slice(0, 1_000) },
      verdict: verdictOf(r, differs),
      leftOut: r.reason,
      comparing: r.state === 'comparing',
      copyOf: r.copyOf !== null && names.has(r.copyOf) ? { id: r.copyOf, name: names.get(r.copyOf)!.slice(0, 1_000) } : null,
      differs,
      onlyOld,
      unproven: r.unproven,
      part: r.readTo > 0 && r.characters > 0 ? Math.min(99, Math.floor((100 * r.readTo) / r.characters)) : null,
      error: r.error,
      comparedAt: iso(r.comparedAt),
      replaced: mark?.replaced ?? false,
      mayMark: viewer.enabled && (mark?.mayMark ?? false),
    }
  })
  const people = await peopleOf(tx, [plan.createdBy, plan.startedBy])
  const person = (id: string | null) => {
    const p = people(id)
    return p ? { id: p.id, name: p.name?.slice(0, 200) ?? null } : null
  }
  const newFiles = await newFilesOf(tx, plan, rows, viewer.userId)
  const rules = looked ? await looked() : await rulesOf(tx, plan, rows, viewer, at)
  const [only] = await tx.named('specs.old_specs.only_old_counts')<{ found: number; otherwise: number; notFound: number; notLooked: number; withoutPoint: number }>`
    select count(distinct x.same_id) filter (where x.code_state = 'found')::int as found, count(distinct x.same_id) filter (where x.code_state = 'otherwise')::int as otherwise,
      count(distinct x.same_id) filter (where x.code_state = 'not_found')::int as "notFound",
      count(distinct x.same_id) filter (where x.code_state = 'not_looked')::int as "notLooked", count(distinct x.same_id) filter (where x.point_state = 'refused' and x.point_error is distinct from 'decided')::int as "withoutPoint"
    from old_spec_findings x join old_spec_files o on o.org_id = x.org_id and o.id = x.plan_file_id join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id and f.status <> 'deleted'
    where x.org_id = ${tx.orgId} and x.plan_id = ${plan.id}`
  const { withoutPoint, ...onlyOld } = only!
  const may = viewer.enabled && viewer.mayRun
  return {
    ...headOf(plan, files.map((f) => f.verdict)),
    budgetUsd: plan.budgetUsd,
    spentUsd: plan.spentUsd,
    runs: plan.runs,
    estimate: estimateFor(rows, rules, await ruleRunCosts(tx, plan.id)),
    createdBy: person(plan.createdBy),
    startedBy: person(plan.startedBy),
    startedAt: iso(plan.startedAt),
    endedAt: iso(plan.endedAt),
    files,
    newFiles,
    tooMany: plan.tooMany,
    onlyOld,
    withoutPoint,
    rules: rulesJson(rules),
    allowed: !may ? [] : [...(viewer.hasAgent && mayStart(plan, rows, newFiles, rules) ? (['start'] as const) : []), ...(plan.state === 'running' || plan.state === 'paused' ? (['stop'] as const) : []), ...(mayDelete(plan) ? (['delete'] as const) : [])],
  }
}

/** Rules that a run looks for in the time and for the money that it compares one file. */
const RULES_LIKE_A_FILE = L.rulesPerRun / L.filesPerRun

/** US dollars for a run before any is measured: five runs over a short handbook cost 0.18 together, one over long files costs as much as writing an area. */
const ASSUMED_RUN = { low: { file: 0, area: 0.02 }, high: { file: 0, area: 0.5 } }

/** What is left will cost, as the runs before did (RPO-7.1's estimate: a run is an area, an old file its file). */
export function estimateFor(rows: ReadonlyArray<SortedFile & Pick<FileRow, 'run' | 'costUsd'>>, sorted: ReadonlyArray<Pick<KnownRule, 'state'>> | null, ruleRuns: ReadonlyArray<{ rules: number; costUsd: number }>): OldSpecPlan['estimate'] {
  const left = rows.filter((r) => r.state === 'waiting' || r.state === 'comparing')
  const rules = rulesLeft(sorted ?? [])
  if (left.length === 0 && rules === 0) return null
  const ended = [...Map.groupBy(rows.filter((r) => r.run !== null && r.state === 'done'), (r) => r.run).values()].map((run) => ({ files: run.length, costUsd: sum(run, (r) => r.costUsd) }))
  const runs = runsLeft(rows) + ruleRunsLeft(rules)
  const { lowUsd, highUsd, basis } = estimateOf({ assumed: ASSUMED_RUN, spentUsd: 0, ended: [...ended, ...ruleRuns.map((r) => ({ files: r.rules / RULES_LIKE_A_FILE, costUsd: r.costUsd }))], left: { areas: runs, files: left.length + rules / RULES_LIKE_A_FILE } })
  return { runs, files: left.length, rules, lowUsd, highUsd, measured: basis === 'measured' }
}

/** REG-3: which of the files are marked as replaced, and whether the person may say so. */
async function marksOf(tx: OrgTx, userId: string, fileIds: readonly string[]): Promise<Map<string, { replaced: boolean; mayMark: boolean }>> {
  if (fileIds.length === 0) return new Map()
  const rows = await tx.named('specs.old_specs.marks')<{ id: string; projectId: string | null; replaced: boolean }>`
    select id, project_id as "projectId", document_state = 'replaced' as replaced from knowledge_files where org_id = ${tx.orgId} and id = any(${uuidArray(fileIds)}::uuid[])`
  const may = new Map<string | null, boolean>()
  for (const { projectId } of rows) if (!may.has(projectId)) may.set(projectId, (await knowledgeActionsAt(tx, userId, projectId))?.has('knowledge.manage') ?? false)
  return new Map(rows.map((r) => [r.id, { replaced: r.replaced, mayMark: may.get(r.projectId)! }]))
}

// ---- findings ----

interface ShownFinding {
  sameId: string
  kind: OldSpecFinding['kind']
  title: string | null
  quote: string
  documentId: string | null
  document: { id: string; kind: string; name: string | null; title: string; specSlug: string | null; specTitle: string | null } | null
  documentQuote: string | null
  documentHeading: string | null
  pointState: 'waiting' | 'made' | 'refused' | null
  pointError: string | null
  number: number | null
  status: OpenPointState | null
  codeState: 'found' | 'otherwise' | 'not_found' | 'not_looked' | null
  code: CodePlace[]
  files: Array<{ id: string; name: string; headingPath: string[] }>
}

/** What the files say otherwise, or what only they say, the oldest first; what near-copies say alike is one entry with all of them. */
export async function findingsJson(tx: OrgTx, plan: PlanRow, query: ListOldSpecFindingsQuery): Promise<OldSpecFindings> {
  const after = query.cursor === undefined ? null : cursorId(query.cursor)
  const rows = await tx.named('specs.old_specs.findings_page')<ShownFinding>`
    with shown as (
      select x.*, f.id as knowledge_id, f.name as file_name, row_number() over (partition by x.same_id order by x.id) as nth
      from old_spec_findings x join old_spec_files o on o.org_id = x.org_id and o.id = x.plan_file_id join knowledge_files f on f.org_id = o.org_id and f.id = o.file_id and f.status <> 'deleted'
      where x.org_id = ${tx.orgId} and x.plan_id = ${plan.id}
    )
    select x.same_id as "sameId", x.kind, x.title, x.quote, x.document_id as "documentId", x.document_quote as "documentQuote", x.document_heading as "documentHeading", x.point_state as "pointState", x.point_error as "pointError",
      p.number, p.state as status, x.code_state as "codeState", x.code,
      case when d.id is not null then jsonb_build_object('id', d.id, 'kind', d.kind, 'name', d.name, 'title', d.title, 'specSlug', s.slug, 'specTitle', s.title) end as document,
      (select jsonb_agg(jsonb_build_object('id', y.knowledge_id, 'name', y.file_name, 'headingPath', y.heading_path) order by y.nth) from shown y where y.same_id = x.same_id) as files
    from shown x left join open_points p on p.org_id = x.org_id and p.id = x.point_id
      left join spec_documents d on d.org_id = x.org_id and d.id = x.document_id and d.deleted_at is null left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where x.nth = 1 and (${query.kind ?? null}::text is null or x.kind = ${query.kind ?? null}) and (${query.code ?? null}::text is null or x.code_state = ${query.code ?? null})
      and (${query.file ?? null}::uuid is null or exists (select 1 from shown y where y.same_id = x.same_id and y.plan_file_id = ${query.file ?? null}::uuid))
      and (${after}::uuid is null or x.same_id > ${after}::uuid)
    order by x.same_id limit ${L.page + 1}`
  const page = rows.slice(0, L.page)
  const addresses = await addressesOf(tx, plan.projectId, page.flatMap((r) => r.code.map((c) => c.repository)))
  return {
    findings: page.map(
      (r): OldSpecFinding => ({
        id: r.sameId,
        kind: r.kind,
        title: r.title,
        quote: r.quote,
        files: r.files.slice(0, L.files).map((f) => ({ id: f.id, name: f.name.slice(0, 1_000), headingPath: f.headingPath })),
        today: r.kind === 'only_old' ? null : { document: r.document, quote: r.documentQuote, heading: r.documentHeading },
        point: r.pointState === null ? null : { state: r.pointState, number: r.number, status: r.status, error: r.pointError },
        code: r.codeState === null ? null : { state: r.codeState, places: r.code.map((c) => ({ ...c, url: codeLinesUrl(addresses.get(c.repository) ?? NOWHERE, { path: c.path, lineFrom: c.from, lineTo: c.to, commit: c.commit }) })) },
      }),
    ),
    nextCursor: rows.length > page.length ? page.at(-1)!.sameId : null,
  }
}

function cursorId(cursor: string): string {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(cursor)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not one of this list' }] })
  return cursor
}

export async function planOf(tx: OrgTx, projectId: string, id: string): Promise<PlanRow> {
  const plan = await readPlan(tx, id, { projectId })
  if (!plan) throw new ApiError('not_found')
  return plan
}
