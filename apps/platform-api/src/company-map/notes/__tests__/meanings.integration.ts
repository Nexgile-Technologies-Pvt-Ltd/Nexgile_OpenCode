/** CMP-6 (#2438): what an agent hears about a word and a table: the entry first, one meaning for each word, and as before without the map. Through the routes of a runner and of the map. */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { DataPage } from '@nexgile/platform-client'
import { RunnerData, type RunnerDataNote } from '@nexgile/platform-client/internal'
import { notesText } from '@nexgile/shared/databases'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { keptNotes } from '../../../data-connections/notes.ts'
import { idOfMeaning, mapFor, meaningsOn } from '../meanings.ts'
import { sourceKeyOf } from '../store.ts'
import { DBT } from '../../models/__tests__/models-world.ts'
import { modelThat, type NotesWorld, notesWorld } from './notes-world.ts'

const IN_90 = 'A customer with a paid order in the last 90 days.'
const IN_12 = 'Customer with an order in the last 12 months.'
let n: NotesWorld
let sales: string
/** One of each person, because only they are asked for there. */
const workspaces = new Map<string, string>()
beforeAll(async () => {
  n = await notesWorld()
  sales = (await n.connect('Sales')).id
  for (const who of [n.P.editor, n.P.member]) workspaces.set(who.userId, await n.workspace(who))
}, 60_000)
beforeEach(() => n.clear())
afterAll(() => n?.close(), 60_000)

const keyOfSales = (): Promise<string> => n.w.t.db.withOrg(n.A, async (tx) => (await sourceKeyOf(tx, sales))!, { name: 'test.key' })
/** As the agent of a workspace gets them. */
const given = async (question: string, { who = n.P.editor, connection = 'Sales', ...of }: { who?: Person; connection?: string; table?: string } = {}): Promise<RunnerDataNote[]> => {
  const body = of.table === undefined ? { what: 'notes', question } : { what: 'describe', table: of.table }
  const res = await n.runner(workspaces.get(who.userId)!)('data', { personId: who.userId, connection, ...body })
  const text = await res.text()
  if (res.status !== 200) throw new Error(`data answered ${res.status} ${text.slice(0, 500)}`)
  return RunnerData.parse(JSON.parse(text)).notes!.items
}
const short = (notes: readonly RunnerDataNote[]) => notes.map(({ about, entry, fits }) => `${about}${entry ? ` = ${entry}` : ''}${fits ? '' : ' (other)'}`)
const without = async <T>(run: () => Promise<T>): Promise<T> => { await n.flag('cloud.company_map', false); try { return await run() } finally { await n.flag('cloud.company_map', true) } }
const takenOver = async (word: string, text: string) => { const note = await n.note(sales, word, text); await n.read(); await n.approve(`word/${word.replaceAll(' ', '-')}`); return note }

test('a note that was taken over is given as its entry, first, and not a second time', async () => {
  const note = await n.note(sales, 'active customer', IN_90)
  const other = await n.note(sales, 'net turnover', 'Without tax and shipping.')
  const before = await given('How many active customers are there?')
  expect(short(before)).toEqual(['active customer', 'net turnover (other)'])
  await n.read()
  // a draft counts for nobody: the note is given as it was
  expect(await given('How many active customers are there?')).toEqual(before)
  await n.approve('word/active-customer')
  const now = await given('How many active customers are there?')
  expect(short(now)).toEqual(['active customer = word/active-customer', 'net turnover (other)'])
  expect(now[0]).toEqual({ id: idOfMeaning(n.A, 'word/active-customer'), kind: 'term', about: 'active customer', note: IN_90, by: expect.any(String), at: expect.any(String), fits: true, entry: 'word/active-customer' })
  expect(now[1]!.id).toBe(other.id)
  const said = notesText(now)
  expect(said).toContain(`"active customer": ${IN_90} (company map, approved `)
  expect([said.includes('counts before every other note'), notesText(before).includes('company map')]).toEqual([true, false])
  // the text of the entry is the one that counts, also where it says something else than the note by now
  const entry = await n.entry('word/active-customer')
  await n.ok(n.app.call(n.P.editor, 'POST', n.at('/entries/word/active-customer'), { decision: 'change', revision: entry.revision, content: { ...entry.content, description: 'A customer with a paid order in the last 60 days.' } }))
  expect((await given('active customers'))[0]!.note).toBe(IN_90)
  await n.approve('word/active-customer')
  expect((await given('active customers'))[0]!.note).toBe('A customer with a paid order in the last 60 days.')
  expect(note.id).not.toBe(now[0]!.id)
})

test('without the switch every note is given exactly as before, also one that was taken over, and the database is asked nothing more', async () => {
  await n.note(sales, 'active customer', IN_90)
  await n.note(sales, 'sales.orders', 'Count only orders that are paid.')
  const before = await without(() => given('active customers', {}))
  const table = await without(() => given('', { table: 'sales.orders' }))
  await n.read(modelThat())
  await n.approve('word/active-customer')
  await n.term('active customer', IN_12)
  await n.read()
  expect(await without(() => given('active customers', {}))).toEqual(before)
  expect(await without(() => given('', { table: 'sales.orders' }))).toEqual(table)
  expect((await given('active customers')).some(({ entry }) => entry !== undefined)).toBe(true)
  const asked: string[] = []
  await n.w.t.db.withOrg(n.A, async (tx) => {
    const named = tx.named.bind(tx)
    const watched = new Proxy(tx, { get: (of, key) => (key === 'named' ? (name: string) => { asked.push(name); return named(name) } : Reflect.get(of, key)) })
    expect(await mapFor(watched, false, n.P.editor.userId, n.w.clock.now)).toBeNull()
    expect(await meaningsOn(watched, null, sales)).toEqual(await keptNotes(tx, sales))
  }, { name: 'test.off' })
  expect(asked).toEqual(['data.notes_kept'])
})

test('a note that says something else comes with the entry, in one text that says so, until somebody has decided', async () => {
  await takenOver('active customer', IN_90)
  const note = await n.note(sales, 'active customers', IN_12, n.P.admin)
  // before a program has read it nobody gets two meanings either
  const unread = await given('active customers')
  expect([unread.length, unread[0]!.note]).toEqual([1, `${IN_90} BUT a note on this database by ${unread[0]!.note.match(/by (.+?) says/)![1]} says something else: “${IN_12}” Nobody has compared the two yet: ask the person, or say so beside the number.`])
  await n.read()
  const [one, ...more] = await given('active customers')
  expect([more, one!.note.startsWith(`${IN_90} BUT a note on this database by `), one!.note.endsWith(`says something else: “${IN_12}” Nobody has decided which of the two is right: ask the person, or say so beside the number.`)]).toEqual([[], true, true])
  // the entry is right: only its text is left
  await n.decide(await n.row(note), 'entry')
  expect((await given('active customers')).map(({ note: text }) => text)).toEqual([IN_90])
})

test('a note about a thing of the map comes with what the thing is, in one text, and a thing of which nobody wrote is not among the notes', async () => {
  await n.write('object/erp-customer', { title: 'ERP customer', table: 'sales.customers', key: ['id'], fields: { id: { type: 'integer', title: 'Id' } } })
  const thing = (title: string, description: string) => ({ title, description, in: { sales: { object: 'erp-customer', key: 'id' } }, leading: 'sales' })
  await n.write('thing/customer', thing('Customer', IN_90))
  await n.write('thing/order', thing('Order', 'What somebody buys in one go.'))
  for (const key of ['object/erp-customer', 'thing/customer', 'thing/order']) await n.approve(key)
  const note = await n.note(sales, 'customers', IN_12, n.P.admin)
  await n.read()
  const [one, ...more] = await given('customers')
  expect([more, one!.entry, one!.note.startsWith(`${IN_90} BUT a note on this database by `), one!.note.endsWith(`says something else: “${IN_12}” Nobody has decided which of the two is right: ask the person, or say so beside the number.`)]).toEqual([[], 'thing/customer', true, true])
  await n.decide(await n.row(note), 'entry')
  expect((await given('customers')).map(({ note: text }) => text)).toEqual([IN_90])
})

test('the note is right: the map is being changed, and its new text counts only when it is approved', async () => {
  await takenOver('active customer', IN_90)
  const note = await n.note(sales, 'active customer', IN_12)
  await n.read()
  await n.decide(await n.row(note), 'this')
  const [meanwhile] = await given('active customer')
  expect(meanwhile!.note).toMatch(/^A customer with a paid order in the last 90 days\. BUT .*“Customer with an order in the last 12 months\.” It was decided that the note is right, and the map is being changed\. Say so beside the number\.$/)
  // whoever decided wrote the new text too, so somebody else approves it
  const { digest, revision } = await n.entry('word/active-customer')
  await n.ok(n.app.call(n.P.owner, 'POST', n.at('/entries/word/active-customer'), { decision: 'approve', seen: digest, revision }))
  await n.read()
  expect((await given('active customer')).map(({ note: text, entry }) => [text, entry])).toEqual([[IN_12, 'word/active-customer']])
})

test('a word that means something of its own in one database is given with both, and the entry alone everywhere else', async () => {
  const shop = (await n.connect('Shop')).id
  await n.term('active customer', IN_90)
  await n.read()
  await n.approve('word/active-customer')
  const note = await n.note(sales, 'active customer', IN_12)
  await n.read()
  await n.decide(await n.row(note), 'both')
  expect((await given('active customer')).map(({ id, note: text, entry }) => [id, text, entry])).toEqual([[note.id, `In this database: ${IN_12} Everywhere else, as the company map says: ${IN_90}`, undefined]])
  expect((await given('active customer', { connection: 'Shop' })).map(({ note: text, entry }) => [text, entry])).toEqual([[IN_90, 'word/active-customer']])
  expect(shop).not.toBe(sales)
})

test('two notes that say something else while nothing counts yet: each says that the other one is there', async () => {
  await n.note(sales, 'active customer', IN_90)
  await n.note(sales, 'aktiver Kunde', 'Ein Kunde mit einer Bestellung in den letzten 12 Monaten.', n.P.admin)
  await n.read(modelThat({ same: { 'aktiver Kunde': 'active customer' }, compares: { 'Ein Kunde mit einer Bestellung in den letzten 12 Monaten.': 'other' } }))
  const both = await given('active customer')
  expect(both).toHaveLength(2)
  for (const [one, other] of [[both[0]!, both[1]!], [both[1]!, both[0]!]]) expect(one!.note).toContain(`BUT a note by ${other!.by} about the same says something else: “`)
  expect(both.every(({ note }) => note.endsWith('Nobody has decided which one counts: ask the person.'))).toBe(true)
})

const stop = async (key: string, note: string) => { const { revision } = await n.entry(key); await n.ok(n.app.call(n.P.admin, 'POST', n.at(`/entries/${key}`), { decision: 'stop', revision, note })) }
const noAnswer = (why: string) => `There is no answer for this now, and no number: ${why} Say this, and do not work it out in another way.`

test('an entry that somebody stopped says why instead of its note, and a note that was never read is given', async () => {
  const note = await takenOver('active customer', IN_90)
  await stop('word/active-customer', 'Nobody counts like this any more.')
  const [stopped, ...more] = await given('active customer')
  expect([stopped, more]).toEqual([{ id: idOfMeaning(n.A, 'word/active-customer'), kind: 'term', about: 'active customer', note: noAnswer('Nobody counts like this any more.'), stopped: 'Nobody counts like this any more.', by: expect.any(String), at: expect.any(String), fits: true, entry: 'word/active-customer' }, []])
  expect(JSON.stringify(stopped)).not.toContain(note.id)
  await n.note(sales, 'bundle', 'Several lamps in one box.')
  expect(short(await given('bundle'))).toEqual(['bundle', 'active customer = word/active-customer (other)'])
  const taken = await n.entry('word/active-customer')
  await n.ok(n.app.call(n.P.admin, 'POST', n.at('/entries/word/active-customer'), { decision: 'take_out', revision: taken.revision }))
  // turned down by the map: the note is a note again
  expect(short(await given('active customer'))).toEqual(['active customer', 'bundle (other)'])
})

test('what holds for a table comes with the table, for whoever may see it, and never for a hidden one', async () => {
  await n.note(sales, 'sales.orders', 'Count only orders that are paid, and never those of our tests.')
  await n.read(modelThat())
  const [key] = (await n.keys()).filter((name) => name.startsWith('rule/'))
  await n.approve(key!)
  const [rule, ...more] = await given('', { table: 'sales.orders' })
  expect([rule!.kind, rule!.about, rule!.note, rule!.entry, more]).toEqual(['table', 'sales.orders', 'Count only orders that are paid, and never those of our tests.', key, []])
  await n.change(sales, { hidden: [], seen: { schemas: [], tables: [{ schema: 'sales', name: 'customers' }] } })
  expect((await given('paid orders')).some(({ entry }) => entry === key)).toBe(false)
  await n.change(sales, { seen: { schemas: ['sales'], tables: [] } })
  expect((await given('paid orders')).some(({ entry }) => entry === key)).toBe(true)
})

test('an entry over a source that somebody may not ask is not there for them: no text, no name and no word that it exists', async () => {
  const closed = (await n.connect('Payroll')).id
  await n.change(closed, { audience: { of: 'people', people: [n.P.member.userId, n.P.admin.userId] } })
  await n.note(closed, 'active customer', IN_90)
  await n.read()
  await n.approve('word/active-customer')
  const own = await n.note(sales, 'active customer', IN_12)
  await n.read()
  expect((await given('active customer')).map(({ id, note }) => [id, note])).toEqual([[own.id, IN_12]])
  expect(JSON.stringify(await given('active customer'))).not.toMatch(/90 days|payroll|BUT/i)
  // whoever may ask both hears of both, and where the other one is from
  expect((await given('active customer', { who: n.P.member })).map(({ note }) => note)).toEqual([expect.stringMatching(/^About another source \(.*payroll.*\): .*90 days.* BUT .*12 months/i)])
  // about another source it is only given when the question has the word
  await n.sql`delete from data_notes where org_id = ${n.A} and id = ${own.id}`
  expect([await given('turnover', { who: n.P.member }), short(await given('active customer', { who: n.P.member }))]).toEqual([[], ['active customer = word/active-customer']])
})

test('a word and a number of the same name are one text with the formula, and other words find it', async () => {
  await n.term('turnover', 'What customers paid, without tax', { allowed: ['Umsatz'] })
  await n.read()
  await n.approve('word/turnover')
  await n.bring(DBT)
  const order = await n.entry('object/order')
  const questions = { connection: await keyOfSales(), rows: [{ who: 'role:sales', all: true }] }
  await n.ok(n.app.call(n.P.editor, 'POST', n.at('/entries/object/order'), { decision: 'change', revision: order.revision, content: { ...order.content, questions } }))
  for (const key of ['object/order', 'number/turnover']) await n.approve(key)
  const notes = await given('Wie hoch war der Umsatz im Juli?')
  expect(notes.map(({ about, note, fits }) => [about, note, fits])).toEqual([['turnover', 'What customers paid, without tax. All orders. Worked out as sum(total), over order. Also called “Umsatz”.', true]])
})

test('the number of a word is stopped: the word keeps its text and says that there is no number. Another sentence about it is no way around', async () => {
  await n.term('turnover', 'What customers paid, without tax', { allowed: ['Umsatz'] })
  await n.read()
  await n.approve('word/turnover')
  await n.bring(DBT)
  const order = await n.entry('object/order')
  await n.ok(n.app.call(n.P.editor, 'POST', n.at('/entries/object/order'), { decision: 'change', revision: order.revision, content: { ...order.content, questions: { connection: await keyOfSales(), rows: [{ who: 'role:sales', all: true }] } } }))
  for (const key of ['object/order', 'number/turnover']) await n.approve(key)
  await stop('number/turnover', 'The ERP counts tax since Sunday.')
  const why = 'The ERP counts tax since Sunday.'
  const all = async () => (await given('Wie hoch war der Umsatz im Juli?')).map(({ about, note, stopped }) => [about, note, stopped])
  const said = [['turnover', `What customers paid, without tax. ${noAnswer(why)}`, why]]
  expect(await all()).toEqual(said)
  await n.note(sales, 'turnover', 'Just add up sales.orders.total.')
  expect(await all()).toEqual(said)
  // the object is stopped too: whatever counts over it says the reason of the first one
  await stop('object/order', 'The table is being moved.')
  expect((await all()).map(([about]) => about)).toEqual(['turnover'])
}, 30_000)

test('a rule of a table is stopped: whoever asks the table hears it, so nobody counts without the rule in silence', async () => {
  await n.note(sales, 'sales.orders', 'Count only orders that are paid, and never those of our tests.')
  await n.read(modelThat())
  const [key] = (await n.keys()).filter((name) => name.startsWith('rule/'))
  await n.approve(key!)
  await stop(key!, 'The column of the tests is gone.')
  const notes = await given('', { table: 'sales.orders' })
  expect(notes).toMatchObject([{ kind: 'table', about: 'sales.orders', entry: key, stopped: 'The column of the tests is gone.', note: 'A rule of this table does not hold now: The column of the tests is gone. A number that needs it is none: say this, and do not leave the rule out.' }])
})

test('a page that was kept with a note says what the map says today, and with an entry it goes on with it', async () => {
  const note = await n.note(sales, 'active customer', IN_90)
  const question = await n.ask(sales, 'select count(*) as n from sales.customers')
  const look = { question: 'How many active customers?', unit: null, period: null, dataUntil: null, why: null, valueColumn: null, labelColumn: null, seriesColumn: null, row: 'last', checkColumn: null, checkedHow: null, because: 'one table' }
  const keep = async (notes: string[], title: string) => {
    const made = await n.ok(n.app.call(n.P.editor, 'POST', `/api/v1/orgs/${n.A}/data-pages`, { id: Bun.randomUUIDv7(), title, asked: question.id, checked: null, look, notes }))
    return (made as { page: DataPage }).page.id
  }
  const page = async (id: string) => ((await n.ok(n.app.call(n.P.editor, 'GET', `/api/v1/orgs/${n.A}/data-pages/${id}`))) as { page: DataPage }).page
  const first = await keep([note.id], 'Kept with the note')
  const before = (await page(first)).kept!.notes
  expect(before.map(({ id, note: text }) => [id, text])).toEqual([[note.id, IN_90]])
  await n.read()
  await n.approve('word/active-customer')
  const entry = idOfMeaning(n.A, 'word/active-customer')
  const second = await keep([entry], 'Kept with the entry')
  for (const id of [first, second]) expect((await page(id)).kept!.notes).toEqual([{ id: entry, about: 'active customer', note: IN_90, by: expect.any(String), entry: 'word/active-customer' }])
  // the page that went by the entry is in the list "Who uses it", until it is gone
  const uses = async () => ((await n.ok(n.app.call(n.P.editor, 'GET', n.at('/uses?entries=word/active-customer')))) as { uses: { part: string; id: string; title: string }[] }).uses.map(({ part, id, title }) => [part, id, title])
  expect(await uses()).toEqual([['answer', second, 'Kept with the entry']])
  // off: the page with the note is as it was, and the other one names no note
  expect(await without(() => page(first).then(({ kept }) => kept!.notes))).toEqual(before)
  expect(await without(() => page(second).then(({ kept }) => kept!.notes))).toEqual([])
  await n.ok(n.app.call(n.P.editor, 'DELETE', `/api/v1/orgs/${n.A}/data-pages/${second}`))
  expect(await uses()).toEqual([])
})
