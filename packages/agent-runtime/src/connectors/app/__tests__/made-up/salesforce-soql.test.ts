/** Questions in SOQL against the made-up Salesforce: only in the kinds of records that somebody allowed, only with fields that the account may see, and a value stays a value. */
import { beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../../contracts/index.ts'
import { MINUTE, outputOf, salesforceWorld } from './salesforce-world.ts'

const world = salesforceWorld()
const make = async (kind: string, fields: JsonObject): Promise<string> => ((await world.apps.do('salesforce', 'make', { kind, fields })) as { id: string }).id
const allow = (...kinds: string[]) => world.only({ 'ask-in-soql': { kinds } })
const EVERY = ['Account', 'Contact', 'Opportunity', 'Case', 'Lead', 'Task', 'User', 'Name']
const kindsIn = (question: string): string[] => EVERY.filter((kind) => new RegExp(`\\b${kind}\\b`).test(question.replace(/'[^']*'/g, '')) && kind !== 'Name')
const ask = (question: string, more: JsonObject = {}) => world.ask('ask-in-soql', { kinds: kindsIn(question), question, ...more })
const read = async (question: string, more: JsonObject = {}): Promise<any> => outputOf(await ask(question, more))
const cells = async (question: string, more: JsonObject = {}): Promise<Array<Array<string | null>>> => (await read(question, more)).rows.map((row: any) => row.cells)
const refused = async (question: string, words: string, more: JsonObject = {}) => {
  expect(await ask(question, more)).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining(words) })
}
const user = (key: string): string => world.state().users[key]
let [north, south]: [string, string] = ['', '']

beforeEach(async () => {
  allow(...EVERY)
  north = await make('Account', { Name: 'North Mill', BillingCity: 'Kiel' })
  south = await make('Account', { Name: "South's Mill 100%", BillingCity: 'Ulm' })
  for (const [Name, AccountId, StageName, Amount, CloseDate] of [
    ['Paper', north, 'Closed Won', 100, '2027-01-15'], ['Ink', north, 'Closed Won', 250.5, '2027-02-20'], ['Press', north, 'Prospecting', 9_000, '2027-06-30'], ['Glue', south, 'Closed Won', 40, '2027-02-01'], ['Thread', south, 'Closed Lost', null, '2026-11-05'],
  ] as const) await make('Opportunity', { Name, AccountId, StageName, Amount, CloseDate, OwnerId: user('mia') })
})
const MILLS = "(Account.Name LIKE '%Mill%')"

describe('may be asked', () => {
  test('only when the connection names the kinds of records, and then only in those, also by a link and in an inner question', async () => {
    world.only({})
    const question = 'SELECT Name FROM Account'
    expect(await ask(question)).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed', message: expect.stringContaining('An administrator writes them under "only"') })
    expect(world.calls()).toBe(0)
    allow('Account')
    expect((await read(question)).rows.length).toBeGreaterThan(1)
    expect(await ask('SELECT Name FROM Contact')).toMatchObject({ kind: 'not_sent', code: 'value_not_allowed' })
    allow('Contact', 'Account')
    // what is not said beside the question is refused too, however it hides
    for (const [hidden, kind] of [
      ['SELECT Name FROM Opportunity', 'Opportunity'], ['SELECT Owner.Email FROM Contact', 'User'], ['SELECT Name FROM Contact WHERE Account.Owner.Name = \'Mia\'', 'User'], ['SELECT Name FROM Contact WHERE AccountId IN (SELECT AccountId FROM Opportunity)', 'Opportunity'],
      ['SELECT COUNT(Id) FROM Contact GROUP BY Owner.Name', 'User'], ['SELECT Name FROM Contact ORDER BY Owner.Name', 'User'], ['SELECT Name FROM /* Contact */ Opportunity', ''],
    ]) {
      expect(await world.ask('ask-in-soql', { kinds: ['Contact', 'Account'], question: hidden! })).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining(kind === '' ? 'a sign that SOQL does not know' : `"${kind}", and "kinds" does not name it`) })
    }
  })
  test('for fields that the account may see, and for a hidden one the answer is the same as for one that is not there', async () => {
    await world.apps.do('salesforce', 'hide', { person: 'mia', field: 'Opportunity.Amount' })
    for (const question of ['SELECT Name, Amount FROM Opportunity', 'SELECT Name FROM Opportunity WHERE Amount > 5', 'SELECT Name FROM Opportunity ORDER BY Amount', 'SELECT SUM(Amount) FROM Opportunity', 'SELECT StageName FROM Opportunity GROUP BY StageName HAVING MAX(Amount) > 5', 'SELECT Name FROM Account WHERE Id IN (SELECT AccountId FROM Opportunity WHERE Amount > 5)', 'SELECT FORMAT(Amount) FROM Opportunity'])
      await refused(question, '"Opportunity" has no field "Amount" in Salesforce, or the account of the connection may not see it')
    await refused('SELECT Salary__c FROM Opportunity', 'has no field "Salary__c"')
    await world.apps.do('salesforce', 'hide', { person: 'mia', field: 'Opportunity.Amount', back: true })
    world.later(2 * MINUTE)
    expect((await read('SELECT Name, Amount FROM Opportunity')).columns[1]).toMatchObject({ title: 'Amount', type: 'amount' })
  })
  test('for a field that came since the last question, and one that was hidden since then is refused by Salesforce itself', async () => {
    const question = 'SELECT Name, Floor__c, Amount FROM Opportunity'
    await refused(question, 'has no field "Floor__c"')
    await world.apps.do('salesforce', 'add_field', { kind: 'Opportunity', name: 'Floor__c' })
    world.later(2 * MINUTE)
    expect((await read(question)).columns).toHaveLength(3)
    await world.apps.do('salesforce', 'hide', { person: 'mia', field: 'Opportunity.Amount' })
    const hidden = await ask(question)
    expect(hidden).toMatchObject({ kind: 'refused', message: expect.stringContaining("No such column 'Amount'") })
    expect(JSON.stringify(hidden)).not.toContain('9000')
  })
  test('without a way to change anything or to go around the rights of the account', async () => {
    const before = JSON.stringify(world.state().opportunities)
    for (const end of ['FOR UPDATE', 'FOR VIEW', 'FOR REFERENCE', 'UPDATE TRACKING', 'WITH SYSTEM_MODE', 'USING SCOPE Everything', 'ALL ROWS', 'SET Name']) await refused(`SELECT Name FROM Opportunity ${end}`, 'is not possible here')
    for (const question of ['DELETE FROM Opportunity', 'UPDATE Opportunity SET Name = \'x\'', 'SELECT Name FROM Opportunity; DELETE FROM Opportunity', '', '   ', 'SELECT', 'SELECT Name', 'SELECT Name FROM', 'SELECT FROM Opportunity', 'SELECT Name FROM Opportunity WHERE']) {
      expect(await world.ask('ask-in-soql', { kinds: ['Opportunity'], question })).toMatchObject({ kind: 'refused', code: 'bad_input' })
    }
    expect(JSON.stringify(world.state().opportunities)).toBe(before)
  })
})

describe('a value', () => {
  test('stays a value, whatever is in it', async () => {
    const question = 'SELECT Name FROM Account WHERE Name = :name'
    const by = (value: string) => cells(question, { values: [{ name: 'name', value }] })
    expect(await by("South's Mill 100%")).toEqual([["South's Mill 100%"]])
    for (const value of ["x' OR Name != 'x", "\\' OR Name != \\'", "x') OR (Name != 'x", ':name', "'", '\\', "x' LIMIT 1", 'null', 'x\nOR Name != null']) expect(await by(value)).toEqual([])
    const like = (value: string) => cells('SELECT Name FROM Account WHERE Name LIKE :part ORDER BY Name', { values: [{ name: 'part', value }] })
    expect(await like('Mill')).toEqual([['North Mill'], ["South's Mill 100%"]])
    // the signs of LIKE are signs like others, when they come in a value
    for (const [value, found] of [['100%', 1], ['%', 1], ['_', 0], ["'s", 1]] as const) expect(await like(value)).toHaveLength(found)
  })
  test('is written as the field takes it, or refused with a word about what it has to be', async () => {
    const by = (condition: string, value: string) => cells(`SELECT Name FROM Opportunity WHERE ${condition} AND ${MILLS} ORDER BY Name`, { values: [{ name: 'v', value }], kinds: ['Opportunity', 'Account'] })
    expect(await by('Amount >= :v', '100')).toEqual([['Ink'], ['Paper'], ['Press']])
    expect(await by('CloseDate < :v', '2027-02-01')).toEqual([['Paper'], ['Thread']])
    expect(await by('IsWon = :v', 'true')).toEqual([['Glue'], ['Ink'], ['Paper']])
    expect(await by('AccountId = :v', south)).toEqual([['Glue'], ['Thread']])
    expect(await by('CreatedDate <= :v', '2027-03-31T11:00:00+02:00')).toHaveLength(5)
    for (const [condition, value, words] of [['Amount >= :v', '1 OR Name != null', 'a number'], ['Amount >= :v', '1e9', 'a number'], ['CloseDate < :v', 'TODAY', 'a day'], ['CloseDate < :v', '2027-02-30', 'a day'], ['IsWon = :v', 'yes', '"true" or "false"'], ['AccountId = :v', "x' OR Id != '", 'Account'], ['CreatedDate <= :v', '2027-03-31', 'time']] as const)
      await refused(`SELECT Name FROM Opportunity WHERE ${condition}`, words, { values: [{ name: 'v', value }] })
  })
  test('can be several for IN, and nobody gives too few, too many or one that is not used', async () => {
    const question = 'SELECT Name FROM Opportunity WHERE Name IN :names ORDER BY Name'
    expect(await cells(question, { values: [{ name: 'names', values: ['Ink', "Glue' OR Name != '", 'Paper'] }] })).toEqual([['Ink'], ['Paper']])
    expect(await cells(question.replace(':names', '(:names)').replace(' IN', ' NOT IN').replace('ORDER', `AND ${MILLS} ORDER`), { values: [{ name: 'names', values: ['Ink', 'Paper', 'Press'] }], kinds: ['Opportunity', 'Account'] })).toEqual([['Glue'], ['Thread']])
    await refused(question, 'needs a value "names"')
    await refused(question.replace('IN', '='), 'has several values', { values: [{ name: 'names', values: ['a', 'b'] }] })
    await refused(question, 'does not use it', { values: [{ name: 'names', value: 'a' }, { name: 'other', value: 'b' }] })
    await refused(question, '"names" twice', { values: [{ name: 'names', value: 'a' }, { name: 'names', value: 'b' }] })
    await refused(question, 'either one "value" or several "values"', { values: [{ name: 'names' }] })
    await refused(question, 'no name for a value', { values: [{ name: 'na mes', value: 'a' }] })
  })
})

describe('the language', () => {
  const won = (rest: string) => `SELECT Name FROM Opportunity WHERE ${MILLS} AND ${rest}`
  const names = async (rest: string) => (await cells(won(rest), { kinds: ['Opportunity', 'Account'] })).flat().sort()
  test('knows days that move with today', async () => {
    // today is the 31st of March 2027
    for (const [condition, found] of [
      ['CloseDate = LAST_MONTH', ['Glue', 'Ink']], ['CloseDate = THIS_QUARTER', ['Glue', 'Ink', 'Paper']], ['CloseDate > TODAY', ['Press']], ['CloseDate = LAST_YEAR', ['Thread']], ['CloseDate = LAST_N_DAYS:40', ['Ink']], ['CloseDate = NEXT_N_MONTHS:3', ['Press']], ['CloseDate = next_quarter', ['Press']], ['CreatedDate = TODAY', ['Glue', 'Ink', 'Paper', 'Press', 'Thread']],
      ['CALENDAR_MONTH(CloseDate) = 2', ['Glue', 'Ink']],
    ] as const) expect([condition, await names(condition)]).toEqual([condition, [...found]])
  })
  test('has brackets, NOT, OR and nothing, and AND beside OR is refused before it goes out', async () => {
    expect(await names("(StageName = 'Prospecting' OR (NOT Amount > 40))")).toEqual(['Glue', 'Press', 'Thread'])
    expect(await names('Amount = null')).toEqual(['Thread'])
    expect(await names('Amount != NULL')).toEqual(['Glue', 'Ink', 'Paper', 'Press'])
    await refused("SELECT Name FROM Opportunity WHERE Name = 'a' AND Name = 'b' OR Name = 'c'", 'need brackets')
  })
  test('goes to linked records, also to those of several kinds, and a row without them has nothing there', async () => {
    await make('Case', { Subject: 'Without a company', OwnerId: user('mia') })
    const { rows, columns } = await read("SELECT c.Subject, c.Account.Name, Owner.Name FROM Case c WHERE Subject = 'Without a company'", { kinds: ['Case', 'Account', 'Name'] })
    expect(columns.map(({ column, title }: any) => [column, title])).toEqual([['Subject', 'Subject'], ['Account.Name', 'Account Name'], ['Owner.Name', 'Name']])
    expect(rows).toEqual([{ record: expect.stringMatching(/^500/), cells: ['Without a company', null, 'Mia Member'] }])
  })
  test('finds records with others and without', async () => {
    const kinds = ['Account', 'Opportunity']
    const by = (how: string) => cells(`SELECT Name FROM Account WHERE Name LIKE '%Mill%' AND Id ${how} (SELECT AccountId FROM Opportunity WHERE StageName = 'Prospecting')`, { kinds })
    expect(await by('IN')).toEqual([['North Mill']])
    expect(await by('NOT IN')).toEqual([["South's Mill 100%"]])
    await refused('SELECT Name FROM Account WHERE Id IN (SELECT Name FROM Opportunity)', 'no number of a record')
    await refused('SELECT Name, (SELECT Name FROM Opportunities) FROM Account', 'on their own')
  })
  test('says what cannot be asked, in words that help', async () => {
    for (const [question, words] of [
      ['SELECT FIELDS(ALL) FROM Account', 'Name each field'], ['SELECT TYPEOF Owner WHEN User THEN Email END FROM Case', 'Name each field'], ['SELECT Name FROM Account, Contact', 'Only one kind'], ['SELECT Name FROM Account WHERE Name = BillingCity', 'cannot compare two fields'],
      ['SELECT Name FROM Account WHERE Name = "x"', 'a sign that SOQL does not know'], ["SELECT Name FROM Account WHERE Name = 'x", 'has no end'], ['SELECT Name, name FROM Account', 'twice'], ['SELECT SUM(Name) FROM Account', 'nobody can add it up'], ['SELECT SLEEP(5) FROM Account', 'cannot stand here'],
      ['SELECT BillingAddress FROM Account', 'BillingCity'], ['SELECT Name FROM Account LIMIT 5.5', 'a whole number'], ['SELECT SUM(AnnualRevenue) FROM Account LIMIT 5', 'one row'], [`SELECT Name FROM Account WHERE ${'('.repeat(40)}Name = 'x'${')'.repeat(40)}`, 'too many brackets'], ['SELECT Name FROM Account WHERE SUM(NumberOfEmployees) > 5', 'cannot stand here'],
    ] as const) await refused(question, words, { kinds: ['Account', 'Contact', 'Case', 'User'] })
  })
})

describe('sums', () => {
  const kinds = ['Opportunity', 'Account']
  test('for each group, with names that the question gives', async () => {
    const { columns, rows, isCut } = await read(`SELECT Account.Name, StageName state, SUM(Amount) total, COUNT(Id), MIN(CloseDate) FROM Opportunity WHERE ${MILLS} GROUP BY Account.Name, StageName ORDER BY Account.Name, SUM(Amount) DESC NULLS LAST`, { kinds })
    expect(columns).toEqual([{ column: 'Account.Name', title: 'Account Name', type: 'text' }, { column: 'state', title: 'Stage', type: 'choice' }, { column: 'total', title: 'SUM(Amount)', type: 'amount' }, { column: 'COUNT(Id)', title: 'COUNT(Record ID)', type: 'integer' }, { column: 'MIN(CloseDate)', title: 'MIN(Close Date)', type: 'date' }])
    expect(rows).toEqual([['North Mill', 'Prospecting', '9000 EUR', '1', '2027-06-30'], ['North Mill', 'Closed Won', '350.5 EUR', '2', '2027-01-15'], ["South's Mill 100%", 'Closed Won', '40 EUR', '1', '2027-02-01'], ["South's Mill 100%", 'Closed Lost', null, '1', '2026-11-05']].map((all) => ({ record: null, cells: all })))
    expect(isCut).toBe(false)
  })
  test('for each month, with only the groups that somebody wants, and with a line for all', async () => {
    expect(await cells(`SELECT CALENDAR_YEAR(CloseDate), CALENDAR_MONTH(CloseDate), SUM(Amount) FROM Opportunity WHERE ${MILLS} GROUP BY CALENDAR_YEAR(CloseDate), CALENDAR_MONTH(CloseDate) HAVING SUM(Amount) > 50 ORDER BY CALENDAR_YEAR(CloseDate), CALENDAR_MONTH(CloseDate)`, { kinds })).toEqual([['2027', '1', '100 EUR'], ['2027', '2', '290.5 EUR'], ['2027', '6', '9000 EUR']])
    const lines = await cells(`SELECT StageName, GROUPING(StageName), COUNT(Id) FROM Opportunity WHERE ${MILLS} GROUP BY ROLLUP(StageName)`, { kinds })
    expect(lines).toContainEqual([null, '1', '5'])
    expect(lines).toContainEqual(['Closed Won', '0', '3'])
  })
  test('of all in one row, and only how many', async () => {
    expect(await cells(`SELECT SUM(Amount), AVG(Amount), MAX(Amount), COUNT(Amount), COUNT_DISTINCT(AccountId) FROM Opportunity WHERE ${MILLS}`, { kinds })).toEqual([['9390.5 EUR', '2347.625 EUR', '9000 EUR', '4', '2']])
    expect(await read(`SELECT COUNT() FROM Opportunity WHERE ${MILLS}`, { kinds })).toEqual({ kind: 'Opportunity', columns: [], rows: [], count: 5, isCut: false })
  })
  test('of several currencies are in that of the company, and each record keeps its own', async () => {
    await world.apps.do('salesforce', 'currency', { code: 'USD', rate: 2 })
    await make('Opportunity', { Name: 'Overseas', AccountId: north, StageName: 'Closed Won', Amount: 500, CurrencyIsoCode: 'USD', CloseDate: '2027-01-20' })
    expect(await cells(`SELECT SUM(Amount) FROM Opportunity WHERE ${MILLS} AND StageName = 'Closed Won'`, { kinds })).toEqual([['640.5 EUR']])
    const { rows, columns } = await read(`SELECT Name, Amount FROM Opportunity WHERE Name IN ('Overseas', 'Paper') ORDER BY Name`)
    expect(rows.map((row: any) => row.cells)).toEqual([['Overseas', '500 USD'], ['Paper', '100 EUR']])
    expect(columns).toHaveLength(2)
    expect((await cells("SELECT Name FROM Opportunity WHERE Amount > EUR200 AND CloseDate = 2027-01-20")).flat()).toEqual(['Overseas'])
  })
})

describe('many rows', () => {
  test('come as far as somebody asks, and the answer says that there are more', async () => {
    for (let n = 0; n < 230; n++) await make('Lead', { LastName: `Lead ${String(n).padStart(3, '0')}`, Company: 'Many', Status: 'Open - Not Contacted' })
    const question = "SELECT LastName FROM Lead WHERE Company = 'Many' ORDER BY LastName"
    const first = await read(question)
    expect(first.rows).toHaveLength(200)
    expect(first).toMatchObject({ isCut: true, count: null })
    expect(await read(question, { rows: 230 })).toMatchObject({ isCut: false, rows: { length: 230 } })
    expect(await read(question, { rows: 229 })).toMatchObject({ isCut: true, rows: { length: 229 } })
    // its own limit is an answer that is whole
    expect(await read(`${question} LIMIT 3 OFFSET 200`)).toMatchObject({ isCut: false, rows: [{ cells: ['Lead 200'] }, { cells: ['Lead 201'] }, { cells: ['Lead 202'] }] })
    const groups = 'SELECT LastName, COUNT(Id) FROM Lead WHERE Company = \'Many\' GROUP BY LastName'
    expect(await read(groups, { rows: 100 })).toMatchObject({ isCut: true, rows: { length: 100 } })
  })
})
