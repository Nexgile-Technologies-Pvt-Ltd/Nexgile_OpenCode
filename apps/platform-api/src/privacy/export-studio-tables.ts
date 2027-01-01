/**
 * Studio's tables in an organisation's export: every project with all its versions and files (STU-2), its business map with every
 * decision about it (ONT-6), its sets of settled cases (EVL-4), the tests that Runtimes proposed for it (QUA-3), the connected Runtimes with their numbers (STU-12), and a project's folder
 * in a repository with the commits of its versions (STU-11), its releases with the reports of their tests and the public keys (STU-8), and the
 * app store of the organisation with what each project was made from (#1775), its shared texts and skills with where they came from (#1771, LIB-2, BLD-7), its judges (QUA-1), and what it noted about its agents
 * (LIB-1), as `tables/studio_*.jsonl`. A private key is in none of them, and a signed file is what the files, the report and the statement make.
 *
 * They are read for the person who asked: a project that only some people see (ORG-1) and what hangs on it is left out when they are none of
 * them, and the notes of the export say how many there are (`shutProjectsNote`).
 *
 * What a checksum or a signature is about is written as it is (`exact`): a business system often has a column that is called `token`, and the
 * rule that hides secrets would change it. A package holds no secrets, and whoever may ask for the export reads all of this in Studio.
 * The types only of export-tables.ts are used here: it takes these in.
 */
import type { TableFile } from './export-tables.ts'

type Row = Record<string, unknown>
const id = (after: Row | null, key: string) => (after ? (after[key] as string) : null)
const number = (after: Row | null, key: string) => (after ? (after[key] as number) : null)

export const STUDIO_TABLE_FILES: Record<string, TableFile> = {
  studio_projects: {
    columns: ['id', 'org_id', 'title', 'description', 'version', 'file_count', 'size_bytes', 'stored_bytes', 'created_by', 'created_at', 'updated_at', 'deleted_at', 'deleted_by', 'access', 'unit_id', 'branch_of', 'branch_name'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_projects')<Row>`
      select id, org_id, title, description, version, file_count, size_bytes, stored_bytes::float8 as stored_bytes, created_by, created_at, updated_at, deleted_at, deleted_by, access, unit_id, branch_of, branch_name
      from studio_projects where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // BLD-8: from where each branch was made, and what holds for it
  studio_branches: {
    columns: ['org_id', 'project_id', 'made_from', 'made_from_name', 'made_from_version', 'main_version', 'own_version', 'ahead_before', 'counted_own', 'counted_main', 'ahead_then', 'behind_then', 'is_protected', 'may_release', 'made_by', 'made_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_branches')<Row>`
      select org_id, project_id, made_from, made_from_name, made_from_version, main_version, own_version, ahead_before, counted_own, counted_main, ahead_then, behind_then, is_protected, may_release, made_by, made_at
      from studio_branches where org_id = ${tx.orgId} and (${id(after, 'project_id')}::uuid is null or project_id > ${id(after, 'project_id')}::uuid) order by project_id limit ${limit}`,
  },
  // BLD-9: what was brought from one branch into another. `decisions` says for each place that both had changed whose words were taken, and has no words of the package
  studio_promotions: {
    columns: [
      'id', 'org_id', 'project_id', 'source_id', 'source_name', 'source_version', 'target_id', 'target_name', 'target_before', 'target_version', 'way', 'state', 'message', 'decisions', 'deciders',
      'changed_count', 'approved_before', 'request', 'asked_by', 'asked_at', 'ended_by', 'ended_at', 'undone_version', 'undone_by', 'undone_at',
    ],
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_promotions')<Row>`
      select id, org_id, project_id, source_id, source_name, source_version, target_id, target_name, target_before, target_version, way, state, message, decisions, to_jsonb(deciders) as deciders,
        changed_count, approved_before, request, asked_by, asked_at, ended_by, ended_at, undone_version, undone_by, undone_at
      from studio_promotions where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_promotion_answers: {
    columns: ['org_id', 'promotion_id', 'project_id', 'user_id', 'said', 'note', 'at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_promotion_answers')<Row>`
      select org_id, promotion_id, project_id, user_id, said, note, at from studio_promotion_answers where org_id = ${tx.orgId}
        and (${id(after, 'promotion_id')}::uuid is null or (promotion_id, user_id) > (${id(after, 'promotion_id')}::uuid, ${id(after, 'user_id')}::uuid)) order by promotion_id, user_id limit ${limit}`,
  },
  // BLD-9: the ways of the organisation, which one a project goes, and which places of its files belong to the step
  studio_ways: {
    columns: ['id', 'org_id', 'name', 'is_default', 'steps', 'version', 'made_by', 'made_at', 'changed_by', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_ways')<Row>`
      select id, org_id, name, is_default, steps, version, made_by, made_at, changed_by, changed_at from studio_ways where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_project_ways: {
    columns: ['org_id', 'project_id', 'way_id', 'set_by', 'set_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_project_ways')<Row>`
      select org_id, project_id, way_id, set_by, set_at from studio_project_ways where org_id = ${tx.orgId} and (${id(after, 'project_id')}::uuid is null or project_id > ${id(after, 'project_id')}::uuid) order by project_id limit ${limit}`,
  },
  studio_step_values: {
    columns: ['id', 'org_id', 'project_id', 'file', 'path', 'added_by', 'added_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_step_values')<Row>`
      select id, org_id, project_id, file, path, added_by, added_at from studio_step_values where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // ORG-1: who may see and change it, with the groups that the organisation made
  studio_project_people: {
    columns: ['id', 'org_id', 'project_id', 'user_id', 'group_id', 'directory_group_id', 'may', 'how', 'reason', 'added_by', 'added_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_project_people')<Row>`
      select id, org_id, project_id, user_id, group_id, directory_group_id, may, how, reason, added_by, added_at
      from studio_project_people where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  org_groups: {
    columns: ['id', 'org_id', 'name', 'description', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_groups')<Row>`
      select id, org_id, name::text as name, description, created_by, created_at, updated_at
      from org_groups where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  org_group_members: {
    columns: ['org_id', 'group_id', 'user_id', 'added_by', 'added_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_group_members')<Row>`
      select org_id, group_id, user_id, added_by, added_at from org_group_members where org_id = ${tx.orgId}
        and (${id(after, 'group_id')}::uuid is null or (group_id, user_id) > (${id(after, 'group_id')}::uuid, ${id(after, 'user_id')}::uuid))
      order by group_id, user_id limit ${limit}`,
  },
  // CTL-3: the roles that the organisation put together itself, and who has them
  org_roles: {
    columns: ['org_id', 'id', 'name', 'description', 'made_from', 'rights', 'known', 'version', 'created_by', 'created_at', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_roles')<Row>`
      select org_id, id, name::text as name, description, made_from, rights, known, version, created_by, created_at, updated_by, updated_at
      from org_roles where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  org_role_grants: {
    columns: ['org_id', 'id', 'role_id', 'user_id', 'group_id', 'directory_group_id', 'token_id', 'given_by', 'given_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_role_grants')<Row>`
      select org_id, id, role_id, user_id, group_id, directory_group_id, token_id, given_by, given_at
      from org_role_grants where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // CTL-6: the named sets of rules, and where each one holds
  org_rule_sets: {
    columns: ['org_id', 'id', 'name', 'description', 'ready', 'rules', 'version', 'created_by', 'created_at', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_rule_sets')<Row>`
      select org_id, id, name::text as name, description, ready, rules, version, created_by, created_at, updated_by, updated_at
      from org_rule_sets where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  org_rule_set_places: {
    columns: ['org_id', 'id', 'set_id', 'repository_id', 'group_id', 'directory_group_id', 'workspace_id', 'task', 'automation_id', 'door', 'given_by', 'given_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_rule_set_places')<Row>`
      select org_id, id, set_id, repository_id, group_id, directory_group_id, workspace_id, task, automation_id, door, given_by, given_at
      from org_rule_set_places where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // CTL-8: whose secrets of their own there are, for what each one is, and what the organisation allows. Never a value
  personal_secrets: {
    columns: ['org_id', 'id', 'user_id', 'name', 'everywhere', 'ends_at', 'version', 'created_at', 'updated_at', 'used_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_personal_secrets')<Row>`
      select org_id, id, user_id, name, everywhere, ends_at, version, created_at, updated_at, used_at
      from personal_secrets where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  personal_secret_places: {
    columns: ['org_id', 'id', 'secret_id', 'workspace_id', 'repository_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_personal_secret_places')<Row>`
      select org_id, id, secret_id, workspace_id, repository_id
      from personal_secret_places where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  personal_secret_rules: {
    columns: ['org_id', 'allowed', 'names', 'wins', 'version', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_personal_secret_rules')<Row>`
      select org_id, allowed, names, wins, version, updated_by, updated_at from personal_secret_rules where org_id = ${tx.orgId} and ${id(after, 'org_id')}::uuid is null limit ${limit}`,
  },
  // MCH-13: the sign-ins to cloud accounts, for what each one is, and for which threads there was a token; the keys that sign are the platform's
  identity_names: {
    columns: ['org_id', 'name', 'taken_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_identity_names')<Row>`
      select org_id, name, taken_at from identity_names where org_id = ${tx.orgId} and ${id(after, 'org_id')}::uuid is null limit ${limit}`,
  },
  cloud_sign_ins: {
    columns: ['org_id', 'id', 'name', 'settings', 'audience', 'minutes', 'outside', 'version', 'created_by', 'created_at', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cloud_sign_ins')<Row>`
      select org_id, id, name, settings, audience, minutes, outside, version, created_by, created_at, updated_by, updated_at
      from cloud_sign_ins where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  cloud_sign_in_places: {
    columns: ['org_id', 'id', 'sign_in_id', 'repository_id', 'rule_set_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cloud_sign_in_places')<Row>`
      select org_id, id, sign_in_id, repository_id, rule_set_id
      from cloud_sign_in_places where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  cloud_sign_in_uses: {
    columns: ['org_id', 'sign_in_id', 'workspace_id', 'thread', 'subject', 'first_at', 'last_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cloud_sign_in_uses')<Row>`
      select org_id, sign_in_id, workspace_id, thread, subject, first_at, last_at from cloud_sign_in_uses
      where org_id = ${tx.orgId} and (${id(after, 'sign_in_id')}::uuid is null or (sign_in_id, workspace_id, thread) > (${id(after, 'sign_in_id')}::uuid, ${id(after, 'workspace_id')}::uuid, ${id(after, 'thread')}::text)) order by sign_in_id, workspace_id, thread limit ${limit}`,
  },
  // CTL-13: the rules for messages, and the record of what they found. The secret of a service and the words of an excerpt stay out
  org_message_rules: {
    columns: ['org_id', 'id', 'name', 'what', 'action', 'is_on', 'set_id', 'version', 'created_by', 'created_at', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_message_rules')<Row>`
      select org_id, id, name::text as name, what, action, is_on, set_id, version, created_by, created_at, updated_by, updated_at
      from org_message_rules where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  org_message_rules_for_all: {
    columns: ['org_id', 'contact', 'exceptions', 'excerpts', 'version', 'updated_by', 'updated_at'],
    page: async (tx, after) =>
      after ? [] : tx.named('privacy.export_t_org_message_rules_for_all')<Row>`select org_id, contact, exceptions, excerpts, version, updated_by, updated_at from org_message_rules_for_all where org_id = ${tx.orgId}`,
  },
  message_rule_hits: {
    columns: ['org_id', 'id', 'at', 'rule_id', 'rule_name', 'kind', 'count', 'outcome', 'place', 'user_id', 'workspace_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_message_rule_hits')<Row>`
      select org_id, id, at, rule_id, rule_name, kind, count, outcome, place, user_id, workspace_id
      from message_rule_hits where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  message_rule_days: {
    columns: ['org_id', 'rule_id', 'day', 'hits', 'calls', 'failed', 'took_ms'],
    page: (tx, after, limit) => tx.named('privacy.export_t_message_rule_days')<Row>`
      select org_id, rule_id, to_char(day, 'YYYY-MM-DD') as day, hits, calls, failed, took_ms from message_rule_days
      where org_id = ${tx.orgId} and (${id(after, 'rule_id')}::uuid is null or (rule_id, day) > (${id(after, 'rule_id')}::uuid, ${id(after, 'day')}::date)) order by message_rule_days.rule_id, message_rule_days.day limit ${limit}`,
  },
  // CTL-14: which plugins are allowed, the list, its marketplaces and versions. The files of a version are a public or an own repository's, or what somebody handed over
  org_plugin_rules: {
    columns: ['org_id', 'allowed', 'revision', 'changed_by', 'changed_at'],
    page: async (tx, after) => (after ? [] : tx.named('privacy.export_t_org_plugin_rules')<Row>`select org_id, allowed, revision, changed_by, changed_at from org_plugin_rules where org_id = ${tx.orgId}`),
  },
  org_plugin_marketplaces: {
    columns: ['org_id', 'id', 'address', 'ref', 'path', 'name', 'standing', 'left_out', 'read_at', 'created_by', 'created_at', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_plugin_marketplaces')<Row>`
      select org_id, id, address, ref, path, name, standing, left_out, read_at, created_by, created_at, updated_by, updated_at
      from org_plugin_marketplaces where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  org_plugins: {
    columns: ['org_id', 'id', 'name', 'description', 'standing', 'own_standing', 'came', 'file_name', 'address', 'ref', 'path', 'marketplace_id', 'used', 'newest', 'created_by', 'created_at', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_plugins')<Row>`
      select org_id, id, name, description, standing, own_standing, came, file_name, address, ref, path, marketplace_id, used, newest, created_by, created_at, updated_by, updated_at
      from org_plugins where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  org_plugin_versions: {
    columns: ['org_id', 'plugin_id', 'number', 'version', 'commit_id', 'sha256', 'bytes', 'brings', 'found_by', 'found_at', 'taken_by', 'taken_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_plugin_versions')<Row>`
      select org_id, plugin_id, number, version, commit_id, sha256, bytes, brings, found_by, found_at, taken_by, taken_at from org_plugin_versions
      where org_id = ${tx.orgId} and (${id(after, 'plugin_id')}::uuid is null or (plugin_id, number) > (${id(after, 'plugin_id')}::uuid, ${id(after, 'number')}::int)) order by plugin_id, number limit ${limit}`,
  },
  // ORG-3: the units of the organisation, and who has a place in one
  org_units: {
    columns: ['id', 'org_id', 'parent_id', 'path', 'name', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_units')<Row>`
      select id, org_id, parent_id, to_jsonb(path) as path, name::text as name, created_by, created_at, updated_at
      from org_units where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  org_unit_people: {
    columns: ['id', 'org_id', 'unit_id', 'user_id', 'group_id', 'directory_group_id', 'may', 'added_by', 'added_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_unit_people')<Row>`
      select id, org_id, unit_id, user_id, group_id, directory_group_id, may, added_by, added_at
      from org_unit_people where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // RDY-1: which new parts the organisation began with and turned on, and which ones it asks for
  org_studio_parts: {
    columns: ['org_id', 'part', 'is_on', 'number', 'from_start', 'reason', 'turned_by', 'turned_at', 'asked_for', 'asked_by', 'asked_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_studio_parts')<Row>`
      select org_id, part, is_on, number, from_start, reason, turned_by, turned_at, asked_for, asked_by, asked_at from org_studio_parts
      where org_id = ${tx.orgId} and (${id(after, 'part')}::text is null or part > ${id(after, 'part')}::text) order by part limit ${limit}`,
  },
  org_unit_rules: {
    columns: ['org_id', 'unit_id', 'layer', 'number', 'models', 'connections_only', 'connections_not', 'month_usd', 'approver_of_unit', 'content', 'written_by', 'written_at', 'reason', 'limits'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_unit_rules')<Row>`
      select org_id, unit_id, layer, number, to_jsonb(models) as models, to_jsonb(connections_only) as connections_only, to_jsonb(connections_not) as connections_not, month_usd::text as month_usd, approver_of_unit, content, written_by, written_at, reason, limits
      from org_unit_rules where org_id = ${tx.orgId}
        and (${id(after, 'layer')}::text is null or (coalesce(unit_id, org_id), layer, number) > (coalesce(${id(after, 'unit_id')}::uuid, org_id), ${id(after, 'layer')}::text, ${number(after, 'number')}::int))
      order by coalesce(unit_id, org_id), layer, number limit ${limit}`,
  },
  // BLD-10: how a limit is divided between the Runtimes. What one of them keeps back is not told here either
  studio_limit_shares: {
    columns: ['org_id', 'limit_id', 'runtime_id', 'share', 'number', 'target', 'holds', 'used', 'wants', 'used_until', 'told_at', 'leaves_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_limit_shares')<Row>`
      select s.org_id, s.limit_id, s.runtime_id, s.share::text as share, s.number, s.target::text as target, s.holds::text as holds, case when k.is_told then s.used::text end as used, case when k.is_told then s.wants::text end as wants, s.used_until, s.told_at, s.leaves_at
      from studio_limit_shares s left join studio_runtimes t on t.org_id = s.org_id and t.id = s.runtime_id
        cross join lateral (select t.id is not null and not (case when s.limit_id like '%-runs' then 'runs' else 'cost' end = any(t.keeps_back)) as is_told) k
      where s.org_id = ${tx.orgId}
        and (${id(after, 'limit_id')}::text is null or (s.limit_id, s.runtime_id) > (${id(after, 'limit_id')}::text, ${id(after, 'runtime_id')}::uuid))
      order by s.limit_id, s.runtime_id limit ${limit}`,
  },
  // ORG-4: what somebody locked, and who asks to unlock it
  studio_project_locks: {
    columns: ['id', 'org_id', 'project_id', 'path', 'reason', 'version', 'locked_by', 'locked_at', 'until', 'ended_at', 'ended_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_project_locks')<Row>`
      select id, org_id, project_id, path, reason, version, locked_by, locked_at, until, ended_at, ended_by
      from studio_project_locks where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_unlock_asks: {
    columns: ['org_id', 'project_id', 'lock_id', 'user_id', 'words', 'asked_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_unlock_asks')<Row>`
      select org_id, project_id, lock_id, user_id, words, asked_at from studio_unlock_asks where org_id = ${tx.orgId}
        and (${id(after, 'lock_id')}::uuid is null or (lock_id, user_id) > (${id(after, 'lock_id')}::uuid, ${id(after, 'user_id')}::uuid))
      order by lock_id, user_id limit ${limit}`,
  },
  studio_access_settings: {
    columns: ['org_id', 'new_projects', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_access_settings')<Row>`
      select org_id, new_projects, updated_by, updated_at from studio_access_settings where org_id = ${tx.orgId} and ${after === null} limit ${limit}`,
  },
  studio_versions: {
    columns: ['org_id', 'project_id', 'version', 'made_by', 'created_by', 'created_at', 'message', 'based_on', 'joined', 'restored_from', 'file_count', 'size_bytes', 'changed_count', 'written_by', 'stands_for', 'kept_for', 'token_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_versions')<Row>`
      select org_id, project_id, version, made_by, created_by, created_at, message, based_on, joined, restored_from, file_count, size_bytes, changed_count, to_jsonb(written_by) as written_by, stands_for, to_jsonb(kept_for) as kept_for, token_id
      from studio_versions where org_id = ${tx.orgId}
        and (${id(after, 'project_id')}::uuid is null or (project_id, version) > (${id(after, 'project_id')}::uuid, ${number(after, 'version')}::int))
      order by project_id, version limit ${limit}`,
  },
  studio_files: {
    columns: ['org_id', 'project_id', 'path', 'from_version', 'to_version', 'content', 'sha256', 'size_bytes'],
    // the sum beside it, the digest of a release and its signature are about these very bytes
    exact: ['content'],
    // a file can have 1 MB
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_files')<Row>`
      select org_id, project_id, path, from_version, to_version, content, sha256, size_bytes
      from studio_files where org_id = ${tx.orgId}
        and (${id(after, 'project_id')}::uuid is null
          or (project_id, path, from_version) > (${id(after, 'project_id')}::uuid, ${id(after, 'path')}::text collate "C", ${number(after, 'from_version')}::int))
      order by project_id, path, from_version limit ${limit}`,
  },
  studio_git_links: {
    columns: ['org_id', 'project_id', 'repository_id', 'folder', 'branch', 'mode', 'connected_by', 'connected_at', 'place', 'request', 'others', 'problem', 'decision', 'decided_by', 'pushed_commit', 'pushed_by', 'looked_at', 'outside'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_git_links')<Row>`
      select org_id, project_id, repository_id, folder, branch, mode, connected_by, connected_at, place, request, others, problem, decision, decided_by, pushed_commit, pushed_by, looked_at, outside from studio_git_links
      where org_id = ${tx.orgId} and (${id(after, 'project_id')}::uuid is null or project_id > ${id(after, 'project_id')}::uuid)
      order by project_id limit ${limit}`,
  },
  studio_git_commits: {
    columns: ['org_id', 'project_id', 'version', 'read_commit', 'read_author', 'written_commit', 'within'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_git_commits')<Row>`
      select org_id, project_id, version, read_commit, read_author, written_commit, within from studio_git_commits where org_id = ${tx.orgId}
        and (${id(after, 'project_id')}::uuid is null or (project_id, version) > (${id(after, 'project_id')}::uuid, ${number(after, 'version')}::int))
      order by project_id, version limit ${limit}`,
  },
  studio_maps: {
    columns: ['org_id', 'project_id', 'version', 'people_for_final'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_maps')<Row>`
      select org_id, project_id, version, people_for_final from studio_maps
      where org_id = ${tx.orgId} and (${id(after, 'project_id')}::uuid is null or project_id > ${id(after, 'project_id')}::uuid)
      order by project_id limit ${limit}`,
  },
  studio_map_entries: {
    columns: ['org_id', 'project_id', 'kind', 'entry_id', 'in_package', 'state', 'revision', 'content', 'digest', 'about', 'counts_from', 'title', 'owner', 'risk', 'rank', 'alone', 'sources', 'updated_at'],
    // its digest is what people approved
    exact: ['content'],
    // an entry can have as much as a file
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_map_entries')<Row>`
      select org_id, project_id, kind, entry_id, in_package, state, revision, content, digest, about, counts_from, title, owner, risk, rank, alone, to_jsonb(sources) as sources, updated_at
      from studio_map_entries where org_id = ${tx.orgId}
        and (${id(after, 'project_id')}::uuid is null
          or (project_id, kind, entry_id) > (${id(after, 'project_id')}::uuid, ${id(after, 'kind')}::text, ${id(after, 'entry_id')}::text collate "C"))
      order by project_id, kind, entry_id limit ${limit}`,
  },
  studio_map_decisions: {
    columns: ['id', 'org_id', 'project_id', 'kind', 'entry_id', 'decision', 'digest', 'digest_after', 'revision', 'person_id', 'decided_at', 'note', 'version'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_map_decisions')<Row>`
      select id, org_id, project_id, kind, entry_id, decision, digest, digest_after, revision, person_id, decided_at, note, version
      from studio_map_decisions where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // TOL-3: what a model proposed for the texts of tools, and what became of it
  studio_tool_text_rounds: {
    columns: ['id', 'org_id', 'project_id', 'source_kind', 'source_ref', 'language', 'work', 'started_by', 'started_at', 'cost_usd', 'measure', 'measured_at'],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_tool_text_rounds')<Row>`
      select id, org_id, project_id, source_kind, source_ref, language, work, started_by, started_at, trim_scale(cost_usd)::text as cost_usd, measure, measured_at
      from studio_tool_text_rounds where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_tool_text_proposals: {
    columns: ['org_id', 'round_id', 'kind', 'entry_id', 'before', 'state', 'proposal', 'model', 'answered_at', 'decided_by', 'decided_at'],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_tool_text_proposals')<Row>`
      select org_id, round_id, kind, entry_id, before, state, proposal, model, answered_at, decided_by, decided_at from studio_tool_text_proposals where org_id = ${tx.orgId}
        and (${id(after, 'round_id')}::uuid is null
          or (round_id, kind, entry_id) > (${id(after, 'round_id')}::uuid, ${id(after, 'kind')}::text, ${id(after, 'entry_id')}::text collate "C"))
      order by round_id, kind, entry_id limit ${limit}`,
  },
  // STU-12: without the code and the key of a Runtime
  studio_runtimes: {
    columns: ['id', 'org_id', 'name', 'created_by', 'created_at', 'paired_at', 'taken_back_at', 'version', 'last_seen_at', 'said', 'clock_behind_ms', 'unit_id', 'console_address'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_runtimes')<Row>`
      select id, org_id, name, created_by, created_at, paired_at, taken_back_at, version, last_seen_at, said, clock_behind_ms::float8 as clock_behind_ms, unit_id, console_address
      from studio_runtimes where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // HST-1: without its address and its keys, and without what is in the trial, which its people download there
  studio_trials: {
    columns: ['id', 'org_id', 'state', 'place', 'asked_by', 'created_at', 'ready_at', 'ends_at', 'limit_usd', 'spent_usd', 'awake_seconds', 'last_used_at', 'runtime_id', 'runtime_version', 'problem', 'ended_at', 'ended_why', 'ended_by', 'proof'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_trials')<Row>`
      select id, org_id, state, place, asked_by, created_at, ready_at, ends_at, trim_scale(limit_usd)::text as limit_usd, trim_scale(spent_usd)::text as spent_usd, awake_seconds::float8 as awake_seconds, last_used_at,
        runtime_id, runtime_version, problem, ended_at, ended_why, ended_by, proof
      from studio_trials where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // RDY-6: without its keys, its secrets and the settings, in which somebody can have written one, and without what is in the Runtime, of which an Owner takes an export there
  studio_hosted: {
    columns: ['id', 'org_id', 'region', 'state', 'size', 'ordered_by', 'created_at', 'ready_at', 'key_kind', 'key_provider', 'key_at', 'runtime_id', 'runtime_version', 'problem', 'leave_asked_at', 'leave_asked_by', 'export_at', 'export_bytes', 'export_files', 'export_sha256', 'delete_at', 'ended_at', 'ended_why', 'ended_by', 'proof'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted')<Row>`
      select id, org_id, region, state, size, ordered_by, created_at, ready_at, key_kind, key_provider, key_at, runtime_id, runtime_version, problem, leave_asked_at, leave_asked_by, export_at, export_bytes::float8 as export_bytes, export_files,
        export_sha256, delete_at, ended_at, ended_why, ended_by, proof
      from studio_hosted where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_hosted_addresses: {
    columns: ['org_id', 'hosted_id', 'address', 'note', 'added_by', 'added_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted_addresses')<Row>`
      select org_id, hosted_id, address, note, added_by, added_at from studio_hosted_addresses where org_id = ${tx.orgId}
        and (${id(after, 'hosted_id')}::uuid is null or (hosted_id, address) > (${id(after, 'hosted_id')}::uuid, ${id(after, 'address')}::text))
      order by hosted_id, address limit ${limit}`,
  },
  studio_hosted_domains: {
    columns: ['org_id', 'hosted_id', 'name', 'state', 'created_at', 'proven_at', 'problem', 'valid_from', 'valid_until'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted_domains')<Row>`
      select org_id, hosted_id, name, state, created_at, proven_at, problem, valid_from, valid_until from studio_hosted_domains
      where org_id = ${tx.orgId} and (${id(after, 'hosted_id')}::uuid is null or hosted_id > ${id(after, 'hosted_id')}::uuid) order by hosted_id limit ${limit}`,
  },
  // RDY-7: each copy by when and how much, each time that one was brought back, each version and each export; never what is in one, and never the key of a machine
  studio_hosted_copies: {
    columns: ['org_id', 'id', 'hosted_id', 'why', 'state', 'began_at', 'made_at', 'moment', 'until_at', 'bytes', 'rows', 'version', 'deleted_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted_copies')<Row>`
      select org_id, id, hosted_id, why, state, began_at, made_at, moment, until_at, bytes::float8 as bytes, rows::float8 as rows, version, deleted_at from studio_hosted_copies
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_hosted_restores: {
    columns: ['org_id', 'id', 'hosted_id', 'kind', 'state', 'copy_id', 'point_id', 'to_kind', 'to_at', 'asked_by', 'asked_at', 'reason', 'confirmed_by', 'confirmed_at', 'ended_by', 'ended_at', 'begun_at', 'ready_at', 'until_at', 'moment', 'problem', 'result'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted_restores')<Row>`
      select org_id, id, hosted_id, kind, state, copy_id, point_id, to_kind, to_at, asked_by, asked_at, reason, confirmed_by, confirmed_at, ended_by, ended_at, begun_at, ready_at, until_at, moment, problem, result from studio_hosted_restores
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_hosted_updates: {
    columns: ['org_id', 'id', 'hosted_id', 'state', 'from_version', 'to_version', 'is_security', 'announced_at', 'begins_at', 'asked_by', 'asked_at', 'begun_at', 'changed_at', 'ended_at', 'held_ms', 'needs_ms', 'problem', 'result'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted_updates')<Row>`
      select org_id, id, hosted_id, state, from_version, to_version, is_security, announced_at, begins_at, asked_by, asked_at, begun_at, changed_at, ended_at, held_ms, needs_ms, problem, result from studio_hosted_updates
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_hosted_exports: {
    columns: ['org_id', 'id', 'hosted_id', 'state', 'asked_by', 'asked_at', 'made_at', 'bytes', 'files', 'sha256', 'delete_at', 'deleted_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted_exports')<Row>`
      select org_id, id, hosted_id, state, asked_by, asked_at, made_at, bytes::float8 as bytes, files, sha256, delete_at, deleted_at from studio_hosted_exports
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // RDY-8: the uptime with each break and each planned work, and who of Nexgile might look inside. The raw measurements are a download of the page of the state
  studio_hosted_days: {
    columns: ['org_id', 'hosted_id', 'day', 'up', 'down', 'partly'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted_days')<Row>`
      select org_id, hosted_id, day::text as day, up, down, partly from studio_hosted_days
      where org_id = ${tx.orgId} and (${id(after, 'hosted_id')}::uuid is null or (hosted_id, day) > (${id(after, 'hosted_id')}::uuid, ${id(after, 'day')}::date)) order by studio_hosted_days.hosted_id, studio_hosted_days.day limit ${limit}`,
  },
  studio_hosted_windows: {
    columns: ['org_id', 'id', 'hosted_id', 'kind', 'from_at', 'until_at', 'note', 'made_at', 'made_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted_windows')<Row>`
      select org_id, id, hosted_id, kind, from_at, until_at, note, made_at, made_by from studio_hosted_windows
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_hosted_breaks: {
    columns: ['org_id', 'id', 'hosted_id', 'began_at', 'ended_at', 'minutes', 'what', 'places', 'cause', 'cause_text', 'done_text', 'written_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted_breaks')<Row>`
      select org_id, id, hosted_id, began_at, ended_at, minutes, what, places, cause, cause_text, done_text, written_at from studio_hosted_breaks
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_hosted_watch: {
    columns: ['org_id', 'hosted_id', 'used', 'used_at', 'tell_email', 'tell_url', 'tell_by', 'tell_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted_watch')<Row>`
      select org_id, hosted_id, used, used_at, tell_email, tell_url, tell_by, tell_at from studio_hosted_watch
      where org_id = ${tx.orgId} and (${id(after, 'hosted_id')}::uuid is null or hosted_id > ${id(after, 'hosted_id')}::uuid) order by hosted_id limit ${limit}`,
  },
  studio_hosted_doors: {
    columns: ['org_id', 'id', 'hosted_id', 'person_id', 'person_name', 'person_email', 'reason', 'with_texts', 'areas', 'hours', 'state', 'asked_by', 'asked_at', 'opened_at', 'open_until', 'ended_at', 'ended_why', 'looks', 'looked_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_hosted_doors')<Row>`
      select org_id, id, hosted_id, person_id, person_name, person_email, reason, with_texts, areas, hours, state, asked_by, asked_at, opened_at, open_until, ended_at, ended_why, looks, looked_at from studio_hosted_doors
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // what somebody typed in and what came back are gone after 30 days, and are not in it
  studio_runtime_orders: {
    columns: ['id', 'org_id', 'runtime_id', 'kind', 'area', 'project_id', 'project_version', 'state', 'failed', 'created_by', 'token_id', 'created_at', 'taken_at', 'ended_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_runtime_orders')<Row>`
      select id, org_id, runtime_id, kind, area, project_id, project_version, state, failed, created_by, token_id, created_at, taken_at, ended_at
      from studio_runtime_orders where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // STU-10: the same. The steps of a try and what was said to it are encrypted, and are in no export
  studio_tries: {
    columns: ['id', 'org_id', 'project_id', 'group_id', 'start_kind', 'start_id', 'start_step', 'model', 'from_try', 'from_step', 'chat_id', 'chat_turn', 'ended', 'cost_usd', 'pins', 'examples'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_tries')<Row>`
      select id, org_id, project_id, group_id, start_kind, start_id, start_step, model, from_try, from_step, chat_id, chat_turn, ended, trim_scale(cost_usd)::text as cost_usd, pins, examples
      from studio_tries where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_try_said: {
    columns: ['org_id', 'try_id', 'number', 'said_by', 'said_at', 'heard_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_try_said')<Row>`
      select org_id, try_id, number, said_by, said_at, heard_at
      from studio_try_said where org_id = ${tx.orgId} and (${id(after, 'try_id')}::uuid is null or (try_id, number) > (${id(after, 'try_id')}::uuid, ${id(after, 'number')}::int))
      order by try_id, number limit ${limit}`,
  },
  // DAT-6: who said whether an answer was right. The question, the query and the words are encrypted, and are in no export
  studio_answer_marks: {
    columns: ['org_id', 'id', 'project_id', 'try_id', 'person_id', 'is_right', 'what', 'about', 'example', 'version', 'at', 'done_at', 'done_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_answer_marks')<Row>`
      select org_id, id, project_id, try_id, person_id, is_right, what, about, example, version, at, done_at, done_by
      from studio_answer_marks where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // FLW-10: who pinned an answer of a try, and when. The answer is encrypted, and is in no export, as that of the try
  studio_try_pins: {
    columns: ['org_id', 'id', 'project_id', 'user_id', 'bytes', 'from_try', 'answered_at', 'pinned_by', 'pinned_at', 'used_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_try_pins')<Row>`
      select org_id, id, project_id, user_id, bytes, from_try, answered_at, pinned_by, pinned_at, used_at
      from studio_try_pins where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // QUA-4: the same. What was said in a conversation is encrypted, and is in no export
  studio_rounds: {
    columns: ['id', 'org_id', 'project_id', 'users', 'wishes', 'turns', 'at_once', 'seed', 'usd', 'expected_usd', 'cost_usd', 'ended'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_rounds')<Row>`
      select id, org_id, project_id, users, wishes, turns, at_once, seed, trim_scale(usd)::text as usd, trim_scale(expected_usd)::text as expected_usd, trim_scale(cost_usd)::text as cost_usd, ended
      from studio_rounds where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_round_talks: {
    columns: ['org_id', 'round_id', 'place', 'result', 'ended', 'turns', 'reached', 'cost_usd', 'verdict', 'verdict_by', 'verdict_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_round_talks')<Row>`
      select org_id, round_id, place, result, ended, turns, reached, trim_scale(cost_usd)::text as cost_usd, verdict, verdict_by, verdict_at
      from studio_round_talks where org_id = ${tx.orgId} and (${id(after, 'round_id')}::uuid is null or (round_id, place) > (${id(after, 'round_id')}::uuid, ${id(after, 'place')}::int))
      order by round_id, place limit ${limit}`,
  },
  // QUA-5: a look at what goes wrong, and a change that was tried for it. What was tried is encrypted, and is in no export, as that of a round
  studio_wrong_looks: {
    columns: ['id', 'org_id', 'project_id', 'area', 'days', 'usd', 'cost_usd', 'looked', 'cases', 'agent', 'watch_id', 'is_counted', 'ended'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_wrong_looks')<Row>`
      select id, org_id, project_id, area, days, trim_scale(usd)::text as usd, trim_scale(cost_usd)::text as cost_usd, looked, cases, agent, watch_id, is_counted, ended
      from studio_wrong_looks where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_improvements: {
    columns: ['id', 'org_id', 'project_id', 'area', 'group_id', 'is_own', 'ways', 'usd', 'cost_usd', 'ended', 'verdict', 'watch_id', 'is_counted'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_improvements')<Row>`
      select id, org_id, project_id, area, group_id, is_own, ways, trim_scale(usd)::text as usd, trim_scale(cost_usd)::text as cost_usd, ended, verdict, watch_id, is_counted
      from studio_improvements where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // the change and the reason are encrypted: studio-improve-decisions.jsonl has them (studio/improve/privacy.ts)
  studio_improve_decisions: {
    columns: ['id', 'org_id', 'project_id', 'improvement_id', 'area', 'group_id', 'decision', 'version', 'branch_id', 'arrived_version', 'arrived_at', 'decided_by', 'decided_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_improve_decisions')<Row>`
      select id, org_id, project_id, improvement_id, area, group_id, decision, version, branch_id, arrived_version, arrived_at, decided_by, decided_at
      from studio_improve_decisions where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // EVA-7: the sentences are encrypted: studio-findings.jsonl has them (studio/improve/privacy.ts)
  studio_agent_watches: {
    columns: ['id', 'org_id', 'project_id', 'runtime_id', 'area', 'package', 'agent', 'is_on', 'every', 'after_low', 'time_zone', 'month_usd', 'limit_id', 'propose_from', 'version', 'set_by', 'set_at', 'next_at', 'try_at', 'looked_at', 'problem'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_agent_watches')<Row>`
      select id, org_id, project_id, runtime_id, area, package, agent, is_on, every, after_low, time_zone, trim_scale(month_usd)::text as month_usd, limit_id, propose_from, version, set_by, set_at, next_at, try_at, looked_at, problem
      from studio_agent_watches where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_watch_months: {
    columns: ['org_id', 'watch_id', 'project_id', 'month', 'usd'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_watch_months')<Row>`
      select org_id, watch_id, project_id, month::text as month, trim_scale(usd)::text as usd
      from studio_watch_months where org_id = ${tx.orgId} and (${id(after, 'watch_id')}::uuid is null or (watch_id, month) > (${id(after, 'watch_id')}::uuid, ${id(after, 'month')}::date))
      order by watch_id, studio_watch_months.month limit ${limit}`,
  },
  studio_findings: {
    columns: ['id', 'org_id', 'project_id', 'runtime_id', 'area', 'group_id', 'agent', 'kind', 'cause', 'severity', 'because', 'state', 'first_at', 'last_at', 'cases', 'worst', 'is_money', 'proposed_at', 'proposed_tries', 'joined_into', 'given_to', 'until', 'version', 'opened_at', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_findings')<Row>`
      select id, org_id, project_id, runtime_id, area, group_id, agent, kind, cause, severity, because, state, first_at, last_at, cases, worst, is_money, proposed_at, proposed_tries, joined_into, given_to, until::text as until, version, opened_at, changed_at
      from studio_findings where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_finding_days: {
    columns: ['org_id', 'finding_id', 'project_id', 'day', 'cases'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_finding_days')<Row>`
      select org_id, finding_id, project_id, day::text as day, cases
      from studio_finding_days where org_id = ${tx.orgId} and (${id(after, 'finding_id')}::uuid is null or (finding_id, day) > (${id(after, 'finding_id')}::uuid, ${id(after, 'day')}::date))
      order by finding_id, studio_finding_days.day limit ${limit}`,
  },
  studio_finding_runs: {
    columns: ['org_id', 'project_id', 'runtime_id', 'area', 'agent', 'day', 'runs'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_finding_runs')<Row>`
      select org_id, project_id, runtime_id, area, agent, day::text as day, runs
      from studio_finding_runs where org_id = ${tx.orgId} and (${id(after, 'project_id')}::uuid is null
        or (project_id, runtime_id, area, agent, day) > (${id(after, 'project_id')}::uuid, ${id(after, 'runtime_id')}::uuid, ${id(after, 'area')}, ${id(after, 'agent')}, ${id(after, 'day')}::date))
      order by project_id, runtime_id, area, agent, studio_finding_runs.day limit ${limit}`,
  },
  studio_finding_events: {
    columns: ['id', 'org_id', 'finding_id', 'project_id', 'at', 'what', 'details', 'to_user', 'by_user', 'token_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_finding_events')<Row>`
      select id, org_id, finding_id, project_id, at, what, details, to_user, by_user, token_id
      from studio_finding_events where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // EVA-8. Without the address of a chat and the secret of an address: whoever has them can write there
  studio_finding_chats: {
    columns: ['id', 'org_id', 'kind', 'name', 'unit_id', 'host', 'tells', 'at_hour', 'time_zone', 'is_on', 'version', 'set_by', 'set_at', 'sent_on', 'told_until', 'worked_at', 'problem', 'problem_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_finding_chats')<Row>`
      select id, org_id, kind, name, unit_id, host, to_jsonb(tells) as tells, at_hour, time_zone, is_on, version, set_by, set_at, sent_on::text as sent_on, told_until, worked_at, problem, problem_at
      from studio_finding_chats where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_finding_choices: {
    columns: ['org_id', 'user_id', 'every', 'at_hour', 'time_zone', 'of_all', 'version', 'sent_on', 'told_until', 'sent_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_finding_choices')<Row>`
      select org_id, user_id, every, at_hour, time_zone, of_all, version, sent_on::text as sent_on, told_until, sent_at
      from studio_finding_choices where org_id = ${tx.orgId} and (${id(after, 'user_id')}::uuid is null or user_id > ${id(after, 'user_id')}::uuid)
      order by user_id limit ${limit}`,
  },
  studio_watch_limits: {
    columns: ['id', 'org_id', 'month_usd', 'version', 'set_by', 'set_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_watch_limits')<Row>`
      select id, org_id, trim_scale(month_usd)::text as month_usd, version, set_by, set_at
      from studio_watch_limits where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_look_costs: {
    columns: ['org_id', 'project_id', 'month', 'usd'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_look_costs')<Row>`
      select org_id, project_id, month::text as month, trim_scale(usd)::text as usd
      from studio_look_costs where org_id = ${tx.orgId} and (${id(after, 'project_id')}::uuid is null or (project_id, month) > (${id(after, 'project_id')}::uuid, ${id(after, 'month')}::date))
      order by project_id, studio_look_costs.month limit ${limit}`,
  },
  notification_rules: {
    columns: ['org_id', 'type', 'channel', 'set_by', 'set_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_notification_rules')<Row>`
      select org_id, type, channel, set_by, set_at from notification_rules
      where org_id = ${tx.orgId} and (${id(after, 'type')}::text is null or (type, channel) > (${id(after, 'type')}::text, ${id(after, 'channel')}::text))
      order by type, channel limit ${limit}`,
  },
  // EVL-4: without the secret that the ids of the cases are made with
  studio_test_sets: {
    columns: [
      'id', 'org_id', 'project_id', 'title', 'tests_kind', 'tests_id', 'owner_id', 'reading', 'created_by', 'created_at', 'updated_at',
      'sent_id', 'sent', 'is_whole', 'asked_for', 'asked_by', 'asked_at', 'answered', 'answered_by', 'answered_at', 'answered_cases', 'answered_version', 'all_with_release', 'first_id', 'made_in',
    ],
    // how the columns of the file were read, by the names that the business gave them
    exact: ['reading'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_test_sets')<Row>`
      select id, org_id, project_id, title, tests_kind, tests_id, owner_id, reading, created_by, created_at, updated_at,
        sent_id, sent, is_whole, asked_for, asked_by, asked_at, answered, answered_by, answered_at, answered_cases, answered_version, all_with_release, first_id, made_in
      from studio_test_sets where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // the locked cases too: who takes this export out is an Owner
  studio_test_cases: {
    columns: ['org_id', 'project_id', 'set_id', 'case_id', 'state', 'because', 'locked', 'revision', 'input', 'start', 'day', 'said', 'right_answer', 'who_was_right', 'decided_by', 'decided_at', 'note', 'added_by', 'added_at', 'run', 'waits', 'path', 'last_tests', 'made_in', 'decided_in'],
    // a test compares with them, and `run` is the test of a real run
    exact: ['input', 'start', 'said', 'right_answer', 'run'],
    // a run can have some megabytes, and all cases of a project together have a limit (`STUDIO_TESTS_LIMITS.storedBytes`)
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_test_cases')<Row>`
      select org_id, project_id, set_id, case_id, state, because, locked, revision, input, start, to_char(day, 'YYYY-MM-DD') as day, said, right_answer, who_was_right, decided_by, decided_at, note, added_by, added_at, run, waits, path, last_tests, made_in, decided_in
      from studio_test_cases where org_id = ${tx.orgId}
        and (${id(after, 'set_id')}::uuid is null or (set_id, case_id) > (${id(after, 'set_id')}::uuid, ${id(after, 'case_id')}::text collate "C"))
      order by set_id, case_id limit ${limit}`,
  },
  // QUA-3: the file as it came. Whoever sees the project reads it there
  studio_case_tests: {
    columns: ['org_id', 'id', 'project_id', 'runtime_id', 'runtime', 'package', 'version', 'digest', 'title', 'test', 'came_at', 'state', 'decided_by', 'decided_at', 'path', 'project_version'],
    exact: ['test'],
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_case_tests')<Row>`
      select org_id, id, project_id, runtime_id, runtime, package, version, digest, title, test, came_at, state, decided_by, decided_at, path, project_version from studio_case_tests
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_runtime_numbers: {
    columns: ['org_id', 'runtime_id', 'day', 'area', 'package', 'started', 'done', 'failed', 'canceled', 'overdue', 'cost_usd', 'judged', 'score_sum', 'kept_back', 'told_at'],
    // a cost that is kept back can stand there for the budget of a unit, and nothing else says it (OBS-5)
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_runtime_numbers')<Row>`
      select org_id, runtime_id, to_char(day, 'YYYY-MM-DD') as day, area, package, started, done, failed, canceled, overdue, case when not 'cost' = any(kept_back) then trim_scale(cost_usd)::text end as cost_usd,
        judged, trim_scale(score_sum)::text as score_sum, to_jsonb(kept_back) as kept_back, told_at
      from studio_runtime_numbers where org_id = ${tx.orgId}
        and (${id(after, 'runtime_id')}::uuid is null
          or (runtime_id, day, area, package) > (${id(after, 'runtime_id')}::uuid, ${id(after, 'day')}::date, ${id(after, 'area')}::text, ${id(after, 'package')}::text))
      order by runtime_id, day, area, package limit ${limit}`,
  },
  // OBS-5: what waits in each area, and its budget
  studio_runtime_areas: {
    columns: ['org_id', 'runtime_id', 'area', 'waiting', 'waiting_since', 'budget_per', 'budget_from', 'budget_to', 'budget_used_usd', 'budget_most_usd', 'proofs', 'facts', 'judges', 'programs', 'tells_use', 'told_at', 'known_since'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_runtime_areas')<Row>`
      select org_id, runtime_id, area, waiting, waiting_since, budget_per, to_char(budget_from, 'YYYY-MM-DD') as budget_from, to_char(budget_to, 'YYYY-MM-DD') as budget_to,
        trim_scale(budget_used_usd)::text as budget_used_usd, trim_scale(budget_most_usd)::text as budget_most_usd, proofs, facts, judges, programs, tells_use, told_at, known_since
      from studio_runtime_areas where org_id = ${tx.orgId}
        and (${id(after, 'runtime_id')}::uuid is null or (runtime_id, area) > (${id(after, 'runtime_id')}::uuid, ${id(after, 'area')}::text)) order by runtime_id, area limit ${limit}`,
  },
  // SEE-4: what was used in each area on each day, with the people of the areas that name them
  studio_runtime_use: {
    columns: ['org_id', 'runtime_id', 'area', 'day', 'line', 'of', 'name', 'package', 'cost_centre', 'who_kind', 'who_key', 'who_name', 'who_email', 'runs', 'all_runs', 'talks', 'failed', 'waited', 'worked_ms', 'worked_steps', 'worked_times',
      'first_ms', 'first_steps', 'first_times', 'saved_minutes', 'cost_usd', 'calls', 'calls_without_price', 'tokens_in', 'tokens_cached', 'tokens_out', 'tokens_thinking', 'judged', 'score_sum', 'told_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_runtime_use')<Row>`
      select org_id, runtime_id, area, to_char(day, 'YYYY-MM-DD') as day, line, of, name, package, cost_centre, who_kind, who_key, who_name, who_email, runs, all_runs, talks, failed, waited, worked_ms, to_jsonb(worked_steps) as worked_steps, to_jsonb(worked_times) as worked_times,
        first_ms, to_jsonb(first_steps) as first_steps, to_jsonb(first_times) as first_times, trim_scale(saved_minutes)::text as saved_minutes, trim_scale(cost_usd)::text as cost_usd, calls, calls_without_price, tokens_in, tokens_cached, tokens_out, tokens_thinking,
        judged, trim_scale(score_sum)::text as score_sum, told_at
      from studio_runtime_use where org_id = ${tx.orgId}
        and (${id(after, 'runtime_id')}::uuid is null
          or (runtime_id, area, day, line) > (${id(after, 'runtime_id')}::uuid, ${id(after, 'area')}::text, ${id(after, 'day')}::date, ${id(after, 'line')}::int)) order by runtime_id, area, day, line limit ${limit}`,
  },
  // SEE-4: how many tries somebody asked for on a day, after the tries themselves were deleted
  studio_try_days: {
    columns: ['org_id', 'id', 'project_id', 'person_id', 'day', 'kind', 'number', 'cost_usd'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_try_days')<Row>`
      select org_id, id, project_id, person_id, to_char(day, 'YYYY-MM-DD') as day, kind, number, trim_scale(cost_usd)::text as cost_usd
      from studio_try_days where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // GRD-1: what proved the rules of a standard on each day
  studio_proof_days: {
    columns: ['org_id', 'runtime_id', 'area', 'day', 'counts', 'facts', 'requests', 'is_whole', 'told_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_proof_days')<Row>`
      select org_id, runtime_id, area, to_char(day, 'YYYY-MM-DD') as day, counts, facts, requests, is_whole, told_at
      from studio_proof_days where org_id = ${tx.orgId}
        and (${id(after, 'runtime_id')}::uuid is null or (runtime_id, area, day) > (${id(after, 'runtime_id')}::uuid, ${id(after, 'area')}::text, ${id(after, 'day')}::date)) order by runtime_id, area, day limit ${limit}`,
  },
  // LIB-1: the same for each agent
  studio_runtime_agent_numbers: {
    columns: ['org_id', 'runtime_id', 'day', 'area', 'package', 'agent', 'runs', 'failed', 'cost_usd', 'judged', 'score_sum', 'told_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_runtime_agent_numbers')<Row>`
      select org_id, runtime_id, to_char(day, 'YYYY-MM-DD') as day, area, package, agent, runs, failed, trim_scale(cost_usd)::text as cost_usd, judged, trim_scale(score_sum)::text as score_sum, told_at
      from studio_runtime_agent_numbers where org_id = ${tx.orgId}
        and (${id(after, 'runtime_id')}::uuid is null
          or (runtime_id, day, area, package, agent) > (${id(after, 'runtime_id')}::uuid, ${id(after, 'day')}::date, ${id(after, 'area')}::text, ${id(after, 'package')}::text, ${id(after, 'agent')}::text))
      order by runtime_id, day, area, package, agent limit ${limit}`,
  },
  studio_runtime_agents: {
    columns: ['org_id', 'runtime_id', 'area', 'package', 'agent', 'known_since', 'last_used_at', 'asked_at', 'answers', 'took_ms', 'since', 'problem', 'low_waiting', 'told_at', 'doors'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_runtime_agents')<Row>`
      select org_id, runtime_id, area, package, agent, known_since, last_used_at, asked_at, answers, took_ms, since, problem, low_waiting, told_at, to_jsonb(doors) as doors
      from studio_runtime_agents where org_id = ${tx.orgId}
        and (${id(after, 'runtime_id')}::uuid is null
          or (runtime_id, area, package, agent) > (${id(after, 'runtime_id')}::uuid, ${id(after, 'area')}::text, ${id(after, 'package')}::text, ${id(after, 'agent')}::text))
      order by runtime_id, area, package, agent limit ${limit}`,
  },
  studio_registry_folders: {
    columns: ['id', 'org_id', 'name', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_registry_folders')<Row>`
      select id, org_id, name, created_by, created_at from studio_registry_folders
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_registry_notes: {
    columns: ['org_id', 'project_id', 'agent', 'folder_id', 'owner_id', 'owner_role', 'tags', 'revision', 'changed_by', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_registry_notes')<Row>`
      select org_id, project_id, agent, folder_id, owner_id, owner_role, to_jsonb(tags) as tags, revision, changed_by, changed_at from studio_registry_notes
      where org_id = ${tx.orgId} and (${id(after, 'project_id')}::uuid is null or (project_id, agent) > (${id(after, 'project_id')}::uuid, ${id(after, 'agent')}::text))
      order by project_id, agent limit ${limit}`,
  },
  // BLD-3: the notes that every agent has, what people noted, and what each note was before. `name_key` is made out of the name
  studio_registry_fields: {
    columns: ['id', 'org_id', 'name', 'kind', 'choices', 'several', 'is_required', 'changed_by_whom', 'revision', 'created_by', 'created_at', 'changed_by', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_registry_fields')<Row>`
      select id, org_id, name, kind, to_jsonb(choices) as choices, several, is_required, changed_by_whom, revision, created_by, created_at, changed_by, changed_at from studio_registry_fields
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_registry_values: {
    columns: ['id', 'org_id', 'project_id', 'agent', 'outside_id', 'name', 'vals', 'person_id', 'revision', 'changed_by', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_registry_values')<Row>`
      select id, org_id, project_id, agent, outside_id, name, to_jsonb(vals) as vals, person_id, revision, changed_by, changed_at from studio_registry_values
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_registry_value_history: {
    columns: ['org_id', 'value_id', 'revision', 'project_id', 'name', 'vals', 'person_id', 'by_file', 'changed_by', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_registry_value_history')<Row>`
      select org_id, value_id, revision, project_id, name, to_jsonb(vals) as vals, person_id, by_file, changed_by, changed_at from studio_registry_value_history
      where org_id = ${tx.orgId} and (${id(after, 'value_id')}::uuid is null or (value_id, revision) > (${id(after, 'value_id')}::uuid, ${id(after, 'revision')}::int))
      order by value_id, revision limit ${limit}`,
  },
  studio_registry_outside: {
    columns: ['id', 'org_id', 'name', 'platform', 'address', 'purpose', 'does', 'sees', 'contract_until', 'card_address', 'card', 'asked_at', 'answers', 'took_ms', 'since', 'problem', 'folder_id', 'owner_id', 'owner_role', 'tags', 'revision', 'created_by', 'created_at', 'changed_by', 'changed_at'],
    // a card can have 64 KB
    pageRows: 100,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_registry_outside')<Row>`
      select id, org_id, name, platform, address, purpose, does, sees, to_char(contract_until, 'YYYY-MM-DD') as contract_until, card_address, card, asked_at, answers, took_ms, since, problem, folder_id, owner_id, owner_role, to_jsonb(tags) as tags, revision, created_by, created_at, changed_by, changed_at
      from studio_registry_outside where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // private_key_encrypted is in no export
  studio_signing_keys: {
    columns: ['id', 'org_id', 'name', 'public_key', 'key_id', 'created_by', 'created_at', 'replaced_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_signing_keys')<Row>`
      select id, org_id, name, public_key, key_id, created_by, created_at, replaced_at
      from studio_signing_keys where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_release_settings: {
    columns: ['org_id', 'report_days', 'owners_needed'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_release_settings')<Row>`
      select org_id, report_days, owners_needed from studio_release_settings where org_id = ${tx.orgId} and ${after === null} limit ${limit}`,
  },
  // QUA-6: the numbers of every report, also of those that Studio does not keep any more
  studio_test_numbers: {
    columns: ['org_id', 'id', 'project_id', 'project_version', 'digest', 'source', 'added_at', 'problem', 'test_set', 'result', 'tested_at', 'numbers', 'outcomes', 'changes'],
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_test_numbers')<Row>`
      select org_id, id, project_id, project_version, digest, source, added_at, problem, test_set, result, tested_at, numbers, outcomes, changes from studio_test_numbers
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_test_reports: {
    columns: ['id', 'org_id', 'project_id', 'project_version', 'digest', 'source', 'order_id', 'report', 'added_by', 'token_id', 'added_at'],
    // the statement of a release holds its digest
    exact: ['report'],
    // a report can have 10 MB
    pageRows: 2,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_test_reports')<Row>`
      select id, org_id, project_id, project_version, digest, source, order_id, convert_from(report, 'UTF8') as report, added_by, token_id, added_at
      from studio_test_reports where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_releases: {
    columns: ['id', 'org_id', 'project_id', 'project_version', 'package', 'version', 'digest', 'for_tests', 'state', 'before_id', 'report_id', 'asked_by', 'asked_token_id', 'asked_at', 'asked_words', 'reviewed_by', 'reviewed_at', 'reviewed_words', 'statement', 'signed_with', 'published_by', 'published_at', 'file_digest', 'file_bytes', 'taken_back_by', 'taken_back_at', 'taken_back_words', 'was_private', 'offers', 'again_of', 'signed_again_at', 'places'],
    // this is what was signed
    exact: ['statement'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_releases')<Row>`
      select id, org_id, project_id, project_version, package, version, digest, for_tests, state, before_id, report_id, asked_by, asked_token_id, asked_at, asked_words, reviewed_by, reviewed_at, reviewed_words,
        convert_from(statement, 'UTF8') as statement, signed_with, published_by, published_at, file_digest, file_bytes, taken_back_by, taken_back_at, taken_back_words, was_private, offers, again_of, signed_again_at, places
      from studio_releases where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  studio_store_entries: {
    columns: ['id', 'org_id', 'project_id', 'last_number', 'created_by', 'created_at', 'withdrawn_at', 'withdrawn_by', 'unit_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_store_entries')<Row>`
      select id, org_id, project_id, last_number, created_by, created_at, withdrawn_at, withdrawn_by, unit_id from studio_store_entries
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_store_versions: {
    columns: ['org_id', 'entry_id', 'number', 'state', 'title', 'description', 'area', 'note', 'project_version', 'files', 'file_count', 'size_bytes', 'digest', 'summary', 'put_in_by', 'put_in_at', 'written_by', 'decided_by', 'decided_at', 'reason'],
    // the digest beside them is about these very bytes
    exact: ['files'],
    // the files of a whole package
    pageRows: 1,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_store_versions')<Row>`
      select org_id, entry_id, number, state, title, description, area, note, project_version, files, file_count, size_bytes, digest, summary, put_in_by, put_in_at, to_jsonb(written_by) as written_by, decided_by, decided_at, reason
      from studio_store_versions where org_id = ${tx.orgId}
        and (${id(after, 'entry_id')}::uuid is null or (entry_id, number) > (${id(after, 'entry_id')}::uuid, ${number(after, 'number')}::int))
      order by entry_id, number limit ${limit}`,
  },
  // LIB-4: what the organisation gives to others, and what its people reported about projects of others. Who at Nexgile decided or answered is not in it, as no page tells it
  studio_giving: {
    columns: ['org_id', 'allowed_by', 'allowed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_giving')<Row>`
      select org_id, allowed_by, allowed_at from studio_giving where org_id = ${tx.orgId} and ${id(after, 'org_id')}::uuid is null limit ${limit}`,
  },
  studio_given_projects: {
    columns: ['id', 'org_id', 'entry_id', 'last_number', 'created_by', 'created_at', 'ended_at', 'ended_as', 'ended_by', 'end_reason'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_given_projects')<Row>`
      select id, org_id, entry_id, last_number, created_by, created_at, ended_at, ended_as, case when ended_as = 'maker' then ended_by end as ended_by, end_reason from studio_given_projects
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_given_versions: {
    columns: ['org_id', 'given_id', 'number', 'state', 'title', 'description', 'area', 'industry', 'licence', 'note', 'store_number', 'files', 'file_count', 'size_bytes', 'digest', 'summary', 'notes', 'sent_by', 'sent_at', 'written_by', 'decided_at', 'reason'],
    // the digest beside them is about these very bytes, and every organisation reads them
    exact: ['files'],
    // the files of a whole package
    pageRows: 1,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_given_versions')<Row>`
      select org_id, given_id, number, state, title, description, area, industry, licence, note, store_number, files, file_count, size_bytes, digest, summary, notes, sent_by, sent_at, to_jsonb(written_by) as written_by, decided_at, reason
      from studio_given_versions where org_id = ${tx.orgId}
        and (${id(after, 'given_id')}::uuid is null or (given_id, number) > (${id(after, 'given_id')}::uuid, ${number(after, 'number')}::int))
      order by given_id, number limit ${limit}`,
  },
  studio_given_reports: {
    columns: ['id', 'org_id', 'given_id', 'number', 'title', 'kind', 'words', 'reported_by', 'reported_at', 'answered_at', 'answer'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_given_reports')<Row>`
      select id, org_id, given_id, number, title, kind, words, reported_by, reported_at, answered_at, answer from studio_given_reports
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_project_origins: {
    columns: ['org_id', 'project_id', 'ready_id', 'entry_id', 'given_id', 'number', 'at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_project_origins')<Row>`
      select org_id, project_id, ready_id, entry_id, given_id, number, at from studio_project_origins
      where org_id = ${tx.orgId} and (${id(after, 'project_id')}::uuid is null or project_id > ${id(after, 'project_id')}::uuid) order by project_id limit ${limit}`,
  },
  studio_texts: {
    columns: ['id', 'org_id', 'name', 'version', 'created_by', 'created_at', 'unit_id', 'owner_id', 'owner_role', 'audience', 'proposed'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_texts')<Row>`
      select id, org_id, name, version, created_by, created_at, unit_id, owner_id, owner_role, audience, proposed from studio_texts
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_text_versions: {
    columns: ['org_id', 'text_id', 'version', 'title', 'description', 'file', 'sha256', 'characters', 'note', 'written_by', 'written_at', 'state', 'folder_sha256', 'files', 'size_bytes', 'programs', 'notices', 'source', 'decided_by', 'decided_at', 'reason', 'origin', 'origin_sum', 'upstream'],
    // the sum beside it is about these very bytes. A text with a password or a key is refused, and every member reads all of them
    exact: ['file'],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_text_versions')<Row>`
      select org_id, text_id, version, title, description, file, sha256, characters, note, written_by, written_at, state, folder_sha256, files, size_bytes, programs, notices, source, decided_by, decided_at, reason, origin, origin_sum, upstream
      from studio_text_versions
      where org_id = ${tx.orgId} and (${id(after, 'text_id')}::uuid is null or (text_id, version) > (${id(after, 'text_id')}::uuid, ${number(after, 'version')}::int))
      order by text_id, version limit ${limit}`,
  },
  // LIB-2: the other files of a skill, each with the versions it stood in
  studio_text_files: {
    columns: ['id', 'org_id', 'text_id', 'path', 'from_version', 'to_version', 'content', 'sha256', 'size_bytes'],
    // the sum beside it is about these very bytes, and somebody has looked at what the search for keys marked
    exact: ['content'],
    // each has up to a megabyte
    pageRows: 10,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_text_files')<Row>`
      select id, org_id, text_id, path, from_version, to_version, content, sha256, size_bytes from studio_text_files
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // BLD-7: from which addresses skills may come, the repositories that they came from, and what the last look there has seen
  studio_skill_addresses: {
    columns: ['org_id', 'rule', 'allowed', 'number', 'reason', 'changed_by', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_skill_addresses')<Row>`
      select org_id, rule, allowed, number, reason, changed_by, changed_at from studio_skill_addresses
      where org_id = ${tx.orgId} and ${id(after, 'org_id')}::uuid is null limit ${limit}`,
  },
  studio_skill_sources: {
    columns: ['id', 'org_id', 'address', 'name', 'host', 'clone_url', 'abilities', 'repository_id', 'next_at', 'looked_at', 'tries', 'problem', 'problem_since', 'problem_to', 'named_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_skill_sources')<Row>`
      select id, org_id, address, name, host, clone_url, abilities, repository_id, next_at, looked_at, tries, problem, problem_since, problem_to, named_at from studio_skill_sources
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_skill_follows: {
    columns: ['org_id', 'text_id', 'source_id', 'ref_kind', 'ref_name', 'folder', 'newest_commit', 'newest_sum', 'newer', 'left_sum', 'problem', 'problem_since'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_skill_follows')<Row>`
      select org_id, text_id, source_id, ref_kind, ref_name, folder, newest_commit, newest_sum, newer, left_sum, problem, problem_since from studio_skill_follows
      where org_id = ${tx.orgId} and (${id(after, 'text_id')}::uuid is null or text_id > ${id(after, 'text_id')}::uuid) order by text_id limit ${limit}`,
  },
  studio_text_shares: {
    columns: ['org_id', 'text_id', 'project_id', 'shared_by', 'shared_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_text_shares')<Row>`
      select org_id, text_id, project_id, shared_by, shared_at from studio_text_shares
      where org_id = ${tx.orgId} and (${id(after, 'text_id')}::uuid is null or (text_id, project_id) > (${id(after, 'text_id')}::uuid, ${id(after, 'project_id')}::uuid))
      order by text_id, project_id limit ${limit}`,
  },
  studio_decision_tables: {
    columns: ['id', 'org_id', 'name', 'version', 'owner_id', 'owner_role', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_decision_tables')<Row>`
      select id, org_id, name, version, owner_id, owner_role, created_by, created_at from studio_decision_tables
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_decision_table_versions: {
    columns: ['org_id', 'table_id', 'version', 'title', 'about', 'fits', 'rows', 'inputs', 'outputs', 'rule', 'state', 'note', 'written_by', 'written_at', 'decided_by', 'decided_at', 'reason'],
    // as every project gets it. A table with a password or a key is refused, and every member reads all of them
    exact: ['rule'],
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_decision_table_versions')<Row>`
      select org_id, table_id, version, title, about, fits, rows, inputs, outputs, rule, state, note, written_by, written_at, decided_by, decided_at, reason from studio_decision_table_versions
      where org_id = ${tx.orgId} and (${id(after, 'table_id')}::uuid is null or (table_id, version) > (${id(after, 'table_id')}::uuid, ${number(after, 'version')}::int))
      order by table_id, version limit ${limit}`,
  },
  studio_mail_designs: {
    columns: ['org_id', 'id', 'name', 'title', 'header_colour', 'button_colour', 'front', 'draft', 'back_to', 'revision', 'changed_by', 'changed_at', 'created_by', 'created_at'],
    exact: ['draft'],
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_mail_designs')<Row>`
      select org_id, id, name, title, header_colour, button_colour, front, draft, back_to, revision, changed_by, changed_at, created_by, created_at from studio_mail_designs
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // the signed file says the same as `design` once more
  studio_mail_design_versions: {
    columns: ['org_id', 'design_id', 'number', 'revision', 'title', 'front', 'design', 'taken_by', 'taken_at', 'signed_by', 'signed_at', 'signed_with', 'digest'],
    exact: ['design'],
    pageRows: 20,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_mail_design_versions')<Row>`
      select org_id, design_id, number, revision, title, front, design, taken_by, taken_at, signed_by, signed_at, signed_with, digest from studio_mail_design_versions
      where org_id = ${tx.orgId} and (${id(after, 'design_id')}::uuid is null or (design_id, number) > (${id(after, 'design_id')}::uuid, ${number(after, 'number')}::int))
      order by design_id, number limit ${limit}`,
  },
  studio_mail_fronts: {
    columns: ['org_id', 'address', 'reason', 'added_by', 'added_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_mail_fronts')<Row>`
      select org_id, address, reason, added_by, added_at from studio_mail_fronts
      where org_id = ${tx.orgId} and (${id(after, 'address')}::text is null or address > ${id(after, 'address')}::text) order by address limit ${limit}`,
  },
  studio_judges: {
    columns: ['id', 'org_id', 'name', 'version', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_judges')<Row>`
      select id, org_id, name, version, created_by, created_at from studio_judges
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_judge_versions: {
    columns: ['org_id', 'judge_id', 'version', 'title', 'about', 'file', 'counts_as', 'looks_at', 'least', 'most', 'good_from', 'note', 'written_by', 'written_at', 'code', 'language', 'state', 'decided_by', 'decided_at', 'reason'],
    // as every project gets it. A judge with a password or a key is refused, and every member reads all of them
    exact: ['file', 'code'],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_judge_versions')<Row>`
      select org_id, judge_id, version, title, about, file, counts_as, looks_at, least, most, good_from, note, written_by, written_at, code, language, state, decided_by, decided_at, reason from studio_judge_versions
      where org_id = ${tx.orgId} and (${id(after, 'judge_id')}::uuid is null or (judge_id, version) > (${id(after, 'judge_id')}::uuid, ${number(after, 'version')}::int))
      order by judge_id, version limit ${limit}`,
  },
  // the rules themselves are encrypted: studio-content-rules.jsonl has them (studio/content-rules/privacy.ts). The signed file says the same once more
  studio_content_rules: {
    columns: [
      'org_id', 'id', 'number', 'state', 'revision', 'back_to', 'written_by', 'changed_by', 'changed_at', 'asked_by', 'asked_at', 'asked_words', 'refused_by', 'refused_at', 'refused_words',
      'approved_by', 'approved_at', 'approved_words', 'examples_of', 'examples_broken', 'examples_not_run', 'examples_words', 'signed_by', 'signed_at', 'signed_with', 'digest', 'file_bytes',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_content_rules')<Row>`
      select org_id, id, number, state, revision, back_to, to_jsonb(written_by) as written_by, changed_by, changed_at, asked_by, asked_at, asked_words, refused_by, refused_at, refused_words,
        approved_by, approved_at, approved_words, examples_of, examples_broken, examples_not_run, examples_words, signed_by, signed_at, signed_with, digest, file_bytes from studio_content_rules
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // the texts of the examples are encrypted: studio-rule-examples.jsonl has them (studio/content-rules/privacy.ts)
  studio_rule_examples: {
    columns: ['org_id', 'id', 'revision', 'chars', 'beginning', 'beginning_number', 'added_by', 'added_at', 'changed_by', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_rule_examples')<Row>`
      select org_id, id, revision, chars, beginning, beginning_number, added_by, added_at, changed_by, changed_at from studio_rule_examples
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // the reasons are encrypted: studio-control-states.jsonl has them (studio/content-rules/privacy.ts)
  studio_control_states: {
    columns: ['org_id', 'law', 'point', 'state', 'evidence', 'edition', 'revision', 'changed_by', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_control_states')<Row>`
      select org_id, law, point, state, evidence, edition, revision, changed_by, changed_at from studio_control_states
      where org_id = ${tx.orgId} and (${id(after, 'law')}::text is null or (law, point) > (${id(after, 'law')}::text, ${id(after, 'point')}::text)) order by law, point limit ${limit}`,
  },
  // the files themselves are under objects/studio_rule_paper/
  studio_paper_files: {
    columns: ['org_id', 'id', 'law', 'points', 'revision', 'added_by', 'added_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_paper_files')<Row>`
      select org_id, id, law, points, revision, added_by, added_at from studio_paper_files
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // BLD-2: what a model said in its words is the answer of the order, and stands in no table
  studio_model_tries: {
    columns: ['id', 'org_id', 'set_id', 'kind', 'project_id', 'project_version', 'agent', 'work', 'runtime', 'area', 'role', 'model', 'state', 'tests', 'passed', 'runs', 'cost_usd', 'ms', 'level', 'message', 'created_by', 'created_at', 'ended_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_model_tries')<Row>`
      select id, org_id, set_id, kind, project_id, project_version, agent, work, runtime, area, role, model, state, tests, passed, runs, trim_scale(cost_usd)::text as cost_usd, ms, level, message, created_by, created_at, ended_at
      from studio_model_tries where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid)
      order by id limit ${limit}`,
  },
  // the texts of the answers and the reasons of the judge are encrypted: studio-judge-answers.jsonl has them (studio/judges/privacy.ts)
  studio_judge_answers: {
    columns: ['org_id', 'id', 'judge_id', 'ready', 'bytes', 'mark', 'marked_on', 'marked_by', 'marked_at', 'added_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_judge_answers')<Row>`
      select org_id, id, judge_id, ready, bytes, mark, marked_on, marked_by, marked_at, added_by, created_at from studio_judge_answers
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_judge_measurements: {
    columns: ['org_id', 'id', 'judge_id', 'ready', 'version', 'project_id', 'runtime', 'area', 'times', 'answers', 'created_by', 'created_at', 'state', 'message', 'ended_at', 'model', 'cost_usd', 'results', 'compared', 'agreed'],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_judge_measurements')<Row>`
      select org_id, id, judge_id, ready, version, (select p.id from studio_projects p where p.org_id = m.org_id and p.id = m.project_id) as project_id, runtime, area, times, answers, created_by, created_at, state, message, ended_at, model, trim_scale(cost_usd)::text as cost_usd, results, compared, agreed
      from studio_judge_measurements m where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // which runs a judge that is a program was tried on, and what it said, are encrypted and gone after 30 days, as the order for the Runtime is
  studio_judge_tries: {
    columns: ['org_id', 'id', 'project_id', 'created_by', 'created_at', 'state', 'message', 'ended_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_judge_tries')<Row>`
      select org_id, id, project_id, created_by, created_at, state, message, ended_at from studio_judge_tries
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  // the same: what judges could look at in the last tests of a project is encrypted
  studio_judged_runs: {
    columns: ['org_id', 'project_id', 'order_id', 'version', 'runs', 'left_out', 'at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_judged_runs')<Row>`
      select org_id, project_id, order_id, version, runs, left_out, at from studio_judged_runs
      where org_id = ${tx.orgId} and (${id(after, 'project_id')}::uuid is null or project_id > ${id(after, 'project_id')}::uuid) order by project_id limit ${limit}`,
  },
  studio_judge_severities: {
    columns: ['org_id', 'ready', 'severity', 'changed_by', 'changed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_judge_severities')<Row>`
      select org_id, ready, severity, changed_by, changed_at from studio_judge_severities
      where org_id = ${tx.orgId} and (${id(after, 'ready')}::text is null or ready > ${id(after, 'ready')}::text) order by ready limit ${limit}`,
  },
  // what the step looks at and the reasons of the model are encrypted: studio-class-cases.jsonl has them (studio/classes/privacy.ts)
  studio_class_cases: {
    columns: ['org_id', 'id', 'project_id', 'workflow', 'step', 'bytes', 'class', 'marked_by', 'marked_at', 'added_by', 'created_at', 'first_id', 'made_in', 'marked_in'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_class_cases')<Row>`
      select org_id, id, project_id, workflow, step, bytes, class, marked_by, marked_at, added_by, created_at, first_id, made_in, marked_in from studio_class_cases
      where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_class_measurements: {
    columns: ['org_id', 'id', 'project_id', 'workflow', 'step', 'classes_digest', 'runtime', 'area', 'cases', 'created_by', 'created_at', 'state', 'message', 'ended_at', 'model', 'cost_usd', 'results'],
    pageRows: 50,
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_class_measurements')<Row>`
      select org_id, id, project_id, workflow, step, classes_digest, runtime, area, cases, created_by, created_at, state, message, ended_at, model, trim_scale(cost_usd)::text as cost_usd, results
      from studio_class_measurements where org_id = ${tx.orgId} and (${id(after, 'id')}::uuid is null or id > ${id(after, 'id')}::uuid) order by id limit ${limit}`,
  },
  studio_text_uses: {
    columns: ['org_id', 'project_id', 'text_id', 'version', 'at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_studio_text_uses')<Row>`
      select org_id, project_id, text_id, version, at from studio_text_uses
      where org_id = ${tx.orgId} and (${id(after, 'project_id')}::uuid is null or (project_id, text_id) > (${id(after, 'project_id')}::uuid, ${id(after, 'text_id')}::uuid))
      order by project_id, text_id limit ${limit}`,
  },
}
