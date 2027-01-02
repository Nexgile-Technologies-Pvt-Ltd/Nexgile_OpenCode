/**
 * The four systems over the connector with which agents read: with the settings of a company, the sign-in of each system and the closed process, as a Runtime has them. What each of them
 * answers in all its corners is tested beside its reader.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type FakeApps, startFakeApps } from '../../../../../../../infra/dev/fake-apps.ts'
import { type FakeBusiness, startFakeBusiness } from '../../../../../../../infra/dev/fake-business.ts'
import { writtenType } from '@nexgile/agent-ontology/from-sql'
import { ObjectSchema } from '@nexgile/agent-spec/schema'
import type { JsonObject, ToolOutcome } from '../../../../contracts/index.ts'
import { askableFor, askedOperation, type Asks } from '../../../../gateway/asked.ts'
import { CallFailure } from '../../../failure.ts'
import type { DayBook, DayCall, DayShare, DayUse } from '../../../http/day.ts'
import { createSqlConnector, type SqlConnector, settingsProblem } from '../../index.ts'
import { APP_SYSTEMS, type AppSystem, servicesIn, SqlSettingsSchema } from '../../settings.ts'
import { NOW, shownRows, whole } from './compare.ts'
import { type AppConnection, behindDoors, CONNECTIONS } from './connections.ts'
import { asked } from './duck.ts'
import { inWordsOf } from './random-questions.ts'

const ZONE = 'Europe/Berlin'
let [apps, business] = [null as unknown as FakeApps, null as unknown as FakeBusiness]
beforeAll(async () => void ([apps, business] = await Promise.all([startFakeApps({ port: 0, now: () => NOW }), startFakeBusiness({ port: 0, now: () => NOW })])))
afterAll(() => Promise.all([apps.stop(), business.stop()]))

const TITLES: Readonly<Record<AppSystem, string>> = { salesforce: 'Salesforce', sap: 'SAP', servicenow: 'ServiceNow', dynamics: 'Dynamics 365' }
const over = ({ settings, password, fetch }: AppConnection): SqlConnector => createSqlConnector({ connectionOf: () => Promise.resolve({ settings, password }), now: () => NOW, fetch })
const read = (connector: SqlConnector, operation: JsonObject, input: JsonObject = {}): Promise<ToolOutcome> =>
  connector.read({ areaId: 'sales', connection: 'crm', operation, input, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000 })
const rowsOf = (outcome: ToolOutcome): JsonObject[] => { if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome)); return outcome.output as JsonObject[] }

describe.each(APP_SYSTEMS.map((system) => [system] as const))('%s', (system) => {
  let [connection, connector] = [null as unknown as AppConnection, null as unknown as SqlConnector]
  const said = (sql: string): string => inWordsOf(sql, connection.names)
  beforeAll(async () => {
    connection = await CONNECTIONS[system]({ apps, business }, { time_zone: ZONE })
    connector = over(connection)
  })
  afterAll(() => connector.close())

  test('the test of the connection says yes to each question it can answer, and nobody tried to write', async () => {
    // SAP tells nobody what an account may change, and then the test does not say that it has seen it
    const isSaid = system !== 'sap'
    const result = await connector.test({ areaId: 'sales', connection: 'crm' })
    expect(result.steps.map(({ question, state }) => [question, state])).toEqual([['reached', 'yes'], ['certificate', 'yes'], ['sign_in', 'yes'], ['can_read', 'yes'], ['no_write', isSaid ? 'yes' : 'not_tested']])
    expect([result.ok, result.warnings]).toEqual([true, isSaid ? [] : [expect.stringContaining('SAP does not tell over OData what an account may change.')]])
    expect(result.steps.at(-1)!.message).toBe(isSaid ? `${TITLES[system]} says that the account has no right to change anything.` : 'SAP does not say whether the account may change something. Nothing of this connection can send a change.')
    expect(connection.seen.filter((one) => !one.startsWith('GET ') && !/token/.test(one))).toEqual([])
  })

  test('behind a machine of its own, without encryption, it is the same system', async () => {
    const { settings, doors, stop } = behindDoors(connection)
    const plain = createSqlConnector({ connectionOf: () => Promise.resolve({ settings, password: connection.password }) })
    try {
      const { ok, steps } = await plain.test({ areaId: 'sales', connection: 'crm' })
      expect([ok, steps.map(({ state }) => state)]).toEqual([true, ['yes', 'not_tested', 'yes', 'yes', system === 'sap' ? 'not_tested' : 'yes']])
      expect(doors.flatMap(({ seen }) => seen).filter((one) => !one.startsWith('GET ') && !/token/.test(one))).toEqual([])
    } finally {
      plain.close()
      await stop()
    }
  })

  test('a read of a package and a question with a value have the answer of a database with the same records', async () => {
    const { tables, ignoresCase, digits } = connection
    const all = await whole(tables, ZONE, ignoresCase, digits)
    for (const sql of [
      "select StageName as stage, count(*) as n, sum(Amount) as worth from Opportunity where CreatedDate >= TIMESTAMPTZ '2026-06-01 00:00:00+02' group by StageName",
      'select a.Region__c as region, sum(d.Amount) as worth from Opportunity d join Account a on a.Id = d.AccountId group by a.Region__c',
    ]) {
      const expected = await asked(all, sql)
      const rows = rowsOf(await read(connector, { query: said(sql), limit: 500 })).map((row) => Object.values(row).map((value) => (value === null ? null : String(value))))
      expect(shownRows(rows, ignoresCase, false)).toEqual(shownRows(expected.rows, ignoresCase, false))
    }
    const [name] = [connection.names.Region__c ?? 'Region__c']
    const first = rowsOf(await read(connector, { table: said('Account'), columns: { id: said('Id'), place: name }, where: [{ column: name, is: 'equals', value: 'Ulm' }], limit: 100 }))
    expect(first.length).toBe(Number((await asked(all, "select count(*) from Account where Region__c = 'Ulm'")).rows[0]![0]))
  })

  test('a question in plain language, with the rows that this person may see and a number that is divided', async () => {
    const { tables, ignoresCase, digits, names } = connection
    const all = await whole(tables, ZONE, ignoresCase, digits)
    const column = (name: string): string => names[name] ?? name
    const deals = ObjectSchema.parse({
      id: 'deals', title: 'Deals', description: 'What is sold.', table: said('Opportunity'), key: ['id'],
      fields: {
        id: { type: 'string', title: 'Number', column: column('Id'), agents_may: ['show'] },
        stage: { type: 'string', title: 'Stage', column: column('StageName'), agents_may: ['show', 'group'] },
        amount: { type: 'string', format: 'decimal', title: 'Amount', column: column('Amount'), agents_may: ['show', 'add_up'] },
        closes: { type: 'string', format: 'date', title: 'Closes', column: column('CloseDate'), agents_may: ['show', 'group'] },
      },
      questions: { connection: 'crm', time_zone: ZONE, rows: [{ who: 'role:member', where: 'stage != "Lost"' }] },
      state: 'approved', source: { kind: 'database', ref: 'crm', place: said('Opportunity') }, owner: 'role:member', valid: { from: '2026-01-01', until: null },
    })
    const asks: Asks = { map: { objects: { deals }, links: {}, numbers: {}, examples: {} }, ids: ['deals'], limit: 100, given: null, others: {}, entries: [] }
    const text = "select stage, count(*), sum(amount), sum(amount) / count(*) from deals where closes >= date '2026-02-01' group by stage order by 1"
    const made = askedOperation(asks, askableFor(asks, new Set(), ['member'], '2026-12-31'), { true: text, shown: text }, { id: 'u-1', email: 'mia@acme.test', roles: ['member'] }, () => '2026-12-31')
    if (!made.ok) throw new Error(made.message)
    const outcome = await read(connector, made.operation as unknown as JsonObject)
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    const { rows } = outcome.output as unknown as { rows: Array<Array<string | number | null>> }
    const expected = await asked(all, "select StageName, count(*), sum(Amount) from Opportunity where CloseDate >= DATE '2026-02-01' and (StageName is null or StageName <> 'Lost') group by 1 order by 1")
    expect(rows.length).toBe(expected.rows.length)
    // of "Won" and "WON" nobody has said which one stands for both
    const shown = (all: ReadonlyArray<ReadonlyArray<string | number | null>>) => all.map(([stage, n, worth]) => [ignoresCase ? String(stage).toLowerCase() : stage, Number(n), worth === null ? null : Number(worth)])
    expect(shown(rows)).toEqual(shown(expected.rows))
    for (const [, n, worth, each] of rows) if (worth !== null) expect(Number(each)).toBeCloseTo(Number(worth) / Number(n), 3)
    // which one it was stands beside the answer, and it was counted
    expect(outcome.asked).toMatchObject({ system })
    expect(outcome.used!.calls).toBeGreaterThan(0)
  })

  test('the catalogue has the tables with their fields and keys, for a few calls', async () => {
    const before = connection.seen.length
    const { tables, hasKeys } = await connector.contents('sales', 'crm', AbortSignal.timeout(20_000))
    const calls = connection.seen.length - before
    const deals = tables.find(({ name }) => name === said('Opportunity'))!
    const account = said('Account')
    expect(hasKeys).toBe(true)
    expect(deals.columns.map(({ name }) => name)).toEqual(expect.arrayContaining(['StageName', 'Amount', 'CloseDate'].map((name) => connection.names[name] ?? name)))
    expect(deals.references.map(({ to }) => to.name)).toContain(account)
    // Salesforce alone has to be asked about each object
    expect(calls).toBeLessThanOrEqual(system === 'salesforce' ? tables.length + 5 : 12)
    const { reader, rows, title, zone } = await connector.catalogue('sales', 'crm')
    expect([title, zone, reader.engine]).toEqual([TITLES[system], ZONE, system])
    const found = await reader.describe([{ schema: deals.schema, name: deals.name }, { schema: deals.schema, name: 'NoSuchThing' }])
    expect(found.tables).toHaveLength(1)
    expect(found.notRead).toEqual([expect.objectContaining({ why: 'gone' })])
    const fill = await rows.fill({ table: found.tables[0]!, columns: [connection.names.Amount ?? 'Amount'], times: [], today: '2026-12-31' } as never)
    expect(fill.ok).toBe(true)
  })

  test('the word for the type of each field says what it holds, also to whoever has only the word', async () => {
    const { tables } = await connector.contents('sales', 'crm', AbortSignal.timeout(20_000))
    const { reader } = await connector.catalogue('sales', 'crm')
    const all = (await reader.describe(tables.map(({ schema, name }) => ({ schema, name })))).tables.flatMap(({ name, columns }) => columns.map((column) => ({ ...column, table: name })))
    const other = all.filter(({ type, kind }) => { const written = writtenType(type, system).kind; return written !== kind && !(kind === 'decimal' && written === 'integer') })
    expect(other.map(({ table, name, type, kind }) => `${table}.${name}: ${type} is ${kind}`)).toEqual([])
    expect(new Set(all.map(({ kind }) => kind)).size).toBeGreaterThanOrEqual(5)
  })

  test('each call is counted before it leaves, for the run that asks, and with none left nothing is asked and the run waits', async () => {
    const begun: Array<DayCall & DayShare> = []
    const heard: DayUse[] = []
    let left = Number.POSITIVE_INFINITY
    const days: DayBook = {
      begin(call, share) {
        if (!call.isNeeded && left-- <= 0) return Promise.reject(new CallFailure('not_sent', 'day_used_up', 'the system "crm" was not called: none is left.'))
        begun.push({ ...call, ...share })
        return Promise.resolve()
      },
      said: (_, use) => void heard.push(use),
    }
    const settings = { ...connection.settings, per_day: 500 }
    const counted = createSqlConnector({ connectionOf: () => Promise.resolve({ settings, password: connection.password }), now: () => NOW, fetch: connection.fetch, days })
    const ask = (runId: string) => counted.read({ areaId: 'sales', connection: 'crm', operation: { query: said('select Name from Account'), limit: 500 }, input: {}, outputSchema: null, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000, from: { runId, agentId: null, requestKey: 'k' } } as never)
    const gone = () => connection.seen.filter((one) => !/token/.test(one)).length
    try {
      const before = gone()
      expect((await Promise.all([ask('run-1'), ask('run-2')])).map(({ kind }) => kind)).toEqual(['done', 'done'])
      expect(begun.length).toBe(gone() - before)
      expect(new Set(begun.map(({ runId }) => runId))).toEqual(new Set(['run-1', 'run-2']))
      expect(new Set(begun.map(({ runId: _, ...one }) => JSON.stringify(one)))).toEqual(new Set([JSON.stringify({ areaId: 'sales', connection: 'crm', isNeeded: false, perDay: 500, keptForOthers: system === 'salesforce' ? 10 : null })]))
      expect(heard.length).toBe(system === 'salesforce' ? begun.length : 0)
      for (const { used, all } of heard) expect([used > 0, all > used]).toEqual([true, true])

      left = 0
      const at = gone()
      expect(await ask('run-3')).toMatchObject({ kind: 'not_sent', code: 'day_used_up', message: 'The system "crm" was not called: none is left.' })
      expect(gone()).toBe(at)
      // what a person tries with a button always goes, and a test that the Runtime makes by itself does not
      begun.length = 0
      expect((await counted.test({ areaId: 'sales', connection: 'crm' })).ok).toBe(true)
      expect(new Set(begun.map(({ runId, isNeeded }) => `${runId} ${isNeeded}`))).toEqual(new Set(['null true']))
      expect((await counted.test({ areaId: 'sales', connection: 'crm', byItself: true })).ok).toBe(false)
    } finally {
      counted.close()
    }
  })
})

test('which of their times have a zone', () => {
  const zones = (system: AppSystem, ...types: string[]) => types.map((type) => writtenType(type, system).hasZone)
  expect(zones('salesforce', 'datetime')).toEqual([true])
  expect(zones('sap', 'DateTimeOffset', 'DateTime')).toEqual([true, false])
  expect(zones('servicenow', 'glide_date_time', 'due_date')).toEqual([true, true])
  expect(zones('dynamics', 'DateTime(UserLocal)', 'DateTime', 'DateTime(TimeZoneIndependent)', 'DateTime(DateOnly)')).toEqual([true, true, false, undefined])
})

test('the settings of the four systems, and what is no address of theirs', () => {
  const wrong = (settings: JsonObject): string | null => settingsProblem(settings)
  const salesforce = { system: 'salesforce', host: 'acme.my.salesforce.com', client_id: 'key' }
  const sap = { system: 'sap', host: 'sap.example.com', services: '/sap/opu/odata/sap/API_SALES_ORDER_SRV\n/sap/opu/odata/sap/API_BUSINESS_PARTNER', user: 'READER' }
  const dynamics = { system: 'dynamics', host: 'acme.crm4.dynamics.com', tenant: 'acme.example', client_id: 'id' }
  for (const settings of [salesforce, sap, dynamics, { system: 'servicenow', host: 'acme.service-now.com', user: 'reader' }, { system: 'servicenow', host: 'acme.service-now.com', sign_in: 'oauth', client_id: 'id' }, { ...dynamics, sign_in: 'certificate' }, { ...sap, user: undefined, sign_in: 'oauth', token_url: 'https://sap.example.com/sap/bc/sec/oauth2/token', client_id: 'A' }]) expect(wrong(JSON.parse(JSON.stringify(settings)) as JsonObject)).toBeNull()
  expect(servicesIn(sap.services)).toHaveLength(2)
  expect(servicesIn('/a/b, /a/b')).toEqual(['/a/b'])
  for (const settings of [
    { ...salesforce, host: 'https://acme.my.salesforce.com' }, { ...salesforce, sign_in: 'password' }, { system: 'salesforce', host: 'acme.my.salesforce.com' }, { ...salesforce, most_calls: 21 }, { ...salesforce, per_day: 0 }, { ...salesforce, kept_for_others: 91 }, { ...sap, kept_for_others: 10 },
    { ...sap, services: 'https://evil.example.test/x' }, { ...sap, services: '' }, { ...sap, client: '10' }, { ...sap, user: undefined }, { ...sap, services: Array.from({ length: 21 }, (_, at) => `/sap/opu/odata/sap/S${at}`).join('\n') },
    { ...dynamics, tenant: '../x' }, { ...dynamics, user: 'x' }, { system: 'servicenow', host: 'acme.service-now.com' },
  ]) expect([settings, wrong(JSON.parse(JSON.stringify(settings)) as JsonObject)]).toEqual([settings, expect.any(String)])
  expect(SqlSettingsSchema.parse(salesforce)).not.toHaveProperty('sign_in')
})
