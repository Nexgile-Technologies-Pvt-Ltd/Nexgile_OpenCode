/** An area that nobody needs any more: it is taken out of the settings, and later deleted (#2215, docs/agents/close-an-area.md). */
import type { SQL } from 'bun'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deleteAreaRows, endKeysOfClosed, heldByArea, listDeletedAreas, noteDeletionOf, openStore } from '@nexgile/agent-runtime/store'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { readAreasCommand } from '../areas-command.ts'
import { AREA_FEATURES } from '../features.ts'
import { main } from '../main.ts'
import { objectsForCommand } from '../objects-part.ts'
import { addPerson, call } from './callers.ts'
import { recordedRun } from './recorded-run.ts'
import { SOUND } from './sound-settings.ts'
import { createInstallation, settingsError, type TestInstallation } from './test-program.ts'

/** What a part or the daily cleaning deletes when its time is over, by the table. */
const HAS_AN_END = [
  'a2a_refusals', 'absences', 'agent_memory_calls', 'agent_memory_deletions', 'agent_memory_proposals', 'agent_memory_sent', 'alert_secrets', 'budget_days', 'budget_extras', 'budget_marks', 'budget_rests', 'budget_turns',
  'channel_offers', 'event_arrivals', 'event_messages', 'event_secrets', 'guard_calls', 'guard_day_finds', 'guard_days', 'guard_maps', 'kept_entries', 'kept_values', 'letters_in', 'letters_waiting', 'model_calls', 'model_levels', 'model_tests', 'model_versions', 'notices',
  'outside_computer_acts', 'outside_computers', 'outside_sessions', 'person_access', 'person_requests', 'proof_days', 'public_counts', 'public_visitors', 'rule_finds', 'rule_measures', 'run_files', 'run_question_costs',
  'run_questions', 'run_series', 'said_no', 'schedule_calls', 'schedule_starts', 'start_rounds', 'studio_agent_days', 'studio_days', 'things_done', 'translation_costs', 'trigger_events', 'troubles', 'usage_days', 'usage_runs', 'use_report_sends', 'webhook_calls', 'webhook_secrets', 'worker_calls',
]
const AREAS = ['finance', 'sales', 'gone']
/** Without this it has no end. */
const BY_TABLE: Record<string, (isFull: boolean) => Record<string, unknown>> = {
  triggers: () => ({ id: 'orders', kind: 'event' }), event_messages: () => ({ trigger_id: 'orders' }), person_requests: (isFull) => ({ state: 'over', number: isFull ? 1 : 2, changed_at: LONG_AGO }), said_no: (isFull) => ({ number: isFull ? 1 : 2 }),
}
const LONG_AGO = new Date('2016-01-01T10:00:00Z')
/** `finance` has every part, `sales` has none any more, and `gone` is there until somebody takes it out. */
const allOf = (text: string): string => `${text}  gone:\n    name: Gone\n    timeZone: Asia/Tokyo\n    roles:\n      administrator: { people: [owner@acme.test] }\n`.replace(/^( {4})timeZone: /gm, `$1features: [${AREA_FEATURES.join(', ')}]\n$1timeZone: `)

/** The tables of the library below the engine that know a run, with what a row needs beside it. */
const LIBRARY: ReadonlyArray<readonly [string, Record<string, string>]> = [
  ['workflow_status', { status: "'SUCCESS'", name: "'agent.run'" }], ['workflow_input', { inputs: "'a letter'" }], ['workflow_output', { output: "'an answer'" }],
  ['operation_outputs', { function_id: '1', output: "'what a step found'" }], ['streams', { key: "'k'", value: "'v'", '"offset"': '1' }], ['workflow_events', { key: "'k'", value: "'v'" }],
  ['workflow_events_history', { key: "'k'", value: "'v'", function_id: '1' }], ['external_objects', { object_key: 'run', store_id: "'s'", created_at: '1' }],
]

interface Column {
  table: string
  column: string
  type: string
  mayBeNull: boolean
}
const columnsOf = async (sql: SQL): Promise<Column[]> => [...(await sql`
  select table_name as "table", column_name as "column", data_type as "type", is_nullable = 'YES' as "mayBeNull" from information_schema.columns
  where table_schema = 'public' and is_generated = 'NEVER' and identity_generation is null order by 1, ordinal_position`)] as Column[]
function something(type: string, word: string): unknown {
  if (type === 'uuid') return crypto.randomUUID()
  if (type === 'bytea') return Buffer.from(word)
  if (type === 'boolean') return false
  if (type === 'date') return '2016-01-01'
  if (type.startsWith('timestamp')) return LONG_AGO
  if (type.startsWith('json')) return {}
  if (type === 'ARRAY' || type.endsWith('multirange')) return '{}'
  return ['integer', 'bigint', 'smallint', 'numeric', 'double precision', 'real'].includes(type) ? 1 : word
}
/** Each row stands alone: what it means makes no difference here. */
async function letRowsStandAlone(tx: SQL): Promise<void> {
  for (const { table, name } of await tx`select conrelid::regclass::text as "table", conname as name from pg_constraint where contype in ('f', 'c') and conparentid = 0 and conrelid <> 0`) await tx.unsafe(`alter table ${table} drop constraint if exists ${name}`)
}

describe('an area that the settings do not name any more', () => {
  let t: TestInstallation
  let sql: SQL
  beforeAll(async () => {
    t = await createInstallation(allOf, undefined, { off: 'as-written' })
    sql = t.owner
  }, 60_000)
  afterAll(() => t.drop())

  test('what goes after its days goes there too, and so it does where only the part was switched off', async () => {
    const first = await t.start()
    // each area has begun to count its use: without that there would be nothing to clean
    for (let i = 0; i < 100 && (await sql`select 1 from usage_areas`).length < AREAS.length; i++) await Bun.sleep(100)
    await first.stop()
    const columns = await columnsOf(sql)
    await sql.begin(async (tx) => {
      await letRowsStandAlone(tx)
      for (const table of ['triggers', ...HAS_AN_END]) {
        await tx.unsafe(`alter table ${table} disable trigger user`)
        for (const area of AREAS) for (const isFull of [true, false]) {
          const of = columns.filter((one) => one.table === table)
          const row = Object.fromEntries(of.map(({ column, type, mayBeNull }) => [column, column === 'area_id' ? area : !isFull && mayBeNull ? null : something(type, `${area} ${isFull}`)]))
          await tx`insert into ${tx(table)} ${tx({ ...row, ...BY_TABLE[table]?.(isFull) })} on conflict do nothing`
        }
        await tx.unsafe(`alter table ${table} enable trigger user`)
      }
    })
    const left = async (): Promise<Record<string, number[]>> => Object.fromEntries(await Promise.all(HAS_AN_END.map(async (table) => {
      const rows = (await sql`select area_id as area, count(*)::int as count from ${sql(table)} group by 1`) as { area: string; count: number }[]
      return [table, AREAS.map((area) => rows.find((row) => row.area === area)?.count ?? 0)]
    })))
    const before = await left()
    const unequal = (now: Record<string, number[]>): string[] => Object.entries(now).filter(([, counts]) => new Set(counts).size > 1).map(([table, counts]) => `${table}: ${counts.join(', ')}`)
    expect(unequal(before)).toEqual([])

    await t.start({}, t.settings((text) => text.replace(/^ {2}gone:[\s\S]*$/m, '').replace(/(^ {2}sales:\n {4}name: Sales\n {4})features: .*$/m, '$1features: []')))
    let now = before
    for (let i = 0; i < 60; i++) {
      now = await left()
      if (HAS_AN_END.every((table) => now[table]![0]! < before[table]![0]!) && unequal(now).length === 0) break
      await Bun.sleep(500)
    }
    expect(unequal(now)).toEqual([])
    // each of them did lose something, so the three are not equal because nobody came by
    expect(HAS_AN_END.filter((table) => now[table]![0] === before[table]![0])).toEqual([])
  }, 90_000)
})

describe('the command "areas"', () => {
  let t: TestInstallation
  beforeEach(async () => {
    t = await createInstallation()
  }, 30_000)
  afterEach(() => t.drop())

  /** Without sales. */
  const closed = (text: string): string => text.replace(/^ {2}sales:[\s\S]*$/m, '')
  async function command(change: (text: string) => string, ...args: string[]) {
    writeFileSync(join(t.folder, 'runtime.yaml'), change(SOUND))
    const [out, err]: string[][] = [[], []]
    return { code: await main(['areas', ...args, '--settings', join(t.folder, 'runtime.yaml')], { out: (line) => out!.push(line), err: (line) => err!.push(line) }, t.env), out: out!.join('\n'), err: err!.join('\n') }
  }
  const opened = async () => {
    const settings = t.settings()
    return openStore({ url: settings.database.url, objects: (await objectsForCommand(settings, t.env)).values, connections: 2 })
  }
  /** One run that is over in each area, its people, and the key of a system. */
  async function worked(): Promise<void> {
    const program = await t.start()
    for (const area of ['finance', 'sales']) {
      await recordedRun(program, { area })
      await program.runtime.store.objects.put(`${area}/files/one/0`, new Uint8Array([1]))
    }
    await addPerson(program, 'Otto', { sales: ['operator'] })
    await addPerson(program, 'Mona', { sales: ['approver'], finance: ['approver'] })
    // who had a role once: only in sales, and with a run in finance, which says who has started it. And somebody who has signed in and never had one
    for (const name of ['Lara', 'Rita', 'Nils']) await addPerson(program, name, {})
    await t.owner`update runs set started_by = (select id from people where name = 'Lara') where area_id = 'sales'`
    await t.owner`update runs set started_by = (select id from people where name = 'Rita') where area_id = 'finance'`
    // whose account the sign-in service has closed, and who has left the area that stays: only its record knows that
    await addPerson(program, 'Petra', { sales: ['operator'] })
    await t.owner`update people set deactivated_at = now(), closed_by_service = true where name = 'Petra'`
    await addPerson(program, 'Gerd', { finance: ['operator'] })
    const administrator = await addPerson(program, 'Anna', { finance: ['administrator'] })
    expect((await call(program, administrator, 'DELETE', `/api/v1/areas/finance/people/${await idOf('Gerd')}`, { reason: 'They work elsewhere now' })).status).toBe(204)
    await program.stop()
  }
  const idOf = async (name: string): Promise<string> => (await t.owner`select id from people where name = ${name}`)[0]!.id as string
  const runsIn = async (area: string): Promise<number> => (await t.owner`select count(*)::int as n from runs where area_id = ${area}`)[0]!.n as number

  test('says what would go and deletes it only then, and only where the area is closed', async () => {
    await worked()
    expect(await command((text) => text, 'delete', 'sales', '--sure')).toMatchObject({ code: 1, out: '', err: 'The settings name the area "sales". Take it out there first and start the Runtime, which closes it. Nothing was changed.' })
    expect(await command(closed, 'delete', 'sales', '--sure')).toMatchObject({ code: 1, err: expect.stringContaining('is not closed yet') })
    expect(await command(closed, 'delete', 'sale', '--sure')).toMatchObject({ code: 1, err: 'There is no area "sale". Nothing was changed.' })
    await (await t.start({}, t.settings(closed))).stop()
    expect(await command(closed, 'list')).toMatchObject({ code: 0, out: expect.stringMatching(/^finance: open\.\nsales: closed since \d{4}-\d\d-\d\d\. It holds 1 run, 3 people with a role\.\nWhat has an end/) })
    expect(await command(closed, 'delete', 'sales')).toMatchObject({ code: 0, out: expect.stringContaining('Nothing was changed. To delete all of it for good') })
    expect(await runsIn('sales')).toBe(1)

    const done = await command(closed, 'delete', 'sales', '--sure', '--by', 'Olga')
    expect(done).toMatchObject({ code: 0, err: '' })
    expect(done.out).toContain('and every file of "sales", and 4 people whom no other area knows. Its name is not given again.')
    expect([await runsIn('sales'), await runsIn('finance')]).toEqual([0, 1])
    expect(existsSync(join(t.folder, 'objects/sales'))).toBe(false)
    expect(existsSync(join(t.folder, 'objects/finance/files/one/0'))).toBe(true)
    expect((await t.owner`select name from people where name in ('Otto', 'Mona', 'Lara', 'Rita', 'Nils', 'Petra', 'Gerd') order by name`).map(({ name }: { name: string }) => name)).toEqual(['Gerd', 'Mona', 'Rita'])
    expect(await command(closed, 'list')).toMatchObject({ out: expect.stringMatching(/^finance: open\.\nsales: deleted on \d{4}-\d\d-\d\d by Olga\.$/) })
    expect(await command(closed, 'delete', 'sales', '--sure')).toMatchObject({ code: 0, out: expect.stringContaining('Nothing is left to do.') })

    // the others go on, and nobody gets the name a second time
    await (await t.start({}, t.settings(closed))).stop()
    expect(await settingsError(t.start())).toMatch(/areas\.sales: was deleted on \d{4}-\d\d-\d\d by Olga\. .* take another one/)
  }, 120_000)

  test('takes the login of the owner from its input, as in a cluster, where the settings have none', async () => {
    await worked()
    await (await t.start({}, t.settings(closed))).stop()
    const file = join(t.folder, 'runtime.yaml')
    writeFileSync(file, closed(SOUND).replace(/^ *ownerUrl: .*\n/m, ''))
    const run = async (input: string) => {
      const program = Bun.spawn([process.execPath, join(import.meta.dir, '../main.ts'), 'areas', 'delete', 'sales', '--sure', '--by', 'Olga', '--settings', file, ...(input === '' ? [] : ['--owner-on-input'])], { env: { ...process.env, ...t.env }, stdin: new Blob([input]), stdout: 'pipe', stderr: 'pipe' })
      const [out, err, code] = await Promise.all([new Response(program.stdout).text(), new Response(program.stderr).text(), program.exited])
      return { code, out, err }
    }
    expect(await run('')).toMatchObject({ code: 2, err: expect.stringContaining('only the owner of the database can delete a record before its time') })
    // the login of the program is no such login
    expect(await run(`${t.env.DB_URL}\n`)).toMatchObject({ code: 1, err: 'This is not the login of the owner of the tables. Nothing was changed.\n' })
    expect(await runsIn('sales')).toBe(1)
    const done = await run(`${t.env.DB_OWNER_URL}\n`)
    expect(done).toMatchObject({ code: 0, err: '' })
    expect(done.out).not.toContain(t.env.DB_OWNER_URL!)
    expect([await runsIn('sales'), await runsIn('finance')]).toEqual([0, 1])
  }, 120_000)

  test('leaves no row of the area in any table, and every row of another one', async () => {
    await (await t.start()).stop()
    const columns = await columnsOf(t.owner)
    const tables = [...new Set(columns.filter(({ column, table }) => column === 'area_id').map(({ table }) => table))]
    await t.owner.begin(async (tx) => {
      await letRowsStandAlone(tx)
      for (const table of tables) {
        await tx.unsafe(`alter table ${table} disable trigger user`)
        for (const area of ['finance', 'sales']) {
          const row = Object.fromEntries(columns.filter((one) => one.table === table).map(({ column, type }) => [column, column === 'area_id' ? area : something(type, `${area} 1`)]))
          await tx`insert into ${tx(table)} ${tx(row)} on conflict do nothing`
        }
        await tx.unsafe(`alter table ${table} enable trigger user`)
      }
      await tx`insert into agent_engine.cancels (run_id, reason) values ('sales 1', 'made up'), ('finance 1', 'made up')`
      // the library below the engine: a run, what it was given, and what a step has found
      for (const [table, more] of LIBRARY) await tx.unsafe(`insert into agent_engine_dbos.${table} (workflow_uuid${Object.keys(more).map((name) => `, ${name}`).join('')}) select run${Object.values(more).map((value) => `, ${value}`).join('')} from unnest(array['sales 1', 'finance 1']) run`)
      await tx`update areas set closed_at = now() where id = 'sales'`
      await tx`update channels set gone_at = null`
    })
    const counts = async (area: string): Promise<string[]> => (await Promise.all(tables.map(async (table) => ((await t.owner`select 1 from ${t.owner(table)} where area_id = ${area} limit 1`).length > 0 ? [table] : [])))).flat()
    const [sales, finance] = [await counts('sales'), await counts('finance')]
    expect(sales).toEqual(finance)
    expect(sales.length).toBeGreaterThan(280)

    const store = await opened()
    const forgotten: string[] = []
    const options = { by: 'Olga', at: new Date(), deleteFiles: async () => {}, forgetRuns: async (runs: string[]) => void forgotten.push(...runs) }
    try {
      expect((await store.asAdministrator((tx) => heldByArea(tx, 'sales'), 'test'))).toMatchObject({ runs: 1, openRuns: 0, holds: 0, outside: [{ kind: 'bot' }, { kind: 'graph' }, { kind: 'index' }, { kind: 'memory' }] })
      // the login of the owner of another database finds no such word there
      expect(await deleteAreaRows(t.env.DB_OWNER_URL!, 'sales', { ...options, word: 'another' })).toEqual({ kind: 'another_database' })
      expect(await store.asAdministrator((tx) => noteDeletionOf(tx, 'finance', 'this'), 'test')).toBe(false)
      expect(await store.asAdministrator((tx) => noteDeletionOf(tx, 'sales', 'this'), 'test')).toBe(true)
      // the login of the program is not the one of the owner
      expect(await deleteAreaRows(t.env.DB_URL!, 'sales', { ...options, word: 'this' })).toEqual({ kind: 'not_the_owner' })
      await t.owner`update legal_holds set ended_at = null where area_id = 'sales'`
      expect(await deleteAreaRows(t.env.DB_OWNER_URL!, 'sales', { ...options, word: 'this' })).toEqual({ kind: 'held', openRuns: 0, holds: 1 })
      await t.owner`update legal_holds set ended_at = now() where area_id = 'sales'`
      expect(await counts('sales')).toEqual(sales)

      expect(await deleteAreaRows(t.env.DB_OWNER_URL!, 'sales', { ...options, word: 'this' })).toMatchObject({ kind: 'deleted' })
      expect(await counts('sales')).toEqual([])
      expect(await counts('finance')).toEqual(finance)
      expect(forgotten).toEqual(['sales 1'])
      expect((await t.owner`select run_id from agent_engine.cancels`).map((row: { run_id: string }) => row.run_id)).toEqual(['finance 1'])
      for (const [table] of LIBRARY) expect([table, ...(await t.owner.unsafe(`select workflow_uuid as run from agent_engine_dbos.${table}`)).map(({ run }: { run: string }) => run)]).toEqual([table, 'finance 1'])
      // and none that nobody has thought of: a new version of the library can bring one
      expect((await t.owner`select distinct table_name as name from information_schema.columns where table_schema = 'agent_engine_dbos' and column_name = 'workflow_uuid' order by 1`).map(({ name }: { name: string }) => name))
        .toEqual([...LIBRARY.map(([table]) => table)].sort())
      expect(await store.asAdministrator(listDeletedAreas, 'test')).toEqual([{ id: 'sales', by: 'Olga', at: expect.any(Date) }])
      expect(await deleteAreaRows(t.env.DB_OWNER_URL!, 'sales', { ...options, word: 'this' })).toEqual({ kind: 'deleted_before' })
    } finally {
      await store.close()
    }
  }, 120_000)

  test('the keys of a closed area go after a month, and those of the others stay', async () => {
    await (await t.start()).stop()
    const columns = await columnsOf(t.owner)
    const KEYS = ['alert_secrets', 'area_access', 'channel_secrets', 'event_secrets', 'person_access', 'secrets', 'webhook_secrets']
    await t.owner.begin(async (tx) => {
      await letRowsStandAlone(tx)
      for (const table of KEYS) for (const area of ['finance', 'sales']) {
        const row = Object.fromEntries(columns.filter((one) => one.table === table).map(({ column, type }) => [column, column === 'area_id' ? area : column === 'state' ? 'ready' : something(type, area)]))
        await tx`insert into ${tx(table)} ${tx(row)}`
      }
      await tx`update areas set closed_at = now() - interval '29 days' where id = 'sales'`
    })
    const left = async (area: string): Promise<string[]> => (await Promise.all(KEYS.map(async (table) => ((await t.owner`select 1 from ${t.owner(table)} where area_id = ${area} and ciphertext is not null`).length > 0 ? [table] : [])))).flat()
    const store = await opened()
    const at = new Date()
    const end = (days: number) => store.asAdministrator((tx) => endKeysOfClosed(tx, { before: new Date(at.getTime() - days * 86_400_000), at }), 'test')
    try {
      expect(await end(30)).toEqual(new Map())
      expect(await left('sales')).toEqual(KEYS)
      expect(await end(28)).toEqual(new Map([['sales', KEYS.length]]))
      expect([await left('sales'), await left('finance')]).toEqual([[], KEYS])
    } finally {
      await store.close()
    }
  }, 60_000)

  test('a command that does not say clearly what it wants does nothing', () => {
    for (const wrong of [[], ['delete'], ['delete', 'a', 'b'], ['delete', '--sure'], ['list', 'a'], ['delete', 'a', '--by', ''], ['delete', 'a', '--owner-on-input'], ['forget', 'a'], ['delete', 'a', '--yes']]) expect([wrong, readAreasCommand(wrong)]).toEqual([wrong, null])
    expect(readAreasCommand(['delete', 'sales', '--sure', '--by', 'Olga', '--owner-on-input'])).toEqual({ what: 'delete', area: 'sales', isSure: true, by: 'Olga', ownerOnInput: true })
  })
})
