/**
 * Deletes what Studio has of a project for good, in parts (#1697). Years of work are hundreds of megabytes and a hundred thousand cases, and in
 * one statement that takes longer than a statement may: then it is cancelled, and the next day again.
 *
 * Each part is a transaction of its own that begins by asking whether the project is still to go, so a stop in the middle goes on where it
 * was. The database deletes what hangs on a row in the same statement. That is why what names something goes before what it names: then no
 * statement takes more along than its own rows.
 */
import type { OrgTx } from '@nexgile/db'
import { forgetCopies } from '../company-map/uses.ts'

export type InOrg = <T>(fn: (tx: OrgTx) => Promise<T>) => Promise<T>

export interface Part {
  table: string
  /** So many rows in one statement: few of what can have several megabytes. */
  rows: number
  /** Deletes up to `rows` of them and answers with those that it found. */
  go: (tx: OrgTx, projectId: string, rows: number) => Promise<readonly unknown[]>
}

/** What a project has, in the order in which it goes. A table that hangs on a project and is not here has few rows for each: `purge.integration.ts` knows them. */
export const PARTS: readonly Part[] = [
  {
    // each up to some hundred kilobytes
    table: 'studio_class_cases', rows: 200,
    go: (tx, id, rows) => tx.named('studio.projects.purge_class_cases')`
      delete from studio_class_cases where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_class_cases where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_class_measurements', rows: 50,
    go: (tx, id, rows) => tx.named('studio.projects.purge_class_measurements')`
      delete from studio_class_measurements where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_class_measurements where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_chat_documents', rows: 200,
    go: (tx, id, rows) => tx.named('studio.projects.purge_chat_documents')`
      delete from studio_chat_documents where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_chat_documents where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_chat_messages', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_chat_messages')`
      delete from studio_chat_messages where org_id = ${tx.orgId} and ctid = any(array(
        select m.ctid from studio_chats c join studio_chat_messages m on m.org_id = c.org_id and m.chat_id = c.id
        where c.org_id = ${tx.orgId} and c.project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_chat_readings', rows: 200,
    go: (tx, id, rows) => tx.named('studio.projects.purge_chat_readings')`
      delete from studio_chat_readings where org_id = ${tx.orgId} and ctid = any(array(
        select r.ctid from studio_chats c join studio_chat_readings r on r.org_id = c.org_id and r.chat_id = c.id
        where c.org_id = ${tx.orgId} and c.project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_drafts', rows: 20,
    go: (tx, id, rows) => tx.named('studio.projects.purge_drafts')`
      delete from studio_drafts where org_id = ${tx.orgId} and ctid = any(array(
        select d.ctid from studio_chats c join studio_drafts d on d.org_id = c.org_id and d.chat_id = c.id
        where c.org_id = ${tx.orgId} and c.project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    // TOL-3: up to 1,000 of each round
    table: 'studio_tool_text_proposals', rows: 200,
    go: (tx, id, rows) => tx.named('studio.projects.purge_tool_text_proposals')`
      delete from studio_tool_text_proposals where org_id = ${tx.orgId} and ctid = any(array(
        select p.ctid from studio_tool_text_rounds r join studio_tool_text_proposals p on p.org_id = r.org_id and p.round_id = r.id
        where r.org_id = ${tx.orgId} and r.project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_tool_text_rounds', rows: 50,
    go: (tx, id, rows) => tx.named('studio.projects.purge_tool_text_rounds')`
      delete from studio_tool_text_rounds where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_tool_text_rounds where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_chats', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_chats')`
      delete from studio_chats where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_chats where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_try_steps', rows: 100,
    go: (tx, id, rows) => tx.named('studio.projects.purge_try_steps')`
      delete from studio_try_steps where org_id = ${tx.orgId} and ctid = any(array(
        select s.ctid from studio_tries t join studio_try_steps s on s.org_id = t.org_id and s.try_id = t.id
        where t.org_id = ${tx.orgId} and t.project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_try_said', rows: 200,
    go: (tx, id, rows) => tx.named('studio.projects.purge_try_said')`
      delete from studio_try_said where org_id = ${tx.orgId} and ctid = any(array(
        select s.ctid from studio_tries t join studio_try_said s on s.org_id = t.org_id and s.try_id = t.id
        where t.org_id = ${tx.orgId} and t.project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_answer_marks', rows: 200,
    go: (tx, id, rows) => tx.named('studio.projects.purge_answer_marks')`
      delete from studio_answer_marks where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_answer_marks where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_try_pins', rows: 100,
    go: (tx, id, rows) => tx.named('studio.projects.purge_try_pins')`
      delete from studio_try_pins where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_try_pins where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_tries', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_tries')`
      delete from studio_tries where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_tries where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_try_days', rows: 1_000,
    go: (tx, id, rows) => tx.named('studio.projects.purge_try_days')`
      delete from studio_try_days where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_try_days where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_round_talks', rows: 20,
    go: (tx, id, rows) => tx.named('studio.projects.purge_round_talks')`
      delete from studio_round_talks where org_id = ${tx.orgId} and ctid = any(array(
        select t.ctid from studio_rounds w join studio_round_talks t on t.org_id = w.org_id and t.round_id = w.id
        where w.org_id = ${tx.orgId} and w.project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_rounds', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_rounds')`
      delete from studio_rounds where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_rounds where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_wrong_looks', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_wrong_looks')`
      delete from studio_wrong_looks where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_wrong_looks where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_improvements', rows: 20,
    go: (tx, id, rows) => tx.named('studio.projects.purge_improvements')`
      delete from studio_improvements where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_improvements where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_improve_decisions', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_improve_decisions')`
      delete from studio_improve_decisions where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_improve_decisions where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_model_tries', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_model_tries')`
      delete from studio_model_tries where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_model_tries where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    // each up to a few megabytes, encrypted
    table: 'studio_judge_tries', rows: 5,
    go: (tx, id, rows) => tx.named('studio.projects.purge_judge_tries')`
      delete from studio_judge_tries where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_judge_tries where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_finding_events', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_finding_events')`
      delete from studio_finding_events where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_finding_events where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_finding_days', rows: 1000,
    go: (tx, id, rows) => tx.named('studio.projects.purge_finding_days')`
      delete from studio_finding_days where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_finding_days where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_findings', rows: 200,
    go: (tx, id, rows) => tx.named('studio.projects.purge_findings')`
      delete from studio_findings where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_findings where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_finding_runs', rows: 1000,
    go: (tx, id, rows) => tx.named('studio.projects.purge_finding_runs')`
      delete from studio_finding_runs where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_finding_runs where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_watch_months', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_watch_months')`
      delete from studio_watch_months where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_watch_months where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_look_costs', rows: 1000,
    go: (tx, id, rows) => tx.named('studio.projects.purge_look_costs')`
      delete from studio_look_costs where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_look_costs where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_finding_sends', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_finding_sends')`
      delete from studio_finding_sends where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_finding_sends where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_agent_watches', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_agent_watches')`
      delete from studio_agent_watches where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_agent_watches where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_runtime_orders', rows: 20,
    go: (tx, id, rows) => tx.named('studio.projects.purge_orders')`
      delete from studio_runtime_orders where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_runtime_orders where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_test_cases', rows: 1_000,
    go: (tx, id, rows) => tx.named('studio.projects.purge_cases')`
      delete from studio_test_cases where org_id = ${tx.orgId} and ctid = any(array(
        select c.ctid from studio_test_sets s join studio_test_cases c on c.org_id = s.org_id and c.set_id = s.id
        where s.org_id = ${tx.orgId} and s.project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    // each up to a megabyte
    table: 'studio_case_tests', rows: 20,
    go: (tx, id, rows) => tx.named('studio.projects.purge_case_tests')`
      delete from studio_case_tests where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_case_tests where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_map_decisions', rows: 1_000,
    go: (tx, id, rows) => tx.named('studio.projects.purge_decisions')`
      delete from studio_map_decisions where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_map_decisions where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_map_entries', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_entries')`
      delete from studio_map_entries where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_map_entries where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_release_files', rows: 20,
    go: (tx, id, rows) => tx.named('studio.projects.purge_release_files')`
      delete from studio_release_files where org_id = ${tx.orgId} and ctid = any(array(
        select f.ctid from studio_releases r join studio_release_files f on f.org_id = r.org_id and f.release_id = r.id
        where r.org_id = ${tx.orgId} and r.project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_releases', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_releases')`
      delete from studio_releases where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_releases where org_id = ${tx.orgId} and project_id = ${id} and state <> 'taken_back' limit ${rows})) returning 1`,
  },
  {
    // A release that was taken back keeps its mark in the organisation: a Runtime that was away for months still has to hear of it. One of a
    // project that only some people saw stays hidden from the others (ORG-1).
    table: 'studio_releases', rows: 500,
    go: (tx, id, rows) => tx.named('studio.projects.purge_leave_taken_back')`
      update studio_releases set project_id = null, was_private = exists (select 1 from studio_projects p where p.org_id = ${tx.orgId} and p.id = ${id} and (p.access = 'people' or p.unit_id is not null))
      where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_releases where org_id = ${tx.orgId} and project_id = ${id} and state = 'taken_back' limit ${rows})) returning 1`,
  },
  {
    table: 'studio_test_numbers', rows: 100,
    go: (tx, id, rows) => tx.named('studio.projects.purge_test_numbers')`
      delete from studio_test_numbers where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_test_numbers where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_test_reports', rows: 20,
    go: (tx, id, rows) => tx.named('studio.projects.purge_reports')`
      delete from studio_test_reports where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_test_reports where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_git_commits', rows: 1_000,
    go: (tx, id, rows) => tx.named('studio.projects.purge_commits')`
      delete from studio_git_commits where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_git_commits where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_files', rows: 200,
    go: (tx, id, rows) => tx.named('studio.projects.purge_files')`
      delete from studio_files where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_files where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_registry_value_history', rows: 1_000,
    go: (tx, id, rows) => tx.named('studio.projects.purge_values_history')`
      delete from studio_registry_value_history where org_id = ${tx.orgId} and ctid = any(array(
        select h.ctid from studio_registry_values v join studio_registry_value_history h on h.org_id = v.org_id and h.value_id = v.id
        where v.org_id = ${tx.orgId} and v.project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_registry_values', rows: 1_000,
    go: (tx, id, rows) => tx.named('studio.projects.purge_values')`
      delete from studio_registry_values where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_registry_values where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_registry_notes', rows: 1_000,
    go: (tx, id, rows) => tx.named('studio.projects.purge_notes')`
      delete from studio_registry_notes where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_registry_notes where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_promotion_answers', rows: 100,
    go: (tx, id, rows) => tx.named('studio.projects.purge_promotion_answers')`
      delete from studio_promotion_answers where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_promotion_answers where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
  {
    // each with what people decided about places that two branches changed, up to some megabytes
    table: 'studio_promotions', rows: 50,
    go: (tx, id, rows) => tx.named('studio.projects.purge_promotions')`
      delete from studio_promotions where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_promotions where org_id = ${tx.orgId} and project_id = ${id} and not exists (
          select 1 from studio_promotion_answers a where a.org_id = studio_promotions.org_id and a.promotion_id = studio_promotions.id) limit ${rows})) returning 1`,
  },
  {
    table: 'studio_versions', rows: 1_000,
    go: (tx, id, rows) => tx.named('studio.projects.purge_versions')`
      delete from studio_versions where org_id = ${tx.orgId} and ctid = any(array(
        select ctid from studio_versions where org_id = ${tx.orgId} and project_id = ${id} limit ${rows})) returning 1`,
  },
]

/**
 * Deletes the project and all that hangs on it, and says whether it is gone. `mayGo` is asked at the beginning of each transaction, with the day
 * on which somebody deleted the project. The project is held until the end of it, so nobody can bring it back meanwhile. One that has other
 * branches goes after them: each is as large as a project, and has releases of its own that stay.
 */
export async function purgeProject(inOrg: InOrg, projectId: string, mayGo: (tx: OrgTx, deletedAt: Date | null) => Promise<boolean> | boolean): Promise<boolean> {
  for (;;) {
    const done = await inOrg(async (tx) => {
      const [project] = await tx.named('studio.projects.purge_lock')<{ deletedAt: Date | null; hasBranches: boolean }>`
        select deleted_at as "deletedAt", exists (select 1 from studio_projects b where b.org_id = p.org_id and b.branch_of = p.id) as "hasBranches" from studio_projects p
        where p.org_id = ${tx.orgId} and p.id = ${projectId} for no key update of p`
      if (!project || project.hasBranches || !(await mayGo(tx, project.deletedAt))) return 'stays' as const
      // A part that was full may have more. The next transaction looks at the ones before it again, which are empty
      for (const part of PARTS) if ((await part.go(tx, projectId, part.rows)).length >= part.rows) return null
      // what was told about a project of some people would be there again for those who lost their right, once nothing says that it is shut to them
      await tx.named('studio.projects.purge_notices')`
        delete from notifications where org_id = ${tx.orgId} and type like 'studio.%' and payload ->> 'projectId' = ${projectId}
          and exists (select 1 from studio_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId} and (p.access = 'people' or p.unit_id is not null))`
      await forgetCopies(tx, projectId)
      await tx.named('studio.projects.purge')`delete from studio_projects where org_id = ${tx.orgId} and id = ${projectId}`
      return 'gone' as const
    })
    if (done) return done === 'gone'
  }
}

/** What an organisation has of Studio beside its projects, and of which there can be much. */
const PARTS_OF_ORG: ReadonlyArray<{ table: string; rows: number; go: (tx: OrgTx, rows: number) => Promise<readonly unknown[]> }> = [
  {
    // each has the files of a whole package
    table: 'studio_store_versions', rows: 20,
    go: (tx, rows) => tx.named('studio.org.purge_store')`
      delete from studio_store_versions where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_store_versions where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    // the same, of what the organisation gave to others
    table: 'studio_given_versions', rows: 20,
    go: (tx, rows) => tx.named('studio.org.purge_given')`
      delete from studio_given_versions where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_given_versions where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    // each up to a megabyte
    table: 'studio_text_files', rows: 50,
    go: (tx, rows) => tx.named('studio.org.purge_text_files')`
      delete from studio_text_files where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_text_files where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    // each up to a fifth of a megabyte
    table: 'studio_text_versions', rows: 100,
    go: (tx, rows) => tx.named('studio.org.purge_texts')`
      delete from studio_text_versions where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_text_versions where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_release_files', rows: 20,
    go: (tx, rows) => tx.named('studio.org.purge_release_files')`
      delete from studio_release_files where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_release_files where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_releases', rows: 500,
    go: (tx, rows) => tx.named('studio.org.purge_releases')`
      delete from studio_releases where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_releases where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    // each up to half a megabyte
    table: 'studio_judge_answers', rows: 50,
    go: (tx, rows) => tx.named('studio.org.purge_judge_answers')`
      delete from studio_judge_answers where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_judge_answers where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_rule_examples', rows: 500,
    go: (tx, rows) => tx.named('studio.org.purge_rule_examples')`
      delete from studio_rule_examples where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_rule_examples where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_control_states', rows: 500,
    go: (tx, rows) => tx.named('studio.org.purge_control_states')`
      delete from studio_control_states where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_control_states where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_paper_files', rows: 500,
    go: (tx, rows) => tx.named('studio.org.purge_paper_files')`
      delete from studio_paper_files where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_paper_files where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    // each up to a few megabytes, with its signed file
    table: 'studio_content_rules', rows: 10,
    go: (tx, rows) => tx.named('studio.org.purge_content_rules')`
      delete from studio_content_rules where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_content_rules where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_judge_measurements', rows: 100,
    go: (tx, rows) => tx.named('studio.org.purge_judge_measurements')`
      delete from studio_judge_measurements where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_judge_measurements where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    // each up to two megabytes
    table: 'studio_decision_table_versions', rows: 50,
    go: (tx, rows) => tx.named('studio.org.purge_decision_tables')`
      delete from studio_decision_table_versions where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_decision_table_versions where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    // each up to one megabyte, with its signed file
    table: 'studio_mail_design_versions', rows: 50,
    go: (tx, rows) => tx.named('studio.org.purge_mail_designs')`
      delete from studio_mail_design_versions where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_mail_design_versions where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    // each with a program of up to 256 KB
    table: 'studio_judge_versions', rows: 100,
    go: (tx, rows) => tx.named('studio.org.purge_judges')`
      delete from studio_judge_versions where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_judge_versions where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_runtime_numbers', rows: 2_000,
    go: (tx, rows) => tx.named('studio.org.purge_runtime_numbers')`
      delete from studio_runtime_numbers where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_runtime_numbers where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_runtime_use', rows: 2_000,
    go: (tx, rows) => tx.named('studio.org.purge_runtime_use')`
      delete from studio_runtime_use where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_runtime_use where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_runtime_areas', rows: 2_000,
    go: (tx, rows) => tx.named('studio.org.purge_runtime_areas')`
      delete from studio_runtime_areas where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_runtime_areas where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_proof_days', rows: 2_000,
    go: (tx, rows) => tx.named('studio.org.purge_proof_days')`
      delete from studio_proof_days where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_proof_days where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_runtime_agent_numbers', rows: 2_000,
    go: (tx, rows) => tx.named('studio.org.purge_runtime_agent_numbers')`
      delete from studio_runtime_agent_numbers where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_runtime_agent_numbers where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_runtime_agents', rows: 2_000,
    go: (tx, rows) => tx.named('studio.org.purge_runtime_agents')`
      delete from studio_runtime_agents where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_runtime_agents where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  // what is left of them after the projects: the notes about agents of other platforms
  {
    table: 'studio_registry_value_history', rows: 1_000,
    go: (tx, rows) => tx.named('studio.org.purge_values_history')`
      delete from studio_registry_value_history where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_registry_value_history where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_registry_values', rows: 1_000,
    go: (tx, rows) => tx.named('studio.org.purge_values')`
      delete from studio_registry_values where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_registry_values where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_registry_outside', rows: 200,
    go: (tx, rows) => tx.named('studio.org.purge_outside_agents')`
      delete from studio_registry_outside where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_registry_outside where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
  {
    table: 'studio_runtime_nonces', rows: 2_000,
    go: (tx, rows) => tx.named('studio.org.purge_runtime_nonces')`
      delete from studio_runtime_nonces where org_id = ${tx.orgId} and ctid = any(array(select ctid from studio_runtime_nonces where org_id = ${tx.orgId} limit ${rows})) returning 1`,
  },
]

/**
 * Empties Studio of an organisation that is deleted for good, before its row goes and takes the few rows that are left along. Throws when the
 * organisation is no longer deleted.
 */
export async function purgeStudioOf(inOrg: InOrg): Promise<{ projects: number }> {
  const goes = async (tx: OrgTx): Promise<true> => {
    const [org] = await tx.named('studio.org.purge_lock')<{ deleted: boolean }>`select deleted_at is not null as deleted from organizations where id = ${tx.orgId} for no key update`
    if (org && !org.deleted) throw new Error('the organisation is not deleted (restored without cancelling its request)')
    return true
  }
  const projects = await inOrg(async (tx) => (await goes(tx)) && tx.named('studio.org.purge_projects')<{ id: string }>`select id from studio_projects where org_id = ${tx.orgId} order by branch_of is null, id`)
  let gone = 0
  for (const { id } of projects) if (await purgeProject(inOrg, id, goes)) gone++
  for (const part of PARTS_OF_ORG) while (await inOrg(async (tx) => (await goes(tx)) && (await part.go(tx, part.rows)).length >= part.rows)) continue
  return { projects: gone }
}
