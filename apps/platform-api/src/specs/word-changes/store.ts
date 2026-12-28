/**
 * OLD-6: the rows of `word_changes`, `word_change_texts` and `word_change_jobs` (migration word_changes). Whoever changes a change of words
 * or something below it holds the row of the change.
 */
import type { OrgTx } from '@nexgile/db'
import {
  WORD_CHANGE_LIMITS,
  type ChangedWord,
  type WordChange,
  type WordChangeCounts,
  type WordChangePause,
  type WordChangeState,
  type WordChangeWay,
  type WordTextKind,
  type WordTextReason,
  type WordTextShow,
  type WordTextState,
} from '@nexgile/platform-client'
import { uuidArray } from '../work-items/rules.ts'
import type { SavedLine } from './document.ts'

/** What an agent does with a text: reads its sentence, writes it again, or reads the new words beside the code. */
export type WordStep = 'read' | 'write' | 'check'

export interface ChangeRow {
  id: string
  projectId: string
  way: WordChangeWay
  words: ChangedWord[]
  writing: string
  grammar: boolean
  keep: boolean
  state: WordChangeState
  /** Which texts are being written while it is `putting`. */
  putting: WordTextKind | null
  pause: WordChangePause | null
  error: string | null
  failures: number
  budgetUsd: number | null
  spentUsd: number
  terms: WordChange['terms']
  termsBefore: SavedTerm[] | null
  startedBy: string | null
  createdBy: string | null
  putBy: string | null
  putAt: Date | null
  backBy: string | null
  backAt: Date | null
  createdAt: Date
  updatedAt: Date
}

/** A term of the project's list as it was before; `before` null: there was none. */
export interface SavedTerm {
  id: string
  /** The revision that the change gave it: a term that somebody saved since stays as it is. */
  revision: number
  before: Record<string, unknown> | null
}

export interface TextRow {
  id: string
  changeId: string
  projectId: string
  place: number
  isTrial: boolean
  kind: WordTextKind
  documentId: string | null
  ruleId: string | null
  caseId: string | null
  /** The document's or the test case's title. */
  title: string
  ref: string | null
  /** Of a rule the heading above it; of a name the heading it is, null for the title of the document. */
  heading: string | null
  isConfirmed: boolean
  sameMeaning: boolean
  before: string
  beforeKey: string
  after: string | null
  afterKey: string | null
  madeBy: 'words' | 'agent' | 'person' | null
  state: WordTextState
  step: WordStep | null
  reason: WordTextReason | null
  why: string | null
  tries: number
  parts: SavedLine | null
  suggestionId: string | null
}

export interface JobRow {
  id: string
  changeId: string
  agentJobId: string | null
  step: WordStep
  textIds: string[]
  tokens: number
  maxCostUsd: number
  costUsd: number | null
  answered: number
  endedAt: Date | null
}

// ---- changes ----

const CHANGE = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", way, words, writing, grammar, keep, state, putting, pause, error, failures, budget_usd::float8 as "budgetUsd", spent_usd::float8 as "spentUsd", terms, terms_before as "termsBefore",
  started_by as "startedBy", created_by as "createdBy", put_by as "putBy", put_at as "putAt", back_by as "backBy", back_at as "backAt", created_at as "createdAt", updated_at as "updatedAt"`

/** False: another change of the project is under way. */
export async function insertChange(tx: OrgTx, c: Pick<ChangeRow, 'id' | 'projectId' | 'way' | 'words' | 'writing' | 'grammar' | 'keep' | 'terms'> & { createdBy: string; at: Date }): Promise<boolean> {
  const rows = await tx.named('specs.word_changes.insert')<{ id: string }>`
    insert into word_changes (id, org_id, project_id, way, words, writing, grammar, keep, state, terms, created_by, started_by, created_at, updated_at)
    values (${c.id}, ${tx.orgId}, ${c.projectId}, ${c.way}, (${{ v: c.words }}::jsonb) -> 'v', ${c.writing}, ${c.grammar}, ${c.keep}, 'trial', ${c.terms}, ${c.createdBy}, ${c.createdBy}, ${c.at}, ${c.at})
    on conflict (org_id, project_id) where state in ('trial', 'making', 'ready', 'putting', 'going_back') do nothing returning id`
  return rows.length > 0
}

export async function listChanges(tx: OrgTx, projectId: string): Promise<ChangeRow[]> {
  return tx.named('specs.word_changes.list')<ChangeRow>`
    select ${CHANGE(tx)} from word_changes where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at desc, id desc limit ${WORD_CHANGE_LIMITS.changes}`
}

/** A change by its id; `projectId` absent: of any project (a job). */
export async function readChange(tx: OrgTx, id: string, opts: { projectId?: string; lock?: boolean } = {}): Promise<ChangeRow | null> {
  const [row] = await tx.named('specs.word_changes.read')<ChangeRow>`
    select ${CHANGE(tx)} from word_changes where org_id = ${tx.orgId} and id = ${id} and (${opts.projectId ?? null}::uuid is null or project_id = ${opts.projectId ?? null}::uuid)
    ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** The change of a project that is under way, but for this one. */
export async function otherUnderWay(tx: OrgTx, projectId: string, id: string | null): Promise<string | null> {
  const [row] = await tx.named('specs.word_changes.under_way')<{ id: string }>`
    select id from word_changes where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('trial', 'making', 'ready', 'putting', 'going_back') and id is distinct from ${id}::uuid`
  return row?.id ?? null
}

export async function writeChange(tx: OrgTx, c: ChangeRow, at: Date): Promise<void> {
  await tx.named('specs.word_changes.update')`
    update word_changes set state = ${c.state}, putting = ${c.putting}, pause = ${c.pause}, error = ${c.error}, failures = ${c.failures}, budget_usd = ${c.budgetUsd}, spent_usd = ${c.spentUsd}, terms = ${c.terms},
      terms_before = (${{ v: c.termsBefore }}::jsonb) -> 'v', started_by = ${c.startedBy}::uuid, put_by = ${c.putBy}::uuid, put_at = ${c.putAt}, back_by = ${c.backBy}::uuid, back_at = ${c.backAt}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${c.id}`
}

/** Makes room for one more: the oldest that are over go. */
export async function forgetOldChanges(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.word_changes.forget')`
    delete from word_changes where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('done', 'back', 'stopped') and id in (
      select id from word_changes where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at desc, id desc offset ${WORD_CHANGE_LIMITS.changes - 1})`
}

// ---- texts ----

const TEXT = (tx: OrgTx) => tx.fragment`
  t.id, t.change_id as "changeId", t.project_id as "projectId", t.place, t.is_trial as "isTrial", t.kind, t.document_id as "documentId", t.rule_id as "ruleId", t.case_id as "caseId", t.title, t.ref, t.heading,
  t.is_confirmed as "isConfirmed", t.same_meaning as "sameMeaning", t.before_text as before, t.before_key as "beforeKey", t.after_text as after, t.after_key as "afterKey", t.made_by as "madeBy", t.state, t.step, t.reason, t.why,
  t.tries, t.parts, t.suggestion_id as "suggestionId"`

/** Rows written at once: a change can have thousands. */
const AT_ONCE = 500

export async function insertTexts(tx: OrgTx, change: Pick<ChangeRow, 'id' | 'projectId'>, texts: readonly Omit<TextRow, 'changeId' | 'projectId'>[], at: Date): Promise<void> {
  for (let i = 0; i < texts.length; i += AT_ONCE) {
    await tx.named('specs.word_changes.texts_insert')`
      insert into word_change_texts (id, org_id, project_id, change_id, place, is_trial, kind, document_id, rule_id, case_id, title, ref, heading, is_confirmed, same_meaning, before_text, before_key, after_text, after_key,
        made_by, state, step, reason, why, tries, created_at, updated_at)
      select w.id, ${tx.orgId}, ${change.projectId}, ${change.id}, w.place, w."isTrial", w.kind, w."documentId", w."ruleId", w."caseId", w.title, w.ref, w.heading, w."isConfirmed", w."sameMeaning", w.before, w."beforeKey",
        w.after, w."afterKey", w."madeBy", w.state, w.step, w.reason, w.why, w.tries, ${at}, ${at}
      from jsonb_to_recordset((${{ v: texts.slice(i, i + AT_ONCE) }}::jsonb) -> 'v') as w(id uuid, place int, "isTrial" boolean, kind text, "documentId" uuid, "ruleId" uuid, "caseId" uuid, title text, ref text, heading text,
        "isConfirmed" boolean, "sameMeaning" boolean, before text, "beforeKey" text, after text, "afterKey" text, "madeBy" text, state text, step text, reason text, why text, tries int)`
  }
}

/** What changes of a text after it was made; its words before never do. */
export async function writeTexts(tx: OrgTx, texts: readonly TextRow[], at: Date): Promise<void> {
  for (let i = 0; i < texts.length; i += AT_ONCE) {
    await tx.named('specs.word_changes.texts_update')`
      update word_change_texts t set after_text = w.after, after_key = w."afterKey", made_by = w."madeBy", state = w.state, step = w.step, reason = w.reason, why = w.why, tries = w.tries, same_meaning = w."sameMeaning",
        is_confirmed = w."isConfirmed", parts = nullif(w.parts, 'null'::jsonb), suggestion_id = w."suggestionId", updated_at = ${at}
      from jsonb_to_recordset((${{ v: texts.slice(i, i + AT_ONCE) }}::jsonb) -> 'v') as w(id uuid, after text, "afterKey" text, "madeBy" text, state text, step text, reason text, why text, tries int, "sameMeaning" boolean,
        "isConfirmed" boolean, parts jsonb, "suggestionId" uuid)
      where t.org_id = ${tx.orgId} and t.id = w.id`
  }
}

export async function textsByIds(tx: OrgTx, changeId: string, ids: readonly string[]): Promise<TextRow[]> {
  if (ids.length === 0) return []
  return tx.named('specs.word_changes.texts_by_ids')<TextRow>`select ${TEXT(tx)} from word_change_texts t where t.org_id = ${tx.orgId} and t.change_id = ${changeId} and t.id = any(${uuidArray(ids)}::uuid[]) order by t.place`
}

/** Texts that wait for an agent and that no job at work has, those asked for the first time first. */
export async function nextTexts(tx: OrgTx, changeId: string, o: { step: WordStep; trial: boolean; limit: number }): Promise<TextRow[]> {
  return tx.named('specs.word_changes.texts_next')<TextRow>`
    select ${TEXT(tx)} from word_change_texts t
    where t.org_id = ${tx.orgId} and t.change_id = ${changeId} and t.state = 'waiting' and t.step = ${o.step} and (not ${o.trial}::boolean or t.is_trial)
      and not exists (select 1 from word_change_jobs j where j.org_id = t.org_id and j.change_id = t.change_id and j.ended_at is null and t.id = any(j.text_ids))
    order by t.tries, t.place limit ${o.limit}`
}

/** The texts of one kind that can be written now, all of the document (or the test case) that comes first. */
export async function nextToWrite(tx: OrgTx, changeId: string, o: { kind: WordTextKind; states: readonly WordTextState[] }): Promise<TextRow[]> {
  const states = `{${o.states.join(',')}}`
  return tx.named('specs.word_changes.texts_to_write')<TextRow>`
    with first as (
      select document_id, case_id from word_change_texts where org_id = ${tx.orgId} and change_id = ${changeId} and kind = ${o.kind} and state = any(${states}::text[]) order by place limit 1)
    select ${TEXT(tx)} from word_change_texts t, first f
    where t.org_id = ${tx.orgId} and t.change_id = ${changeId} and t.kind = ${o.kind} and t.state = any(${states}::text[]) and t.document_id is not distinct from f.document_id and t.case_id is not distinct from f.case_id
    order by t.place`
}

/** Texts that could not be written before, because something was in the way: they are tried once more. */
export async function tryAgain(tx: OrgTx, changeId: string, kind: WordTextKind, at: Date): Promise<void> {
  await tx.named('specs.word_changes.texts_again')`
    update word_change_texts set state = 'made', reason = null, updated_at = ${at}
    where org_id = ${tx.orgId} and change_id = ${changeId} and kind = ${kind} and state = 'person' and reason in ('approved', 'in_the_way', 'no_right') and after_text is not null`
}

/** Suggestions that somebody decided since: an accepted one is in the document, a rejected one leaves the rule as it is. */
export async function settleProposed(tx: OrgTx, changeId: string, at: Date): Promise<void> {
  await tx.named('specs.word_changes.settle')`
    update word_change_texts t set state = case when d.status = 'accepted' then 'changed' else 'left' end, updated_at = ${at}
    from (select p.id, s.status from word_change_texts p left join spec_suggestions s on s.org_id = p.org_id and s.id = p.suggestion_id
      where p.org_id = ${tx.orgId} and p.change_id = ${changeId} and p.state = 'proposed') d
    where t.org_id = ${tx.orgId} and t.id = d.id and d.status is distinct from 'pending'`
}

export interface CountedTexts {
  changeId: string
  kind: WordTextKind
  isTrial: boolean
  state: WordTextState
  reason: WordTextReason | null
  madeBy: TextRow['madeBy']
  step: WordStep | null
  n: number
  chars: number
}

export async function countTexts(tx: OrgTx, changeIds: readonly string[]): Promise<CountedTexts[]> {
  if (changeIds.length === 0) return []
  return tx.named('specs.word_changes.texts_count')<CountedTexts>`
    select change_id as "changeId", kind, is_trial as "isTrial", state, reason, made_by as "madeBy", step, count(*)::int as n, coalesce(sum(char_length(before_text)), 0)::int as chars
    from word_change_texts where org_id = ${tx.orgId} and change_id = any(${uuidArray(changeIds)}::uuid[]) group by 1, 2, 3, 4, 5, 6, 7`
}

export function countsOf(rows: readonly Pick<CountedTexts, 'state' | 'n'>[]): WordChangeCounts {
  const out: WordChangeCounts = { all: 0, waiting: 0, made: 0, person: 0, proposed: 0, changed: 0, left: 0, back: 0, kept: 0 }
  for (const { state, n } of rows) {
    out[state] += n
    out.all += n
  }
  return out
}

/** One more than a page, and how many there are in all. */
export async function pageTexts(tx: OrgTx, changeId: string, o: { kind: WordTextKind | null; show: WordTextShow; after: number }): Promise<{ texts: TextRow[]; total: number }> {
  const where = tx.fragment`t.org_id = ${tx.orgId} and t.change_id = ${changeId} and (${o.kind}::text is null or t.kind = ${o.kind}::text) and case ${o.show}::text
    when 'agent' then t.made_by = 'agent' when 'person' then t.state = 'person' when 'proposed' then t.state = 'proposed' when 'trial' then t.is_trial when 'kept' then t.state = 'kept' else true end`
  const texts = await tx.named('specs.word_changes.texts_page')<TextRow>`select ${TEXT(tx)} from word_change_texts t where ${where} and t.place > ${o.after} order by t.place limit ${WORD_CHANGE_LIMITS.page + 1}`
  const [all] = await tx.named('specs.word_changes.texts_total')<{ n: number }>`select count(*)::int as n from word_change_texts t where ${where}`
  return { texts, total: all?.n ?? 0 }
}

// ---- jobs ----

const JOB = (tx: OrgTx) => tx.fragment`
  id, change_id as "changeId", agent_job_id as "agentJobId", step, text_ids as "textIds", tokens, max_cost_usd::float8 as "maxCostUsd", cost_usd::float8 as "costUsd", answered, ended_at as "endedAt"`

export async function insertJob(tx: OrgTx, change: Pick<ChangeRow, 'id' | 'projectId'>, j: Pick<JobRow, 'id' | 'agentJobId' | 'step' | 'textIds' | 'tokens' | 'maxCostUsd'>, at: Date): Promise<void> {
  await tx.named('specs.word_changes.job_insert')`
    insert into word_change_jobs (id, org_id, project_id, change_id, agent_job_id, step, text_ids, tokens, max_cost_usd, created_at)
    values (${j.id}, ${tx.orgId}, ${change.projectId}, ${change.id}, ${j.agentJobId}::uuid, ${j.step}, ${uuidArray(j.textIds)}::uuid[], ${j.tokens}, ${j.maxCostUsd}, ${at})`
}

export async function runningJobs(tx: OrgTx, changeId: string): Promise<JobRow[]> {
  return tx.named('specs.word_changes.jobs_running')<JobRow>`select ${JOB(tx)} from word_change_jobs where org_id = ${tx.orgId} and change_id = ${changeId} and ended_at is null order by id`
}

/** The job of a change that an agent job is; one that ended is none any more. */
export async function jobOf(tx: OrgTx, agentJobId: string): Promise<JobRow | null> {
  const [row] = await tx.named('specs.word_changes.job_of')<JobRow>`select ${JOB(tx)} from word_change_jobs where org_id = ${tx.orgId} and agent_job_id = ${agentJobId} and ended_at is null`
  return row ?? null
}

export async function setAsked(tx: OrgTx, id: string, tokens: number): Promise<void> {
  await tx.named('specs.word_changes.job_asked')`update word_change_jobs set tokens = ${tokens} where org_id = ${tx.orgId} and id = ${id}`
}

export async function setAnswered(tx: OrgTx, id: string, answered: number): Promise<void> {
  await tx.named('specs.word_changes.job_answered')`update word_change_jobs set answered = ${answered} where org_id = ${tx.orgId} and id = ${id}`
}

export async function endJob(tx: OrgTx, id: string, end: { costUsd: number; error: string | null }, at: Date): Promise<void> {
  await tx.named('specs.word_changes.job_end')`update word_change_jobs set cost_usd = ${end.costUsd}, error = ${end.error}, ended_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

/** What the jobs that ended with an answer needed and cost. */
export async function jobCosts(tx: OrgTx, changeId: string): Promise<Array<{ step: WordStep; texts: number; tokens: number; costUsd: number }>> {
  return tx.named('specs.word_changes.job_costs')<{ step: WordStep; texts: number; tokens: number; costUsd: number }>`
    select step, cardinality(text_ids) as texts, tokens, cost_usd::float8 as "costUsd" from word_change_jobs where org_id = ${tx.orgId} and change_id = ${changeId} and ended_at is not null and answered > 0 and cost_usd > 0
    order by ended_at desc limit 200`
}
