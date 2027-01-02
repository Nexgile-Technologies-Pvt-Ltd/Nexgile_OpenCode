/**
 * ACR-3 (#2458), ACR-8 (#2463): questions made by chance over the customers of a system that is no database, the invoices of a PostgreSQL and the tickets of a third source. Salesforce, SAP,
 * ServiceNow and Dynamics are the made-up ones of this repository, with the same company in tables and fields that have their names.
 */
import { afterAll, beforeAll } from 'bun:test'
import { DATA_APPS, type DataApp } from '@nexgile/platform-client'
import { type FakeApps, startFakeApps } from '../../../../../../infra/dev/fake-apps.ts'
import { type FakeBusiness, startFakeBusiness } from '../../../../../../infra/dev/fake-business.ts'
import { behindDoors, CONNECTIONS } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/connections.ts'
import * as dynamics from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/dynamics-world.ts'
import type { MadeUpTable } from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/made-up-app.ts'
import * as salesforce from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/salesforce-world.ts'
import * as serviceNow from '../../../../../../packages/agent-runtime/src/connectors/sql/apps/__tests__/servicenow-world.ts'
import { bodyOf } from '../../../data-connections/__tests__/systems-tests.ts'
import { chanceTests, type ChanceShop, postgresShop } from './by-chance.ts'
import { numberTests } from './numbers-by-chance.ts'

const QUESTIONS = Number(process.env.TEST_CHANCE_QUESTIONS ?? 40)
let [apps, business] = [null as unknown as FakeApps, null as unknown as FakeBusiness]
beforeAll(async () => { [apps, business] = await Promise.all([startFakeApps({ port: 0 }), startFakeBusiness({ port: 0 })]) })
afterAll(async () => { await apps?.stop(); await business?.stop() })

/** Where the fields of the CRM and of the support of `world.ts` stand in the tables that the four made-up systems have a place for. */
const TABLES: Readonly<Record<string, { name: 'Account' | 'Opportunity'; fields: Readonly<Record<string, string>> }>> = {
  account: { name: 'Account', fields: { id: 'Id', number: 'City', name: 'Name', region: 'Region__c', rating: 'Seats', goal: 'Revenue', is_active: 'IsActive', since: 'CloseDate', changed: 'CreatedDate', merged_into: 'Moved', entered: 'Entered' } },
  contact: { name: 'Opportunity', fields: { id: 'Id', account_id: 'AccountId', surname: 'Name', age: 'Seats' } },
  client: { name: 'Account', fields: { id: 'Seats', language: 'Name', score: 'Revenue' } },
  ticket: { name: 'Opportunity', fields: { id: 'Seats', client_no: 'City', opened: 'CreatedDate', state: 'StageName', severity: 'Level', minutes: 'Amount', company: 'Notes', invoice_no: 'Invoice', surname: 'Name' } },
}
const isOwnId = (id: string, field: string): boolean => TABLES[id]!.fields[field] === 'Id'
const IDS: Readonly<Record<DataApp, (table: 'Account' | 'Opportunity', at: number) => string>> = { salesforce: salesforce.idOf, dynamics: dynamics.idOf, servicenow: serviceNow.idOf, sap: (table, at) => `${table[0]}${at}` }

function appShop(system: DataApp, zone = 'Europe/Berlin'): ChanceShop {
  // the fields of its own that the company has added to an account of Salesforce
  const ADDED: Readonly<Record<string, string>> = system === 'salesforce' ? { since: 'Since__c', merged_into: 'Moved__c', entered: 'Entered__c' } : {}
  const nameOf = (id: string, field: string): string => ADDED[field] ?? TABLES[id]!.fields[field]!
  const tables: MadeUpTable[] = []
  const way = CONNECTIONS[system]
  let made: Awaited<ReturnType<typeof way>> | null = null
  let stop: (() => Promise<void>) | null = null
  let schema = ''
  /** Each system gives its records a number of its own. */
  const ids = new Map<string, string>()
  const idOf = (given: string): string => {
    if (!ids.has(given)) ids.set(given, IDS[system]('Account', ids.size))
    return ids.get(given)!
  }
  return {
    ignoresCase: system !== 'sap',
    held: (id, fields, rows) => rows.map((row, place) => Object.entries(fields).map(([name, field], at) => {
      const [value, { type, format }] = [row[at] ?? null, field as { type: string; format?: string }]
      if (isOwnId(id, name)) return id === 'account' ? idOf(value!) : IDS[system]('Opportunity', place)
      if (name === 'account_id') return value === null ? null : idOf(value)
      // a box that somebody ticks is never without a value, and the older services of SAP have no word for a number that is not there
      if (value === null && type === 'boolean' && (system === 'salesforce' || system === 'sap')) return 'false'
      return value === null && system === 'sap' && (type === 'integer' || format === 'decimal') ? '0' : value
    })),
    make: (id, fields, rows) => {
      const { name } = TABLES[id]!
      const typeOf = (field: string): MadeUpTable['fields'][number] => {
        const { type, format } = fields[field] as { type: string; format?: string }
        const own = { name: nameOf(id, field), about: null }
        if (isOwnId(id, field)) return { ...own, type: 'text', said: 'text', keepsCase: true }
        if (field === 'account_id') return { ...own, type: 'text', said: 'text', keepsCase: true, to: [{ table: 'Account', field: 'Id' }] }
        if (type === 'integer') return { ...own, type: 'whole', said: 'whole' }
        if (type === 'boolean') return { ...own, type: 'yes_no', said: 'yes_no' }
        return format === 'decimal' ? { ...own, type: 'decimal', said: 'decimal', digits: [18, 2] } : format === 'date' ? { ...own, type: 'day', said: 'day' } : format === 'date-time' ? { ...own, type: 'moment', said: 'moment' } : { ...own, type: 'text', said: 'text' }
      }
      const columns = Object.keys(fields).map(typeOf)
      const all = rows.map((row) => row.map((value, at) => (columns[at]!.type === 'moment' && value !== null ? `${value.replace(' ', 'T')}Z` : value)))
      const isWhole = columns.some((column) => column.name === 'Id')
      const own: MadeUpTable['fields'][number] = { name: 'Id', about: null, type: 'text', said: 'text', keepsCase: true }
      // a number of the company does not stand for the one that the system gives each of its records
      tables.push({ schema: 'main', name, about: null, key: ['Id'], fields: isWhole ? columns : [own, ...columns], rows: isWhole ? all : all.map((row, at) => [IDS[system](name, at), ...row]) })
      return Promise.resolve()
    },
    lies: (id, field) => (field === undefined ? `${schema}.${made!.names[TABLES[id]!.name] ?? TABLES[id]!.name}` : made!.names[nameOf(id, field)] ?? nameOf(id, field)),
    column: (id, field) => made!.names[nameOf(id, field)] ?? nameOf(id, field),
    async connect(a, name) {
      made = await way({ apps, business }, { time_zone: zone }, tables)
      const { settings, stop: close } = behindDoors(made)
      stop = close
      const { x } = a
      const { connection: { id } } = await x.call(x.P.admin, 'POST', x.at(), bodyOf({ settings, password: made.password }, name), 201)
      await x.work()
      if ((await x.get(id)).state === 'confirm') { await x.change(id, { confirmsReading: true }); await x.work() }
      schema = (await x.call(x.P.admin, 'GET', `${x.at(id)}/tables?limit=100`, undefined, 200)).items[0].schema
      return x.change(id, { seen: { schemas: [schema], tables: [] } })
    },
    close: async () => { await stop?.() },
  }
}

/** The customers in the one, the tickets in the other, and the invoices in a PostgreSQL. */
const BOTH: ReadonlyArray<readonly [crm: DataApp, support: DataApp]> = [['salesforce', 'servicenow'], ['servicenow', 'dynamics'], ['dynamics', 'sap']]
for (const [crm, support] of BOTH) chanceTests(`${crm}, ${support} and a PostgreSQL`, async () => ({ crm: appShop(crm), support: appShop(support, 'America/New_York'), close: async () => undefined }), QUESTIONS)
for (const system of DATA_APPS) {
  const beside = async () => ({ crm: appShop(system), support: await postgresShop(), close: async () => undefined })
  chanceTests(`${system} and two PostgreSQL`, beside, QUESTIONS)
  chanceTests(`${system} and two PostgreSQL, for somebody who gets only some rows of each`, beside, QUESTIONS, { seesSome: true, hides: true })
  // an amount has two digits there, and a rate more
  numberTests(`${system} and two PostgreSQL`, beside, Math.ceil(QUESTIONS / 2), { ratesAt: 'desk', ignoresCase: system !== 'sap' })
}
