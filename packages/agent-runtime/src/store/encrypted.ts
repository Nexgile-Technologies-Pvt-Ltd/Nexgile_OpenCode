/**
 * What the keys of the settings have encrypted in an area, so that it can be encrypted with another one, and an old key is no longer needed
 * (RTM-8, #1643). `../keys` opens and closes it: here are only bytes, and the names of keys. What belongs to no area is in `admin.ts`.
 *
 * A `take…` holds its rows until the end of the transaction and leaves out those that somebody else holds. So it waits for nobody, and nobody
 * waits for it longer than one page takes.
 */
import type { HiddenKind } from './hidden-values.ts'
import { all, sqlOf, type AreaTx } from './internal.ts'

/**
 * What needs a key. Encrypted with it: the key of a `case`, a `hidden_value`, a `secret` that an administrator gave or that signs the calls to an address, the `account` of a person or of
 * the area at a business system, the `worker_call` of a function, a `channel_text` that waits, the key of a `file`, the `outside_link` of somebody who is asked by email, a `run_question` of a person, who asks in a `person_request`, the `guard_map` of a talk of a program, the key of a `run_file` that somebody saves, that of a `start_list` whose lines wait, the key of an `event_message`, the `source_marker` where a listing of a document system goes on, the `session` of a person and the key for `studio`. A `setting` of the Console, what people decided about Studio (`studio_trust`) and the changes of the rules of the whole organisation (`organization_rules`) are sealed with it, and a `forgotten_action` and the parts of a text with a class (`class_print`) are known only with it.
 */
export type KeyUse = 'case' | 'hidden_value' | 'secret' | 'account' | 'worker_call' | 'channel_text' | 'file' | 'outside_link' | 'run_question' | 'run_file' | 'start_list' | 'connection_check' | 'guard_map' | 'person_request' | 'source_marker' | 'document_record' | 'session' | 'studio' | 'studio_trust' | 'organization_rules' | 'setting' | 'event_message' | 'forgotten_action' | 'class_print'

export interface KeyUseRow {
  keyId: string
  use: KeyUse
  count: number
}

export interface Encrypted {
  ciphertext: Uint8Array
  keyId: string
}

export interface TakeOptions {
  /** The names of the keys whose work is taken. */
  keys: readonly string[]
  limit: number
}

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')
const listOf = (names: readonly string[]): string => JSON.stringify(names)
const bytesOf = <T extends { ciphertext: Uint8Array }>(rows: readonly T[]): T[] => rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))

export async function countKeyUses(tx: AreaTx): Promise<KeyUseRow[]> {
  return all(
    await sqlOf(tx)<KeyUseRow>`
      select key_id as "keyId", use, count(*)::int as count from (
        select convert_from(substring(data_key from 1 for position('\\x00'::bytea in data_key) - 1), 'UTF8') as key_id, 'case' as use from cases where area_id = ${tx.area} and data_key is not null
        union all select key_id, 'hidden_value' from hidden_values where area_id = ${tx.area}
        union all select key_id, 'secret' from secrets where area_id = ${tx.area} and key_id is not null
        union all select old_key_id, 'secret' from secrets where area_id = ${tx.area} and old_key_id is not null
        union all select key_id, 'secret' from webhook_secrets where area_id = ${tx.area} and key_id is not null
        union all select key_id, 'secret' from event_secrets where area_id = ${tx.area}
        union all select key_id, 'event_message' from event_messages where area_id = ${tx.area}
        union all select key_id, 'secret' from a2a_call_backs where area_id = ${tx.area} and key_id is not null
        union all select key_id, 'secret' from channel_secrets where area_id = ${tx.area}
        union all select key_id, 'secret' from alert_secrets where area_id = ${tx.area}
        union all select key_id, 'account' from person_access where area_id = ${tx.area} and key_id is not null
        union all select key_id, 'account' from area_access where area_id = ${tx.area} and key_id is not null
        -- one call may have up to three parts, each with the key of its time
        union all select distinct on (c.id, k.key_id) k.key_id, 'worker_call' from worker_calls c cross join lateral (values (c.input_key), (c.output_key), (c.secrets_key)) k (key_id) where c.area_id = ${tx.area} and k.key_id is not null
        union all select key_id, 'channel_text' from channel_events where area_id = ${tx.area} and key_id is not null
        union all select key_id, 'channel_text' from channel_messages where area_id = ${tx.area} and key_id is not null
        union all select key_id, 'file' from files where area_id = ${tx.area} and key_id is not null
        union all select key_id, 'setting' from area_settings where area_id = ${tx.area}
        union all select key_id, 'run_question' from run_questions where area_id = ${tx.area}
        union all select key_id, 'run_file' from run_files where area_id = ${tx.area}
        union all select key_id, 'start_list' from start_lists where area_id = ${tx.area} and key_id is not null
        union all select key_id, 'connection_check' from connection_checks where area_id = ${tx.area}
        union all select key_id, 'guard_map' from guard_maps where area_id = ${tx.area}
        union all select key_id, 'person_request' from person_requests where area_id = ${tx.area} and key_id is not null
        union all select key_id, 'person_request' from person_request_finds where area_id = ${tx.area}
        union all select key_id, 'person_request' from said_no_marks where area_id = ${tx.area}
        union all select marker_key, 'source_marker' from knowledge_sources where area_id = ${tx.area} and marker_key is not null
        union all select marker_key, 'source_marker' from knowledge_readings where area_id = ${tx.area} and marker_key is not null
        union all select mark_key, 'source_marker' from knowledge_source_news where area_id = ${tx.area} and mark_key is not null
        union all select key_id, 'document_record' from knowledge_document_records where area_id = ${tx.area}
        union all select key_id, 'outside_link' from outside_people where area_id = ${tx.area} and key_id is not null
        -- on one print of each text, as long as no newer key has made some of it
        union all select key_id, 'class_print' from class_prints where area_id = ${tx.area} and key_id is not null
        union all select split_part(key, ':', 2), 'forgotten_action' from action_attempts where area_id = ${tx.area} and key like 'forgotten:%'
      ) needed group by 1, 2 order by 1, 2`,
  )
}

/** How many signed lists of the record each public key belongs to, by its id. */
export async function countListsBySigner(tx: AreaTx): Promise<Array<{ keyId: string; count: number }>> {
  return all(await sqlOf(tx)<{ keyId: string; count: number }>`select key_id as "keyId", count(*)::int as count from record_lists where area_id = ${tx.area} group by 1 order by 1`)
}

/** One case whose key this one has encrypted, to see whether it opens it. */
export async function findCaseWithKey(tx: AreaTx, keyId: string): Promise<{ caseId: string; key: Uint8Array } | null> {
  const [row] = await sqlOf(tx)<{ caseId: string; key: Uint8Array }>`
    select id as "caseId", data_key as key from cases where area_id = ${tx.area} and convert_from(substring(data_key from 1 for position('\\x00'::bytea in data_key) - 1), 'UTF8') = ${keyId} limit 1`
  return row ? { ...row, key: new Uint8Array(row.key) } : null
}

/** The keys of cases, in the order of the cases. The bytes begin with the name of the key that encrypted them. */
export async function takeCaseKeys(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: string }): Promise<Array<{ caseId: string; key: Uint8Array }>> {
  const rows = await sqlOf(tx)<{ caseId: string; key: Uint8Array }>`
    select id as "caseId", data_key as key from cases where area_id = ${tx.area} and id > ${after} and data_key is not null
      and convert_from(substring(data_key from 1 for position('\\x00'::bytea in data_key) - 1), 'UTF8') in (select jsonb_array_elements_text(${listOf(keys)}::text::jsonb))
    order by id limit ${limit} for update skip locked`
  return rows.map(({ caseId, key }) => ({ caseId, key: new Uint8Array(key) }))
}

/** In place of those that `takeCaseKeys` gave in this transaction. */
export async function putCaseKeys(tx: AreaTx, cases: ReadonlyArray<{ caseId: string; key: Uint8Array }>): Promise<void> {
  await sqlOf(tx)`
    update cases c set data_key = decode(n.key, 'hex')
    from jsonb_to_recordset(${JSON.stringify(cases.map(({ caseId, key }) => ({ id: caseId, key: hex(key) })))}::text::jsonb) as n (id text, key text)
    where c.area_id = ${tx.area} and c.id = n.id and c.data_key is not null`
}

export interface EncryptedValue extends Encrypted {
  caseId: string
  kind: HiddenKind
  number: number
}

export async function takeHiddenValues(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: Pick<EncryptedValue, 'caseId' | 'kind' | 'number'> | null }): Promise<EncryptedValue[]> {
  const { caseId, kind, number } = after ?? { caseId: '', kind: '', number: 0 }
  return bytesOf(await sqlOf(tx)<EncryptedValue>`
    select case_id as "caseId", kind, number, ciphertext, key_id as "keyId" from hidden_values
    where area_id = ${tx.area} and (case_id, kind, number) > (${caseId}, ${kind}, ${number}) and key_id in (select jsonb_array_elements_text(${listOf(keys)}::text::jsonb))
    order by case_id, kind, number limit ${limit} for update skip locked`)
}

/** `digest` finds the same value again. The old one stays when the case has the value a second time, with the new one: then that one is found. Null: nobody keeps the value, and the old one stays. */
export async function putHiddenValues(tx: AreaTx, values: ReadonlyArray<EncryptedValue & { digest: string | null }>): Promise<void> {
  await sqlOf(tx)`
    update hidden_values h set ciphertext = decode(n.bytes, 'hex'), key_id = n."keyId",
      digest = case when n.digest is null or exists (select from hidden_values o where o.area_id = h.area_id and o.case_id = h.case_id and o.kind = h.kind and o.digest = n.digest) then h.digest else n.digest end
    from jsonb_to_recordset(${JSON.stringify(values.map(({ ciphertext, ...value }) => ({ ...value, bytes: hex(ciphertext) })))}::text::jsonb) as n ("caseId" text, kind text, number int, digest text, bytes text, "keyId" text)
    where h.area_id = ${tx.area} and h.case_id = n."caseId" and h.kind = n.kind and h.number = n.number`
}

/** `isOld`: the one before, which still holds for a while beside it. */
export interface EncryptedSecret extends Encrypted {
  name: string
  isOld: boolean
}

export async function takeStoredSecrets(tx: AreaTx, { keys, limit, after }: TakeOptions & { after: Pick<EncryptedSecret, 'name' | 'isOld'> | null }): Promise<EncryptedSecret[]> {
  return bytesOf(await sqlOf(tx)<EncryptedSecret>`
    select s.name, v."isOld", v.ciphertext, v."keyId" from secrets s
    cross join lateral (values (false, s.ciphertext, s.key_id), (true, s.old_ciphertext, s.old_key_id)) v ("isOld", ciphertext, "keyId")
    where s.area_id = ${tx.area} and (s.name, v."isOld") > (${after?.name ?? ''}, ${after?.isOld ?? false}) and v."keyId" in (select jsonb_array_elements_text(${listOf(keys)}::text::jsonb))
    order by s.name, v."isOld" limit ${limit} for update of s skip locked`)
}

/** The value is the same, so its version and who gave it stay. */
export async function putStoredSecret(tx: AreaTx, { name, isOld, ciphertext, keyId }: EncryptedSecret): Promise<void> {
  if (isOld) await sqlOf(tx)`update secrets set old_ciphertext = ${ciphertext}, old_key_id = ${keyId} where area_id = ${tx.area} and name = ${name} and old_until is not null`
  else await sqlOf(tx)`update secrets set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and name = ${name} and source = 'stored'`
}

export interface EncryptedAccount extends Encrypted {
  connection: string
  personId: string
}

export async function takeAccounts(tx: AreaTx, { keys, limit, after }: TakeOptions & { after: Pick<EncryptedAccount, 'connection' | 'personId'> | null }): Promise<EncryptedAccount[]> {
  return bytesOf(await sqlOf(tx)<EncryptedAccount>`
    select connection, person_id as "personId", ciphertext, key_id as "keyId" from person_access
    where area_id = ${tx.area} and (connection, person_id) > (${after?.connection ?? ''}, ${after?.personId ?? ''}) and key_id in (select jsonb_array_elements_text(${listOf(keys)}::text::jsonb))
    order by connection, person_id limit ${limit} for update skip locked`)
}

export async function putAccount(tx: AreaTx, { connection, personId, ciphertext, keyId }: EncryptedAccount): Promise<void> {
  await sqlOf(tx)`update person_access set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and connection = ${connection} and person_id = ${personId} and state = 'ready'`
}

/** The accounts of the area itself. */
export async function takeAreaAccounts(tx: AreaTx, { keys, limit, after }: TakeOptions & { after: string }): Promise<Array<Encrypted & { connection: string }>> {
  return bytesOf(await sqlOf(tx)<Encrypted & { connection: string }>`
    select connection, ciphertext, key_id as "keyId" from area_access where area_id = ${tx.area} and connection > ${after} and key_id in (select jsonb_array_elements_text(${listOf(keys)}::text::jsonb))
    order by connection limit ${limit} for update skip locked`)
}

export async function putAreaAccount(tx: AreaTx, { connection, ciphertext, keyId }: Encrypted & { connection: string }): Promise<void> {
  await sqlOf(tx)`update area_access set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and connection = ${connection} and state = 'ready'`
}

export type CallPart = 'input' | 'output' | 'secrets'
/** The parts of a call that are there, each with the key of its time. */
export interface EncryptedCall {
  id: string
  parts: Partial<Record<CallPart, Encrypted>>
}

export async function takeEncryptedCalls(tx: AreaTx, { keys, limit, after }: TakeOptions & { after: string }): Promise<EncryptedCall[]> {
  const rows = await sqlOf(tx)<Record<CallPart, Uint8Array | null> & { id: string; inputKey: string; outputKey: string | null; secretsKey: string | null }>`
    select id, input, input_key as "inputKey", output, output_key as "outputKey", secrets, secrets_key as "secretsKey" from worker_calls
    where area_id = ${tx.area} and id > ${after} and exists (select from jsonb_array_elements_text(${listOf(keys)}::text::jsonb) k where k in (input_key, output_key, secrets_key))
    order by id limit ${limit} for update skip locked`
  return rows.map((row) => {
    const parts: EncryptedCall['parts'] = {}
    for (const part of ['input', 'output', 'secrets'] as const) if (row[part] && row[`${part}Key`] !== null) parts[part] = { ciphertext: new Uint8Array(row[part]), keyId: row[`${part}Key`]! }
    return { id: row.id, parts }
  })
}

export async function putEncryptedCall(tx: AreaTx, { id, parts: { input, output, secrets } }: EncryptedCall): Promise<void> {
  await sqlOf(tx)`
    update worker_calls set input = coalesce(${input?.ciphertext ?? null}, input), input_key = coalesce(${input?.keyId ?? null}, input_key),
      output = coalesce(${output?.ciphertext ?? null}, output), output_key = coalesce(${output?.keyId ?? null}, output_key),
      secrets = coalesce(${secrets?.ciphertext ?? null}, secrets), secrets_key = coalesce(${secrets?.keyId ?? null}, secrets_key)
    where area_id = ${tx.area} and id = ${id}`
}
