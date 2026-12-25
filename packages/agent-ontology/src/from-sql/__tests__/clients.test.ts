/**
 * A database for several clients: nearly every key is the client and a number, `(client_id, project_id)`. What such a key declares about
 * `project_id` alone counts as much as a key of one column (#1543).
 */
import { describe, expect, test } from 'bun:test'
import { EMPTY_MAP } from '../../entry/index.ts'
import { draftFromDatabase, placeDrafts } from '../index.ts'
import { memoryDatabase, rows, table, type MadeTable } from './memory-database.ts'

/** The links that nobody declared, as `table.columns → table.columns`. */
async function guessed(tables: MadeTable[], chosen = tables): Promise<string[]> {
  const reader = memoryDatabase(tables)
  const drafts = await draftFromDatabase({ reader, tables: chosen.map(({ schema, name }) => ({ schema, name })) })
  // what is found is also a map that can be written
  await placeDrafts(EMPTY_MAP, reader, drafts, { kind: 'program', name: 'from-sql' }, '2026-12-25T00:00:00Z')
  return drafts.links.filter(({ how }) => how !== 'key').map(({ from, to }) => `${from.name}.${from.columns.join('+')} → ${to.name}.${to.columns.join('+')}`).sort()
}
const points = (columns: string, to: string, toColumns: string) => ({ name: `${columns} to ${to}`, columns: columns.split('+'), to: { schema: 's', name: to }, toColumns: toColumns.split('+') })

const clients = table('s.clients', { id: 'uuid' }, { primaryKey: ['id'] })
const OF_CLIENT = { primaryKey: ['id'], uniqueKeys: [['client_id', 'id']] }
const toClient = points('client_id', 'clients', 'id')
/** Two products in one database, and each has its projects. */
const appProjects = table('s.app_projects', { id: 'uuid', client_id: 'uuid' }, { ...OF_CLIENT, foreignKeys: [toClient] })
const labProjects = table('s.lab_projects', { id: 'uuid', client_id: 'uuid' }, { ...OF_CLIENT, foreignKeys: [toClient] })

describe('a column of a longer key', () => {
  const notes = (foreignKeys: MadeTable['foreignKeys']) => table('s.notes', { id: 'uuid', client_id: 'uuid', project_id: 'uuid' }, { primaryKey: ['id'], foreignKeys })

  test('belongs to the table that the key names, and to no other with a similar name', async () => {
    expect(await guessed([clients, appProjects, labProjects, notes([points('client_id+project_id', 'app_projects', 'client_id+id')])])).toEqual(['notes.client_id → clients.id'])
    // without the key, the name is all there is
    const without = await guessed([clients, appProjects, notes([])])
    expect(without).toEqual(['notes.client_id → clients.id', 'notes.project_id → app_projects.id'])
  })

  test('says it also when its name means something else', async () => {
    const users = table('s.users', { id: 'uuid', name: 'text' }, { primaryKey: ['id'] })
    const files = table('s.files', { id: 'uuid', client_id: 'uuid', superseded_by: 'uuid?', created_by: 'uuid' }, { ...OF_CLIENT, foreignKeys: [toClient, points('client_id+superseded_by', 'files', 'client_id+id')] })
    // a file is superseded by a file, and created by somebody
    expect(await guessed([clients, users, files])).toEqual(['files.created_by → users.id'])
  })

  test('says it with a number that is not called "id"', async () => {
    const orders = table('s.orders', { client_id: 'uuid', order_no: 'text' }, { primaryKey: ['client_id', 'order_no'], foreignKeys: [toClient] })
    const old = table('s.old_orders', { order_no: 'text' }, { primaryKey: ['order_no'] })
    const slips = (foreignKeys: MadeTable['foreignKeys']) => table('s.slips', { id: 'uuid', client_id: 'uuid', order_no: 'text' }, { primaryKey: ['id'], foreignKeys: [toClient, ...foreignKeys] })
    const ofSlips = async (foreignKeys: MadeTable['foreignKeys']) => (await guessed([clients, orders, old, slips(foreignKeys)])).filter((one) => one.startsWith('slips'))
    expect(await ofSlips([])).toEqual(['slips.client_id+order_no → orders.client_id+order_no'])
    expect(await ofSlips([points('client_id+order_no', 'orders', 'client_id+order_no')])).toEqual([])
  })

  test('that only comes along still gets its own link', async () => {
    const members = table('s.app_members', { client_id: 'uuid', project_id: 'uuid', user_id: 'uuid' }, { primaryKey: ['client_id', 'project_id', 'user_id'], foreignKeys: [points('client_id+project_id', 'app_projects', 'client_id+id')] })
    const tasks = table('s.tasks', { id: 'uuid', client_id: 'uuid', project_id: 'uuid', user_id: 'uuid' }, { primaryKey: ['id'], foreignKeys: [points('client_id+project_id+user_id', 'app_members', 'client_id+project_id+user_id')] })
    // the members say whose project it is: that of the app, and not that of the lab
    expect(await guessed([clients, appProjects, labProjects, members, tasks])).toEqual(['app_members.client_id → clients.id', 'tasks.client_id → clients.id', 'tasks.project_id → app_projects.id'])
  })

  test('still gets its link when the key ends at a table that only holds this number too', async () => {
    const customers = table('s.customers', { id: 'uuid' }, { primaryKey: ['id'] })
    const terms = table('s.payment_terms', { client_id: 'uuid', customer_id: 'uuid', days: 'integer' }, { primaryKey: ['client_id', 'customer_id'], foreignKeys: [toClient] })
    const bills = table('s.bills', { id: 'uuid', client_id: 'uuid', customer_id: 'uuid' }, { primaryKey: ['id'], foreignKeys: [toClient, points('client_id+customer_id', 'payment_terms', 'client_id+customer_id')] })
    expect(await guessed([clients, customers, terms, bills])).toEqual(['bills.customer_id → customers.id', 'payment_terms.customer_id → customers.id'])
  })

  test('says it also when nobody chose the other table, with one column and with two', async () => {
    const jobs = table('s.jobs', { id: 'uuid' }, { primaryKey: ['id'] })
    const agentJobs = table('s.agent_jobs', { id: 'uuid', client_id: 'uuid' }, OF_CLIENT)
    for (const key of [points('job_id', 'agent_jobs', 'id'), points('client_id+job_id', 'agent_jobs', 'client_id+id')]) {
      const checks = table('s.checks', { id: 'uuid', client_id: 'uuid', job_id: 'uuid' }, { primaryKey: ['id'], foreignKeys: [toClient, key] })
      expect(await guessed([clients, jobs, agentJobs, checks], [clients, jobs, checks])).toEqual([])
    }
  })

  test('says it when the number has another name than the thing, or the thing another name than the column', async () => {
    const suppliers = table('s.suppliers', { client_id: 'uuid', ledger_code: 'text' }, { primaryKey: ['client_id', 'ledger_code'], foreignKeys: [toClient] })
    const oldSuppliers = table('s.old_suppliers', { id: 'text' }, { primaryKey: ['id'] })
    const users = table('s.users', { id: 'uuid' }, { primaryKey: ['id'] })
    const robots = table('s.robots', { client_id: 'uuid', robot_no: 'uuid' }, { primaryKey: ['client_id', 'robot_no'], foreignKeys: [toClient] })
    const bills = (foreignKeys: MadeTable['foreignKeys']) => table('s.bills', { id: 'uuid', client_id: 'uuid', supplier_id: 'text', created_by: 'uuid' }, { primaryKey: ['id'], foreignKeys: [toClient, ...foreignKeys] })
    const all = [clients, suppliers, oldSuppliers, users, robots]
    expect(await guessed([...all, bills([])])).toEqual(['bills.client_id+supplier_id → suppliers.client_id+ledger_code', 'bills.created_by → users.id'])
    expect(await guessed([...all, bills([points('client_id+supplier_id', 'suppliers', 'client_id+ledger_code'), points('client_id+created_by', 'robots', 'client_id+robot_no')])])).toEqual([])
  })

  test('says it also through a table that the account may not read', async () => {
    const members = table('s.app_members', { client_id: 'uuid', project_id: 'uuid', user_id: 'uuid' }, { readable: false, primaryKey: ['client_id', 'project_id', 'user_id'], foreignKeys: [points('client_id+project_id', 'app_projects', 'client_id+id')] })
    const tasks = table('s.tasks', { id: 'uuid', client_id: 'uuid', project_id: 'uuid', user_id: 'uuid' }, { primaryKey: ['id'], foreignKeys: [points('client_id+project_id+user_id', 'app_members', 'client_id+project_id+user_id')] })
    expect((await guessed([clients, appProjects, labProjects, members, tasks])).filter((one) => one.startsWith('tasks.project_id'))).toEqual(['tasks.project_id → app_projects.id'])
  })
})

describe('a key of several own columns', () => {
  const versions = table('s.lab_versions', { client_id: 'uuid', project_id: 'uuid', version: 'integer' }, { primaryKey: ['client_id', 'project_id', 'version'], foreignKeys: [points('client_id+project_id', 'lab_projects', 'client_id+id')] })
  const releases = (project: string) => table('s.releases', { id: 'uuid', client_id: 'uuid', project_id: 'uuid', version: 'integer' }, { primaryKey: ['id'], foreignKeys: [toClient, points('client_id+project_id', project, 'client_id+id')] })

  test('is no link when a column of it belongs to different things on the two sides', async () => {
    expect((await guessed([clients, appProjects, labProjects, versions, releases('app_projects')])).filter((one) => one.startsWith('releases'))).toEqual([])
    expect((await guessed([clients, appProjects, labProjects, versions, releases('lab_projects')])).filter((one) => one.startsWith('releases'))).toEqual(['releases.client_id+project_id+version → lab_versions.client_id+project_id+version'])
  })

  test('is no link when the column that stands beside the number belongs to different things', async () => {
    const [shops, houses] = ['web_shops', 'houses'].map((name) => table(`s.${name}`, { id: 'integer' }, { primaryKey: ['id'] })) as [MadeTable, MadeTable]
    const rooms = table('s.rooms', { place_id: 'integer', room_no: 'text' }, { primaryKey: ['place_id', 'room_no'], foreignKeys: [points('place_id', 'houses', 'id')] })
    const orders = (place: string) => table('s.orders', { id: 'integer', place_id: 'integer', room_no: 'text' }, { primaryKey: ['id'], foreignKeys: [points('place_id', place, 'id')] })
    expect(await guessed([shops, houses, rooms, orders('houses')])).toEqual(['orders.place_id+room_no → rooms.place_id+room_no'])
    expect(await guessed([shops, houses, rooms, orders('web_shops')])).toEqual([])
  })

  test('stays a link when a declared key only leads to a table that holds this number too', async () => {
    const customers = table('s.customers', { id: 'uuid' }, { primaryKey: ['id'] })
    const terms = table('s.payment_terms', { customer_id: 'uuid', days: 'integer' }, { primaryKey: ['customer_id'] })
    const contracts = table('s.contracts', { customer_id: 'uuid', contract_no: 'text' }, { primaryKey: ['customer_id', 'contract_no'], foreignKeys: [points('customer_id', 'customers', 'id')] })
    const bills = table('s.bills', { id: 'uuid', customer_id: 'uuid', contract_no: 'text' }, { primaryKey: ['id'], foreignKeys: [points('customer_id', 'payment_terms', 'customer_id')] })
    expect(await guessed([customers, terms, contracts, bills])).toContain('bills.customer_id+contract_no → contracts.customer_id+contract_no')
  })

  const DATA = { client_id: 'uuid', version: 'integer' } as const
  const keys = (data: Record<string, unknown>[] = []) => table('s.client_keys', DATA, { primaryKey: ['client_id', 'version'], foreignKeys: [toClient], data })
  const other = (n: number, data: Record<string, unknown>[] = []) => table(`s.${['letters', 'forms', 'plans', 'visits', 'boards', 'tours', 'prints', 'songs', 'lamps', 'roads', 'boats'][n]}`, { id: 'uuid', ...DATA }, { primaryKey: ['id'], foreignKeys: [toClient], data })

  test('that is only the client and a plain word is no link while there is nothing to compare', async () => {
    const all = [clients, keys(), ...Array.from({ length: 11 }, (_, n) => other(n))]
    expect(await guessed(all)).toEqual([])
    // the table that belongs to the keys by its name is no accident, and the same two columns in a few tables, or in the smaller part, are none
    expect(await guessed([...all, table('s.client_key_uses', { id: 'uuid', ...DATA }, { primaryKey: ['id'], foreignKeys: [toClient] })])).toEqual(['client_key_uses.client_id+version → client_keys.client_id+version'])
    expect(await guessed([...all, ...Array.from({ length: 14 }, (_, n) => table(`s.list_${'abcdefghijklmn'[n]}`, { code: 'text' }, { primaryKey: ['code'] }))])).toHaveLength(11)
    expect(await guessed(all.slice(0, 4))).toEqual(['forms.client_id+version → client_keys.client_id+version', 'letters.client_id+version → client_keys.client_id+version'])
  })

  test('that is only the client and a plain word is a link when the values say it', async () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
    const all = [table('s.clients', { id: 'uuid' }, { primaryKey: ['id'], data: rows(12, (n) => ({ id: id(n) })) }), keys(rows(12, (n) => ({ client_id: id(n), version: n }))),
      other(0, rows(12, (n) => ({ id: id(100 + n), client_id: id(n), version: n }))), other(1, rows(12, (n) => ({ id: id(200 + n), client_id: id(n), version: n + 1 }))), ...Array.from({ length: 9 }, (_, n) => other(n + 2))]
    expect(await guessed(all)).toEqual(['letters.client_id+version → client_keys.client_id+version'])
  })
})
