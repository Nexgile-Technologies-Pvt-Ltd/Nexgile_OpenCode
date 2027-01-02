/**
 * Every column that holds a value of `encryptForOrg` (PLT-09), so that a new data key reaches all of them: rotate-org
 * re-encrypts them and verify opens them, as they do with `secrets` and `workspace_keys` (rotation.ts).
 *
 * A new column of this kind belongs here, or in `LEAVE_BY_THEMSELVES` with the reason; `test/keys-sealed-columns.integration.ts`
 * compares both with the byte columns of the database.
 */
import type { OrgTx } from '@nexgile/db'
import { packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import { bytes, type OrgKeyring } from './crypto.ts'
import { isKeyUnavailable } from './provider.ts'

interface SealedRow {
  /** The id in the value's associated data. */
  id: string
  /** What `write` finds the row by, when that is not `id`. */
  row?: string
  value: Uint8Array
}

export interface SealedColumn {
  /** `table.column` */
  name: string
  /** The label in the value's associated data. */
  label: string
  /** Rows after `after` (of `row`, else `id`) whose value is under a key version before `before` (4 bytes, so that bytes compare as numbers do). */
  read(tx: OrgTx, before: Uint8Array, after: string, limit: number): Promise<SealedRow[]>
  /** Puts `next` where `row.value` still stands: a value that someone changed meanwhile stays. */
  write(tx: OrgTx, row: SealedRow, next: Uint8Array): Promise<unknown>
}

/** Values that are gone within a day, with what deletes them. */
export const LEAVE_BY_THEMSELVES: Record<string, string> = {
  'connected_system_sign_ins.verifier_encrypted': 'good for 10 minutes; deleted when the person comes back, at the latest by the daily job source_sign_ins.sweep',
  'person_git_sign_ins.verifier_encrypted': 'good for 15 minutes; deleted when the person comes back, at the latest by the daily job git.person_accounts.sweep',
  'person_source_tries.verifier_encrypted': 'good for 10 minutes; deleted when the person comes back, at the latest by the daily job source_sign_ins.sweep',
  'data_person_tries.verifier_encrypted': 'good for 10 minutes; deleted when the person comes back, at the latest by the daily job source_sign_ins.sweep',
  'browser_sign_in_offers.state_encrypted': 'good for 15 minutes; deleted when it is shared, at the latest by the hourly job browser_sign_ins.sweep',
  'browser_sign_in_offers.accounts_encrypted': 'as the state of the same offer',
  'cowork_chat_installs.credential_encrypted': 'good for 10 minutes; deleted when the person comes back from the chat program, or begins again',
  'email_outbox.data_encrypted': 'emptied when the e-mail is sent or given up',
  'relay_orders.order_encrypted': 'deleted when the order ends, at the latest when it expires',
  'relay_orders.answer_encrypted': 'deleted when it is read, at the latest when the order expires',
  'relay_parts.body_encrypted': 'deleted when it is read, at the latest when its order expires',
  'relay_tunnel_parts.body_encrypted': 'deleted when it is read, at the latest three minutes after its connection ended',
}

export const SEALED_COLUMNS: readonly SealedColumn[] = [
  {
    // SCN-6: what an organisation places to show that an address is its own
    name: 'attack_test_targets.token',
    label: 'attack-test-proof',
    read: (tx, before, after, limit) => tx.named('keys.sealed_attack_test_token_read')<SealedRow>`
      select id::text as id, token as value from attack_test_targets
      where org_id = ${tx.orgId} and id::text > ${after} and substring(token from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_attack_test_token_write')`
      update attack_test_targets set token = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and token = ${r.value}`,
  },
  {
    // CTL-9: the key of a file that the platform encrypted itself
    name: 'object_seals.key_encrypted',
    label: 'object-file',
    read: (tx, before, after, limit) => tx.named('keys.sealed_files_read')<SealedRow>`
      select object_id::text as id, key_encrypted as value from object_seals
      where org_id = ${tx.orgId} and object_id::text > ${after} and substring(key_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_files_write')`
      update object_seals set key_encrypted = ${next} where org_id = ${tx.orgId} and object_id = ${r.id}::uuid and key_encrypted = ${r.value}`,
  },
  {
    // CTL-8: a person's own secret
    name: 'personal_secrets.value_encrypted',
    label: 'personal-secret',
    read: (tx, before, after, limit) => tx.named('keys.sealed_personal_secret_read')<SealedRow>`
      select id::text as id, value_encrypted as value from personal_secrets
      where org_id = ${tx.orgId} and id::text > ${after} and substring(value_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_personal_secret_write')`
      update personal_secrets set value_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and value_encrypted = ${r.value}`,
  },
  {
    // NXT-1: a person's own token of a connected system
    name: 'outside_action_accounts.credential_encrypted',
    label: 'outside-action-account',
    read: (tx, before, after, limit) => tx.named('keys.sealed_outside_accounts_read')<SealedRow>`
      select id::text as id, credential_encrypted as value from outside_action_accounts
      where org_id = ${tx.orgId} and id::text > ${after} and substring(credential_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_outside_accounts_write')`
      update outside_action_accounts set credential_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and credential_encrypted = ${r.value}`,
  },
  {
    // SCN-3: the key with which another scanner is read
    name: 'security_sources.credential',
    label: 'security-source',
    read: (tx, before, after, limit) => tx.named('keys.sealed_scanner_read')<SealedRow>`
      select id::text as id, credential as value from security_sources
      where org_id = ${tx.orgId} and id::text > ${after} and substring(credential from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_scanner_write')`
      update security_sources set credential = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and credential = ${r.value}`,
  },
  {
    // DOR-4: what a connected chat program is opened with
    name: 'cowork_chat_programs.credential_encrypted',
    label: 'cowork-chat-program',
    read: (tx, before, after, limit) => tx.named('keys.sealed_chat_program_read')<SealedRow>`
      select id::text as id, credential_encrypted as value from cowork_chat_programs
      where org_id = ${tx.orgId} and id::text > ${after} and substring(credential_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_chat_program_write')`
      update cowork_chat_programs set credential_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and credential_encrypted = ${r.value}`,
  },
  {
    // AUT-6: the address of the webhook to which an agent for alarms reports
    name: 'incident_agents.tell_address',
    label: 'incident-agent-webhook',
    read: (tx, before, after, limit) => tx.named('keys.sealed_incident_agent_read')<SealedRow>`
      select id::text as id, tell_address as value from incident_agents
      where org_id = ${tx.orgId} and id::text > ${after} and substring(tell_address from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_incident_agent_write')`
      update incident_agents set tell_address = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and tell_address = ${r.value}`,
  },
  {
    // SHW-4: the copy of a shared chat: what it does and asks now, its messages and steps, and messages on their way to it
    name: 'shared_chats.now_encrypted',
    label: 'shared-chat-now',
    read: (tx, before, after, limit) => tx.named('keys.sealed_shared_chat_now_read')<SealedRow>`
      select id::text as id, now_encrypted as value from shared_chats
      where org_id = ${tx.orgId} and id::text > ${after} and now_encrypted is not null and substring(now_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_shared_chat_now_write')`
      update shared_chats set now_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and now_encrypted = ${r.value}`,
  },
  {
    name: 'shared_chat_entries.body_encrypted',
    label: 'shared-chat-entry',
    read: (tx, before, after, limit) => tx.named('keys.sealed_shared_chat_entry_read')<SealedRow>`
      select id::text as id, body_encrypted as value from shared_chat_entries
      where org_id = ${tx.orgId} and id::text > ${after} and substring(body_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_shared_chat_entry_write')`
      update shared_chat_entries set body_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and body_encrypted = ${r.value}`,
  },
  {
    name: 'shared_chat_words.text_encrypted',
    label: 'shared-chat-words',
    read: (tx, before, after, limit) => tx.named('keys.sealed_shared_chat_words_read')<SealedRow>`
      select id::text as id, text_encrypted as value from shared_chat_words
      where org_id = ${tx.orgId} and id::text > ${after} and substring(text_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_shared_chat_words_write')`
      update shared_chat_words set text_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and text_encrypted = ${r.value}`,
  },
  {
    name: 'org_ai_connections.key_ciphertext',
    label: 'org-ai-connection',
    read: (tx, before, after, limit) => tx.named('keys.sealed_ai_read')<SealedRow>`
      select id::text as id, key_ciphertext as value from org_ai_connections
      where org_id = ${tx.orgId} and id::text > ${after} and substring(key_ciphertext from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_ai_write')`
      update org_ai_connections set key_ciphertext = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and key_ciphertext = ${r.value}`,
  },
  {
    name: 'org_identity_providers.oidc_client_secret_enc',
    label: 'idp-secret',
    read: (tx, before, after, limit) => tx.named('keys.sealed_idp_read')<SealedRow>`
      select id::text as id, oidc_client_secret_enc as value from org_identity_providers
      where org_id = ${tx.orgId} and id::text > ${after} and substring(oidc_client_secret_enc from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_idp_write')`
      update org_identity_providers set oidc_client_secret_enc = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and oidc_client_secret_enc = ${r.value}`,
  },
  {
    name: 'org_identity_providers.oidc_next_secret_enc',
    label: 'idp-secret',
    read: (tx, before, after, limit) => tx.named('keys.sealed_idp_next_read')<SealedRow>`
      select id::text as id, oidc_next_secret_enc as value from org_identity_providers
      where org_id = ${tx.orgId} and id::text > ${after} and substring(oidc_next_secret_enc from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_idp_next_write')`
      update org_identity_providers set oidc_next_secret_enc = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and oidc_next_secret_enc = ${r.value}`,
  },
  {
    name: 'org_domains.token_enc',
    label: 'sso-domain-token',
    read: (tx, before, after, limit) => tx.named('keys.sealed_domain_read')<SealedRow>`
      select id::text as id, token_enc as value from org_domains
      where org_id = ${tx.orgId} and id::text > ${after} and substring(token_enc from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_domain_write')`
      update org_domains set token_enc = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and token_enc = ${r.value}`,
  },
  {
    name: 'git_token_credentials.token_encrypted',
    label: 'git-token',
    read: (tx, before, after, limit) => tx.named('keys.sealed_git_token_read')<SealedRow>`
      select installation_id::text as id, token_encrypted as value from git_token_credentials
      where org_id = ${tx.orgId} and installation_id::text > ${after} and substring(token_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_git_token_write')`
      update git_token_credentials set token_encrypted = ${next} where org_id = ${tx.orgId} and installation_id = ${r.id}::uuid and token_encrypted = ${r.value}`,
  },
  {
    name: 'git_token_credentials.webhook_signing_key_encrypted',
    label: 'gitlab-webhook-key',
    read: (tx, before, after, limit) => tx.named('keys.sealed_git_hook_read')<SealedRow>`
      select installation_id::text as id, webhook_signing_key_encrypted as value from git_token_credentials
      where org_id = ${tx.orgId} and installation_id::text > ${after} and substring(webhook_signing_key_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_git_hook_write')`
      update git_token_credentials set webhook_signing_key_encrypted = ${next}
      where org_id = ${tx.orgId} and installation_id = ${r.id}::uuid and webhook_signing_key_encrypted = ${r.value}`,
  },
  {
    name: 'person_git_accounts.tokens_encrypted',
    label: 'person-git-account',
    read: (tx, before, after, limit) => tx.named('keys.sealed_person_git_read')<SealedRow>`
      select id::text as id, tokens_encrypted as value from person_git_accounts
      where org_id = ${tx.orgId} and id::text > ${after} and substring(tokens_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_person_git_write')`
      update person_git_accounts set tokens_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and tokens_encrypted = ${r.value}`,
  },
  {
    name: 'git_person_apps.client_secret_encrypted',
    label: 'git-person-app',
    read: (tx, before, after, limit) => tx.named('keys.sealed_git_app_read')<SealedRow>`
      select id::text as id, client_secret_encrypted as value from git_person_apps
      where org_id = ${tx.orgId} and id::text > ${after} and substring(client_secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_git_app_write')`
      update git_person_apps set client_secret_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and client_secret_encrypted = ${r.value}`,
  },
  {
    name: 'commit_signing_keys.private_key_encrypted',
    label: 'commit-signing-key',
    read: (tx, before, after, limit) => tx.named('keys.sealed_commit_key_read')<SealedRow>`
      select id::text as id, private_key_encrypted as value from commit_signing_keys
      where org_id = ${tx.orgId} and id::text > ${after} and substring(private_key_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_commit_key_write')`
      update commit_signing_keys set private_key_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and private_key_encrypted = ${r.value}`,
  },
  {
    name: 'hosted_code_files.key_encrypted',
    label: 'hosted-code-key',
    read: (tx, before, after, limit) => tx.named('keys.sealed_hosted_code_read')<SealedRow>`
      select repository_id::text || ':' || kind as id, key_encrypted as value from hosted_code_files
      where org_id = ${tx.orgId} and repository_id::text || ':' || kind > ${after} and substring(key_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_hosted_code_write')`
      update hosted_code_files set key_encrypted = ${next} where org_id = ${tx.orgId} and repository_id::text || ':' || kind = ${r.id} and key_encrypted = ${r.value}`,
  },
  {
    // SHW-9: the cookies and the site storage of a sign-in that holds for the whole organisation
    name: 'browser_sign_ins.state_encrypted',
    label: 'browser-sign-in',
    read: (tx, before, after, limit) => tx.named('keys.sealed_browser_sign_in_read')<SealedRow>`
      select id::text as id, state_encrypted as value from browser_sign_ins
      where org_id = ${tx.orgId} and id::text > ${after} and substring(state_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_browser_sign_in_write')`
      update browser_sign_ins set state_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and state_encrypted = ${r.value}`,
  },
  {
    // SHW-9: the test account with which it signs in again
    name: 'browser_sign_ins.account_encrypted',
    label: 'browser-sign-in-account',
    read: (tx, before, after, limit) => tx.named('keys.sealed_browser_account_read')<SealedRow>`
      select id::text as id, account_encrypted as value from browser_sign_ins
      where org_id = ${tx.orgId} and id::text > ${after} and substring(account_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_browser_account_write')`
      update browser_sign_ins set account_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and account_encrypted = ${r.value}`,
  },
  {
    name: 'person_source_sign_ins.tokens_encrypted',
    label: 'person-source-sign-in',
    read: (tx, before, after, limit) => tx.named('keys.sealed_person_source_read')<SealedRow>`
      select id::text as id, tokens_encrypted as value from person_source_sign_ins
      where org_id = ${tx.orgId} and id::text > ${after} and substring(tokens_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_person_source_write')`
      update person_source_sign_ins set tokens_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and tokens_encrypted = ${r.value}`,
  },
  {
    name: 'publications.address_encrypted',
    label: 'publication-address',
    read: (tx, before, after, limit) => tx.named('keys.sealed_publication_read')<SealedRow>`
      select id::text as id, address_encrypted as value from publications
      where org_id = ${tx.orgId} and id::text > ${after} and substring(address_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_publication_write')`
      update publications set address_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and address_encrypted = ${r.value}`,
  },
  {
    name: 'web_editor_profiles.profile_encrypted',
    label: 'web-editor-profile',
    read: (tx, before, after, limit) => tx.named('keys.sealed_web_editor_read')<SealedRow>`
      select id::text as id, profile_encrypted as value from web_editor_profiles
      where org_id = ${tx.orgId} and id::text > ${after} and substring(profile_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_web_editor_write')`
      update web_editor_profiles set profile_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and profile_encrypted = ${r.value}`,
  },
  {
    name: 'person_sources.client_encrypted',
    label: 'person-source-client',
    read: (tx, before, after, limit) => tx.named('keys.sealed_source_client_read')<SealedRow>`
      select id::text as id, client_encrypted as value from person_sources
      where org_id = ${tx.orgId} and id::text > ${after} and substring(client_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_source_client_write')`
      update person_sources set client_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and client_encrypted = ${r.value}`,
  },
  {
    name: 'knowledge_connections.credential_encrypted',
    label: 'knowledge-connection',
    read: (tx, before, after, limit) => tx.named('keys.sealed_connection_read')<SealedRow>`
      select id::text as id, credential_encrypted as value from knowledge_connections
      where org_id = ${tx.orgId} and id::text > ${after} and substring(credential_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_connection_write')`
      update knowledge_connections set credential_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and credential_encrypted = ${r.value}`,
  },
  {
    name: 'connected_system_people.tokens_encrypted',
    label: 'connected-system-person',
    read: (tx, before, after, limit) => tx.named('keys.sealed_system_person_read')<SealedRow>`
      select id::text as id, tokens_encrypted as value from connected_system_people
      where org_id = ${tx.orgId} and id::text > ${after} and substring(tokens_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_system_person_write')`
      update connected_system_people set tokens_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and tokens_encrypted = ${r.value}`,
  },
  {
    name: 'knowledge_sources.change_marker',
    label: 'knowledge-sync-marker',
    read: (tx, before, after, limit) => tx.named('keys.sealed_marker_read')<SealedRow>`
      select id::text as id, change_marker as value from knowledge_sources
      where org_id = ${tx.orgId} and id::text > ${after} and substring(change_marker from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_marker_write')`
      update knowledge_sources set change_marker = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and change_marker = ${r.value}`,
  },
  {
    name: 'knowledge_sync_runs.page_marker',
    label: 'knowledge-sync-marker',
    read: (tx, before, after, limit) => tx.named('keys.sealed_page_read')<SealedRow>`
      select source_id::text as id, id::text as row, page_marker as value from knowledge_sync_runs
      where org_id = ${tx.orgId} and id::text > ${after} and substring(page_marker from 2 for 4) < ${before} order by 2 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_page_write')`
      update knowledge_sync_runs set page_marker = ${next} where org_id = ${tx.orgId} and id = ${r.row!}::uuid and page_marker = ${r.value}`,
  },
  {
    name: 'figma_files.hook_secret',
    label: 'figma-webhook-passcode',
    read: (tx, before, after, limit) => tx.named('keys.sealed_figma_read')<SealedRow>`
      select hook_id::text as id, id::text as row, hook_secret as value from figma_files
      where org_id = ${tx.orgId} and id::text > ${after} and substring(hook_secret from 2 for 4) < ${before} order by 2 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_figma_write')`
      update figma_files set hook_secret = ${next} where org_id = ${tx.orgId} and id = ${r.row!}::uuid and hook_secret = ${r.value}`,
  },
  {
    // SCN-7: one row for each organisation, so its id is the organisation's
    name: 'public_code_settings.service_key',
    label: 'public-code-service',
    read: (tx, before, after, limit) => tx.named('keys.sealed_public_code_read')<SealedRow>`
      select org_id::text as id, service_key as value from public_code_settings
      where org_id = ${tx.orgId} and org_id::text > ${after} and substring(service_key from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_public_code_write')`
      update public_code_settings set service_key = ${next} where org_id = ${tx.orgId} and org_id = ${r.id}::uuid and service_key = ${r.value}`,
  },
  {
    name: 'publish_targets.credential_encrypted',
    label: 'publish-target',
    read: (tx, before, after, limit) => tx.named('keys.sealed_target_read')<SealedRow>`
      select id::text as id, credential_encrypted as value from publish_targets
      where org_id = ${tx.orgId} and id::text > ${after} and substring(credential_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_target_write')`
      update publish_targets set credential_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and credential_encrypted = ${r.value}`,
  },
  {
    name: 'tracker_sync.hook_secret',
    label: 'tracker-webhook-secret',
    read: (tx, before, after, limit) => tx.named('keys.sealed_tracker_hook_read')<SealedRow>`
      select hook_id::text as id, tracker_id::text as row, hook_secret as value from tracker_sync
      where org_id = ${tx.orgId} and tracker_id::text > ${after} and substring(hook_secret from 2 for 4) < ${before} order by 2 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_tracker_hook_write')`
      update tracker_sync set hook_secret = ${next} where org_id = ${tx.orgId} and tracker_id = ${r.row!}::uuid and hook_secret = ${r.value}`,
  },
  {
    name: 'tracker_writers.credential',
    label: 'tracker-writer',
    read: (tx, before, after, limit) => tx.named('keys.sealed_writer_read')<SealedRow>`
      select connection_id::text as id, credential as value from tracker_writers
      where org_id = ${tx.orgId} and connection_id::text > ${after} and substring(credential from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_writer_write')`
      update tracker_writers set credential = ${next} where org_id = ${tx.orgId} and connection_id = ${r.id}::uuid and credential = ${r.value}`,
  },
  {
    // four columns, as `secrets` has them; read as the one byte string that the others hold
    name: 'spec_test_account_secrets.ciphertext',
    label: 'spec-test-account',
    read: (tx, before, after, limit) => tx.named('keys.sealed_test_account_read')<SealedRow>`
      select id::text as id, '\\x01'::bytea || int4send(key_version) || iv || tag || ciphertext as value from spec_test_account_secrets
      where org_id = ${tx.orgId} and id::text > ${after} and int4send(key_version) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => {
      const value = unpackEncrypted(next)
      return tx.named('keys.sealed_test_account_write')`
        update spec_test_account_secrets set ciphertext = ${value.ciphertext}, iv = ${value.iv}, tag = ${value.tag}, key_version = ${value.keyVersion}
        where org_id = ${tx.orgId} and id = ${r.id}::uuid and ciphertext = ${unpackEncrypted(r.value).ciphertext}`
    },
  },
  {
    name: 'studio_judge_answers.about_encrypted',
    label: 'studio-judge-answer-about',
    read: (tx, before, after, limit) => tx.named('keys.sealed_judge_about_read')<SealedRow>`
      select id::text as id, about_encrypted as value from studio_judge_answers
      where org_id = ${tx.orgId} and id::text > ${after} and substring(about_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_judge_about_write')`
      update studio_judge_answers set about_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and about_encrypted = ${r.value}`,
  },
  {
    name: 'studio_judge_answers.content_encrypted',
    label: 'studio-judge-answer',
    read: (tx, before, after, limit) => tx.named('keys.sealed_judge_answer_read')<SealedRow>`
      select id::text as id, content_encrypted as value from studio_judge_answers
      where org_id = ${tx.orgId} and id::text > ${after} and substring(content_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_judge_answer_write')`
      update studio_judge_answers set content_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and content_encrypted = ${r.value}`,
  },
  {
    name: 'studio_judge_measurements.reasons_encrypted',
    label: 'studio-judge-reasons',
    read: (tx, before, after, limit) => tx.named('keys.sealed_judge_reasons_read')<SealedRow>`
      select id::text as id, reasons_encrypted as value from studio_judge_measurements
      where org_id = ${tx.orgId} and id::text > ${after} and substring(reasons_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_judge_reasons_write')`
      update studio_judge_measurements set reasons_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and reasons_encrypted = ${r.value}`,
  },
  {
    name: 'studio_judge_tries.rows_encrypted',
    label: 'studio-judge-try-rows',
    read: (tx, before, after, limit) => tx.named('keys.sealed_judge_try_rows_read')<SealedRow>`
      select id::text as id, rows_encrypted as value from studio_judge_tries
      where org_id = ${tx.orgId} and id::text > ${after} and substring(rows_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_judge_try_rows_write')`
      update studio_judge_tries set rows_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and rows_encrypted = ${r.value}`,
  },
  {
    name: 'studio_judge_tries.results_encrypted',
    label: 'studio-judge-try-results',
    read: (tx, before, after, limit) => tx.named('keys.sealed_judge_try_results_read')<SealedRow>`
      select id::text as id, results_encrypted as value from studio_judge_tries
      where org_id = ${tx.orgId} and id::text > ${after} and substring(results_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_judge_try_results_write')`
      update studio_judge_tries set results_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and results_encrypted = ${r.value}`,
  },
  {
    name: 'studio_judged_runs.content_encrypted',
    label: 'studio-judged-runs',
    read: (tx, before, after, limit) => tx.named('keys.sealed_judged_runs_read')<SealedRow>`
      select order_id::text as id, content_encrypted as value from studio_judged_runs
      where org_id = ${tx.orgId} and order_id::text > ${after} and substring(content_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_judged_runs_write')`
      update studio_judged_runs set content_encrypted = ${next} where org_id = ${tx.orgId} and order_id = ${r.id}::uuid and content_encrypted = ${r.value}`,
  },
  {
    name: 'studio_class_cases.about_encrypted',
    label: 'studio-class-case-about',
    read: (tx, before, after, limit) => tx.named('keys.sealed_class_about_read')<SealedRow>`
      select id::text as id, about_encrypted as value from studio_class_cases
      where org_id = ${tx.orgId} and id::text > ${after} and substring(about_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_class_about_write')`
      update studio_class_cases set about_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and about_encrypted = ${r.value}`,
  },
  {
    name: 'studio_class_cases.content_encrypted',
    label: 'studio-class-case',
    read: (tx, before, after, limit) => tx.named('keys.sealed_class_case_read')<SealedRow>`
      select id::text as id, content_encrypted as value from studio_class_cases
      where org_id = ${tx.orgId} and id::text > ${after} and substring(content_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_class_case_write')`
      update studio_class_cases set content_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and content_encrypted = ${r.value}`,
  },
  {
    name: 'studio_class_measurements.reasons_encrypted',
    label: 'studio-class-reasons',
    read: (tx, before, after, limit) => tx.named('keys.sealed_class_reasons_read')<SealedRow>`
      select id::text as id, reasons_encrypted as value from studio_class_measurements
      where org_id = ${tx.orgId} and id::text > ${after} and substring(reasons_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_class_reasons_write')`
      update studio_class_measurements set reasons_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and reasons_encrypted = ${r.value}`,
  },
  {
    name: 'studio_content_rules.rules_encrypted',
    label: 'studio-content-rules',
    read: (tx, before, after, limit) => tx.named('keys.sealed_content_rules_read')<SealedRow>`
      select id::text as id, rules_encrypted as value from studio_content_rules
      where org_id = ${tx.orgId} and id::text > ${after} and substring(rules_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_content_rules_write')`
      update studio_content_rules set rules_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and rules_encrypted = ${r.value}`,
  },
  {
    name: 'studio_content_rules.file_encrypted',
    label: 'studio-content-rules-file',
    read: (tx, before, after, limit) => tx.named('keys.sealed_content_rules_file_read')<SealedRow>`
      select id::text as id, file_encrypted as value from studio_content_rules
      where org_id = ${tx.orgId} and id::text > ${after} and substring(file_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_content_rules_file_write')`
      update studio_content_rules set file_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and file_encrypted = ${r.value}`,
  },
  {
    name: 'studio_rule_examples.example_encrypted',
    label: 'studio-rule-example',
    read: (tx, before, after, limit) => tx.named('keys.sealed_rule_examples_read')<SealedRow>`
      select id::text as id, example_encrypted as value from studio_rule_examples
      where org_id = ${tx.orgId} and id::text > ${after} and substring(example_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_rule_examples_write')`
      update studio_rule_examples set example_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and example_encrypted = ${r.value}`,
  },
  {
    // GRD-3: why a control of a standard stands as somebody said
    name: 'studio_control_states.reason_encrypted',
    label: 'studio-control-state',
    read: (tx, before, after, limit) => tx.named('keys.sealed_control_states_read')<SealedRow>`
      select law || ':' || point as id, reason_encrypted as value from studio_control_states
      where org_id = ${tx.orgId} and law || ':' || point > ${after} and substring(reason_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_control_states_write')`
      update studio_control_states set reason_encrypted = ${next} where org_id = ${tx.orgId} and law || ':' || point = ${r.id} and reason_encrypted = ${r.value}`,
  },
  {
    name: 'studio_runtime_orders.order_encrypted',
    label: 'studio-order',
    read: (tx, before, after, limit) => tx.named('keys.sealed_order_read')<SealedRow>`
      select id::text as id, order_encrypted as value from studio_runtime_orders
      where org_id = ${tx.orgId} and id::text > ${after} and substring(order_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_order_write')`
      update studio_runtime_orders set order_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and order_encrypted = ${r.value}`,
  },
  {
    name: 'studio_runtime_orders.answer_encrypted',
    label: 'studio-answer',
    read: (tx, before, after, limit) => tx.named('keys.sealed_answer_read')<SealedRow>`
      select id::text as id, answer_encrypted as value from studio_runtime_orders
      where org_id = ${tx.orgId} and id::text > ${after} and substring(answer_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_answer_write')`
      update studio_runtime_orders set answer_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and answer_encrypted = ${r.value}`,
  },
  {
    name: 'studio_signing_keys.private_key_encrypted',
    label: 'studio-signing-key',
    read: (tx, before, after, limit) => tx.named('keys.sealed_studio_key_read')<SealedRow>`
      select id::text as id, private_key_encrypted as value from studio_signing_keys
      where org_id = ${tx.orgId} and id::text > ${after} and substring(private_key_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_studio_key_write')`
      update studio_signing_keys set private_key_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and private_key_encrypted = ${r.value}`,
  },
  {
    name: 'studio_try_said.said_encrypted',
    label: 'studio-try-said',
    read: (tx, before, after, limit) => tx.named('keys.sealed_said_read')<SealedRow>`
      select try_id || ':' || number as id, said_encrypted as value from studio_try_said
      where org_id = ${tx.orgId} and try_id || ':' || number > ${after} and substring(said_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_said_write')`
      update studio_try_said set said_encrypted = ${next} where org_id = ${tx.orgId} and try_id || ':' || number = ${r.id} and said_encrypted = ${r.value}`,
  },
  {
    name: 'feedback_senders.secret_encrypted',
    label: 'feedback-sender',
    read: (tx, before, after, limit) => tx.named('keys.sealed_feedback_sender_read')<SealedRow>`
      select id::text as id, secret_encrypted as value from feedback_senders
      where org_id = ${tx.orgId} and id::text > ${after} and substring(secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_feedback_sender_write')`
      update feedback_senders set secret_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and secret_encrypted = ${r.value}`,
  },
  {
    name: 'studio_try_said.problem_encrypted',
    label: 'studio-try-said-problem',
    read: (tx, before, after, limit) => tx.named('keys.sealed_said_problem_read')<SealedRow>`
      select try_id || ':' || number as id, problem_encrypted as value from studio_try_said
      where org_id = ${tx.orgId} and try_id || ':' || number > ${after} and substring(problem_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_said_problem_write')`
      update studio_try_said set problem_encrypted = ${next} where org_id = ${tx.orgId} and try_id || ':' || number = ${r.id} and problem_encrypted = ${r.value}`,
  },
  {
    name: 'studio_answer_marks.said_encrypted',
    label: 'studio-answer-mark',
    read: (tx, before, after, limit) => tx.named('keys.sealed_answer_mark_read')<SealedRow>`
      select id::text as id, said_encrypted as value from studio_answer_marks
      where org_id = ${tx.orgId} and id::text > ${after} and substring(said_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_answer_mark_write')`
      update studio_answer_marks set said_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and said_encrypted = ${r.value}`,
  },
  {
    name: 'studio_try_pins.pin_encrypted',
    label: 'studio-try-pin',
    read: (tx, before, after, limit) => tx.named('keys.sealed_pin_read')<SealedRow>`
      select id::text as id, pin_encrypted as value from studio_try_pins
      where org_id = ${tx.orgId} and id::text > ${after} and substring(pin_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_pin_write')`
      update studio_try_pins set pin_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and pin_encrypted = ${r.value}`,
  },
  {
    name: 'studio_try_steps.step_encrypted',
    label: 'studio-try-step',
    read: (tx, before, after, limit) => tx.named('keys.sealed_step_read')<SealedRow>`
      select try_id || ':' || encode(key_hash, 'hex') as id, step_encrypted as value from studio_try_steps
      where org_id = ${tx.orgId} and try_id || ':' || encode(key_hash, 'hex') > ${after} and substring(step_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_step_write')`
      update studio_try_steps set step_encrypted = ${next} where org_id = ${tx.orgId} and try_id || ':' || encode(key_hash, 'hex') = ${r.id} and step_encrypted = ${r.value}`,
  },
  {
    name: 'studio_tries.chat_title_encrypted',
    label: 'studio-try-chat-title',
    read: (tx, before, after, limit) => tx.named('keys.sealed_chat_title_read')<SealedRow>`
      select id::text as id, chat_title_encrypted as value from studio_tries
      where org_id = ${tx.orgId} and id::text > ${after} and substring(chat_title_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_chat_title_write')`
      update studio_tries set chat_title_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and chat_title_encrypted = ${r.value}`,
  },
  {
    name: 'studio_trials.keys_encrypted',
    label: 'studio-trial',
    read: (tx, before, after, limit) => tx.named('keys.sealed_trial_read')<SealedRow>`
      select machine_id::text as id, keys_encrypted as value from studio_trials
      where org_id = ${tx.orgId} and machine_id::text > ${after} and substring(keys_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_trial_write')`
      update studio_trials set keys_encrypted = ${next} where org_id = ${tx.orgId} and machine_id = ${r.id}::uuid and keys_encrypted = ${r.value}`,
  },
  {
    name: 'studio_hosted.door_encrypted',
    label: 'studio-hosted-door',
    read: (tx, before, after, limit) => tx.named('keys.sealed_hosted_door_read')<SealedRow>`
      select machine_id::text as id, door_encrypted as value from studio_hosted
      where org_id = ${tx.orgId} and machine_id::text > ${after} and substring(door_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_hosted_door_write')`
      update studio_hosted set door_encrypted = ${next} where org_id = ${tx.orgId} and machine_id = ${r.id}::uuid and door_encrypted = ${r.value}`,
  },
  {
    name: 'studio_hosted_restores.door_encrypted',
    label: 'studio-hosted-door',
    read: (tx, before, after, limit) => tx.named('keys.sealed_hosted_beside_read')<SealedRow>`
      select machine_id::text as id, door_encrypted as value from studio_hosted_restores
      where org_id = ${tx.orgId} and machine_id::text > ${after} and substring(door_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_hosted_beside_write')`
      update studio_hosted_restores set door_encrypted = ${next} where org_id = ${tx.orgId} and machine_id = ${r.id}::uuid and door_encrypted = ${r.value}`,
  },
  {
    name: 'studio_hosted.secrets_encrypted',
    label: 'studio-hosted',
    read: (tx, before, after, limit) => tx.named('keys.sealed_hosted_read')<SealedRow>`
      select id::text as id, secrets_encrypted as value from studio_hosted
      where org_id = ${tx.orgId} and id::text > ${after} and substring(secrets_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_hosted_write')`
      update studio_hosted set secrets_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and secrets_encrypted = ${r.value}`,
  },
  {
    name: 'studio_hosted_watch.tell_secret_encrypted',
    label: 'studio-hosted-tell',
    read: (tx, before, after, limit) => tx.named('keys.sealed_hosted_tell_read')<SealedRow>`
      select hosted_id::text as id, tell_secret_encrypted as value from studio_hosted_watch
      where org_id = ${tx.orgId} and hosted_id::text > ${after} and substring(tell_secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_hosted_tell_write')`
      update studio_hosted_watch set tell_secret_encrypted = ${next} where org_id = ${tx.orgId} and hosted_id = ${r.id}::uuid and tell_secret_encrypted = ${r.value}`,
  },
  {
    name: 'studio_hosted_domains.key_encrypted',
    label: 'studio-hosted-domain',
    read: (tx, before, after, limit) => tx.named('keys.sealed_hosted_domain_read')<SealedRow>`
      select hosted_id::text || ':certificate' as id, key_encrypted as value from studio_hosted_domains
      where org_id = ${tx.orgId} and hosted_id::text || ':certificate' > ${after} and substring(key_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_hosted_domain_write')`
      update studio_hosted_domains set key_encrypted = ${next} where org_id = ${tx.orgId} and hosted_id::text || ':certificate' = ${r.id} and key_encrypted = ${r.value}`,
  },
  {
    name: 'studio_hosted_domains.account_encrypted',
    label: 'studio-hosted-domain',
    read: (tx, before, after, limit) => tx.named('keys.sealed_hosted_account_read')<SealedRow>`
      select hosted_id::text || ':account' as id, account_encrypted as value from studio_hosted_domains
      where org_id = ${tx.orgId} and hosted_id::text || ':account' > ${after} and substring(account_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_hosted_account_write')`
      update studio_hosted_domains set account_encrypted = ${next} where org_id = ${tx.orgId} and hosted_id::text || ':account' = ${r.id} and account_encrypted = ${r.value}`,
  },
  {
    name: 'studio_round_talks.talk_encrypted',
    label: 'studio-round-talk',
    read: (tx, before, after, limit) => tx.named('keys.sealed_round_talk_read')<SealedRow>`
      select round_id || ':' || place as id, talk_encrypted as value from studio_round_talks
      where org_id = ${tx.orgId} and round_id || ':' || place > ${after} and substring(talk_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_round_talk_write')`
      update studio_round_talks set talk_encrypted = ${next} where org_id = ${tx.orgId} and round_id || ':' || place = ${r.id} and talk_encrypted = ${r.value}`,
  },
  {
    name: 'studio_round_talks.note_encrypted',
    label: 'studio-round-note',
    read: (tx, before, after, limit) => tx.named('keys.sealed_round_note_read')<SealedRow>`
      select round_id || ':' || place as id, note_encrypted as value from studio_round_talks
      where org_id = ${tx.orgId} and round_id || ':' || place > ${after} and substring(note_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_round_note_write')`
      update studio_round_talks set note_encrypted = ${next} where org_id = ${tx.orgId} and round_id || ':' || place = ${r.id} and note_encrypted = ${r.value}`,
  },
  {
    name: 'studio_improvements.about_encrypted',
    label: 'studio-improve-about',
    read: (tx, before, after, limit) => tx.named('keys.sealed_improve_about_read')<SealedRow>`
      select id::text as id, about_encrypted as value from studio_improvements
      where org_id = ${tx.orgId} and id::text > ${after} and substring(about_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_improve_about_write')`
      update studio_improvements set about_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and about_encrypted = ${r.value}`,
  },
  {
    name: 'studio_improvements.state_encrypted',
    label: 'studio-improve-state',
    read: (tx, before, after, limit) => tx.named('keys.sealed_improve_state_read')<SealedRow>`
      select id::text as id, state_encrypted as value from studio_improvements
      where org_id = ${tx.orgId} and id::text > ${after} and substring(state_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_improve_state_write')`
      update studio_improvements set state_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and state_encrypted = ${r.value}`,
  },
  {
    name: 'studio_improve_decisions.body_encrypted',
    label: 'studio-improve-decision',
    read: (tx, before, after, limit) => tx.named('keys.sealed_improve_decision_read')<SealedRow>`
      select id::text as id, body_encrypted as value from studio_improve_decisions
      where org_id = ${tx.orgId} and id::text > ${after} and substring(body_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_improve_decision_write')`
      update studio_improve_decisions set body_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and body_encrypted = ${r.value}`,
  },
  {
    name: 'studio_findings.name_encrypted',
    label: 'studio-finding',
    read: (tx, before, after, limit) => tx.named('keys.sealed_finding_name_read')<SealedRow>`
      select id::text as id, name_encrypted as value from studio_findings
      where org_id = ${tx.orgId} and id::text > ${after} and substring(name_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_finding_name_write')`
      update studio_findings set name_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and name_encrypted = ${r.value}`,
  },
  {
    name: 'studio_findings.needs_encrypted',
    label: 'studio-finding-needs',
    read: (tx, before, after, limit) => tx.named('keys.sealed_finding_needs_read')<SealedRow>`
      select id::text as id, needs_encrypted as value from studio_findings
      where org_id = ${tx.orgId} and id::text > ${after} and substring(needs_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_finding_needs_write')`
      update studio_findings set needs_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and needs_encrypted = ${r.value}`,
  },
  {
    name: 'studio_finding_events.body_encrypted',
    label: 'studio-finding-event',
    read: (tx, before, after, limit) => tx.named('keys.sealed_finding_event_read')<SealedRow>`
      select id::text as id, body_encrypted as value from studio_finding_events
      where org_id = ${tx.orgId} and id::text > ${after} and substring(body_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_finding_event_write')`
      update studio_finding_events set body_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and body_encrypted = ${r.value}`,
  },
  {
    name: 'studio_finding_chats.address_encrypted',
    label: 'studio-finding-chat',
    read: (tx, before, after, limit) => tx.named('keys.sealed_finding_chat_address_read')<SealedRow>`
      select id::text as id, address_encrypted as value from studio_finding_chats
      where org_id = ${tx.orgId} and id::text > ${after} and substring(address_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_finding_chat_address_write')`
      update studio_finding_chats set address_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and address_encrypted = ${r.value}`,
  },
  {
    name: 'studio_finding_chats.secret_encrypted',
    label: 'studio-finding-chat-secret',
    read: (tx, before, after, limit) => tx.named('keys.sealed_finding_chat_secret_read')<SealedRow>`
      select id::text as id, secret_encrypted as value from studio_finding_chats
      where org_id = ${tx.orgId} and id::text > ${after} and substring(secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_finding_chat_secret_write')`
      update studio_finding_chats set secret_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and secret_encrypted = ${r.value}`,
  },
  {
    name: 'cowork_task_starts.signing_secret_encrypted',
    label: 'cowork-task-start',
    read: (tx, before, after, limit) => tx.named('keys.sealed_task_start_read')<SealedRow>`
      select id::text as id, signing_secret_encrypted as value from cowork_task_starts
      where org_id = ${tx.orgId} and id::text > ${after} and substring(signing_secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_task_start_write')`
      update cowork_task_starts set signing_secret_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and signing_secret_encrypted = ${r.value}`,
  },
  {
    name: 'cowork_callback_hosts.secret_encrypted',
    label: 'cowork-callback-secret',
    read: (tx, before, after, limit) => tx.named('keys.sealed_callback_secret_read')<SealedRow>`
      select id::text as id, secret_encrypted as value from cowork_callback_hosts
      where org_id = ${tx.orgId} and id::text > ${after} and substring(secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_callback_secret_write')`
      update cowork_callback_hosts set secret_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and secret_encrypted = ${r.value}`,
  },
  {
    name: 'cowork_callback_hosts.old_secret_encrypted',
    label: 'cowork-callback-old-secret',
    read: (tx, before, after, limit) => tx.named('keys.sealed_callback_old_secret_read')<SealedRow>`
      select id::text as id, old_secret_encrypted as value from cowork_callback_hosts
      where org_id = ${tx.orgId} and id::text > ${after} and substring(old_secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_callback_old_secret_write')`
      update cowork_callback_hosts set old_secret_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and old_secret_encrypted = ${r.value}`,
  },
  {
    name: 'org_message_rules.secret_encrypted',
    label: 'message-rule-secret',
    read: (tx, before, after, limit) => tx.named('keys.sealed_message_rule_secret_read')<SealedRow>`
      select id::text as id, secret_encrypted as value from org_message_rules
      where org_id = ${tx.orgId} and id::text > ${after} and substring(secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_message_rule_secret_write')`
      update org_message_rules set secret_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and secret_encrypted = ${r.value}`,
  },
  {
    name: 'org_message_rules.old_secret_encrypted',
    label: 'message-rule-old-secret',
    read: (tx, before, after, limit) => tx.named('keys.sealed_message_rule_old_secret_read')<SealedRow>`
      select id::text as id, old_secret_encrypted as value from org_message_rules
      where org_id = ${tx.orgId} and id::text > ${after} and substring(old_secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_message_rule_old_secret_write')`
      update org_message_rules set old_secret_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and old_secret_encrypted = ${r.value}`,
  },
  {
    name: 'message_rule_hits.excerpt_encrypted',
    label: 'message-rule-excerpt',
    read: (tx, before, after, limit) => tx.named('keys.sealed_message_rule_excerpt_read')<SealedRow>`
      select id::text as id, excerpt_encrypted as value from message_rule_hits
      where org_id = ${tx.orgId} and id::text > ${after} and substring(excerpt_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_message_rule_excerpt_write')`
      update message_rule_hits set excerpt_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and excerpt_encrypted = ${r.value}`,
  },
  {
    name: 'cowork_thread_callbacks.url_encrypted',
    label: 'cowork-callback-url',
    read: (tx, before, after, limit) => tx.named('keys.sealed_callback_url_read')<SealedRow>`
      select thread_id::text as id, url_encrypted as value from cowork_thread_callbacks
      where org_id = ${tx.orgId} and thread_id::text > ${after} and substring(url_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_callback_url_write')`
      update cowork_thread_callbacks set url_encrypted = ${next} where org_id = ${tx.orgId} and thread_id = ${r.id}::uuid and url_encrypted = ${r.value}`,
  },
  {
    name: 'data_connections.secret_encrypted',
    label: 'data-connection',
    read: (tx, before, after, limit) => tx.named('keys.sealed_data_connection_read')<SealedRow>`
      select id::text as id, secret_encrypted as value from data_connections
      where org_id = ${tx.orgId} and id::text > ${after} and substring(secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_data_connection_write')`
      update data_connections set secret_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and secret_encrypted = ${r.value}`,
  },
  {
    // one for each organisation, bound to its id
    name: 'company_source_secrets.secret_encrypted',
    label: 'company-source-marks',
    read: (tx, before, after, limit) => tx.named('keys.sealed_company_source_marks_read')<SealedRow>`
      select org_id::text as id, secret_encrypted as value from company_source_secrets
      where org_id = ${tx.orgId} and org_id::text > ${after} and substring(secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_company_source_marks_write')`
      update company_source_secrets set secret_encrypted = ${next} where org_id = ${tx.orgId} and org_id = ${r.id}::uuid and secret_encrypted = ${r.value}`,
  },
  {
    // bound to the match and to the row (company-map/matches/pairs.ts)
    name: 'company_match_pairs.pairs_encrypted',
    label: 'company-match-pairs',
    read: (tx, before, after, limit) => tx.named('keys.sealed_match_pairs_read')<SealedRow>`
      select entry_id || ':' || id::text as id, id::text as row, pairs_encrypted as value from company_match_pairs
      where org_id = ${tx.orgId} and id::text > ${after} and substring(pairs_encrypted from 2 for 4) < ${before} order by 2 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_match_pairs_write')`
      update company_match_pairs set pairs_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.row!}::uuid and pairs_encrypted = ${r.value}`,
  },
  {
    // bound to the match and to the row (company-map/matches/answers.ts)
    name: 'company_match_answers.keys_encrypted',
    label: 'company-match-answer',
    read: (tx, before, after, limit) => tx.named('keys.sealed_match_answers_read')<SealedRow>`
      select entry_id || ':' || id::text as id, id::text as row, keys_encrypted as value from company_match_answers
      where org_id = ${tx.orgId} and id::text > ${after} and substring(keys_encrypted from 2 for 4) < ${before} order by 2 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_match_answers_write')`
      update company_match_answers set keys_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.row!}::uuid and keys_encrypted = ${r.value}`,
  },
  {
    name: 'data_person_accounts.secret_encrypted',
    label: 'data-person-account',
    read: (tx, before, after, limit) => tx.named('keys.sealed_person_account_read')<SealedRow>`
      select id::text as id, secret_encrypted as value from data_person_accounts
      where org_id = ${tx.orgId} and id::text > ${after} and substring(secret_encrypted from 2 for 4) < ${before} order by 1 limit ${limit}`,
    write: (tx, r, next) => tx.named('keys.sealed_person_account_write')`
      update data_person_accounts set secret_encrypted = ${next} where org_id = ${tx.orgId} and id = ${r.id}::uuid and secret_encrypted = ${r.value}`,
  },
]

const versionBytes = (version: number): Uint8Array => {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, version)
  return out
}

export interface ColumnPage {
  /** The last row read, for the next page; null when there was none. */
  last: string | null
  done: number
  /** Values that do not open, by row, with the reason. */
  failed: { id: string; reason: string }[]
}

/** Runs `each` over a page of values; one that does not open is told, and does not stop the others. */
async function page(tx: OrgTx, column: SealedColumn, before: number, after: string, limit: number, each: (row: SealedRow) => Promise<void>): Promise<ColumnPage> {
  const rows = await column.read(tx, versionBytes(before), after, limit)
  const failed: ColumnPage['failed'] = []
  for (const row of rows) {
    try {
      await each({ ...row, value: bytes(row.value) })
    } catch (err) {
      const reason = isKeyUnavailable(err) ? err.reason : err instanceof TypeError ? 'not_a_value' : null
      if (reason === null || reason === 'provider_unavailable') throw err
      failed.push({ id: `${column.name}:${row.row ?? row.id}`, reason })
    }
  }
  const last = rows.at(-1)
  return { last: last ? (last.row ?? last.id) : null, done: rows.length - failed.length, failed }
}

/** Re-encrypts a page of the values of `column` that stand under a version before `target`. */
export const resealPage = (tx: OrgTx, keyring: OrgKeyring, column: SealedColumn, target: number, after: string, limit: number): Promise<ColumnPage> =>
  page(tx, column, target, after, limit, async (row) => {
    const context = { label: column.label, id: row.id }
    const plain = await keyring.decrypt(tx, context, unpackEncrypted(row.value))
    const sealed = await keyring.encrypt(tx, context, plain)
    plain.fill(0)
    if (sealed.keyVersion !== target) throw new Error('rotate-org: the current key version changed during the rotation')
    await column.write(tx, row, packEncrypted(sealed))
  })

/** Opens a page of the values of `column`, whatever version they stand under. */
export const openPage = (tx: OrgTx, keyring: OrgKeyring, column: SealedColumn, after: string, limit: number): Promise<ColumnPage> =>
  page(tx, column, 0xffffffff, after, limit, async (row) => {
    const plain = await keyring.decrypt(tx, { label: column.label, id: row.id }, unpackEncrypted(row.value))
    plain.fill(0)
  })
