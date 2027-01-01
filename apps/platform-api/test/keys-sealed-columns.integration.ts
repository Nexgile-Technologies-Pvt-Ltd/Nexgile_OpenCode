/**
 * A new data key of an organisation reaches every value that is encrypted with it (PLT-09): the list of those columns
 * (sealed-columns.ts) against the byte columns of the database, and rotate-org and verify over values in them.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { packEncrypted, unpackEncrypted } from '../src/notifications/email-data.ts'
import { testConfig } from '../src/config.ts'
import { createKeyServices, type KeyServices } from '../src/modules/keys/index.ts'
import { rotateOrg, verifyKeys } from '../src/modules/keys/rotation.ts'
import { LEAVE_BY_THEMSELVES, SEALED_COLUMNS } from '../src/modules/keys/sealed-columns.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'

/** Byte columns that hold no value of `encryptForOrg`: digests, documents and files, and the rows of the keys themselves. */
const NOT_SEALED = new Set([
  ...['api_tokens.token_hash', 'computers.secret_hash', 'connected_system_sign_ins.state_hash', 'email_sign_in_codes.browser_binding_hash', 'email_sign_in_codes.code_hash', 'email_suppressions.address_hash', 'file_transfers.sha256'],
  ...['data_person_tries.state_hash', 'first_owner_links.token_hash', 'git_install_attempts.state_hash', 'git_token_credentials.webhook_secret_hash', 'guest_invitations.token_hash', 'idempotency_keys.request_hash', 'invitations.token_hash', 'setup_handovers.token_hash'],
  ...['knowledge_mails.message_digest', 'knowledge_reader_lists.digest', 'oauth_codes.code_hash', 'oauth_device_codes.device_hash', 'oauth_tokens.token_hash', 'objects.sha256', 'org_address_ways_back.token_hash', 'org_domains.token_hash', 'outside_actions.approved_digest', 'person_git_sign_ins.state_hash', 'person_source_tries.state_hash', 'own_machine_keys.key_hash'],
  ...['publications.address_hash', 'relays.code_hash', 'runner_credentials.token_hash', 'sign_in_attempts.browser_binding_hash', 'sign_in_attempts.state_hash', 'source_sign_ins.state_hash'],
  ...['plan_tickets.seen', 'studio_runtimes.code_hash', 'studio_hosted.list_hash', 'studio_trial_passes.hash', 'preview_passes.hash', 'preview_guest_passes.hash', 'studio_try_pins.place_hash', 'studio_answer_marks.tool_hash', 'studio_try_steps.key_hash', 'tracker_items.aside_digest', 'tracker_items.digest', 'tracker_links.seen', 'tracker_links.sent_seen'],
  ...['cowork_chat_installs.state_hash', 'user_git_link_attempts.state_hash', 'user_sessions.csrf_token_hash', 'user_sessions.token_hash', 'approval_signatures.seal'],
  // the changes of a thread are kept as its task beside them is, until the thread has both (0769)
  ...['code_import_objects.data', 'repository_trees.data', 'cowork_thread_files.bytes', 'cowork_threads.changes_patch', 'spec_document_snapshots.state', 'spec_document_updates.update', 'spec_document_versions.state'],
  ...['studio_mail_design_versions.file', 'studio_release_files.archive', 'studio_releases.statement', 'studio_test_reports.report'],
  ...['org_keys.wrapped', 'org_keys.iv', 'org_keys.tag', 'signing_keys.private_wrapped', 'signing_keys.iv', 'signing_keys.tag'],
  ...['identity_keys.private_wrapped', 'identity_keys.iv', 'identity_keys.tag'],
  // push_devices.sealed is under a key made of the push key itself (notifications/push/keys.ts), and rotation.ts goes over push_keys
  ...['push_devices.endpoint_hash', 'push_devices.sealed', 'push_keys.private_wrapped', 'push_keys.iv', 'push_keys.tag', 'repository_wikis.files'],
  // rotation.ts goes over these two itself; the other columns of a test account's row go with its ciphertext
  ...['secrets.ciphertext', 'secrets.iv', 'secrets.tag', 'workspace_keys.wrapped', 'workspace_keys.iv', 'workspace_keys.tag'],
  ...['spec_test_account_secrets.iv', 'spec_test_account_secrets.tag'],
])

let t: PlatformTestDb
let keys: KeyServices
const ORG = Bun.randomUUIDv7()
const OTHER = Bun.randomUUIDv7()
beforeAll(async () => {
  t = await platformTestDb()
  keys = createKeyServices({ config: testConfig(), db: t.db, logger: createCapturingLogger().logger })
  for (const id of [ORG, OTHER]) await t.admin`insert into organizations (id, slug, name) values (${id}, ${`sealed-${id.slice(-8)}`}, 'Sealed')`
}, 60_000)
afterAll(() => t?.drop())

const seal = (orgId: string, label: string, id: string, text: string) => t.db.withOrg(orgId, async (tx) => packEncrypted(await keys.encryptForOrg(tx, { label, id }, text)))
const open = (orgId: string, label: string, id: string, value: Uint8Array) =>
  t.db.withOrg(orgId, async (tx) => new TextDecoder().decode(await keys.decryptForOrg(tx, { label, id }, unpackEncrypted(new Uint8Array(value)))))

test('each byte column of the database is in one of the lists: a new encrypted one belongs in SEALED_COLUMNS', async () => {
  const columns = (await t.admin`
    select table_name || '.' || column_name as name from information_schema.columns where table_schema = 'public' and data_type = 'bytea'`) as { name: string }[]
  const listed = [...SEALED_COLUMNS.map((c) => c.name), ...Object.keys(LEAVE_BY_THEMSELVES), ...NOT_SEALED]
  expect(new Set(listed).size).toBe(listed.length)
  expect(listed.sort()).toEqual(columns.map((c) => c.name).sort())
})

test('the statements of each column run with the rights of the service', async () => {
  const none = { id: Bun.randomUUIDv7(), row: Bun.randomUUIDv7(), value: await seal(ORG, 'none', 'none', 'none') }
  for (const column of SEALED_COLUMNS) {
    await t.db.withOrg(ORG, async (tx) => {
      expect([column.name, await column.read(tx, new Uint8Array(4).fill(255), '', 5)].flat()).toEqual([column.name])
      await column.write(tx, none, none.value)
    })
  }
})

test('rotate-org puts every one under the new key, page by page; one that does not open is named, and stops nothing', async () => {
  const domains = Array.from({ length: 5 }, (_, i) => ({ id: Bun.randomUUIDv7(), text: `made-up-token-${i}` }))
  const models = Array.from({ length: 3 }, (_, i) => ({ id: Bun.randomUUIDv7(), text: `made-up-key-${i}` }))
  for (const [i, d] of domains.entries())
    await t.admin`insert into org_domains (id, org_id, domain, state, token_hash, token_enc)
      values (${d.id}, ${ORG}, ${`d${i}.example.test`}, 'pending', ${Buffer.alloc(32, i)}, ${await seal(ORG, 'sso-domain-token', d.id, d.text)})`
  const addModel = async (orgId: string, m: { id: string; text: string }, i: number) =>
    t.admin`insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, key_ciphertext, key_last4)
      values (${m.id}, ${orgId}, ${`model-${i}`}, 'Model', 'anthropic', 'anthropic', ${await seal(orgId, 'org-ai-connection', m.id, m.text)}, 'key0')`
  for (const [i, m] of models.entries()) await addModel(ORG, m, i)
  // SCN-7: the one row of an organisation
  await t.admin`
    insert into public_code_settings (org_id, rules, changed_at, service_address, service_agreed_at, service_key)
    values (${ORG}, '{}', now(), 'https://compare.example.test', now(), ${await seal(ORG, 'public-code-service', ORG, 'made-up-service-key')})`
  const theirs = { id: Bun.randomUUIDv7(), text: 'their-made-up-key' }
  await addModel(OTHER, theirs, 0)
  // a value of another row: it cannot be opened here
  const bad = models[1]!.id
  await t.admin`update org_ai_connections set key_ciphertext = (select key_ciphertext from org_ai_connections where id = ${models[0]!.id}) where id = ${bad}`

  const done = await rotateOrg(t.db, keys.keyring, ORG, { batchSize: 2 })
  expect(done).toMatchObject({ toVersion: 2, others: 8, failures: [{ kind: 'value', id: `org_ai_connections.key_ciphertext:${bad}`, reason: 'decrypt_failed' }] })
  const versions = async (orgId: string) =>
    ((await t.admin`
      select encode(substring(v from 2 for 4), 'hex') as version, count(*)::int as n from (
        select token_enc as v from org_domains where org_id = ${orgId} union all select key_ciphertext from org_ai_connections where org_id = ${orgId}) x
      group by 1 order by 1`) as { version: string; n: number }[]).map((r) => [Number.parseInt(r.version, 16), r.n])
  expect([await versions(ORG), await versions(OTHER)]).toEqual([[[1, 1], [2, 7]], [[1, 1]]])
  for (const d of domains) {
    const [row] = (await t.admin`select token_enc from org_domains where id = ${d.id}`) as { token_enc: Uint8Array }[]
    expect(await open(ORG, 'sso-domain-token', d.id, row!.token_enc)).toBe(d.text)
  }
  const [compare] = (await t.admin`select service_key from public_code_settings where org_id = ${ORG}`) as { service_key: Uint8Array }[]
  expect([await open(ORG, 'public-code-service', ORG, compare!.service_key), compare!.service_key[4]]).toEqual(['made-up-service-key', 2])
  const [audit] = (await t.admin`select details from audit_events where org_id = ${ORG} and action = 'keys.org_rotated'`) as { details: { values_reencrypted: number } }[]
  expect(audit?.details.values_reencrypted).toBe(8)

  const checked = await verifyKeys(t.db, keys.keyring, { batchSize: 2 })
  expect(checked).toMatchObject({ others: 9, failures: [{ kind: 'value', id: `org_ai_connections.key_ciphertext:${bad}`, reason: 'decrypt_failed' }] })
  await t.admin`delete from org_ai_connections where id = ${bad}`
  expect((await rotateOrg(t.db, keys.keyring, ORG, { batchSize: 2 })).failures).toEqual([])
  expect(await versions(ORG)).toEqual([[3, 7]])
})
