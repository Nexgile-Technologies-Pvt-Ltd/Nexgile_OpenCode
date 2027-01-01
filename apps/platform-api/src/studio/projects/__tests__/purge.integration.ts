/**
 * Projects with years of work go for good in parts, one that cannot go keeps no other from it, and Studio of a deleted organisation goes in the
 * same way (#1697). Run by `bun run test:platform studio/projects/__tests__/purge`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createJobQueue, DbPoolTimeoutError, DbStatementTimeoutError, type Db, type OrgTx } from '@nexgile/db'
import { STUDIO_PROJECT_LIMITS as L, StudioProjectList } from '@nexgile/platform-client'
import { orgsWorld, twoOrgs, type OrgsWorld, type TwoOrgContext } from '../../../../test/helpers/two-orgs.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { stepsFor, type DeletionStepContext } from '../../../privacy/deletion-job.ts'
import { registerStudioDeletionStep, STUDIO_ORG_DELETION_STEP } from '../../privacy.ts'
import { purgeDeletedProjects, registerStudioJobs, STUDIO_PURGE_JOB } from '../jobs.ts'
import { PARTS, purgeProject, purgeStudioOf, type InOrg } from '../purge.ts'

setDefaultTimeout(120_000)
const DAY = 86_400_000
const HOUR = 3_600_000

let w: OrgsWorld
let c: TwoOrgContext
let A = ''
let B = ''
const sql = () => w.t.admin
const inOrg = (org: string): InOrg => (fn) => w.t.db.withOrg(org, fn, { name: 'test' })
const long = (days = L.deletedDays + 1) => new Date(w.clock.now - days * DAY)

/** Twice as many as go at once, and some. */
const many = Object.fromEntries(PARTS.map(({ table, rows }) => [table, rows * 2 + 3])) as Record<string, number>
/** The most rows that one statement may take of a table. What has no part goes along with its project, so there it is what one project may have. */
const most = (table: string): number => Math.max(100, ...PARTS.filter((part) => part.table === table).map((part) => part.rows))
/** What hangs on a project and has no part, because a project has few of them. */
const FEW: Record<string, string> = {
  studio_judged_runs: 'one for each project', studio_git_links: 'one for each project', studio_maps: 'one for each project', studio_test_sets: 'at most 100 for each project', studio_project_origins: 'one for each project', studio_text_uses: 'at most 100 for each project', studio_text_shares: 'one for each skill that is for some projects only',
  studio_project_people: 'at most 500 for each project',
  // a branch itself is a project, and goes before the main one
  studio_branches: 'one for each project',
  studio_project_ways: 'one for each project', studio_step_values: 'at most 100 for each project',
  studio_project_locks: 'at most 50 that hold and 200 that ended, for each project', studio_unlock_asks: 'one of each person for a lock that holds, and they go with its end',
  // what is in the app store stays there, and forgets the project
  studio_store_entries: 'at most 200 in an organisation', studio_store_versions: 'they stay with their entry',
  studio_trial_releases: 'one for each release that somebody tries, in at most three trials',
  // what the organisation gave to others stays with the entry of the store that it comes from
  studio_given_projects: 'at most 50 in an organisation', studio_given_versions: 'they stay with what was given',
  // what was measured in it stays with the judge, and forgets the project
  studio_judge_measurements: 'at most 20 for each judge',
  // for the audit log: what it was called before, and its test sets and branches that were deleted
  audit_names: 'one for each of these that was deleted or renamed, for as long as the log is kept',
}
/** What an organisation has beside its projects and too many of for one statement, with how many may go at once. */
const OF_ORG: Record<string, number> = { studio_runtime_numbers: 2_000, studio_runtime_agent_numbers: 2_000, studio_runtime_agents: 2_000, studio_runtime_nonces: 2_000, studio_registry_outside: 200, studio_registry_values: 1_000, studio_registry_value_history: 1_000 }
const PROJECT_TABLES = [...new Set([...PARTS.map(({ table }) => table), ...Object.keys(FEW)])]

async function emptyProject(org: string, title: string, deletedAt: Date | null): Promise<string> {
  const id = Bun.randomUUIDv7()
  await sql()`insert into studio_projects (id, org_id, title, version, file_count, size_bytes, stored_bytes, deleted_at) values (${id}, ${org}, ${title}, 1, 0, 0, 0, ${deletedAt})`
  await sql()`insert into studio_versions (org_id, project_id, version, made_by, file_count, size_bytes, changed_count) values (${org}, ${id}, 1, 'person', 0, 0, 0)`
  return id
}

/** A project that has more of everything than goes at once. */
async function fullProject(org: string, owner: string, title: string, deletedAt: Date | null, n: (table: string) => number = (table) => many[table]!): Promise<string> {
  const s = sql()
  const id = await emptyProject(org, title, deletedAt)
  const at = new Date(w.clock.now)
  const sum = 'a'.repeat(64)
  await s`insert into studio_versions (org_id, project_id, version, made_by, file_count, size_bytes, changed_count) select ${org}, ${id}, i, 'person', 1, 1, 1 from generate_series(2, ${n('studio_versions')}::int) i`
  await s`update studio_projects set version = ${n('studio_versions')} where id = ${id}`
  await s`insert into studio_git_commits (org_id, project_id, version) select org_id, project_id, version from studio_versions where project_id = ${id} limit ${n('studio_git_commits')}`
  await s`insert into studio_files (org_id, project_id, path, from_version, content, sha256, size_bytes) select ${org}, ${id}, 'docs/' || i || '.md', 1, 'x', ${sum}, 1 from generate_series(1, ${n('studio_files')}::int) i`
  const [installation, repository, external] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), String(Number.parseInt(id.slice(-12), 16))]
  await s`insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at) values (${installation}, ${org}, 'github', ${external}, 'acme', 'organization', 'selected', ${at}, ${at})`
  await s`insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repository}, ${org}, ${installation}, 'github', ${external}, ${`acme/${external}`}, 'main', true, 'https://github.com/acme/agents', 'https://github.com/acme/agents.git', ${at})`
  await s`insert into studio_git_links (org_id, project_id, repository_id, folder, branch, mode, connected_at, place) values (${org}, ${id}, ${repository}, 'agents', 'main', 'branch', ${at}, '{}')`

  const inStore = Bun.randomUUIDv7()
  await s`insert into studio_store_entries (id, org_id, project_id, last_number) values (${inStore}, ${org}, ${id}, 1)`
  await s`insert into studio_store_versions (org_id, entry_id, number, state, title, description, area, project_version, files, file_count, size_bytes, digest, summary, put_in_at)
    values (${org}, ${inStore}, 1, 'waiting', 'x', 'x', 'it', 1, '[]', 1, 0, ${sum}, '{}', ${at})`
  const given = Bun.randomUUIDv7()
  await s`insert into studio_given_projects (id, org_id, entry_id, last_number, created_at) values (${given}, ${org}, ${inStore}, 1, ${at})`
  await s`insert into studio_given_versions (org_id, given_id, number, state, title, description, area, licence, store_number, files, file_count, size_bytes, digest, summary, sent_at)
    values (${org}, ${given}, 1, 'waiting', 'x', 'x', 'it', 'MIT', 1, '[]', 1, 0, ${sum}, '{}', ${at})`
  await s`insert into studio_project_origins (org_id, project_id, ready_id) values (${org}, ${id}, 'offer')`
  await s`insert into studio_branches (org_id, project_id, is_protected, made_at) values (${org}, ${id}, true, ${at})`
  await s`insert into audit_names (org_id, id, until, name, is_gone, project_id) values (${org}, ${id}, ${at}, 'before', false, ${id})`
  await s`insert into studio_project_ways (org_id, project_id, set_at) values (${org}, ${id}, ${at})`
  await s`insert into studio_step_values (org_id, id, project_id, file, added_at) values (${org}, gen_random_uuid(), ${id}, 'agent-package.yaml', ${at})`
  const text = Bun.randomUUIDv7()
  await s`insert into studio_texts (id, org_id, name, version) values (${text}, ${org}, ${`text-${id.slice(-12)}`}, 1)`
  await s`insert into studio_text_versions (org_id, text_id, version, title, description, file, sha256, characters, written_at) values (${org}, ${text}, 1, 'x', 'x', 'x', ${sum}, 1, ${at})`
  await s`insert into studio_text_uses (org_id, project_id, text_id, version) values (${org}, ${id}, ${text}, 1)`
  await s`insert into studio_text_files (id, org_id, text_id, path, from_version, content, sha256, size_bytes) values (${Bun.randomUUIDv7()}, ${org}, ${text}, 'x', 1, 'x', ${sum}, 1)`
  await s`insert into studio_text_shares (org_id, text_id, project_id) values (${org}, ${text}, ${id})`
  await s`insert into studio_promotions (org_id, id, project_id, source_id, source_name, source_version, target_id, target_name, way, state, asked_by, asked_at, ended_at)
    select ${org}, gen_random_uuid(), ${id}, gen_random_uuid(), 'new-form', 1, ${id}, 'main', 'direct', 'withdrawn', ${owner}, ${at}, ${at} from generate_series(1, ${Math.max(n('studio_promotions'), n('studio_promotion_answers'))}::int)`
  await s`insert into studio_promotion_answers (org_id, promotion_id, project_id, user_id, said, at)
    select org_id, id, project_id, ${owner}, 'no', ${at} from studio_promotions where project_id = ${id} limit ${n('studio_promotion_answers')}`
  const design = Bun.randomUUIDv7()
  await s`insert into studio_mail_designs (id, org_id, name, title, header_colour, button_colour, changed_at, created_at) values (${design}, ${org}, ${`design-${id.slice(-12)}`}, 'x', '#000000', '#000000', ${at}, ${at})`
  await s`insert into studio_mail_design_versions (org_id, design_id, number, revision, title, design, file, taken_at, signed_at, digest) select ${org}, ${design}, i, i, 'x', '{}', 'x', ${at}, ${at}, repeat('a', 64) from generate_series(1, 60) i`
  const judge = Bun.randomUUIDv7()
  const table = Bun.randomUUIDv7()
  await s`insert into studio_decision_tables (id, org_id, name, version, created_at) values (${table}, ${org}, ${`table-${id.slice(-12)}`}, 1, ${at})`
  await s`insert into studio_decision_table_versions (org_id, table_id, version, title, about, fits, rows, inputs, outputs, rule, state, written_at) select ${org}, ${table}, i, 'x', '', 'one', 1, 1, 1, '{}', 'waits', ${at} from generate_series(1, 60) i`
  await s`insert into studio_judges (id, org_id, name, version, created_at) values (${judge}, ${org}, ${`judge-${id.slice(-12)}`}, 1, ${at})`
  await s`insert into studio_judge_versions (org_id, judge_id, version, title, about, file, counts_as, least, most, good_from, note, written_at) values (${org}, ${judge}, 1, 'x', '', 'x', 'yes_no', 0, 1, 1, '', ${at})`
  await s`insert into studio_judge_answers (org_id, id, judge_id, about_encrypted, content_encrypted, bytes, created_at) values (${org}, gen_random_uuid(), ${judge}, 'x', 'x', 1, ${at})`
  await s`insert into studio_judge_measurements (org_id, id, judge_id, version, project_id, runtime, area, times, answers, created_at) values (${org}, gen_random_uuid(), ${judge}, 1, ${id}, 'Finance', 'test', 1, 1, ${at})`
  await s`insert into studio_class_cases (org_id, id, project_id, workflow, step, about_encrypted, content_encrypted, bytes) select ${org}, gen_random_uuid(), ${id}, 'mailbox', 'sort', 'x', 'x', 1 from generate_series(1, ${n('studio_class_cases')}::int) i`
  await s`insert into studio_class_measurements (org_id, id, project_id, workflow, step, classes_digest, runtime, area, cases, created_at)
    select ${org}, gen_random_uuid(), ${id}, 'mailbox', 'sort', ${`sha256:${sum}`}, 'Finance', 'test', 1, ${at} from generate_series(1, ${n('studio_class_measurements')}::int) i`
  await s`insert into studio_registry_notes (org_id, project_id, agent, tags, changed_at) select ${org}, ${id}, 'agent-' || i, '{EU only}', ${at} from generate_series(1, ${n('studio_registry_notes')}::int) i`
  // one note was written very often, and the others once
  await s`insert into studio_registry_values (org_id, id, project_id, agent, name, name_key, vals, changed_at) select ${org}, gen_random_uuid(), ${id}, 'agent-' || i, 'Room', 'room', array['1'], ${at} from generate_series(1, ${n('studio_registry_values')}::int) i`
  await s`insert into studio_registry_value_history (org_id, value_id, revision, project_id, name, vals, changed_at)
    select ${org}, v.id, i, ${id}, 'Room', array['1'], ${at} from studio_registry_values v, generate_series(1, ${n('studio_registry_value_history')}::int) i where v.org_id = ${org} and v.project_id = ${id} and v.agent = 'agent-1'`
  await s`insert into studio_project_people (id, org_id, project_id, user_id, may, how) values (${Bun.randomUUIDv7()}, ${org}, ${id}, ${owner}, 'manage', 'made')`
  const lock = Bun.randomUUIDv7()
  await s`insert into studio_project_locks (id, org_id, project_id, path, reason, version, locked_by, locked_at) values (${lock}, ${org}, ${id}, 'docs/', 'x', 1, ${owner}, ${at})`
  await s`insert into studio_unlock_asks (org_id, project_id, lock_id, user_id, words, asked_at) values (${org}, ${id}, ${lock}, ${owner}, 'x', ${at})`
  await s`insert into studio_maps (org_id, project_id) values (${org}, ${id})`
  await s`insert into studio_map_entries (org_id, project_id, kind, entry_id, in_package, state, content, about, title, risk, rank) select ${org}, ${id}, 'read', 'read-' || i, true, 'draft', '{}', '[]', 'Read', 'low', 1 from generate_series(1, ${n('studio_map_entries')}::int) i`
  await s`insert into studio_map_decisions (id, org_id, project_id, kind, entry_id, decision, revision) select gen_random_uuid(), ${org}, ${id}, 'read', 'read-' || i, 'approve', 1 from generate_series(1, ${n('studio_map_decisions')}::int) i`
  const set = Bun.randomUUIDv7()
  await s`insert into studio_test_sets (id, org_id, project_id, title, tests_kind, tests_id, secret) values (${set}, ${org}, ${id}, 'Cases', 'rule', 'refund', ${sum})`
  await s`insert into studio_test_cases (org_id, project_id, set_id, case_id, state, input, said) select ${org}, ${id}, ${set}, lpad(to_hex(i), 16, '0'), 'left_out', '{}', '[]' from generate_series(1, ${n('studio_test_cases')}::int) i`
  await s`insert into studio_case_tests (org_id, id, project_id, runtime, package, version, digest, title, test, came_at) select ${org}, gen_random_uuid(), ${id}, 'Finance', 'refund', '1.0.0', ${sum}, 'x', 'x', ${at} from generate_series(1, ${n('studio_case_tests')}::int) i`

  await s`insert into studio_chats (id, org_id, project_id, user_id, title) select gen_random_uuid(), ${org}, ${id}, ${owner}, 'chat ' || i from generate_series(1, ${n('studio_chats')}::int) i`
  const chat = s`from (select id, row_number() over (order by title, id) as i from studio_chats where project_id = ${id}) c`
  await s`insert into studio_chat_messages (id, org_id, chat_id, role) select gen_random_uuid(), ${org}, id, 'person' ${chat} where i <= ${n('studio_chat_messages')}`
  await s`insert into studio_chat_readings (org_id, chat_id, question) select ${org}, id, ${`sha256:${sum}`} ${chat} where i <= ${n('studio_chat_readings')}`
  await s`insert into studio_drafts (org_id, chat_id, base_version, revision, files) select ${org}, id, 1, 1, '[]' ${chat} where i <= ${n('studio_drafts')}`
  await s`insert into studio_tool_text_rounds (org_id, id, project_id, source_kind, source_ref, language, work, chat_id)
    select ${org}, gen_random_uuid(), ${id}, 'service', 'service ' || i, 'en', 'propose', id ${chat} where i <= ${n('studio_tool_text_rounds')}`
  await s`insert into studio_tool_text_proposals (org_id, round_id, kind, entry_id, before)
    select ${org}, id, 'read', 'read-' || i, '{}' from studio_tool_text_rounds, generate_series(1, 5) i where project_id = ${id} limit ${n('studio_tool_text_proposals')}`
  await s`insert into studio_chat_documents (id, org_id, project_id, user_id, chat_id, message_id, name, content, chars)
    select gen_random_uuid(), ${org}, ${id}, ${owner}, m.chat_id, m.id, 'letter.txt', 'x', 1 from studio_chats c join studio_chat_messages m on m.chat_id = c.id where c.project_id = ${id} limit ${n('studio_chat_documents')}`

  const runtime = Bun.randomUUIDv7()
  await s`insert into studio_runtimes (id, org_id, name) values (${runtime}, ${org}, 'Finance')`
  await s`insert into studio_runtime_orders (id, org_id, runtime_id, kind, link, area, project_id, project_version, order_encrypted, state, created_at, expires_at, ended_at)
    select gen_random_uuid(), ${org}, ${runtime}, 'try', 1, 'test', ${id}, 1, 'x', 'done', ${at}, ${at}, ${at} from generate_series(1, ${n('studio_runtime_orders') + n('studio_tries')}::int)`
  await s`insert into studio_tries (id, org_id, project_id, group_id, start_kind, start_id) select id, org_id, project_id, id, 'workflow', 'refund' from studio_runtime_orders where project_id = ${id} limit ${n('studio_tries')}`
  const tried = s`from (select id, row_number() over (order by id) as i from studio_tries where project_id = ${id}) t`
  await s`insert into studio_try_steps (org_id, try_id, key_hash, place, change, step_encrypted) select ${org}, id, sha256(id::text::bytea), 1, 1, 'x' ${tried} where i <= ${n('studio_try_steps')}`
  await s`insert into studio_try_said (org_id, try_id, number, said_encrypted, said_at) select ${org}, id, 1, 'x', ${at} ${tried} where i <= ${n('studio_try_said')}`
  await s`insert into studio_try_days (org_id, project_id, day, kind, number) select ${org}, ${id}, current_date, 'try', 1 from generate_series(1, ${n('studio_try_days')})`
  await s`insert into studio_rounds (org_id, id, project_id, users, wishes, turns, at_once, seed, usd)
    select org_id, id, project_id, '[{}]', '[{}]', 1, 1, 1, 1 from studio_runtime_orders where project_id = ${id} limit ${n('studio_rounds')}`
  const round = s`from (select id, row_number() over (order by id) as i from studio_rounds where project_id = ${id}) w`
  await s`insert into studio_round_talks (org_id, round_id, place, result, ended, turns, cost_usd, talk_encrypted) select ${org}, id, 0, 'good', 'has_it', 1, 0, 'x' ${round} where i <= ${n('studio_round_talks')}`
  await s`insert into studio_wrong_looks (org_id, id, project_id, area, days, usd) select org_id, id, project_id, 'finance', 14, 1 from studio_runtime_orders where project_id = ${id} limit ${n('studio_wrong_looks')}`
  await s`insert into studio_improvements (org_id, id, project_id, area, group_id, ways, usd, about_encrypted) select org_id, id, project_id, 'finance', id, 3, 1, 'x' from studio_runtime_orders where project_id = ${id} limit ${n('studio_improvements')}`
  const [watch, finding] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await s`insert into studio_agent_watches (org_id, id, project_id, runtime_id, area, package, agent, is_on, every, month_usd, set_at)
    select ${org}, case when i = 1 then ${watch}::uuid else gen_random_uuid() end, ${id}, ${runtime}, 'finance', 'refund', 'agent-' || i, false, 'day', 20, ${at} from generate_series(1, ${n('studio_agent_watches')}::int) i`
  await s`insert into studio_watch_months (org_id, watch_id, project_id, month, usd) select ${org}, ${watch}, ${id}, date '2000-01-01' + i * interval '1 month', 1 from generate_series(1, ${n('studio_watch_months')}::int) i`
  await s`insert into studio_look_costs (org_id, project_id, month, usd) select ${org}, ${id}, date '2000-01-01' + i * interval '1 month', 1 from generate_series(1, ${n('studio_look_costs')}::int) i`
  const told = Bun.randomUUIDv7()
  await s`insert into studio_finding_chats (org_id, id, kind, name, host, address_encrypted, tells, at_hour, time_zone, set_at) values (${org}, ${told}, 'teams', 'Service', 'example.com', 'x', '{critical}', 8, 'UTC', ${at})`
  await s`insert into studio_finding_sends (org_id, id, chat_id, project_id, what, dedupe_key, made_at) select ${org}, gen_random_uuid(), ${told}, ${id}, 'critical', i::text, ${at} from generate_series(1, ${n('studio_finding_sends')}::int) i`
  await s`insert into studio_findings (org_id, id, project_id, runtime_id, area, group_id, name_encrypted, kind, cause, severity, because, state, first_at, last_at, cases, is_money, versions, examples, opened_at, changed_at)
    select ${org}, case when i = 1 then ${finding}::uuid else gen_random_uuid() end, ${id}, ${runtime}, 'finance', gen_random_uuid(), 'x', 'value', 'rule', 'low', '{few}', 'new', ${at}, ${at}, 1, false, '[]', '[]', ${at}, ${at}
    from generate_series(1, ${n('studio_findings')}::int) i`
  await s`insert into studio_finding_days (org_id, finding_id, project_id, day, cases) select ${org}, ${finding}, ${id}, date '2020-01-01' + i, 1 from generate_series(1, ${n('studio_finding_days')}::int) i`
  await s`insert into studio_finding_runs (org_id, project_id, runtime_id, area, agent, day, runs) select ${org}, ${id}, ${runtime}, 'finance', 'refund', date '2020-01-01' + i, 1 from generate_series(1, ${n('studio_finding_runs')}::int) i`
  await s`insert into studio_finding_events (org_id, id, finding_id, project_id, at, what) select ${org}, gen_random_uuid(), ${finding}, ${id}, ${at}, 'opened' from generate_series(1, ${n('studio_finding_events')}::int) i`
  await s`insert into studio_improve_decisions (org_id, id, project_id, improvement_id, area, group_id, decision, body_encrypted, decided_at)
    select ${org}, gen_random_uuid(), ${id}, gen_random_uuid(), 'finance', gen_random_uuid(), 'refused', 'x', ${at} from generate_series(1, ${n('studio_improve_decisions')}::int)`
  await s`insert into studio_model_tries (org_id, id, set_id, kind, project_id, project_version, agent, work, runtime, area, role, created_at)
    select ${org}, gen_random_uuid(), gen_random_uuid(), 'tests', ${id}, 1, 'refund', repeat('a', 64), 'Finance', 'try-out', 'main', ${at} from generate_series(1, ${n('studio_model_tries')}::int)`
  await s`insert into studio_judge_tries (org_id, id, project_id, created_at, rows_encrypted) select ${org}, gen_random_uuid(), ${id}, ${at}, 'x' from generate_series(1, ${n('studio_judge_tries')}::int)`
  await s`insert into studio_judged_runs (org_id, project_id, order_id, version, runs, left_out, content_encrypted, at) values (${org}, ${id}, gen_random_uuid(), 1, 1, 0, 'x', ${at})`
  await s`insert into studio_answer_marks (org_id, id, project_id, tool_hash, is_right, about, said_encrypted, version, at)
    select ${org}, gen_random_uuid(), ${id}, sha256(i::text::bytea), true, '{}', 'x', 1, ${at} from generate_series(1, ${n('studio_answer_marks')}::int) i`
  await s`insert into studio_try_pins (org_id, id, project_id, place_hash, pin_encrypted, bytes, answered_at, pinned_at, used_at)
    select ${org}, gen_random_uuid(), ${id}, sha256(i::text::bytea), 'x', 1, ${at}, ${at}, ${at} from generate_series(1, ${n('studio_try_pins')}::int) i`

  const key = Bun.randomUUIDv7()
  await s`insert into studio_signing_keys (id, org_id, name, public_key, key_id, created_at, replaced_at) values (${key}, ${org}, 'Key', 'x', ${new Bun.CryptoHasher('sha256').update(id).digest('hex')}, ${at}, ${at})`
  await s`insert into studio_test_reports (id, org_id, project_id, digest, source, report, added_at) select gen_random_uuid(), ${org}, ${id}, ${sum}, 'file', 'xx', ${at} from generate_series(1, ${n('studio_test_reports')}::int)`
  await s`insert into studio_test_numbers (org_id, id, project_id, project_version, digest, source, added_at, problem) select ${org}, gen_random_uuid(), ${id}, 1, ${sum}, 'file', ${at}, 'not_a_report' from generate_series(1, ${n('studio_test_numbers')}::int)`
  const reports = s`(select array_agg(id) as ids from studio_test_reports where project_id = ${id}) r`
  for (const state of ['refused', 'taken_back']) {
    const back = state === 'taken_back' ? at : null
    await s`
      insert into studio_releases (id, org_id, project_id, project_version, package, version, digest, for_tests, state, report_id, asked_at, asked_words, reviewed_at, reviewed_words, statement, signed_with, published_at, file_digest, file_bytes, taken_back_at, taken_back_words)
      select gen_random_uuid(), ${org}, ${id}, 1, ${`p-${id.slice(-12)}`}, '1.' || i || '.0', ${sum}, false, ${state}, r.ids[1 + i % cardinality(r.ids)], ${at}, 'please', ${at}, 'yes', case when ${back !== null} then '{}'::bytea end,
        case when ${back !== null} then ${key}::uuid end, ${back}, case when ${back !== null} then ${sum} end, case when ${back !== null} then 1 end, ${back}, case when ${back !== null} then 'It books twice.' end
      from ${reports}, generate_series(1, ${n('studio_releases')}::int) i`
  }
  // each release names the one before it
  await s`update studio_releases r set before_id = b.before from (select id, lag(id) over (order by state, id) as before from studio_releases where project_id = ${id}) b where r.id = b.id`
  const trial = Bun.randomUUIDv7()
  await s`insert into studio_trials (id, org_id, label, state, place, created_at, ends_at, limit_usd, state_at, ended_at, ended_why, proof) values (${trial}, ${org}, ${id.replaceAll('-', '').slice(-20)}, 'ended', 'x', ${at}, ${at}::timestamptz + interval '1 day', 1, ${at}, ${at}, 'asked', '{}')`
  await s`
    insert into studio_hosted (id, org_id, label, region, state, size, image, created_at, key_at, settings, state_at, ended_at, ended_why, proof)
    values (${Bun.randomUUIDv7()}, ${org}, ${id.replaceAll('-', '').slice(-20)}, 'eu', 'ended', 'small', 'x', ${at}, ${at}, 'areas: {}', ${at}, ${at}, 'asked', '{}')`
  await s`insert into studio_trial_releases (org_id, trial_id, release_id, project_id, asked_at, state, problem, plan) select ${org}, ${trial}, id, ${id}, ${at}, 'failed', 'away', '{}' from studio_releases where project_id = ${id} limit 1`
  await s`insert into studio_release_files (org_id, release_id, archive) select ${org}, id, 'x' from studio_releases where project_id = ${id} and state = 'taken_back' limit ${n('studio_release_files')}`
  return id
}

/** How many rows of each table a project has. */
async function rowsOf(id: string): Promise<Record<string, number>> {
  const by: Record<string, unknown> = {
    studio_chat_messages: sql()`chat_id in (select id from studio_chats where project_id = ${id})`,
    studio_chat_readings: sql()`chat_id in (select id from studio_chats where project_id = ${id})`,
    studio_tool_text_proposals: sql()`round_id in (select id from studio_tool_text_rounds where project_id = ${id})`,
    studio_drafts: sql()`chat_id in (select id from studio_chats where project_id = ${id})`,
    studio_try_steps: sql()`try_id in (select id from studio_tries where project_id = ${id})`,
    studio_try_said: sql()`try_id in (select id from studio_tries where project_id = ${id})`,
    studio_round_talks: sql()`round_id in (select id from studio_rounds where project_id = ${id})`,
    studio_store_versions: sql()`entry_id in (select id from studio_store_entries where project_id = ${id})`,
    studio_given_projects: sql()`entry_id in (select id from studio_store_entries where project_id = ${id})`,
    studio_given_versions: sql()`given_id in (select g.id from studio_given_projects g join studio_store_entries e on e.org_id = g.org_id and e.id = g.entry_id where e.project_id = ${id})`,
    studio_release_files: sql()`release_id in (select id from studio_releases where project_id = ${id})`,
  }
  const counts: Record<string, number> = {}
  for (const table of PROJECT_TABLES) counts[table] = (await sql()`select count(*)::int as n from ${sql()(table)} where ${by[table] ?? sql()`project_id = ${id}`}`)[0]!.n
  return counts
}
const orgRows = async (org: string): Promise<Record<string, number>> => {
  const tables = (await sql()`select c.relname as name from pg_class c where c.relkind = 'r' and c.relname like 'studio%' order by 1`) as Array<{ name: string }>
  return Object.fromEntries(await Promise.all(tables.map(async ({ name }) => [name, (await sql()`select count(*)::int as n from ${sql()(name)} where org_id = ${org}`)[0]!.n] as const)))
}
const isThere = async (id: string) => (await sql()`select 1 from studio_projects where id = ${id}`).length === 1

/** From now on the database refuses a statement that takes more rows of a table than one part has, also when they only go along with others. */
async function refuseLargeStatements(): Promise<() => Promise<void>> {
  const s = sql()
  await s.unsafe(`create function test_few_rows() returns trigger language plpgsql as $$ begin
    if (select count(*) from gone) > tg_argv[0]::int then raise exception '% rows of % in one statement', (select count(*) from gone), tg_table_name; end if; return null; end $$`)
  const tables = [...new Set([...PROJECT_TABLES, ...Object.keys(OF_ORG)])]
  for (const table of tables) await s.unsafe(`create trigger test_few_rows after delete on ${table} referencing old table as gone for each statement execute function test_few_rows(${OF_ORG[table] ?? most(table)})`)
  await s.unsafe(`create trigger test_few_changed after update on studio_releases referencing old table as gone for each statement execute function test_few_rows(${most('studio_releases')})`)
  return async () => void (await s.unsafe('drop function test_few_rows() cascade'))
}

beforeAll(async () => {
  w = await orgsWorld()
  c = await twoOrgs(w, 'purge')
  A = c.orgA.id
  B = c.orgB.id
}, 120_000)
afterAll(() => w?.close(), 60_000)

let undo: Array<() => Promise<unknown>> = []
afterEach(async () => {
  for (const one of undo.reverse()) await one()
  undo = []
})

test('every table that hangs on a project goes in parts, or a project has few rows of it', async () => {
  const hanging = (await sql()`
    with recursive hangs as (
      select 'studio_projects'::regclass::oid as id
      union select k.conrelid from pg_constraint k join hangs h on k.confrelid = h.id where k.contype = 'f')
    select id::regclass::text as name from hangs where id <> 'studio_projects'::regclass order by 1`) as Array<{ name: string }>
  expect(hanging.map(({ name }) => name).sort()).toEqual([...PROJECT_TABLES].sort())
  // 1,000 is what takes well under a second also where the server is slow
  expect(PARTS.filter(({ rows }) => rows > 1_000).map(({ table }) => table)).toEqual([])
})

test('what a deletion looks for by a reference has an index in every table of Studio', async () => {
  const slow = (await sql()`
    select k.conrelid::regclass::text || ': ' || pg_get_constraintdef(k.oid) as link from pg_constraint k
    where k.contype = 'f' and k.conrelid::regclass::text like 'studio%' and k.confrelid::regclass::text like 'studio%' and k.confdeltype <> 'a'
      and not exists (
        select 1 from pg_index i where i.indrelid = k.conrelid and (i.indkey::int2[])[0:cardinality(k.conkey) - 1] @> k.conkey
          and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) ~ '^\\([a-z_]+ IS NOT NULL\\)$'))
    order by 1`) as Array<{ link: string }>
  // a Runtime goes only with its organisation, whose orders are gone by then
  expect(slow.map(({ link }) => link)).toEqual(['studio_runtime_orders: FOREIGN KEY (org_id, runtime_id) REFERENCES studio_runtimes(org_id, id) ON DELETE CASCADE'])
})

describe('the daily job', () => {
  test('deletes a project that has more of everything than goes at once, and nothing of another one', async () => {
    const owner = c.members.A.owner.userId!
    const old = await fullProject(A, owner, 'Years of work', long())
    const other = await fullProject(A, owner, 'Still in use', null, () => 3)
    const before = await rowsOf(other)
    expect(Object.entries(await rowsOf(old)).filter(([table, n]) => n < (table in FEW ? 1 : many[table]!))).toEqual([])
    undo.push(await refuseLargeStatements())

    expect(await purgeDeletedProjects(w.t.db, w.clock.now)).toEqual({ gone: 1, failed: [] })
    expect(Object.entries(await rowsOf(old)).filter(([, n]) => n > 0)).toEqual([])
    expect([await isThere(old), await isThere(other)]).toEqual([false, true])
    expect(await rowsOf(other)).toEqual(before)

    // a Runtime that was away for months still hears of what was taken back: the mark stays, without its file
    const marks = (await sql()`
      select r.state, r.project_id, r.report_id, count(*)::int as n, count(f.release_id)::int as files from studio_releases r left join studio_release_files f on f.org_id = r.org_id and f.release_id = r.id
      where r.org_id = ${A} and r.package = ${`p-${old.slice(-12)}`} group by 1, 2, 3`) as unknown[]
    expect(marks).toEqual([{ state: 'taken_back', project_id: null, report_id: null, n: many.studio_releases, files: 0 }])
  })

  test('goes on where it was after a stop, and nobody brings back what is left', async () => {
    const id = await fullProject(A, c.members.A.owner.userId!, 'Half gone', long(), (table) => Math.ceil(many[table]! / 2) + 1)
    const all = await rowsOf(id)
    let transactions = 0
    const stops: InOrg = (fn) => (++transactions > 5 ? Promise.reject(new Error('the machine stopped')) : inOrg(A)(fn))
    expect(await purgeProject(stops, id, () => true).catch((error: Error) => error.message)).toBe('the machine stopped')
    const left = await rowsOf(id)
    expect(PROJECT_TABLES.some((table) => left[table]! < all[table]!)).toBe(true)
    expect(await isThere(id)).toBe(true)

    const path = `/api/v1/orgs/${A}/studio/projects`
    const answer = await w.call(c.members.A.owner, 'POST', `${path}/${id}/bring-back`)
    expect([answer.status, answer.body]).toMatchObject([404, { error: { code: 'not_found', message: 'This project does not exist.' } }])
    expect(StudioProjectList.parse((await w.call(c.members.A.owner, 'GET', `${path}?deleted=true`)).body).projects).toEqual([])

    expect(await purgeDeletedProjects(w.t.db, w.clock.now)).toEqual({ gone: 1, failed: [] })
    expect([await isThere(id), Object.values(await rowsOf(id)).every((n) => n === 0)]).toEqual([false, true])
  })

  test('one that cannot go keeps no other from it, and the job says that it failed', async () => {
    // more of them than one page has, the first and the oldest of all, and others after them in both organisations
    const stuck = await emptyProject(A, 'Stuck', long(400))
    const bad = await Promise.all(Array.from({ length: 100 }, (_, n) => emptyProject(A, `Stuck ${n}`, long(300))))
    const others = [await emptyProject(A, 'After it', long(200)), await emptyProject(B, 'Of others', long(100)), await emptyProject(B, 'The newest', long())]
    await sql().unsafe(`create function test_stuck() returns trigger language plpgsql as $$ begin if old.title like 'Stuck%' then raise exception 'this one stays'; end if; return old; end $$`)
    await sql().unsafe('create trigger test_stuck before delete on studio_projects for each row execute function test_stuck()')
    const release = async () => void (await sql().unsafe('drop function if exists test_stuck() cascade'))
    undo.push(release)

    const registry = new JobRegistry()
    registerStudioJobs(registry)
    const log = createCapturingLogger()
    const run = () => registry.get(STUDIO_PURGE_JOB)!.handler({}, { log: log.logger, db: w.t.db, queue: createJobQueue(w.t.db), now: () => new Date(w.clock.now), signal: new AbortController().signal } as unknown as JobContext)
    expect(await run().then(() => null, (error: Error) => error.message)).toBe('101 deleted projects of Studio could not be deleted for good')
    expect(await Promise.all(others.map(isThere))).toEqual([false, false, false])
    expect(await isThere(stuck)).toBe(true)

    await release()
    await run()
    expect((await Promise.all([stuck, ...bad].map(isThere))).filter(Boolean)).toEqual([])
  })

  test('waits an hour after the last moment at which somebody can bring one back', async () => {
    const id = await emptyProject(A, 'At the last moment', new Date(w.clock.now - L.deletedDays * DAY))
    const registry = new JobRegistry()
    registerStudioJobs(registry)
    const runAt = (at: number) => registry.get(STUDIO_PURGE_JOB)!.handler({}, { log: createCapturingLogger().logger, db: w.t.db, queue: createJobQueue(w.t.db), now: () => new Date(at), signal: new AbortController().signal } as unknown as JobContext)
    const path = `/api/v1/orgs/${A}/studio/projects`
    const listed = async () => StudioProjectList.parse((await w.call(c.members.A.owner, 'GET', `${path}?deleted=true`)).body).projects.map((project) => project.id)

    expect(await listed()).toEqual([id])
    await runAt(w.clock.now + HOUR)
    expect(await isThere(id)).toBe(true)
    w.clock.now += 1
    expect(await listed()).toEqual([])
    expect((await w.call(c.members.A.owner, 'POST', `${path}/${id}/bring-back`)).status).toBe(404)
    w.clock.now -= 1
    expect((await w.call(c.members.A.owner, 'POST', `${path}/${id}/bring-back`)).status).toBe(200)
    expect(await purgeDeletedProjects(w.t.db, w.clock.now + 40 * DAY)).toEqual({ gone: 0, failed: [] })

    await sql()`update studio_projects set deleted_at = ${new Date(w.clock.now - L.deletedDays * DAY)} where id = ${id}`
    await runAt(w.clock.now + HOUR + 1)
    expect(await isThere(id)).toBe(false)
  })

  test('ends at once without a database, and when another worker has taken it over', async () => {
    const ids = [await emptyProject(A, 'First', long(50)), await emptyProject(A, 'Second', long(49))]
    let asked = 0
    const failing = (error: Error) => ({ ...w.t.db, system: w.t.db.system.bind(w.t.db), withOrg: () => (asked++, Promise.reject(error)) }) as unknown as Db
    expect(await purgeDeletedProjects(failing(new DbPoolTimeoutError('studio.projects.purge', 10)), w.clock.now).then(() => null, (error: Error) => error.name)).toBe('DbPoolTimeoutError')
    expect(asked).toBe(1)
    // but a statement that took too long is the matter of one project
    expect((await purgeDeletedProjects(failing(new DbStatementTimeoutError('studio.projects.purge')), w.clock.now)).failed.map(({ id }) => id)).toEqual(ids)
    expect(await purgeDeletedProjects(w.t.db, w.clock.now, AbortSignal.abort())).toEqual({ gone: 0, failed: [] })
    expect(await Promise.all(ids.map(isThere))).toEqual([true, true])
    expect(await purgeDeletedProjects(w.t.db, w.clock.now)).toEqual({ gone: 2, failed: [] })
  })

  test('leaves one alone that somebody brought back after the job had found it', async () => {
    const id = await fullProject(A, c.members.A.owner.userId!, 'Brought back', null, () => 3)
    const before = await rowsOf(id)
    const isDue = (_tx: OrgTx, deletedAt: Date | null) => deletedAt !== null
    expect(await purgeProject(inOrg(A), id, isDue)).toBe(false)
    expect(await rowsOf(id)).toEqual(before)
    // and another organisation's is nobody's
    expect(await purgeProject(inOrg(B), id, () => true)).toBe(false)
    expect(await rowsOf(id)).toEqual(before)
  })
})

describe('the deletion of an organisation', () => {
  test('empties its Studio in parts before its row goes', async () => {
    const owner = c.members.B.owner.userId!
    await fullProject(B, owner, 'Years of work', null)
    await fullProject(B, owner, 'Deleted yesterday', long(1), () => 3)
    const [runtime] = (await sql()`select id from studio_runtimes where org_id = ${B} limit 1`) as Array<{ id: string }>
    await sql()`insert into studio_runtime_numbers (org_id, runtime_id, day, area, package, started, done, failed, canceled, overdue, cost_usd, told_at) select ${B}, ${runtime!.id}, '2026-01-01'::date + i, 'live', 'refund', 1, 1, 0, 0, 0, 0, now() from generate_series(1, 4100) i`
    await sql()`insert into studio_runtime_nonces (org_id, runtime_id, nonce, until) select ${B}, ${runtime!.id}, 'nonce-of-the-runtime-' || i, now() from generate_series(1, 4100) i`
    await sql()`insert into studio_runtime_agent_numbers (org_id, runtime_id, day, area, package, agent, runs, failed, cost_usd, told_at) select ${B}, ${runtime!.id}, '2026-01-01'::date + i, 'live', 'refund', 'booker', 1, 0, 0, now() from generate_series(1, 4100) i`
    await sql()`insert into studio_runtime_agents (org_id, runtime_id, area, package, agent, known_since, told_at) select ${B}, ${runtime!.id}, 'live', 'refund', 'booker-' || i, now(), now() from generate_series(1, 4100) i`
    await sql()`insert into studio_runtime_areas (org_id, runtime_id, area, waiting, told_at) select ${B}, ${runtime!.id}, 'area-' || i, 1, now() from generate_series(1, 4100) i`
    await sql()`insert into studio_proof_days (org_id, runtime_id, area, day, is_whole, told_at) select ${B}, ${runtime!.id}, 'live', '2026-01-01'::date + i, true, now() from generate_series(1, 4100) i`
    await sql()`insert into studio_registry_folders (id, org_id, name, name_key) values (gen_random_uuid(), ${B}, 'Travel', 'travel')`
    await sql()`insert into studio_registry_outside (id, org_id, name, platform, purpose, does, sees, folder_id, created_at, changed_at) select gen_random_uuid(), ${B}, 'Agent ' || i, 'p', 'x', 'answers', 'nothing', f.id, now(), now() from studio_registry_folders f, generate_series(1, 900) i where f.org_id = ${B}`
    await sql()`insert into studio_registry_fields (org_id, id, name, name_key, kind, changed_at) values (${B}, gen_random_uuid(), 'Room', 'room', 'text', now())`
    await sql()`insert into studio_registry_values (org_id, id, outside_id, name, name_key, vals, changed_at) select ${B}, gen_random_uuid(), o.id, 'Note ' || i, 'note ' || i, array['1'], now() from studio_registry_outside o, generate_series(1, 3) i where o.org_id = ${B}`
    await sql()`insert into studio_registry_value_history (org_id, value_id, revision, name, vals, changed_at) select ${B}, v.id, 1, v.name, v.vals, now() from studio_registry_values v where v.org_id = ${B} and v.outside_id is not null`
    await sql()`insert into studio_registry_views (id, org_id, user_id, name, name_key, query, created_at) values (gen_random_uuid(), ${B}, ${owner}, 'Mine', 'mine', '{}', now())`
    undo.push(await refuseLargeStatements())

    registerStudioDeletionStep()
    const names = stepsFor('org').map((step) => step.name)
    expect(names.indexOf(STUDIO_ORG_DELETION_STEP)).toBeGreaterThan(0)
    expect(names.indexOf(STUDIO_ORG_DELETION_STEP)).toBeLessThan(names.indexOf('rows'))
    expect([...stepsFor('user'), ...stepsFor('workspace')].map((step) => step.name)).not.toContain(STUDIO_ORG_DELETION_STEP)
    const run = (name = STUDIO_ORG_DELETION_STEP) => stepsFor('org').find((step) => step.name === name)!.run({ request: { subjectType: 'org', subjectId: B, subjectOrgId: B }, deps: { db: w.t.db } } as unknown as DeletionStepContext)

    // somebody restored it meanwhile
    const before = await orgRows(B)
    expect(await run().then(() => null, (error: Error) => error.message)).toContain('the organisation is not deleted')
    expect(await orgRows(B)).toEqual(before)

    const others = await orgRows(A)
    await sql()`update organizations set deleted_at = now() where id = ${B}`
    expect(await run()).toEqual({ projects_deleted: 2 })
    // once more, as after a stop
    expect(await run()).toEqual({ projects_deleted: 0 })
    const left = Object.entries(await orgRows(B)).filter(([, n]) => n > 0).map(([table]) => table)
    expect(left).toEqual(['studio_decision_tables', 'studio_finding_chats', 'studio_given_projects', 'studio_hosted', 'studio_judges', 'studio_mail_designs', 'studio_registry_fields', 'studio_registry_folders', 'studio_registry_views', 'studio_runtimes', 'studio_signing_keys', 'studio_store_entries', 'studio_texts', 'studio_trials'])
    expect(await run('rows')).toMatchObject({ organizations: 1 })
    expect(Object.values(await orgRows(B)).every((n) => n === 0)).toBe(true)
    expect(await orgRows(A)).toEqual(others)
  })

  test('without projects there is nothing to do', async () => {
    const o = await twoOrgs(w, 'purge-none')
    await sql()`update organizations set deleted_at = now() where id = ${o.orgA.id}`
    expect(await purgeStudioOf(inOrg(o.orgA.id))).toEqual({ projects: 0 })
  })
})
