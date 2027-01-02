/**
 * The rows of change requests (SCP-3, `change_requests`), what a page shows of them, the sums of each quarter and the
 * project's settings (`spec_projects.settings.changeRequests`). This file reads and locks; `service.ts` changes.
 *
 * Numbers (`CR-<n>`) are given under the project's lock (`lockProjectRequests`), which its limit uses too.
 */
import type { OrgTx } from '@nexgile/db'
import {
  CHANGE_REQUEST_LIMITS,
  changeRequestKey,
  ChangeEffect,
  ChangeRequestSettings,
  DEFAULT_CHANGE_REQUEST_SETTINGS,
  type ChangePlace,
  type ChangeRequest,
  type ChangeRequestList,
  type ChangeRequestOutcome,
  type ChangeRequestQuarter,
  type ChangeRequestState,
  type ChangeRequestSuggestion,
  type ChangeRequestSummary,
  type ChangeRequestUrgentFix,
  type ChangeRequestVerdict,
  type SpecPhase,
  type SuggestionSource,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { readSetting } from '../../stored-setting.ts'
import { numberSought } from '../../text-search/like-words.ts'
import { approvalProgress, stepsOfPhase, turnToApprove, type ApprovalProgress, type ApprovalStepRule, type ApprovalTurn, type GivenApproval } from '@nexgile/spec-model/approval-steps'
import { policyOf } from '../approval-policy.ts'
import { approverOf, type Acting } from '../approver-rules.ts'
import { deciderName } from '../decider-names.ts'
import { pointDocuments } from '../open-points/store.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

const L = CHANGE_REQUEST_LIMITS

export const CHANGE_REQUESTS_FLAG = 'specs.change_requests'

/** A Postgres uuid[] literal (Bun binds a JS array as comma text). */
export function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!/^[0-9a-f-]{36}$/i.test(id)) throw new TypeError('change requests: not an id')
  return `{${ids.join(',')}}`
}

/** The rule a request is decided by, kept as it was when it was sent. */
export interface DecisionRule {
  steps: ApprovalStepRule[]
  allowSamePerson: boolean
}

/**
 * An approval template as the rule of requests: the one of its Requirements phase, not one for each phase. That is the
 * phase's own rule where the template has one, and else the rule it has for every phase.
 */
export function ruleOfTemplate(template: { policy: unknown; steps: unknown }): DecisionRule {
  const policy = policyOf(template.policy, template.steps)
  return { steps: stepsOfPhase(policy, 'requirements'), allowSamePerson: policy.allowSamePerson === true }
}

export interface ChangeRequestRow {
  id: string
  projectId: string
  number: number
  state: ChangeRequestState
  title: string
  askedBy: string | null
  why: string | null
  what: string | null
  places: ChangePlace[]
  suggestionIds: string[]
  releaseId: string | null
  releaseName: string | null
  effortDays: string | null
  cost: string | null
  currency: string | null
  newDate: string | null
  dateStays: boolean
  risk: string | null
  policy: DecisionRule | null
  outsideUserId: string | null
  outsideName: string | null
  outsideDomain: string | null
  /** Null too when it was not read (`requestsWhere`). */
  effect: unknown
  totals: ChangeEffect['totals'] | null
  sentBy: string | null
  sentByName: string | null
  sentAt: Date | null
  decision: ChangeRequestOutcome | null
  decidedAt: Date | null
  doneBy: string | null
  doneByName: string | null
  doneAt: Date | null
  copiedNumber: number | null
  version: number
  source: SuggestionSource
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  updatedAt: Date
}

const COLUMNS = (tx: OrgTx, effect: boolean) => tx.fragment`
  r.id, r.project_id as "projectId", r.number, r.state, r.title, r.asked_by as "askedBy", r.why, r.what, r.places, to_jsonb(r.suggestion_ids) as "suggestionIds",
  case when f.deleted_at is null then r.release_id end as "releaseId", r.release_name as "releaseName", r.effort_days::text as "effortDays", r.cost::text as cost, r.currency,
  to_char(r.new_date, 'YYYY-MM-DD') as "newDate", r.date_stays as "dateStays", r.risk, r.policy, r.outside_user_id as "outsideUserId", r.outside_name as "outsideName", r.outside_domain as "outsideDomain",
  ${effect ? tx.fragment`r.effect` : tx.fragment`null::jsonb`} as effect, r.effect -> 'totals' as totals, r.sent_by as "sentBy", ${deciderName(tx, tx.fragment`us.display_name`, tx.fragment`r.sent_by`)} as "sentByName", r.sent_at as "sentAt", r.decision, r.decided_at as "decidedAt",
  r.done_by as "doneBy", ${deciderName(tx, tx.fragment`ud.display_name`, tx.fragment`r.done_by`)} as "doneByName", r.done_at as "doneAt", c.number as "copiedNumber", r.version, r.source,
  r.created_by as "createdBy", ${deciderName(tx, tx.fragment`uc.display_name`, tx.fragment`r.created_by`)} as "createdByName", r.created_at as "createdAt", r.updated_at as "updatedAt"`
const FROM = (tx: OrgTx) => tx.fragment`
  change_requests r left join spec_releases f on f.org_id = r.org_id and f.id = r.release_id left join change_requests c on c.org_id = r.org_id and c.id = r.copied_from
  left join users uc on uc.id = r.created_by left join users us on us.id = r.sent_by left join users ud on ud.id = r.done_by`

/** The requests `where` picks (`r`). The effect can be long: `effect: false` reads its numbers only, for lists. */
export function requestsWhere(tx: OrgTx, where: ReturnType<OrgTx['fragment']>, opts: { effect?: boolean } = {}): Promise<ChangeRequestRow[]> {
  return tx.named('specs.change_requests.read')<ChangeRequestRow>`select ${COLUMNS(tx, opts.effect !== false)} from ${FROM(tx)} where r.org_id = ${tx.orgId} and ${where}`
}

export async function readRequest(tx: OrgTx, projectId: string, number: number, opts: { lock?: boolean } = {}): Promise<ChangeRequestRow | null> {
  if (opts.lock) await tx.named('specs.change_requests.lock_row')`select 1 from change_requests where org_id = ${tx.orgId} and project_id = ${projectId} and number = ${number} for update`
  return (await requestsWhere(tx, tx.fragment`r.project_id = ${projectId} and r.number = ${number}`))[0] ?? null
}

/** Locks the numbers of a project's requests; how many there are, and the next number. */
export async function lockProjectRequests(tx: OrgTx, projectId: string): Promise<{ count: number; next: number }> {
  await tx.named('specs.change_requests.lock_project')`select pg_advisory_xact_lock(hashtextextended(${`change_requests:${projectId}`}, 0))`
  const [row] = await tx.named('specs.change_requests.next')<{ count: number; next: number }>`
    select count(*)::int as count, (coalesce(max(number), 0) + 1)::int as next from change_requests where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!
}

// ---- decisions ----

export interface VerdictRow {
  id: string
  requestId: string
  stepId: string
  stepName: string | null
  decision: ChangeRequestOutcome
  reason: string
  userId: string | null
  displayName: string | null
  guestDomain: string | null
  signedName: string | null
  /** SGN-8: the person a deputy decided for; `asDeputy` stays when that person's account is gone. */
  forUserId: string | null
  forName: string | null
  asDeputy: boolean
  createdAt: Date
}

export async function verdictsOf(tx: OrgTx, requestIds: readonly string[]): Promise<Map<string, VerdictRow[]>> {
  if (requestIds.length === 0) return new Map()
  const rows = await tx.named('specs.change_requests.verdicts')<VerdictRow>`
    select d.id, d.request_id as "requestId", d.step_id as "stepId", d.step_name as "stepName", d.decision, d.reason, d.user_id as "userId", ${deciderName(tx, tx.fragment`u.display_name`, tx.fragment`d.user_id`)} as "displayName",
      d.guest_domain as "guestDomain", d.signed_name as "signedName", d.for_user_id as "forUserId", ${deciderName(tx, tx.fragment`f.display_name`, tx.fragment`d.for_user_id`)} as "forName", d.as_deputy as "asDeputy", d.created_at as "createdAt"
    from change_request_decisions d left join users u on u.id = d.user_id left join users f on f.id = d.for_user_id
    where d.org_id = ${tx.orgId} and d.request_id = any(${uuidArray(requestIds)}::uuid[]) order by d.created_at, d.id`
  return Map.groupBy(rows, (r) => r.requestId)
}

export const givenBy = (verdicts: readonly VerdictRow[]): GivenApproval[] => verdicts.filter((v) => v.decision === 'accepted').map((v) => ({ id: v.id, userId: v.userId, forUserId: v.forUserId, stepId: v.stepId }))

export const progressOf = (rule: DecisionRule, verdicts: readonly VerdictRow[]): ApprovalProgress => approvalProgress(rule.steps, givenBy(verdicts))

/** The step a decision of this person counts in now, and for whom it is (SGN-8); null when it is not their turn. */
export function turnOf(
  r: Pick<ChangeRequestRow, 'state' | 'policy'>,
  verdicts: readonly VerdictRow[],
  who: Acting,
  leavesRoom?: (step: ApprovalStepRule, forUserId: string | null, given: readonly GivenApproval[]) => boolean,
): ApprovalTurn | null {
  if (r.state !== 'in_review' || !r.policy) return null
  const before = givenBy(verdicts)
  return turnToApprove(approvalProgress(r.policy.steps, before), before, approverOf(who), {
    allowSamePerson: r.policy.allowSamePerson,
    ...(leavesRoom ? { leavesRoom: (step, forUserId) => leavesRoom(step, forUserId, before) } : {}),
  })
}

// ---- JSON ----

const iso = (d: Date | null): string | null => (d ? new Date(d).toISOString() : null)
const person = (id: string | null, name: string | null) => ({ id, name: name?.slice(0, 200) ?? null })

export function summaryJson(r: ChangeRequestRow, myTurn: boolean): ChangeRequestSummary {
  return {
    id: r.id,
    number: r.number,
    key: changeRequestKey(r.number),
    state: r.state,
    decision: r.decision,
    title: r.title,
    askedBy: r.askedBy,
    effortDays: r.effortDays === null ? null : Number(r.effortDays),
    cost: r.cost !== null && r.currency !== null ? { amount: Number(r.cost), currency: r.currency } : null,
    newDate: r.newDate,
    dateStays: r.dateStays,
    createdBy: person(r.createdBy, r.createdByName),
    createdAt: iso(r.createdAt)!,
    sentAt: iso(r.sentAt),
    decidedAt: iso(r.decidedAt),
    doneAt: iso(r.doneAt),
    myTurn,
  }
}

const verdictJson = (v: VerdictRow): ChangeRequestVerdict => ({
  id: v.id,
  decision: v.decision,
  reason: v.reason,
  stepName: v.stepName,
  // an outside person's decision keeps the name it was given with
  by: person(v.userId, v.signedName ?? v.displayName),
  guestDomain: v.guestDomain,
  ...(v.asDeputy ? { standingInFor: { userId: v.forUserId, displayName: v.forName?.slice(0, 200) ?? null } } : {}),
  at: iso(v.createdAt)!,
})

const WORDS_CHARS = 400
export async function suggestionsFor(tx: OrgTx, ids: readonly string[]): Promise<ChangeRequestSuggestion[]> {
  if (ids.length === 0) return []
  const rows = await tx.named('specs.change_requests.suggestions')<{ id: string; documentId: string; status: string; before: string; after: string }>`
    select id, document_id as "documentId", status, left(coalesce(before_text, ''), ${WORDS_CHARS}) as before, left(coalesce(after_text, ''), ${WORDS_CHARS}) as after
    from spec_suggestions where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
  const found = new Map(rows.map((s) => [s.id, s]))
  return ids.flatMap((id) => {
    const s = found.get(id)
    if (!s) return []
    const state = s.status === 'outdated' ? 'gone' : (s.status as ChangeRequestSuggestion['state'])
    return [{ id, documentId: s.documentId, state, before: s.before, after: s.after }]
  })
}

/** The phases reopened for a request, the oldest first, and whether each is approved again. */
async function reopensOf(tx: OrgTx, requestId: string): Promise<ChangeRequest['reopens']> {
  const rows = await tx.named('specs.change_requests.reopens')<{ specId: string; slug: string; title: string; phase: SpecPhase; userId: string | null; displayName: string | null; at: Date; approvedAgain: boolean }>`
    select p.spec_id as "specId", s.slug, left(s.title, 1000) as title, p.phase, p.reopened_by as "userId", ${deciderName(tx, tx.fragment`u.display_name`, tx.fragment`p.reopened_by`)} as "displayName", p.created_at as at,
      coalesce((s.workflow -> 'approvals') ? p.phase, false) as "approvedAgain"
    from spec_phase_reopens p join specs s on s.org_id = p.org_id and s.id = p.spec_id and s.deleted_at is null left join users u on u.id = p.reopened_by
    where p.org_id = ${tx.orgId} and p.change_request_id = ${requestId} order by p.created_at, p.id limit 200`
  return rows.map((r) => ({ specId: r.specId, slug: r.slug, title: r.title, phase: r.phase, by: person(r.userId, r.displayName), at: iso(r.at)!, approvedAgain: r.approvedAgain }))
}

/** The effect as it was kept; null for a draft. */
export function keptEffect(r: Pick<ChangeRequestRow, 'effect'>): ChangeEffect | null {
  const parsed = ChangeEffect.safeParse(r.effect)
  return parsed.success ? parsed.data : null
}

/** An effect as the person (or the guest) of the transaction may read it: without the demands of lists they may not open. */
export async function withoutHidden<E extends ChangeEffect | null>(tx: OrgTx, effect: E): Promise<E> {
  if (!effect || effect.demands.length === 0) return effect
  const [row] = await tx.named('specs.change_requests.hidden_lists')<{ ids: string[] }>`select hidden_demand_lists()::text[] as ids`
  const hidden = new Set(row?.ids)
  return { ...effect, demands: effect.demands.filter((d) => !hidden.has(d.listId)) }
}

export async function requestJson(tx: OrgTx, r: ChangeRequestRow, verdicts: readonly VerdictRow[], myTurn: boolean): Promise<ChangeRequest> {
  const suggestions = await suggestionsFor(tx, r.suggestionIds)
  const documents = await pointDocuments(tx, [...r.places.map((p) => p.documentId), ...suggestions.map((s) => s.documentId)])
  return {
    ...summaryJson(r, myTurn),
    projectId: r.projectId,
    version: r.version,
    why: r.why,
    what: r.what,
    risk: r.risk,
    places: r.places,
    suggestions,
    documents: [...documents.values()].filter((d) => d.projectId === r.projectId).map(({ id, kind, name, title, specSlug, specTitle }) => ({ id, kind, name, title, specSlug, specTitle })),
    release: r.releaseName ? { id: r.releaseId, name: r.releaseName } : null,
    source: r.source,
    sentBy: r.sentAt ? person(r.sentBy, r.sentByName) : null,
    outside: r.outsideDomain ? { ...person(r.outsideUserId, r.outsideName), domain: r.outsideDomain } : null,
    effect: await withoutHidden(tx, keptEffect(r)),
    steps: r.policy ? progressOf(r.policy, verdicts).steps.map(({ step, state, count }) => ({ id: step.id, name: step.name, state, count, required: step.required })) : [],
    verdicts: verdicts.slice(0, 100).map(verdictJson),
    reopens: r.state === 'decided' || r.state === 'done' ? await reopensOf(tx, r.id) : [],
    doneBy: r.doneAt ? person(r.doneBy, r.doneByName) : null,
    copiedFrom: r.copiedNumber === null ? null : { number: r.copiedNumber, key: changeRequestKey(r.copiedNumber) },
  }
}

// ---- the list ----

/** The requests with all the words of `q` in what they say, or the one with this key or number. */
function wordsCondition(tx: OrgTx, q: string | undefined) {
  if (!q) return tx.fragment`true`
  return tx.fragment`(${holdsWords(tx, tx.fragment`concat_ws(' ', r.title, r.asked_by, r.why, r.what)`, q)} or r.number = ${numberSought(q, 'CR')}::int)`
}

export async function listRequests(tx: OrgTx, projectId: string, query: { state: ChangeRequestState | 'all'; q?: string | undefined; limit: number; cursor?: string | undefined }): Promise<{ rows: ChangeRequestRow[]; nextCursor: string | null; counts: ChangeRequestList['counts'] }> {
  if (query.cursor !== undefined && !/^[1-9][0-9]{0,8}$/.test(query.cursor)) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  const before = query.cursor === undefined ? null : Number(query.cursor)
  const rows = await requestsWhere(
    tx,
    tx.fragment`r.project_id = ${projectId} and ${wordsCondition(tx, query.q)} and (${query.state === 'all' ? null : query.state}::text is null or r.state = ${query.state}) and (${before}::int is null or r.number < ${before}::int)
      order by r.number desc limit ${query.limit + 1}`,
    { effect: false },
  )
  const counted = await tx.named('specs.change_requests.counts')<{ state: ChangeRequestState; n: number }>`
    select r.state, count(*)::int as n from change_requests r where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and ${wordsCondition(tx, query.q)} group by r.state`
  const counts = { draft: 0, in_review: 0, decided: 0, done: 0 }
  for (const c of counted) counts[c.state] = c.n
  const items = rows.slice(0, query.limit)
  return { rows: items, nextCursor: rows.length > query.limit ? String(items.at(-1)!.number) : null, counts }
}

/** The sums of each quarter (UTC) a request was sent in, or an urgent fix recorded, the newest first. */
export async function quartersOf(tx: OrgTx, projectId: string): Promise<ChangeRequestQuarter[]> {
  const rows = await tx.named('specs.change_requests.quarters')<Record<'requests' | 'accepted' | 'refused' | 'postponed' | 'urgentFixes', number> & { quarter: string; effortDays: string; acceptedEffortDays: string; costs: Record<string, number> | null }>`
    with sent as (
      select to_char(sent_at at time zone 'UTC', 'YYYY"-Q"Q') as quarter, r.* from change_requests r where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.sent_at is not null),
    fixes as (
      select to_char(recorded_at at time zone 'UTC', 'YYYY"-Q"Q') as quarter, count(*)::int as n from urgent_fixes where org_id = ${tx.orgId} and project_id = ${projectId} group by 1),
    costs as (
      select quarter, jsonb_object_agg(currency, total) as costs from (select quarter, currency, sum(cost) as total from sent where decision = 'accepted' and cost is not null group by 1, 2) c group by quarter),
    sums as (
      select quarter, count(*)::int as requests, coalesce(sum(effort_days), 0)::text as effort, (count(*) filter (where decision = 'accepted'))::int as accepted,
        coalesce(sum(effort_days) filter (where decision = 'accepted'), 0)::text as "acceptedEffort", (count(*) filter (where decision = 'refused'))::int as refused, (count(*) filter (where decision = 'postponed'))::int as postponed
      from sent group by quarter)
    select coalesce(s.quarter, f.quarter) as quarter, coalesce(s.requests, 0) as requests, coalesce(s.effort, '0') as "effortDays", coalesce(s.accepted, 0) as accepted,
      coalesce(s."acceptedEffort", '0') as "acceptedEffortDays", coalesce(s.refused, 0) as refused, coalesce(s.postponed, 0) as postponed, c.costs, coalesce(f.n, 0) as "urgentFixes"
    from sums s full join fixes f on f.quarter = s.quarter left join costs c on c.quarter = s.quarter order by 1 desc limit ${L.quarters}`
  return rows.map((r) => ({
    quarter: r.quarter,
    requests: r.requests,
    effortDays: Number(r.effortDays),
    accepted: r.accepted,
    acceptedEffortDays: Number(r.acceptedEffortDays),
    refused: r.refused,
    postponed: r.postponed,
    acceptedCost: Object.entries(r.costs ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 20).map(([currency, amount]) => ({ currency, amount: Number(amount) })),
    urgentFixes: r.urgentFixes,
  }))
}

/** The project's urgent fixes, the newest first (IMP-5): they need no request, and stand beside them. */
export async function urgentFixesBeside(tx: OrgTx, projectId: string, limit: number = L.urgentFixes, openOnly = false): Promise<ChangeRequestUrgentFix[]> {
  const rows = await tx.named('specs.change_requests.urgent_fixes')<Omit<ChangeRequestUrgentFix, 'recordedAt'> & { recordedAt: Date }>`
    select id, body as text, state, recorded_at as "recordedAt", to_char(due_on, 'YYYY-MM-DD') as "dueOn" from urgent_fixes
    where org_id = ${tx.orgId} and project_id = ${projectId} and (not ${openOnly} or state = 'open') order by urgent_fixes.recorded_at desc, id desc limit ${limit}`
  return rows.map((r) => ({ ...r, recordedAt: iso(r.recordedAt)! }))
}

export async function countUrgentFixes(tx: OrgTx, projectId: string): Promise<number> {
  const [row] = await tx.named('specs.change_requests.urgent_fixes_count')<{ fixes: number }>`select count(*)::int as fixes from urgent_fixes where org_id = ${tx.orgId} and project_id = ${projectId}`
  return row!.fixes
}

// ---- settings and frozen versions ----

/** The project's settings, with the default for each one it did not change (or that no longer fits). */
export function changeRequestSettingsOf(settings: unknown): ChangeRequestSettings {
  const parsed = readSetting(ChangeRequestSettings, (settings as { changeRequests?: unknown } | null)?.changeRequests).result
  return parsed.success ? parsed.data : DEFAULT_CHANGE_REQUEST_SETTINGS
}

export async function readSettings(tx: OrgTx, projectId: string, opts: { forUpdate?: boolean } = {}): Promise<ChangeRequestSettings | null> {
  const lock = opts.forUpdate ? tx.fragment`for no key update` : tx.fragment``
  const [row] = await tx.named('specs.change_requests.settings')<{ settings: unknown }>`
    select settings from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and archived_at is null ${lock}`
  return row ? changeRequestSettingsOf(row.settings) : null
}

/** The steps in which requests are decided, by project: of the template it chose, and of those that wait (`projectIds` null: every project). */
export async function decidingSteps(tx: OrgTx, projectIds: readonly string[] | null): Promise<Map<string, ApprovalStepRule[]>> {
  const ids = projectIds === null ? null : uuidArray(projectIds)
  const chosen = await tx.named('specs.change_requests.chosen_templates')<{ projectId: string; policy: unknown; steps: unknown }>`
    select p.id::text as "projectId", t.policy, t.steps from spec_projects p
    join approval_policy_templates t on t.org_id = p.org_id and t.id::text = p.settings -> 'changeRequests' ->> 'templateId'
    where p.org_id = ${tx.orgId} and p.archived_at is null and (${ids}::uuid[] is null or p.id = any(${ids}::uuid[]))`
  const waiting = await tx.named('specs.change_requests.waiting_rules')<{ projectId: string; policy: DecisionRule }>`
    select distinct project_id::text as "projectId", policy from change_requests
    where org_id = ${tx.orgId} and state = 'in_review' and policy is not null and (${ids}::uuid[] is null or project_id = any(${ids}::uuid[]))`
  const out = new Map<string, ApprovalStepRule[]>()
  for (const { projectId, steps } of [...chosen.map((t) => ({ projectId: t.projectId, steps: ruleOfTemplate(t).steps })), ...waiting.map((r) => ({ projectId: r.projectId, steps: r.policy.steps }))]) {
    out.set(projectId, [...(out.get(projectId) ?? []), ...steps])
  }
  return out
}

export interface FrozenVersion {
  id: string
  name: string
}

/** The newest frozen version of a project; with `specId`, the newest one that holds that spec. */
export async function newestFrozen(tx: OrgTx, projectId: string, specId: string | null = null): Promise<FrozenVersion | null> {
  const [row] = await tx.named('specs.change_requests.newest_frozen')<FrozenVersion>`
    select r.id, r.name from spec_releases r
    where r.org_id = ${tx.orgId} and r.project_id = ${projectId} and r.state = 'frozen' and r.deleted_at is null
      and (${specId}::uuid is null or exists (select 1 from spec_release_documents d where d.org_id = r.org_id and d.release_id = r.id and d.spec_id = ${specId}::uuid))
    order by r.frozen_at desc, r.id desc limit 1`
  return row ?? null
}
