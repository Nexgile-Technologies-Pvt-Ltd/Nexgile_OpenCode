/** Columns whose names do not name the table that they point to: `lead` of a team, `by_login`, a plain `pos`, `vat` for `vat_number`. */
import { describe, expect, test } from 'bun:test'
import { EMPTY_MAP, type BusinessMap } from '../../entry/index.ts'
import { draftFromDatabase, placeDrafts } from '../index.ts'
import { memoryDatabase, rows, table, type MadeTable } from './memory-database.ts'

async function draft(...tables: MadeTable[]) {
  const reader = memoryDatabase(tables)
  const drafts = await draftFromDatabase({ reader, tables: tables.map(({ schema, name }) => ({ schema, name })) })
  const { map } = await placeDrafts(EMPTY_MAP, reader, drafts, { kind: 'program', name: 'from-sql' }, '2026-12-25T00:00:00Z')
  return { map, reader, links: linksOf(map), questions: drafts.questions.map(({ code, place }) => `${code} ${place}`) }
}
const linksOf = (map: BusinessMap): string[] => map.entries.filter((one) => one.kind === 'link').map(({ content }) => {
  const { from, to, many } = content as unknown as { from: { object: string; fields: string[] }; to: { object: string; fields: string[] }; many: string }
  return `${from.object}.${from.fields.join('+')} → ${to.object}.${to.fields.join('+')} (${many})`
}).sort()
const reasonOf = (map: BusinessMap, field: string) => map.entries.find((one) => one.kind === 'link' && (one.content.from as { fields: string[] }).fields.join('+') === field)!.open![0]!
const key = (from: string, to: string, toColumn: string) => ({ name: `${from}_key`, columns: [from], to: { schema: 's', name: to }, toColumns: [toColumn] })

describe('what a person is to a thing', () => {
  const people = (name: string, more: Partial<MadeTable> = {}) => table(name, { id: 'integer', full_name: 'text' }, { primaryKey: ['id'], data: rows(9, (n) => ({ id: n, full_name: `Person ${n}` })), ...more })
  const teams = (column: string, values = [1, 5, 9], kind = 'integer') => table('s.teams', { id: 'integer', [column]: kind }, { primaryKey: ['id'], data: values.map((value, index) => ({ id: index + 1, [column]: value })) })

  test.each(['lead', 'deputy', 'approver_id', 'last_reviewer', 'manager_id', 'second_person', 'Bearbeiter'])('"%s" is one of the people who work here', async (column) => {
    expect((await draft(people('s.employees'), teams(column))).links).toEqual([`team.${column} → employee.id (from)`])
  })
  test('the guess says why', async () => {
    const { map } = await draft(people('s.agents'), teams('lead'))
    expect(reasonOf(map, 'lead')).toEqual({ kind: 'guess', code: 'guessed_link', risk: 'middle', text: 'The database does not declare this link. Does "lead" hold the number of "Agent"?', reason: '"lead" says that a person stands here, and the other table holds people. All 3 different values that were looked at are there.', evidence: { sure: 0.85, keys: { found: 3, of: 3 } } })
    expect(map.entries.find((one) => one.kind === 'link')!.content.title).toBe('Team → Agent (lead)')
  })
  test.each<[string, MadeTable[]]>([
    ['its values are not there', [people('s.employees'), teams('lead', [1, 50, 90])]],
    ['nobody holds people who work here', [people('s.customers'), teams('lead')]],
    ['the other table is about their skills', [people('s.employee_skill_levels'), teams('lead')]],
    ['nothing stands there, and the name does not say that it is a number', [people('s.employees'), teams('lead', [])]],
    ['there are many of them', [people('s.employees'), teams('leads')]],
  ])('is no link when %s', async (_, tables) => {
    expect(await draft(...tables)).toMatchObject({ links: [], questions: [] })
  })
  test('a number of people is a question and no link', async () => {
    expect(await draft(people('s.employees'), teams('persons'))).toMatchObject({ links: [], questions: ['number_or_order s.teams.persons'] })
  })
  test('without a row, a name with a word for "number" is enough when only one table holds people', async () => {
    expect((await draft(people('s.employees'), teams('approver_id', []))).links).toEqual(['team.approver_id → employee.id (from)'])
    expect(await draft(people('s.employees'), people('s.workers'), teams('approver_id', []))).toMatchObject({ links: [], questions: [] })
    // Whose number a person_id is says no name. It can be a customer
    expect((await draft(people('s.employees'), teams('person_id', []))).links).toEqual([])
  })
  test('of two tables of people it is the one in the same schema, and otherwise a question', async () => {
    expect((await draft(people('s.agents'), people('hr.employees'), teams('lead'))).links).toEqual(['team.lead → agent.id (from)'])
    expect(await draft(people('s.agents'), people('s.employees'), teams('lead'))).toMatchObject({ links: [], questions: ['two_targets s.teams.lead'] })
  })
  test('a table of this name comes before the people', async () => {
    const leads = table('s.leads', { id: 'integer' }, { primaryKey: ['id'], data: rows(9, (n) => ({ id: n })) })
    expect((await draft(people('s.employees'), leads, teams('lead_id'))).links).toEqual(['team.lead_id → lead.id (from)'])
    expect((await draft(people('s.employees'), { ...leads, name: 'sales_leads' }, teams('lead_id'))).links).toEqual(['team.lead_id → sales-lead.id (from)'])
    expect((await draft(people('s.employees'), people('s.agents'), teams('agent'))).links).toEqual(['team.agent → agent.id (from)'])
  })
  test('and so does a table with a key of this name, when it holds these numbers', async () => {
    const signers = table('s.signers', { approver_id: 'integer', scope: 'text' }, { primaryKey: ['approver_id'], data: rows(9, (n) => ({ approver_id: 100 + n, scope: 'all' })) })
    expect((await draft(people('s.employees'), signers, teams('approver_id', [101, 105, 109]))).links).toEqual(['team.approver_id → signer.approver_id (from)'])
  })
  test('in the table of the people it is another one of them', async () => {
    const own = (name: string, column: string) => table(name, { id: 'integer', [column]: 'integer?' }, { primaryKey: ['id'], data: rows(9, (n) => ({ id: n, [column]: n === 1 ? null : 1 + (n % 3) })) })
    for (const column of ['manager_id', 'lead', 'approver_id']) expect((await draft(own('s.employees', column), people('s.agents'))).links).toEqual([`employee.${column} → employee.id (from)`])
    // Nobody else holds people, so the manager of a member is a member. The parent of a department stays a department
    expect((await draft(own('s.members', 'manager_id'))).links).toEqual(['member.manager_id → member.id (from)'])
    expect((await draft(own('s.departments', 'parent_id'), people('s.employees'))).links).toEqual(['department.parent_id → department.id (from)'])
    // What was replaced is a thing, and nobody did it
    expect((await draft(own('s.files', 'superseded_by'), people('s.employees'))).links).toEqual(['file.superseded_by → file.id (from)'])
  })
  test('beside it nobody can say who is meant by both columns together', async () => {
    const stores = table('s.stores', { id: 'text' }, { primaryKey: ['id'], data: rows(4, (n) => ({ id: `WH-0${n}` })) })
    const staff = people('s.employees', { data: rows(12, (n) => ({ id: n, full_name: `Person ${n}` })) })
    const shifts = table('s.shifts', { store: 'text', who: 'integer' }, { primaryKey: ['store', 'who'], foreignKeys: [key('store', 'stores', 'id'), key('who', 'employees', 'id')], data: rows(12, (n) => ({ store: `WH-0${(n % 4) + 1}`, who: n })) })
    const counts = (more: Record<string, string>) => table('s.counts', { nr: 'integer', store: 'text', ...more }, { primaryKey: ['nr'], foreignKeys: [key('store', 'stores', 'id'), ...Object.keys(more).filter((name) => name === 'who').map((name) => key(name, 'employees', 'id'))], data: rows(24, (n) => ({ nr: n, store: `WH-0${((n % 12) % 4) + 1}`, ...Object.fromEntries(Object.keys(more).map((name) => [name, n % 12 || 12])) })) })
    const both = async (more: Record<string, string>) => (await draft(stores, staff, shifts, counts(more))).links.filter((link) => link.startsWith('count.store+'))
    expect(await both({ who: 'integer' })).toEqual(['count.store+who → shift.store+who (from)'])
    expect(await both({ who: 'integer', approver_id: 'integer' })).toEqual([])
    expect(await both({ approver_id: 'integer' })).toEqual([])
  })
})

describe('a name that ends with the name of a key', () => {
  const agents = table('s.agents', { id: 'integer', login: 'text', email: 'text', name: 'text' }, { primaryKey: ['id'], uniqueKeys: [['login'], ['email'], ['name']], data: rows(9, (n) => ({ id: n, login: `desk0${n}`, email: `desk${n}@example.test`, name: `Desk ${n}` })) })
  const log = (column: string, values: (string | null)[]) => table('s.changes', { nr: 'integer', [column]: 'text?' }, { primaryKey: ['nr'], data: rows(40, (n) => ({ nr: n, [column]: values[n % values.length] })) })
  const logins = rows(9, (n) => ({ login: `desk0${n}` })).map((row) => String(row.login))

  test('is a link to that key, also when one value is no person', async () => {
    const { map, links } = await draft(agents, log('by_login', [...logins, 'system']))
    expect(links).toEqual(['change.by_login → agent.login (from)'])
    expect(reasonOf(map, 'by_login')).toMatchObject({ risk: 'middle', reason: '"by_login" ends with the name of a key of the other table. 9 of 10 different values are there, and 1 are not.' })
  })
  test('the same name is one too', async () => {
    expect((await draft(agents, log('login', logins))).links).toEqual(['change.login → agent.login (from)'])
  })
  test.each<[string, string, (string | null)[]]>([
    ['too many values are not there', 'by_login', [...logins.slice(0, 7), 'a', 'b']],
    ['nothing stands there', 'by_login', [null]],
    ['it is an address, which a person has and nobody gave', 'by_email', rows(9, (n) => ({ n: `desk${n}@example.test` })).map((row) => String(row.n))],
    ['it is a plain word that many tables have', 'old_name', rows(9, (n) => ({ n: `Desk ${n}` })).map((row) => String(row.n))],
  ])('is no link when %s', async (_, column, values) => {
    expect((await draft(agents, log(column, values))).links).toEqual([])
  })
  test('in the same table it is another row', async () => {
    const products = table('s.products', { id: 'integer', sku: 'text', cheaper_sku: 'text?' }, { primaryKey: ['id'], uniqueKeys: [['sku']], data: rows(30, (n) => ({ id: n, sku: `SKU-${n}`, cheaper_sku: n < 5 ? null : `SKU-${1 + (n % 7)}` })) })
    expect((await draft(products)).links).toEqual(['product.cheaper_sku → product.sku (from)'])
  })
  test('is not asked when the name already names a table', async () => {
    const numbered = (name: string) => table(`s.${name}`, { id: 'integer', supplier_no: 'text' }, { primaryKey: ['id'], uniqueKeys: [['supplier_no']], data: rows(9, (n) => ({ id: n, supplier_no: `S-0${n}` })) })
    const { links, reader } = await draft(numbered('suppliers'), numbered('ratings'), log('old_supplier_no', rows(9, (n) => ({ no: `S-0${n}` })).map((row) => String(row.no))))
    expect(links).toContain('change.old_supplier_no → supplier.supplier_no (from)')
    expect(reader.asked.filter((one) => one.method === 'matches' && one.about.includes('old_supplier_no'))).toHaveLength(1)
  })
  test('the words before say whose key it is', async () => {
    const named = (name: string) => table(`s.${name}`, { id: 'integer', slug: 'text' }, { primaryKey: ['id'], uniqueKeys: [['slug']], data: rows(12, (n) => ({ id: n, slug: `thing-${n}` })) })
    const slugs = rows(12, (n) => ({ slug: `thing-${n}` })).map((row) => String(row.slug))
    expect(await draft(named('projects'), named('pages'), log('old_project_slug', slugs))).toMatchObject({ links: ['change.old_project_slug → project.slug (from)'], questions: [] })
    expect(await draft(named('projects'), named('pages'), log('old_slug', slugs))).toMatchObject({ links: [], questions: ['two_targets s.changes.old_slug'] })
    // An agent has no slug, so neither of the others is meant
    expect(await draft(named('projects'), named('pages'), agents, log('agent_slug', slugs))).toMatchObject({ links: [], questions: [] })
  })
})

describe('the lines of an order, told apart by a plain word', () => {
  const orders = table('s.orders', { rma: 'text' }, { primaryKey: ['rma'], data: rows(20, (n) => ({ rma: `R-${100 + n}` })) })
  const at = (n: number, column: string) => ({ rma: `R-${101 + (n % 20)}`, [column]: 1 + (n % 3 === 0 ? 1 : 0) })
  const lines = (column = 'pos', more: Partial<MadeTable> = {}) => table('s.order_items', { rma: 'text', [column]: 'integer', article: 'text' }, { primaryKey: ['rma', column], foreignKeys: [key('rma', 'orders', 'rma')], data: rows(60, (n) => ({ rma: `R-${101 + (n % 20)}`, [column]: Math.ceil(n / 20), article: `x${n}` })), ...more })
  const checks = (name: string, column: string, more: Partial<MadeTable> = {}) => table(`s.${name}`, { id: 'integer', rma: 'text', [column]: 'integer' }, { primaryKey: ['id'], data: rows(40, (n) => ({ id: n, ...at(n, column) })), ...more })
  const pair = (links: string[]) => links.filter((link) => /^\w+(?:-\w+)*\.\w+\+/.test(link))

  test.each(['pos', 'position', 'line', 'seq'])('a table with the order and "%s" is about a line', async (column) => {
    const { map, links } = await draft(orders, lines(column), checks('checks', column))
    expect(links).toEqual(['check.rma → order.rma (from)', `check.rma+${column} → order-item.rma+${column} (from)`, 'order-item.rma → order.rma (from)'])
    expect(reasonOf(map, `rma+${column}`)).toMatchObject({ risk: 'middle', reason: 'All columns of the key of the other table are here. All 33 different values that were looked at are there.' })
  })
  test('also when the database declares no link at all', async () => {
    expect(pair((await draft(orders, lines('pos', { foreignKeys: [] }), checks('checks', 'pos'))).links)).toEqual(['check.rma+pos → order-item.rma+pos (from)'])
  })
  test('also when the order is a plain word itself, and the database says what it is', async () => {
    const plain = (one: MadeTable): MadeTable => ({ ...one, columns: one.columns.map((column) => (column.name === 'rma' ? { ...column, name: 'order' } : column)), primaryKey: one.primaryKey!.map((name) => (name === 'rma' ? 'order' : name)), foreignKeys: one.foreignKeys.map((each) => ({ ...each, columns: ['order'] })), data: one.data.map(({ rma, ...row }) => ({ ...row, order: rma })) })
    expect(pair((await draft(orders, plain(lines()), plain(checks('checks', 'pos')))).links)).toEqual(['check.order+pos → order-item.order+pos (from)'])
  })
  test('beside another pair of this kind', async () => {
    const docs = table('s.docs', { id: 'integer' }, { primaryKey: ['id'], data: rows(10, (n) => ({ id: n })) })
    const texts = table('s.versions', { doc_id: 'integer', version: 'integer' }, { primaryKey: ['doc_id', 'version'], data: rows(40, (n) => ({ doc_id: Math.ceil(n / 4), version: 1 + (n % 4) })) })
    const both = checks('checks', 'pos')
    const wide = { ...both, columns: [...both.columns, ...texts.columns], data: both.data.map((row, index) => ({ ...row, ...texts.data[index] })) }
    expect(pair((await draft(orders, lines(), docs, texts, wide)).links)).toEqual(['check.doc_id+version → version.doc_id+version (from)', 'check.rma+pos → order-item.rma+pos (from)'])
  })
  test.each<[string, MadeTable[]]>([
    ['most of the pairs are not there', [orders, lines(), checks('checks', 'pos', { data: rows(40, (n) => ({ id: n, ...at(n, 'pos'), pos: n })) })]],
    ['the table counts its own rows', [orders, lines(), checks('checks', 'pos', { primaryKey: ['rma', 'pos'] })]],
    ['the word is no place in a list', [orders, lines('type'), checks('checks', 'type')]],
    ['the name is another one', [orders, lines('pos'), checks('checks', 'step')]],
    ['the other part of the key is a plain word too', [orders, table('s.widgets', { language: 'text', pos: 'integer' }, { primaryKey: ['language', 'pos'], data: rows(40, (n) => ({ language: `l${n % 4}`, pos: n })) }), table('s.panels', { id: 'integer', language: 'text', pos: 'integer' }, { primaryKey: ['id'], data: rows(40, (n) => ({ id: n, language: `l${n % 4}`, pos: n })) })]],
  ])('is no link when %s', async (_, tables) => {
    expect(pair((await draft(...tables)).links)).toEqual([])
  })

  describe('and several tables with this key', () => {
    const versions = (name: string) => ({ ...lines('version'), name })
    test('the table of the versions is the one where a version lives', async () => {
      expect(pair((await draft(orders, versions('text_versions'), versions('scans'), checks('pages', 'version'))).links)).toEqual(['page.rma+version → text-version.rma+version (from)'])
    })
    test('the parts of a scan belong to the scan', async () => {
      expect(pair((await draft(orders, versions('text_versions'), versions('scans'), checks('scan_parts', 'version'))).links)).toEqual(['scan-part.rma+version → scan.rma+version (from)'])
    })
    test('is a question when no name says which', async () => {
      const { links, questions } = await draft(orders, versions('prints'), versions('scans'), checks('pages', 'version'))
      expect(pair(links)).toEqual([])
      expect(questions).toEqual(['two_targets s.pages.rma version'])
    })
  })
})

describe('a number to which another table points already', () => {
  const vat = (n: number) => `XX${1000 + n}`
  const suppliers = (count = 10, twice = false) => table('s.suppliers', { id: 'integer', vat_number: 'text?' }, { primaryKey: ['id'], data: [...rows(count, (n) => ({ id: n, vat_number: vat(n) })), ...(twice ? [{ id: 99, vat_number: vat(1) }] : [])] })
  const prices = table('s.prices', { vat_number: 'text', line: 'integer' }, { primaryKey: ['vat_number', 'line'], data: rows(40, (n) => ({ vat_number: vat(1 + (n % 10)), line: n })) })
  const shops = (column: string, values: unknown[], kind = 'text?', more: Partial<MadeTable> = {}) => table('s.workshops', { id: 'integer', [column]: kind }, { primaryKey: ['id'], data: values.map((value, index) => ({ id: index + 1, [column]: value })), ...more })
  const from = (links: string[]) => links.filter((link) => link.startsWith('workshop'))

  test('is one here too, also without the word for "number"', async () => {
    const { map, links, reader } = await draft(suppliers(), prices, shops('vat', [vat(1), vat(3), vat(5), null]))
    expect(links).toEqual(['price.vat_number → supplier.vat_number (from)', 'workshop.vat → supplier.vat_number (from)'])
    expect(reasonOf(map, 'vat')).toMatchObject({ risk: 'middle', reason: '"vat" has the name of a number of the other table to which one more table points. All 3 different values that were looked at are there.' })
    // What is known about the numbers of the suppliers is not counted again
    expect(reader.asked.filter((one) => one.method === 'isKey')).toHaveLength(1)
  })
  test('is a link to several and a question when a number stands there twice', async () => {
    const { links, questions } = await draft(suppliers(10, true), prices, shops('vat', [vat(1), vat(3), vat(5)]))
    expect(from(links)).toEqual(['workshop.vat → supplier.vat_number (both)'])
    expect(questions).toEqual(['not_unique s.prices.vat_number', 'not_unique s.workshops.vat'])
  })
  test('only such a number is counted and compared', async () => {
    const counted = async (...tables: MadeTable[]) => { const { reader, links } = await draft(...tables); return { links: links.length, counted: reader.asked.filter((one) => one.method === 'isKey').length, compared: reader.asked.filter((one) => one.method === 'matches').length } }
    // `vat boolean` says whether the tax is in the price, and a database cannot compare it with a text
    expect(await counted(suppliers(), prices, shops('vat', [true, false], 'boolean'))).toEqual({ links: 1, counted: 1, compared: 1 })
    // The key of a table was compared by its name before
    const clients = table('s.clients', { client_no: 'text' }, { primaryKey: ['client_no'], data: rows(9, (n) => ({ client_no: `C-0${n}` })) })
    const bills = (name: string, values: string[], more: Partial<MadeTable> = {}) => table(`s.${name}`, { id: 'integer', client_no: 'text' }, { primaryKey: ['id'], data: values.map((client_no, index) => ({ id: index + 1, client_no })), ...more })
    expect(await counted(clients, bills('bills', ['C-01', 'C-02', 'C-03']), bills('drafts', ['X-01', 'X-02', 'X-03']))).toEqual({ links: 1, counted: 0, compared: 2 })
    // One of two columns that tell a row apart only together
    const lines = table('s.lines', { id: 'integer', bill_no: 'text', place: 'integer' }, { primaryKey: ['id'], uniqueKeys: [['bill_no', 'place']], data: rows(20, (n) => ({ id: n, bill_no: `B-0${n % 5}`, place: Math.ceil(n / 5) })) })
    const checked = table('s.checks', { id: 'integer', bill_no: 'text', place: 'integer' }, { primaryKey: ['id'], foreignKeys: [{ name: 'k', columns: ['bill_no', 'place'], to: { schema: 's', name: 'lines' }, toColumns: ['bill_no', 'place'] }], data: rows(9, (n) => ({ id: n, bill_no: `B-0${n % 5}`, place: 1 })) })
    const notes = table('s.notes', { id: 'integer', bill_no: 'text' }, { primaryKey: ['id'], data: rows(9, (n) => ({ id: n, bill_no: `B-0${n % 5}` })) })
    expect(await counted(lines, checked, notes)).toEqual({ links: 1, counted: 0, compared: 0 })
  })
  test('a plain `code` of one table says nothing about the `code` of another', async () => {
    const units = table('s.units', { id: 'integer', code: 'text' }, { primaryKey: ['id'], uniqueKeys: [['code']], data: rows(9, (n) => ({ id: n, code: `K-00${n}` })) })
    const with3 = (name: string, column: string) => table(`s.${name}`, { id: 'integer', [column]: 'text' }, { primaryKey: ['id'], data: rows(9, (n) => ({ id: n, [column]: `K-00${1 + (n % 3)}` })) })
    expect((await draft(units, with3('boxes', 'unit'), with3('colours', 'code'))).links).toEqual(['box.unit → unit.code (from)'])
  })
  test.each<[string, MadeTable[]]>([
    ['no other table points to it', [suppliers(), shops('vat', [vat(1), vat(3), vat(5)])]],
    ['there are only two values', [suppliers(), prices, shops('vat', [vat(1), vat(3), null])]],
    ['one value is not there', [suppliers(), prices, shops('vat', [vat(1), vat(3), vat(50)])]],
    ['the name is another one', [suppliers(), prices, shops('tax_group', [vat(1), vat(3), vat(5)])]],
    ['it is a rate', [suppliers(), prices, shops('vat', [7, 19, 21], 'decimal')]],
    ['it is different in each row, so it is a number of the workshops', [suppliers(), prices, shops('vat', [vat(1), vat(3), vat(5)], 'text?', { uniqueKeys: [['vat']] })]],
  ])('is no link when %s', async (_, tables) => {
    expect(from((await draft(...tables)).links)).toEqual([])
  })
})
