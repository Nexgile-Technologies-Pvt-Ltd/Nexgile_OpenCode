/**
 * What a copy of a Runtime gives up when it is set apart (#2215, docs/agents/copies.md). Whoever adds a table with a key, or with a thread that leads out of the
 * Runtime, says here what becomes of its rows in a copy, and builds it in `takeApart` of ../../store/apart.ts.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { NOTHING_TAKEN, readInstallation } from '../../store/index.ts'
import { createTestStore, type TestStore } from '../../store/testing/index.ts'
import { Installation, setApart, worksHere } from '../index.ts'

type Row = Record<string, unknown>
/** One row that leads out of the first one, and what must not be there any more. The columns that are not named get something of their type. */
interface LeadsOut {
  row?: Row
  still: string
  /** Where the command counts it. */
  counts?: keyof typeof NOTHING_TAKEN
}
const KEY = { ciphertext: Buffer.from('made up'), key_id: 'k1' }
const ANY = 'true'
const WAITS = { state: 'waits', next_at: new Date(), ended_at: null }
const LEADS_OUT: Record<string, LeadsOut> = {
  secrets: { row: { source: 'stored', ...KEY, reference: null, old_ciphertext: null, old_until: null, old_key_id: null }, still: ANY, counts: 'keys' },
  channel_secrets: { row: KEY, still: ANY, counts: 'keys' },
  webhook_secrets: { row: { source: 'stored', ...KEY, reference: null }, still: ANY, counts: 'keys' },
  alert_secrets: { row: KEY, still: ANY, counts: 'keys' },
  event_secrets: { row: KEY, still: ANY, counts: 'keys' },
  person_access: { row: { state: 'ready', ...KEY }, still: "state = 'ready' or ciphertext is not null", counts: 'accounts' },
  area_access: { row: { state: 'ready', ...KEY }, still: "state = 'ready' or ciphertext is not null", counts: 'accounts' },
  access_keys: { row: { role: 'operator', agent: null, guard: null, memory: null, program: null, worker: null, client_id: null, created_at: new Date(), ends_at: new Date(Date.now() + 86_400_000), revoked_at: null, revoked_by: null }, still: 'revoked_at is null', counts: 'programs' },
  webhook_calls: { row: WAITS, still: "state = 'waits'" },
  a2a_call_backs: { row: { secrets: Buffer.from('made up'), key_id: 'k1' }, still: ANY },
  run_webhooks: { still: ANY },
  webhooks: { row: { kind: 'address', off_at: null, off_why: null, removed_at: null, fails: 0, failing_since: null }, still: 'off_at is null', counts: 'addresses' },
  alert_messages: { row: { ...WAITS, by: 'slack', kind: 'open', says: {} }, still: "state = 'waits'" },
  use_report_sends: { row: { ...WAITS, by: 'webhook', from_day: null, to_day: null }, still: "state = 'waits'" },
  unsent_events: { still: ANY },
  outside_mails: { row: { kind: 'asked', result: null, ended_at: null, next_at: new Date() }, still: 'ended_at is null' },
  outside_people: { row: { approval_id: 'a1', question_id: null, link: Buffer.from('made up'), key_id: 'k1', state: 'asked', ended_at: null, next_at: new Date(), said: null }, still: "state = 'asked' or link is not null or session_hash is not null or code_hash is not null", counts: 'people' },
  outside_domains: { still: ANY },
  memory_outside: { row: { state: 'there' }, still: ANY },
  talks_outside: { row: { state: 'there' }, still: ANY },
  memory_services: { row: { state: 'used', over_at: null, talks: 'on' }, still: "state <> 'over'", counts: 'places' },
  outside_indexes: { row: { state: 'ready' }, still: ANY, counts: 'places' },
  fact_graphs: { row: { state: 'ready', key: 'madeup12345' }, still: ANY, counts: 'places' },
  outside_sessions: { still: ANY, counts: 'places' },
  outside_computers: { still: ANY },
  knowledge_source_channels: { row: { proof: 'a'.repeat(64) }, still: ANY },
  computers: { row: { question_for: null, question_id: null }, still: 'saved is not null' },
  worker_calls: { row: { state: 'given', kind: 'action', ended_at: null, files: [] }, still: 'secrets is not null or ended_at is null' },
  knowledge_sources: { row: { made_as: 'person', paused_at: null }, still: 'paused_at is null', counts: 'sources' },
  a2a_talks: { row: { state: 'at_work' }, still: "state <> 'over'" },
  connection_checks: { row: { state: 'open', ended_at: null, what: 'reads' }, still: ANY },
  connection_proofs: { row: { state: 'open', ended_at: null, kind: 'index' }, still: ANY },
  sign_ins: { row: { started_at: new Date(), ends_at: new Date(Date.now() + 86_400_000), ended_at: null }, still: 'refresh_token is not null or ended_at is null' },
}
/** They have a column whose name sounds like a key, and stay as they are. */
const STAY: Record<string, string> = {
  'something that the area knows, which a copy is made for. It leads nowhere': 'area_settings class_prints event_messages files guard_maps hidden_values knowledge_document_records knowledge_facts observations organization_rules person_request_finds person_requests record_lists run_files run_questions said_no_marks studio_trust',
  'the number of a secret of `event_secrets`, or the name of one of `secrets`': 'event_arrivals triggers connections',
  'a visitor of a page of the first one, whose cookie is for its address only': 'public_visitors',
  'ends with the sign-ins and the work in chats, as after a restore': 'channel_events channel_messages channel_offers',
  'forgotten by the command itself, which has to write that into the signed list of the connection': 'studio_link',
}
const STAYS = new Set(Object.values(STAY).flatMap((names) => names.split(' ')))

let t: TestStore
let sql: SQL
beforeAll(async () => {
  t = await createTestStore()
  sql = new SQL(t.ownerUrl, { max: 1 })
}, 120_000)
afterAll(async () => {
  await sql.close()
  await t.drop()
})

interface Column { table: string; column: string; type: string }
const columns = async (): Promise<Column[]> =>
  [...(await sql`select table_name as "table", column_name as "column", data_type as "type" from information_schema.columns where table_schema = 'public' and is_generated = 'NEVER' and identity_generation is null order by 1, ordinal_position`)] as Column[]
function something({ type, column }: Column, area: string): unknown {
  if (column === 'area_id') return area
  if (type === 'uuid') return crypto.randomUUID()
  if (type === 'bytea') return Buffer.from('made up')
  if (type === 'boolean') return false
  if (type === 'date') return '2026-12-01'
  if (type.startsWith('timestamp')) return new Date()
  if (type.startsWith('json')) return {}
  if (type === 'ARRAY') return '{}'
  return ['integer', 'bigint', 'smallint', 'numeric', 'double precision', 'real'].includes(type) ? 1 : area
}

test('every table with a key is named here, and every one that is named is there', async () => {
  const all = await columns()
  // the numbers of a model are tokens as well
  const sound = all.filter(({ column, type }) => /cipher|^key_id$|secret|^link$|^token$|token_hash|_token$|private_key/.test(column) && type !== 'bigint')
  expect([...new Set(sound.map(({ table }) => table))].filter((table) => !(table in LEADS_OUT) && !STAYS.has(table))).toEqual([])
  const tables = new Set(all.map(({ table }) => table))
  expect([...Object.keys(LEADS_OUT), ...STAYS].filter((table) => !tables.has(table))).toEqual([])
})

test('nothing of it is left in a copy, in each area, and what the command says is what it took', async () => {
  const all = await columns()
  await sql.begin(async (tx) => {
    // each row stands alone, without the one that it belongs to
    for (const { table, name } of await tx`select conrelid::regclass::text as "table", conname as name from pg_constraint where contype = 'f' and conparentid = 0`) await tx.unsafe(`alter table ${table} drop constraint ${name}`)
    for (const [table, { row = {} }] of [...Object.entries(LEADS_OUT), ['connections', { row: { name: 'shop' } }] as const]) {
      const of = all.filter((column) => column.table === table)
      for (const area of of.some(({ column }) => column === 'area_id') ? ['finance', 'sales'] : ['finance']) {
        const values: Row = Object.fromEntries(of.map((column) => [column.column, something(column, area)]))
        const made = { ...values, ...row }
        await tx`insert into ${tx(table)} ${tx(made)}`.catch((err: unknown) => {
          throw new Error(`${table}: ${(err as Error).message}`)
        })
      }
    }
  })
  // the command looks for a quarter of a minute whether the first one still works here
  const clock = { now: () => new Date(), waitUntil: async () => {} }
  await new Installation({ store: t.store, clock }).beat()
  await worksHere(t.store, { address: 'https://tools.example.com', objects: null })

  const done = await setApart({ store: t.store, clock, place: { address: 'https://tools-test.example.com', objects: null }, from: 'https://tools.example.com', by: 'Otto' })
  const left: string[] = []
  for (const [table, { still }] of Object.entries(LEADS_OUT)) if ((await sql.unsafe(`select 1 from ${table} where ${still}`)).length > 0) left.push(table)
  expect(left).toEqual([])
  // a connection needs no key everywhere, so each one waits until somebody has looked at it, whatever becomes of the stop over the whole Runtime
  expect<unknown>(await sql`select area_id as area, covers, target, form from stops where ended_at is null order by area_id nulls first, covers`).toEqual([
    { area: null, covers: 'runtime', target: '', form: 'end' },
    { area: 'finance', covers: 'connection', target: 'shop', form: 'pause' },
    { area: 'sales', covers: 'connection', target: 'shop', form: 'pause' },
  ])
  const sums = { ...NOTHING_TAKEN, connections: 1 }
  for (const { counts } of Object.values(LEADS_OUT)) if (counts) sums[counts]++
  expect(done).toEqual({ kind: 'apart', areas: new Map([['finance', sums], ['sales', sums]]) })
  expect((await t.store.asAdministrator((tx) => readInstallation(tx), 'test'))?.isMarked).toBe(false)
}, 60_000)
