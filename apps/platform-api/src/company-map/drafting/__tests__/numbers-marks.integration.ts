/**
 * DRF-2 (#2447): "test accounts count nowhere" stands in the handbook of sales, and the mark is a column of the CRM. The ERP does not know it. So a person says whether it holds for the orders too, and
 * what they say is what the number counts: the lead of logistics may count the parcels of a test account.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { CompanyMapDraftRun } from '@nexgile/platform-client'
import type { GotByModel } from '../../../../test/helpers/scripted-chat.ts'
import { type DraftWorld, draftWorld, type Shop } from './draft-world.ts'
import { LAST } from './numbers-world.ts'
import { addPaper, askedFor, honest } from './papers-world.ts'

const NOWHERE = 'Accounts that are marked as a test are our own and count nowhere.'
const PAPER = `# Sales\n\n## Test accounts\n\n${NOWHERE}\n`
/** Each fifth account is a test. */
const ACCOUNTS = 300
const isTest = (n: number): boolean => n % 5 === 0
const crm = async ({ admin, reader }: Shop) => {
  await admin.query(`
    create table sales.accounts (account_no text primary key, name text not null, is_test boolean not null, since date not null);
    insert into sales.accounts select 'C-' || lpad(n::text, 6, '0'), 'Account ' || n, n % 5 = 0, date '2024-01-01' + n from generate_series(1, ${ACCOUNTS}) n;
    grant select on sales.accounts to ${reader}; analyze sales.accounts;`)
}
const erp = async ({ admin, reader }: Shop) => {
  await admin.query(`
    create table sales.sales_orders (order_no int primary key, account_no text not null, ordered_on date not null, net numeric(10, 2) not null);
    insert into sales.sales_orders select n, 'C-' || lpad((1 + n % ${ACCOUNTS})::text, 6, '0'), date '${LAST.from}' + n % 28, n from generate_series(1, 900) n;
    create view sales.net_by_month as select date_trunc('month', ordered_on)::date as month, sum(net) as net_total from sales.sales_orders group by 1;
    create view sales.orders_by_month as select date_trunc('month', ordered_on)::date as month, count(*) as auftraege from sales.sales_orders group by 1;
    grant select on sales.net_by_month, sales.orders_by_month to ${reader};
    grant select on sales.sales_orders to ${reader}; analyze sales.sales_orders;`)
}
const all = Array.from({ length: 900 }, (_, at) => 1 + ((at + 1) % ACCOUNTS))
const [COUNTED, LEFT] = [String(all.length), String(all.filter((account) => !isTest(account)).length)]

let w: DraftWorld
let paper = ''
/** The model says that its orders are what the view counts as "auftraege". */
let isOfView = false
beforeAll(async () => {
  w = await draftWorld({ instead: { crm: { tables: ['accounts'], fill: crm }, erp: { tables: ['sales_orders', 'net_by_month', 'orders_by_month'], fill: erp } } })
  paper = await addPaper(w, { name: 'sales.md', text: PAPER })
  const number = (said: object) => ({ is: '', meaning: '', also: [], where: '', day: '', unit: '', rate_day: '', sentences: [], asks: null, ...said })
  const says = honest([{ word: 'Test accounts', quote: NOWHERE }])
  w.model.says = (got: GotByModel) => {
    const what = askedFor(got)
    if (what === 'look') return { text: JSON.stringify({ numbers: [] }) }
    if (what !== 'numbers') return says(got)
    const sentences = [/(?:^|\n)(s\d+) [^\n]*count nowhere/.exec(got.talk.join('\n'))?.[1] ?? 's0']
    const is = (isOfView && /(?:^|\n)(n\d+) "Auftraege"/i.exec(got.talk.join('\n'))?.[1]) || ''
    return { text: JSON.stringify({ rates: null, numbers: [
      { name: 'accounts', title: 'Accounts', over: 'account', formula: 'count()', where: 'not is_test', unit: 'accounts', sentences },
      { name: 'new_accounts', title: 'New accounts', over: 'account', formula: 'count()', where: 'not is_test and not is_missing(since)', unit: 'accounts', sentences },
      { name: 'orders', is, title: 'Orders', over: 'sales_order', formula: 'count()', where: 'not account.is_test', day: 'ordered_on', unit: 'orders', sentences },
    ].map(number) }) }
  }
}, 110_000)
afterAll(async () => { await w?.close() }, 60_000)

test.each([['in', null, COUNTED, 'guessed_number'], ['out', 'not ', LEFT, 'chosen_limit'], ['unknown', 'not ', LEFT, 'open_rows']] as const)('"%s" is what the number of the other system counts', async (answer, where, value, code) => {
  await w.empty()
  const { start } = await w.list()
  const { id } = await w.start({ model: start!.models[0]!.id, papers: [{ kind: 'file', id: paper }] })
  expect(await w.work(id)).toBe('asking')
  const run = await w.get(id)
  const questions = run.questions.filter(({ asks }) => asks === 'limit')
  // the accounts stand in the same system as the mark, and there the sentence holds
  expect(questions).toMatchObject([{ text: expect.stringMatching(/^"(New a|A)ccounts" leaves out what is marked as "[^"]+" in "[^"]+"\. Does it count in "Orders"\?$/), rows: { values: null } }])
  const orders = ({ numbers }: CompanyMapDraftRun) => numbers.find(({ title }) => title === 'Orders')!
  expect(orders(run)).toMatchObject({ state: 'asks' })
  expect((await w.answer(id, questions[0]!.id, answer)).status).toBe(200)
  await w.work(id)
  const after = orders(await w.get(id))
  expect(after).toMatchObject({ state: 'proposed', where: where === null ? null : expect.stringMatching(new RegExp(`^${where}[\\w.]*is_test$`)), tried: { ...LAST, value } })
  const [{ open }] = (await w.w.t.admin`select about -> 'open' as open from company_map_entries where content ->> 'title' = 'Orders' and kind = 'number'`) as unknown as [{ open: { code: string }[] }]
  expect(open.map((one) => one.code)).toContain(code)
  // with the test accounts it is the number of the view, and who said so is not asked once more
  expect(open.some((one) => one.code === 'open_rows')).toBe(answer === 'unknown')
}, 110_000)

test('a view of the company counts the test accounts, and its handbook says that they count nowhere: the number stays as the view has it, and says that the two contradict each other', async () => {
  await w.empty()
  const { start } = await w.list()
  const { id } = await w.start({ model: start!.models[0]!.id, papers: [{ kind: 'file', id: paper }] })
  if ((await w.work(id)) === 'asking') {
    for (const { id: question, asks } of (await w.get(id)).questions) expect((await w.answer(id, question, asks === 'limit' ? 'out' : 'unknown')).status).toBe(200)
    await w.work(id)
  }
  const total = (await w.get(id)).numbers.find(({ title }) => /net.?total/i.test(title))!
  expect(total).toMatchObject({ state: 'proposed', where: null })
  const [{ open }] = (await w.w.t.admin`select about -> 'open' as open from company_map_entries where entry_id = 'net-total' and kind = 'number'`) as unknown as [{ open: { code: string; text: string }[] }]
  expect(open.filter(({ code }) => code === 'open_rows').map(({ text }) => text)).toEqual([expect.stringMatching(/^"[\w ]+" leaves out what is marked as "[^"]+" in "[^"]+"\. Does it count in "[^"]*"\?$/)])
}, 110_000)

test('what a view counts under a word of its own has the name that people use, and whoever is asked which of the two ways counts sees what each of them gives', async () => {
  await w.empty()
  isOfView = true
  const { start } = await w.list()
  const { id } = await w.start({ model: start!.models[0]!.id, papers: [{ kind: 'file', id: paper }] })
  expect(await w.work(id)).toBe('asking')
  const { questions, numbers } = await w.get(id)
  const which = questions.find(({ asks }) => asks === 'which_number')!
  expect(which.text).toBe('Two places count "Orders" in different ways. Which one counts?')
  // whether test accounts count in the orders is a question of its own, and it does not keep the value back
  expect(numbers.filter((one) => which.numbers!.includes(one.id)).map(({ title, state, tried }) => [title, state, tried?.value])).toEqual([['Orders', 'asks', COUNTED], ['Orders', 'asks', expect.any(String)]])
  expect((await w.answer(id, which.id, which.options.find(({ text }) => text.includes('orders_by_month'))!.id)).status).toBe(200)
  for (const { id: question } of questions.filter(({ asks }) => asks === 'limit')) expect((await w.answer(id, question, 'out')).status).toBe(200)
  await w.work(id)
  const [{ content }] = (await w.w.t.admin`select content from company_map_entries where entry_id = 'orders' and kind = 'number'`) as unknown as [{ content: object }]
  expect(content).toMatchObject({ title: 'Orders', also: ['Auftraege'], formula: 'count()' })
  isOfView = false
}, 110_000)
