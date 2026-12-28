/** packages/agent-spec/fixtures/v1/figures in TypeScript: six tables that people ask about in plain language, and the agent that answers. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { agent, agentPackage, askTables, boolean, date, dateTime, decimal, email, integer, link, number, object, policy, role, text, type ObjectEntry } from '@nexgile/adk'

const FOLDER = join(import.meta.dir, '../../../../../agent-spec/fixtures/v1/figures')
const FINANCE = role('finance-head')
const SALES = role('sales-head')
const CARE = role('care-head')
const LIVE = { state: 'approved', valid: { from: '2027-01-01', until: null } } as const
const from = (place: string) => ({ ...LIVE, source: { kind: 'database', ref: 'warehouse', place } }) as const
const [show, join_, group, addUp, never] = [['show'], ['show', 'join'], ['show', 'group'], ['show', 'add_up'], 'never'] as const
const [GERMANY, AUSTRIA, SALES_PERSON, FINANCE_LEAD, CARE_TEAM] = [role('sales-de'), role('sales-at'), role('sales-person'), role('finance-lead'), role('care')] as const
const all = true
const EVERY_ROW = [{ who: GERMANY, all }, { who: AUSTRIA, all }, { who: SALES_PERSON, all }, { who: FINANCE_LEAD, all }] as const

const customer = object('customer', {
  title: 'Customers',
  description: 'The companies that buy from us.',
  table: 'trade.customers',
  key: ['customer_no'],
  fields: {
    customer_no: text({ title: 'Customer number' }),
    name: text({ title: 'Company', description: 'The name of the company.' }),
    segment: text({ oneOf: ['key', 'trade', 'web'], title: 'Segment' }),
    city: text({ nullable: true, title: 'City' }),
    since: date({ title: 'Customer since' }),
    blocked: boolean({ title: 'Blocked', description: 'We send nothing to this customer.' }),
    contact: email({ title: 'Contact', description: 'The address of a person at the customer.' }),
  },
  columns: { customer_no: 'cust_id', name: 'name1', segment: 'seg', city: 'ort01', since: 'crea_dt', blocked: 'blkd', contact: 'mail' },
  personal: ['contact'],
  questions: {
    connection: 'warehouse',
    also: ['clients'],
    columns: {
      customer_no: { agentsMay: join_ },
      name: { agentsMay: group },
      segment: { agentsMay: group, also: ['kind of customer'], valueWords: [{ word: 'key accounts', values: ['key'] }] },
      city: { agentsMay: group },
      since: { agentsMay: group },
      blocked: { agentsMay: group, also: ['on the black list'] },
      contact: { agentsMay: never },
    },
    rows: EVERY_ROW,
  },
  owner: SALES,
  ...from('trade.customers'),
})

const product = object('product', {
  title: 'Products',
  description: 'What we sell.',
  table: 'trade.products',
  key: ['product_no'],
  fields: {
    product_no: text({ title: 'Product number' }),
    name: text({ title: 'Product name' }),
    group: text({ oneOf: ['pumps', 'valves', 'seals', 'tools'], title: 'Product group' }),
    list_price: decimal({ currency: 'EUR', title: 'List price' }),
    weight: decimal({ nullable: true, title: 'Weight in kg' }),
  },
  columns: { product_no: 'prod_id', name: 'descr', group: 'grp', list_price: 'lprice', weight: 'wgt' },
  questions: {
    connection: 'warehouse',
    also: ['articles'],
    columns: { product_no: { agentsMay: join_ }, name: { agentsMay: group }, group: { agentsMay: group, also: ['category'] }, list_price: { agentsMay: show }, weight: { agentsMay: show } },
    rows: EVERY_ROW,
  },
  owner: SALES,
  ...from('trade.products'),
})

const order = object('order', {
  title: 'Orders',
  description: 'What a customer has ordered from us, one row for each order.',
  table: 'trade.orders',
  key: ['order_no'],
  fields: {
    order_no: text({ title: 'Order number' }),
    order_day: dateTime({ title: 'Order day', description: 'When the order came in. It counts by the clock of Hamburg.' }),
    customer: text({ title: 'Customer', description: 'The number of the customer who ordered.' }),
    sales_person: text({ title: 'Sales person', description: 'The address of the one who looks after the customer.' }),
    region: text({ title: 'Region', description: 'The country to which we deliver.' }),
    net_amount: decimal({ currency: 'EUR', title: 'Net amount', description: 'What the customer pays without tax.' }),
    state: text({ oneOf: ['open', 'shipped', 'cancelled'], title: 'State' }),
    promised_day: date({ title: 'Promised day', description: 'The day on which we promised to deliver.' }),
    shipped_day: date({ nullable: true, title: 'Shipped day', description: 'Empty while the goods are still here.' }),
    bank_account: text({ nullable: true, title: 'Bank account' }),
  },
  columns: {
    order_no: 'ord_no', order_day: 'ord_ts', customer: 'cust_id', sales_person: 'rep_mail', region: 'ctry_cd', net_amount: 'net_amt', state: 'st', promised_day: 'prom_dt', shipped_day: 'ship_dt',
    bank_account: 'iban',
  },
  personal: ['sales_person', 'bank_account'],
  questions: {
    connection: 'warehouse',
    also: ['sales orders'],
    timeZone: 'Europe/Berlin',
    columns: {
      order_no: { agentsMay: join_ },
      order_day: { agentsMay: group, also: ['date of the order'] },
      customer: { agentsMay: join_ },
      sales_person: { agentsMay: never },
      region: {
        agentsMay: group,
        also: ['country', 'market'],
        examples: ['DE', 'AT', 'CH', 'FR', 'IT', 'NL'],
        valueWords: [
          { word: 'DACH', values: ['DE', 'AT', 'CH'] }, { word: 'Germany', values: ['DE'] }, { word: 'Austria', values: ['AT'] }, { word: 'Switzerland', values: ['CH'] },
          { word: 'France', values: ['FR'] }, { word: 'Italy', values: ['IT'] }, { word: 'the Netherlands', values: ['NL'] },
        ],
      },
      net_amount: { agentsMay: addUp },
      state: { agentsMay: group },
      promised_day: { agentsMay: group },
      shipped_day: { agentsMay: group },
      bank_account: { agentsMay: never },
    },
    rows: [
      { who: GERMANY, where: ({ row }) => row.region.is('DE') },
      { who: AUSTRIA, where: ({ row }) => row.region.is('AT') },
      { who: SALES_PERSON, where: ({ row, person }) => row.sales_person.is(person.email) },
      { who: FINANCE_LEAD, all },
    ],
  },
  owner: SALES,
  ...from('trade.orders'),
})

const orderLine = object('order-line', {
  title: 'Order lines',
  description: 'The products of an order, one row for each of them.',
  table: 'trade.order_lines',
  key: ['order_no', 'line_no'],
  fields: {
    order_no: text({ title: 'Order number' }),
    line_no: integer({ title: 'Line' }),
    product: text({ title: 'Product', description: 'The number of the product.' }),
    pieces: integer({ title: 'Pieces' }),
    line_amount: decimal({ currency: 'EUR', title: 'Line amount', description: 'What the customer pays for this line without tax.' }),
  },
  columns: { order_no: 'ord_no', line_no: 'pos', product: 'prod_id', pieces: 'qty', line_amount: 'amt' },
  questions: {
    connection: 'warehouse',
    also: ['items'],
    columns: { order_no: { agentsMay: join_ }, line_no: { agentsMay: show }, product: { agentsMay: join_ }, pieces: { agentsMay: addUp, also: ['quantity'] }, line_amount: { agentsMay: addUp } },
    rows: [{ who: FINANCE_LEAD, all }],
  },
  owner: SALES,
  ...from('trade.order_lines'),
})

const invoice = object('invoice', {
  title: 'Invoices',
  description: 'What we have asked a customer to pay, in the currency of the customer.',
  table: 'trade.invoices',
  key: ['invoice_no'],
  fields: {
    invoice_no: text({ title: 'Invoice number' }),
    customer: text({ title: 'Customer', description: 'The number of the customer who pays.' }),
    amount: decimal({ currencyField: 'currency', title: 'Invoice amount' }),
    currency: text({ oneOf: ['EUR', 'CHF'], title: 'Currency' }),
    due_day: date({ title: 'Due day' }),
    paid_day: date({ nullable: true, title: 'Paid day', description: 'Empty while nobody has paid.' }),
  },
  columns: { invoice_no: 'inv_no', customer: 'cust_id', amount: 'tot', currency: 'waers', due_day: 'due_dt', paid_day: 'paid_dt' },
  questions: {
    connection: 'warehouse',
    also: ['bills'],
    columns: { invoice_no: { agentsMay: join_ }, customer: { agentsMay: join_ }, amount: { agentsMay: addUp }, currency: { agentsMay: group }, due_day: { agentsMay: group }, paid_day: { agentsMay: group } },
    rows: [{ who: FINANCE_LEAD, all }],
  },
  owner: FINANCE,
  ...from('trade.invoices'),
})

const complaint = object('complaint', {
  title: 'Complaints',
  description: 'What customers were not happy with, about an order or about a product.',
  table: 'care.complaints',
  key: ['complaint_no'],
  fields: {
    complaint_no: text({ title: 'Complaint number' }),
    about: text({ oneOf: ['order', 'product'], title: 'About' }),
    about_no: text({ title: 'Number of what it is about' }),
    opened: dateTime({ title: 'Opened' }),
    closed: dateTime({ nullable: true, title: 'Closed', description: 'Empty while somebody works on it.' }),
    reason: text({ oneOf: ['late', 'broken', 'wrong', 'other'], title: 'Reason' }),
    words: text({ title: 'What the customer wrote' }),
  },
  columns: { complaint_no: 'id', about: 'ref_kind', about_no: 'ref_no', opened: 'opened_at', closed: 'closed_at', reason: 'why', words: 'txt' },
  personal: ['words'],
  questions: {
    connection: 'warehouse',
    also: ['cases'],
    timeZone: 'Europe/Berlin',
    columns: {
      complaint_no: { agentsMay: show }, about: { agentsMay: group }, about_no: { agentsMay: join_ }, opened: { agentsMay: group }, closed: { agentsMay: group }, reason: { agentsMay: group },
      words: { agentsMay: never },
    },
    rows: [{ who: FINANCE_LEAD, all }, { who: CARE_TEAM, all }],
  },
  owner: CARE,
  ...from('care.complaints'),
})

const NUMBER = { ...LIVE, source: { kind: 'person', ref: 'The head of finance' }, owner: FINANCE } as const
const YEAR = { from: '2026-01-01', to: '2026-12-31' } as const
const numbers = [
  number('turnover', {
    title: 'Turnover', description: 'What customers pay for their orders, without tax. An order that was cancelled does not count.',
    object: order, formula: ({ row, sum }) => sum(row.net_amount), unit: 'EUR', day: 'order_day', where: ({ row }) => row.state.isNot('cancelled'), also: ['sales', 'revenue'], known: { ...YEAR, is: '683736.19' }, ...NUMBER,
  }),
  number('average-order', {
    title: 'Average order', description: 'What an order is worth on average. An order that was cancelled does not count.',
    object: order, formula: ({ row, average }) => average(row.net_amount), unit: 'EUR', day: 'order_day', where: ({ row }) => row.state.isNot('cancelled'), known: { ...YEAR, is: '1486.38' }, ...NUMBER,
  }),
  number('orders-on-time', {
    title: 'Orders on time', description: 'Of a hundred orders that have left the house, how many left it on the promised day or before.',
    object: order, formula: '100 * count(shipped_day <= promised_day) / count()', unit: '%', day: 'shipped_day', where: ({ row }) => row.state.is('shipped'), also: ['delivery on time'], known: { ...YEAR, is: '79.1762' }, ...NUMBER,
  }),
  number('days-to-answer', {
    title: 'Days to an answer', description: 'How long a complaint stays open on average, in days.',
    object: complaint, formula: 'average(days_between(opened, closed))', unit: 'days', day: 'closed', known: { ...YEAR, is: '4.1358' }, ...NUMBER,
  }),
  number('new-customers', { title: 'New customers', description: 'The companies that became a customer in that time.', object: customer, formula: ({ count }) => count(), unit: 'customers', day: 'since', known: { ...YEAR, is: '15' }, ...NUMBER }),
  number('pieces-sold', { title: 'Pieces sold', description: 'How many pieces were ordered.', object: orderLine, formula: ({ row, sum }) => sum(row.pieces), unit: 'pieces', ...NUMBER }),
]

const LINK = { ...LIVE, many: 'from', source: { kind: 'database', ref: 'warehouse' }, owner: SALES } as const
const between = (id: string, title: string, one: ObjectEntry, field: string, other: ObjectEntry, key: string, about?: string) =>
  link(id, { title, from: { object: one, fields: [field] }, to: { object: other, fields: [key] }, ...(about && { when: { field: 'about', equals: about } }), ...LINK })
const links = [
  between('complaint-order', 'is about the order', complaint, 'about_no', order, 'order_no', 'order'),
  between('complaint-product', 'is about the product', complaint, 'about_no', product, 'product_no', 'product'),
  between('invoice-customer', 'is paid by', invoice, 'customer', customer, 'customer_no'),
  between('order-customer', 'was ordered by', order, 'customer', customer, 'customer_no'),
  between('order-line-order', 'belongs to', orderLine, 'order_no', order, 'order_no'),
  between('order-line-product', 'is a line for', orderLine, 'product', product, 'product_no'),
]

const askFigures = askTables('ask-figures', {
  title: 'Ask about sales, deliveries, invoices and complaints',
  description: 'Works out figures of the company from its tables, and lists single orders, invoices and complaints.',
  connection: 'warehouse',
  about: [order, orderLine, customer, product, invoice, complaint],
  limit: 1000,
  ...LIVE,
  source: { kind: 'person', ref: 'finance-head', place: 'What agents are asked about' },
  owner: FINANCE,
})

const figures = agent('figures', {
  title: 'Figures of the company',
  description: 'Answers questions about sales, deliveries, invoices and complaints with figures out of the data warehouse.',
  role: 'You work for the finance team of a trading company. You answer with figures, and you never guess one.',
  instructions: `Answer questions about sales, deliveries, invoices and complaints. Every figure in your answer comes from read:ask-figures,
also one that you gave before, when the question is about other rows or other days now.

Begin with the answer in one sentence, with the figure, its unit and the days that it is about. Then say what stands out,
in one or two sentences. The person sees the table and the chart beside your answer, so do not write them again.

When a word can mean two figures, ask which one is meant, and name them. When the tables do not hold what is asked, say
"I cannot answer this from these tables", in the language of the person, and what is missing.
`,
  model: 'main',
  mode: 'read',
  tools: [askFigures],
  output: { answer: text({ maxLength: 3000 }) },
  chat: {
    openTo: [GERMANY, AUSTRIA, SALES_PERSON, FINANCE_LEAD, CARE_TEAM],
    timeZone: 'Europe/Berlin',
    keep: '90d',
    maxTurns: 50,
    budget: { money: { amount: '2.00', currency: 'EUR' }, tokens: 400_000 },
    examples: ['How did turnover in DACH change by month this year, compared with last year?', 'Which ten customers bought the most last quarter?', 'How long do complaints about damaged goods stay open?'],
  },
  budget: { money: { amount: '0.30', currency: 'EUR' } },
  maxModelCalls: 8,
  maxToolCalls: 6,
})

export default agentPackage({
  name: 'figures',
  version: '1.0.0',
  title: 'Figures of the company',
  description: 'Answers questions about sales, deliveries, invoices and complaints out of the data warehouse.',
  owner: FINANCE,
  connections: { warehouse: { kind: 'sql', title: 'The data warehouse', access: 'itself' } },
  models: { main: { description: 'Puts questions of people into queries, and says what came out.' } },
  contents: [figures, ...links, ...numbers, policy('figures', readFileSync(join(FOLDER, 'policies/figures.cedar'), 'utf8'))],
})
