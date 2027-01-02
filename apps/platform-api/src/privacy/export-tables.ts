/**
 * What an export holds, column by column, and the organisation export's `tables/<table>.jsonl` (OPS-07 step 5).
 *
 * `EXPORTED_COLUMNS` names, for each kind of export, every table column the archive carries: the named parts of
 * export-job.ts (`org.json`, `members.json`, `profile.json`, …) and the table files written here. It is the archive's
 * side of `docs/privacy/data-inventory.md`'s "Exported" column, and `__tests__/export.test.ts` holds the two equal: a
 * column marked `org export` or `personal export` there is in the archive, and nothing else is.
 *
 * The table files are the organisation's rows that no named part writes: one JSON object per line with the columns of
 * `TABLE_FILES` only (never a hash, a token or an encrypted value; those columns are not even read), redacted like
 * every part but for the columns that a file calls `exact`. A table is read 1,000 rows at a time (fewer where rows are long), each page in its own `withOrg` transaction and in key order, so a
 * long one (activity, usage, runner events) never sits in memory. SRC-6: the name of a knowledge file that the person who
 * asked may not read is null in `objects.jsonl`.
 */
import type { OrgTx } from '@nexgile/db'
import { AUDIT_EXPORT_COLUMNS } from '../audit/export-stream.ts'
import { objectIsReadable, withoutPrivateObjects } from '../knowledge/readers/objects.ts'
import { redactExportValue } from './export-archive.ts'
import type { ExportPartContext } from './export-job.ts'
import { CODE_TABLE_FILES } from './export-code-tables.ts'
import { COWORK_TABLE_FILES } from './export-cowork-tables.ts'
import { PUBLICATION_TABLE_FILES } from './export-publication-tables.ts'
import { COMPUTER_TABLE_FILES } from './export-computer-tables.ts'
import { TUNNEL_TABLE_FILES } from './export-tunnel-tables.ts'
import { KNOWLEDGE_TABLE_FILES } from './export-knowledge-tables.ts'
import { PLAN_TABLE_FILES } from './export-plan-tables.ts'
import { REPLACEMENT_TABLE_FILES } from './export-replacement-tables.ts'
import { REVIEW_TABLE_FILES } from './export-review-tables.ts'
import { SPEC_TABLE_FILES } from './export-spec-tables.ts'
import { STUDIO_TABLE_FILES } from './export-studio-tables.ts'
import { TEST_TABLE_FILES } from './export-test-tables.ts'
import { MAP_WORDS_PERSONAL_COLUMNS } from '../company-map/across/words-export-columns.ts'
import { MAP_ASK_ORG_COLUMNS, MAP_ASK_PERSONAL_COLUMNS } from '../company-map/ask/export-columns.ts'
import { MODELS_ORG_COLUMNS, MODELS_PERSONAL_COLUMNS } from '../company-map/models/export-columns.ts'
import { NOTES_ORG_COLUMNS, NOTES_PERSONAL_COLUMNS } from '../company-map/notes/export-columns.ts'
import { SOURCES_ORG_COLUMNS, SOURCES_PERSONAL_COLUMNS } from '../company-map/sources/export-columns.ts'
import { WATCHED_ORG_COLUMNS, WATCHED_PERSONAL_COLUMNS } from '../company-map/watched-numbers/export-columns.ts'
import { DRAFT_ORG_COLUMNS, DRAFT_PERSONAL_COLUMNS } from '../company-map/drafting/export-columns.ts'
import { MATCH_ORG_COLUMNS, MATCH_PERSONAL_COLUMNS } from '../company-map/matches/export-columns.ts'
import { QUALITY_ORG_COLUMNS, QUALITY_PERSONAL_COLUMNS } from '../company-map/quality/export-columns.ts'
import { WRONG_ORG_COLUMNS, WRONG_PERSONAL_COLUMNS } from '../company-map/wrong/export-columns.ts'
import { COMPANY_MAP_ORG_COLUMNS, COMPANY_MAP_PERSONAL_COLUMNS } from '../company-map/export-columns.ts'
import { DATA_ORG_COLUMNS, DATA_PERSONAL_COLUMNS } from '../data-connections/export-columns.ts'
import { ENVIRONMENT_ORG_COLUMNS, ENVIRONMENT_PERSONAL_COLUMNS } from '../environments/export-columns.ts'
import { SECURITY_ORG_COLUMNS, SECURITY_PERSONAL_COLUMNS } from '../security/findings/export-columns.ts'
import { PUBLIC_CODE_ORG_COLUMNS } from '../security/public-code/export-columns.ts'
import { SEARCH_ORG_COLUMNS, SEARCH_PERSONAL_COLUMNS } from '../security/search/export-columns.ts'
import { INCIDENT_ORG_COLUMNS, INCIDENT_PERSONAL_COLUMNS } from '../incidents/export-columns.ts'
import { PULL_REQUEST_PERSONAL_COLUMNS } from '../pull-requests/export-columns.ts'
import { BENEFIT_ORG_COLUMNS, BENEFIT_PERSONAL_COLUMNS } from '../benefit/export-columns.ts'
import { WIKI_ORG_COLUMNS, WIKI_PERSONAL_COLUMNS } from '../wiki/export-columns.ts'
import type { ExportKind } from './exports.ts'

type Row = Record<string, unknown>

/** Rows a page of a table file reads. */
export const TABLE_PAGE_ROWS = 1000

export interface TableFile {
  /** The columns written, in this order (the query selects exactly these). */
  columns: readonly string[]
  /** One page after `after` (the last row of the page before, or null), in key order. */
  page: (tx: OrgTx, after: Row | null, limit: number) => Promise<Row[]>
  /** Rows a page reads when they are long (documents and their versions); TABLE_PAGE_ROWS without it. */
  pageRows?: number
  /**
   * Columns that are written exactly as they are: a checksum, a digest or a signature is about them, or a program reads them again. A word
   * such as `token:` in them is not redacted, so only name columns that everybody of the organisation, or whoever may ask for the export, reads anyway.
   */
  exact?: readonly string[]
}

/** What the count of a file `tables/<table>.jsonl` begins with, in `manifest.json`. */
export const TABLE_COUNT = 'tables.'

const afterId = (after: Row | null, key = 'id') => (after ? (after[key] as string) : null)

/** The organisation's tables written as `tables/<table>.jsonl`, in this order. */
export const TABLE_FILES: Record<string, TableFile> = {
  org_domains: {
    columns: ['id', 'org_id', 'domain', 'state', 'verified_at', 'last_checked_at', 'missing_since', 'missing_checks', 'lapsed_since', 'created_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_domains')<Row>`
      select id, org_id, domain, state, verified_at, last_checked_at, missing_since, missing_checks, lapsed_since, created_by, created_at
      from org_domains where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  // CTL-9: which key of its own the organisation named, and how it went; the keys of its files are in no export
  org_customer_keys: {
    columns: ['org_id', 'id', 'settings', 'state', 'version', 'used_since', 'checked_at', 'answered_at', 'trouble', 'trouble_since', 'created_by', 'created_at', 'updated_by', 'updated_at'],
    page: async (tx, after) =>
      after ? [] : tx.named('privacy.export_t_org_customer_keys')<Row>`
        select org_id, id, settings, state, version, used_since, checked_at, answered_at, trouble, trouble_since, created_by, created_at, updated_by, updated_at from org_customer_keys where org_id = ${tx.orgId}`,
  },
  org_address_lists: {
    columns: ['org_id', 'mode', 'anywhere', 'ask', 'version', 'since', 'changed_by', 'changed_at'],
    page: async (tx, after) =>
      after ? [] : tx.named('privacy.export_t_org_address_lists')<Row>`select org_id, mode, anywhere, ask, version, since, changed_by, changed_at from org_address_lists where org_id = ${tx.orgId}`,
  },
  org_address_ranges: {
    columns: ['org_id', 'range', 'name', 'groups'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_address_ranges')<Row>`
      select org_id, range::text as range, name, groups
      from org_address_ranges where org_id = ${tx.orgId} and (${afterId(after, 'range')}::cidr is null or range > ${afterId(after, 'range')}::cidr)
      order by org_address_ranges.range limit ${limit}`,
  },
  org_address_refusals: {
    columns: ['id', 'org_id', 'refused', 'caller', 'who', 'user_id', 'app', 'address', 'user_agent', 'times', 'first_at', 'last_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_address_refusals')<Row>`
      select id, org_id, refused, caller, who, user_id, app, host(address) as address, user_agent, times, first_at, last_at
      from org_address_refusals where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  org_outgoing: {
    columns: ['org_id', 'kind', 'is_on', 'changed_at', 'changed_by'],
    page: async (tx, after) => (after ? [] : tx.named('privacy.export_t_org_outgoing')<Row>`select org_id, kind, is_on, changed_at, changed_by from org_outgoing where org_id = ${tx.orgId} order by kind`),
  },
  org_update_looks: {
    columns: ['org_id', 'asked_at', 'is_answered', 'versions'],
    page: async (tx, after) => (after ? [] : tx.named('privacy.export_t_org_update_looks')<Row>`select org_id, asked_at, is_answered, versions from org_update_looks where org_id = ${tx.orgId}`),
  },
  person_sources: {
    columns: ['id', 'org_id', 'kind', 'address', 'name', 'mode', 'unattended', 'version', 'set_by', 'set_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_person_sources')<Row>`
      select id, org_id, kind, address, name, mode, unattended, version, set_by, set_at
      from person_sources where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  browser_sign_ins: {
    columns: ['id', 'org_id', 'environment', 'address', 'kind', 'sites', 'account', 'days', 'saved_by', 'saved_at', 'renewed_at', 'expires_at', 'ended_at', 'ended_by', 'end_reason'],
    page: (tx, after, limit) => tx.named('privacy.export_t_browser_sign_ins')<Row>`
      select id, org_id, environment, address, kind, sites, account, days, saved_by, saved_at, renewed_at, expires_at, ended_at, ended_by, end_reason
      from browser_sign_ins where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  browser_sign_in_uses: {
    columns: ['id', 'org_id', 'sign_in_id', 'workspace_id', 'used_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_browser_sign_in_uses')<Row>`
      select id, org_id, sign_in_id, workspace_id, used_at
      from browser_sign_in_uses where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  join_requests: {
    columns: ['id', 'org_id', 'user_id', 'email', 'name', 'note', 'created_at', 'expires_at', 'decided_at', 'decided_by', 'accepted', 'role'],
    page: (tx, after, limit) => tx.named('privacy.export_t_join_requests')<Row>`
      select id, org_id, user_id, email::text as email, name, note, created_at, expires_at, decided_at, decided_by, accepted, role
      from join_requests where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  role_requests: {
    columns: ['id', 'org_id', 'user_id', 'note', 'created_at', 'expires_at', 'decided_at', 'decided_by', 'accepted'],
    page: (tx, after, limit) => tx.named('privacy.export_t_role_requests')<Row>`
      select id, org_id, user_id, note, created_at, expires_at, decided_at, decided_by, accepted
      from role_requests where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  setup_handovers: {
    columns: ['id', 'org_id', 'step', 'email', 'handed_by', 'created_at', 'expires_at', 'accepted_at', 'accepted_by', 'revoked_at', 'finished_at', 'note'],
    page: (tx, after, limit) => tx.named('privacy.export_t_setup_handovers')<Row>`
      select id, org_id, step, email::text as email, handed_by, created_at, expires_at, accepted_at, accepted_by, revoked_at, finished_at, note
      from setup_handovers where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  org_directory_people: {
    columns: ['id', 'org_id', 'external_id', 'user_name', 'email', 'display_name', 'given_name', 'family_name', 'active', 'active_at', 'user_id', 'kept_out', 'last_role', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_directory_people')<Row>`
      select id, org_id, external_id, user_name::text as user_name, email::text as email, display_name, given_name, family_name, active, active_at, user_id, kept_out, last_role, created_at, updated_at
      from org_directory_people where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  org_directory_groups: {
    columns: ['id', 'org_id', 'external_id', 'display_name', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_directory_groups')<Row>`
      select id, org_id, external_id, display_name::text as display_name, created_at, updated_at
      from org_directory_groups where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  org_directory_members: {
    columns: ['org_id', 'group_id', 'person_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_directory_members')<Row>`
      select org_id, group_id, person_id from org_directory_members
      where org_id = ${tx.orgId} and (${afterId(after, 'group_id')}::uuid is null or (group_id, person_id) > (${afterId(after, 'group_id')}::uuid, ${afterId(after, 'person_id')}::uuid))
      order by group_id, person_id limit ${limit}`,
  },
  org_identity_providers: {
    columns: [
      'id',
      'org_id',
      'kind',
      'display_name',
      'state',
      'oidc_issuer',
      'oidc_client_id',
      'oidc_client_secret_ends_on',
      'saml_idp_entity_id',
      'saml_sso_url',
      'saml_certificates',
      'attribute_map',
      'jit_enabled',
      'default_role',
      'enforced',
      'session_max_hours',
      'config_version',
      'tested_at',
      'created_by',
      'created_at',
      'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_identity_providers')<Row>`
      select id, org_id, kind, display_name, state, oidc_issuer, oidc_client_id, oidc_client_secret_ends_on, saml_idp_entity_id, saml_sso_url, saml_certificates,
        attribute_map, jit_enabled, default_role, enforced, session_max_hours, config_version, tested_at, created_by, created_at, updated_at
      from org_identity_providers where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  api_tokens: {
    columns: [
      'id',
      'org_id',
      'kind',
      'user_id',
      'name',
      'display_prefix',
      'scopes',
      'service_role',
      'created_by',
      'created_at',
      'expires_at',
      'expiry_notified_at',
      'revoked_at',
      'revoked_by',
      'revoked_reason',
      'last_used_at',
      'last_used_ip',
      'last_client_info',
      'rested_from',
      'rested_until',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_api_tokens')<Row>`
      select id, org_id, kind, user_id, name, display_prefix, scopes, service_role, created_by, created_at, expires_at, expiry_notified_at,
        revoked_at, revoked_by, revoked_reason, last_used_at, host(last_used_ip) as last_used_ip, last_client_info, rested_from, rested_until
      from api_tokens where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  // OPN-1: the names of tokens that are gone, for the record of what was done with them
  ended_api_tokens: {
    columns: ['org_id', 'id', 'user_id', 'name', 'ended_at', 'rested_from', 'rested_until'],
    page: (tx, after, limit) => tx.named('privacy.export_t_ended_api_tokens')<Row>`
      select org_id, id, user_id, name, ended_at, rested_from, rested_until from ended_api_tokens where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  // SEE-6: what somebody said they have seen of the unusual in the audit log, and the last checks of its hash chain
  audit_looks_seen: {
    columns: ['org_id', 'look', 'note', 'seen_by', 'seen_at', 'at', 'count'],
    page: (tx, after, limit) => tx.named('privacy.export_t_audit_looks_seen')<Row>`
      select org_id, look, note, seen_by, seen_at, at, count from audit_looks_seen
      where org_id = ${tx.orgId} and (${(after?.look as string | undefined) ?? null}::text is null or look > ${(after?.look as string | undefined) ?? null}::text)
      order by look limit ${limit}`,
  },
  // END-5, QAL (#2522): what things of Studio and of Specs were called that are deleted, or have another name since
  audit_names: {
    columns: ['org_id', 'id', 'until', 'name', 'is_gone', 'project_id', 'unit_id', 'spec_project_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_audit_names')<Row>`
      select org_id, id, to_char(until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as until, name, is_gone, project_id, unit_id, spec_project_id from audit_names
      where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or (id, until) > (${afterId(after)}::uuid, ${afterId(after, 'until')}::timestamptz))
      order by id, audit_names.until limit ${limit}`,
  },
  audit_proofs: {
    columns: ['id', 'org_id', 'asked_by', 'asked_at', 'ended_at', 'state', 'rows_checked', 'last_seq', 'until_at', 'broken_seq', 'broken_at', 'why'],
    page: (tx, after, limit) => tx.named('privacy.export_t_audit_proofs')<Row>`
      select id, org_id, asked_by, asked_at, ended_at, state, rows_checked::float8 as rows_checked, last_seq::float8 as last_seq, until_at, broken_seq::float8 as broken_seq, broken_at, why
      from audit_proofs where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  activity_events: {
    columns: ['id', 'org_id', 'occurred_at', 'actor_type', 'actor_id', 'verb', 'object_type', 'object_id', 'workspace_id', 'visibility', 'summary'],
    page: (tx, after, limit) => tx.named('privacy.export_t_activity_events')<Row>`
      select id, org_id, occurred_at, actor_type, actor_id, verb, object_type, object_id, workspace_id, visibility, summary
      from activity_events where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  secrets: {
    columns: ['id', 'org_id', 'scope', 'workspace_id', 'name', 'kind', 'share_with_workspaces', 'for_builds', 'value_hint', 'created_by', 'created_at', 'updated_at', 'last_used_at', 'expires_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_secrets')<Row>`
      select id, org_id, scope, workspace_id, name, kind, share_with_workspaces, for_builds, value_hint, created_by, created_at, updated_at, last_used_at, expires_at
      from secrets where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  git_installations: {
    columns: [
      'id',
      'org_id',
      'provider',
      'external_id',
      'account_login',
      'account_type',
      'repository_selection',
      'permissions',
      'suspended_at',
      'installed_by',
      'sync_requested_at',
      'created_at',
      'updated_at',
      'removed_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_git_installations')<Row>`
      select id, org_id, provider, external_id, account_login, account_type, repository_selection, permissions, suspended_at, installed_by,
        sync_requested_at, created_at, updated_at, removed_at
      from git_installations where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  git_token_credentials: {
    columns: [
      'installation_id',
      'org_id',
      'base_url',
      'host',
      'username',
      'label',
      'scopes',
      'can_push',
      'target_id',
      'token_expires_at',
      'state',
      'validated_at',
      'last_error',
      'rotated_at',
      'created_at',
      'sign_in',
      'tenant',
      'client_id',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_git_token_credentials')<Row>`
      select installation_id, org_id, base_url, host, username, label, scopes, can_push, target_id, token_expires_at, state, validated_at,
        last_error, rotated_at, created_at, sign_in, tenant, client_id
      from git_token_credentials
      where org_id = ${tx.orgId} and (${afterId(after, 'installation_id')}::uuid is null or installation_id > ${afterId(after, 'installation_id')}::uuid)
      order by installation_id limit ${limit}`,
  },
  repositories: {
    columns: [
      'id',
      'org_id',
      'installation_id',
      'provider',
      'external_id',
      'full_name',
      'default_branch',
      'private',
      'archived',
      'html_url',
      'clone_url',
      'pushed_at',
      'synced_at',
      'removed_at',
      'can_push',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_repositories')<Row>`
      select id, org_id, installation_id, provider, external_id, full_name, default_branch, private, archived, html_url, clone_url, pushed_at,
        synced_at, removed_at, can_push
      from repositories where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  // MCH-9: the machines that the organisation connected, the removed ones too: its workspaces say on which one they are
  own_machines: {
    columns: ['id', 'org_id', 'name', 'system', 'system_version', 'facts', 'labels', 'isolation', 'version', 'trusted_only', 'paired_by', 'paired_at', 'paused_at', 'paused_by', 'emptied_at', 'empties_at', 'pool_id', 'removed_at', 'removed_by', 'last_seen_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_own_machines')<Row>`
      select id, org_id, name, system, system_version, facts, labels, isolation, version, trusted_only, paired_by, paired_at, paused_at, paused_by, emptied_at, empties_at, pool_id, removed_at, removed_by, last_seen_at, created_at
      from own_machines where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  own_machine_people: {
    columns: ['org_id', 'machine_id', 'user_id', 'added_by', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_own_machine_people')<Row>`
      select org_id, machine_id, user_id, added_by, created_at from own_machine_people
      where org_id = ${tx.orgId}
        and (${afterId(after, 'machine_id')}::uuid is null or (machine_id, user_id) > (${afterId(after, 'machine_id')}::uuid, ${afterId(after, 'user_id')}::uuid))
      order by machine_id, user_id limit ${limit}`,
  },
  // MCH-10: their pools with their rules, the removed ones too
  own_machine_pools: {
    columns: ['id', 'org_id', 'name', 'used_by', 'only_here', 'when_full', 'made_by', 'created_at', 'updated_at', 'removed_at', 'removed_by'],
    page: (tx, after, limit) => tx.named('privacy.export_t_own_machine_pools')<Row>`
      select id, org_id, name, used_by, only_here, when_full, made_by, created_at, updated_at, removed_at, removed_by
      from own_machine_pools where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  own_machine_pool_repositories: {
    columns: ['org_id', 'pool_id', 'repository_id', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_own_machine_pool_repositories')<Row>`
      select org_id, pool_id, repository_id, created_at from own_machine_pool_repositories
      where org_id = ${tx.orgId}
        and (${afterId(after, 'pool_id')}::uuid is null or (pool_id, repository_id) > (${afterId(after, 'pool_id')}::uuid, ${afterId(after, 'repository_id')}::uuid))
      order by pool_id, repository_id limit ${limit}`,
  },
  own_machine_pool_people: {
    columns: ['org_id', 'pool_id', 'user_id', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_own_machine_pool_people')<Row>`
      select org_id, pool_id, user_id, created_at from own_machine_pool_people
      where org_id = ${tx.orgId}
        and (${afterId(after, 'pool_id')}::uuid is null or (pool_id, user_id) > (${afterId(after, 'pool_id')}::uuid, ${afterId(after, 'user_id')}::uuid))
      order by pool_id, user_id limit ${limit}`,
  },
  // MCH-12: the systems in the company's network, for whom each one is open, and who used which one how much
  relay_systems: {
    columns: ['id', 'org_id', 'relay_id', 'ref', 'place', 'kind', 'name', 'address', 'hosts', 'port', 'reads_only', 'is_limited', 'signs_in', 'problem', 'gone_at', 'open_for', 'opened_by', 'opened_at', 'version', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_relay_systems')<Row>`
      select id, org_id, relay_id, ref, place, kind, name, address, hosts, port, reads_only, is_limited, signs_in, problem, gone_at, open_for, opened_by, opened_at, version, created_at
      from relay_systems where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  relay_system_openings: {
    columns: ['id', 'org_id', 'system_id', 'workspace_id', 'repository_id', 'rule_set_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_relay_system_openings')<Row>`
      select id, org_id, system_id, workspace_id, repository_id, rule_set_id
      from relay_system_openings where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  relay_system_uses: {
    columns: ['id', 'org_id', 'system_id', 'system_name', 'relay_name', 'workspace_id', 'data_connection_id', 'workspace_name', 'person', 'hour', 'connections', 'requests', 'refused', 'bytes_up', 'bytes_down', 'first_at', 'last_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_relay_system_uses')<Row>`
      select id, org_id, system_id, system_name, relay_name, workspace_id, data_connection_id, workspace_name, person, hour, connections, requests, refused, bytes_up, bytes_down, first_at, last_at
      from relay_system_uses where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  // TIM-4: what waits for a workspace or works in one; `resume` is the job that goes on with it, ids that the others name already
  workspace_line: {
    columns: ['id', 'org_id', 'workspace_id', 'project_id', 'kind', 'rank', 'subject', 'user_id', 'start_reason', 'actor_type', 'actor_id', 'state', 'blocked_by', 'asked_at', 'started_at', 'begun_at', 'ended_at', 'end_reason'],
    page: (tx, after, limit) => tx.named('privacy.export_t_workspace_line')<Row>`
      select id, org_id, workspace_id, project_id, kind, rank, subject, user_id, start_reason, actor_type, actor_id, state, blocked_by, asked_at, started_at, begun_at, ended_at, end_reason
      from workspace_line where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  // DOR-1: threads of Cowork that somebody started from outside the app, the states they were in and the messages that came for them; what was asked
  // and written is in the workspace's own export of its chats. What a thread found out about an incident is in `incidents`, which has only those that whoever asked may open
  cowork_threads: {
    columns: ['id', 'org_id', 'workspace_id', 'repository_id', 'acts_for', 'door', 'is_service', 'token_id', 'from_name', 'from_url', 'title', 'workspace_choice', 'permission_mode', 'open_pull_request', 'base_branch', 'onto_base', 'landed_commit', 'sources', 'budget_usd', 'spent_usd', 'without_price', 'level', 'started_in', 'state', 'state_at', 'plan', 'question', 'report', 'alarm_rules', 'measured', 'error_code', 'error_message', 'branch', 'pr_url', 'pr_number', 'stopped_by', 'created_at', 'started_at', 'ended_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_threads')<Row>`
      select id, org_id, workspace_id, repository_id, acts_for, door, is_service, token_id, from_name, from_url, title, workspace_choice, permission_mode, open_pull_request, base_branch, onto_base, landed_commit, sources,
        budget_usd, spent_usd, without_price, level, started_in, state, state_at, plan, question, report, alarm_rules, measured, error_code, error_message, branch, pr_url, pr_number, stopped_by, created_at, started_at, ended_at, updated_at
      from cowork_threads where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  cowork_thread_changes: {
    columns: ['org_id', 'thread_id', 'n', 'state', 'error_code', 'at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_thread_changes')<Row>`
      select org_id, thread_id, n, state, error_code, at
      from cowork_thread_changes
      where org_id = ${tx.orgId} and (${afterId(after, 'thread_id')}::uuid is null or (thread_id, n) > (${afterId(after, 'thread_id')}::uuid, ${afterId(after, 'n')}::int))
      order by thread_id, n limit ${limit}`,
  },
  cowork_thread_messages: {
    columns: ['id', 'org_id', 'thread_id', 'n', 'door', 'sent_by', 'is_service', 'token_id', 'from_name', 'state', 'how', 'error_code', 'created_at', 'taken_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_thread_messages')<Row>`
      select id, org_id, thread_id, n, door, sent_by, is_service, token_id, from_name, state, how, error_code, created_at, taken_at
      from cowork_thread_messages where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  // DOR-2: the workspaces that service tokens may use, the hosts of callers, which thread tells which of them, and what was sent there. Without the
  // secrets, and without the address: it may hold a key of the caller
  api_token_workspaces: {
    columns: ['org_id', 'token_id', 'workspace_id', 'named_by', 'named_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_api_token_workspaces')<Row>`
      select org_id, token_id, workspace_id, named_by, named_at from api_token_workspaces
      where org_id = ${tx.orgId} and (${afterId(after, 'token_id')}::uuid is null or (token_id, workspace_id) > (${afterId(after, 'token_id')}::uuid, ${afterId(after, 'workspace_id')}::uuid))
      order by token_id, workspace_id limit ${limit}`,
  },
  cowork_callback_hosts: {
    columns: ['id', 'org_id', 'host', 'old_secret_until', 'added_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_callback_hosts')<Row>`
      select id, org_id, host, old_secret_until, added_by, created_at, updated_at from cowork_callback_hosts
      where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid) order by id limit ${limit}`,
  },
  cowork_closed_doors: {
    columns: ['org_id', 'door', 'closed_by', 'closed_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_closed_doors')<Row>`
      select org_id, door, closed_by, closed_at from cowork_closed_doors
      where org_id = ${tx.orgId} and (${afterId(after, 'door')}::text is null or door > ${afterId(after, 'door')}::text) order by door limit ${limit}`,
  },
  cowork_thread_callbacks: {
    columns: ['org_id', 'thread_id', 'host_id', 'host', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_thread_callbacks')<Row>`
      select org_id, thread_id, host_id, host, created_at from cowork_thread_callbacks
      where org_id = ${tx.orgId} and (${afterId(after, 'thread_id')}::uuid is null or thread_id > ${afterId(after, 'thread_id')}::uuid) order by thread_id limit ${limit}`,
  },
  cowork_thread_calls: {
    columns: ['id', 'org_id', 'thread_id', 'n', 'from_state', 'to_state', 'changed', 'version', 'state', 'tries', 'created_at', 'ended_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_cowork_thread_calls')<Row>`
      select id, org_id, thread_id, n, from_state, to_state, changed, version, state, tries, created_at, ended_at from cowork_thread_calls
      where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid) order by id limit ${limit}`,
  },
  // MCH-1: the machines of threads; `workspace_id` is the machine, `parent_id` the workspace. The copies of disks (`workspace_copies`) are gone after minutes
  thread_machines: {
    columns: ['workspace_id', 'org_id', 'parent_id', 'thread_id', 'started_by', 'problem', 'created_at', 'began_at', 'disk_at', 'ready_at', 'over_at', 'delete_at', 'kept_at', 'kept_by', 'gone_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_thread_machines')<Row>`
      select workspace_id, org_id, parent_id, thread_id, started_by, problem, created_at, began_at, disk_at, ready_at, over_at, delete_at, kept_at, kept_by, gone_at
      from thread_machines where org_id = ${tx.orgId} and (${afterId(after, 'workspace_id')}::uuid is null or workspace_id > ${afterId(after, 'workspace_id')}::uuid)
      order by workspace_id limit ${limit}`,
  },
  workspace_events: {
    columns: ['id', 'org_id', 'workspace_id', 'at', 'from_state', 'to_state', 'reason', 'actor_type', 'actor_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_workspace_events')<Row>`
      select id, org_id, workspace_id, at, from_state, to_state, reason, actor_type, actor_id
      from workspace_events where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  agent_commits: {
    columns: ['id', 'org_id', 'workspace_id', 'repository_id', 'sha', 'session_id', 'title', 'named_as', 'user_id', 'why', 'signature', 'signature_doubt', 'committed_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_agent_commits')<Row>`
      select id, org_id, workspace_id, repository_id, sha, session_id, title, named_as, user_id, why, signature, signature_doubt, committed_at, created_at
      from agent_commits where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  commit_signing_keys: {
    // never the private half
    columns: ['id', 'org_id', 'user_id', 'public_key', 'fingerprint', 'origin', 'signer_name', 'signer_email', 'signs_from', 'ends_at', 'checks', 'created_by', 'created_at', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_commit_signing_keys')<Row>`
      select id, org_id, user_id, public_key, fingerprint, origin, signer_name, signer_email, signs_from, ends_at, checks, created_by, created_at, updated_at
      from commit_signing_keys where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  runner_events: {
    columns: ['id', 'org_id', 'workspace_id', 'runner_instance_id', 'type', 'at', 'received_at', 'payload', 'user_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_runner_events')<Row>`
      select id, org_id, workspace_id, runner_instance_id, type, at, received_at, payload, user_id
      from runner_events where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  objects: {
    columns: [
      'id',
      'org_id',
      'owner_user_id',
      'class',
      'bucket',
      'key',
      'workspace_id',
      'owner_ref',
      'file_name',
      'content_type',
      'size_bytes',
      'sha256',
      'version_id',
      'etag',
      'state',
      'reject_reason',
      'created_by',
      'created_at',
      'ready_at',
      'expires_at',
      'verifying_since',
    ],
    page: (tx, after, limit) => withoutPrivateObjects(tx, (isOfOthers) => tx.named('privacy.export_t_objects')<Row>`
      select o.id, o.org_id, o.owner_user_id, o.class, o.bucket, o.key, o.workspace_id, o.owner_ref, case when ${objectIsReadable(tx)} then o.file_name end as file_name, o.content_type, o.size_bytes, o.sha256,
        o.version_id, o.etag, o.state, o.reject_reason, o.created_by, o.created_at, o.ready_at, o.expires_at, o.verifying_since
      from objects o where o.org_id = ${tx.orgId} and ${isOfOthers} and (${afterId(after)}::uuid is null or o.id > ${afterId(after)}::uuid)
      order by o.id limit ${limit}`),
  },
  storage_usage: {
    columns: ['org_id', 'bytes', 'updated_at'],
    page: async (tx, after) => (after ? [] : tx.named('privacy.export_t_storage_usage')<Row>`select org_id, bytes, updated_at from storage_usage where org_id = ${tx.orgId}`),
  },
  org_plans: {
    columns: ['org_id', 'plan_id', 'overrides', 'period_anchor_day', 'assigned_by', 'assigned_at'],
    page: async (tx, after) =>
      after ? [] : tx.named('privacy.export_t_org_plans')<Row>`select org_id, plan_id, overrides, period_anchor_day, assigned_by, assigned_at from org_plans where org_id = ${tx.orgId}`,
  },
  usage_events: {
    columns: ['id', 'org_id', 'meter', 'quantity', 'occurred_at', 'workspace_id', 'user_id', 'dimensions', 'rollup_keys', 'source', 'idempotency_key', 'recorded_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_usage_events')<Row>`
      select id, org_id, meter, quantity, occurred_at, workspace_id, user_id, dimensions, rollup_keys, source, idempotency_key, recorded_at
      from usage_events where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  usage_daily: {
    columns: ['org_id', 'day', 'meter', 'dimension_key', 'slot', 'quantity', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_usage_daily')<Row>`
      select org_id, day::text as day, meter, dimension_key, slot, quantity, updated_at
      from usage_daily
      where org_id = ${tx.orgId}
        and (${after ? (after.day as string) : null}::date is null
          or (day, meter, dimension_key, slot) > (${after ? (after.day as string) : null}::date, ${after?.meter ?? null}::text, ${after?.dimension_key ?? null}::text, ${after?.slot ?? null}::smallint))
      order by day, meter, dimension_key, slot limit ${limit}`,
  },
  billing_customers: {
    columns: ['org_id', 'provider', 'customer_ref', 'billing_email', 'created_at', 'updated_at'],
    page: async (tx, after) =>
      after
        ? []
        : tx.named('privacy.export_t_billing_customers')<Row>`
            select org_id, provider, customer_ref, billing_email::text as billing_email, created_at, updated_at from billing_customers where org_id = ${tx.orgId}`,
  },
  billing_subscriptions: {
    columns: [
      'id',
      'org_id',
      'provider',
      'subscription_ref',
      'customer_ref',
      'price_ref',
      'plan_id',
      'status',
      'current_period_start',
      'current_period_end',
      'cancel_at_period_end',
      'past_due_since',
      'grace_reminded_at',
      'downgraded_at',
      'last_event_at',
      'created_at',
      'updated_at',
    ],
    page: (tx, after, limit) => tx.named('privacy.export_t_billing_subscriptions')<Row>`
      select id, org_id, provider, subscription_ref, customer_ref, price_ref, plan_id, status, current_period_start, current_period_end,
        cancel_at_period_end, past_due_since, grace_reminded_at, downgraded_at, last_event_at, created_at, updated_at
      from billing_subscriptions where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  billing_usage_reports: {
    columns: ['org_id', 'meter', 'day', 'subscription_ref', 'quantity', 'reported_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_billing_usage_reports')<Row>`
      select org_id, meter, day::text as day, subscription_ref, quantity, reported_at
      from billing_usage_reports
      where org_id = ${tx.orgId}
        and (${after?.meter ?? null}::text is null or (meter, day) > (${after?.meter ?? null}::text, ${after ? (after.day as string) : null}::date))
      order by meter, day limit ${limit}`,
  },
  // WEB-17: the shared AI connections (never the key or its last characters), their workspaces and the policy.
  org_ai_connections: {
    columns: ['id', 'org_id', 'slug', 'name', 'provider_type', 'preset_id', 'base_url', 'models', 'default_model', 'model_details', 'workspace_scope', 'version', 'created_by', 'updated_by', 'created_at', 'updated_at', 'last_error_code', 'last_error_at', 'last_error_workspace_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_ai_connections')<Row>`
      select id, org_id, slug, name, provider_type, preset_id, base_url, models, default_model, model_details, workspace_scope, version, created_by, updated_by, created_at, updated_at,
        last_error_code, last_error_at, last_error_workspace_id
      from org_ai_connections where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  org_ai_connection_workspaces: {
    columns: ['org_id', 'connection_id', 'workspace_id'],
    page: (tx, after, limit) => tx.named('privacy.export_t_org_ai_connection_workspaces')<Row>`
      select org_id, connection_id, workspace_id
      from org_ai_connection_workspaces
      where org_id = ${tx.orgId}
        and (${afterId(after, 'connection_id')}::uuid is null
          or (connection_id, workspace_id) > (${afterId(after, 'connection_id')}::uuid, ${afterId(after, 'workspace_id')}::uuid))
      order by connection_id, workspace_id limit ${limit}`,
  },
  org_ai_policies: {
    columns: ['org_id', 'allowed_models', 'allowed_mcp_servers', 'default_permission_mode', 'allow_bypass_permissions', 'allow_workspace_connections', 'allow_look_back', 'default_connection_slug', 'hosted_model_enabled', 'uses_ai', 'model_words', 'model_words_version', 'model_words_at', 'dictation', 'dictation_version', 'dictation_at', 'talk', 'talk_version', 'talk_at', 'version', 'updated_by', 'updated_at'],
    page: async (tx, after) =>
      after
        ? []
        : tx.named('privacy.export_t_org_ai_policies')<Row>`
            select org_id, allowed_models, allowed_mcp_servers, default_permission_mode, allow_bypass_permissions, allow_workspace_connections, allow_look_back, default_connection_slug, hosted_model_enabled, uses_ai, model_words, model_words_version, model_words_at, dictation, dictation_version, dictation_at, talk, talk_version, talk_at, version, updated_by, updated_at
            from org_ai_policies where org_id = ${tx.orgId}`,
  },
  // EVR-4: how long people talked with the agent; the number of the talk that goes on says nothing
  talk_days: {
    columns: ['org_id', 'user_id', 'day', 'seconds', 'seen_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_talk_days')<Row>`
      select org_id, user_id, to_char(day, 'YYYY-MM-DD') as day, seconds, seen_at from talk_days
      where org_id = ${tx.orgId} and (${(after?.user_id as string) ?? null}::uuid is null or (user_id, day) > (${(after?.user_id as string) ?? null}::uuid, ${(after?.day as string) ?? null}::date))
      order by user_id, day limit ${limit}`,
  },
  org_agent_limits: {
    columns: ['org_id', 'specs_day_usd', 'recovery_day_usd', 'request_usd', 'runs_day_usd', 'run_usd', 'runs_at_once', 'jobs_at_once', 'answers_per_person', 'version', 'updated_by', 'updated_at'],
    page: async (tx, after) =>
      after
        ? []
        : tx.named('privacy.export_t_org_agent_limits')<Row>`
            select org_id, specs_day_usd, recovery_day_usd, request_usd, runs_day_usd, run_usd, runs_at_once, jobs_at_once, answers_per_person, version, updated_by, updated_at
            from org_agent_limits where org_id = ${tx.orgId}`,
  },
  // MCH-5 (#2330): Docker in the workspaces: what the organisation set, what each workspace said of its machine, and what it used on a day
  org_containers: {
    columns: ['org_id', 'is_on', 'memory_mb', 'disk_gb', 'version', 'updated_by', 'updated_at'],
    page: async (tx, after) =>
      after ? [] : tx.named('privacy.export_t_org_containers')<Row>`select org_id, is_on, memory_mb, disk_gb, version, updated_by, updated_at from org_containers where org_id = ${tx.orgId}`,
  },
  // MCH-8 (#2333): who accepted the licence of the Android tools
  org_phone_licences: {
    columns: ['org_id', 'licence', 'accepted_by', 'accepted_at'],
    page: async (tx, after) => (after ? [] : tx.named('privacy.export_t_org_phone_licences')<Row>`select org_id, licence, accepted_by, accepted_at from org_phone_licences where org_id = ${tx.orgId}`),
  },
  workspace_containers: {
    columns: ['org_id', 'workspace_id', 'can', 'reason', 'told_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_workspace_containers')<Row>`
      select org_id, workspace_id, can, reason, told_at
      from workspace_containers where org_id = ${tx.orgId} and (${afterId(after, 'workspace_id')}::uuid is null or workspace_id > ${afterId(after, 'workspace_id')}::uuid)
      order by workspace_id limit ${limit}`,
  },
  workspace_container_days: {
    columns: ['org_id', 'workspace_id', 'day', 'seconds', 'memory_bytes', 'disk_bytes', 'packages', 'packages_bytes'],
    page: (tx, after, limit) => tx.named('privacy.export_t_workspace_container_days')<Row>`
      select org_id, workspace_id, day::text as day, seconds::float8 as seconds, memory_bytes::float8 as memory_bytes, disk_bytes::float8 as disk_bytes, packages, packages_bytes::float8 as packages_bytes
      from workspace_container_days
      where org_id = ${tx.orgId} and (${afterId(after, 'workspace_id')}::uuid is null or (workspace_id, day) > (${afterId(after, 'workspace_id')}::uuid, ${afterId(after, 'day')}::date))
      order by workspace_id, day limit ${limit}`,
  },
  // SHW-2 (#2340): how far people may share a running app. The addresses themselves live for some days
  preview_rules: {
    columns: ['org_id', 'owners', 'editors', 'days', 'revision', 'updated_by', 'updated_at'],
    page: async (tx, after) =>
      after ? [] : tx.named('privacy.export_t_preview_rules')<Row>`select org_id, owners, editors, days, revision, updated_by, updated_at from preview_rules where org_id = ${tx.orgId}`,
  },
  // CTL-1 (#2381): the budgets in money and what was spent, whoever pays the model
  spend_budgets: {
    columns: ['org_id', 'id', 'scope', 'user_id', 'work', 'period', 'amount_microusd', 'warn_percent', 'version', 'created_by', 'created_at', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spend_budgets')<Row>`
      select org_id, id, scope, user_id, work, period, amount_microusd, warn_percent, version, created_by, created_at, updated_by, updated_at
      from spend_budgets where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  // CTL-2 (#2382): the budgets of groups, which group counts for somebody, the names of the groups, and who asked for more
  spend_group_budgets: {
    columns: ['org_id', 'id', 'group_id', 'directory_group_id', 'share', 'work', 'period', 'amount_microusd', 'warn_percent', 'owner_user_id', 'version', 'created_by', 'created_at', 'updated_by', 'updated_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spend_group_budgets')<Row>`
      select org_id, id, group_id, directory_group_id, share, work, period, amount_microusd, warn_percent, owner_user_id, version, created_by, created_at, updated_by, updated_at
      from spend_group_budgets where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  spend_group_choices: {
    columns: ['org_id', 'user_id', 'group_id', 'directory_group_id', 'chosen_by', 'chosen_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spend_group_choices')<Row>`
      select org_id, user_id, group_id, directory_group_id, chosen_by, chosen_at
      from spend_group_choices where org_id = ${tx.orgId} and (${afterId(after, 'user_id')}::uuid is null or user_id > ${afterId(after, 'user_id')}::uuid)
      order by user_id limit ${limit}`,
  },
  spend_groups: {
    columns: ['org_id', 'id', 'name', 'from_directory'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spend_groups')<Row>`
      select org_id, id, name, from_directory
      from spend_groups where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  spend_requests: {
    columns: ['org_id', 'id', 'user_id', 'scope', 'group_id', 'budget_id', 'work', 'period', 'period_start', 'period_end', 'amount_microusd', 'until_at', 'reason', 'state', 'granted_microusd', 'by_rule', 'first_user_id', 'told_all_at', 'decided_by', 'decided_at', 'created_at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spend_requests')<Row>`
      select org_id, id, user_id, scope, group_id, budget_id, work, period, period_start, period_end, amount_microusd, until_at, reason, state, granted_microusd, by_rule, first_user_id, told_all_at, decided_by, decided_at, created_at
      from spend_requests where org_id = ${tx.orgId} and (${afterId(after)}::uuid is null or id > ${afterId(after)}::uuid)
      order by id limit ${limit}`,
  },
  spend_entries: {
    columns: ['org_id', 'key', 'at', 'user_id', 'group_id', 'workspace_id', 'repositories', 'session_id', 'thread_id', 'work', 'model', 'connection_kind', 'microusd', 'priced', 'purse_id', 'recorded_at', 'work_ms'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spend_entries')<Row>`
      select org_id, key, at, user_id, group_id, workspace_id, repositories, session_id, thread_id, work, model, connection_kind, microusd, priced, purse_id, recorded_at, work_ms
      from spend_entries where org_id = ${tx.orgId} and (${afterId(after, 'key')}::text is null or key > ${afterId(after, 'key')}::text)
      order by key limit ${limit}`,
  },
  // CTL-12 (#2392): what the chats are called in which people used something
  spend_places: {
    columns: ['org_id', 'user_id', 'workspace_id', 'session_id', 'thread_id', 'runner_project_id', 'title', 'at'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spend_places')<Row>`
      select org_id, user_id, workspace_id, session_id, thread_id, runner_project_id, title, at
      from spend_places where org_id = ${tx.orgId} and (${afterId(after, 'user_id')}::uuid is null
        or (user_id, workspace_id, session_id) > (${afterId(after, 'user_id')}::uuid, ${afterId(after, 'workspace_id')}::uuid, ${afterId(after, 'session_id')}::text))
      order by user_id, workspace_id, session_id limit ${limit}`,
  },
  spend_buckets: {
    columns: ['org_id', 'subject', 'at', 'work', 'slot', 'microusd'],
    page: (tx, after, limit) => tx.named('privacy.export_t_spend_buckets')<Row>`
      select org_id, subject, at, work, slot, microusd
      from spend_buckets
      where org_id = ${tx.orgId}
        and (${afterId(after, 'subject')}::text is null
          or (subject, at, work, slot) > (${afterId(after, 'subject')}::text, ${after ? (after.at as Date) : null}::timestamptz, ${afterId(after, 'work')}::text, ${after ? (after.slot as number) : null}::smallint))
      order by subject, at, work, slot limit ${limit}`,
  },
  // SPC-13's part (#1132): the specs projects, with their documents, versions, comments, work items and approvals.
  ...SPEC_TABLE_FILES,
  // QAL-4: where knowledge comes from, meetings, Figma, measurements, the trackers, how feedback arrives, what automations did
  ...KNOWLEDGE_TABLE_FILES,
  // QAL-4 (#2107): tests, bugs, test data, and the runs and ticks of work items
  ...TEST_TABLE_FILES,
  // QAL-4 (#2107): demands, questions, goals, terms, programmes and the other plans of Specs
  ...PLAN_TABLE_FILES,
  // QAL-4 (#2107): code that was brought in, old systems, rules that experts answered for, and what a change touches
  ...CODE_TABLE_FILES,
  ...REVIEW_TABLE_FILES,
  ...COWORK_TABLE_FILES,
  ...PUBLICATION_TABLE_FILES,
  ...COMPUTER_TABLE_FILES,
  ...TUNNEL_TABLE_FILES,
  // QAL-4: old and new system compared, the switch and the closing, recovery runs, the rules of features, where they are live, forks
  ...REPLACEMENT_TABLE_FILES,
  // STU-2, ONT-6: Studio's projects with every version of their files, and their business maps
  ...STUDIO_TABLE_FILES,
}

/** Encrypted columns beside those of a table file: a part of the archive opens them with the organisation's key and writes what they hold. */
export const OPENED_COLUMNS: Record<string, readonly string[]> = {
  // studio-judge-answers.jsonl (QUA-1, studio/judges/privacy.ts)
  studio_judge_answers: ['about_encrypted', 'content_encrypted'],
  studio_judge_measurements: ['reasons_encrypted'],
  // studio-class-cases.jsonl (FLW-6, studio/classes/privacy.ts)
  studio_class_cases: ['about_encrypted', 'content_encrypted'],
  studio_class_measurements: ['reasons_encrypted'],
  // studio-improve-decisions.jsonl (QUA-5, studio/improve/privacy.ts)
  studio_improve_decisions: ['body_encrypted'],
  // studio-findings.jsonl (EVA-7, the same file)
  studio_findings: ['name_encrypted', 'needs_encrypted'],
  studio_finding_events: ['body_encrypted'],
  // studio-content-rules.jsonl (SAF-1, studio/content-rules/privacy.ts)
  studio_content_rules: ['rules_encrypted'],
  // studio-rule-examples.jsonl (SAF-2, the same file)
  studio_rule_examples: ['example_encrypted'],
  // studio-control-states.jsonl (GRD-3, the same file)
  studio_control_states: ['reason_encrypted'],
}

/**
 * Every table column each kind of export carries: the named parts of export-job.ts, then `TABLE_FILES`. A column of a
 * named part is listed under the table it comes from, whatever key the part writes it as (`created_at` → `joinedAt`).
 */
export const EXPORTED_COLUMNS: Record<ExportKind, Record<string, readonly string[]>> = {
  org: {
    // org.json
    organizations: ['id', 'slug', 'name', 'created_at', 'created_by', 'settings', 'personal'],
    // members.json (a member's email address and name with their membership)
    memberships: ['org_id', 'user_id', 'role', 'created_at', 'invited_by', 'ends_at', 'ends_set_by', 'role_group', 'studio_approver', 'auditor', 'signed_in_on', 'signed_in_by', 'used_on', 'token_used_on'],
    users: ['id', 'primary_email', 'display_name'],
    // invitations.json
    invitations: ['id', 'org_id', 'email', 'role', 'invited_by', 'created_at', 'expires_at', 'accepted_at', 'accepted_by', 'revoked_at', 'start_kind', 'start_id'],
    // workspaces/<id>/workspace.json
    workspaces: ['id', 'org_id', 'name', 'owner_user_id', 'kind', 'spec_project_id', 'resource_class', 'idle_stop_minutes', 'time_zone', 'created_at', 'last_active_at', 'own_machine_id', 'own_machine_pool_id', 'system'],
    workspace_access: ['workspace_id', 'org_id', 'user_id', 'role', 'added_by', 'created_at'],
    // CTL-5: whose place there is closed, and whom an owner let in by name
    workspace_access_held: ['workspace_id', 'org_id', 'user_id', 'role', 'added_by', 'created_at', 'held_at', 'why', 'provider', 'base_url'],
    workspace_repository_allowances: ['workspace_id', 'org_id', 'user_id', 'repository_id', 'allowed_by', 'allowed_at'],
    workspace_repositories: ['workspace_id', 'org_id', 'repository_id', 'position', 'folder_name'],
    // audit-log.jsonl (PLT-10's export of the sealed rows)
    [AUDIT_EXPORT_COLUMNS.table]: AUDIT_EXPORT_COLUMNS.columns,
    // specs/<project key>/feedback.json, themes.json, feedback-links.json, feedback-quotes.json, theme-cases.json, theme-verdicts.json, theme-answers.json and theme-lives.json (SAG-05's part, FB-1's quotes, SCP-8's cases, FDB-1's verdicts, feedback/privacy.ts)
    feedback_items: ['id', 'org_id', 'project_id', 'number', 'source', 'status', 'created_at', 'updated_at', 'title', 'body', 'metadata', 'submitter', 'theme_id', 'duplicate_of', 'kind', 'errors', 'times', 'last_at'],
    // BTN-4: what an alarm has besides, in feedback.json too
    feedback_alarms: ['tool', 'state', 'service', 'environment', 'severity', 'latest_text', 'link', 'began_at', 'resolved_at', 'follows', 'others', 'merges'],
    // NXT-1: what the team answered to a message, in feedback.json too
    feedback_replies: ['text', 'replied_by', 'replied_at'],
    feedback_themes: ['id', 'org_id', 'project_id', 'number', 'title', 'description', 'status', 'type', 'priority', 'feature_id', 'brief', 'created_at', 'updated_at', 'created_by', 'assignee_id'],
    feedback_links: ['id', 'org_id', 'project_id', 'from_kind', 'from_id', 'to_kind', 'to_id', 'url', 'title', 'created_at', 'created_by'],
    feedback_quotes: ['id', 'org_id', 'project_id', 'theme_id', 'item_id', 'text', 'start_offset', 'end_offset', 'created_at', 'created_by'],
    feedback_theme_cases: [
      'theme_id', 'org_id', 'project_id', 'state', 'later_on', 'problem', 'audience', 'value', 'measure', 'risks', 'do_nothing', 'figures',
      'shipped_at', 'result', 'result_note', 'result_by', 'result_at', 'created_by', 'updated_by', 'created_at', 'updated_at',
    ],
    feedback_theme_decisions: ['id', 'org_id', 'project_id', 'theme_id', 'decision', 'later_on', 'reason', 'decided_by', 'decided_at'],
    // FDB-2: what somebody decided should happen with a theme
    feedback_theme_answers: [
      'id', 'org_id', 'project_id', 'theme_id', 'answer', 'reason', 'look_again_on', 'work_item_id', 'spec_id', 'asked', 'suggested', 'decided_by', 'decided_at', 'ended_at', 'returned',
    ],
    feedback_theme_verdicts: [
      'id', 'org_id', 'project_id', 'theme_id', 'verdict', 'against', 'sentence', 'question', 'answer', 'back_days', 'back_version', 'rests_on', 'read', 'source', 'asked_by',
      'made_at', 'checked_at',
    ],
    // FDB-3: when a theme was live, what was sent to the people who wrote, and what became of each message, without who they are
    feedback_theme_lives: [
      'id', 'org_id', 'project_id', 'theme_id', 'live_at', 'source', 'release_id', 'version', 'marked_by', 'made_at', 'goes_out_at', 'subject', 'words', 'told_by', 'told_at', 'by_itself',
      'ended_at', 'ended', 'back_item_id', 'back_at', 'back_version',
    ],
    feedback_told: ['live_id', 'channel', 'state', 'problem', 'asked_at', 'changed_at'],
    feedback_told_items: ['told_id', 'item_id'],
    // specs/<project key>/automations.json (SAG-04's part, automations/privacy.ts)
    automations: [
      'id',
      'org_id',
      'project_id',
      'name',
      'enabled',
      'trigger',
      'triggers',
      'restrictions',
      'accepted_restrictions',
      'paused_reason',
      'failure_streak',
      'next_run_at',
      'created_at',
      'updated_at',
      'action',
      'run_as_user_id',
      'run_as_accepted_at',
      'pending_run_as_user_id',
      'created_by',
      'updated_by',
      'recommended_id',
      'recommended_version',
      'switched_by',
      'switched_at',
    ],
    // LRN-3: in the same file, each automation's notes as they are now
    automation_notes: ['org_id', 'automation_id', 'keeps', 'notes'],
    ...Object.fromEntries(Object.entries(TABLE_FILES).map(([table, f]) => [table, [...f.columns, ...(OPENED_COLUMNS[table] ?? [])]])),
    // SCN-1's part (security/findings/privacy.ts), which leaves out what whoever asked may not open
    ...SECURITY_ORG_COLUMNS,
    // SCN-2's part (security/search/privacy.ts), which does the same
    ...SEARCH_ORG_COLUMNS,
    // AUT-6's part (incidents/privacy.ts), which does the same
    ...INCIDENT_ORG_COLUMNS,
    ...PUBLIC_CODE_ORG_COLUMNS,
    ...ENVIRONMENT_ORG_COLUMNS,
    // CTL-11's part (benefit/privacy.ts): without the persons
    ...BENEFIT_ORG_COLUMNS,
    // WIS-3's part (wiki/privacy.ts), which does the same
    ...WIKI_ORG_COLUMNS,
    // WIS-4's part (data-connections/privacy.ts): without a secret, and without what is in the databases
    ...DATA_ORG_COLUMNS,
    ...MAP_ASK_ORG_COLUMNS,
    // CMP-3's part (company-map/sources/privacy.ts): without the secret of the marks, and without what is in the sources
    ...SOURCES_ORG_COLUMNS,
    ...DRAFT_ORG_COLUMNS,
    ...WATCHED_ORG_COLUMNS,
    ...MATCH_ORG_COLUMNS,
    ...QUALITY_ORG_COLUMNS,
    ...WRONG_ORG_COLUMNS,
    ...COMPANY_MAP_ORG_COLUMNS,
    ...MODELS_ORG_COLUMNS,
    ...NOTES_ORG_COLUMNS,
  },
  personal: {
    // profile.json, identities.json, sign-in-sessions.json
    users: ['id', 'primary_email', 'email_verified', 'display_name', 'work_area', 'accepts_at_once', 'quiet_use_sign', 'language', 'browser_language', 'created_at', 'last_sign_in_at'],
    user_identities: ['id', 'user_id', 'provider', 'subject', 'email', 'issued_by', 'created_at'],
    // git-identities.json (BRN-4), only when the person linked an account
    user_git_identities: ['user_id', 'provider', 'host_user_id', 'login', 'display_name', 'commit_email', 'linked_at', 'updated_at'],
    // git-accounts.json (PRQ-6), only when they linked one for commits in their name
    person_git_accounts: ['org_id', 'user_id', 'provider', 'base_url', 'host_user_id', 'login', 'display_name', 'commit_email', 'state', 'linked_at', 'updated_at'],
    // git-repository-rights.json (CTL-5, modules/repository-rights/privacy.ts), only when a Git server was asked for them
    repository_rights: ['org_id', 'user_id', 'repository_id', 'base_url', 'can_read', 'asked_at'],
    repository_rights_looks: ['org_id', 'user_id', 'base_url', 'account', 'asked_at', 'tried_at', 'problem'],
    // git-signing-keys.json (PRQ-7), only when they have a key of their own for commits in their name; never the private half
    commit_signing_keys: ['id', 'org_id', 'user_id', 'public_key', 'fingerprint', 'origin', 'signs_from', 'ends_at', 'checks', 'created_at', 'updated_at'],
    // outside-accounts.json (NXT-1), only when they gave a token of their own for a connected system
    outside_action_accounts: ['org_id', 'user_id', 'connection_id', 'account_id', 'account_name', 'expires_at', 'ended_at', 'added_at'],
    // git-commits.json (PRQ-6), only when their name stands on one that is still listed
    agent_commits: ['id', 'org_id', 'workspace_id', 'repository_id', 'sha', 'session_id', 'title', 'named_as', 'user_id', 'why', 'signature', 'signature_doubt', 'committed_at', 'created_at'],
    user_sessions: [
      'id',
      'user_id',
      'created_at',
      'last_seen_at',
      'idle_expires_at',
      'absolute_expires_at',
      'revoked_at',
      'revoked_reason',
      'current_org_id',
      'authenticated_at',
      'created_ip',
      'user_agent',
      'identity_provider_id',
      'proved_at',
      'sign_in_method',
    ],
    // memberships.json
    memberships: ['org_id', 'user_id', 'role', 'created_at', 'invited_by', 'ends_at', 'studio_approver', 'auditor', 'signed_in_on', 'signed_in_by', 'used_on', 'token_used_on'],
    // notification-preferences.json, notifications.json
    notification_preferences: ['user_id', 'org_id', 'type', 'channel', 'enabled', 'updated_at'],
    notifications: ['id', 'org_id', 'user_id', 'type', 'payload', 'resource_type', 'resource_id', 'dedupe_key', 'created_at', 'read_at', 'archived_at', 'actor_id', 'actor_name'],
    // push-devices.json (EVR-1): the devices that get messages, and when it is quiet there
    push_devices: ['id', 'user_id', 'session_id', 'service', 'kind', 'system', 'browser', 'created_at', 'seen_at', 'last_sent_at', 'last_arrived_at', 'unanswered', 'paused_until', 'ended_at', 'ended_why'],
    push_settings: ['user_id', 'quiet', 'quiet_from', 'quiet_to', 'quiet_weekend', 'time_zone', 'shows', 'updated_at'],
    // legal-acceptances.json (OPS-14)
    legal_acceptances: ['user_id', 'document', 'version', 'accepted_at'],
    // tours.json (LIB-5)
    user_tours: ['user_id', 'tour', 'step', 'address', 'quiet', 'changed_at'],
    // private-area.json and private-area/ (KNW-3, knowledge/private/export.ts): what the person keeps for themselves
    spec_projects: ['private_of'],
    knowledge_files: ['id', 'org_id', 'kind', 'name', 'description', 'status', 'created_at', 'updated_at', 'withdrawn_note', 'withdrawn_at'],
    knowledge_versions: ['content_type', 'size_bytes', 'file_id', 'version', 'personal_data_decision', 'personal_data_at'],
    knowledge_folders: ['name'],
    spec_documents: ['name', 'markdown'],
    // oauth-grants.json (HND-06's part, modules/oauth/export.ts): the person's grants, each with its app's name and kind
    oauth_grants: ['id', 'user_id', 'client_id', 'scopes', 'resources', 'created_at', 'last_used_at', 'revoked_at', 'revoked_reason', 'last_client_info', 'identity_provider_id', 'identity_provider_until'],
    oauth_clients: ['kind', 'client_name'],
    // comments.json, comment-reads.json (SPC-05's part, specs/comments-export.ts): the person's comments, each with its
    // thread and document, and when they last opened each thread
    spec_comments: ['id', 'org_id', 'thread_id', 'author_user_id', 'source', 'source_ref', 'body', 'mentions', 'edited_at', 'deleted_at', 'created_at'],
    spec_comment_threads: ['id', 'project_id', 'document_id', 'kind'],
    spec_comment_reads: ['org_id', 'thread_id', 'user_id', 'last_read_at'],
    // suggestions.json (the same part): the changes the person proposed in documents
    spec_suggestions: ['id', 'org_id', 'project_id', 'document_id', 'author_user_id', 'source', 'source_ref', 'kind', 'before_text', 'after_text', 'truncated', 'note', 'status', 'decided_at', 'created_at'],
    // saved-views.json (SPC-11's part, specs/work-items/views-export.ts): the views the person owns
    spec_saved_views: ['id', 'org_id', 'project_id', 'owner_user_id', 'name', 'kind', 'query', 'layout', 'shared', 'position', 'created_at', 'updated_at'],
    // attachments.json and attachments/ (SPC-17's part, specs/attachments-personal-export.ts): the person's ready
    // attachments and their files
    spec_attachments: ['id', 'org_id', 'project_id', 'target_type', 'target_id', 'document_id', 'name', 'content_type', 'size_bytes', 'sha256', 'width', 'height', 'created_by', 'created_at', 'deleted_at'],
    // feedback.json (SAG-05's part, feedback/privacy.ts): the feedback items the person sent
    feedback_items: ['id', 'org_id', 'project_id', 'number', 'source', 'status', 'created_at', 'updated_at', 'title', 'body', 'metadata', 'submitter'],
    // NXT-1: what the team answered them, in feedback.json too, without who did
    feedback_replies: ['text', 'replied_at'],
    // feedback-told.json (FDB-3, feedback/privacy.ts): that they were told in Nexgile that something they wrote about is live, with the words
    feedback_told: ['org_id', 'project_id', 'asked_at'],
    feedback_theme_lives: ['theme_id', 'subject', 'words'],
    // agent-chats.json (SAG-09's part, specs/agent-chat/privacy.ts): the person's chats that are not deleted, with their messages
    spec_agent_chats: ['id', 'org_id', 'project_id', 'user_id', 'title', 'context', 'continued_from', 'created_at', 'updated_at', 'pinned_at', 'archived_at', 'last_read_at', 'model_connection', 'model_id', 'model_word'],
    spec_agent_chat_messages: ['id', 'org_id', 'chat_id', 'role', 'text', 'status', 'error_code', 'citations', 'proposals', 'tools_unreachable', 'cost_usd', 'model', 'answer_model', 'context', 'refs', 'questions', 'taken', 'answers', 'attachments', 'skill_ids', 'delivery', 'steered_into', 'queued_at', 'todo', 'written_pages', 'step_count', 'is_summary', 'edited_at', 'created_at', 'finished_at'],
    spec_agent_chat_steps: ['org_id', 'message_id', 'position', 'kind', 'tool', 'target_kind', 'target_id', 'target_path', 'target_line', 'target_commit', 'state', 'helper', 'started_at', 'ended_at'],
    spec_agent_chat_helpers: ['org_id', 'message_id', 'position', 'title', 'state', 'reason', 'cost_usd', 'result', 'stopped_by', 'started_at', 'ended_at'],
    several_answers: ['id', 'org_id', 'message_id', 'state', 'reason', 'models', 'cost_usd', 'sources', 'course', 'created_at', 'ended_at'],
    // studio-chats.json (STU-3): the person's chats with Studio's assistant that are not deleted, with what it proposes in them
    studio_chats: ['id', 'org_id', 'project_id', 'user_id', 'title', 'created_at', 'updated_at'],
    studio_chat_messages: ['id', 'role', 'status', 'text', 'questions', 'proposals', 'answers', 'note', 'model', 'cost_usd', 'created_at'],
    studio_drafts: ['base_version', 'summary', 'files', 'tests_because'],
    studio_chat_documents: ['id', 'name', 'message_id', 'content'],
    // studio-versions.json (STU-2's part, studio/privacy.ts): the versions the person made of Studio's projects
    studio_projects: ['title'],
    studio_versions: ['org_id', 'project_id', 'version', 'made_by', 'created_by', 'created_at', 'message'],
    // studio-decisions.json (ONT-6): what the person decided about the business maps of these projects
    studio_map_decisions: ['org_id', 'project_id', 'kind', 'entry_id', 'decision', 'person_id', 'decided_at', 'note', 'version'],
    // studio-test-decisions.json (EVL-4): in which settled cases the person said who was right
    studio_test_cases: ['org_id', 'project_id', 'case_id', 'who_was_right', 'decided_by', 'decided_at', 'note'],
    studio_test_sets: ['title'],
    // studio-case-tests.json (QUA-3): which tests of real cases the person took over or declined
    studio_case_tests: ['org_id', 'id', 'project_id', 'title', 'state', 'decided_by', 'decided_at', 'project_version'],
    // studio-improve-decisions.json (QUA-5, studio/improve/privacy.ts): which changes the person took over or refused, and why
    studio_improve_decisions: ['org_id', 'id', 'project_id', 'decision', 'version', 'branch_id', 'body_encrypted', 'decided_by', 'decided_at'],
    // studio-findings.json (EVA-7, the same file): what the person said about findings
    studio_finding_events: ['org_id', 'id', 'finding_id', 'project_id', 'at', 'what', 'details', 'body_encrypted', 'by_user', 'to_user'],
    studio_finding_choices: ['org_id', 'user_id', 'every', 'at_hour', 'time_zone', 'of_all', 'sent_at'],
    // security-findings.json (SCN-1, security/findings/privacy.ts): what the person said about findings
    ...SECURITY_PERSONAL_COLUMNS,
    // code-searches.json (SCN-2, security/search/privacy.ts): the searches that the person started
    ...SEARCH_PERSONAL_COLUMNS,
    // incidents.json (AUT-6, incidents/privacy.ts): what the person did with incidents
    ...INCIDENT_PERSONAL_COLUMNS,
    ...ENVIRONMENT_PERSONAL_COLUMNS,
    // wiki-pages.json (WIS-3, wiki/privacy.ts): the parts of a repository's wiki that the person wrote
    ...WIKI_PERSONAL_COLUMNS,
    // data-questions.json and data-questions-across.json (WIS-4, ACR-3, data-connections/privacy.ts): what the person asked the databases of the organisation, one alone and several with one question
    ...DATA_PERSONAL_COLUMNS,
    // map-questions.json (USE-10): what the person asked the company map
    ...MAP_ASK_PERSONAL_COLUMNS,
    // map-words.json (USE-1): what words with several meanings mean for the person
    ...MAP_WORDS_PERSONAL_COLUMNS,
    // company-sources.json (CMP-3, company-map/sources/privacy.ts): those that the person is responsible for, or brought into the list
    ...SOURCES_PERSONAL_COLUMNS,
    // map-drafts.json (DRF-1): which drafts of the company map the person let an agent make, and which of its questions they answered
    ...DRAFT_PERSONAL_COLUMNS,
    ...WATCHED_PERSONAL_COLUMNS,
    // map-matches.json (ONE-3): which matches the person started, and whose pairs are kept with their rights
    ...MATCH_PERSONAL_COLUMNS,
    ...QUALITY_PERSONAL_COLUMNS,
    ...WRONG_PERSONAL_COLUMNS,
    ...COMPANY_MAP_PERSONAL_COLUMNS,
    // map-models.json (DRF-4): which models of other programs the person took in
    ...MODELS_PERSONAL_COLUMNS,
    // map-notes.json (CMP-6): what the person decided or asked about a note or a term
    ...NOTES_PERSONAL_COLUMNS,
    // pull-request-*.json (PRQ-4, PRQ-5, pull-requests/privacy.ts): the files of pull requests that the person marked as read, which ones they had explained, and what they wrote, asked and had repaired
    ...PULL_REQUEST_PERSONAL_COLUMNS,
    ...BENEFIT_PERSONAL_COLUMNS,
    // studio-releases.json (STU-8): the releases that the person asked for, approved or refused, published or took back
    studio_releases: ['org_id', 'project_id', 'package', 'version', 'for_tests', 'asked_by', 'asked_at', 'asked_words', 'reviewed_by', 'reviewed_at', 'reviewed_words', 'published_by', 'published_at', 'signed_again_at', 'taken_back_by', 'taken_back_at', 'taken_back_words'],
    // studio-store.json (#1775): what the person put in the app store, and about which of its versions they decided
    studio_store_versions: ['org_id', 'entry_id', 'number', 'title', 'state', 'put_in_by', 'put_in_at', 'note', 'decided_by', 'decided_at', 'reason'],
    // studio-given.json (LIB-4): what the person allowed, sent or took back of what the organisation gives to others, and what they reported to Nexgile
    studio_giving: ['org_id', 'allowed_by', 'allowed_at'],
    studio_given_projects: ['org_id', 'id', 'ended_by', 'ended_as', 'ended_at', 'end_reason'],
    studio_given_versions: ['org_id', 'given_id', 'number', 'title', 'note', 'sent_by', 'sent_at'],
    studio_given_reports: ['org_id', 'id', 'given_id', 'number', 'title', 'kind', 'words', 'reported_by', 'reported_at', 'answered_at', 'answer'],
    // studio-texts.json (#1771, LIB-2): the versions of shared texts and skills that the person wrote, and those about which they decided
    studio_text_versions: ['org_id', 'text_id', 'version', 'title', 'state', 'note', 'written_by', 'written_at', 'decided_by', 'decided_at', 'reason'],
    // studio-decision-tables.json (FLW-4): the versions of tables of the library that the person wrote, and those about which they decided
    studio_decision_table_versions: ['org_id', 'table_id', 'version', 'title', 'state', 'note', 'written_by', 'written_at', 'decided_by', 'decided_at', 'reason'],
    // studio-mail-designs.json (STP-3): the versions of designs for emails that the person took into use or signed, and the pages before ours that they allowed
    studio_mail_design_versions: ['org_id', 'design_id', 'number', 'title', 'taken_by', 'taken_at', 'signed_by', 'signed_at'],
    studio_mail_fronts: ['org_id', 'address', 'reason', 'added_by', 'added_at'],
    // studio-judges.json (QUA-1, EVA-5): the versions of judges that the person wrote or decided about, and the answers that they marked
    studio_judge_versions: ['org_id', 'judge_id', 'version', 'title', 'note', 'written_by', 'written_at', 'state', 'decided_by', 'decided_at', 'reason'],
    studio_judge_answers: ['org_id', 'id', 'judge_id', 'ready', 'mark', 'marked_by', 'marked_at'],
    // studio-class-cases.json (FLW-6): for which cases of a step the person said which class is right
    studio_class_cases: ['org_id', 'id', 'project_id', 'workflow', 'step', 'class', 'marked_by', 'marked_at'],
    // studio-content-rules.json (SAF-1, SAF-2): the versions of the organisation's content rules that the person changed last, asked for, refused, approved or signed, and the examples that they added or changed last
    studio_content_rules: ['org_id', 'number', 'changed_by', 'changed_at', 'asked_by', 'asked_at', 'asked_words', 'refused_by', 'refused_at', 'refused_words', 'approved_by', 'approved_at', 'approved_words', 'examples_words', 'signed_by', 'signed_at'],
    studio_rule_examples: ['org_id', 'added_by', 'added_at', 'changed_by', 'changed_at', 'revision'],
    // the same file (GRD-3): when the person last said how it stands with a control, and when they added a file for an assessor
    studio_control_states: ['org_id', 'changed_by', 'changed_at'],
    studio_paper_files: ['org_id', 'added_by', 'added_at'],
    // studio-agents.json (LIB-1): the agents that the person answers for, the lists of agents that they keep, and the notes about agents that name them (BLD-3)
    studio_registry_notes: ['org_id', 'project_id', 'agent', 'owner_id'],
    studio_registry_outside: ['id', 'org_id', 'name', 'owner_id'],
    studio_registry_values: ['org_id', 'id', 'project_id', 'agent', 'outside_id', 'revision', 'person_id'],
    studio_registry_value_history: ['org_id', 'value_id', 'revision', 'name', 'person_id', 'changed_at'],
    studio_registry_views: ['id', 'org_id', 'user_id', 'name', 'query', 'created_at'],
    // studio-locks.json (ORG-4): what the person locked in projects, unlocked and asked to unlock
    studio_project_locks: ['org_id', 'project_id', 'path', 'reason', 'locked_by', 'locked_at', 'ended_by', 'ended_at'],
    studio_unlock_asks: ['org_id', 'project_id', 'lock_id', 'user_id', 'words', 'asked_at'],
    // studio-promotions.json (BLD-9): what the person brought from one branch of a project into another, took back or brought back, and what they said yes or no to
    studio_promotions: ['org_id', 'id', 'project_id', 'source_name', 'target_name', 'state', 'message', 'asked_by', 'asked_at', 'ended_by', 'ended_at', 'undone_by', 'undone_at'],
    studio_promotion_answers: ['org_id', 'promotion_id', 'user_id', 'said', 'note', 'at'],
    // differences.json (DFT-1's part, drift/differences/privacy.ts): whom the person asked which side is right, what they decided, and what they handed over
    drift_differences: ['org_id', 'project_id', 'number', 'state', 'asked_by', 'asked_at', 'asked_words', 'decided_by', 'decided_at', 'decide_reason', 'responsible_by', 'responsible_at', 'responsible_words'],
    // skill-proposals.json (LRN-4's part, specs/skill-learning/privacy.ts): what the person decided about proposals for skills
    skill_proposals: ['org_id', 'project_id', 'kind', 'name', 'state', 'reason', 'decided_by', 'decided_at'],
    // skill-proposals-recommended.json (LRN-5, the same part): the proposals that they recommended
    skill_proposal_recommendations: ['org_id', 'proposal_id', 'user_id', 'project_id', 'created_at'],
    // arriving-meetings.json (KNW-6's part, knowledge/meetings/export.ts): which of their meetings the person chose for projects, and what became of each
    meeting_choices: ['org_id', 'project_id', 'kind', 'name', 'is_private', 'agreed_at', 'outside_agreed_at', 'created_at'],
    meeting_arrivals: ['org_id', 'project_id', 'name', 'series', 'started_at', 'ended_at', 'state', 'reason', 'is_private', 'agreed_at', 'outside_agreed_at'],
    // knowledge-words.json (QAL-4, knowledge/own-words-export.ts): what the person said about knowledge (with `withdrawn_note` and `personal_data_decision` above), and about what an automation asked
    knowledge_source_asks: ['project_id', 'note', 'asked_at'],
    document_mark_removals: ['document_id', 'reason', 'removed_at'],
    knowledge_picture_descriptions: ['file_id', 'description', 'decided_at'],
    knowledge_recordings: ['file_id', 'version', 'agreed_at'],
    knowledge_pages: ['file_id', 'version', 'page', 'corrected_text', 'corrected_at'],
    automation_pending_calls: ['tool', 'status', 'note', 'decided_at'],
    // replacement-words.json (QAL-4, specs/parity/own-words-export.ts): what the person said about replacing an old system, and the rules that they confirmed
    parity_items: ['old_name', 'old_ref', 'decision', 'reason', 'decided_at'],
    parity_run_rules: ['field', 'reason', 'created_at'],
    parity_run_groups: ['field', 'state', 'note', 'decided_at'],
    parity_closings: ['switched_off_on', 'open_reason', 'closed_at'],
    parity_closing_points: ['name', 'proof_kind', 'proof', 'proof_at'],
    parity_closing_checks: ['due_on', 'worked', 'note', 'done_at'],
    cutover_entries: ['kind', 'body', 'at'],
    feature_retirements: ['reason', 'touched', 'told', 'asked_at', 'decision_note', 'decided_at', 'back_reason', 'back_at'],
    feature_retirement_work: ['decision', 'note', 'decided_at'],
    feature_rules: ['ref', 'confirmed_text', 'confirmed_at'],
    // code-words.json (QAL-4, specs/code-words-export.ts): what the person said about code, its rules and changes of them
    spec_impact_marks: ['project_id', 'spec_id', 'mark', 'reason', 'marked_at'],
    spec_rule_changes: ['project_id', 'spec_id', 'criterion_id', 'action', 'reason', 'created_at'],
    spec_overlaps: ['spec_a', 'spec_b', 'agreed_how', 'agreed_at'],
    spec_api_callers: ['api_id', 'name', 'contact', 'note', 'updated_at'],
    spec_api_change_plans: ['project_id', 'document_id', 'version', 'told', 'note', 'updated_at'],
    vendor_risks: ['project_id', 'platform', 'way', 'risk', 'reason', 'changed_at'],
    vendor_upgrade_findings: ['project_id', 'upgrade_id', 'object_key', 'said', 'reason', 'said_at'],
    word_changes: ['project_id', 'words', 'writing', 'created_at'],
    expert_questions: ['project_id', 'interview_id', 'question', 'option_chosen', 'answer', 'who_words', 'answered_at'],
    rule_check_answers: ['project_id', 'wording', 'state', 'right_text', 'code_wrong', 'answered_at'],
    rule_sample_grades: ['project_id', 'answer', 'right_text', 'graded_at'],
    rule_sample_rules: ['rule_text'],
    old_spec_decisions: ['project_id', 'kind', 'outcome', 'reason', 'decided_at'],
    lost_program_notes: ['project_id', 'program_id', 'kind', 'text', 'answer', 'by_agent', 'created_at', 'done_at'],
    lost_programs: ['project_id', 'name', 'about', 'created_at'],
    config_table_versions: ['table_id', 'version', 'kept', 'keep_reason', 'imported_at'],
    // project-words.json (QAL-4, specs/project-words-export.ts): what the person wrote and decided in projects
    work_item_comments: ['project_id', 'item_id', 'body', 'created_at'],
    spec_drawing_comments: ['drawing_id', 'version', 'body', 'created_at'],
    spec_drawing_versions: ['drawing_id', 'number', 'note', 'made_at'],
    open_point_events: ['project_id', 'point_id', 'event', 'body', 'reason', 'created_at'],
    spec_phase_approvals: ['project_id', 'spec_id', 'phase', 'step_name', 'revision', 'note', 'created_at', 'withdrawn_at'],
    spec_phase_reopens: ['project_id', 'spec_id', 'phase', 'reason', 'created_at'],
    change_requests: ['project_id', 'number', 'title', 'asked_by', 'why', 'what', 'created_at'],
    change_request_decisions: ['project_id', 'request_id', 'step_name', 'decision', 'reason', 'created_at'],
    work_items: ['project_id', 'id', 'blocked_reason'],
    requirement_sources: ['project_id', 'document_id', 'confirm_note', 'confirmed_at'],
    requirement_source_shared: ['project_id', 'shared_id', 'different_reason', 'different_at'],
    shared_requirements: ['project_id', 'id', 'withdrawn_note', 'withdrawn_at'],
    spec_releases: ['project_id', 'name', 'delete_reason', 'deleted_at'],
    feedback_theme_decisions: ['project_id', 'theme_id', 'decision', 'reason', 'decided_at'],
    feedback_theme_answers: ['project_id', 'theme_id', 'answer', 'reason', 'decided_at'],
    feedback_theme_cases: ['project_id', 'theme_id', 'result', 'result_note', 'result_at'],
    role_requests: ['note', 'created_at'],
    join_requests: ['note', 'created_at'],
    setup_handovers: ['step', 'note', 'created_at'],
    guest_invitations: ['project_id', 'message', 'created_at'],
    // workspace-requests.json (TIM-4's part, modules/runners/line/privacy.ts): what the person asked for that needed a workspace
    workspace_line: ['org_id', 'project_id', 'kind', 'state', 'user_id', 'asked_at', 'started_at', 'ended_at'],
    // threads-from-outside.json (DOR-1's part, cowork/threads/privacy.ts): the threads that work for the person
    cowork_threads: ['id', 'org_id', 'workspace_id', 'door', 'from_name', 'from_url', 'title', 'state', 'report', 'branch', 'pr_url', 'created_at', 'ended_at'],
    cowork_thread_callbacks: ['host'],
    // threads-from-outside-settings.json (DOR-2's part, the same file): the workspaces that they named for service tokens, the hosts that they allowed, and the ways in that they closed
    api_token_workspaces: ['org_id', 'token_id', 'workspace_id', 'named_at'],
    cowork_callback_hosts: ['org_id', 'host', 'created_at'],
    cowork_closed_doors: ['org_id', 'door', 'closed_at'],
    // source-sign-ins.json (CTL-7's part, modules/person-sources/privacy.ts): where the person signed in with their own account
    person_source_sign_ins: ['org_id', 'id', 'source_id', 'user_id', 'account', 'signed_in_at', 'expires_at', 'renews', 'ended_at', 'used_at'],
    person_sources: ['kind', 'name', 'address'],
    // own-secrets.json (CTL-8's part, modules/personal-secrets/privacy.ts): the names of the person's own secrets, and what each is for
    personal_secrets: ['id', 'name', 'everywhere', 'ends_at', 'version', 'created_at', 'updated_at', 'used_at'],
    personal_secret_places: ['workspace_id', 'repository_id'],
    workspaces: ['name'],
    repositories: ['full_name'],
    // address-refusals.json and ways-back.json (CTL-4's part, modules/address-lists/privacy.ts): when the person came from an address that is not in a list, and the way back of an Owner
    org_address_refusals: ['org_id', 'refused', 'caller', 'app', 'address', 'user_agent', 'times', 'first_at', 'last_at'],
    org_address_ways_back: ['org_id', 'sent_at', 'used_at', 'let_in_until'],
    // message-rules-found.json (CTL-13's part, modules/message-rules/privacy.ts): what rules found in what the person wrote, attached or had read
    message_rule_hits: ['org_id', 'at', 'rule_name', 'kind', 'count', 'outcome', 'place', 'workspace_id'],
    // editor-settings.json (SHW-6's part, modules/web-editor/privacy.ts): what the person has in the editor of the workspaces, opened
    web_editor_profiles: ['org_id', 'user_id', 'updated_at', 'profile_encrypted'],
    // published-pages.json (SHW-3's part, modules/publications/privacy.ts): the creations that the person published, and what they wrote into published pages
    publications: ['org_id', 'id', 'title', 'type', 'audience', 'version', 'created_at', 'published_at', 'expires_at', 'ended_at'],
    publication_rows: ['org_id', 'publication_id', 'collection', 'id', 'data', 'updated_at'],
    // computers.json (CLI-7's part, modules/computers/privacy.ts): the computers of which the person let their chats use folders
    // talk-days.json (EVR-4's part, cowork/talk/privacy.ts): how long the person talked with the agent on each day
    talk_days: ['org_id', 'day', 'seconds', 'seen_at'],
    computers: ['org_id', 'id', 'name', 'system', 'may_write', 'may_run', 'created_at', 'shared_at', 'until', 'used_at', 'ended_at', 'end_reason'],
    // task-addresses.json (AUT-1's part, cowork/task-starts/privacy.ts): the addresses and checks that the person made for tasks, what they started again, and what they answered
    cowork_tasks: ['task_id'],
    cowork_task_starts: ['org_id', 'workspace_id', 'task_id', 'kind', 'made_by', 'made_at'],
    cowork_task_messages: ['org_id', 'workspace_id', 'task_id', 'again_of', 'received_at', 'in_name_of', 'number', 'state', 'decided_by', 'decided_at'],
    cowork_task_checks: ['org_id', 'workspace_id', 'task_id', 'kind', 'made_by', 'made_at'],
    // chat-accounts.json (DOR-4's part, cowork/chat/privacy.ts): the accounts in chat programs that the person linked
    cowork_chat_accounts: ['org_id', 'outside_id', 'name', 'user_id', 'linked_at', 'last_message_at'],
    cowork_chat_programs: ['kind', 'name'],
    // systems-used.json (MCH-12's part, relay/systems/privacy.ts): which systems in the company's network the person's programs used
    relay_system_uses: ['org_id', 'system_name', 'workspace_name', 'person', 'first_at', 'last_at', 'connections', 'requests', 'bytes_up', 'bytes_down'],
    // thread-machines.json (MCH-1's part, modules/runners/threads/privacy.ts): the machines of threads that the person started or asked to keep
    thread_machines: ['org_id', 'parent_id', 'thread_id', 'started_by', 'kept_by', 'created_at', 'over_at', 'kept_at', 'gone_at'],
    // what-i-used.json (CTL-12's part, modules/usage/privacy.ts): what the person used, by day, chat and model
    spend_entries: ['org_id', 'at', 'user_id', 'work', 'model', 'workspace_id', 'session_id', 'thread_id', 'microusd', 'work_ms'],
    spend_places: ['org_id', 'user_id', 'workspace_id', 'session_id', 'thread_id', 'runner_project_id', 'title', 'at'],
    // asked-for-more.json (CTL-2, the same part): what the person asked for more of, with their reasons, and what was said
    spend_requests: ['org_id', 'user_id', 'scope', 'work', 'period', 'amount_microusd', 'until_at', 'reason', 'state', 'granted_microusd', 'by_rule', 'decided_at', 'created_at'],
    // run-changes.json (CWK-2's part, handoff/privacy.ts): what the person asked cloud runs to change
    work_item_run_changes: ['org_id', 'run_id', 'round', 'text', 'asked_by', 'created_at'],
    // test-comments.json, test-results.json, test-bugs.json and work-reasons.json (QAL-4's part, testing/privacy.ts): what the person wrote while they tested, and their reasons
    test_comments: ['id', 'org_id', 'project_id', 'target_type', 'target_id', 'author_user_id', 'source', 'body', 'mentions', 'created_at'],
    test_executions: ['id', 'org_id', 'project_id', 'run_id', 'case_id', 'case_number', 'case_title', 'result', 'comment', 'finished_at', 'recorded_by', 'recorded_source'],
    test_bugs: ['id', 'org_id', 'project_id', 'number', 'title', 'description', 'status', 'reporter_id', 'created_at'],
    test_agent_runs: ['id', 'org_id', 'project_id', 'notes', 'started_by', 'created_at'],
    test_data_sets: ['id', 'org_id', 'project_id', 'reason', 'created_by', 'created_at'],
    work_item_ticks: ['org_id', 'work_item_id', 'criterion', 'ticked_by', 'ticked_at'],
    urgent_fixes: ['id', 'org_id', 'project_id', 'body', 'recorded_by', 'recorded_at', 'closed_by', 'closed_at', 'close_note', 'no_test_reason'],
    design_standard_exceptions: ['id', 'org_id', 'project_id', 'reason', 'requested_by', 'requested_at', 'note', 'decided_by', 'decided_at'],
    uncovered_code: ['id', 'org_id', 'project_id', 'left_out_reason', 'left_out_by', 'left_out_at'],
    release_fixes: ['id', 'org_id', 'project_id', 'close_reason', 'closed_by', 'closed_at'],
    // question-answers.json (SCP-6, specs/question-sets/export.ts): what the person answered to questions, each with the question and its set
    question_asks: ['id', 'org_id', 'set_id', 'state', 'chosen', 'other', 'number', 'words', 'note', 'passed_to', 'passed_to_user', 'answered_at', 'created_at'],
    question_set_questions: ['body', 'options', 'unit'],
    question_sets: ['project_id', 'title'],
    // plan-words.json (specs/plan-words-export.ts): what the person said while a project was planned
    goal_changes: ['was', 'now', 'reason', 'reason_at', 'reason_by'],
    demand_answers: ['demand_id', 'state', 'answer', 'reason', 'updated_at', 'updated_by'],
    demands: ['number', 'body'],
    control_proofs: ['demand_id', 'kind', 'title', 'url', 'created_at', 'created_by'],
    requirement_case_states: ['anchor', 'case_id', 'state', 'reason', 'decided_at', 'decided_by'],
    feature_map_places: ['lives', 'not_here', 'said_at', 'said_by'],
    requirement_scope: ['anchor', 'importance', 'value', 'cut_from', 'decided_at', 'decided_by'],
    product_merge_rows: ['name', 'choice', 'side', 'reason', 'decided_at', 'decided_by', 'difference', 'difference_at', 'difference_by'],
    project_requests: ['to_project_name', 'title', 'need', 'needed_by', 'sent_at', 'created_by', 'refusal_reason', 'answered_at', 'answered_by'],
    project_topics: ['topic', 'excluded_reason', 'excluded_at', 'excluded_by'],
    question_outcomes: ['kind', 'note', 'created_at', 'created_by'],
    shared_requirement_versions: ['title', 'version', 'note', 'published_at', 'published_by'],
    // AGT-4.2: the files of the person's chats (agent-chat-files.json, and each file itself)
    spec_agent_chat_attachments: ['id', 'org_id', 'chat_id', 'user_id', 'message_id', 'name', 'content_type', 'size_bytes', 'sha256', 'status', 'width', 'height', 'created_at', 'ready_at'],
  },
}

/**
 * How an organisation's export reads: as the person who asked for it, by the rules of the rows. `files` alone is not enough: the files of
 * a list of demands (SCP-2) and the projects of Studio (ORG-1) are kept to people by the person of the transaction, and without one they are open.
 */
export const asWhoAsked = (ctx: Pick<ExportPartContext, 'userId'>) => ({ userId: ctx.userId, files: { userId: ctx.userId } })

/** One table file, page by page; returns its row count. */
export async function writeTableFile(ctx: ExportPartContext, table: string, file: TableFile): Promise<number> {
  const encoder = new TextEncoder()
  const limit = file.pageRows ?? TABLE_PAGE_ROWS
  let after: Row | null = null
  let rows = 0
  let done = false
  const body = new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      if (done) {
        controller.close()
        return
      }
      const page: Row[] = await ctx.db.withOrg(ctx.orgId!, (tx) => file.page(tx, after, limit), { name: `privacy.export_t_${table}`, ...asWhoAsked(ctx) })
      if (page.length < limit) done = true
      if (page.length === 0) {
        controller.close()
        return
      }
      after = page[page.length - 1]!
      rows += page.length
      let text = ''
      for (const row of page) {
        const out: Row = {}
        for (const c of file.columns) out[c] = row[c] ?? null
        const shown = redactExportValue(out)
        for (const c of file.exact ?? []) shown[c] = out[c]
        text += `${JSON.stringify(shown)}\n`
      }
      controller.enqueue(encoder.encode(text))
    },
  })
  await ctx.archive.addStream(`tables/${table}.jsonl`, body, ctx.signal)
  return rows
}

/** ORG-1: how many projects of Studio are not in the export, because the person who asked is none of those who may see them. */
async function noteShutProjects(ctx: ExportPartContext): Promise<void> {
  const [row] = await ctx.db.withOrg(
    ctx.orgId!,
    (tx) => tx.named('privacy.export_shut_projects')<{ n: number }>`select count(*)::int as n from studio_projects_shut()`,
    { name: 'privacy.export_shut_projects', userId: ctx.userId },
  )
  if (row!.n > 0) ctx.note('tables_studio', `projects of Studio not included: ${row!.n}, which only some people see. An Owner or Admin can give themselves access in Studio, and then ask for the export again`)
}

/** SCP-2: how many lists of demands are not in the export, because the person who asked is none of those they are for. */
async function noteLimitedLists(ctx: ExportPartContext): Promise<void> {
  const [row] = await ctx.db.withOrg(
    ctx.orgId!,
    (tx) => tx.named('privacy.export_limited_lists')<{ n: number }>`select cardinality(hidden_demand_lists()) as n`,
    { name: 'privacy.export_limited_lists', ...asWhoAsked(ctx) },
  )
  if (row!.n > 0) ctx.note('tables_lists', `lists of demands not included: ${row!.n}, which are for named people. Who manages the project can add themselves to a list on its page, and then ask for the export again`)
}

/** The `tables/<table>.jsonl` files of an organisation export; counts `tables.<table>` rows for each. */
export async function tablesPart(ctx: ExportPartContext): Promise<void> {
  for (const [table, file] of Object.entries(TABLE_FILES)) {
    if (ctx.signal.aborted) throw new Error('the job was taken over')
    ctx.count(`${TABLE_COUNT}${table}`, await writeTableFile(ctx, table, file))
  }
  await noteShutProjects(ctx)
  await noteLimitedLists(ctx)
}
