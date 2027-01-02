/**
 * OLD-3: the rules that recovery runs check against the code (`rule_verdicts`) and the agent jobs that do it
 * (`rule_verdict_jobs`; migration 0457). Whoever changes them holds the row of their run.
 */
import type { OrgTx } from '@nexgile/db'
import type { CodeVerdict, ModelWord, RuleVerdictCounts, RuleVerdictReason, RuleVerdictState } from '@nexgile/platform-client'
import type { RuleCourse } from '@nexgile/spec-model/rule-verdicts'
import type { WorkModel } from '../recovery/step-models.ts'
import { uuidArray } from '../work-items/rules.ts'

export type VerdictState = 'check' | 'rewrite' | 'agrees' | 'person' | 'decided' | 'skipped'

/** Lines of a repository that a rule rests on. */
export interface CodePlace {
  /** The project's connection; null once it is disconnected. */
  repositoryId: string | null
  repository: string
  path: string
  from: number
  to: number
  /** The commit it was read at; null: no host has said it yet, so the head counts. */
  commit: string | null
}

export interface StoredVersion {
  text: string
  verdict: CodeVerdict | null
  says: string
  why: string
  needs: string | null
  at: string | null
}

export interface VerdictRow {
  id: string
  projectId: string
  runId: string
  /** One of the two. */
  recoveryDocumentId: string | null
  documentId: string | null
  ruleId: string | null
  /** Which rule of its document it is, from 0. */
  position: number
  /** Its number in its document (the second line with one: `REQ-A-001~2`). */
  anchor: string | null
  under: string
  text: string
  beforeKey: string
  wordingKey: string
  code: CodePlace[]
  codeKey: string
  state: VerdictState
  reason: RuleVerdictReason | null
  rounds: number
  tries: number
  askedMore: boolean
  needs: string | null
  versions: StoredVersion[]
  verdict: CodeVerdict | null
  commitSha: string | null
  checkedAt: Date | null
  toPlace: 'suggestion' | 'point' | null
  placeError: string | null
  suggestionId: string | null
  pointId: string | null
  decidedBy: string | null
  decidedAt: Date | null
  /** When its words and its lines of code were read from its document. */
  createdAt: Date
}

export type NewVerdict = Pick<VerdictRow, 'id' | 'recoveryDocumentId' | 'documentId' | 'ruleId' | 'position' | 'anchor' | 'under' | 'text' | 'beforeKey' | 'code' | 'codeKey' | 'state' | 'reason'>

const COLUMNS = (tx: OrgTx) => tx.fragment`
  v.id, v.project_id as "projectId", v.run_id as "runId", v.recovery_document_id as "recoveryDocumentId", v.document_id as "documentId", v.rule_id as "ruleId", v.position, v.anchor, v.under, v.rule_text as text,
  v.before_key as "beforeKey", v.wording_key as "wordingKey", v.code, v.code_key as "codeKey", v.state, v.reason, v.rounds, v.tries, v.asked_more as "askedMore", v.needs, v.versions, v.verdict, v.commit_sha as "commitSha",
  v.checked_at as "checkedAt", v.to_place as "toPlace", v.place_error as "placeError", v.suggestion_id as "suggestionId", v.point_id as "pointId", v.decided_by as "decidedBy", v.decided_at as "decidedAt", v.created_at as "createdAt"`

/** Rows written at once: a run can bring thousands. */
const CHUNK = 500

export async function insertVerdicts(tx: OrgTx, run: { id: string; projectId: string }, rows: readonly NewVerdict[], at: Date): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) {
    await tx.named('specs.rule_verdicts.insert')`
      insert into rule_verdicts (id, org_id, project_id, run_id, recovery_document_id, document_id, rule_id, position, anchor, under, rule_text, before_key, wording_key, code, code_key, state, reason, versions, created_at, updated_at)
      select w.id, ${tx.orgId}, ${run.projectId}, ${run.id}, w."recoveryDocumentId", w."documentId", w."ruleId", w.position, w.anchor, w.under, w.text, w."beforeKey", w."beforeKey", w.code, w."codeKey", w.state, w.reason,
        jsonb_build_array(jsonb_build_object('text', w.text, 'verdict', null, 'says', '', 'why', '', 'needs', null, 'at', null)), ${at}, ${at}
      from jsonb_to_recordset((${{ v: rows.slice(i, i + CHUNK) }}::jsonb) -> 'v')
        as w(id uuid, "recoveryDocumentId" uuid, "documentId" uuid, "ruleId" uuid, position int, anchor text, under text, text text, "beforeKey" text, code jsonb, "codeKey" text, state text, reason text)`
  }
}

/** What an agent, a person or the placing changes of a rule. */
export async function writeVerdicts(tx: OrgTx, rows: readonly VerdictRow[], at: Date): Promise<void> {
  if (rows.length === 0) return
  const values = rows.map((r) => ({ ...r, checkedAt: r.checkedAt?.toISOString() ?? null, decidedAt: r.decidedAt?.toISOString() ?? null }))
  await tx.named('specs.rule_verdicts.write')`
    update rule_verdicts v set document_id = w."documentId", recovery_document_id = w."recoveryDocumentId", rule_id = w."ruleId", rule_text = w.text, wording_key = w."wordingKey", state = w.state, reason = w.reason, rounds = w.rounds, tries = w.tries,
      asked_more = w."askedMore", needs = w.needs, versions = w.versions, verdict = w.verdict, commit_sha = w."commitSha", checked_at = w."checkedAt", to_place = w."toPlace", placing_at = null, place_error = w."placeError", suggestion_id = w."suggestionId",
      point_id = w."pointId", decided_by = w."decidedBy", decided_at = w."decidedAt", updated_at = ${at}
    from jsonb_to_recordset((${{ v: values }}::jsonb) -> 'v')
      as w(id uuid, "documentId" uuid, "recoveryDocumentId" uuid, "ruleId" uuid, text text, "wordingKey" text, state text, reason text, rounds int, tries int, "askedMore" boolean, needs text, versions jsonb, verdict text, "commitSha" text,
           "checkedAt" timestamptz, "toPlace" text, "placeError" text, "suggestionId" uuid, "pointId" uuid, "decidedBy" uuid, "decidedAt" timestamptz)
    where v.org_id = ${tx.orgId} and v.id = w.id`
}

export async function verdictsByIds(tx: OrgTx, ids: readonly string[]): Promise<VerdictRow[]> {
  if (ids.length === 0) return []
  return tx.named('specs.rule_verdicts.by_id')<VerdictRow>`
    select ${COLUMNS(tx)} from rule_verdicts v where v.org_id = ${tx.orgId} and v.id = any(${uuidArray(ids)}::uuid[]) order by v.recovery_document_id, v.document_id, v.position, v.id`
}

/** Rules of a run that wait for this step and that no agent works on, one document after the other; those that were asked about in vain come last. */
export async function nextVerdicts(tx: OrgTx, runId: string, step: 'check' | 'rewrite', limit: number): Promise<VerdictRow[]> {
  return tx.named('specs.rule_verdicts.next')<VerdictRow>`
    select ${COLUMNS(tx)} from rule_verdicts v where v.org_id = ${tx.orgId} and v.run_id = ${runId} and v.state = ${step}
      and not exists (select 1 from rule_verdict_jobs j where j.org_id = v.org_id and j.run_id = v.run_id and j.ended_at is null and v.id = any(j.verdict_ids))
    order by v.tries, v.recovery_document_id, v.document_id, v.position, v.id limit ${limit}`
}

/** Whoever takes the placing of a rule on has done it by then; else somebody else does. */
const PLACING_MS = 600_000

/** Takes on what waits to be written into a document, or to become an open point: nobody else gets the same. */
export async function takeToPlace(tx: OrgTx, runId: string, at: Date, limit: number): Promise<VerdictRow[]> {
  const ids = await tx.named('specs.rule_verdicts.take_to_place')<{ id: string }>`
    update rule_verdicts set placing_at = ${at} where org_id = ${tx.orgId} and id = any(array(
      select id from rule_verdicts where org_id = ${tx.orgId} and run_id = ${runId} and to_place is not null and (placing_at is null or placing_at < ${new Date(at.getTime() - PLACING_MS)})
      order by recovery_document_id, document_id, position, id limit ${limit} for no key update skip locked))
    returning id`
  return verdictsByIds(tx, ids.map((r) => r.id))
}

/**
 * Of these rules, those that whoever took them on at `at` still has, and that still belong to the document they have here: a page of a run
 * that is taken back gives its rules to the proposal again. `hold` keeps both until the transaction ends. Else without a lock: whoever
 * creates the document has the answer first, and then the rules.
 */
export async function stillToPlace(tx: OrgTx, rows: readonly VerdictRow[], at: Date, { hold = false } = {}): Promise<VerdictRow[]> {
  if (rows.length === 0) return []
  const mine = await tx.named('specs.rule_verdicts.still_to_place')<{ id: string }>`
    select v.id from jsonb_to_recordset((${{ v: rows.map((r) => ({ id: r.id, document: r.documentId })) }}::jsonb) -> 'v') as r(id uuid, document uuid)
      join rule_verdicts v on v.org_id = ${tx.orgId} and v.id = r.id and v.placing_at = ${at}
    where r.document is null or v.document_id = r.document
      or exists (select 1 from recovery_documents d where d.org_id = v.org_id and d.id = v.recovery_document_id and d.document_id = r.document)
    order by v.id ${hold ? tx.fragment`for no key update of v` : tx.fragment``}`
  const ids = new Set(mine.map((r) => r.id))
  return rows.filter((r) => ids.has(r.id))
}

/**
 * Where a rule of a run is as people see it, for the list and for the numbers: agents may still work on it; one whose open point is decided
 * is `decided`; new words that wait in its document are `to_accept`, and when nobody took them over, that was a decision too. Somebody who
 * typed them there by hand took them over as well: the suggestion is out of date then.
 */
const SEEN_FROM = (tx: OrgTx) => tx.fragment`
  left join open_points p on p.org_id = v.org_id and p.id = v.point_id and p.state not in ('proposed', 'open')
  left join spec_suggestions s on s.org_id = v.org_id and s.id = v.suggestion_id and v.wording_key <> v.before_key`
const SEEN = (tx: OrgTx) => tx.fragment`
  case when v.state in ('check', 'rewrite') then 'open' when v.state = 'person' and p.id is not null then 'decided' when v.state not in ('agrees', 'decided') then v.state
    when s.status = 'pending' then 'to_accept' when s.status in ('rejected', 'withdrawn') then 'decided'
    when s.status = 'outdated' and not exists (select 1 from feature_rules f where f.org_id = v.org_id and f.id = v.rule_id and f.gone_at is null and f.text = v.rule_text) then 'decided'
    else v.state end`

/** The rules of a run in their order, from the one after `after`. */
export async function listVerdicts(tx: OrgTx, runId: string, o: { state: RuleVerdictState | null; after: string | null; limit: number }): Promise<VerdictRow[]> {
  return tx.named('specs.rule_verdicts.list')<VerdictRow>`
    select ${COLUMNS(tx)} from rule_verdicts v ${SEEN_FROM(tx)}
    where v.org_id = ${tx.orgId} and v.run_id = ${runId} and (${o.after}::uuid is null or v.id > ${o.after}::uuid)
      and (${o.state}::text is null or ${o.state}::text = ${SEEN(tx)})
    order by v.id limit ${o.limit}`
}

export const stateOf = (state: VerdictState): RuleVerdictState => (state === 'check' || state === 'rewrite' ? 'open' : state)

export const NO_RULES: RuleVerdictCounts = { all: 0, open: 0, agree: 0, writtenAgain: 0, toAccept: 0, person: 0, decided: 0, skipped: 0 }

/** The rules of these runs by where they are; of a run without any there is no entry. */
export async function countVerdicts(tx: OrgTx, runIds: readonly string[]): Promise<Map<string, RuleVerdictCounts>> {
  if (runIds.length === 0) return new Map()
  const rows = await tx.named('specs.rule_verdicts.count')<{ runId: string } & RuleVerdictCounts>`
    select "runId", count(*)::int as "all", count(*) filter (where seen = 'open')::int as open, count(*) filter (where seen = 'agrees')::int as agree, count(*) filter (where seen = 'agrees' and again)::int as "writtenAgain",
      count(*) filter (where seen = 'to_accept')::int as "toAccept", count(*) filter (where seen = 'person')::int as person, count(*) filter (where seen = 'decided')::int as decided, count(*) filter (where seen = 'skipped')::int as skipped
    from (select v.run_id as "runId", v.rounds > 0 and v.wording_key <> v.before_key as again, ${SEEN(tx)} as seen from rule_verdicts v ${SEEN_FROM(tx)}
      where v.org_id = ${tx.orgId} and v.run_id = any(${uuidArray(runIds)}::uuid[])) v group by "runId"`
  return new Map(rows.map(({ runId, ...counts }) => [runId, counts]))
}

/** Rules of a run that agents work on, or whose words wait to be placed. */
export async function openVerdicts(tx: OrgTx, runId: string): Promise<{ open: number; toPlace: number }> {
  const [row] = await tx.named('specs.rule_verdicts.open')<{ open: number; toPlace: number }>`
    select count(*) filter (where state in ('check', 'rewrite'))::int as open, count(to_place)::int as "toPlace" from rule_verdicts where org_id = ${tx.orgId} and run_id = ${runId}`
  return row!
}

/** How many rules of each document of an area a run has still to check, or to write into it; of a run that is over nobody waits. By the document's proposal. */
export async function openRulesOf(tx: OrgTx, runId: string, areaId: string): Promise<Map<string, number>> {
  const rows = await tx.named('specs.rule_verdicts.open_of_area')<{ messageId: string; proposalId: string; rules: number }>`
    select d.message_id as "messageId", d.proposal_id as "proposalId", count(*)::int as rules
    from recovery_documents d join recovery_runs r on r.org_id = d.org_id and r.id = d.run_id and r.ended_at is null
    join rule_verdicts v on v.org_id = d.org_id and v.run_id = d.run_id and v.recovery_document_id = d.id
    where d.org_id = ${tx.orgId} and d.run_id = ${runId} and d.area_id = ${areaId} and d.document_id is null and (v.state in ('check', 'rewrite') or v.to_place = 'suggestion')
    group by d.id`
  return new Map(rows.map((r) => [`${r.messageId}:${r.proposalId}`, r.rules]))
}

/** The course of a rule as `@nexgile/spec-model/rule-verdicts` knows it. */
export const courseOf = (r: VerdictRow): RuleCourse => ({ step: r.state as RuleCourse['step'], reason: null, rounds: r.rounds, tries: r.tries, askedMore: r.askedMore })
export const withCourse = (r: VerdictRow, c: RuleCourse): VerdictRow => ({ ...r, state: c.step, reason: c.reason, rounds: c.rounds, tries: c.tries, askedMore: c.askedMore })

/** What agents read, or a person decided, of the rules of a project that have one of these wordings now or had it first: the last one first. */
export async function verdictsOfWordings(tx: OrgTx, projectId: string, keys: readonly string[]): Promise<VerdictRow[]> {
  if (keys.length === 0) return []
  // SHA-256 in hexadecimal digits; as a value, and not as a query, thousands of them are looked up at once
  const wanted = tx.fragment`any(${`{${[...new Set(keys)].join(',')}}`}::text[])`
  return tx.named('specs.rule_verdicts.of_wordings')<VerdictRow>`
    select ${COLUMNS(tx)} from rule_verdicts v where v.org_id = ${tx.orgId} and v.project_id = ${projectId} and (v.wording_key = ${wanted} or v.before_key = ${wanted}) and (v.checked_at is not null or v.state = 'decided')
    order by coalesce(v.decided_at, v.checked_at) desc, v.id desc`
}

// ---- agent jobs ----

export interface VerdictJobRow {
  id: string
  runId: string
  projectId: string
  agentJobId: string | null
  kind: 'check' | 'rewrite'
  verdictIds: string[]
  maxCostUsd: number
  costUsd: number | null
  answered: number
  error: string | null
  /** TIM-3: the model that was given to it; null: the default. */
  model: WorkModel | null
  createdAt: Date
  endedAt: Date | null
}

const JOB = (tx: OrgTx) => tx.fragment`
  id, run_id as "runId", project_id as "projectId", agent_job_id as "agentJobId", kind, verdict_ids::text[] as "verdictIds", max_cost_usd::float8 as "maxCostUsd", cost_usd::float8 as "costUsd", answered, error, model,
  created_at as "createdAt", ended_at as "endedAt"`

export async function insertVerdictJob(tx: OrgTx, job: Pick<VerdictJobRow, 'id' | 'runId' | 'projectId' | 'kind' | 'verdictIds' | 'maxCostUsd' | 'model'> & { agentJobId: string }, at: Date): Promise<void> {
  await tx.named('specs.rule_verdicts.job_insert')`
    insert into rule_verdict_jobs (id, org_id, project_id, run_id, agent_job_id, kind, verdict_ids, max_cost_usd, model, created_at)
    values (${job.id}, ${tx.orgId}, ${job.projectId}, ${job.runId}, ${job.agentJobId}, ${job.kind}, ${uuidArray(job.verdictIds)}::uuid[], ${job.maxCostUsd}, nullif((${{ v: job.model }}::jsonb) -> 'v', 'null'::jsonb), ${at})`
}

/** The work that this agent job is, while it is not over. */
export async function verdictJobOf(tx: OrgTx, agentJobId: string): Promise<VerdictJobRow | null> {
  const [row] = await tx.named('specs.rule_verdicts.job')<VerdictJobRow>`select ${JOB(tx)} from rule_verdict_jobs where org_id = ${tx.orgId} and agent_job_id = ${agentJobId} and ended_at is null`
  return row ?? null
}

/** The last agent job that wrote this rule again, or else read it. */
export async function agentJobOf(tx: OrgTx, runId: string, verdictId: string): Promise<string | null> {
  const [row] = await tx.named('specs.rule_verdicts.agent_job_of')<{ id: string }>`
    select agent_job_id as id from rule_verdict_jobs where org_id = ${tx.orgId} and run_id = ${runId} and ${verdictId}::uuid = any(verdict_ids) and agent_job_id is not null order by kind = 'rewrite' desc, created_at desc, id desc limit 1`
  return row?.id ?? null
}

/** The jobs of a run that are at work, and the last one that ended. */
export async function verdictJobs(tx: OrgTx, runId: string): Promise<{ running: VerdictJobRow[]; last: VerdictJobRow | null }> {
  const rows = await tx.named('specs.rule_verdicts.jobs')<VerdictJobRow>`
    (select ${JOB(tx)} from rule_verdict_jobs where org_id = ${tx.orgId} and run_id = ${runId} and ended_at is null)
    union all (select ${JOB(tx)} from rule_verdict_jobs where org_id = ${tx.orgId} and run_id = ${runId} and ended_at is not null order by ended_at desc, id desc limit 1)`
  return { running: rows.filter((r) => r.endedAt === null), last: rows.find((r) => r.endedAt !== null) ?? null }
}

export async function setAnswered(tx: OrgTx, id: string, answered: number): Promise<void> {
  await tx.named('specs.rule_verdicts.job_answered')`update rule_verdict_jobs set answered = ${answered} where org_id = ${tx.orgId} and id = ${id}`
}

export async function endVerdictJob(tx: OrgTx, id: string, end: { costUsd: number; error: string | null }, at: Date): Promise<void> {
  await tx.named('specs.rule_verdicts.job_end')`update rule_verdict_jobs set cost_usd = ${end.costUsd}, error = ${end.error}, ended_at = ${at} where org_id = ${tx.orgId} and id = ${id} and ended_at is null`
}

/** What the checks of a run cost until now, and how many rules they were about. */
export async function verdictCosts(tx: OrgTx, runId: string): Promise<{ jobs: number; rules: number; costUsd: number; /** How long the answers worked. */ ms: number; /** TIM-3: the same by the word of the models. */ words: Array<{ word: ModelWord | null; count: number; costUsd: number }> }> {
  const rows = await tx.named('specs.rule_verdicts.costs')<{ word: ModelWord | null; jobs: number; rules: number; costUsd: number; ms: number }>`
    select model ->> 'word' as word, count(*)::int as jobs, coalesce(sum(cardinality(verdict_ids)), 0)::int as rules, coalesce(sum(cost_usd), 0)::float8 as "costUsd",
      coalesce(sum(extract(epoch from ended_at - created_at) * 1000), 0)::float8 as ms from rule_verdict_jobs
    where org_id = ${tx.orgId} and run_id = ${runId} and ended_at is not null and answered > 0 group by 1`
  const sum = (of: (row: (typeof rows)[number]) => number) => rows.reduce((n, row) => n + of(row), 0)
  return { jobs: sum((r) => r.jobs), rules: sum((r) => r.rules), costUsd: sum((r) => r.costUsd), ms: sum((r) => r.ms), words: rows.map(({ word, rules, costUsd }) => ({ word, count: rules, costUsd })) }
}
