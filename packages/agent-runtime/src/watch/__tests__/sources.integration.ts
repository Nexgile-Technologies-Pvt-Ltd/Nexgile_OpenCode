/** The daily look at a real database, a service and a folder of documents, with a clock that the test moves. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { deleteOldNotices, endToolChange, noteTrouble, putIdentity, putToolChange, setEntryState } from '../../store/index.ts'
import { confirmEntry, SourceWatch, type Confirmation } from '../index.ts'
import { settleEntry } from '../states.ts'
import { connected } from '../../connectors/http/__tests__/world.ts'
import { openShop, SECRET } from '../../connectors/sql/__tests__/world.ts'
import { DAY, financePackage, HOUR, MINUTE, openapiOf, POLICY, sourcesWorld, withEntries, type SourcesWorld } from './sources-world.ts'

let w: SourcesWorld
beforeAll(async () => { w = await sourcesWorld() }, 60_000)
beforeEach(() => w.reset())
afterAll(() => w?.close())

const alter = (text: string) => w.shop.admin.query(text)
const outdated = async () => (await w.states()).filter(({ state }) => state === 'outdated').map(({ entry }) => entry)
const NOTHING = { looked: 3, failed: 0, stopped: 0, asked: 0, freed: 0, told: 0 }
const IDLE = { ...NOTHING, looked: 0 }

describe('a look that finds nothing', () => {
  test('changes nothing and tells nobody, and the next one comes after a day', async () => {
    expect(await w.round()).toEqual(NOTHING)
    expect(w.asked.toSorted()).toEqual(['/openapi.json', 'erp'])
    w.clock.forward(DAY - 1)
    expect(await w.round()).toEqual(IDLE)
    w.clock.forward(1)
    expect(await w.round()).toEqual(NOTHING)
    expect([await w.states(), await w.findings(), await w.troubles(), await w.events(), w.mails, w.logged]).toEqual([[], [], [], [], [], []])
  })
  test('is what a new column, a new table, a new operation, a new field that nobody has to send and more text are', async () => {
    await w.round()
    await alter('alter table finance.invoices add column paid_on date; create table finance.more (id int); comment on table finance.customers is $$People$$')
    w.openapi = openapiOf(({ paths, refund, answer }) => {
      paths['/more'] = { get: { responses: { 200: { description: 'x' } } } }
      refund.properties.reason = { type: 'string' }
      answer.properties.bookedOn = { type: 'string' }
    })
    await w.document('refund-policy.pdf.md', `${POLICY}\n# Vouchers\n\nA voucher holds for a year.\n`)
    w.clock.forward(DAY)
    expect(await w.round()).toEqual(NOTHING)
    expect([await w.findings(), await w.troubles(), w.mails]).toEqual([[], [], []])
  })
  test('a new version of an entry is looked at with the next round, and not after a day', async () => {
    await w.round()
    w.packages = [withEntries(financePackage(), { objects: { customer: { title: 'Customer', table: 'finance.customers', source: { kind: 'database', ref: 'erp' }, key: ['id'], fields: { id: { type: 'string' } } } } })]
    w.clock.forward(MINUTE)
    expect(await w.round()).toEqual({ ...NOTHING, looked: 1 })
    expect(await w.round()).toEqual(IDLE)
    // the same entry with other words: its content has another digest
    w.packages = [withEntries(financePackage(), { objects: { invoice: { title: 'Bill' } } })]
    expect(await w.round()).toEqual({ ...NOTHING, looked: 1 })
    // the same content under another name
    w.packages = w.packages.map((pkg) => ({ ...pkg, manifest: { ...pkg.manifest, name: 'returns' } }))
    expect(await w.round()).toEqual(NOTHING)
  })
  test('nothing is asked after the program was told to end', async () => {
    expect(await w.watch.round('finance', AbortSignal.abort())).toEqual(IDLE)
    expect([w.asked, await w.looks()]).toEqual([[], []])
  })
  test('a query that a person wrote is asked for only at the connection of its read', async () => {
    const asked: Record<string, string[]> = {}
    const watch = new SourceWatch({ ...w.deps, lookAtDatabase: async (_, connection, { queries }) => { asked[connection] = queries.map(({ operation }) => String(operation.query)); return { ok: false, code: 'x', message: 'x' } } })
    const pkg = withEntries(financePackage(), { reads: { sums: { connection: 'erp', call: { query: 'select 1 as one', limit: 1 }, source: { kind: 'database', ref: 'erp2', place: 'finance.invoices' }, input: { type: 'object', properties: {} }, output: { type: 'object', properties: {} } } } })
    pkg.connections!.connections.erp2 = pkg.connections!.connections.erp!
    w.packages = [pkg]
    await watch.round('finance')
    expect(asked).toEqual({ erp: ['select 1 as one'], erp2: [] })
  })
})

describe('a read with a query that a person wrote', () => {
  /** `note` need not be there: without its column, the read goes on and leaves it out. */
  const OPEN = { title: 'Open bills', connection: 'erp', call: { query: 'select * from finance.open_bills', limit: 10 }, source: { kind: 'database', ref: 'erp', place: 'finance.invoices' }, input: { type: 'object', properties: {} }, output: { type: 'array', items: { type: 'object', properties: { billId: { type: 'string' }, note: { type: 'string', nullable: true } }, required: ['billId'] } } }
  const view = (columns: string) => alter(`drop view if exists finance.open_bills; create view finance.open_bills as select ${columns} from finance.invoices; grant select on finance.open_bills to ${w.shop.reader}`)
  beforeEach(async () => {
    await view('id as billid, note, status, total')
    w.packages = [withEntries(financePackage(), { objects: { invoice: null }, reads: { open: OPEN } })]
    expect(await w.round()).toEqual(NOTHING)
    w.clock.forward(DAY)
  })
  test('stops when a view gives a column no more that it takes, says which one it may be now, and goes on when it is there again', async () => {
    await view('id as billid, note as remark, status, total')
    expect(await w.round()).toEqual({ ...NOTHING, stopped: 1, told: 1 })
    expect(await outdated()).toEqual(['read/open'])
    expect(w.mails[0]!.text).toContain('The column "note" that the query of "Open bills" gives is gone. Perhaps it is "remark" now: that is new, and also "text".')
    await view('note, id as billid')
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ freed: 1, stopped: 0 })
  })
  test('does not care what happens to the other columns of the view', async () => {
    await view('id as billid, note, total::text as total, current_date as today')
    expect(await w.round()).toEqual(NOTHING)
    expect([await w.states(), await w.findings(), w.mails]).toEqual([[], [], []])
  })
  test('stops when two columns have one name, because then every read is refused', async () => {
    w.packages = [withEntries(financePackage(), { objects: { invoice: null }, reads: { open: { ...OPEN, call: { query: 'select b.*, c.name from finance.open_bills b left join finance.customers c on c.id = b.billid', limit: 10 } } } })]
    expect(await w.round()).toMatchObject({ stopped: 0, asked: 0 })
    await view('id as billid, note, status as name')
    w.clock.forward(DAY)
    expect(await w.round()).toMatchObject({ stopped: 1, told: 1 })
    expect(w.mails[0]!.text).toContain('Two columns that the query of "Open bills" gives have the name "name", so each read is refused.')
  })
  test('whose output has a field that its query never gave: the owner is asked, or the entry stops when the field has to be there', async () => {
    const withField = (...required: string[]) => ({ ...OPEN, output: { ...OPEN.output, items: { ...OPEN.output.items, properties: { ...OPEN.output.items.properties, region: { type: 'string' } }, required } } })
    w.packages = [withEntries(financePackage(), { objects: { invoice: null }, reads: { maybe: withField('billId'), never: withField('billId', 'region') } })]
    expect(await w.round()).toMatchObject({ stopped: 1, asked: 1 })
    expect(await outdated()).toEqual(['read/never'])
  })
})

describe('a part that is gone or of another sort stops the entry at the next look', () => {
  test('a column with a new name: the owner reads the column, the entry and the three workflows', async () => {
    await w.round()
    await alter('alter table finance.invoices rename column total to amount')
    w.clock.forward(DAY)
    expect(await w.round()).toEqual({ ...NOTHING, stopped: 1, told: 1 })
    expect(await w.states()).toMatchObject([{ package: 'refunds', entry: 'object/invoice', state: 'outdated', changedBy: 'watch:database', digest: w.packages[0]!.objects.invoice!.approved!.digest, changedAt: w.at(), reason: expect.stringContaining('"total"') }])
    const [{ subject, text, to }] = w.mails as [(typeof w.mails)[0]]
    expect([to, subject, w.mails.length]).toEqual(['cora@acme.test', 'Finance: entries of the business map need you', 1])
    expect(text).toBe(`The sources of these entries of the business map are not as they were when the entries were approved. Say whether each one is still right, or have it changed.

Not used any more:
- "Invoice" (object/invoice): The column "total" of the table "finance.invoices" is gone. Perhaps it is "amount" now: that is new, and also "decimal". Used by the workflows "Refund a customer", "Close a month", "Answer letters".

https://agents.example.com/areas/finance/sources

Everything that waits for you in Finance: https://agents.example.com/areas/finance/inbox

This email was sent by a program. Nobody reads a reply to it: what you decide, you decide on the page.
`)
    expect(await w.troubles()).toMatchObject([{ code: 'map.stopped', about: { kind: 'database', source: 'erp' }, message: expect.stringContaining('"object/invoice" of the package "refunds" (owner: finance-head)') }])
    expect(await w.events()).toEqual(['map.stopped {"kind":"database","source":"erp","entries":[{"entry":"object/invoice","package":"refunds"}]}'])
    expect(w.logged).toEqual([['source_changed', { area: 'finance', kind: 'database', source: 'erp', stopped: 1, asked: 0 }]])
    // looked at every half hour now, and nobody hears of the same thing twice
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toEqual({ ...NOTHING, looked: 1 })
    expect(w.mails).toHaveLength(1)
  })
  test('a number whose formula names the column is stopped too, and its owner reads its name; one that does not name it goes on', async () => {
    const { invoiceId, total } = financePackage().objects.invoice!.fields
    const invoice = { questions: { connection: 'erp', rows: [] }, fields: { invoiceId: { ...invoiceId, agents_may: ['show'] }, total: { ...total, agents_may: ['add_up'] } } }
    const number = (formula: string, title: string) => ({ object: 'invoice', formula, title })
    w.packages = [withEntries(w.packages[0]!, { objects: { invoice }, numbers: { billed: number('sum(total)', 'Billed'), bills: number('count()', 'Bills') } })]
    await w.round()
    expect(await outdated()).toEqual([])
    await alter('alter table finance.invoices rename column total to amount')
    w.clock.forward(DAY)
    await w.round()
    expect((await outdated()).sort()).toEqual(['number/billed', 'object/invoice'])
    expect(w.mails[0]!.text).toContain('- "Billed" (number/billed): The column "total" of the table "finance.invoices" is gone. Perhaps it is "amount" now: that is new, and also "decimal".')
    await alter('alter table finance.invoices rename column amount to total')
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ freed: 2 })
    expect(await outdated()).toEqual([])
  })
  test('the last day of a number is near like the one of any entry', async () => {
    w.packages = [withEntries(w.packages[0]!, { numbers: { billed: { object: 'invoice', formula: 'count()', title: 'Billed', valid: { from: '2026-01-01', until: '2027-01-10' } } } })]
    await w.round()
    expect(w.mails[0]!.text).toContain('"Billed" (number/billed)')
    // and an older release, which open runs still use, is compared with the active one
    w.packages = [withEntries(w.packages[0]!, { numbers: { billed: { title: 'Billed, all', valid: { from: '2026-01-01', until: null } } } }), w.packages[0]!]
    w.clock.forward(DAY)
    await w.round()
    expect(w.logged.map(([event]) => event)).not.toContain('watch_failed')
  })
  test('and lets it be used again when the source is as it was', async () => {
    await w.round()
    await alter('alter table finance.invoices rename column total to amount')
    w.clock.forward(DAY)
    await w.round()
    await alter('alter table finance.invoices rename column amount to total')
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ looked: 1, freed: 1, stopped: 0 })
    expect(await w.states()).toMatchObject([{ entry: 'object/invoice', state: 'approved' }])
    // and the operators read nothing of it any more
    expect([await w.findings(), await w.troubles()]).toEqual([[], []])
    expect((await w.events())[0]).toStartWith('map.freed ')
    // from now on once a day again
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toEqual(IDLE)
    w.clock.forward(DAY)
    await w.round()
    expect(await w.states()).toMatchObject([{ state: 'approved', lookedAt: w.at(), digest: w.packages[0]!.objects.invoice!.approved!.digest }])
  })
  test('a column that comes back with other words is asked about, and used meanwhile', async () => {
    await w.round()
    await alter('alter table finance.invoices rename column total to amount')
    w.clock.forward(DAY)
    await w.round()
    await alter("alter table finance.invoices rename column amount to total; comment on column finance.invoices.total is 'With tax'")
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ asked: 1, freed: 1, told: 1 })
    expect(await outdated()).toEqual([])
    expect(await w.findings()).toMatchObject([{ state: 'asked', until: w.at(14 * DAY) }])
  })
  test('what a service does not say for a while is remembered', async () => {
    await w.round()
    const says = async (status: object) => {
      w.openapi = openapiOf(({ answer }) => { answer.properties.status = status })
      w.clock.forward(DAY)
      return await w.round()
    }
    expect(await says({})).toMatchObject({ stopped: 0 })
    expect(await says({ type: 'boolean' })).toMatchObject({ told: 1 })
  })
  test('a new version that is right frees the entry, and one that is wrong in the same way is told again', async () => {
    await alter('alter table finance.invoices drop column total')
    await w.round()
    const { invoiceId } = financePackage().objects.invoice!.fields
    w.packages = [withEntries(financePackage(), { objects: { invoice: { title: 'Bill' } } })]
    expect(await w.round()).toMatchObject({ looked: 1, stopped: 0, told: 1 })
    w.packages = [withEntries(financePackage(), { objects: { invoice: { fields: { invoiceId: invoiceId! } } } })]
    expect(await w.round()).toMatchObject({ looked: 1, freed: 1, told: 0 })
    expect(await w.states()).toMatchObject([{ state: 'approved', digest: w.packages[0]!.objects.invoice!.approved!.digest }])
  })
  const cases: Record<string, { change: () => Promise<unknown> | void; entries: string[]; says: string; kind: string }> = {
    'a column of another type': { change: () => alter('alter table finance.invoices alter column total type text'), entries: ['object/invoice'], says: 'text', kind: 'database' },
    'an operation that is gone': { change: () => { w.openapi = openapiOf(({ paths }) => { delete paths['/refunds']!.get }) }, entries: ['read/get-refund'], says: 'GET /refunds', kind: 'service' },
    'a field that the service needs now': { change: () => { w.openapi = openapiOf(({ refund }) => { refund.properties.reason = { type: 'string' }; refund.required.push('reason') }) }, entries: ['action/book-refund', 'action/book-small-refund', 'action/close-month', 'action/send-letter'], says: '"reason"', kind: 'service' },
    'a field of the answer with another type': { change: () => { w.openapi = openapiOf(({ answer }) => { answer.properties.status = { type: 'boolean' } }) }, entries: ['read/get-refund'], says: 'status', kind: 'service' },
    'a sentence that is not there any more': { change: () => w.document('refund-policy.pdf.md', POLICY.replace('500', '250')), entries: ['rule/refund-allowed'], says: '250 EUR', kind: 'document' },
  }
  for (const [name, { change, entries, says, kind }] of Object.entries(cases)) {
    test(name, async () => {
      await w.round()
      await change()
      w.clock.forward(DAY)
      expect(await w.round()).toMatchObject({ looked: 3, failed: 0, told: entries.length })
      const found = await outdated()
      for (const entry of entries) expect(found).toContain(entry)
      expect(w.mails).toHaveLength(1)
      expect(w.mails[0]!.text).toContain(says)
      expect(new Set<string>((await w.findings()).map((one) => one.kind))).toEqual(new Set([kind]))
    })
  }
  test('what is wrong at the very first look is told too', async () => {
    await alter('alter table finance.invoices drop column total')
    expect(await w.round()).toEqual({ ...NOTHING, stopped: 1, told: 1 })
    expect(await outdated()).toEqual(['object/invoice'])
  })
})

describe('a table that is gone for an hour', () => {
  test('is looked at again after 30 minutes, before anything changes', async () => {
    await w.round()
    await alter('alter table finance.invoices rename to invoices_old')
    w.clock.forward(DAY)
    expect(await w.round()).toEqual(NOTHING)
    expect(await w.findings()).toMatchObject([{ entry: 'object/invoice', state: 'waiting', until: w.at(30 * MINUTE) }])
    expect([await w.states(), w.mails, await w.troubles()]).toEqual([[], [], []])
    w.clock.forward(30 * MINUTE - 1)
    expect(await w.round()).toEqual(IDLE)
    await alter('alter table finance.invoices_old rename to invoices')
    w.clock.forward(1)
    expect(await w.round()).toEqual({ ...NOTHING, looked: 1 })
    expect([await w.states(), await w.findings(), w.mails]).toEqual([[], [], []])
  })
  test('and stops the entry when it is still gone then', async () => {
    await w.round()
    await alter('alter table finance.invoices rename to bills')
    w.clock.forward(DAY)
    await w.round()
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toEqual({ ...NOTHING, looked: 1, stopped: 1, told: 1 })
    expect(await outdated()).toEqual(['object/invoice'])
    await alter('alter table finance.bills rename to invoices')
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ freed: 1 })
    expect(await outdated()).toEqual([])
  })
})

describe('something else about a part is another one', () => {
  const comment = async () => {
    await w.round()
    await alter("comment on column finance.invoices.total is 'With tax'")
    w.clock.forward(DAY)
    return await w.round()
  }
  test('the owner is asked, and the entry stays in use for the time that the area sets', async () => {
    w.settings.confirmWithinDays = 3
    expect(await comment()).toEqual({ ...NOTHING, asked: 1, told: 1 })
    expect(await outdated()).toEqual([])
    expect(w.mails[0]!.text).toContain('Used until Friday, 8 January 2027 at 09:00 CET, and not after it without your word:\n- "Invoice" (object/invoice): The description of the column "total"')
    expect(w.mails[0]!.text).not.toContain('did not confirm')
    expect(await w.troubles()).toEqual([])

    w.clock.forward(3 * DAY - 1)
    expect(await w.round()).toMatchObject({ looked: 3, stopped: 0, asked: 0, told: 0 })
    w.clock.forward(1)
    // the time is over: this holds before the next look, and the source is looked at again
    expect(await w.round()).toMatchObject({ looked: 1, stopped: 1, told: 1 })
    expect(await w.states()).toMatchObject([{ state: 'outdated', reason: expect.stringMatching(/^Its owner did not confirm it in time\. The description/) }])
    expect(w.mails).toHaveLength(2)
    expect(w.mails[1]!.text).toContain('Not used any more:\n- "Invoice" (object/invoice): Its owner did not confirm it in time.')
    w.clock.forward(HOUR)
    expect(await w.round()).toMatchObject({ stopped: 0, told: 0 })
    expect(await outdated()).toEqual(['object/invoice'])
  })
  test('another change in this time is told again, and does not make the time longer', async () => {
    await comment()
    const until = (await w.findings())[0]!.until
    await alter("comment on column finance.invoices.total is 'Without tax'")
    w.clock.forward(DAY)
    expect(await w.round()).toMatchObject({ asked: 1, told: 1 })
    expect(await w.findings()).toMatchObject([{ state: 'asked', until }])
    await alter('alter table finance.invoices drop column total')
    w.clock.forward(DAY)
    expect(await w.round()).toMatchObject({ stopped: 1, told: 1 })
    expect(w.mails).toHaveLength(3)
  })
  test('a new version of the entry, made after the change, is right', async () => {
    await comment()
    w.packages = [withEntries(financePackage(), { objects: { invoice: { title: 'Bill, with tax' } } })]
    expect(await w.round()).toEqual({ ...NOTHING, looked: 1 })
    expect(await w.findings()).toEqual([])
  })
  test('and nothing is left when the source is as it was', async () => {
    await comment()
    await alter('comment on column finance.invoices.total is null')
    w.clock.forward(DAY)
    expect(await w.round()).toEqual(NOTHING)
    expect(await w.findings()).toEqual([])
  })
})

test('300 entries that change at once are one email with a list', async () => {
  const many = Object.fromEntries(Array.from({ length: 300 }, (_, n) => [`bill-${n}`, { title: `Bill ${n}`, table: 'finance.invoices', source: { kind: 'database', ref: 'erp' }, key: ['id'], fields: { id: { type: 'string' }, total: { type: 'string', format: 'decimal' } } }]))
  w.packages = [withEntries(financePackage(), { objects: many })]
  await w.round()
  await alter('alter table finance.invoices rename column total to amount')
  w.clock.forward(DAY)
  expect(await w.round()).toMatchObject({ stopped: 301, told: 301 })
  expect(w.mails).toHaveLength(1)
  const lines = w.mails[0]!.text.split('\n')
  expect(lines.filter((line) => line.startsWith('- '))).toHaveLength(20)
  expect(lines).toContain('And 281 more.')
  expect(await outdated()).toHaveLength(301)
  expect(await w.troubles()).toHaveLength(1)
  expect(await w.events()).toHaveLength(4)
  w.clock.forward(30 * MINUTE)
  await w.round()
  expect(w.mails).toHaveLength(1)
}, 20_000)

describe('the last day of an entry', () => {
  const until = (day: string) => withEntries(financePackage(), { rules: { 'another-rule': { title: 'Summer rule', valid: { from: '2026-01-01', until: day } } } })
  test('holds until its end in the time zone of the area', async () => {
    w.packages = [until('2027-01-04')]
    w.clock.at = Date.parse('2027-01-04T22:59:59Z')
    await w.round()
    expect(await outdated()).toEqual([])
    w.mails.length = 0
    w.clock.at = Date.parse('2027-01-04T23:00:00Z')
    expect(await w.round()).toMatchObject({ stopped: 1, told: 1 })
    expect(await w.states()).toMatchObject([{ entry: 'rule/another-rule', state: 'outdated', reason: 'Its last day was 2027-01-04.', changedBy: 'watch:dates' }])
    // the email that said a second ago that the day is near was the first one, and what comes after it is collected for ten minutes
    w.clock.forward(10 * MINUTE)
    await w.round()
    expect(w.mails[0]!.text).toContain('Not used any more:\n- "Summer rule" (rule/another-rule): Its last day was 2027-01-04.')
    expect(await w.troubles()).toMatchObject([{ code: 'map.stopped', about: { kind: 'dates' }, message: expect.stringMatching(/^The last day of these entries of the business map is over, so they are not used until a new version of the package names a later one\./) }])
    w.clock.forward(DAY)
    expect(await w.round()).toMatchObject({ stopped: 0, told: 0 })
  })
  test('is another one in a new version, which is used at once', async () => {
    w.packages = [until('2027-01-03')]
    await w.round()
    w.packages = [until('2028-12-31'), until('2027-01-03')]
    expect(await w.round()).toMatchObject({ freed: 1 })
    expect(await w.states()).toMatchObject([{ state: 'approved' }])
    expect(await w.findings()).toEqual([])
  })
  test('is told again for a new version that is over too', async () => {
    w.packages = [until('2027-01-03')]
    await w.round()
    w.packages = [withEntries(until('2027-01-03'), { rules: { 'another-rule': { title: 'Another title', valid: { from: '2026-01-01', until: '2027-01-03' } } } })]
    expect(await w.round()).toMatchObject({ stopped: 0, told: 1 })
  })
})

describe('the last day of an entry comes (#1680)', () => {
  const entry = (day: string | null, more: object = {}) => ({ title: 'Summer rule', valid: { from: '2026-01-01', until: day }, ...more })
  const until = (day: string | null, more: object = {}, version = '1.0.0') => {
    const pkg = withEntries(financePackage(), { rules: { 'another-rule': entry(day, more) } })
    return { ...pkg, manifest: { ...pkg.manifest, version } }
  }
  const MESSAGE = '2027-01-18 is the last day of these entries of the business map in the package "refunds". After it, each step that needs one of them fails, until a new version with a later day is active. "rule/another-rule" (owner: finance-head).'
  const near = { code: 'map.ends_soon', about: { package: 'refunds', until: '2027-01-18' }, message: expect.stringContaining(MESSAGE), times: 1 }

  test('its owner and the operators hear of it 14 days before, once, and once more when it is over', async () => {
    w.packages = [until('2027-01-18')]
    // the fourteenth day before it begins in Berlin at 23:00 UTC
    w.clock.at = Date.parse('2027-01-03T22:59:59Z')
    expect(await w.round()).toMatchObject({ asked: 0, told: 0 })
    expect([await w.findings(), await w.troubles(), w.mails]).toEqual([[], [], []])
    w.clock.at = Date.parse('2027-01-03T23:00:00Z')
    expect(await w.round()).toMatchObject({ asked: 1, stopped: 0, freed: 0, told: 1 })
    // it is used until then
    expect(await w.states()).toEqual([])
    expect(await w.findings()).toMatchObject([{ entry: 'rule/another-rule', kind: 'dates', source: '', state: 'asked', until: '2027-01-18T23:00:00.000Z', changes: [{ effect: 'maybe', code: 'ends', text: 'Its last day is 2027-01-18.' }] }])
    expect(w.mails.map(({ to }) => to)).toEqual(['cora@acme.test'])
    expect(w.mails[0]!.subject).toBe('Finance: entries of the business map need you')
    expect(w.mails[0]!.text).toStartWith(`The last day of these entries of the business map is near, or it is over. Nobody can say here that they are still right: have a new version of the package made that names a later day.

Used to the end of the last day, and not after it until a new version names a later one:
- "Summer rule" (rule/another-rule): Its last day is 2027-01-18.
`)
    expect(await w.troubles()).toMatchObject([near])
    expect(await w.events()).toEqual(['map.asked {"entries":[{"entry":"rule/another-rule","package":"refunds"}]}'])

    for (let day = 0; day < 14; day++) {
      w.clock.forward(DAY)
      expect(await w.round()).toMatchObject({ asked: 0, stopped: 0, told: 0 })
    }
    expect([w.mails.length, await w.troubles(), await outdated()]).toMatchObject([1, [near], []])
    w.clock.forward(DAY)
    expect(await w.round()).toMatchObject({ asked: 0, stopped: 1, told: 1 })
    expect(w.mails[1]!.text).toContain('\n\nNot used any more:\n- "Summer rule" (rule/another-rule): Its last day was 2027-01-18.')
    // it is another trouble now, and stands there once
    expect(await w.troubles()).toMatchObject([{ code: 'map.stopped' }])
    expect(await outdated()).toEqual(['rule/another-rule'])
  })

  test('the email and the list say who uses the entry', async () => {
    w.packages = [withEntries(financePackage(), { rules: { 'refund-allowed': { valid: { from: '2026-01-01', until: '2027-01-10' } } } })]
    await w.round()
    const users = 'Used by the workflows "Refund a customer", "Close a month", "Answer letters".'
    expect(w.mails[0]!.text).toContain(`- "Refund limit" (rule/refund-allowed): Its last day is 2027-01-10. ${users}`)
    expect((await w.troubles())[0]!.message).toContain(`"rule/refund-allowed" (owner: finance-head). ${users}`)
  })

  test('it is 14 days, however long the area gives its owners to say that an entry is still right', async () => {
    for (const days of [1, 365]) {
      await w.reset()
      w.settings.confirmWithinDays = days
      w.packages = [until('2027-01-19')]
      expect(await w.round()).toMatchObject({ asked: 0, told: 0 })
      w.clock.forward(DAY)
      expect(await w.round()).toMatchObject({ asked: 1, told: 1 })
      w.clock.forward(DAY)
      expect(await w.findings()).toMatchObject([{ state: 'asked', until: '2027-01-19T23:00:00.000Z' }])
      expect(await w.round()).toMatchObject({ asked: 0, stopped: 0, told: 0 })
    }
  })

  test('a new version with a later day comes in time: nobody is told that it is repaired, and nothing is left of it', async () => {
    w.packages = [until('2027-01-18')]
    await w.round()
    w.packages = [until('2028-01-18', {}, '1.0.1'), until('2027-01-18')]
    expect(await w.round()).toMatchObject({ freed: 0, told: 0 })
    expect([await w.findings(), await w.troubles(), await w.states(), w.mails.length]).toEqual([[], [], [], 1])
    w.clock.forward(30 * DAY)
    await w.round()
    expect([await w.findings(), await w.troubles(), await w.states(), w.mails.length]).toEqual([[], [], [], 1])
  })

  test('an operator goes back to the version before, whose last day is near: that is said again, and going forward again ends it', async () => {
    w.packages = [until('2027-01-18')]
    await w.round()
    w.packages = [until('2028-01-18', {}, '1.0.1')]
    await w.round()
    expect([await w.troubles(), w.mails.length]).toEqual([[], 1])
    w.clock.forward(DAY)
    w.packages = [until('2027-01-18')]
    expect(await w.round()).toMatchObject({ asked: 1, told: 1 })
    expect(await w.troubles()).toMatchObject([{ code: 'map.ends_soon', about: { until: '2027-01-18' }, times: 1 }])
    expect(w.mails).toHaveLength(2)
    w.packages = [until('2028-01-18', {}, '1.0.1')]
    await w.round()
    expect([await w.findings(), await w.troubles(), w.mails.length]).toEqual([[], [], 2])
  })

  test('it is near already when the release becomes active, also when the entry begins and ends today', async () => {
    w.packages = [withEntries(financePackage(), { rules: { 'another-rule': { title: 'Only today', valid: { from: '2027-01-04', until: '2027-01-04' } } } })]
    expect(await w.round()).toMatchObject({ asked: 1, stopped: 0, told: 1 })
    expect(await w.findings()).toMatchObject([{ state: 'asked', until: '2027-01-04T23:00:00.000Z' }])
    w.clock.at = Date.parse('2027-01-04T23:00:00Z')
    expect(await w.round()).toMatchObject({ asked: 0, stopped: 1, told: 1 })
  })

  test('another day that is near too is news, and the same day in another version is none', async () => {
    w.packages = [until('2027-01-18')]
    await w.round()
    const [first] = await w.findings()
    w.clock.forward(DAY)
    w.packages = [until('2027-01-18', { title: 'Winter rule' }, '1.0.1')]
    expect(await w.round()).toMatchObject({ asked: 0, told: 0 })
    expect(await w.findings()).toMatchObject([{ title: 'Winter rule', foundAt: first!.foundAt, toldAt: first!.toldAt }])
    w.packages = [until('2027-01-12', {}, '1.0.2')]
    expect(await w.round()).toMatchObject({ asked: 1, told: 1 })
    expect(w.mails).toHaveLength(2)
    expect(await w.troubles()).toMatchObject([{ about: { until: '2027-01-12' }, times: 1 }])
    // from a day that was over to one that is near
    w.packages = [until('2027-01-04', {}, '1.0.3')]
    expect(await w.round()).toMatchObject({ stopped: 1 })
    w.packages = [until('2027-01-08', {}, '1.0.4')]
    expect(await w.round()).toMatchObject({ asked: 1, freed: 1, told: 1 })
    expect(await outdated()).toEqual([])
  })

  test('what an operator has seen comes back only when it says something else', async () => {
    const both = (rule: string | null, object: string | null) => withEntries(until(rule), { objects: { invoice: { valid: { from: '2026-01-01', until: object } } } })
    w.packages = [both('2027-01-18', '2027-01-18')]
    await w.round()
    const [one] = await w.troubles()
    expect(one!.message).toContain('"object/invoice"')
    const seen = async (times: number) => w.t.store.inArea('finance', (tx) => noteTrouble(tx, one!.id, { by: 'otto', at: w.clock.now(), times }))
    expect(await seen(1)).toBe(true)
    w.clock.forward(DAY)
    await w.round()
    expect(await w.troubles()).toEqual([])
    w.packages = [both('2027-01-18', null)]
    await w.round()
    expect(await w.troubles()).toMatchObject([{ ...near, times: 2 }])
    expect((await w.troubles())[0]!.message).not.toContain('object/invoice')
    // a third version gives it more time and a fourth one takes that back: it is a new one
    w.packages = [until(null)]
    await w.round()
    w.packages = [until('2027-01-18')]
    await w.round()
    expect(await w.troubles()).toMatchObject([near])
  })

  test('nobody has the role of the owner: the operators read that too', async () => {
    w.packages = [until('2027-01-18', { owner: 'role:gardener' })]
    expect(await w.round()).toMatchObject({ asked: 1, told: 1 })
    expect(w.mails).toEqual([])
    expect((await w.troubles()).map(({ code, about }) => [code, about]).toSorted()).toEqual([['map.ends_soon', { package: 'refunds', until: '2027-01-18' }], ['map.nobody', { owner: 'gardener' }]])
  })

  test('several programs look at the same moment: one email, and one line in the list', async () => {
    w.packages = [until('2027-01-18')]
    const rounds = await Promise.all(Array.from({ length: 6 }, () => new SourceWatch(w.deps).round('finance')))
    expect([rounds.reduce((sum, { asked }) => sum + asked, 0), rounds.reduce((sum, { told }) => sum + told, 0)]).toEqual([1, 1])
    await w.round()
    expect(w.mails).toHaveLength(1)
    expect(await w.troubles()).toMatchObject([near])
  })

  test('open runs of an older release have less time than the active one: the operators hear of it only when its days do not count for them', async () => {
    const older = (more: object = {}) => until('2027-01-18', more)
    // the same with a later day: the gateway goes by that one
    w.packages = [until(null, {}, '1.1.0'), older()]
    expect(await w.round()).toMatchObject({ asked: 0, told: 0 })
    expect(await w.troubles()).toEqual([])
    w.packages = [until(null, { description: 'Only for customers from this country.' }, '1.1.0'), older()]
    expect(await w.round()).toMatchObject({ asked: 0, told: 0 })
    const message = 'Runs of refunds 1.0.0 that are still open need these entries. The active version has them for longer, but says something else there too, so its days do not count for these runs: after the last day, each of their steps that needs such an entry fails. "rule/another-rule" until 2027-01-18.'
    const stays = [{ code: 'map.ends_soon', about: { package: 'refunds', version: '1.0.0' }, message, times: 1 }]
    expect(await w.troubles()).toMatchObject(stays)
    // also when it is over, as long as one of these runs is open
    w.clock.forward(20 * DAY)
    await w.round()
    expect([await w.troubles(), w.mails]).toMatchObject([stays, []])
    w.packages = [w.packages[0]!]
    await w.round()
    expect(await w.troubles()).toEqual([])
    // the active one is the older one again, with the earlier day: that one is told as the day of an entry in use
    w.packages = [until('2027-01-30'), until(null, {}, '1.1.0')]
    expect(await w.round()).toMatchObject({ asked: 1, told: 1 })
    expect(await w.troubles()).toMatchObject([{ about: { package: 'refunds', until: '2027-01-30' } }])
  })

  test('hundreds of entries end on one day: one email and one line, and both say how many more there are', async () => {
    const many = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`rule-${String(index).padStart(3, '0')}`, { ...financePackage().rules['another-rule']!, ...entry('2027-01-18') }]))
    w.packages = [withEntries(financePackage(), { rules: many })]
    expect(await w.round()).toMatchObject({ asked: 300, told: 300 })
    expect(w.mails).toHaveLength(1)
    expect(w.mails[0]!.text).toContain('\nAnd 280 more.')
    const troubles = await w.troubles()
    expect(troubles).toHaveLength(1)
    expect(troubles[0]!.message).toEndWith(' And 290 more.')
  }, 20_000)
})

describe('a source that cannot be read is no change', () => {
  test('and after three days its owners and the operators hear of it once', async () => {
    await w.round()
    w.openapi = { status: 503 }
    w.clock.forward(DAY)
    expect(await w.round()).toEqual({ ...NOTHING, failed: 1 })
    expect(await w.looks()).toMatchObject([{ source: 'erp', failures: 0 }, { source: 'refund-policy.pdf' }, { source: 'ledgerly', failures: 1, why: expect.stringContaining('503'), nextAt: w.at(HOUR) }])
    w.clock.forward(DAY)
    await w.round()
    w.clock.forward(DAY - 1)
    await w.round()
    expect([await w.states(), await w.troubles(), w.mails]).toEqual([[], [], []])
    w.clock.forward(HOUR)
    await w.round()
    expect(w.mails.map(({ to }) => to).toSorted()).toEqual(['cora@acme.test', 'otto@acme.test'])
    expect(w.mails[0]!.subject).toBe('Finance: nobody can look at a source of the business map')
    expect(w.mails[0]!.text).toStartWith('Nobody could look at a source of the business map for days, so nobody notices when an entry that rests on it is not right any more.\nThe service "ledgerly", not seen since Monday, 4 January 2027 at 09:00 CET\nhttps://agents.example.com/areas/finance/sources\n')
    expect(await w.troubles()).toMatchObject([{ code: 'map.no_look', about: { kind: 'service', source: 'ledgerly' }, times: 1 }])
    w.clock.forward(2 * DAY)
    await w.round()
    expect(w.mails).toHaveLength(2)
    // it answers again, and a later failure is a new one
    w.openapi = openapiOf()
    w.clock.forward(HOUR)
    await w.round()
    expect((await w.looks()).every(({ failures, messageId }) => failures === 0 && messageId === null)).toBe(true)
    expect(await w.troubles()).toEqual([])
    w.openapi = 'no description at all'
    for (let day = 0; day < 4; day++) {
      w.clock.forward(DAY)
      await w.round()
    }
    expect(w.mails).toHaveLength(4)
    expect(w.mails[3]!.text).toContain('not seen since Saturday, 9 January 2027')
    expect(await w.troubles()).toMatchObject([{ code: 'map.no_look', times: 1 }])
    // no entry rests on it any more
    w.packages = []
    await w.round()
    expect(await w.troubles()).toEqual([])
  })
  test('nobody has written where the documents are, or the database shows nothing', async () => {
    const folder = w.settings.documentsFolder
    w.settings.documentsFolder = null
    const watch = new SourceWatch({ ...w.deps, lookAtDatabase: async () => ({ ok: true, now: { engine: 'sqlserver', tables: [], described: new Map() }, queries: new Map() }) })
    expect(await watch.round('finance')).toEqual({ ...NOTHING, failed: 2 })
    expect((await w.looks()).map(({ why, isNotSetUp }) => [why, isNotSetUp])).toEqual([['The account of the connection "erp" sees no table at all.', false], ['The settings of the area name no folder with documents.', true], [null, false]])
    expect([await w.findings(), await w.states()]).toEqual([[], []])
    // somebody writes it, and it is the wrong folder: now it is a failure. With the right one it is none
    const documents = async () => { w.clock.forward(HOUR); await w.round(); return (await w.looks()).filter(({ kind }) => kind === 'document').map(({ failures, isNotSetUp }) => [failures, isNotSetUp]) }
    w.settings.documentsFolder = '/nowhere'
    expect(await documents()).toEqual([[2, false]])
    w.settings.documentsFolder = null
    expect(await documents()).toEqual([[3, true]])
    w.settings.documentsFolder = folder
    expect(await documents()).toEqual([[0, false]])
  })
  test('the connection of a service does not say where the service describes itself', async () => {
    const { connector } = connected({ url: 'http://127.0.0.1:1' })
    const watch = new SourceWatch({ ...w.deps, descriptionOf: (_, __, signal) => connector.description('finance', 'ledger', signal) })
    expect(await watch.round('finance')).toEqual({ ...NOTHING, failed: 1 })
    expect((await w.looks()).filter(({ failures }) => failures > 0)).toMatchObject([{ kind: 'service', source: 'ledgerly', isNotSetUp: true, why: expect.stringContaining('"openapi"') }])
    expect([await w.findings(), await w.states(), await w.troubles()]).toEqual([[], [], []])
  })
  test('an entry of which the source says nothing is one trouble, and its state stays', async () => {
    await w.round()
    await alter(`revoke select on finance.invoices from ${w.shop.reader}`)
    w.packages = [withEntries(financePackage(), { reads: { sums: { title: 'Sums', connection: 'erp', call: { query: 'select sum(total) as total from finance.invoices', limit: 1 }, input: { type: 'object', properties: {} }, output: { type: 'object', properties: { total: { type: 'string' } } } } } })]
    expect(await w.round()).toMatchObject({ failed: 0, stopped: 0, asked: 0 })
    expect(await w.troubles()).toMatchObject([{ code: 'map.unclear', times: 1, message: expect.stringContaining('"read/sums" of the package "refunds"') }])
    // a failure between two looks that both say the same is no news
    for (const port of [1, w.shop.settings.port]) {
      w.shop.connections.erp = { settings: { ...w.shop.settings, port: port! }, password: SECRET }
      w.clock.forward(DAY)
      expect(await w.round()).toMatchObject({ failed: port === 1 ? 1 : 0 })
    }
    expect(await w.troubles()).toMatchObject([{ times: 1 }])
    await alter(`grant select on finance.invoices to ${w.shop.reader}`)
    w.clock.forward(DAY)
    await w.round()
    expect(await w.troubles()).toEqual([])
  })
  test('nor is it one for an entry that is stopped: it stays so, and is looked at every half hour', async () => {
    await alter('alter table finance.invoices drop column total')
    await w.round()
    await alter(`revoke select on finance.invoices from ${w.shop.reader}`)
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ looked: 1, failed: 0, freed: 0 })
    expect(await outdated()).toEqual(['object/invoice'])
    expect((await w.looks())[0]).toMatchObject({ source: 'erp', nextAt: w.at(30 * MINUTE) })
  })
})

describe('signs that no database takes', () => {
  // the first 260 units of a long text are kept: with one letter more in front, the end of them is inside of a sign
  const around = (letters: string) => `Refunds above 500 EUR need the head of finance. ${letters}${'😀'.repeat(300)}\n`
  test('a text that is cut inside of a sign, and names and words that a service wrote wrongly, are looked at like all others', async () => {
    for (const letters of ['', 'a', 'ab']) {
      await w.reset()
      await w.document('refund-policy.pdf.md', around(letters))
      await alter(`alter table finance.invoices add column "half" text; comment on column finance.invoices.total is '${`${letters}${'😀'.repeat(200)}`}'`)
      const strange = (words: string) => openapiOf(({ answer }) => { Object.assign(answer.properties.status!, { description: words }); answer.properties['a\ud83d\0'] = { type: 'string' } })
      w.openapi = strange('How \0 it \ud83d stands')
      expect(await w.round()).toEqual({ ...NOTHING, looked: 3 })
      w.clock.forward(DAY)
      expect(await w.round()).toEqual({ ...NOTHING, looked: 3 })
      w.clock.forward(DAY)
      w.openapi = strange('How \0 it \ud83d stood')
      await w.document('refund-policy.pdf.md', around(`${letters}b`))
      expect(await w.round()).toMatchObject({ looked: 3, asked: 2, failed: 0 })
      const said = (await w.findings()).flatMap(({ changes }) => changes.map(({ text }) => text))
      expect(said.every((text) => text.isWellFormed() && !text.includes('\0') && !/\ufffd…/.test(text))).toBe(true)
      expect(said).toContainEqual(expect.stringContaining('How it \ufffd stood'))
    }
  })
})

describe('an email that nobody needs any more is not sent', () => {
  test('when the source is right again before it goes out, or somebody else has the role now', async () => {
    await alter('alter table finance.invoices drop column total')
    expect(await w.watch.round('finance')).toMatchObject({ told: 1 })
    await alter('alter table finance.invoices add column total numeric(12, 2) not null')
    w.clock.forward(30 * MINUTE)
    expect(await w.round()).toMatchObject({ freed: 1 })
    expect(w.mails).toEqual([])
    await alter('alter table finance.invoices drop column total')
    w.clock.forward(DAY)
    await w.watch.round('finance')
    await w.sql`update area_roles set role = 'support' where person_id = 'cora'`
    await w.round()
    expect(w.mails).toEqual([])
  })
  test('but one that still waits goes out after a second look too', async () => {
    await alter('alter table finance.invoices drop column total')
    await w.watch.round('finance')
    w.clock.forward(30 * MINUTE)
    await w.round()
    expect(w.mails).toHaveLength(1)
  })
  const isAway = async () => {
    w.openapi = { status: 503 }
    for (let day = 0; day <= 3; day++) {
      await w.watch.round('finance')
      w.clock.forward(DAY)
    }
    expect((await w.looks()).find(({ source }) => source === 'ledgerly')!.messageId).not.toBeNull()
  }
  test('nor one about a source that answers again', async () => {
    await isAway()
    w.openapi = openapiOf()
    await w.round()
    expect(w.mails).toEqual([])
  })
  test('nor one to somebody who has no role any more', async () => {
    await isAway()
    await w.sql`delete from area_roles where person_id = 'otto'`
    await w.round()
    expect(w.mails.map(({ to }) => to)).toEqual(['cora@acme.test'])
  })
})

test('two documents that change are one email and two troubles', async () => {
  await w.document('notes.md', 'Every refund has a letter.')
  w.packages = [withEntries(financePackage(), { rules: { 'another-rule': { title: 'Letters', source: { kind: 'document', ref: 'notes.md', quote: 'Every refund has a letter.' } } } })]
  expect(await w.round()).toMatchObject({ looked: 4, told: 0 })
  await w.document('notes.md', 'Something else stands here.')
  await w.document('refund-policy.pdf.md', 'Something else stands here.')
  w.clock.forward(DAY)
  expect(await w.round()).toMatchObject({ stopped: 2, told: 2 })
  expect(w.mails).toHaveLength(1)
  expect((await w.troubles()).map(({ about }) => about.source).toSorted()).toEqual(['notes.md', 'refund-policy.pdf'])
})

describe('an owner who was told and leaves', () => {
  const leaves = (person: string) => w.sql`delete from area_roles where person_id = ${person}`
  /** One entry is not used any more, and for another one its owner is asked. */
  const waits = async () => {
    w.packages = [withEntries(financePackage(), { rules: { 'another-rule': { title: 'Letters', source: { kind: 'document', ref: 'notes.md', quote: 'Every refund has a letter.' } } } })]
    await w.document('notes.md', 'Every refund has a letter.')
    await w.round()
    await alter('alter table finance.invoices drop column total')
    await w.document('notes.md', 'Every refund has a letter. And a stamp.')
    w.clock.forward(DAY)
    await w.round()
    expect(w.mails.map(({ to }) => to)).toEqual(['cora@acme.test'])
    return w.mails[0]!.text
  }

  test('whoever follows them hears the same, once, and the operators nothing new', async () => {
    const text = await waits()
    await leaves('cora')
    await w.give('dana', 'finance-head')
    await w.round()
    expect(w.mails.slice(1).map((mail) => [mail.to, mail.text])).toEqual([['dana@acme.test', text]])
    await w.round()
    // somebody who comes to them is one more who may answer, and nobody whom it has to be told
    await w.give('cora', 'finance-head')
    await w.round()
    expect([w.mails.length, (await w.troubles()).map(({ code, times }) => [code, times])]).toEqual([2, [['map.stopped', 1]]])
  })
  test('with nobody after them, the operators read it once, and whoever comes later hears it', async () => {
    const text = await waits()
    await leaves('cora')
    for (let round = 0; round < 3; round++) await w.round()
    expect(w.mails).toHaveLength(1)
    expect((await w.troubles()).map(({ code, about, times }) => [code, about.owner ?? '', times]).toSorted()).toEqual([['map.nobody', 'finance-head', 1], ['map.stopped', '', 1]])
    w.clock.forward(40 * DAY)
    await w.give('dana', 'finance-head')
    await w.round()
    expect(w.mails.slice(1).map(({ to }) => to)).toEqual(['dana@acme.test'])
    expect((await w.troubles()).map(({ code }) => code)).not.toContain('map.nobody')
    expect(w.mails[1]!.text.split('\n').filter((line) => line.startsWith('- '))).toHaveLength(text.split('\n').filter((line) => line.startsWith('- ')).length)
  })
  test('who was told more than 30 days ago is not forgotten while it still waits', async () => {
    await waits()
    w.clock.forward(60 * DAY)
    await w.t.store.inArea('finance', (tx) => deleteOldNotices(tx, new Date(w.clock.at - 30 * DAY)))
    await w.watch.round('finance')
    await leaves('cora')
    await w.give('dana', 'finance-head')
    await w.round()
    expect(w.mails.at(-1)!.to).toBe('dana@acme.test')
  })
})

test('nobody has the role of the owner: the operators read it in their list', async () => {
  await w.sql`delete from area_roles where role = 'finance-head'`
  await alter('alter table finance.invoices drop column total')
  expect(await w.round()).toMatchObject({ stopped: 1, told: 1 })
  expect(w.mails).toEqual([])
  expect((await w.troubles()).map(({ code }) => code).toSorted()).toEqual(['map.nobody', 'map.stopped'])
  await w.round()
  expect((await w.troubles()).every(({ times }) => times === 1)).toBe(true)
})

describe('which entries count', () => {
  test('what an older release says about an entry of the active one does not', async () => {
    const older = withEntries(financePackage(), { objects: { invoice: { table: 'finance.bills' }, customer: { title: 'Customer', table: 'finance.people', source: { kind: 'database', ref: 'erp' }, key: ['id'], fields: { id: { type: 'string' } } } } })
    w.packages = [financePackage(), older]
    await w.round()
    w.clock.forward(30 * MINUTE)
    await w.round()
    // the open runs of the older one still use what the active one does not have any more
    expect(await outdated()).toEqual(['object/customer'])
  })
  test('an entry that nobody uses any more has no state of the watch, and comes back with it', async () => {
    await alter('alter table finance.invoices drop column total')
    await w.round()
    w.packages = [withEntries(financePackage(), { objects: { invoice: null } })]
    expect(await w.round()).toMatchObject({ freed: 1 })
    expect(await w.findings()).toEqual([])
    expect(await w.states()).toMatchObject([{ state: 'approved', digest: financePackage().objects.invoice!.approved!.digest }])
    w.packages = [financePackage()]
    expect(await w.round()).toMatchObject({ stopped: 1 })
    expect(await outdated()).toEqual(['object/invoice'])
    // nothing is left of a source that nobody needs
    w.packages = []
    await w.round()
    expect([await w.looks(), await w.findings()]).toEqual([[], []])
  })
  test('an area without packages asks nobody', async () => {
    expect(await w.watch.round('sales')).toEqual(IDLE)
    expect(w.asked).toEqual([])
  })
})

describe('agents and workflows with accounts of their own', () => {
  const identity = (packageName: string, id: string, account: string) =>
    w.t.store.inArea('finance', (tx) => putIdentity(tx, { kind: 'workflow', package: packageName, id, sponsor: 'cora', until: '2027-12-31', connections: { erp: account }, by: 'cora', at: w.clock.now() }))
  /** Nobody has set up a connection with the name that the package gives. */
  const accounts = (more: Record<string, SourcesWorld['shop']['connections'][string]>) => {
    const { erp, ...others } = w.shop.connections
    for (const name of Object.keys(w.shop.connections)) delete w.shop.connections[name]
    Object.assign(w.shop.connections, others, more)
    return () => { for (const name of Object.keys(more)) delete w.shop.connections[name]; w.shop.connections.erp = erp! }
  }

  test('are asked with each of them: what one of them may not see is not gone', async () => {
    const low = `${w.shop.reader}_low`
    await alter(`create role ${low} login password '${SECRET}'; grant usage on schema finance to ${low}; grant select on finance.customers to ${low}`)
    const lowOne = { settings: { ...w.shop.settings, user: low }, password: SECRET }
    const giveBack = accounts({ 'erp-letters': w.shop.connections.erp!, 'erp-ask': lowOne, 'erp-one': lowOne })
    try {
      // the first and the last one are asked with the low account
      await identity('refunds', 'answers', 'erp-ask')
      await identity('refunds', 'returns', 'erp-one')
      await identity('refunds', 'letters', 'erp-letters')
      await identity('refunds', 'monthly', 'erp-letters')
      expect(await w.round()).toEqual(NOTHING)
      expect(w.asked.toSorted()).toEqual(['/openapi.json', 'erp-ask', 'erp-letters', 'erp-one'])
      expect([await w.findings(), await w.troubles()]).toEqual([[], []])
      // what nobody sees any more is gone
      await alter('alter table finance.invoices rename column total to amount')
      w.clock.forward(DAY)
      expect(await w.round()).toMatchObject({ failed: 0, stopped: 1 })
      // one that cannot look: it may be the one that sees what is there again
      await alter(`alter table finance.invoices rename column amount to total; alter role ${low} nologin; select pg_terminate_backend(pid) from pg_stat_activity where usename = '${low}'`)
      w.clock.forward(DAY)
      expect(await w.round()).toMatchObject({ failed: 1, freed: 0 })
      expect(await outdated()).toEqual(['object/invoice'])
      await alter(`alter role ${low} login`)
      w.clock.forward(DAY)
      expect(await w.round()).toMatchObject({ failed: 0, freed: 1 })
    } finally {
      giveBack()
      await alter(`drop owned by ${low}; drop role ${low}`)
    }
  })

  test('two databases with one name: an entry of one package is right when one of them has it, and each package is judged by its own', async () => {
    const other = await openShop()
    const giveBack = accounts({ 'erp-east': other.connections.warehouse!, 'erp-north': w.shop.connections.erp!, 'erp-south': other.connections.warehouse! })
    try {
      const south = financePackage()
      w.packages = [financePackage(), { ...south, manifest: { ...south.manifest, name: 'returns' } }]
      await identity('refunds', 'refund', 'erp-north')
      await identity('returns', 'refund', 'erp-south')
      await other.admin.query(`create schema finance; create table finance.invoices (id text primary key, amount numeric(12, 2)); grant usage on schema finance to ${other.reader}; grant select on finance.invoices to ${other.reader}`)
      expect(await w.round()).toMatchObject({ failed: 0, stopped: 1 })
      expect(await w.findings()).toMatchObject([{ package: 'returns', entry: 'object/invoice', state: 'stopped' }])
      // now both packages use both, whichever is asked first
      await identity('returns', 'letters', 'erp-north')
      await identity('refunds', 'letters', 'erp-south')
      await identity('refunds', 'monthly', 'erp-east')
      for (const south of ['select 1', 'alter table finance.invoices add column total date']) {
        await other.admin.query(south)
        w.clock.forward(DAY)
        expect(await w.round()).toMatchObject({ failed: 0, stopped: 0 })
        expect(await w.findings()).toEqual([])
      }
    } finally {
      giveBack()
      await other.close()
    }
  })
})

describe('several reasons for one entry', () => {
  const drop = async () => {
    await alter('alter table finance.invoices drop column total')
    await w.round()
  }
  const restore = async () => {
    await alter('alter table finance.invoices add column total numeric(12, 2) not null')
    w.clock.forward(30 * MINUTE)
    return await w.round()
  }
  const inFinance = <T>(work: Parameters<typeof w.t.store.inArea<T>>[1]) => w.t.store.inArea('finance', work)
  test('it is used again when the last of them is gone', async () => {
    await drop()
    const about = { package: 'refunds', entry: 'object/invoice' }
    await inFinance(async (tx) => {
      await putToolChange(tx, { ...about, pinnedDigest: 'a', seenDigest: 'b', kind: 'changed', connection: 'desk', tool: 'find', owner: 'finance-head', seenAt: w.clock.now() })
      await settleEntry(tx, about, w.clock.now())
    })
    expect(await restore()).toMatchObject({ freed: 0 })
    expect(await w.findings()).toEqual([])
    expect(await w.states()).toMatchObject([{ state: 'outdated', changedBy: 'watch:tools', reason: 'The server "desk" has changed the tool "find". The owner has to confirm the new one.' }])
    await inFinance(async (tx) => {
      await endToolChange(tx, about)
      expect(await settleEntry(tx, about, w.clock.now())).toBe('free')
    })
    expect(await outdated()).toEqual([])
  })
  test('what its owner is only asked about does not hold it', async () => {
    await w.round()
    await alter("comment on column finance.invoices.total is 'With tax'")
    w.clock.forward(DAY)
    await w.round()
    const about = { package: 'refunds', entry: 'object/invoice' }
    await inFinance(async (tx) => {
      await putToolChange(tx, { ...about, pinnedDigest: 'a', seenDigest: null, kind: 'gone', connection: 'desk', tool: 'find', owner: 'finance-head', seenAt: w.clock.now() })
      expect(await settleEntry(tx, about, w.clock.now())).toBe('stopped')
      await endToolChange(tx, about)
      expect(await settleEntry(tx, about, w.clock.now())).toBe('free')
    })
  })
  test('one watch lets it go in the moment in which the other one stops it: it stays stopped', async () => {
    const about = { package: 'refunds', entry: 'object/invoice' }
    await inFinance(async (tx) => {
      await putToolChange(tx, { ...about, pinnedDigest: 'a', seenDigest: 'b', kind: 'changed', connection: 'desk', tool: 'find', owner: 'finance-head', seenAt: w.clock.now() })
      await settleEntry(tx, about, w.clock.now())
    })
    const [hasSettled, mayEnd] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const tools = inFinance(async (tx) => {
      await endToolChange(tx, about)
      await settleEntry(tx, about, w.clock.now())
      hasSettled.resolve()
      await mayEnd.promise
    })
    await hasSettled.promise
    await alter('alter table finance.invoices drop column total')
    const sources = w.round()
    // it either waits for the other one, or it is done with what it could see
    await Promise.race([sources, (async () => { while ((await w.sql`select 1 from pg_locks where locktype = 'advisory' and not granted`).length === 0) await Bun.sleep(5) })()])
    mayEnd.resolve()
    await Promise.all([tools, sources])
    expect(await w.states()).toMatchObject([{ state: 'outdated', changedBy: 'watch:database' }])
  })
  test('its last day and its database: each of them is told, and both have to be right again', async () => {
    w.packages = [withEntries(financePackage(), { objects: { invoice: { valid: { from: '2026-01-01', until: '2027-01-03' } } } })]
    await drop()
    expect((await w.findings()).map(({ kind }) => kind).toSorted()).toEqual(['database', 'dates'])
    // the gateway looks at the days of each version by itself, so what holds up every version has to stand here (#1680)
    expect(await w.states()).toMatchObject([{ state: 'outdated', changedBy: 'watch:database' }])
    expect(w.mails).toHaveLength(1)
    expect(await restore()).toMatchObject({ freed: 0 })
    expect(await w.states()).toMatchObject([{ state: 'outdated', changedBy: 'watch:dates' }])
    w.packages = [financePackage()]
    expect(await w.round()).toMatchObject({ freed: 1 })
  })
  test('what a person has stopped stays stopped', async () => {
    await inFinance((tx) => setEntryState(tx, { package: 'refunds', entry: 'object/invoice', digest: 'x', state: 'outdated', reason: 'We sell this part.', by: 'cora', at: w.clock.now() }))
    await drop()
    await restore()
    expect(await w.states()).toMatchObject([{ state: 'outdated', reason: 'We sell this part.', changedBy: 'cora' }])
  })
})

describe('the owner confirms', () => {
  const read = async (): Promise<Confirmation> => {
    const [{ package: name, entry, kind, source, seen }] = (await w.findings()) as [Awaited<ReturnType<typeof w.findings>>[0]]
    return { package: name, entry, kind, source, seen, personId: 'cora' }
  }
  const confirm = (about: Confirmation) => confirmEntry(w.deps, 'finance', about)
  const change = async (text: string) => {
    await alter(text)
    w.clock.forward(DAY)
    return await w.round()
  }
  test('an entry that waits for a word stays in use, and nobody asks again', async () => {
    await w.round()
    await change("comment on column finance.invoices.total is 'With tax'")
    expect(await confirm(await read())).toBe('confirmed')
    expect(await w.findings()).toEqual([])
    expect((await w.events())[0]).toBe('map.confirmed {"kind":"database","entry":"object/invoice","source":"erp","changes":[{"code":"words","place":"finance.invoices.total"}],"package":"refunds"}')
    expect(await w.round()).toMatchObject({ looked: 1, asked: 0, told: 0 })
    // the next change is compared with what they have confirmed
    expect(await change("comment on column finance.invoices.total is 'Without tax'")).toMatchObject({ asked: 1 })
    expect((await w.findings())[0]!.changes[0]!.text).toContain('With tax')
  })
  test('an entry that was stopped is used again at once, also with the column still gone', async () => {
    await w.round()
    await change('alter table finance.invoices drop column total')
    expect(await outdated()).toEqual(['object/invoice'])
    expect(await confirm(await read())).toBe('confirmed')
    expect(await outdated()).toEqual([])
    expect(await w.round()).toMatchObject({ looked: 1, stopped: 0, told: 0 })
    expect(await change('alter table finance.invoices drop column status')).toMatchObject({ stopped: 0 })
    // the column comes back, and from then on it counts again
    const back = () => change('alter table finance.invoices add column total numeric(12, 2)')
    expect(await back()).toMatchObject({ stopped: 0, asked: 0 })
    expect(await change('alter table finance.invoices drop column total')).toMatchObject({ stopped: 1, told: 1 })
    expect(await back()).toMatchObject({ freed: 1 })
    expect(await change('alter table finance.invoices alter column total type text')).toMatchObject({ stopped: 1, told: 1 })
  })
  test('nothing, when the source has changed again since they read it', async () => {
    await w.round()
    await change("comment on column finance.invoices.total is 'With tax'")
    const first = await read()
    await change('alter table finance.invoices drop column total')
    expect(await confirm(first)).toBe('changed_again')
    expect(await outdated()).toEqual(['object/invoice'])
    expect(await confirm(await read())).toBe('confirmed')
  })
  test('only what is theirs, now, and what still waits', async () => {
    await w.give('ben', 'finance-lead')
    await w.round()
    await change("comment on column finance.invoices.total is 'With tax'")
    const about = await read()
    expect(await confirm({ ...about, source: 'erp2' })).toBe('not_there')
    expect(await confirm({ ...about, kind: 'service' })).toBe('not_there')
    for (const personId of ['ben', 'otto', 'nobody']) expect(await confirm({ ...about, personId })).toBe('not_owner')
    await w.sql`delete from area_roles where person_id = 'cora'`
    expect(await confirm(about)).toBe('not_owner')
    await w.give('ben', 'finance-head')
    // two tabs
    expect((await Promise.all([confirm({ ...about, personId: 'ben' }), confirm({ ...about, personId: 'ben' })])).toSorted()).toEqual(['confirmed', 'not_there'])
  })
  test('a named person is the owner of their entries', async () => {
    w.packages = [withEntries(financePackage(), { objects: { invoice: { owner: 'person:Ben@acme.test' } } })]
    await w.give('ben', 'support')
    await w.round()
    await change("comment on column finance.invoices.total is 'With tax'")
    expect(w.mails.map(({ to }) => to)).toEqual(['ben@acme.test'])
    expect(await confirm(await read())).toBe('not_owner')
    expect(await confirm({ ...(await read()), personId: 'ben' })).toBe('confirmed')
  })
  test('neither a last day that is over nor a table that is looked at again in a moment', async () => {
    w.packages = [withEntries(financePackage(), { objects: { invoice: { valid: { from: '2026-01-01', until: '2027-01-03' } } } })]
    await w.round()
    expect(await confirm(await read())).toBe('needs_version')
    expect(await outdated()).toEqual(['object/invoice'])
    w.packages = [financePackage()]
    await change('alter table finance.invoices rename to bills')
    expect(await confirm(await read())).toBe('not_there')
  })
})

describe('several programs on one database', () => {
  test('look once, tell once, and see the same state', async () => {
    const all = [w.watch, new SourceWatch(w.deps), new SourceWatch(w.deps)]
    const together = async () => {
      const results = await Promise.all(all.map((watch) => watch.round('finance')))
      const sum = (key: 'looked' | 'stopped' | 'told') => results.reduce((total, one) => total + one[key], 0)
      return { looked: sum('looked'), stopped: sum('stopped'), told: sum('told') }
    }
    expect(await together()).toEqual({ looked: 3, stopped: 0, told: 0 })
    await alter('alter table finance.invoices drop column total')
    w.packages = [withEntries(financePackage(), { rules: { 'another-rule': { valid: { from: '2026-01-01', until: '2027-01-03' } } } })]
    w.clock.forward(DAY)
    expect(await together()).toEqual({ looked: 3, stopped: 2, told: 2 })
    await w.round()
    expect(w.mails.length).toBe(1)
    expect((await w.events()).length).toBe(2)
  })
  test('one that ends in the middle of a look is followed by another after 15 minutes', async () => {
    const over = new AbortController()
    const watch = new SourceWatch({ ...w.deps, descriptionOf: () => { over.abort(); return Promise.resolve({ ok: false, code: 'canceled', message: 'x' }) } })
    expect(await watch.round('finance', over.signal)).toMatchObject({ failed: 0 })
    const ledgerly = async () => (await w.looks()).find(({ source }) => source === 'ledgerly')!
    expect(await ledgerly()).toMatchObject({ failures: 0, nextAt: w.at(15 * MINUTE) })
    w.clock.forward(15 * MINUTE - 1)
    await w.round()
    expect(w.asked).not.toContain('/openapi.json')
    w.clock.forward(1)
    await w.round()
    expect(w.asked).toContain('/openapi.json')
  })
  test('an error of one source does not hold up the others', async () => {
    const watch = new SourceWatch({ ...w.deps, lookAtDatabase: () => Promise.reject(new RangeError('made up')) })
    expect(await watch.round('finance')).toEqual({ ...NOTHING, failed: 1 })
    expect((await w.looks()).find(({ source }) => source === 'erp')).toMatchObject({ why: 'The look ended with an error (RangeError).' })
  })
  test('nor does what was found in one of them and cannot be written down: it counts as no look, and is told like one', async () => {
    let isDatabase = false
    const store = Object.assign(Object.create(w.deps.store) as typeof w.deps.store, { inArea: (async (area, work, name) => { if (name === 'map.note' && isDatabase) { isDatabase = false; throw new RangeError('made up') } return w.deps.store.inArea(area, work, name) }) satisfies typeof w.deps.store.inArea })
    const watch = new SourceWatch({ ...w.deps, store, lookAtDatabase: (...all) => { isDatabase = true; return w.deps.lookAtDatabase(...all) } })
    expect(await watch.round('finance')).toEqual({ ...NOTHING, failed: 1 })
    expect((await w.looks()).map(({ kind, why, failures }) => [kind, why, failures])).toEqual([['database', 'What the look found could not be written down (RangeError).', 1], ['document', null, 0], ['service', null, 0]])
    for (let hour = 1; hour <= 72; hour++) { w.clock.forward(HOUR); await watch.round('finance') }
    expect((await w.troubles()).map(({ code, about }) => [code, about])).toEqual([['map.no_look', { kind: 'database', source: 'erp' }]])
  })
  test('and when the own database is away, the round ends with that', async () => {
    const store = Object.assign(Object.create(w.deps.store) as typeof w.deps.store, { inArea: (async (area, work, name) => { if (name === 'map.note' || name === 'map.no_look') throw new RangeError('away'); return w.deps.store.inArea(area, work, name) }) satisfies typeof w.deps.store.inArea })
    await expect(new SourceWatch({ ...w.deps, store }).round('finance')).rejects.toThrow('away')
  })
})

test('2,000 entries take far less than five minutes, and ask each system once', async () => {
  const count = (n: number, make: (n: number) => object) => Object.fromEntries(Array.from({ length: n }, (_, one) => [`many-${one}`, make(one)]))
  const text = { type: 'string' }
  await alter(Array.from({ length: 50 }, (_, n) => `create table finance.t${n} (id text primary key, total numeric(12, 2), status text, note text)`).join(';'))
  await alter(`grant select on all tables in schema finance to ${w.shop.reader}`)
  const paths = Array.from({ length: 500 }, (_, n) => n)
  w.openapi = openapiOf((file) => { for (const n of paths) file.paths[`/things${n}/{id}`] = { ...file.paths['/invoices/{invoiceId}'], get: { ...(file.paths['/invoices/{invoiceId}']!.get as object), parameters: [{ name: 'id', in: 'path', required: true, schema: text }] } } })
  w.packages = [withEntries(financePackage(), {
    objects: count(1000, (n) => ({ title: `Thing ${n}`, table: `finance.t${n % 50}`, source: { kind: 'database', ref: 'erp' }, key: ['id'], fields: { id: text, total: { type: 'string', format: 'decimal' }, status: text, note: text } })),
    reads: count(500, (n) => ({ title: `Read ${n}`, connection: 'ledgerly', call: { method: 'GET', path: `/things${n}/{id}` }, input: { type: 'object', properties: { id: text } }, output: { type: 'object', properties: { invoiceId: text, iban: text } } })),
    rules: count(500, (n) => ({ title: `Rule ${n}`, source: { kind: 'document', ref: 'refund-policy.pdf', quote: 'A refund is paid within 14 days.' } })),
  })]
  const time = async () => {
    const start = performance.now()
    let longest = 0
    let last = start
    const beat = setInterval(() => { longest = Math.max(longest, performance.now() - last); last = performance.now() }, 5)
    const result = await w.watch.round('finance')
    clearInterval(beat)
    return { result, seconds: (performance.now() - start) / 1000, longest }
  }
  const first = await time()
  expect(first.result).toEqual(NOTHING)
  expect(w.asked.toSorted()).toEqual(['/openapi.json', 'erp'])
  await alter('alter table finance.t0 rename column total to amount')
  w.clock.forward(DAY)
  const second = await time()
  expect(second.result).toMatchObject({ looked: 3, stopped: 20, told: 20 })
  expect(first.seconds + second.seconds).toBeLessThan(60)
  if (process.env.SAY_TIMES) console.log(first, second)
}, 90_000)
