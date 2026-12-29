/** packages/agent-spec/fixtures/v1/sales in TypeScript: what three tables mean, three numbers that have one meaning, and a question that was answered right. */
import { agentPackage, boolean, date, dateTime, decimal, email, example, fields, integer, link, list, number, object, role, text } from '@nexgile/adk'

const HEAD = role('sales-head')
const LIVE = { state: 'approved', owner: HEAD, valid: { from: '2027-01-01', until: null } } as const
const from = (place: string) => ({ ...LIVE, source: { kind: 'database', ref: 'warehouse', place } }) as const
const KEY = { method: 'key' } as const
const [show, join, group, addUp, never] = [['show'], ['show', 'join'], ['show', 'group'], ['show', 'add_up'], 'never'] as const

const EVERY_ROW = [{ who: role('sales-de'), all: true }, { who: role('sales-person'), all: true }, { who: role('finance-lead'), all: true }] as const

const customer = object('customer', {
  title: 'Customers',
  description: 'The companies that buy from us.',
  table: 'sales.customers',
  key: ['customer_no'],
  fields: {
    customer_no: text({ title: 'Customer number' }),
    name: text({ title: 'Name', description: 'The name of the company.' }),
    segment: text({ oneOf: ['key', 'trade', 'web'], title: 'Segment' }),
    since: date({ title: 'Customer since' }),
    blocked: boolean({ title: 'Blocked', description: 'We send nothing to this customer.' }),
    address: fields({ street: 'text', city: 'text' }, { title: 'Address' }),
    labels: list('text', { title: 'Labels' }),
    contact: email({ title: 'Contact', description: 'The address of a person at the customer.' }),
  },
  columns: { customer_no: 'cust_id', name: 'name1', segment: 'seg', since: 'crea_dt', blocked: 'blkd', address: 'addr', labels: 'tags', contact: 'mail' },
  personal: ['contact'],
  questions: {
    connection: 'warehouse',
    also: ['clients'],
    columns: {
      customer_no: { agentsMay: join },
      name: { agentsMay: show },
      segment: { agentsMay: group, also: ['kind of customer'] },
      since: { agentsMay: group },
      blocked: { agentsMay: group, also: ['on the black list'] },
      address: { agentsMay: show, also: ['seat'] },
      labels: { agentsMay: show, also: ['tags'] },
      contact: { agentsMay: never },
    },
    rows: EVERY_ROW,
  },
  ...from('sales.customers'),
})

const product = object('product', {
  title: 'Products',
  description: 'What we sell.',
  table: 'sales.products',
  key: ['product_no'],
  fields: {
    product_no: text({ title: 'Product number' }),
    name: text({ title: 'Name' }),
    group: text({ title: 'Product group' }),
    list_price: decimal({ currencyField: 'price_currency', title: 'List price', description: 'The price of one piece. A sum of it means nothing.' }),
    price_currency: text({ title: 'Currency of the list price' }),
  },
  columns: { product_no: 'prod_id', name: 'descr', group: 'grp', list_price: 'lst_prc', price_currency: 'waers' },
  questions: {
    connection: 'warehouse',
    also: ['articles', 'goods'],
    columns: { product_no: { agentsMay: join }, name: { agentsMay: group }, group: { agentsMay: group, also: ['category'] }, list_price: { agentsMay: show }, price_currency: { agentsMay: group } },
    rows: EVERY_ROW,
  },
  ...from('sales.products'),
})

const order = object('order', {
  title: 'Orders',
  description: 'What a customer has ordered from us, one row for each order.',
  table: 'sales.orders',
  key: ['order_no'],
  fields: {
    order_no: text({ title: 'Order number' }),
    order_day: dateTime({ title: 'Order day', description: 'When the order came in. It counts by the clock of Hamburg.' }),
    customer: text({ title: 'Customer', description: 'The number of the customer who ordered.' }),
    product: text({ title: 'Product', description: 'The number of the product.' }),
    sales_person: text({ title: 'Sales person', description: 'The address of the one who looks after the customer.' }),
    region: text({ title: 'Region', description: 'The country to which we deliver.' }),
    net_amount: decimal({ currency: 'EUR', title: 'Net amount', description: 'What the customer pays without tax.' }),
    pieces: integer({ title: 'Pieces' }),
    state: text({ oneOf: ['open', 'shipped', 'cancelled'], title: 'State' }),
    promised_day: date({ title: 'Promised day', description: 'The day on which we promised to deliver.' }),
    shipped_day: date({ nullable: true, title: 'Shipped day', description: 'Empty while the goods are still here.' }),
    bank_account: text({ title: 'Bank account' }),
  },
  columns: {
    order_no: 'ord_no', order_day: 'ord_ts', customer: 'cust_id', product: 'prod_id', sales_person: 'rep_mail', region: 'ctry_cd', net_amount: 'net_amt', pieces: 'qty', state: 'st',
    promised_day: 'prom_dt', shipped_day: 'ship_dt', bank_account: 'iban',
  },
  personal: ['sales_person', 'bank_account'],
  questions: {
    connection: 'warehouse',
    also: ['sales orders'],
    timeZone: 'Europe/Berlin',
    columns: {
      order_no: { agentsMay: show },
      order_day: { agentsMay: group, also: ['date of the order'] },
      customer: { agentsMay: join },
      product: { agentsMay: join },
      sales_person: { agentsMay: never },
      region: {
        agentsMay: group,
        also: ['country', 'market'],
        examples: ['DE', 'AT', 'CH', 'FR'],
        valueWords: [{ word: 'DACH', values: ['DE', 'AT', 'CH'] }, { word: 'Germany', values: ['DE'] }],
      },
      net_amount: { agentsMay: addUp },
      pieces: { agentsMay: addUp, also: ['quantity'], examples: [1, 12], valueWords: [{ word: 'a dozen', values: [12] }] },
      state: { agentsMay: group },
      promised_day: { agentsMay: group },
      shipped_day: { agentsMay: group },
      bank_account: { agentsMay: never },
    },
    rows: [
      { who: role('sales-de'), where: ({ row }) => row.region.is('DE') },
      { who: role('sales-person'), where: ({ row, person }) => row.sales_person.is(person.email) },
      { who: role('finance-lead'), all: true },
    ],
  },
  ...from('sales.orders'),
})

const APPROVED = { by: 'person:mia@acme.test', at: '2027-01-04T09:00:00Z', digest: 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', tested: true } as const
const turnover = number('turnover', {
  title: 'Turnover',
  description: 'What customers pay for their orders, without tax. An order that was cancelled does not count.',
  object: order,
  formula: ({ row, sum }) => sum(row.net_amount),
  where: ({ row }) => row.state.isNot('cancelled'),
  unit: 'EUR',
  day: 'order_day',
  also: ['sales', 'revenue'],
  known: { from: '2025-01-01', to: '2025-12-31', is: '4812330.10' },
  ...LIVE,
  source: { kind: 'person', ref: 'The head of finance', quote: 'Cancelled orders are no turnover.' },
  owner: role('finance-head'),
  approved: APPROVED,
})
const onTime = number('orders-on-time', {
  title: 'Orders on time',
  description: 'Of a hundred orders that have left the house, how many left it on the promised day or before.',
  object: order,
  formula: '100 * count(shipped_day <= promised_day) / count()',
  where: ({ row }) => row.state.is('shipped'),
  unit: '%',
  day: 'shipped_day',
  also: ['delivery on time'],
  known: { from: '2025-01-01', to: '2025-12-31', is: '94.2' },
  ...LIVE,
  source: { kind: 'person', ref: 'The head of the warehouse' },
})
const newCustomers = number('new-customers', {
  title: 'New customers',
  description: 'The companies that became a customer in that time.',
  object: customer,
  formula: ({ count }) => count(),
  unit: 'customers',
  day: 'since',
  known: { from: '2025-01-01', to: '2025-12-31', where: ({ row }) => row.segment.is('key'), is: '17' },
  ...LIVE,
  source: { kind: 'person', ref: 'The head of sales' },
})

const byRegion = example('turnover-by-region', {
  title: 'Turnover by region',
  description: 'The regions with the most turnover come first.',
  question: 'Which countries brought us the most turnover last quarter?',
  also: ['Where did we sell the most in the last three months?'],
  query: "SELECT region, turnover FROM order WHERE during('last quarter') GROUP BY region ORDER BY turnover DESC",
  ...LIVE,
  source: { kind: 'person', ref: 'Olivia Owner', quote: 'This answer was right.' },
  owner: role('finance-head'),
  approved: APPROVED,
})

export default agentPackage({
  name: 'sales',
  version: '1.0.0',
  title: 'Questions about sales',
  description: 'Which tables agents may be asked about, what their columns mean, and which rows each role sees.',
  owner: HEAD,
  connections: { warehouse: { kind: 'sql', title: 'The data warehouse', access: 'itself' } },
  contents: [
    turnover, onTime, newCustomers, byRegion,
    link('order-customer', { title: 'was ordered by', from: { object: order, fields: ['customer'] }, to: { object: customer, fields: ['customer_no'] }, many: 'from', ...LIVE, source: { kind: 'database', ref: 'warehouse', place: 'sales.orders.cust_id', foundBy: KEY } }),
    link('order-product', { title: 'is an order for', from: { object: order, fields: ['product'] }, to: { object: product, fields: ['product_no'] }, many: 'from', ...LIVE, source: { kind: 'database', ref: 'warehouse', place: 'sales.orders.prod_id', foundBy: KEY } }),
  ],
})
