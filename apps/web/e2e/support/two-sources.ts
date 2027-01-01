/**
 * One company in two systems, for questions over several sources (ACR-3, docs/cloud/questions-over-several-sources.md): Support has the customers by region and their complaints,
 * ERP has the invoices, and each calls a customer by a number of its own (`C-000123` and `0000000123`). The company map says that both are one.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setCompanyMap } from './company-map-ask.ts'
import { approveAll, sendDrafts } from './company-map.ts'
import { ask, bodyOf, change, closeShop, connect, inShop, openShop, setDatabases, type Shop } from './databases.ts'
import type { TestOrg } from './fixtures.ts'

export const CUSTOMERS = 400
/** Every thirteenth customer has an open complaint. */
export const WITH_COMPLAINT = Math.floor(CUSTOMERS / 13)
const TEXT = (title: string) => ({ type: 'string', title, description: 'A text.', agents_may: ['show', 'group', 'join'] })
const NUMBER = (title: string) => ({ type: 'integer', title, description: 'Its number.', agents_may: ['show', 'group'] })
const of = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
const ENTRIES = [
  { kind: 'object', content: { id: 'account', title: 'Account', description: 'A customer as Support knows it.', table: 'sales.accounts', key: ['account_no'], questions: of('support'), fields: { account_no: TEXT('Customer number'), name: TEXT('Name'), region: TEXT('Region') } } },
  { kind: 'object', content: { id: 'complaint', title: 'Complaint', description: 'What a customer complained about.', table: 'sales.complaints', key: ['id'], questions: of('support'), fields: { id: NUMBER('Complaint number'), account_no: TEXT('Customer number'), state: TEXT('State'), opened_on: { type: 'string', format: 'date', title: 'Opened on', description: 'When it came.', agents_may: ['show', 'group'] } } } },
  { kind: 'object', content: { id: 'debtor', title: 'Debtor', description: 'A customer as ERP knows it.', table: 'sales.debtors', key: ['customer_no'], questions: of('erp'), fields: { customer_no: TEXT('Debtor number') } } },
  {
    kind: 'object',
    content: {
      id: 'invoice', title: 'Invoice', description: 'What a customer has to pay.', table: 'sales.invoices', key: ['no'], questions: of('erp'),
      fields: {
        no: NUMBER('Invoice number'), customer_no: TEXT('Debtor number'), amount: { type: 'string', format: 'decimal', currency: 'EUR', title: 'Amount', description: 'With tax.', agents_may: ['show', 'add_up'] },
        sent_on: { type: 'string', format: 'date', title: 'Sent on', description: 'When it was sent.', agents_may: ['show', 'group'] },
      },
    },
  },
  { kind: 'thing', content: { id: 'customer', title: 'Customer', description: 'Somebody who buys from us.', in: { support: { object: 'account', key: 'account_no', strip: 'C-', zeros: 'none' }, erp: { object: 'debtor', key: 'customer_no', zeros: 'none' } }, leading: 'support', leads: {} } },
  { kind: 'link', content: { id: 'complaint-account', title: 'is about', description: 'Whose complaint it is.', from: { object: 'complaint', fields: ['account_no'] }, to: { object: 'account', fields: ['account_no'] }, many: 'from' } },
  { kind: 'link', content: { id: 'invoice-debtor', title: 'is for', description: 'Who has to pay it.', from: { object: 'invoice', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from' } },
  { kind: 'number', content: { id: 'turnover', title: 'Turnover', description: 'All that was invoiced.', object: 'invoice', formula: 'sum(amount)', unit: 'EUR', day: 'sent_on' } },
] as const
/** Each rests on what it is read from, and the others on a person: an entry of a source that is not connected is for nobody but who looks after the databases. */
const DRAFTS = ENTRIES.map(({ kind, content }) => ({ kind, content: { source: 'table' in content ? { kind: 'database', ref: content.questions.connection, place: content.table } : { kind: 'person', ref: 'Olivia Owner' }, ...content } }))

/** What is asked with the names of the map, and the same over each system by hand. */
export const TURNOVER_BY_REGION = "select c.region, sum(i.amount) as turnover from invoice i join customer c on c.customer_no = i.customer_no where exists (select 1 from complaint t where t.account_no = c.account_no and t.state = 'open') group by c.region order by turnover desc"
export const TURNOVER_IN_ALL = "select sum(i.amount) as turnover from invoice i join customer c on c.customer_no = i.customer_no where exists (select 1 from complaint t where t.account_no = c.account_no and t.state = 'open')"

export interface TwoSources { support: string; erp: string; /** Takes both systems away. */ close(): Promise<void>; /** Something changes in one of them. */ inErp(statement: string): Promise<string>; /** What ERP itself says of these customers. */ turnover(page: Page): Promise<string> }

/** What a system says of a region in each table, so that a rule can give everybody the rows of their own. */
const regionOf = (table: string, number: string): string => `alter table sales.${table} add region text; update sales.${table} set region = (array['North', 'South', 'East', 'West'])[1 + ${number}::int % 4];`

/** Both switches are on, both systems are connected, and the map knows them. `regions`: each table has a column with the region of its customer. */
export async function twoSources(page: Page, org: TestOrg, { regions = false }: { regions?: boolean } = {}): Promise<TwoSources> {
  await Promise.all([setDatabases(page.request, org, true), setCompanyMap(page, org, true)])
  const end = randomUUID().slice(0, 8)
  const shops: Shop[] = []
  const close = async () => { for (const shop of shops) await closeShop(shop) }
  try {
    for (const name of ['support', 'erp']) shops.push(await openShop(`${name}_${end}`))
    const [support, erp] = shops as [Shop, Shop]
    await inShop(support, `
      create table sales.accounts (account_no text primary key, name text not null, region text);
      create table sales.complaints (id int primary key, account_no text, state text, opened_on date);
      insert into sales.accounts select 'C-' || lpad(n::text, 6, '0'), 'Customer ' || n, (array['North', 'South', 'East', 'West'])[1 + n % 4] from generate_series(1, ${CUSTOMERS}) n;
      insert into sales.complaints select n, 'C-' || lpad(n::text, 6, '0'), case when n % 13 = 0 then 'open' else 'closed' end, date '2026-10-01' + n % 90 from generate_series(1, ${CUSTOMERS}) n where n % 13 = 0 or n % 7 = 0;
      ${regions ? regionOf('complaints', 'substr(account_no, 3)') : ''}
      grant select on sales.accounts, sales.complaints to ${support.user}; analyze`)
    await inShop(erp, `
      create table sales.debtors (customer_no text primary key);
      create table sales.invoices (no int primary key, customer_no text, amount numeric(20, 2), sent_on date);
      insert into sales.debtors select lpad(n::text, 10, '0') from generate_series(1, ${CUSTOMERS}) n;
      insert into sales.invoices select n, lpad((1 + n % ${CUSTOMERS})::text, 10, '0'), 10.01 + n * 0.07, date '2026-10-01' + n % 90 from generate_series(1, ${CUSTOMERS * 3}) n;
      ${regions ? regionOf('debtors', 'customer_no') + regionOf('invoices', 'customer_no') : ''}
      grant select on sales.debtors, sales.invoices to ${erp.user}; analyze`)
    const ids: string[] = []
    for (const [shop, name, about] of [[support, 'Support', 'Customers and their complaints.'], [erp, 'ERP', 'Invoices.']] as const) {
      const { id } = await connect(page.request, org, bodyOf(shop, { name, about }))
      await change(page.request, org, id, { seen: { schemas: ['sales'], tables: [] } })
      ids.push(id)
    }
    const taken = await sendDrafts(page, org, DRAFTS)
    if (taken.added !== ENTRIES.length) throw new Error(`the map did not take them all: ${JSON.stringify(taken)}`)
    await approveAll(page, org, ENTRIES.map(({ kind, content }) => `${kind}/${content.id}`))
    return {
      support: ids[0]!, erp: ids[1]!, close, inErp: (statement) => inShop(erp, statement),
      turnover: async (of) => (await ask(of.request, org, ids[1]!, 'by hand', `select sum(amount) from sales.invoices where customer_no::int % 13 = 0`)).rows[0]![0]!,
    }
  } catch (error) {
    await close()
    throw error
  }
}
