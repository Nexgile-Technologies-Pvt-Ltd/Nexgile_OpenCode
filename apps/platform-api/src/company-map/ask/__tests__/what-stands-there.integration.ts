/**
 * #2519: what a second made-up company showed. "How many repairs did the workshop open?" gave all jobs, and "What did we charge for transport?" added francs to euros, and nothing looked wrong. Two real
 * databases, a map that has only the names of these columns, and a model that is made up: the sources themselves say what stands there.
 */
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, test } from 'bun:test'
import { AS_IT_STANDS } from '@nexgile/agent-spec/asked'
import type { DataAnswerCard, MapAskLine } from '@nexgile/platform-client'
import { ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import type { WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type DataEnv, dataEnv } from '../../../data-connections/env.ts'
import { askAcross } from '../../across/ask.ts'
import { type AcrossWorld, acrossWorld, COMPLAINTS, ENTRIES, INVOICES } from '../../across/__tests__/across-world.ts'
import { askTheMap } from '../answer.ts'
import { WHAT_THEY_ARE } from '../working-days.ts'
import { type Call, first, MODEL } from './ask-world.ts'

let w: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
const field = (title: string, more: object = {}) => ({ type: 'string', title, agents_may: ['show', 'group'], ...more })
const cents = (title: string) => ({ type: 'integer', title, agents_may: ['show', 'add_up'] })
const fieldsOf = (entry: string): object => (ENTRIES[entry] as { fields: object }).fields

beforeAll(async () => {
  w = await acrossWorld(async ({ crmShop, erpShop }) => {
    await crmShop.admin.query(`alter table sales.complaints add column kind text, add column sort text, add column code text, add column note_kind text, add column vip boolean;
      update sales.complaints set kind = (array['damage', 'late delivery', 'repair', 'recall'])[1 + id % 4], sort = (array['Reparatur', 'Wartung'])[1 + id % 2], code = (array['R', 'W'])[1 + id % 2], note_kind = 'note ' || id, vip = id % 3 = 0;
      alter table sales.accounts add column best text, add column sort text; update sales.accounts set best = case when right(account_no, 1) in ('1', '2', '3') then 'Reparatur' else 'Wartung' end, sort = case when right(account_no, 1) in ('1', '3', '5', '7', '9') then 'B' else 'P' end`)
    await erpShop.admin.query(`alter table sales.invoices add column net_ct int, add column currency text, add column home text, add column half text, add column paid_on date, add column rate numeric(9, 4);
      update sales.invoices set paid_on = sent_on + 40, net_ct = (amount * 100)::int, currency = case when no % 10 = 0 then 'CHF' else 'EUR' end, home = 'EUR', half = case when no % 3 = 0 then '' when no % 3 = 1 then 'EUR' end, rate = case when no % 10 = 0 then 1.05 else 1 end;
      create table sales.invoice_items (no int, pos int, item_ct int, primary key (no, pos));
      insert into sales.invoice_items select no, pos, 100 * pos from sales.invoices, generate_series(1, 2) pos;
      grant select on sales.invoice_items to ${erpShop.reader};
      alter table sales.invoices add column contract int; update sales.invoices set contract = no;
      create table sales.contracts (contract int primary key, customer_no text, sort text);
      insert into sales.contracts select no, customer_no, case when no % 4 = 0 then 'lift' else 'crane' end from sales.invoices;
      grant select on sales.contracts to ${erpShop.reader};
      create table sales.machines (serial int primary key, customer_no text, sort text); insert into sales.machines select contract, customer_no, sort from sales.contracts; grant select on sales.machines to ${erpShop.reader};
      alter table sales.contracts add column serial int, add column ends_on date; update sales.contracts set serial = contract, ends_on = case when contract % 8 <> 0 then date '2026-02-01' end;
      create table sales.rents (no int primary key, customer_no text, begins_on date, ends_on date);
      insert into sales.rents select no, customer_no, case when no % 5 = 0 then current_date + 400 else sent_on end, case when no % 2 = 0 then current_date + 800 end from sales.invoices;
      grant select on sales.rents to ${erpShop.reader};
      create table sales.articles (article text primary key, name text, base_unit text);
      insert into sales.articles values ('A1', 'Cable', 'M'), ('A2', 'Lamp', 'ST'), ('A3', 'Oil', 'L');
      create table sales.deliveries (no int primary key, article text, land text, qty numeric(12, 3), uom text, ordered numeric(12, 3), one text, price numeric(12, 2), price_unit int, per_one int, kind text, movement text, signed numeric(12, 2));
      insert into sales.deliveries select no, 'A' || (1 + no % 2), case when no % 2 = 0 then 'DE' else 'AT' end, no / 2.0, case when no % 40 = 0 then 'L' when no % 2 = 0 then 'kg' else 'ST' end, 2, case when no % 3 = 0 then 'KG' when no % 3 = 1 then 'kg' end, 4, case when no % 10 = 0 then 100 else 1 end, 1, case when no % 12 = 0 then 'credit_note' else 'invoice' end, case when no % 4 = 0 then 'issue' else 'receipt' end, case when no % 12 = 0 then -5 else 5 end from generate_series(1, 120) no;
      grant select on sales.articles, sales.deliveries to ${erpShop.reader}`)
  })
  app = w.x.w.app({ deps: { flags: w.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = w.quiet(dataEnv(app.deps))
  const made = await app.call(w.admin, 'POST', `/api/v1/orgs/${w.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up-company-map' })
  expect(made.status).toBe(201)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await w?.close() }, 60_000)
beforeEach(async () => {
  model.reset()
  await w.reset()
  await w.sql`delete from company_map_asked`
  w.x.w.clock.now += 61_000
})

const count = (query: string, more: object = {}): Call => ['count_with_map', { query, row: 'last', no_check: 'No other table has it.', ...more }] as Call
/** What the model was told before its last step, and the card. */
async function ask(asked: string | { question: string; follows: string }, ...queries: Array<string | Call>): Promise<{ id: string; told: string[]; card: DataAnswerCard; rounds: number }> {
  const { question, follows } = typeof asked === 'string' ? { question: asked, follows: null } : asked
  const id = Bun.randomUUIDv7()
  model.reset(first(...queries.map((query) => [typeof query === 'string' ? count(query) : query])))
  const lines: MapAskLine[] = []
  await askTheMap(app.deps, env, { orgId: w.x.A, userId: w.editor.userId, manages: false, question, follows, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) }, id })
  const card = lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0]?.card
  const told = (model.asked.at(-1)?.talk ?? []).filter((one) => one.startsWith('tool: ')).map((one) => one.slice(6))
  if (!card) throw new Error(JSON.stringify([lines, told]).slice(0, 3_000))
  return { id, told, card, rounds: model.asked.length }
}
const howMany = async (title: string): Promise<number> => Number((await w.sql`select count(*) as n from data_questions_across where title like ${`%${title}`}`)[0]!.n)
let isWithContracts = false
const ofContracts = () => w.change('object/invoice', { fields: { ...fieldsOf('object/invoice'), contract: { type: 'integer', title: 'Contract', agents_may: ['show', 'join'] } } })
async function contracts(): Promise<void> {
  if (isWithContracts) return
  isWithContracts = true
  await ofContracts()
  await w.write('object/contract', { title: 'Contract', table: 'sales.contracts', key: ['contract'], fields: { contract: { type: 'integer', title: 'Number', agents_may: ['show', 'join'] }, customer_no: field('Customer', { agents_may: ['show', 'group', 'join'] }), sort: field('Machine') }, questions: { connection: 'erp', rows: [{ who: 'role:staff', all: true }] } })
  await w.write('link/contract-debtor', { title: 'is with', from: { object: 'contract', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from' })
  await w.write('link/invoice-contract', { title: 'is for', from: { object: 'invoice', fields: ['contract'] }, to: { object: 'contract', fields: ['contract'] }, many: 'from' })
  for (const key of ['object/contract', 'link/contract-debtor', 'link/invoice-contract']) await w.approve(key)
}
let isWithItems = false
/** The lines of the invoices, each with an amount of its own. */
async function items(): Promise<void> {
  if (isWithItems) return
  isWithItems = true
  await w.write('object/invoice-item', { title: 'Invoice item', table: 'sales.invoice_items', key: ['no', 'pos'], fields: { no: { type: 'integer', title: 'Invoice', agents_may: ['show', 'join'] }, pos: { type: 'integer', title: 'Position', agents_may: ['show'] }, item_ct: cents('Amount') }, questions: { connection: 'erp', rows: [{ who: 'role:staff', all: true }] } })
  await w.write('link/item-invoice', { title: 'is on', from: { object: 'invoice-item', fields: ['no'] }, to: { object: 'invoice', fields: ['no'] }, many: 'from' })
  for (const key of ['object/invoice-item', 'link/item-invoice']) await w.approve(key)
}
const complaints = (more: object) => w.change('object/complaint', { fields: { ...fieldsOf('object/complaint'), ...more } })
const ofKind = (at: number): string => String(COMPLAINTS.filter((_, n) => (n + 1) % 4 === at).length)
const ALL = String(COMPLAINTS.length)
const EACH = 'SELECT count(*) AS n FROM complaint'

test('a word of the question stands in a column that the query never looks at: the model hears which, and whoever counts everything says so on the card', async () => {
  await complaints({ kind: field('Kind') })
  const right = await ask('How many repairs did we have?', EACH, `${EACH} WHERE kind = 'repair'`)
  expect(right.told[0]).toContain("The question says so: kind of complaint has the value 'repair', and query does not look there: it takes all the others too. When only these are meant, choose them in WHERE")
  expect([right.rounds, right.card.value, right.card.says ?? []]).toEqual([2, ofKind(2), []])
  // it was told once, and counts all of them all the same
  const before = await howMany('(what stands there)')
  const all = await ask('How many late deliveries do we have?', EACH, EACH)
  expect([all.rounds, all.card.value, all.card.says]).toEqual([2, ALL, ['"Kind" of "Complaint" can be "late delivery", and all the others count here too.']])
  // the source was asked once for both
  expect(await howMany('(what stands there)') - before).toBe(1)
  // the same for rows that are only looked for, and for those that are counted as rows
  const inside = 'SELECT count(*) AS n FROM customer c WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.account_no = c.account_no)'
  expect((await ask('How many customers had a repair?', inside, inside)).card.says).toEqual(['"Kind" of "Complaint" can be "repair", and all the others count here too.'])
})
test('the word is a part of the name of the table: "repairs" are not every "repair case", and whoever says the whole name means what it is', async () => {
  await w.change('object/complaint', { title: 'Repair case', fields: { ...fieldsOf('object/complaint'), kind: field('Kind') } })
  const says = ['"Kind" of "Repair case" can be "repair", and all the others count here too.']
  const { told, rounds, card } = await ask('How many repairs did we have?', EACH, EACH)
  expect([told[0]!.includes("The question says so: kind of complaint has the value 'repair'"), rounds, card.value, card.says]).toEqual([true, 2, ALL, says])
  expect((await ask('How many repair cases did we have?', EACH, EACH)).card.says ?? []).toEqual([])
  // no other word is needed
  expect((await ask('Repairs?', EACH, EACH)).card.says).toEqual(says)
  // nor does the name that the query gives its own number say it
  await w.change('object/complaint', { title: 'Complaint', fields: { ...fieldsOf('object/complaint'), kind: field('Kind') } })
  const named = 'SELECT count(*) AS repairs FROM complaint'
  expect((await ask('How many repairs did we have?', named, named)).card.says).toEqual(['"Kind" of "Complaint" can be "repair", and all the others count here too.'])
})
test('a question that says it in another language: the model hears the values once, and nothing stands on the card', async () => {
  await complaints({ sort: field('Type') })
  const { told, rounds, card } = await ask('How many repairs did we have?', EACH, `${EACH} WHERE sort = 'Reparatur'`)
  expect(told[0]).toMatch(/sort of complaint has the values '(Reparatur|Wartung)', '(Reparatur|Wartung)'\. query does not look there\./)
  expect([rounds, card.says ?? []]).toEqual([2, []])
  const all = await ask('How many complaints came from our repairs?', EACH, EACH)
  expect([all.rounds, all.card.value, all.card.says ?? []]).toEqual([2, ALL, []])
})
test('the words of the question were found in the language of the source already: no other column is named', async () => {
  await complaints({ sort: field('Type'), note_kind: field('Kind of note'), kind: field('Kind') })
  const [REPAIRS, DAMAGED] = [`${EACH} WHERE sort = 'Reparatur'`, `${EACH} WHERE sort = 'Reparatur' AND kind = 'damage'`]
  expect((await ask('How many factory overhauls did we have?', REPAIRS)).rounds).toBe(1)
  // two things were asked for, and one was found
  const half = await ask('How many overhauls with broken parts?', REPAIRS, DAMAGED)
  expect([half.told[0]?.includes('kind of complaint has the values'), half.rounds]).toEqual([true, 2])
  // what is left out is not what was asked for
  expect((await ask('How many factory overhauls do we have?', `${EACH} WHERE sort <> 'Wartung'`, REPAIRS)).told[0]).toContain('kind of complaint has the values')
})
test('the question wants only a part, and the query takes everything: the model hears it once, and the card says it when it stays so', async () => {
  await complaints({ kind: field('Kind') })
  const says = ['The question says "only forklifts", and what was counted never names it.']
  const right = await ask('How many complaints were there, only forklifts?', EACH, `${EACH} WHERE kind = 'repair'`)
  expect(right.told[0]).toContain('The question says "only forklifts", and query takes every row: nothing in it chooses a part. Look which column of the map says it')
  expect([right.rounds, right.card.says ?? []]).toEqual([2, []])
  const all = await ask('How many complaints do we have, only forklifts?', EACH, EACH)
  expect([all.rounds, all.card.value, all.card.says]).toEqual([2, ALL, says])
  // a question in another language over a map in English can name what the map has in its own words, so only the model is asked
  const other = await ask('Wie viele Reklamationen haben wir für Gabelstapler?', EACH, EACH)
  expect([other.told[0]!.includes('The question says "für Gabelstapler", and query takes every row'), other.rounds, other.card.says ?? []]).toEqual([true, 2, []])
})
test('the kind stands in a table that the query does not use: the source says that the word is one of its values, in whatever language the question is', async () => {
  await contracts()
  const fields = { contract: { type: 'integer', title: 'Number', agents_may: ['show', 'join'] }, customer_no: field('Customer', { agents_may: ['show', 'group', 'join'] }) }
  await w.change('object/contract', { fields: { ...fields, sort: field('Kind of machine') } })
  const [ALL_OF_THEM, WITH_LIFT] = ['SELECT count(*) AS n FROM debtor d', "SELECT count(*) AS n FROM debtor d WHERE EXISTS (SELECT 1 FROM contract k WHERE k.customer_no = d.customer_no AND k.sort = 'lift')"]
  const right = await ask('Wie viele Debitoren gibt es mit Lift?', ALL_OF_THEM, WITH_LIFT)
  expect(right.told[0]).toContain("The question says \"mit Lift\", and query takes every row: nothing in it chooses a part. sort of contract has the value 'lift'. Follow the links of the map from what is counted to there, and choose it in WHERE, such as with EXISTS")
  expect([right.rounds, right.card.says?.filter((one) => one.startsWith('The question says')) ?? []]).toEqual([2, []])
  const stays = await ask('Wie viele Debitoren haben wir mit Lift?', ALL_OF_THEM, ALL_OF_THEM)
  expect([stays.rounds, stays.card.says]).toEqual([2, ['The question says "mit Lift", and what was counted never names it.']])
  // no source has it, so the card says nothing about a word in another language
  const other = await ask('Wie viele Debitoren haben wir mit Bagger?', ALL_OF_THEM, ALL_OF_THEM)
  expect([other.told[0]!.includes('Look which column of the map says it'), other.rounds, other.card.says ?? []]).toEqual([true, 2, []])
  await w.change('object/contract', { fields: { ...fields, sort: field('Machine') } })
})
test('a share of the whole, as most models write it: (SELECT sum(…) …) in a column, also where HAVING leaves a group out', async () => {
  await contracts()
  const rows = 'FROM invoice i JOIN contract k ON i.contract = k.contract'
  const cents = (is: (no: number) => boolean): number => INVOICES.filter(({ no }) => is(no)).reduce((sum, { cents: one }) => sum + one, 0)
  const [lifts, all] = [cents((no) => no % 4 === 0), cents(() => true)]
  // the same question is answered out of what was kept
  const shares = async (question: string, query: string): Promise<Array<[string, string]>> => {
    const { card } = await ask(question, count(query, { row: 'all', label_column: 'sort', value_column: 'share' }), count(query, { row: 'all', label_column: 'sort', value_column: 'share' }))
    return card.points!.labels.map((label, at): [string, string] => [label, Number(card.points!.series[0]!.values[at]).toFixed(4)]).sort()
  }
  const [crane, lift] = [['crane', (100 * (all - lifts) / all).toFixed(4)], ['lift', (100 * lifts / all).toFixed(4)]] as Array<[string, string]>
  expect(await shares('Which share of what we invoiced is for which machine, in percent?', `SELECT k.sort, 100 * sum(i.amount) / (SELECT sum(i.amount) ${rows}) AS share ${rows} GROUP BY k.sort`)).toEqual([crane!, lift!])
  expect(await shares('What share of our invoices has each machine, in percent?', `SELECT k.sort, 100 * sum(i.amount) / sum(i.amount) OVER () AS share ${rows} GROUP BY k.sort`)).toEqual([crane!, lift!])
  expect(await shares(`What share of our invoices has each machine with more than ${INVOICES.length / 2} of them, in percent?`, `WITH whole AS (SELECT sum(i.amount) AS w ${rows}) SELECT k.sort, 100 * sum(i.amount) / (SELECT w FROM whole) AS share ${rows} GROUP BY k.sort HAVING count(*) > ${INVOICES.length / 2}`)).toEqual([crane!])
})
test('who chooses twice and counts once hears of the second part, when a source has the word for it, and the card says it when it stays so (#2558)', async () => {
  await contracts()
  const fields = { contract: { type: 'integer', title: 'Number', agents_may: ['show', 'join'] }, customer_no: field('Customer', { agents_may: ['show', 'group', 'join'] }) }
  await w.change('object/contract', { fields: { ...fields, sort: field('Kind of machine') } })
  onTestFinished(() => w.change('object/contract', { fields: { ...fields, sort: field('Machine') } }))
  const once = 'SELECT sum(i.amount) AS t FROM invoice i JOIN debtor d ON i.customer_no = d.customer_no WHERE i.amount > 0'
  const both = `${once} AND EXISTS (SELECT 1 FROM contract k WHERE k.customer_no = d.customer_no AND k.sort = 'lift')`
  const asked = 'What did we charge debtors of ours who have a lift?'
  const right = await ask(asked, once, both)
  expect(right.told[0]).toContain("The question says \"have a lift\", and what query chooses is something else. sort of contract has the value 'lift'. Follow the links of the map from what is counted to there, and choose it in WHERE, such as with EXISTS, beside what query chooses already, and say so in title.")
  const isSaid = ({ says }: { says?: string[] }): boolean => says?.includes('The question says "have a lift", and what was counted never names it.') ?? false
  expect([right.rounds, isSaid(right.card)]).toEqual([2, false])
  const stays = await ask(asked.replace('of ours', 'on our books'), once, once)
  expect([stays.rounds, isSaid(stays.card)]).toEqual([2, true])
  // no source has the word, or the query says it by another one
  for (const [question, query] of [['What did we charge debtors of ours who have a boat?', once], ['What did we charge debtors of ours who have a lift?', both.replace("k.sort = 'lift'", 'k.contract > 0')]] as const) {
    const { told, card } = await ask(question, query, query)
    expect([question, told.join('\n').includes('what query chooses is something else'), card.says?.some((one) => one.startsWith('The question says')) ?? false]).toEqual([question, false, false])
  }
})
test('"with lifts only" counts every invoice of each customer with a lift: the model hears what leads there, and the card says it when it stays so', async () => {
  await contracts()
  const theirs = "SELECT sum(i.amount) AS t FROM invoice i JOIN debtor d ON i.customer_no = d.customer_no WHERE EXISTS (SELECT 1 FROM contract k WHERE k.customer_no = d.customer_no AND k.sort = 'lift')"
  const own = "SELECT sum(i.amount) AS t FROM invoice i WHERE EXISTS (SELECT 1 FROM contract k WHERE k.contract = i.contract AND k.sort = 'lift')"
  const euros = (is: (no: number) => boolean): string => (INVOICES.filter(({ no }) => is(no)).reduce((sum, { cents: one }) => sum + one, 0) / 100).toFixed(2)
  const withLift = new Set(INVOICES.filter(({ no }) => no % 4 === 0).map(({ customer }) => customer))
  const right = await ask('What did we charge with lifts only?', theirs, own)
  expect(right.told[0]).toContain('query takes every invoice of each debtor that has any contract in EXISTS, also those that have nothing to do with it. The map has a link between invoice and contract itself: begin with contract in EXISTS, and hold it against invoice in its WHERE, not against debtor. Write EXISTS (SELECT 1 FROM contract WHERE invoice.contract = contract.contract AND …), with the other tables and the conditions that stand inside of EXISTS now. Keep all the rest')
  expect([right.rounds, Number(right.card.value).toFixed(2), right.card.says?.filter((one) => one.startsWith('Every row of')) ?? []]).toEqual([2, euros((no) => no % 4 === 0), []])
  // the invoices themselves, held against the customer
  const again = theirs.replace('contract k WHERE', 'invoice k JOIN contract c ON k.contract = c.contract WHERE').replace("k.sort", 'c.sort')
  const same = await ask('What did we charge, only with lifts?', again, own)
  expect(same.told[0]).toContain('query takes every invoice of each debtor that has one such in EXISTS, also those that have nothing to do with it. Hold the one inside against the one that is counted by the key of invoice, not by debtor, and it is the same row. Keep all the rest')
  expect([same.rounds, Number(same.card.value).toFixed(2)]).toEqual([2, euros((no) => no % 4 === 0)])
  expect((await ask('What was charged only with lifts?', again, again)).card.says).toContain('Each "Debtor" with one "Invoice" that matches counts here with all of them, also those that do not match.')
  const stays = await ask('What was charged, with lifts only?', theirs, theirs)
  expect([stays.rounds, Number(stays.card.value).toFixed(2), stays.card.says?.includes('Every row of "Invoice" counts here whose "Debtor" has one of "Contract", also those that have nothing to do with it.')]).toEqual([2, euros((no) => withLift.has(INVOICES[no - 1]!.customer)), true])
  // a number of the company is asked of the debtors themselves, and the invoices stand nowhere
  const number = "SELECT turnover FROM debtor WHERE EXISTS (SELECT 1 FROM contract k WHERE k.customer_no = debtor.customer_no AND k.sort = 'lift')"
  const begun = "SELECT turnover FROM invoice JOIN debtor ON invoice.customer_no = debtor.customer_no WHERE EXISTS (SELECT 1 FROM contract WHERE invoice.contract = contract.contract AND contract.sort = 'lift')"
  const named = await ask('What was our turnover with lifts alone?', number, begun)
  expect(named.told[0]).toContain('query does not name invoice yet: begin it with FROM invoice JOIN debtor ON invoice.customer_no = debtor.customer_no, and write EXISTS (SELECT 1 FROM contract WHERE invoice.contract = contract.contract AND …), with the other tables')
  expect([named.rounds, Number(named.card.value).toFixed(2)]).toEqual([2, euros((no) => no % 4 === 0)])
  // "by debtor" splits them and chooses none
  for (const question of ['What did we charge by debtor, with lifts only?', 'Was haben wir je Kunde mit Lift berechnet?', 'Was haben wir nach Kunden mit Lift berechnet?', 'Which customers did we charge the most with lifts?', 'Largest debtors by what we charged with lifts', 'Top 3 customers by revenue with lifts', 'Die größten Kunden nach Umsatz mit Liften', 'Welche Kunden aus Österreich hatten den höchsten Umsatz mit Liften?', 'Umsatz je Kunde, die Lifte allein', 'Which customers in Austria did we charge the most with lifts?']) expect([question, (await ask(question, theirs, theirs)).card.says?.filter((one) => one.startsWith('Every row of')).length]).toEqual([question, 1])
  // whoever speaks of them means all that is theirs, in other words and in another language too
  for (const question of ['What did we charge debtors with a lift?', 'What was paid by debtors with a lift?', 'What did we charge our customers with a lift?', 'What did we charge by month to customers with a lift?', 'Was haben wir den Kunden mit einem Lift berechnet?', 'Was haben wir den Kunden, die einen Lift haben, berechnet?', 'Combien avons-nous facturé aux clients qui ont un lift ?', 'リフトを借りた顧客への請求額は？',
    // where they are, or the verb, stands between them and what is theirs (#2558)
    'Umsatz mit Kunden aus unserem Bestand, die einen Lift haben', 'Was haben wir den Kunden berechnet, die einen Lift haben?', 'What did we charge customers of ours who have a lift?', 'What did we charge the customers on our books whose lift is ours?', 'Combien avons-nous facturé aux clients de chez nous qui ont un lift ?']) expect([question, (await ask(question, theirs)).rounds]).toEqual([question, 1])
})
test('invoices that are looked for by way of their contracts: the model hears of the nearer link, and the card says what such a way leaves out (#2556)', async () => {
  await contracts()
  const { content: { fields } } = await w.map(w.editor, 'GET', '/entries/object/invoice')
  await w.change('object/invoice', { fields: { ...fields, contract: { ...fields.contract, nullable: true } } })
  onTestFinished(() => w.change('object/invoice', { fields }))
  const from = (rest: string): string => `SELECT count(*) AS n FROM debtor d WHERE EXISTS (SELECT 1 FROM invoice i ${rest} = d.customer_no)`
  const [round, near] = [from('JOIN contract k ON i.contract = k.contract WHERE k.customer_no'), from('WHERE i.customer_no')]
  const right = await ask('How many debtors got an invoice?', round, near)
  expect(right.told[0]).toContain('query looks for invoice by way of contract, so each invoice without contract, or with a wrong one, is missing. The map has a link of its own from invoice to debtor: invoice.customer_no = debtor.customer_no.')
  expect([right.rounds, right.card.says ?? []]).toEqual([2, []])
  const stays = await ask('How many debtors have an invoice?', round, round)
  expect([stays.rounds, stays.card.says]).toEqual([2, ['Not counted here: rows of "Invoice" without an entry in "Contract", because they are looked for by way of it.']])
})
test('the time of the question is missing in a number of the company that has days: the card says it when the model forgets it (#2556)', async () => {
  const [all, ofMonth, rows] = ['SELECT turnover FROM invoice', "SELECT turnover FROM invoice WHERE during('last month')", 'SELECT count(*) AS n FROM invoice']
  const { told, card, rounds } = await ask('What was our turnover last month?', all, all)
  expect([told[0]!.includes('The question names a time ("last month"), and nothing in query chooses these days'), rounds, card.period, card.says]).toEqual([true, 2, null, ['The question says "last month", and what was counted never names it.']])
  expect((await ask('What turnover did we have last month?', ofMonth, ofMonth)).card.says ?? []).toEqual([])
  // of a year that is over, and of rows without a day, it is said in other words, and once
  expect((await ask('What was our turnover in 2024?', all, all)).card.says).toEqual(['The question names 2024, and nothing here is of that time: it counts what is there now.'])
  expect((await ask('How many invoices did we send last month?', rows, rows)).card.says).toEqual(['The question names "last month", and nothing here is of that time: it counts what is there now.'])
})
test('the time of the question stands at another number, or the last month stands there for the whole year: the card says it', async () => {
  const beside = count("SELECT count(*) AS sent_2026, sum(amount) FILTER (WHERE during(sent_on, '2026')) AS t FROM invoice", { value_column: 'sent_2026' })
  const counted = '"sent 2026" counts all days here: only another number of this answer has the time of the question.'
  expect((await ask('How many invoices did we send in 2026?', beside, beside, beside)).card.says).toContain(counted)
  const both = count("SELECT count(*) AS sent_2026, sum(amount) AS t FROM invoice WHERE during(sent_on, '2026')", { value_column: 'sent_2026' })
  expect((await ask('How many invoices were sent in 2026?', both, both, both)).card.says).not.toContain(counted)
  // two of them beside each other, and the name of the one says what it is not
  const two = (first: string) => count(`SELECT ${first}, count(*) FILTER (WHERE during(sent_on, '2025')) AS sent_2025 FROM invoice`, { row: 'all' })
  const named = '"sent december 2026" counts all days here: only another number of this answer has the time of the question.'
  const [all, december] = [two('count(*) AS sent_december_2026'), two("count(*) FILTER (WHERE during(sent_on, '2026-12')) AS sent_december_2026")]
  expect((await ask('How many invoices did we send in December 2026, and how many in 2025?', all, all, all)).card.says).toContain(named)
  expect((await ask('How many invoices were sent in December 2026, and how many in 2025?', december, december, december)).card.says ?? []).not.toContain(named)
  const months = count("SELECT date_trunc('month', sent_on) AS month, count(*) AS n FROM invoice WHERE during(sent_on, '2026') GROUP BY 1 ORDER BY 1", { label_column: 'month', value_column: 'n' })
  const last = 'The number here is of "2026-12" alone, the last of these lines, and the question asks for one number of all.'
  const { card } = await ask('How many invoices did we have in 2026?', months, months, months)
  expect([card.points?.labels.length, card.value, card.says]).toEqual([12, card.points!.series[0]!.values.at(-1)!, [last]])
  expect((await ask('How did the number of invoices develop in 2026, month by month?', months, months)).card.says ?? []).toEqual([])
})
test('who asks for those that got nothing does not get those that got something, without a word (#2481)', async () => {
  const some = (more: string): string => `SELECT count(*) AS n FROM debtor d WHERE ${more}EXISTS (SELECT 1 FROM invoice i WHERE i.customer_no = d.customer_no AND during(i.sent_on, '2026-12'))`
  const said = 'The question says "nothing", and what was counted never names it.'
  const right = await ask('How many debtors got nothing in December 2026?', some(''), some('NOT '))
  expect([right.told.some((one) => one.includes('The question asks for those that have none or did not, and query shows those that have or did.')), right.card.says ?? []]).toEqual([true, expect.not.arrayContaining([said])])
  const wrong = await ask('How many debtors got nothing at all in December 2026?', some(''), some(''), some(''))
  expect(wrong.card.says).toContain(said)
  expect(Number(wrong.card.value)).not.toBe(Number(right.card.value))
})
test('a rent that begins next year does not run today: the model hears that it forgot the first day, and the card says it when it stays (#2481)', async () => {
  const day = (title: string) => field(title, { format: 'date', agents_may: ['show', 'group'] })
  await w.write('object/rent', { title: 'Rents', table: 'sales.rents', key: ['no'], fields: { no: { type: 'integer', title: 'Number', agents_may: ['show'] }, customer_no: field('Customer', { agents_may: ['show', 'group', 'join'] }), begins_on: day('First day'), ends_on: day('Last day') }, questions: { connection: 'erp', rows: [{ who: 'role:sales', all: true }] } })
  await w.approve('object/rent')
  const runs = (more: string) => count(`SELECT count(*) AS n FROM rent WHERE ${more}(ends_on IS NULL OR ends_on >= today())`)
  const right = await ask('How many rents run today?', runs(''), runs('begins_on <= today() AND '))
  const said = '"First day" of "Rents" is not looked at here, so what only begins later counts too.'
  expect([right.told.some((one) => one.includes('never looks at begins_on (First day), so what only begins later counts too.')), (right.card.says ?? []).includes(said), right.rounds]).toEqual([true, false, 2])
  const wrong = await ask('How many of the rents run at the moment?', runs(''), runs(''))
  expect([wrong.card.says, Number(wrong.card.value) > Number(right.card.value)]).toEqual([[said], true])
})
test('one number under two names: the model hears it, and the card says that the two are the same (#2556)', async () => {
  const same = (late: string): Call => count(`SELECT count(*) AS in_june, count(*)${late} AS in_may FROM invoice WHERE during(sent_on, '2026-06')`, { row: 'all' })
  const each = count("SELECT count(*) FILTER (WHERE during(sent_on, '2026-06')) AS in_june, count(*) FILTER (WHERE during(sent_on, '2026-05')) AS in_may FROM invoice", { row: 'all' })
  const right = await ask('How many invoices did we send in June 2026, and how many in May?', same(''), each)
  expect(right.told[0]).toContain('"in june" and "in may" are one and the same number here, so the second one says nothing of its own. Each column of query has the time and the conditions of WHERE, whatever its name says.')
  expect([right.rounds, right.card.says ?? []]).toEqual([2, []])
  const stays = await ask('How many invoices were sent in June 2026, and how many in May?', same(''), same(''), same(''))
  expect(stays.card.says).toContain('"in june" and "in may" are one and the same number here, so the second one says nothing of its own.')
})
test('the query chooses by this word at the customers, and the complaints say it themselves: the model hears where', async () => {
  await complaints({ sort: field('Type of work') })
  await w.change('object/account', { fields: { ...fieldsOf('object/account'), best: field('Best known for') } })
  const far = "SELECT count(*) AS n FROM complaint c WHERE EXISTS (SELECT 1 FROM account k WHERE k.account_no = c.account_no AND k.best = 'Reparatur')"
  const near = "SELECT count(*) AS n FROM complaint WHERE sort = 'Reparatur'"
  const { told, rounds, card } = await ask('How many complaints for Reparatur did we have?', far, near)
  expect(told[0]).toContain("The question says so: sort of complaint has the value 'Reparatur', and query does not look there: it takes all the others too.")
  expect([rounds, card.value, card.says ?? []]).toEqual([2, String(COMPLAINTS.filter((_, n) => (n + 1) % 2 === 0).length), []])
  const same = await ask('How many complaints for Reparatur are there?', far, far)
  expect([same.rounds, same.card.says]).toEqual([2, ['"Type of work" of "Complaint" can be "Reparatur", and all the others count here too.']])
})
test('nothing is asked and nothing is told when it cannot matter', async () => {
  await complaints({ kind: field('Kind') })
  const before = await howMany('(what stands there)')
  // the query looks there, or the question has no word that is left
  for (const [question, query] of [['How many repairs are there?', `${EACH} WHERE kind = 'repair'`], ['complaint', EACH]] as const) expect([question, (await ask(question, query)).rounds]).toEqual([question, 1])
  expect(await howMany('(what stands there)')).toBe(before)
  // it was looked at, and none of its values is meant: only words in which people ask are left
  expect((await ask('How many complaints do we have today?', EACH)).rounds).toBe(1)
  expect(await howMany('(what stands there)')).toBe(before + 1)
  // codes say nothing to anybody, and a column with a text of its own in each row is no kind
  await complaints({ code: field('Type', { description: 'R or W.' }), note_kind: field('Kind of note') })
  const other = await ask('How many repairs were noted?', EACH)
  expect([other.rounds, other.card.says ?? []]).toEqual([1, []])
})
test('what the map says of the values itself is not asked for', async () => {
  await complaints({ code: field('Work', { enum: ['R', 'W'], value_words: [{ word: 'repair', values: ['R'] }, { word: 'upkeep', values: ['W'] }] }) })
  const before = await howMany('(what stands there)')
  const { told, card } = await ask('How many repairs did we have?', EACH, EACH)
  expect(told[0]).toContain("code of complaint has the value 'R'")
  expect(card.says).toEqual(['"Work" of "Complaint" can be "repair", and all the others count here too.'])
  expect(await howMany('(what stands there)')).toBe(before)
  // none of them is a word of the question: the model has read them in the map
  await complaints({ kind: field('Kind', { enum: ['damage', 'late delivery', 'repair', 'recall'] }) })
  expect((await ask('Wie viele Reparaturen waren es?', EACH)).rounds).toBe(1)
})

test('the question names another day of the same rows than the number goes by: the model hears once which one it is', async () => {
  const paidOn = { type: 'string', format: 'date', title: 'Paid on', agents_may: ['show', 'group'] }
  await w.change('object/invoice', { fields: { ...fieldsOf('object/invoice'), paid_on: paidOn } })
  const sent = "SELECT turnover FROM invoice WHERE during('2026-05')"
  const paid = "SELECT turnover FROM invoice WHERE during(paid_on, '2026-05')"
  const right = await ask('How much was paid in May 2026?', sent, paid)
  expect(right.told[0]).toContain('The question says "paid", and query goes by "sent_on". paid_on of invoice is another day of the same rows. When the question asks by that day, choose the time with it in WHERE')
  const [{ euros }] = await w.erpShop.admin.query("select sum(amount)::text as euros from sales.invoices where sent_on + 40 between '2026-05-01' and '2026-05-31'").then(({ rows }) => rows as [{ euros: string }])
  expect([right.rounds, Number(right.card.value)]).toEqual([2, Number(euros)])
  // it was told once, and what nobody asked is not told
  const stays = await ask('Which amount did customers pay in May 2026, by the day when it was paid?', sent, sent)
  expect([stays.rounds, stays.card.says]).toEqual([2, ['The time here goes by "sent_on", and the question says "paid".']])
  // a column that the model calls "paid" is no reason to believe it
  const called = await ask('What was paid in May 2026 in all?', "SELECT turnover AS amount_paid FROM invoice WHERE during('2026-05')", paid)
  expect([called.rounds, Number(called.card.value), called.card.says ?? []]).toEqual([2, Number(euros), []])
  const plain = await ask('What was our turnover in May 2026?', sent)
  expect(plain.rounds).toBe(1)
  // a question that goes on from one that named the day keeps it, and hears once when it does not
  const [bySent, byPaid] = ['', 'paid_on, '].map((day) => count(`SELECT customer_no, turnover FROM invoice WHERE during(${day}'2026-05') GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 5`, { row: 'all', label_column: 'customer_no', whole_question: 'The five largest amounts by customer in May 2026' })) as [Call, Call]
  const goesOn = (follows: string, question = 'by customer please'): { question: string; follows: string } => ({ question, follows })
  const split = await ask(goesOn(right.id), bySent, byPaid)
  expect(split.told[0]).toContain('The question goes on from one that says "paid", and query goes by "sent_on". paid_on of invoice is another day of the same rows.')
  expect([split.rounds, split.card.says ?? []]).toEqual([2, []])
  expect((await ask(goesOn(right.id, 'and the same by customer'), bySent, bySent)).card.says).toEqual(['The time here goes by "sent_on", and the question says "paid".'])
  expect((await ask(goesOn(plain.id), bySent)).rounds).toBe(1)

  // a time by the day of the number, and a line for each month of the other one
  const [mixed, one] = ["SELECT date_trunc('month', paid_on) AS month, turnover FROM invoice WHERE during('2026') GROUP BY 1", "SELECT date_trunc('month') AS month, turnover FROM invoice WHERE during('2026') GROUP BY 1"]
  const months = await ask('Turnover of 2026 by month', mixed, one)
  expect(months.told[0]).toContain('during without a column goes by "sent_on", the day of turnover, and query gives a line for each "Paid on": two days of the same rows.')
  expect(months.rounds).toBe(2)
  // the question names the day of the lines: it is that one
  const both = "SELECT date_trunc('month', paid_on) AS month, turnover FROM invoice WHERE during(paid_on, '2026') GROUP BY 1"
  const byPayment = await ask('How much was paid in each month of 2026?', mixed, both)
  expect(byPayment.told[0]).toContain(`The question says "paid", so choose the time by that day as well: during(paid_on, '2026-12'), also in check_query.`)
  expect([byPayment.rounds, (byPayment.card.says ?? []).filter((one) => one.startsWith('The time here'))]).toEqual([2, []])
  // who stays with both: the card says so
  expect((await ask('Turnover of 2026, a line for each month', mixed, mixed)).card.says).toContain('The time here goes by "sent_on", and each line goes by "Paid on".')
  expect((await ask('Turnover of each month of 2026', one)).rounds).toBe(1)
})

test('a question about working days: the model hears once that Saturdays and Sundays are among the days, and how many others there are', async () => {
  const [each, mean] = ["SELECT avg(turnover) AS a_day FROM (SELECT date_trunc('day', sent_on) AS day, turnover FROM invoice WHERE during(sent_on, '2026-05') GROUP BY 1)", "SELECT turnover / 21.0 AS a_day FROM invoice WHERE during(sent_on, '2026-05')"]
  const right = await ask('What is our turnover per working day in May 2026?', each, mean)
  expect(right.told[0]).toContain('divide the number of the whole time by them: from 2026-05-01 to 2026-05-31 there are 21 days from Monday to Friday, so write / 21.0, and')
  const [{ euros }] = await w.erpShop.admin.query("select (sum(amount) / 21)::text as euros from sales.invoices where sent_on between '2026-05-01' and '2026-05-31'").then(({ rows }) => rows as [{ euros: string }])
  const SAYS = 'The question speaks of working days, and every day of the week counts here.'
  const ONLY = 'Working days are Monday to Friday here, and holidays are among them.'
  expect([right.rounds, Number(right.card.value).toFixed(2), (right.card.says ?? []).includes(SAYS), (right.card.says ?? []).includes(ONLY)]).toEqual([2, Number(euros).toFixed(2), false, true])
  const stays = await ask('Turnover per business day in May 2026', each, each)
  expect([stays.rounds, (stays.card.says ?? []).includes(SAYS), (stays.card.says ?? []).includes(ONLY)]).toEqual([2, true, false])
  // between two days nobody takes the weekends out: the model hears nothing that it cannot do, and the card says it
  const lasts = await ask('How many working days lie between the invoice and today, on average?', "SELECT avg(days_between(sent_on, today())) AS days FROM invoice WHERE during(sent_on, '2026-05')")
  expect([lasts.rounds, lasts.told.some((one) => one.includes('divide the number')), (lasts.card.says ?? []).includes(SAYS)]).toEqual([1, false, true])
  expect((await ask('What is our turnover per day in May 2026?', each, each)).card.says ?? []).not.toContain(SAYS)
})

test('how much there is per day: the model hears once that it divided by the rows, or only by the days that have one, and the card says it when it stays so (#2564)', async () => {
  // all invoices of a month went out on one day
  const [rows, days, lines, right] = ["SELECT sum(turnover) / count(*) AS a_day FROM invoice WHERE during(sent_on, '2026-05')", "SELECT turnover / count(DISTINCT sent_on) AS a_day FROM invoice WHERE during(sent_on, '2026-05')",
    "SELECT avg(turnover) AS a_day FROM (SELECT date_trunc('day', sent_on) AS day, turnover FROM invoice WHERE during(sent_on, '2026-05') GROUP BY 1)", "SELECT turnover / 31.0 AS a_day FROM invoice WHERE during(sent_on, '2026-05')"]
  const [PER_ROW, LEFT_OUT] = ['This is a mean of each row, and the question asks for how much there is per day.', 'Only days with at least one row count here, and the others are left out.']
  const saysOf = ({ card }: Awaited<ReturnType<typeof ask>>) => [PER_ROW, LEFT_OUT].map((one) => (card.says ?? []).includes(one))
  // the same question once more gets the answer that it had
  for (const [as, query, hint, said] of [['', rows, 'query gives the mean of each row', [true, false]], [' please', days, 'count(DISTINCT sent_on) leaves out every day on which nothing happened', [false, true]], [', please', lines, 'a line for each sent_on leaves out every day on which nothing happened', [false, true]]] as const) {
    const heard = await ask(`What is our turnover per day in May 2026${as}?`, query, right)
    expect([query, heard.told[0]]).toEqual([query, expect.stringContaining(hint)])
    expect(heard.told[0]).toContain('From 2026-05-01 to 2026-05-31 there are 31 days: divide the number of the whole time by them, so write / 31.0.')
    expect([query, heard.rounds, ...saysOf(heard)]).toEqual([query, 2, false, false])
    const stays = await ask(`Turnover a day in May 2026${as}`, query, query)
    expect([query, stays.rounds, ...saysOf(stays)]).toEqual([query, 2, ...said])
    // "on which days" and the mean of an invoice are other questions
    const other = await ask(`What is our average invoice in May 2026${as}?`, query, query)
    expect([query, ...saysOf(other)]).toEqual([query, false, false])
  }
})

test('what a working day is, is nothing to ask back and no reason to give up: the model hears once that it is Monday to Friday (#2564)', async () => {
  // the same question once more gets the answer that it had
  let times = 0
  const question = (): string => `${'Please, '.repeat(times++)}what is our turnover per working day in May 2026?`
  const right = "SELECT turnover / 21.0 AS a_day FROM invoice WHERE during(sent_on, '2026-05')"
  const givesUp: Call = ['cannot_answer', { reasons: [{ why: 'meaning', of: 'per working day' }] }]
  const asksBack: Call = ['ask_back', { question: 'How should the turnover per working day be counted?', options: ['Divided by the workdays of the month', 'Divided by the days that had turnover'] }]
  for (const open of [givesUp, asksBack]) {
    const { told, card, rounds } = await ask(question(), open, right)
    expect([open[0], told[0], rounds]).toEqual([open[0], WHAT_THEY_ARE, 2])
    expect(card.says ?? []).toContain('Working days are Monday to Friday here, and holidays are among them.')
    // who says it again is believed
    await expect(ask(question(), open, open)).rejects.toThrow(open[0] === 'ask_back' ? '"result":"which"' : '"result":"none"')
    expect(model.asked.length).toBe(2)
  }
  // something else is open, or the question says nothing of working days
  await expect(ask(question(), ['ask_back', { question: 'Which turnover?', options: ['With tax', 'Without tax'] }])).rejects.toThrow('"result":"which"')
  expect(model.asked.length).toBe(1)
  await expect(ask('What is our turnover per day in May 2026?', asksBack)).rejects.toThrow('"result":"which"')
})

const NET = 'SELECT sum(net_ct) / 100 AS net FROM invoice'
const note = (of = 'Invoice', amount = 'Net amount'): string => `"${amount}" of "${of}" is added up as it stands, whatever currency "Currency" of "Invoice" names.`
const sumOf = (rate: number): number => Math.round(INVOICES.reduce((sum, { no, cents: one }) => sum + one * (no % 10 === 0 ? rate : 1), 0) * 100) / 10_000
test('amounts in two currencies that are added up as they stand: the model hears which there are, and the card says it when nothing is changed', async () => {
  await w.change('object/invoice', { fields: { ...fieldsOf('object/invoice'), net_ct: cents('Net amount'), currency: field('Currency'), rate: { type: 'string', format: 'decimal', title: 'Exchange rate', agents_may: ['show', 'add_up'] } } })
  const right = await ask('What did we invoice?', NET, 'SELECT sum(net_ct * rate) / 100 AS net FROM invoice')
  expect(right.told[0]).toContain("query adds up amounts of several currencies as if they were one: currency of invoice has 'EUR', 'CHF'.")
  expect([right.rounds, Number(right.card.value), right.card.says ?? []]).toEqual([2, sumOf(1.05), []])
  const wrong = await ask('What is the sum of all invoices?', NET, NET)
  expect([wrong.rounds, Number(wrong.card.value), wrong.card.says]).toEqual([2, sumOf(1), [note()]])
  // the lines have no currency of their own
  await items()
  const all = 'SELECT sum(item_ct) / 100 AS net FROM invoice_item'
  const lines = await ask('What do all items come to?', all, all)
  expect(lines.told[0]).toContain("currency of invoice has 'EUR', 'CHF'.")
  expect(lines.card.says).toEqual([note('Invoice item', 'Amount')])
})
test('a currency that the source hides: nobody looks there, and nobody is written down as refused for it', async () => {
  await w.change('object/invoice', { fields: { ...fieldsOf('object/invoice'), net_ct: cents('Net amount'), currency: field('Currency') } })
  await w.set(w.erp, { hidden: [{ schema: 'sales', table: 'invoices', column: 'currency', shown: 'nothing' }] })
  const { card, told } = await ask('What is the sum of all invoices?', NET, NET)
  expect([Number(card.value), card.says?.includes(note()), JSON.stringify(told).includes('CHF')]).toEqual([sumOf(1), true, false])
  expect([await howMany('(what stands there)'), Number((await w.sql`select count(*) as n from data_questions where state <> 'ok'`)[0]!.n)]).toEqual([0, 0])
})
const DELIVERED = 'SELECT sum(qty) AS delivered FROM delivery'
const QUANTITY = '"Quantity" of "Delivery" is added up as it stands, whatever unit "Unit" of "Delivery" names'
let isThere = false
/** 120 deliveries: 57 in kilograms, 60 in pieces and 3 in litres. */
async function deliveries(more: object = {}): Promise<void> {
  const quantity = (title: string) => ({ type: 'string', format: 'decimal', title, agents_may: ['show', 'add_up'] })
  const questions = { connection: 'erp', rows: [{ who: 'role:staff', all: true }] }
  const fields = { no: { type: 'integer', title: 'Number', agents_may: ['show', 'group'] }, article: field('Article', { agents_may: ['show', 'group', 'join'] }), land: field('Country'), qty: quantity('Quantity'), ordered: quantity('Ordered quantity'), ...more }
  if (isThere) return w.change('object/delivery', { fields })
  isThere = true
  await w.write('object/delivery', { title: 'Delivery', table: 'sales.deliveries', key: ['no'], fields, questions })
  await w.write('object/article', { title: 'Article', table: 'sales.articles', key: ['article'], fields: { article: field('Article', { agents_may: ['show', 'group', 'join'] }), name: field('Name'), base_unit: field('Base unit') }, questions })
  await w.write('link/delivery-article', { title: 'is of', from: { object: 'delivery', fields: ['article'] }, to: { object: 'article', fields: ['article'] }, many: 'from' })
  for (const key of ['object/delivery', 'object/article', 'link/delivery-article']) await w.approve(key)
}
const halves = (is: (no: number) => boolean): number => Array.from({ length: 120 }, (_, at) => at + 1).filter(is).reduce((sum, no) => sum + no / 2, 0)
test('quantities in kilograms, pieces and litres that are added up as they stand: the model hears it once with the units, and the card says it when nothing is changed', async () => {
  await deliveries({ uom: field('Unit') })
  const each = await ask('How much did we deliver?', DELIVERED, count('SELECT uom, sum(qty) AS delivered FROM delivery GROUP BY uom', { row: 'all', label_column: 'uom' }))
  expect(each.told[0]).toContain(`${QUANTITY}: "ST" 60, "kg" 57 and "L" 3. Kilograms and pieces are no one number.`)
  expect([each.rounds, each.card.says ?? [], [...each.card.points!.labels].sort()]).toEqual([2, [], ['L', 'ST', 'kg']])
  const one = await ask('How many kilograms did we deliver?', DELIVERED, "SELECT sum(qty) AS delivered FROM delivery WHERE uom = 'kg'")
  expect([one.rounds, Number(one.card.value), one.card.says ?? []]).toEqual([2, halves((no) => no % 2 === 0 && no % 40 !== 0), []])
  const wrong = await ask('What is the sum of all deliveries?', DELIVERED, DELIVERED)
  expect([wrong.rounds, Number(wrong.card.value), wrong.card.says]).toEqual([2, halves(() => true), [`${QUANTITY}: "ST" 60, "kg" 57 and "L" 3.`]])
  // only the rows that count are looked at, and each line of a list
  const abroad = "SELECT sum(qty) AS delivered FROM delivery WHERE land = 'AT'"
  expect(await ask('What did we deliver to Austria?', abroad)).toMatchObject({ rounds: 1, card: { value: String(halves((no) => no % 2 === 1)) } })
  const lists = async (by: string): Promise<unknown[]> => { const all = count(`SELECT ${by}, sum(qty) AS delivered FROM delivery GROUP BY ${by}`, { row: 'all', label_column: by }); const { rounds, card } = await ask(`Deliveries by ${by}`, all, all); return [rounds, (card.says ?? []).filter((says) => says.includes('whatever unit'))] }
  expect(await lists('land')).toEqual([2, [`${QUANTITY}: "ST" 60, "kg" 57 and "L" 3.`]])
  await deliveries({ uom: field('Unit'), one: field('Kind') })
  expect(await lists('no')).toEqual([1, []])
})
test('quantities that are all in one unit say nothing, however it is written', async () => {
  await deliveries({ one: field('Unit') })
  const { rounds, card } = await ask('How much did we deliver?', DELIVERED)
  expect([rounds, Number(card.value), card.says ?? []]).toEqual([1, halves(() => true), []])
})
test('a price for a hundred that is taken times each piece: the model hears it once with the numbers, and the card says it when nothing is changed', async () => {
  const price = { type: 'string', format: 'decimal', title: 'Price', agents_may: ['show', 'add_up'] }
  const per = { type: 'integer', title: 'Price unit', agents_may: ['show', 'group'] }
  await deliveries({ price, price_unit: per })
  const worth = 'SELECT sum(ordered * price) AS worth FROM delivery'
  const NOTE = '"Price" of "Delivery" is for as many as "Price unit" says, and nothing here divides by that: "1" 108 and "100" 12.'
  const right = await ask('What are our orders worth?', worth, 'SELECT sum(ordered * price / price_unit) AS worth FROM delivery')
  expect(right.told[0]).toContain(`${NOTE} Divide each price by it inside of sum()`)
  expect([right.rounds, Number(right.card.value), right.card.says ?? []]).toEqual([2, 108 * 8 + 12 * 0.08, []])
  const wrong = await ask('What are all orders worth?', worth, worth)
  expect([wrong.rounds, Number(wrong.card.value), wrong.card.says]).toEqual([2, 960, [NOTE]])
  // each price is for one
  await deliveries({ price, per_one: { ...per, title: 'Price per' } })
  const plain = await ask('What are our orders worth?', worth)
  expect([plain.rounds, Number(plain.card.value), plain.card.says ?? []]).toEqual([1, 960, []])
})
test('credit notes without a minus, and what went in and out: the model hears it once with the numbers, and the card says it when nothing is changed', async () => {
  const amount = (title: string) => ({ type: 'string', format: 'decimal', title, agents_may: ['show', 'add_up'] })
  const kind = { type: 'string', title: 'Kind', agents_may: ['show', 'group'] }
  await deliveries({ price: amount('Net amount'), kind })
  const all = 'SELECT sum(price) AS turnover FROM delivery'
  const less = "SELECT sum(price) FILTER (WHERE kind <> 'credit_note') - sum(price) FILTER (WHERE kind = 'credit_note') AS turnover FROM delivery"
  const NOTE = '"Net amount" of "Delivery" is added up without a minus, whatever "Kind" of "Delivery" says: "invoice" 110 and "credit_note" 10.'
  const right = await ask('What was our turnover?', all, less)
  expect(right.told[0]).toContain(`${NOTE} Take off what counts the other way round`)
  expect([right.rounds, Number(right.card.value), right.card.says ?? []]).toEqual([2, 400, []])
  const wrong = await ask('What was our whole turnover?', all, all)
  expect([wrong.rounds, Number(wrong.card.value), wrong.card.says]).toEqual([2, 480, [NOTE]])
  // only the invoices count, and credit notes that have their minus
  const one = await ask('What did we invoice?', "SELECT sum(price) AS invoiced FROM delivery WHERE kind = 'invoice'")
  expect([one.rounds, Number(one.card.value), one.card.says ?? []]).toEqual([1, 440, []])
  await deliveries({ signed: amount('Net amount'), kind })
  const plain = await ask('What was our turnover?', 'SELECT sum(signed) AS turnover FROM delivery')
  expect([plain.rounds, Number(plain.card.value), plain.card.says ?? []]).toEqual([1, 500, []])
  // taken off although it has its minus
  const twice = await ask('What was our whole turnover?', less.replaceAll('price', 'signed'), 'SELECT sum(signed) AS turnover FROM delivery')
  expect(twice.told[0]).toContain('"Net amount" of "Delivery" is taken off here, although it is below zero already. Less a number below zero is more.')
  expect([twice.rounds, Number(twice.card.value), twice.card.says ?? []]).toEqual([2, 500, []])
  // a warehouse, and nobody has explained what the map lists
  await deliveries({ ordered: { ...amount('Quantity'), title: 'Quantity' }, movement: { ...kind, title: 'Movement', enum: ['issue', 'receipt'] } })
  const stock = await ask('What do we have in stock?', 'SELECT sum(ordered) AS stock FROM delivery', "SELECT sum(ordered) FILTER (WHERE movement = 'receipt') - sum(ordered) FILTER (WHERE movement = 'issue') AS stock FROM delivery")
  expect(stock.told[0]).toContain('"Quantity" of "Delivery" is added up without a minus, whatever "Movement" of "Delivery" says: "receipt" 90 and "issue" 30.')
  expect([stock.rounds, Number(stock.card.value)]).toEqual([2, 120])
})
test('the unit that stands with the article: it is asked for these deliveries, and by another door too', async () => {
  const notes = async (question: string): Promise<string[]> => {
    const { answer, question: about } = await askAcross(env, { orgId: w.x.A, id: Bun.randomUUIDv7(), userId: w.editor.userId, workspaceId: null, sessionId: null, title: 'All', question }, AbortSignal.timeout(30_000))
    if (!answer) throw new Error(about.message ?? '')
    return answer.notes.filter((one) => one.includes('whatever unit'))
  }
  await deliveries()
  const says = (amount: string, units: string): string => `"${amount}" of "Delivery" is added up as it stands, whatever unit "Base unit" of "Article" names: ${units}.`
  expect(await notes(DELIVERED)).toEqual([says('Quantity', '"M" 60 and "ST" 60')])
  expect(await notes(`${DELIVERED} WHERE land = 'AT'`)).toEqual([])
  expect(await notes('SELECT a.name, sum(d.qty) AS delivered FROM delivery d JOIN article a ON a.article = d.article GROUP BY a.name')).toEqual([])
  expect(await notes('SELECT article, sum(ordered) AS ordered FROM delivery GROUP BY article')).toEqual([])
  expect(await notes('SELECT sum(ordered) AS ordered FROM delivery WHERE no > 100')).toEqual([says('Ordered quantity', '"M" 10 and "ST" 10')])
  // what it asked beside is no part of the question
  const [last] = await w.sql`select parts from data_questions_across order by asked_at desc limit 1`
  expect((last!.parts as unknown[]).length).toBe(1)
})
test('amounts that are all in one currency say nothing', async () => {
  await w.change('object/invoice', { fields: { ...fieldsOf('object/invoice'), net_ct: cents('Net amount'), home: field('Currency') } })
  const { rounds, card } = await ask('What did we invoice?', NET)
  expect([rounds, Number(card.value), card.says ?? []]).toEqual([1, sumOf(1), []])
  // and nothing of the second way to count it either
  const twice = await ask('What did we invoice in all?', count(NET, { no_check: undefined, check_query: 'SELECT sum(i.net_ct) / 100 AS net FROM invoice i JOIN debtor d ON d.customer_no = i.customer_no', checked_how: 'Over the debtors.' }))
  expect([twice.rounds, twice.card.check.state, twice.card.says ?? []]).toEqual([1, 'same', []])
})
test('whoever takes the amounts in one currency alone hears once that others are left out, and the card says so', async () => {
  const says = 'Only amounts in EUR count here, and what "Invoice" has in another currency is left out.'
  const only = (column: string): string => `${NET} WHERE ${column} = 'EUR'`
  await w.change('object/invoice', { fields: { ...fieldsOf('object/invoice'), net_ct: cents('Net amount'), currency: field('Currency'), home: field('Currency at home') } })
  const { rounds, told, card } = await ask('What did we invoice, all together?', only('currency'), only('currency'))
  expect([rounds, card.says]).toEqual([2, [says]])
  expect(told[0]).toContain(`${says} When only these were asked for, count again as it is.`)
  // and nothing when everything is in euros
  const alone = await ask('What did we invoice, everything together?', only('home'))
  expect([alone.rounds, alone.card.says ?? []]).toEqual([1, []])
})
test('two numbers of one answer that are not of the same rows: the model hears it once, and whoever stays with it says so on the card', async () => {
  await w.change('object/invoice', { fields: { ...fieldsOf('object/invoice'), net_ct: cents('Net amount'), half: field('Group', { description: 'EUR is a credit note, and nothing stands there for a bill.' }) } })
  const both = (notes: string): Call => count(`SELECT ${notes} AS credit_notes, sum(net_ct) FILTER (WHERE half = 'EUR') / 100 AS total FROM invoice`, { row: 'all' })
  const question = 'How many credit notes did we write, and over what amount?'
  const right = await ask(question, both('count(*)'), both("count(*) FILTER (WHERE half = 'EUR')"))
  expect(right.told[0]).toContain(`"credit_notes" counts every row that is left by WHERE, and "total" only those with half = 'EUR'. When both are about the same ones`)
  expect([right.rounds, right.card.points?.labels, Number(right.card.points?.series[0]?.values[0]), right.card.says ?? []]).toEqual([2, ['credit notes', 'total'], INVOICES.filter((_, n) => (n + 1) % 3 === 1).length, []])
  const stays = await ask('How many invoices did we write, and how much is on the credit notes?', both('count(*)'), both('count(*)'))
  expect([stays.rounds, Number(stays.card.points?.series[0]?.values[0]), stays.card.says]).toEqual([2, INVOICES.length, ['"credit notes" also counts rows that "total" leaves out.']])
  // one number was asked for, and the other stands beside it
  const one = await ask('How many invoices did we write?', both('count(*)'), both('count(*)'))
  expect([one.told.join(' ').includes('left by WHERE'), (one.card.says ?? []).includes('"credit notes" also counts rows that "total" leaves out.')]).toEqual([false, false])
})
test('whoever asks by another door hears it too, and only when there are two', async () => {
  const notes = async (fields: object): Promise<string[]> => {
    await w.change('object/invoice', { fields: { ...fieldsOf('object/invoice'), net_ct: cents('Net amount'), ...fields } })
    const { answer, question } = await askAcross(env, { orgId: w.x.A, id: Bun.randomUUIDv7(), userId: w.editor.userId, workspaceId: null, sessionId: null, title: 'All', question: NET }, AbortSignal.timeout(30_000))
    if (!answer) throw new Error(question.message ?? '')
    return answer.notes.filter((one) => one.includes(AS_IT_STANDS))
  }
  expect(await notes({ currency: field('Currency') })).toEqual([note()])
  expect(await notes({ home: field('Currency') })).toEqual([])
  // rows without one are in no other currency
  expect(await notes({ half: field('Currency') })).toEqual([])
  // nobody may look which ones there are, so nobody can say that there is one alone
  expect(await notes({ home: field('Currency', { agents_may: ['show'] }) })).toEqual([note()])
  // and what it asked beside is no part of the question
  const [last] = await w.sql`select parts from data_questions_across order by asked_at desc limit 1`
  expect((last!.parts as unknown[]).length).toBe(1)
})

test('the query takes only the rows with yes at a column that the question does not name: the model hears it once, and whoever stays with it says so on the card', async () => {
  await complaints({ vip: { type: 'boolean', title: 'Key account', description: 'Marked by the head of sales.', agents_may: ['show', 'group'] } })
  const marked = String(COMPLAINTS.filter((_, n) => (n + 1) % 3 === 0).length)
  const [VIP, says] = [`${EACH} WHERE vip = TRUE`, 'Only rows with yes at "Key account" of "Complaint" are counted, and the question does not name it.']
  const stays = await ask('Combien de réclamations de clients stratégiques ?', VIP, VIP)
  expect(stays.told[0]).toContain('query takes only the rows with yes at vip of complaint ("Key account": Marked by the head of sales.), and the question does not name it. When the question says just this in its own language or words, count again as it is.')
  expect([stays.rounds, stays.card.value, stays.card.says]).toEqual([2, marked, [says]])
  // named in the question, or the rows without it
  for (const [question, query] of [['How many complaints of key accounts?', VIP], ['How many complaints of the others?', `${EACH} WHERE NOT vip`]] as const) expect([question, ((await ask(question, query)).card.says ?? []).includes(says)]).toEqual([question, false])
})
test('a word by which somebody judges has no meaning until the company has written it down: the model hears it once, and whoever stays with it says so on the card', async () => {
  await complaints({ vip: { type: 'boolean', title: 'Key account', agents_may: ['show', 'group'] } })
  const VIP = `${EACH} WHERE vip = TRUE`
  const says = (said: string): string => `The question says "${said}", and nothing that was counted says what it means.`
  const stays = await ask('Combien de réclamations de gros clients ?', VIP, VIP)
  expect(stays.told[0]).toContain('The question says "gros", and nobody has written down what that means here. query takes only the rows with yes at vip of complaint ("Key account"), and the question does not name it. Each person has another picture of it')
  expect([stays.rounds, stays.card.says]).toEqual([2, [says('gros'), 'Only rows with yes at "Key account" of "Complaint" are counted, and the question does not name it.']])
  const best = 'SELECT name, turnover FROM customer GROUP BY name ORDER BY turnover DESC LIMIT 5'
  const list = count(best, { row: 'all', value_column: 'turnover', label_column: 'name' })
  expect((await ask('Who are our best customers?', list, list)).card.says).toContain(says('best'))
  // the question says it itself
  expect((await ask('Who are our best customers by turnover?', list)).card.says ?? []).not.toContain(says('best'))
  expect((await ask('Show the five best customers with their turnover', list)).card.says ?? []).not.toContain(says('best'))
  // the company has written down what its people call them
  await w.write('word/grand-compte', { title: 'Grand compte', description: 'Whoever is marked as a key account.', also: ['gros client'] })
  await w.approve('word/grand-compte')
  for (const question of ['Combien de réclamations de nos gros clients ?', 'Les réclamations des grands comptes ?']) expect([question, (await ask(question, VIP, VIP)).card.says ?? []]).toEqual([question, []])
})
test('a kind that is a code, and nobody has explained it: the model hears once which values there are, and whoever asks for one of them can be asked which', async () => {
  await complaints({ code: field('Type') })
  // the last tests of this file: from here on a number of the company counts them
  await w.write('number/complaints', { title: 'Complaints', object: 'complaint', formula: 'count()', unit: 'complaints' })
  await w.approve('number/complaints')
  const repairs = "SELECT complaints FROM complaint WHERE code = 'R'"
  const { told, rounds, card } = await ask('How many repairs were noted?', 'SELECT complaints FROM complaint', repairs, repairs)
  expect(told[0]).toMatch(/code of complaint has the values '[RW]', '[RW]'\. query does not look there, and nobody has explained these values\. When a word of the question can mean some of these rows only/)
  expect([rounds, card.value]).toEqual([3, String(COMPLAINTS.filter((_, n) => (n + 1) % 2 === 0).length)])
  // no word is left that could mean one, or somebody has said what the column is
  expect((await ask('How many complaints do we have today?', 'SELECT complaints FROM complaint')).rounds).toBe(1)
  await complaints({ code: field('Type', { description: 'R or W.' }) })
  expect((await ask('How many repairs did people write down?', 'SELECT complaints FROM complaint')).rounds).toBe(1)
})
test('a code that stands at the customer, and a query that never goes there: the model hears it once, and who takes one of them says on the card that nobody has explained it', async () => {
  await w.change('object/account', { fields: { ...fieldsOf('object/account'), sort: field('Customer kind', { description: 'Which kind of customer this is.' }) } })
  const ofCompanies = `SELECT count(*) AS n FROM complaint c JOIN account a ON c.account_no = a.account_no WHERE a.sort = 'B'`
  const guessed = 'Only the rows of "Account" count here in which "Customer kind" is "B", and nobody has explained what that means.'
  const { told, rounds, card } = await ask('How many complaints came from companies?', EACH, ofCompanies, ofCompanies)
  expect(told[0]).toMatch(/sort of customer has the values '[BP]', '[BP]'\. query does not look there, and nobody has explained these values\. .* ask with ask_back, and name the values\./)
  expect(told[1]).toContain(`${guessed} When the question, a note or the map does not say which value is meant, ask with ask_back`)
  expect([rounds, card.says]).toEqual([3, [guessed]])
  // where they stand is no kind of them
  for (const question of ['How many complaints still come through together with others?', 'How many complaints are there in the ERP?', 'Wie viele Complaints gibt es im ERP?']) expect([question, (await ask(question, EACH, EACH)).rounds]).toEqual([question, 1])
  expect((await ask('How many complaints are there from ERP users?', EACH, EACH)).rounds).toBe(2)
  // who says the value himself, or has explained it, hears nothing
  const said = await ask('How many complaints came from customers of the kind B?', ofCompanies)
  expect([said.rounds, said.card.says ?? []]).toEqual([1, []])
  await w.change('object/account', { fields: { ...fieldsOf('object/account'), sort: field('Customer kind', { description: 'B is a company, P a person.' }) } })
  const explained = await ask('How many complaints did companies send?', ofCompanies)
  expect([explained.rounds, explained.card.says ?? []]).toEqual([1, []])
})
test('a list by region for a question about customers whose names nobody may see: the model hears once that they are closed', async () => {
  const account = fieldsOf('object/account')
  await w.change('object/account', { fields: { ...account, region: field('Region'), name: { type: 'string', title: 'Name', personal: true, agents_may: 'never' } } })
  const says = 'is closed for every question, and so the lines here are by'
  const byRegion = 'SELECT region, turnover FROM customer GROUP BY region ORDER BY turnover DESC LIMIT 1'
  const { told, rounds, card } = await ask('Which customer bought the most?', ['count_with_map', { query: byRegion, row: 'first', label_column: 'region' }] as Call, ['count_with_map', { query: byRegion, row: 'first', label_column: 'region' }] as Call)
  expect([rounds, told[0]]).toEqual([2, expect.stringContaining('The question names "Customer", and query groups by "Region", which several of them have in common. "Name" is closed for every question.')])
  expect(card.says).toContain(`"Name" ${says} "Region".`)
  // where they live is closed as well, and the kind of the customers is no answer to it
  await w.change('object/account', { fields: { ...account, region: { type: 'string', title: 'Region', personal: true, agents_may: 'never' }, sort: field('Customer kind', { description: 'B: a company. P: a person.' }) } })
  const byKind = count('SELECT a.sort, count(*) AS n FROM complaint c JOIN account a ON c.account_no = a.account_no GROUP BY a.sort ORDER BY n DESC', { row: 'all', value_column: 'n', label_column: 'sort' })
  const inPlace = await ask('In which region do most complaints begin?', byKind, byKind)
  expect([inPlace.rounds, inPlace.told[0]]).toEqual([2, expect.stringContaining('The question asks by "Region", and query groups by "Customer kind" of "Account" in place of it. "Region" is closed for every question.')])
  expect(inPlace.card.says).toContain(`"Region" ${says} "Customer kind".`)
  expect((await ask('Which kind of customers has the most complaints?', byKind)).card.says ?? []).toEqual([])
})
// the last one: its machines have classes of their own, and the others ask for a crane
test('the machine stands two links away, over the contract: the same is heard and said (#2481)', async () => {
  await contracts()
  // another test may have taken it away since
  if (!('contract' in (await w.map(w.editor, 'GET', '/entries/object/invoice')).content.fields)) await ofContracts()
  const { content: { fields } } = await w.map(w.editor, 'GET', '/entries/object/contract')
  await w.change('object/contract', { fields: { ...fields, serial: { type: 'integer', title: 'Serial number', agents_may: ['show', 'join'] } } })
  await w.write('object/machine', { title: 'Machine', table: 'sales.machines', key: ['serial'], fields: { serial: { type: 'integer', title: 'Serial number', agents_may: ['show', 'join'] }, customer_no: field('Owner', { agents_may: ['show', 'group', 'join'] }), sort: field('Class') }, questions: { connection: 'erp', rows: [{ who: 'role:staff', all: true }] } })
  await w.write('link/machine-debtor', { title: 'is of', from: { object: 'machine', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from' })
  await w.write('link/contract-machine', { title: 'is for', from: { object: 'contract', fields: ['serial'] }, to: { object: 'machine', fields: ['serial'] }, many: 'from' })
  for (const key of ['object/machine', 'link/machine-debtor', 'link/contract-machine']) await w.approve(key)
  const theirs = "SELECT d.customer_no, sum(i.amount) AS t FROM invoice i JOIN debtor d ON i.customer_no = d.customer_no WHERE EXISTS (SELECT 1 FROM machine m WHERE m.customer_no = d.customer_no AND m.sort = 'lift') GROUP BY d.customer_no"
  const own = "SELECT d.customer_no, sum(i.amount) AS t FROM invoice i JOIN debtor d ON i.customer_no = d.customer_no WHERE EXISTS (SELECT 1 FROM contract k JOIN machine m ON k.serial = m.serial WHERE k.contract = i.contract AND m.sort = 'lift') GROUP BY d.customer_no"
  const more = { row: 'all', label_column: 'customer_no', value_column: 't' }
  const sum = ({ points }: DataAnswerCard): string => points!.series[0]!.values.reduce<number>((all, one) => all + Number(one), 0).toFixed(2)
  const euros = (is: (one: (typeof INVOICES)[number]) => boolean): string => (INVOICES.filter(is).reduce((all, { cents: one }) => all + one, 0) / 100).toFixed(2)
  const withLift = new Set(INVOICES.filter(({ no }) => no % 4 === 0).map(({ customer }) => customer))
  const right = await ask('What did we charge by debtor with lifts?', count(theirs, more), count(own, more))
  expect(right.told[0]).toContain('query takes every invoice of each debtor that has any machine in EXISTS, also those that have nothing to do with it. Each invoice leads to its own machine by way of contract: begin with contract in EXISTS, and hold it against invoice in its WHERE, not against debtor. Write EXISTS (SELECT 1 FROM contract JOIN machine ON contract.serial = machine.serial WHERE invoice.contract = contract.contract AND …), with the other tables and the conditions that stand inside of EXISTS now. Keep all the rest')
  expect([right.rounds, sum(right.card), right.card.says?.filter((one) => one.startsWith('Every row of')) ?? []]).toEqual([2, euros(({ no }) => no % 4 === 0), []])
  const stays = await ask('How much did we charge by debtor with lifts?', count(theirs, more), count(theirs, more))
  expect([stays.rounds, sum(stays.card), stays.card.says?.slice(0, 1)]).toEqual([2, euros(({ customer }) => withLift.has(customer)), ['Every row of "Invoice" counts here whose "Debtor" has one of "Machine", also those that have nothing to do with it.']])
})
test('"debtors who had a lift" are not only those who have one today: the model hears it, and the card says it when it stays so (#2558)', async () => {
  await contracts()
  const { content: { fields } } = await w.map(w.editor, 'GET', '/entries/object/contract')
  await w.change('object/contract', { fields: { ...fields, ends_on: { type: 'string', format: 'date', nullable: true, title: 'Last day', agents_may: ['show', 'group'] } } })
  const whom = (more: string): string => `SELECT sum(i.amount) AS t FROM invoice i JOIN debtor d ON i.customer_no = d.customer_no WHERE during(i.sent_on, '2026-05') AND EXISTS (SELECT 1 FROM contract k WHERE k.customer_no = d.customer_no AND k.sort = 'lift'${more})`
  const today = whom(' AND (k.ends_on IS NULL OR k.ends_on >= today())')
  // (each twelfth invoice is of May)
  const charged = (isOne: (no: number) => boolean): string => {
    const own = new Set(INVOICES.filter(({ no }) => isOne(no)).map(({ customer }) => customer))
    return (INVOICES.filter(({ no, customer }) => own.has(customer) && no % 12 === 4).reduce((all, { cents: one }) => all + one, 0) / 100).toFixed(2)
  }
  const [ever, still] = [charged((no) => no % 4 === 0), charged((no) => no % 8 === 0)]
  expect(ever).not.toBe(still)
  const right = await ask('What did we charge in May 2026 to debtors who had a lift?', today, whom(''))
  expect(right.told[0]).toContain('"Contract" goes by "Last day" as it is today. The time here goes by "sent_on". Inside of EXISTS only what runs today is found, and whoever had one before and has none now is missing.')
  const ofToday = ({ says }: DataAnswerCard): string[] => says?.filter((one) => one.includes('as it is today')) ?? []
  expect([right.rounds, Number(right.card.value).toFixed(2), ofToday(right.card)]).toEqual([2, ever, []])
  const stays = await ask('What did we charge in May 2026 to debtors with a lift?', today, today)
  expect([stays.rounds, Number(stays.card.value).toFixed(2), ofToday(stays.card)]).toEqual([2, still, ['"Contract" goes by "Last day" as it is today. The time here goes by "sent_on".']])
})
test('a number that cannot be chosen by its items is not counted by them, when the question means everything of somebody (#2558)', async () => {
  await items()
  const { content: { fields } } = await w.map(w.editor, 'GET', '/entries/object/invoice')
  await w.change('object/invoice', { fields: { ...fields, no: { ...fields.no, agents_may: ['show', 'join'] } } })
  const query = "SELECT turnover FROM invoice_item WHERE invoice_item.pos > 1 AND during('2026')"
  const theirs = "SELECT turnover FROM debtor WHERE during('2026') AND EXISTS (SELECT 1 FROM invoice i JOIN invoice_item t ON t.no = i.no WHERE i.customer_no = debtor.customer_no AND t.pos > 1)"
  const all = await ask('What was our turnover of 2026 with customers who bought a second item?', query, theirs)
  expect(all.told[0]).toContain('The question says "customers who bought a second item", so everything of them counts, also what has nothing to do with that. Keep the number of the company as it is')
  expect([all.told[0]!.includes('by its lines'), all.rounds]).toEqual([false, 2])
  const some = await ask('What was our turnover of 2026 with second items?', query, theirs, theirs)
  expect([some.told[0]!.includes('by its lines'), some.told[0]!.includes('everything of them counts')]).toEqual([true, false])
})
test('who is a customer of today at all is no part of what is counted: nobody is told to look for it at each invoice (#2558)', async () => {
  await contracts()
  if (!('contract' in (await w.map(w.editor, 'GET', '/entries/object/invoice')).content.fields)) await ofContracts()
  const { content: { fields } } = await w.map(w.editor, 'GET', '/entries/object/contract')
  await w.change('object/contract', { fields: { ...fields, ends_on: { type: 'string', format: 'date', title: 'Ends on', agents_may: ['show', 'group'] } } })
  await w.write('thing/deal', { title: 'Deal', in: { erp: { object: 'contract', key: 'contract' } } })
  await w.approve('thing/deal')
  await w.write('number/loyal-debtors', { title: 'Loyal debtors', description: 'Whose contract ended in the last 900 days.', thing: 'deal', formula: 'count_different(debtor.customer_no)', day: 'contract.ends_on', looks_back: '900 days', unit: 'debtors' })
  await w.approve('number/loyal-debtors')
  const theirs = "SELECT sum(i.amount) AS t FROM invoice i JOIN debtor d ON i.customer_no = d.customer_no WHERE EXISTS (SELECT 1 FROM contract k WHERE k.customer_no = d.customer_no AND during(k.ends_on, 'last 900 days to date'))"
  for (const [question, query] of [['What did our loyal debtors pay on all invoices?', theirs], ['Was haben treue Debitoren auf alle Rechnungen bezahlt?', theirs.replace('FROM contract k', 'FROM deal k')]] as const) {
    const loyal = await ask(question, query, query)
    expect([question, loyal.told.some((one) => one.includes('query takes every invoice')), (loyal.card.says ?? []).filter((one) => one.startsWith('Each "Debtor"') || one.startsWith('Every row of'))]).toEqual([question, false, []])
  }
  const some = theirs.replace("during(k.ends_on, 'last 900 days to date')", "k.sort = 'lift'")
  const other = await ask('What did we charge, only with contracts?', some, some, some)
  expect(other.told[0]).toContain('query takes every invoice of each debtor that has any contract in EXISTS')
  // a thing of one source beside a table of the same source is found by its key: this ended in an error that said nothing
  const lifts = (INVOICES.filter(({ no }) => no % 4 === 0).reduce((sum, { cents: one }) => sum + one, 0) / 100).toFixed(2)
  for (const [at, query] of ["SELECT sum(i.amount) AS t FROM invoice i JOIN deal k ON k.contract = i.contract WHERE k.sort = 'lift'", "SELECT sum(i.amount) AS t FROM invoice i WHERE EXISTS (SELECT 1 FROM deal k WHERE k.contract = i.contract AND k.sort = 'lift')"].entries()) {
    expect([query, Number((await ask(`What did we charge for lifts, way ${at}?`, query, query)).card.value).toFixed(2)]).toEqual([query, lifts])
  }
})
