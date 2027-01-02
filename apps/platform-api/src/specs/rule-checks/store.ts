/**
 * RUL-3: the rows of the checks of single rules (migration 0233, docs/specs/rule-checks.md): one per rule and person,
 * with their newest answer, and every answer in `rule_check_answers`.
 *
 * What an answer says counts for the words it is about (`wording_key`), and for a correction also for the words it says
 * are right (`right_key`). Whether a rule still waits is asked of the rule as well: one that is confirmed in its present
 * words, or that left its document, waits for nobody (`LIVE`, `OPEN`). A rule that somebody confirmed waits for them again
 * while the agent proposes other words for it, because its code changed (RUL-7, `propose`): the answer they gave stays
 * theirs until they give another one.
 *
 * Locks go one way: the document's row, the rule's, its checks'.
 */
import type { OrgTx } from '@nexgile/db'
import type { RuleCheckCounts, RuleCheckState } from '@nexgile/platform-client'
import { momentOf } from '../../http/moments.ts'
import type { ProjectPerson } from '../authz.ts'
import { checkableRules, HOLDS, wordingKey } from '../rule-certainty.ts'

export type AnsweredState = Exclude<RuleCheckState, 'waiting'>

export interface CheckRow {
  id: string
  documentId: string
  ruleId: string
  expertId: string | null
  /** EAS-6: of an expert without an account, who answered in a table: by what the same one is known again, and who vouches for the answer here. */
  expertKey: string | null
  broughtBy: string | null
  expertName: string | null
  state: RuleCheckState
  needed: number
  wording: string
  wordingKey: string
  evidenceKey: string
  rightText: string | null
  rightKey: string | null
  codeWrong: boolean | null
  suggestionId: string | null
  suggestionStatus: 'pending' | 'accepted' | 'rejected' | 'outdated' | 'withdrawn' | null
  landedAt: Date | null
  openPointId: string | null
  openPoint: number | null
  /** Whether the open point still waits for a decision. */
  openPointWaits: boolean
  sentBy: string | null
  sentByName: string | null
  sentAt: Date
  passedBy: string | null
  passedByName: string | null
  answeredAt: Date | null
  /** RUL-7: what the agent says instead of the rule, while its suggestion is not decided; `text` null: the rule is gone. */
  proposal: { suggestionId: string; text: string | null; why: string } | null
}

/** Whether the agent proposes something else for the rule of a check (`c`), and nobody has decided yet. */
const PROPOSED = (tx: OrgTx) => tx.fragment`exists (select 1 from spec_suggestions p where p.org_id = c.org_id and p.id = c.proposal_id and p.status = 'pending')`
const COLUMNS = (tx: OrgTx) => tx.fragment`
  c.id, c.document_id as "documentId", c.rule_id as "ruleId", c.expert_user_id as "expertId", c.expert_key as "expertKey", c.brought_by as "broughtBy", coalesce(c.expert_name, left(ue.display_name, 200)) as "expertName", c.state, c.needed, c.wording,
  c.wording_key as "wordingKey", c.evidence_key as "evidenceKey", c.right_text as "rightText", c.right_key as "rightKey", c.code_wrong as "codeWrong",
  c.suggestion_id as "suggestionId", s.status as "suggestionStatus", c.landed_at as "landedAt", c.open_point_id as "openPointId", o.number as "openPoint",
  coalesce(o.state in ('proposed', 'open'), false) as "openPointWaits", c.sent_by as "sentBy", left(us.display_name, 200) as "sentByName", c.sent_at as "sentAt",
  c.passed_by as "passedBy", left(up.display_name, 200) as "passedByName", c.answered_at as "answeredAt",
  case when ${PROPOSED(tx)} then jsonb_build_object('suggestionId', c.proposal_id, 'text', c.proposal_text, 'why', coalesce(c.proposal_why, '')) end as proposal`
const JOINS = (tx: OrgTx) => tx.fragment`
  left join users ue on ue.id = c.expert_user_id left join users us on us.id = c.sent_by left join users up on up.id = c.passed_by
  left join spec_suggestions s on s.org_id = c.org_id and s.id = c.suggestion_id
  left join open_points o on o.org_id = c.org_id and o.id = c.open_point_id`
/** The rule (`r`) of a check (`c`) in the text of a live feature. A rule that became the title of a requirement with criteria is asked about no more: they say what holds. */
const LIVE = (tx: OrgTx) => tx.fragment`
  join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id and r.gone_at is null and ${HOLDS(tx, tx.fragment`r`)}
  join spec_documents d on d.org_id = c.org_id and d.id = c.document_id and d.deleted_at is null and d.retired_at is null and d.kind = 'feature'`
/** Whether anybody still has to say something about the rule. */
const OPEN = (tx: OrgTx) => tx.fragment`(r.confirmed_key is distinct from r.text_key)`
/** Whether the check waits for its person. */
export const WAITS = (tx: OrgTx) => tx.fragment`((c.state = 'waiting' and ${OPEN(tx)}) or ${PROPOSED(tx)})`
/** Whether its person has answered, and is not asked again. */
const ANSWERED = (tx: OrgTx) => tx.fragment`(c.state <> 'waiting' and not ${PROPOSED(tx)})`

const ids = (values: readonly string[]) => ({ v: [...new Set(values)] })

export async function checksById(tx: OrgTx, checkIds: readonly string[]): Promise<Map<string, CheckRow>> {
  if (checkIds.length === 0) return new Map()
  const rows = await tx.named('specs.rule_checks.by_id')<CheckRow>`
    select ${COLUMNS(tx)} from rule_checks c ${JOINS(tx)}
    where c.org_id = ${tx.orgId} and c.id = any(array(select value::uuid from jsonb_array_elements_text((${ids(checkIds)}::jsonb) -> 'v')))`
  return new Map(rows.map((r) => [r.id, r]))
}

/** Everybody who was asked about these rules, the first asked first. */
export async function checksOfRules(tx: OrgTx, ruleIds: readonly string[]): Promise<CheckRow[]> {
  if (ruleIds.length === 0) return []
  return tx.named('specs.rule_checks.of_rules')<CheckRow>`
    select ${COLUMNS(tx)} from rule_checks c ${JOINS(tx)}
    where c.org_id = ${tx.orgId} and c.rule_id = any(array(select value::uuid from jsonb_array_elements_text((${ids(ruleIds)}::jsonb) -> 'v')))
    order by c.created_at, c.id`
}

/** Locks the checks of a rule, in one order. */
export async function lockChecks(tx: OrgTx, ruleId: string): Promise<CheckRow[]> {
  await tx.named('specs.rule_checks.lock')`select 1 from rule_checks where org_id = ${tx.orgId} and rule_id = ${ruleId} order by id for no key update`
  return checksOfRules(tx, [ruleId])
}

export interface LockedRule {
  id: string
  documentId: string
  projectId: string
  ref: string | null
  text: string
  textKey: string
  gone: boolean
  confirmedKey: string | null
  confirmedBy: string | null
  /** EAS-6: whom `confirmedBy` vouches for: an expert without an account, by name. */
  confirmedExpert: string | null
  unconfirmedAt: Date | null
}

/** Locks these rules, in one order; who only names one, as a check that is sent does, does not wait. */
export async function lockRules(tx: OrgTx, ruleIds: readonly string[]): Promise<LockedRule[]> {
  return tx.named('specs.rule_checks.lock_rule')<LockedRule>`
    select id, document_id as "documentId", project_id as "projectId", ref, text, coalesce(text_key, '') as "textKey", gone_at is not null as gone, confirmed_key as "confirmedKey",
           confirmed_by as "confirmedBy", confirmed_expert as "confirmedExpert", unconfirmed_at as "unconfirmedAt"
    from feature_rules where org_id = ${tx.orgId} and id = any(array(select value::uuid from jsonb_array_elements_text((${ids(ruleIds)}::jsonb) -> 'v'))) order by id for no key update`
}

export const lockRule = async (tx: OrgTx, ruleId: string): Promise<LockedRule | null> => (await lockRules(tx, [ruleId]))[0] ?? null

// ── a person's queue ────────────────────────────────────────────────────────

/** What waits for a person in a project, in no order. */
export async function waitingFor(tx: OrgTx, projectId: string, userId: string): Promise<Array<{ id: string; documentId: string; position: number; ruleId: string }>> {
  return tx.named('specs.rule_checks.queue')<{ id: string; documentId: string; position: number; ruleId: string }>`
    select c.id, c.document_id as "documentId", r.position, r.id as "ruleId"
    from rule_checks c ${LIVE(tx)}
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.expert_user_id = ${userId} and ${WAITS(tx)}`
}

/** How many rules wait for a person in a project, and who sent the newest of them when; null when none waits. */
export async function queueOf(tx: OrgTx, projectId: string, userId: string): Promise<{ waiting: number; sentAt: Date; firstSentAt: Date; sentByName: string | null } | null> {
  const [row] = await tx.named('specs.rule_checks.queue_size')<{ waiting: number; sentAt: Date; firstSentAt: Date; sentByName: string | null }>`
    select count(*) over ()::int as waiting, c.sent_at as "sentAt", min(c.sent_at) over () as "firstSentAt", left(u.display_name, 200) as "sentByName"
    from rule_checks c ${LIVE(tx)} left join users u on u.id = c.sent_by
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.expert_user_id = ${userId} and ${WAITS(tx)}
    order by c.sent_at desc, c.id desc limit 1`
  return row ?? null
}

export async function countAnswered(tx: OrgTx, projectId: string, userId: string): Promise<number> {
  const [row] = await tx.named('specs.rule_checks.answered_count')<{ n: number }>`
    select count(*)::int as n from rule_checks c ${LIVE(tx)} where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.expert_user_id = ${userId} and ${ANSWERED(tx)}`
  return row?.n ?? 0
}

export async function answeredBy(tx: OrgTx, projectId: string, userId: string, after: { at: string; id: string } | null, limit: number): Promise<Array<{ id: string; at: string }>> {
  return tx.named('specs.rule_checks.answered')<{ id: string; at: string }>`
    select c.id, ${momentOf(tx, tx.fragment`c.answered_at`)} as at from rule_checks c ${LIVE(tx)}
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.expert_user_id = ${userId} and ${ANSWERED(tx)}
      and (${after === null} or (c.answered_at, c.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by c.answered_at desc, c.id desc limit ${limit}`
}

/** How many rules wait for each of these people, in every project of the organisation. */
export async function waitingCounts(tx: OrgTx, userIds: readonly string[]): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map()
  const rows = await tx.named('specs.rule_checks.waiting_counts')<{ id: string; n: number }>`
    select c.expert_user_id as id, count(*)::int as n from rule_checks c ${LIVE(tx)} join spec_projects p on p.org_id = c.org_id and p.id = c.project_id and p.archived_at is null
    where c.org_id = ${tx.orgId} and ${WAITS(tx)}
      and c.expert_user_id = any(array(select value::uuid from jsonb_array_elements_text((${ids(userIds)}::jsonb) -> 'v')))
    group by 1`
  return new Map(rows.map((r) => [r.id, r.n]))
}

/** One send or hand-over of an organisation at a time, so that nobody gets more than they may have. */
export async function lockSending(tx: OrgTx): Promise<void> {
  await tx.named('specs.rule_checks.sending')`select pg_advisory_xact_lock(hashtextextended(${`specs.rule_checks:${tx.orgId}`}, 0))`
}

// ── writing ─────────────────────────────────────────────────────────────────

export interface Asked {
  ruleId: string
  personId: string
  needed: number
  evidenceKey: string
}

/**
 * Asks people about rules, in the rules' present words. Who was asked before is asked again only when their answer is
 * about other words, or when the rule's confirmation was taken back since; else nothing is written. Answers the pairs
 * that wait now and did not before.
 */
export async function ask(tx: OrgTx, asked: readonly Asked[], by: { sentBy: string; passedBy?: string | undefined }, now: Date): Promise<Array<{ ruleId: string; personId: string }>> {
  const out: Array<{ ruleId: string; personId: string }> = []
  await tx.named('specs.rule_checks.lock_asked')`
    select 1 from rule_checks where org_id = ${tx.orgId} and rule_id = any(array(select value::uuid from jsonb_array_elements_text((${ids(asked.map((a) => a.ruleId))}::jsonb) -> 'v'))) order by id for no key update`
  for (let i = 0; i < asked.length; i += WRITE_BATCH) {
    const rows = asked.slice(i, i + WRITE_BATCH).map((a) => ({ id: Bun.randomUUIDv7(), rule_id: a.ruleId, person_id: a.personId, needed: a.needed, evidence_key: a.evidenceKey }))
    const written = await tx.named('specs.rule_checks.ask')<{ ruleId: string; personId: string }>`
      insert into rule_checks as c (id, org_id, project_id, document_id, rule_id, expert_user_id, state, needed, wording, wording_key, evidence_key, sent_by, sent_at, passed_by, created_at, updated_at)
      select a.id, r.org_id, r.project_id, r.document_id, r.id, a.person_id, 'waiting', a.needed, r.text, r.text_key, a.evidence_key, ${by.sentBy}::uuid, ${now}, ${by.passedBy ?? null}::uuid, ${now}, ${now}
      from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as a(id uuid, rule_id uuid, person_id uuid, needed smallint, evidence_key text)
      join feature_rules r on r.org_id = ${tx.orgId} and r.id = a.rule_id
      order by a.rule_id, a.person_id
      on conflict (org_id, rule_id, expert_user_id) where expert_user_id is not null do update set
        state = 'waiting', answered_at = null, right_text = null, right_key = null, code_wrong = null, suggestion_id = null, landed_at = null, open_point_id = null, reminders = 0,
        needed = excluded.needed, wording = excluded.wording, wording_key = excluded.wording_key, evidence_key = excluded.evidence_key, sent_by = excluded.sent_by, sent_at = excluded.sent_at,
        passed_by = excluded.passed_by, updated_at = excluded.updated_at
      where c.state <> 'waiting' and (
        (c.wording_key <> excluded.wording_key and c.right_key is distinct from excluded.wording_key)
        or (c.state = 'confirmed' and c.answered_at < (select r.unconfirmed_at from feature_rules r where r.org_id = c.org_id and r.id = c.rule_id)))
      returning c.rule_id as "ruleId", c.expert_user_id as "personId"`
    out.push(...written)
  }
  return out
}
const WRITE_BATCH = 2_000

/** EAS-6: the check of a rule that an expert without an account has, new or there already; `by` vouches for what they say from now on. */
export async function askOutside(tx: OrgTx, ruleId: string, expert: { key: string; name: string }, by: string, needed: number, evidenceKey: string, now: Date): Promise<string> {
  const [row] = await tx.named('specs.rule_checks.ask_outside')<{ id: string }>`
    insert into rule_checks as c (id, org_id, project_id, document_id, rule_id, expert_name, expert_key, brought_by, state, needed, wording, wording_key, evidence_key, sent_by, sent_at, created_at, updated_at)
    select ${Bun.randomUUIDv7()}, r.org_id, r.project_id, r.document_id, r.id, ${expert.name}, ${expert.key}, ${by}, 'waiting', ${needed}, r.text, r.text_key, ${evidenceKey}, ${by}, ${now}, ${now}, ${now}
    from feature_rules r where r.org_id = ${tx.orgId} and r.id = ${ruleId}
    on conflict (org_id, rule_id, expert_key) where expert_key is not null do update set expert_name = excluded.expert_name, brought_by = excluded.brought_by, updated_at = excluded.updated_at
    returning c.id`
  return row!.id
}

/** How many people must confirm these rules: everybody's check of a rule says the same. */
export async function setNeeded(tx: OrgTx, ruleIds: readonly string[], needed: number, now: Date): Promise<void> {
  await tx.named('specs.rule_checks.needed')`
    update rule_checks set needed = ${needed}, updated_at = ${now}
    where org_id = ${tx.orgId} and needed < ${needed} and rule_id = any(array(select value::uuid from jsonb_array_elements_text((${ids(ruleIds)}::jsonb) -> 'v')))`
}

export interface NewAnswer {
  state: AnsweredState
  wording: string
  wordingKey: string
  evidenceKey: string
  rightText: string | null
  rightKey: string | null
  codeWrong: boolean | null
  suggestionId: string | null
}

/** Keeps an answer: a line of the history, and the check says it now. */
export async function writeAnswer(tx: OrgTx, check: { id: string; projectId: string }, userId: string, a: NewAnswer, now: Date): Promise<void> {
  await tx.named('specs.rule_checks.answer_kept')`
    insert into rule_check_answers (id, org_id, project_id, check_id, state, wording, right_text, code_wrong, answered_by, answered_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${check.projectId}, ${check.id}, ${a.state}, ${a.wording}, ${a.rightText}, ${a.codeWrong}, ${userId}, ${now})`
  await tx.named('specs.rule_checks.answer')`
    update rule_checks set state = ${a.state}, answered_at = ${now}, wording = ${a.wording}, wording_key = ${a.wordingKey}, evidence_key = ${a.evidenceKey}, right_text = ${a.rightText}, right_key = ${a.rightKey},
      code_wrong = ${a.codeWrong}, suggestion_id = ${a.suggestionId}::uuid, landed_at = null, open_point_id = null, proposal_id = null, proposal_text = null, proposal_why = null, updated_at = ${now}
    where org_id = ${tx.orgId} and id = ${check.id}`
}

/** Words the agent proposes for a rule that a person said is right (RUL-7). */
export interface NewProposal {
  ruleId: string
  personId: string
  suggestionId: string
  /** Null: the rule is gone. */
  text: string | null
  why: string
}

/**
 * Puts proposals into the queues of the people who confirmed the rules: into the check they have, whatever they said, or
 * into a new one that waits for as long as the proposal does. A newer proposal takes the place of an older one.
 */
export async function propose(tx: OrgTx, proposals: readonly NewProposal[], sentBy: string | null, now: Date): Promise<Array<{ ruleId: string; personId: string }>> {
  if (proposals.length === 0) return []
  const rows = proposals.map((p) => ({ id: Bun.randomUUIDv7(), rule_id: p.ruleId, person_id: p.personId, proposal_id: p.suggestionId, text: p.text, why: p.why, no_evidence: '0'.repeat(32) }))
  return tx.named('specs.rule_checks.propose')<{ ruleId: string; personId: string }>`
    insert into rule_checks as c (id, org_id, project_id, document_id, rule_id, expert_user_id, state, wording, wording_key, evidence_key, sent_by, sent_at, proposal_id, proposal_text, proposal_why, created_at, updated_at)
    select a.id, r.org_id, r.project_id, r.document_id, r.id, a.person_id, 'waiting', r.text, r.text_key, a.no_evidence, ${sentBy}::uuid, ${now}, a.proposal_id, a.text, a.why, ${now}, ${now}
    from jsonb_to_recordset((${{ rows }}::jsonb) -> 'rows') as a(id uuid, rule_id uuid, person_id uuid, proposal_id uuid, text text, why text, no_evidence text)
      join feature_rules r on r.org_id = ${tx.orgId} and r.id = a.rule_id and r.gone_at is null
      join spec_suggestions s on s.org_id = r.org_id and s.id = a.proposal_id and s.status = 'pending'
    order by a.rule_id, a.person_id
    on conflict (org_id, rule_id, expert_user_id) where expert_user_id is not null do update set
      proposal_id = excluded.proposal_id, proposal_text = excluded.proposal_text, proposal_why = excluded.proposal_why, updated_at = excluded.updated_at
    returning c.rule_id as "ruleId", c.expert_user_id as "personId"`
}

/** Who said that the present words of these rules are right: in an answer, or in the list of the rules. */
export async function confirmersOf(tx: OrgTx, ruleIds: readonly string[]): Promise<Array<{ ruleId: string; personId: string; name: string | null; at: Date }>> {
  if (ruleIds.length === 0) return []
  return tx.named('specs.rule_checks.confirmers')<{ ruleId: string; personId: string; name: string | null; at: Date }>`
    select x.rule_id as "ruleId", x.person_id as "personId", left(u.display_name, 200) as name, max(x.at) as at from (
      select r.id as rule_id, r.confirmed_by as person_id, r.confirmed_at as at from feature_rules r
        where r.org_id = ${tx.orgId} and r.confirmed_key = r.text_key and r.id = any(array(select value::uuid from jsonb_array_elements_text((${ids(ruleIds)}::jsonb) -> 'v')))
      union all
      select r.id, c.expert_user_id, c.answered_at from rule_checks c join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id
        where c.org_id = ${tx.orgId} and ((c.state = 'confirmed' and c.wording_key = r.text_key) or (c.state = 'corrected' and c.right_key = r.text_key))
          and r.id = any(array(select value::uuid from jsonb_array_elements_text((${ids(ruleIds)}::jsonb) -> 'v')))
    ) x join users u on u.id = x.person_id where x.at is not null
    group by 1, 2, 3 order by 1, 4, 2`
}

/** A person confirmed a rule where its rules are listed (RUL-2): what waited for them about it is answered. */
export async function answerByConfirming(tx: OrgTx, ruleId: string, userId: string, now: Date): Promise<void> {
  await tx.named('specs.rule_checks.answer_by_confirming')`
    with done as (
      update rule_checks c set state = 'confirmed', answered_at = ${now}, wording = r.text, wording_key = r.text_key, updated_at = ${now}
      from feature_rules r
      where c.org_id = ${tx.orgId} and c.rule_id = ${ruleId} and c.expert_user_id = ${userId} and c.state = 'waiting' and r.org_id = c.org_id and r.id = c.rule_id
      returning c.id, c.project_id, c.wording
    )
    insert into rule_check_answers (id, org_id, project_id, check_id, state, wording, answered_by, answered_at)
    select ${Bun.randomUUIDv7()}, ${tx.orgId}, done.project_id, done.id, 'confirmed', done.wording, ${userId}, ${now} from done`
}

/** Waiting checks of a project: a person's (`null`: of accounts that are gone), of one feature or all, or the ones named. */
export type Waiting = { from: string | null; documentId: string | null } | { checkIds: readonly string[] }

/**
 * Takes waiting rules back from whom they wait for: the check goes, or says again what the person answered before it
 * waited once more. Answers the rules, with how many people have to confirm each.
 */
export async function release(tx: OrgTx, projectId: string, which: Waiting, now: Date): Promise<Array<{ ruleId: string; needed: number }>> {
  const whose =
    'checkIds' in which
      ? tx.fragment`c.id = any(array(select value::uuid from jsonb_array_elements_text((${ids(which.checkIds)}::jsonb) -> 'v')))`
      : tx.fragment`c.expert_user_id is not distinct from ${which.from}::uuid and c.expert_key is null and (${which.documentId}::uuid is null or c.document_id = ${which.documentId}::uuid)`
  const rows = await tx.named('specs.rule_checks.release')<{ id: string; ruleId: string; needed: number; answered: boolean }>`
    select c.id, c.rule_id as "ruleId", c.needed, exists (select 1 from rule_check_answers a where a.org_id = c.org_id and a.check_id = c.id) as answered
    from rule_checks c ${LIVE(tx)}
    where c.org_id = ${tx.orgId} and c.project_id = ${projectId} and c.state = 'waiting' and ${OPEN(tx)} and ${whose}
    order by c.id for update of c`
  const again = rows.filter((r) => r.answered).map((r) => r.id)
  const never = rows.filter((r) => !r.answered).map((r) => r.id)
  if (never.length > 0) {
    await tx.named('specs.rule_checks.release_never')`
      delete from rule_checks where org_id = ${tx.orgId} and id = any(array(select value::uuid from jsonb_array_elements_text((${ids(never)}::jsonb) -> 'v')))`
  }
  for (const id of again) {
    const [last] = await tx.named('specs.rule_checks.last_answer')<{ state: AnsweredState; wording: string; right: string | null; codeWrong: boolean | null; at: Date }>`
      select state, wording, right_text as "right", code_wrong as "codeWrong", answered_at as at from rule_check_answers where org_id = ${tx.orgId} and check_id = ${id} order by answered_at desc, id desc limit 1`
    await tx.named('specs.rule_checks.answer_again')`
      update rule_checks set state = ${last!.state}, answered_at = ${last!.at}, wording = ${last!.wording}, wording_key = ${wordingKey(last!.wording)}, right_text = ${last!.right}, right_key = ${last!.right === null ? null : wordingKey(last!.right)},
        code_wrong = ${last!.codeWrong}, passed_by = null, updated_at = ${now}
      where org_id = ${tx.orgId} and id = ${id}`
  }
  return rows
}

/** What waits for somebody waits for `to` from now on: the rules that moved, and how many of them `to` did not have. */
export async function handOn(tx: OrgTx, projectId: string, which: Waiting, to: string, by: string, now: Date): Promise<{ rules: number; written: number }> {
  const taken = await release(tx, projectId, which, now)
  if (taken.length === 0) return { rules: 0, written: 0 }
  const evidence = new Map((await checkableRules(tx, projectId)).map((r) => [r.id, r.evidenceKey]))
  const asked = taken.flatMap(({ ruleId, needed }) => (evidence.has(ruleId) ? [{ ruleId, personId: to, needed, evidenceKey: evidence.get(ruleId)! }] : []))
  return { rules: taken.length, written: (await ask(tx, asked, { sentBy: by }, now)).length }
}

export interface AnswerRow {
  checkId: string
  state: AnsweredState
  wording: string
  right: string | null
  codeWrong: boolean | null
  at: Date
}

/** The newest answers of each check, the newest first. */
export async function answersOf(tx: OrgTx, checkIds: readonly string[], each: number): Promise<Map<string, AnswerRow[]>> {
  const out = new Map<string, AnswerRow[]>()
  if (checkIds.length === 0) return out
  const rows = await tx.named('specs.rule_checks.answers')<AnswerRow>`
    select n.check_id as "checkId", n.state, n.wording, n.right_text as "right", n.code_wrong as "codeWrong", n.answered_at as at
    from (select a.*, row_number() over (partition by a.check_id order by a.answered_at desc, a.id desc) as nth from rule_check_answers a
          where a.org_id = ${tx.orgId} and a.check_id = any(array(select value::uuid from jsonb_array_elements_text((${ids(checkIds)}::jsonb) -> 'v')))) n
    where n.nth <= ${each} order by n.check_id, n.nth`
  for (const r of rows) out.set(r.checkId, [...(out.get(r.checkId) ?? []), r])
  return out
}

// ── people ──────────────────────────────────────────────────────────────────

/** Whether a person can be asked about rules: who may suggest in the project's documents. */
export const mayAnswer = (person: ProjectPerson | undefined): person is ProjectPerson => person?.actions.has('document.suggest') ?? false

export const noCounts = (): RuleCheckCounts => ({ waiting: 0, confirmed: 0, corrected: 0, rejected: 0, unknown: 0, not_mine: 0 })
