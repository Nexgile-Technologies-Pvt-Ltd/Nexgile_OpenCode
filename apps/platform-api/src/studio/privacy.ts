/**
 * What a person's own export has of Studio (OPS-07; docs/privacy/data-inventory.md): the list of the versions that they made,
 * `studio-versions.json`: when, in which project, and the sentence they wrote; and what they decided about the entries of business maps,
 * `studio-decisions.json` (ONT-6); and in which settled cases they said who was right, `studio-test-decisions.json` (EVL-4), without the
 * cases; which tests of real cases they took over or declined, `studio-case-tests.json` (QUA-3); what they did with releases, `studio-releases.json` (STU-8); and what they put in the app store or decided about it,
 * `studio-store.json` (#1775); what they allowed, sent, took back or reported of projects for other organisations, `studio-given.json` (LIB-4); and the versions of shared texts and skills that they wrote, approved or refused, `studio-texts.json` (#1771), each with their words about it; and
 * the versions of decision tables in the library that they wrote, approved or refused, `studio-decision-tables.json` (FLW-4), without the tables;
 * the designs for emails that they took into use, and the pages before ours that they allowed, `studio-mail-designs.json` (STP-3), without the designs;
 * the versions of judges that they wrote or decided about and the answers that they marked for one, `studio-judges.json` (QUA-1, EVA-5); for which cases of a step they said
 * which class is right, `studio-class-cases.json` (FLW-6), without the cases; what they did with the content rules of the organisation, `studio-content-rules.json` (SAF-1), without the rules, and which examples for them they wrote (SAF-2), without the texts; the agents that they answer for
 * with the lists of agents that they keep and the notes about agents that name them, `studio-agents.json` (LIB-1, BLD-3); and what they locked, unlocked and asked to unlock in projects,
 * `studio-locks.json` (ORG-4); and what they brought from one branch of a project into another, brought back, and said yes or no to, `studio-promotions.json` (BLD-9). The files, the entries, the cases and the
 * reports belong to the organisation, whose export has them (privacy/export-studio-tables.ts).
 *
 * A project that is shut to the person now (ORG-1) has no title in it. What they did there is theirs and stays: of a chat, what they wrote
 * themselves and their documents, without the answers and the draft, which are the project's.
 *
 * The chats with the assistant (STU-3) are for their own person only, so this export alone has them (`studio-chats.json`), and they go
 * with the person's account. So does their id among those who wrote something for a version of somebody else (`written_by`), also in the store: there they are
 * nobody whom one can name any more, as the author of a version is.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { DecryptForOrg } from '../notifications/email-data.ts'
import { registerDeletionStep, registerExportPart, type ExportPartContext } from '../privacy/index.ts'
import { listDocuments, readDocumentTexts } from './assistant/documents.ts'
import { listMessages, readDraft } from './assistant/store.ts'
import { CLASS_CASES_EXPORT_PART, classCasesPart } from './classes/privacy.ts'
import { FINDINGS_EXPORT_PART, findingsPart, IMPROVE_DECISIONS_EXPORT_PART, improveDecisionsPart, myFindingsPart, myImproveDecisionsPart } from './improve/privacy.ts'
import { CONTENT_RULES_EXPORT_PART, contentRulesPart, CONTROL_STATES_EXPORT_PART, controlStatesPart, RULE_EXAMPLES_EXPORT_PART, ruleExamplesPart } from './content-rules/privacy.ts'
import { JUDGE_ANSWERS_EXPORT_PART, judgeAnswersPart } from './judges/privacy.ts'
import { STUDIO_FILES_EXPORT_PART, studioFilesPart } from './org-export.ts'
import { purgeStudioOf } from './projects/purge.ts'

export const STUDIO_EXPORT_PART = 'studio'
export const STUDIO_DELETION_STEP = 'studio.person'
export const STUDIO_ORG_DELETION_STEP = 'studio.org'

interface VersionRow {
  org_id: string
  project_id: string
  title: string | null
  version: number
  made_by: string
  created_at: Date
  message: string
}

interface DecisionRow {
  org_id: string
  project_id: string
  title: string | null
  kind: string
  entry_id: string
  decision: string
  decided_at: Date
  note: string
  version: number | null
}

interface TestDecisionRow {
  org_id: string
  project_id: string
  title: string | null
  tests: string
  case_id: string
  who_was_right: string | null
  decided_at: Date
  note: string
}

interface CaseTestRow {
  org_id: string
  id: string
  project_id: string
  /** Of the test. Null, as that of the project: the project is shut to the person. */
  test: string | null
  title: string | null
  state: string
  decided_at: Date
  project_version: number | null
}

interface ReleaseStepRow {
  org_id: string
  project_id: string | null
  package: string
  version: string
  for_tests: boolean
  step: string
  at: Date
  words: string | null
}

interface TextRow {
  org_id: string
  text_id: string
  title: string
  version: number
  step: 'wrote' | 'approved' | 'refused'
  at: Date
  words: string
}

interface DecisionTableRow {
  org_id: string
  table_id: string
  title: string
  version: number
  step: 'wrote' | 'approved' | 'refused'
  at: Date
  words: string
}

interface AgentsRow {
  org_id: string
  answers_for: Array<{ projectId: string; agent: string } | { outsideId: string; name: string }>
  views: Array<{ name: string; filters: unknown; createdAt: string }>
  named_in: Array<{ projectId?: string; agent?: string; outsideId?: string; note: string; isNow: boolean; at: string }>
}

interface GivenStepRow {
  org_id: string
  given_id: string | null
  number: number | null
  title: string | null
  step: 'allowed' | 'sent' | 'taken_back' | 'reported'
  at: Date
  /** What a report is about (`STUDIO_GIVEN_REPORTS`), as the person chose. */
  kind: string | null
  words: string | null
  answer: string | null
}
interface StoreStepRow {
  org_id: string
  entry_id: string
  number: number
  title: string
  step: string
  at: Date
  words: string
}

interface JudgeRow {
  org_id: string
  /** Its id, or the name of one that comes with the program. */
  judge: string
  title: string | null
  version: number | null
  /** What the person decided about this version: `open` or `refused` (EVA-5). */
  state: string | null
  answer_id: string | null
  mark: number | null
  at: Date
  note: string
}

interface ClassRow {
  org_id: string
  id: string
  project_id: string
  title: string | null
  workflow: string
  step: string
  class: string
  marked_at: Date
}

interface MailDesignStepRow {
  org_id: string
  design_id: string | null
  title: string
  number: number | null
  step: string
  at: Date
  words: string | null
}
interface RulesStepRow {
  org_id: string
  /** Null: of an example, a control or a file for an assessor, which belong to no version. */
  number: number | null
  step: string
  at: Date
  words: string | null
}

interface LockStepRow {
  org_id: string
  project_id: string
  title: string | null
  path: string
  step: string
  at: Date
  words: string | null
}

interface PromotionStepRow {
  org_id: string
  project_id: string
  title: string | null
  id: string
  /** The names of the branches. Null, as the title: the project is shut to the person. */
  source: string | null
  target: string | null
  step: string
  at: Date
  words: string | null
}

interface ChatRow {
  id: string
  org_id: string
  project_id: string
  /** Null: it is shut to the person. */
  project: string | null
  title: string
  created_at: Date
  updated_at: Date
}

/** The title of the project `p`, unless it is shut to the person. */
const titleFor = (tx: OrgTx, userId: string) => tx.fragment`case when studio_project_shut_to(p.org_id, p.id::text, ${userId}) then null else p.title end`

export async function studioPersonalPart(ctx: ExportPartContext): Promise<void> {
  const orgs = await ctx.db.withUser(
    ctx.userId,
    (tx) => tx.named('studio.export_orgs')<{ org_id: string }>`
      select m.org_id from memberships m join organizations o on o.id = m.org_id
      where m.user_id = ${ctx.userId} and o.deleted_at is null order by m.created_at, m.org_id`,
    { name: 'studio.export_orgs' },
  )
  const versions: VersionRow[] = []
  const decisions: DecisionRow[] = []
  const tests: TestDecisionRow[] = []
  const caseTests: CaseTestRow[] = []
  const releases: ReleaseStepRow[] = []
  const store: StoreStepRow[] = []
  const given: GivenStepRow[] = []
  const texts: TextRow[] = []
  const tables: DecisionTableRow[] = []
  const judges: JudgeRow[] = []
  const classes: ClassRow[] = []
  const mailDesigns: MailDesignStepRow[] = []
  const rules: RulesStepRow[] = []
  const agents: AgentsRow[] = []
  const locks: LockStepRow[] = []
  const promotions: PromotionStepRow[] = []
  const chats: Array<Record<string, unknown>> = []
  for (const { org_id } of orgs) {
    versions.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_mine')<VersionRow>`
          select v.org_id, v.project_id, ${titleFor(tx, ctx.userId)} as title, v.version, v.made_by, v.created_at, v.message
          from studio_versions v join studio_projects p on p.org_id = v.org_id and p.id = v.project_id
          where v.org_id = ${tx.orgId} and v.created_by = ${ctx.userId} order by v.created_at, v.project_id, v.version`,
        { name: 'studio.export' },
      )),
    )
    decisions.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_decisions')<DecisionRow>`
          select d.org_id, d.project_id, ${titleFor(tx, ctx.userId)} as title, d.kind, d.entry_id, d.decision, d.decided_at, d.note, d.version
          from studio_map_decisions d join studio_projects p on p.org_id = d.org_id and p.id = d.project_id
          where d.org_id = ${tx.orgId} and d.person_id = ${ctx.userId} order by d.decided_at, d.id`,
        { name: 'studio.export' },
      )),
    )
    tests.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_test_decisions')<TestDecisionRow>`
          select c.org_id, c.project_id, ${titleFor(tx, ctx.userId)} as title, s.title as tests, c.case_id, c.who_was_right, c.decided_at, c.note
          from studio_test_cases c join studio_test_sets s on s.org_id = c.org_id and s.id = c.set_id join studio_projects p on p.org_id = c.org_id and p.id = c.project_id
          where c.org_id = ${tx.orgId} and c.decided_by = ${ctx.userId} order by c.decided_at, c.set_id, c.case_id`,
        { name: 'studio.export' },
      )),
    )
    caseTests.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_case_tests')<CaseTestRow>`
          select c.org_id, c.id, c.project_id, ${titleFor(tx, ctx.userId)} as title, case when studio_project_shut_to(p.org_id, p.id::text, ${ctx.userId}) then null else c.title end as test,
            c.state, c.decided_at, c.project_version
          from studio_case_tests c join studio_projects p on p.org_id = c.org_id and p.id = c.project_id
          where c.org_id = ${tx.orgId} and c.decided_by = ${ctx.userId} order by c.decided_at, c.id`,
        { name: 'studio.export' },
      )),
    )
    releases.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_releases')<ReleaseStepRow>`
          select r.org_id, r.project_id, r.package, r.version, r.for_tests, s.step, s.at, s.words
          from studio_releases r cross join lateral (values
            ('asked', r.asked_by, r.asked_at, r.asked_words),
            (case when r.state = 'refused' then 'refused' else 'approved' end, r.reviewed_by, r.reviewed_at, r.reviewed_words),
            ('published', r.published_by, coalesce(r.signed_again_at, r.published_at), null),
            ('taken_back', r.taken_back_by, r.taken_back_at, r.taken_back_words)) as s (step, person, at, words)
          where r.org_id = ${tx.orgId} and s.person = ${ctx.userId} order by s.at, r.id, s.step`,
        { name: 'studio.export' },
      )),
    )
    texts.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_texts')<TextRow>`
          select v.org_id, v.text_id, v.title, v.version, s.step, s.at, s.words from studio_text_versions v cross join lateral (values
            ('wrote', v.written_by, v.written_at, v.note),
            (case when v.state = 'refused' then 'refused' else 'approved' end, v.decided_by, v.decided_at, v.reason)) as s (step, person, at, words)
          where v.org_id = ${tx.orgId} and s.person = ${ctx.userId} order by s.at, v.text_id, v.version, s.step`,
        { name: 'studio.export', userId: ctx.userId },
      )),
    )
    tables.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_decision_tables')<DecisionTableRow>`
          select v.org_id, v.table_id, v.title, v.version, s.step, s.at, s.words from studio_decision_table_versions v cross join lateral (values
            ('wrote', v.written_by, v.written_at, v.note),
            (case when v.state = 'refused' then 'refused' else 'approved' end, v.decided_by, v.decided_at, v.reason)) as s (step, person, at, words)
          where v.org_id = ${tx.orgId} and s.person = ${ctx.userId} order by s.at, v.table_id, v.version, s.step`,
        { name: 'studio.export', userId: ctx.userId },
      )),
    )
    mailDesigns.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_mail_designs')<MailDesignStepRow>`
          select v.org_id, v.design_id, v.title, v.number, s.step, s.at, null as words from studio_mail_design_versions v cross join lateral (values
            ('taken_into_use', v.taken_by, v.taken_at), ('signed', v.signed_by, v.signed_at)) as s (step, person, at)
          where v.org_id = ${tx.orgId} and s.person = ${ctx.userId}
          union all
          select org_id, null, address, null, 'allowed_page', added_at, reason from studio_mail_fronts where org_id = ${tx.orgId} and added_by = ${ctx.userId}
          order by at, title, number, step`,
        { name: 'studio.export', userId: ctx.userId },
      )),
    )
    judges.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_judges')<JudgeRow>`
          select v.org_id, v.judge_id::text as judge, v.title, v.version, null as state, null as answer_id, null::int as mark, v.written_at as at, v.note from studio_judge_versions v where v.org_id = ${tx.orgId} and v.written_by = ${ctx.userId}
          union all
          select v.org_id, v.judge_id::text, v.title, v.version, v.state, null, null, v.decided_at, v.reason from studio_judge_versions v where v.org_id = ${tx.orgId} and v.decided_by = ${ctx.userId}
          union all
          select a.org_id, coalesce(a.ready, a.judge_id::text), v.title, null, null, a.id::text, a.mark, a.marked_at, '' from studio_judge_answers a
            left join studio_judges j on j.org_id = a.org_id and j.id = a.judge_id left join studio_judge_versions v on v.org_id = j.org_id and v.judge_id = j.id and v.version = j.version
          where a.org_id = ${tx.orgId} and a.marked_by = ${ctx.userId} order by at`,
        { name: 'studio.export', userId: ctx.userId },
      )),
    )
    classes.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_classes')<ClassRow>`
          select c.org_id, c.id, c.project_id, ${titleFor(tx, ctx.userId)} as title, c.workflow, c.step, c.class, c.marked_at
          from studio_class_cases c join studio_projects p on p.org_id = c.org_id and p.id = c.project_id
          where c.org_id = ${tx.orgId} and c.marked_by = ${ctx.userId} order by c.marked_at, c.id`,
        { name: 'studio.export' },
      )),
    )
    rules.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_content_rules')<RulesStepRow>`
          select org_id, number, step, at, words from (
            select r.org_id, r.number, s.n, s.step, s.at, s.words from studio_content_rules r cross join lateral (values
              (1, 'changed', r.changed_by, r.changed_at, null), (2, 'asked', r.asked_by, r.asked_at, r.asked_words), (3, 'refused', r.refused_by, r.refused_at, r.refused_words),
              (4, 'approved', r.approved_by, r.approved_at, r.approved_words), (5, 'approved_with_broken_examples', case when r.examples_words is not null then r.approved_by end, r.approved_at, r.examples_words),
              (6, 'signed', r.signed_by, r.signed_at, null)) as s (n, step, person, at, words)
            where r.org_id = ${tx.orgId} and s.person = ${ctx.userId}
            union all
            select e.org_id, null, s.n, s.step, s.at, null from studio_rule_examples e cross join lateral (values
              (7, 'example_added', e.added_by, e.added_at), (8, 'example_changed', case when e.revision > 1 then e.changed_by end, e.changed_at)) as s (n, step, person, at)
            where e.org_id = ${tx.orgId} and s.person = ${ctx.userId}
            union all
            select org_id, null, 9, 'control_state_said', changed_at, null from studio_control_states where org_id = ${tx.orgId} and changed_by = ${ctx.userId}
            union all
            select org_id, null, 10, 'assessor_file_added', added_at, null from studio_paper_files where org_id = ${tx.orgId} and added_by = ${ctx.userId}) steps
          order by at, number, n`,
        { name: 'studio.export', userId: ctx.userId },
      )),
    )
    agents.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_agents')<AgentsRow>`
          select * from (select ${tx.orgId}::uuid as org_id,
            coalesce((select jsonb_agg(jsonb_build_object('projectId', project_id, 'agent', agent) order by project_id, agent) from studio_registry_notes where org_id = ${tx.orgId} and owner_id = ${ctx.userId}), '[]')
              || coalesce((select jsonb_agg(jsonb_build_object('outsideId', id, 'name', name) order by id) from studio_registry_outside where org_id = ${tx.orgId} and owner_id = ${ctx.userId}), '[]') as answers_for,
            coalesce((select jsonb_agg(jsonb_build_object('name', name, 'filters', query, 'createdAt', created_at) order by created_at, id) from studio_registry_views where org_id = ${tx.orgId} and user_id = ${ctx.userId}), '[]') as views,
            coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('projectId', v.project_id, 'agent', v.agent, 'outsideId', v.outside_id, 'note', h.name, 'isNow', h.revision = v.revision, 'at', h.changed_at)) order by h.changed_at, h.value_id)
              from studio_registry_value_history h join studio_registry_values v on v.org_id = h.org_id and v.id = h.value_id where h.org_id = ${tx.orgId} and h.person_id = ${ctx.userId}), '[]') as named_in) a
          where answers_for <> '[]' or views <> '[]' or named_in <> '[]'`,
        { name: 'studio.export', userId: ctx.userId },
      )),
    )
    store.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_store')<StoreStepRow>`
          select v.org_id, v.entry_id, v.number, v.title, s.step, s.at, s.words
          from studio_store_versions v cross join lateral (values ('put_in', v.put_in_by, v.put_in_at, v.note), (v.state, v.decided_by, v.decided_at, v.reason)) as s (step, person, at, words)
          where v.org_id = ${tx.orgId} and s.person = ${ctx.userId} order by s.at, v.entry_id, v.number, s.step`,
        { name: 'studio.export', userId: ctx.userId },
      )),
    )
    given.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_given')<GivenStepRow>`
          select ${tx.orgId}::uuid as org_id, s.* from (
            select null::uuid as given_id, null::int as number, null::text as title, 'allowed' as step, allowed_at as at, null::text as kind, null::text as words, null::text as answer from studio_giving where org_id = ${tx.orgId} and allowed_by = ${ctx.userId}
            union all select given_id, number, title, 'sent', sent_at, null, note, null from studio_given_versions where org_id = ${tx.orgId} and sent_by = ${ctx.userId}
            union all select id, null, null, 'taken_back', ended_at, null, end_reason, null from studio_given_projects where org_id = ${tx.orgId} and ended_as = 'maker' and ended_by = ${ctx.userId}
            union all select given_id, number, title, 'reported', reported_at, kind, words, nullif(answer, '') from studio_given_reports where org_id = ${tx.orgId} and reported_by = ${ctx.userId}) s
          order by s.at, s.given_id, s.number, s.step`,
        { name: 'studio.export', userId: ctx.userId },
      )),
    )
    locks.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_locks')<LockStepRow>`
          select l.org_id, l.project_id, ${titleFor(tx, ctx.userId)} as title, l.path, s.step, s.at, s.words
          from studio_project_locks l join studio_projects p on p.org_id = l.org_id and p.id = l.project_id cross join lateral (
            select 'locked' as step, l.locked_by as person, l.locked_at as at, l.reason as words
            union all select 'unlocked', l.ended_by, l.ended_at, null
            union all select 'asked', a.user_id, a.asked_at, a.words from studio_unlock_asks a where a.org_id = l.org_id and a.lock_id = l.id) s
          where l.org_id = ${tx.orgId} and s.person = ${ctx.userId} order by s.at, l.id, s.step`,
        { name: 'studio.export' },
      )),
    )
    promotions.push(
      ...(await ctx.db.withOrg(
        org_id,
        (tx) => tx.named('studio.export_promotions')<PromotionStepRow>`
          select r.org_id, r.project_id, ${titleFor(tx, ctx.userId)} as title, r.id, case when studio_project_shut_to(p.org_id, p.id::text, ${ctx.userId}) then null else r.source_name end as source,
            case when studio_project_shut_to(p.org_id, p.id::text, ${ctx.userId}) then null else r.target_name end as target, s.step, s.at, s.words
          from studio_promotions r join studio_projects p on p.org_id = r.org_id and p.id = r.project_id cross join lateral (
            select 1 as n, 'asked' as step, r.asked_by as person, r.asked_at as at, r.message as words
            union all select 2, case r.state when 'done' then 'brought_in' else 'taken_back' end, r.ended_by, r.ended_at, null
            union all select 3, 'brought_back', r.undone_by, r.undone_at, null
            union all select 2, 'said_' || a.said, a.user_id, a.at, a.note from studio_promotion_answers a where a.org_id = r.org_id and a.promotion_id = r.id) s
          where r.org_id = ${tx.orgId} and s.person = ${ctx.userId} order by s.at, r.id, s.n, s.step`,
        { name: 'studio.export' },
      )),
    )
    chats.push(...(await ctx.db.withOrg(org_id, (tx) => chatsOf(tx, ctx.userId), { name: 'studio.export' })))
  }
  ctx.archive.addRedactedJson(
    'studio-versions.json',
    versions.map((v) => ({ orgId: v.org_id, projectId: v.project_id, project: v.title, version: v.version, madeBy: v.made_by, createdAt: new Date(v.created_at).toISOString(), message: v.message })),
  )
  ctx.count('studioVersions', versions.length)
  ctx.archive.addRedactedJson(
    'studio-decisions.json',
    decisions.map((d) => ({ orgId: d.org_id, projectId: d.project_id, project: d.title, entry: `${d.kind}/${d.entry_id}`, decision: d.decision, decidedAt: new Date(d.decided_at).toISOString(), note: d.note, version: d.version })),
  )
  ctx.count('studioDecisions', decisions.length)
  ctx.archive.addRedactedJson(
    'studio-test-decisions.json',
    tests.map((d) => ({ orgId: d.org_id, projectId: d.project_id, project: d.title, set: d.tests, case: d.case_id, whoWasRight: d.who_was_right, decidedAt: new Date(d.decided_at).toISOString(), note: d.note })),
  )
  ctx.count('studioTestDecisions', tests.length)
  ctx.archive.addRedactedJson(
    'studio-case-tests.json',
    caseTests.map((d) => ({ orgId: d.org_id, projectId: d.project_id, project: d.title, id: d.id, test: d.test, decision: d.state, decidedAt: new Date(d.decided_at).toISOString(), version: d.project_version })),
  )
  ctx.count('studioCaseTests', caseTests.length)
  ctx.archive.addRedactedJson(
    'studio-releases.json',
    releases.map((r) => ({ orgId: r.org_id, projectId: r.project_id, package: r.package, version: r.version, forTests: r.for_tests, step: r.step, at: new Date(r.at).toISOString(), words: r.words })),
  )
  ctx.count('studioReleases', releases.length)
  ctx.archive.addRedactedJson(
    'studio-store.json',
    store.map((r) => ({ orgId: r.org_id, entryId: r.entry_id, number: r.number, title: r.title, step: r.step, at: new Date(r.at).toISOString(), words: r.words })),
  )
  ctx.count('studioStore', store.length)
  ctx.archive.addRedactedJson(
    'studio-given.json',
    given.map((r) => ({ orgId: r.org_id, givenId: r.given_id, number: r.number, title: r.title, step: r.step, at: new Date(r.at).toISOString(), kind: r.kind, words: r.words, answer: r.answer })),
  )
  ctx.count('studioGiven', given.length)
  ctx.archive.addRedactedJson(
    'studio-texts.json',
    texts.map((r) => ({ orgId: r.org_id, textId: r.text_id, title: r.title, version: r.version, step: r.step, at: new Date(r.at).toISOString(), words: r.words })),
  )
  ctx.count('studioTexts', texts.length)
  ctx.archive.addRedactedJson(
    'studio-decision-tables.json',
    tables.map((r) => ({ orgId: r.org_id, tableId: r.table_id, title: r.title, version: r.version, step: r.step, at: new Date(r.at).toISOString(), words: r.words })),
  )
  ctx.count('studioDecisionTables', tables.length)
  ctx.archive.addRedactedJson(
    'studio-mail-designs.json',
    mailDesigns.map((r) => ({ orgId: r.org_id, designId: r.design_id, title: r.title, version: r.number, step: r.step, at: new Date(r.at).toISOString(), words: r.words })),
  )
  ctx.count('studioMailDesigns', mailDesigns.length)
  ctx.archive.addRedactedJson(
    'studio-judges.json',
    judges.map((r) => ({ orgId: r.org_id, judge: r.judge, title: r.title, at: new Date(r.at).toISOString(), ...(r.state !== null && { decided: r.state }), ...(r.answer_id === null ? { version: r.version, words: r.note } : { answerId: r.answer_id, mark: r.mark }) })),
  )
  ctx.count('studioJudges', judges.length)
  ctx.archive.addRedactedJson(
    'studio-class-cases.json',
    classes.map((r) => ({ orgId: r.org_id, projectId: r.project_id, project: r.title, workflow: r.workflow, step: r.step, caseId: r.id, class: r.class, at: new Date(r.marked_at).toISOString() })),
  )
  ctx.count('studioClassCases', classes.length)
  ctx.archive.addRedactedJson(
    'studio-content-rules.json',
    rules.map((r) => ({ orgId: r.org_id, version: r.number, step: r.step, at: new Date(r.at).toISOString(), words: r.words })),
  )
  ctx.count('studioContentRules', rules.length)
  ctx.archive.addRedactedJson(
    'studio-agents.json',
    agents.map((r) => ({
      orgId: r.org_id, answersFor: r.answers_for, views: r.views.map((view) => ({ ...view, createdAt: new Date(view.createdAt).toISOString() })),
      namedIn: r.named_in.map((note) => ({ ...note, at: new Date(note.at).toISOString() })),
    })),
  )
  ctx.count('studioAgents', agents.reduce((sum, r) => sum + r.answers_for.length + r.views.length + r.named_in.length, 0))
  ctx.archive.addRedactedJson(
    'studio-locks.json',
    locks.map((r) => ({ orgId: r.org_id, projectId: r.project_id, project: r.title, path: r.path, step: r.step, at: new Date(r.at).toISOString(), words: r.words })),
  )
  ctx.count('studioLocks', locks.length)
  ctx.archive.addRedactedJson(
    'studio-promotions.json',
    promotions.map((r) => ({ orgId: r.org_id, projectId: r.project_id, project: r.title, id: r.id, from: r.source, into: r.target, step: r.step, at: new Date(r.at).toISOString(), words: r.words })),
  )
  ctx.count('studioPromotions', promotions.length)
  ctx.archive.addRedactedJson('studio-chats.json', chats)
  ctx.count('studioChats', chats.length)
}

async function chatsOf(tx: OrgTx, userId: string): Promise<Array<Record<string, unknown>>> {
  const chats = await tx.named('studio.export_chats')<ChatRow>`
    select c.id, c.org_id, c.project_id, ${titleFor(tx, userId)} as project, c.title, c.created_at, c.updated_at
    from studio_chats c join studio_projects p on p.org_id = c.org_id and p.id = c.project_id
    where c.org_id = ${tx.orgId} and c.user_id = ${userId} and c.deleted_at is null order by c.created_at, c.id`
  const all: Array<Record<string, unknown>> = []
  for (const chat of chats) {
    const isShut = chat.project === null
    const draft = isShut ? null : await readDraft(tx, chat.id)
    const documents = await listDocuments(tx, chat.id)
    const texts = await readDocumentTexts(tx, documents)
    all.push({
      id: chat.id, orgId: chat.org_id, projectId: chat.project_id, project: chat.project, title: chat.title, createdAt: chat.created_at.toISOString(), updatedAt: chat.updated_at.toISOString(),
      messages: (await listMessages(tx, chat.id)).filter(({ role }) => !isShut || role === 'person').map(({ id, role, status, text, questions, proposals, answers, note, model, costUsd, createdAt }) => ({ id, role, status, text, questions, proposals, answers, note, model, costUsd, createdAt: createdAt.toISOString() })),
      documents: documents.map(({ name, messageId }, index) => ({ name, messageId, text: texts[index] })),
      draft: draft && draft.files.length > 0 ? { baseVersion: draft.baseVersion, summary: draft.summary, testsBecause: draft.testsBecause, files: draft.files.map(([path, content]) => ({ path, content })) } : null,
    })
  }
  return all
}

/** Deletes the person's chats with the assistant in every organisation, with their messages, documents and drafts, and the documents that waited for a message. */
export async function deleteStudioChatsOf(db: Db, userId: string): Promise<number> {
  return db.system(
    'privacy.deletion',
    async (tx) => {
      const rows = await tx.named('studio.person_chats')`delete from studio_chats where user_id = ${userId} returning 1`
      await tx.named('studio.person_documents')`delete from studio_chat_documents where user_id = ${userId}`
      return rows.length
    },
    { name: 'studio.person_chats' },
  )
}

/** Takes a person out of the writers of versions that somebody else saved, and of those in the app store, of what goes to other organisations and of the content rules, and out of those who decided what a branch says after another one came into it, in every organisation. That somebody wrote it stays. */
export async function forgetWriter(db: Db, userId: string): Promise<number> {
  return db.system(
    'privacy.deletion',
    async (tx) => {
      await tx.named('studio.person_store_writer')`update studio_store_versions set written_by = array_replace(written_by, ${userId}::uuid, null) where ${userId}::uuid = any(written_by)`
      await tx.named('studio.person_given_writer')`update studio_given_versions set written_by = array_remove(written_by, ${userId}::uuid) where ${userId}::uuid = any(written_by)`
      await tx.named('studio.person_rules_writer')`update studio_content_rules set written_by = array_replace(written_by, ${userId}::uuid, null) where ${userId}::uuid = any(written_by)`
      await tx.named('studio.person_promotions_decider')`update studio_promotions set deciders = array_replace(deciders, ${userId}::uuid, null) where ${userId}::uuid = any(deciders)`
      // a step that wants the yes of a person goes on wanting one, although nobody can say it now: an Owner or Admin names another one (BLD-9)
      await tx.named('studio.person_ways')`
        update studio_ways set version = version + 1, steps = (
          select jsonb_agg(jsonb_set(s.value, '{needs,people}', coalesce((select jsonb_agg(case when e.value = to_jsonb(${userId}::text) then 'null'::jsonb else e.value end order by e.ordinality) from jsonb_array_elements(s.value->'needs'->'people') with ordinality e), '[]')) order by s.ordinality)
          from jsonb_array_elements(steps) with ordinality s)
        where exists (select 1 from jsonb_array_elements(steps) s where s.value->'needs'->'people' ? ${userId}::text)`
      return (await tx.named('studio.person_writer')`update studio_versions set written_by = array_replace(written_by, ${userId}::uuid, null) where ${userId}::uuid = any(written_by) returning 1`).length
    },
    { name: 'studio.person_writer' },
  )
}

let registered = false

/** Adds the parts to every personal export and every organisation export; once per process (main.ts, at startup of the worker role). */
export function registerStudioExportPart(decryptForOrg: DecryptForOrg): void {
  if (registered) return
  registerExportPart('org', JUDGE_ANSWERS_EXPORT_PART, judgeAnswersPart(decryptForOrg))
  registerExportPart('org', CLASS_CASES_EXPORT_PART, classCasesPart(decryptForOrg))
  registerExportPart('org', CONTENT_RULES_EXPORT_PART, contentRulesPart(decryptForOrg))
  registerExportPart('org', RULE_EXAMPLES_EXPORT_PART, ruleExamplesPart(decryptForOrg))
  registerExportPart('org', CONTROL_STATES_EXPORT_PART, controlStatesPart(decryptForOrg))
  registerExportPart('org', IMPROVE_DECISIONS_EXPORT_PART, improveDecisionsPart(decryptForOrg))
  registerExportPart('org', FINDINGS_EXPORT_PART, findingsPart(decryptForOrg))
  registerExportPart('org', STUDIO_FILES_EXPORT_PART, studioFilesPart)
  registerExportPart('personal', STUDIO_EXPORT_PART, studioPersonalPart)
  registerExportPart('personal', IMPROVE_DECISIONS_EXPORT_PART, myImproveDecisionsPart(decryptForOrg))
  registerExportPart('personal', FINDINGS_EXPORT_PART, myFindingsPart(decryptForOrg))
  registered = true
}

let deletionRegistered = false

/**
 * Adds `studio.person` to the deletion of a person, and `studio.org` to that of an organisation, whose Studio is too much for the one statement
 * that deletes its row (projects/purge.ts); once per process (main.ts, the worker role).
 */
export function registerStudioDeletionStep(): void {
  if (deletionRegistered) return
  registerDeletionStep(
    STUDIO_DELETION_STEP,
    async (ctx) => (ctx.request.subjectType === 'user' ? { chats_deleted: await deleteStudioChatsOf(ctx.deps.db, ctx.request.subjectId), versions_changed: await forgetWriter(ctx.deps.db, ctx.request.subjectId) } : undefined),
    { subjects: ['user'] },
  )
  registerDeletionStep(
    STUDIO_ORG_DELETION_STEP,
    async (ctx) => {
      const orgId = ctx.request.subjectId
      const { projects } = await purgeStudioOf((fn) => ctx.deps.db.withOrg(orgId, fn, { name: 'studio.org.purge' }))
      return { projects_deleted: projects }
    },
    { subjects: ['org'] },
  )
  deletionRegistered = true
}
