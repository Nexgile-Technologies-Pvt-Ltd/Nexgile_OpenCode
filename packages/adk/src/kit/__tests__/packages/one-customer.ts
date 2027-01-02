/** packages/agent-spec/fixtures/v1/one-customer in TypeScript: a customer that lies in three systems, with the rule for each key, and the words of the company. */
import { agentPackage, askTables, boolean, date, decimal, integer, link, number, object, person, role, text, thing, word } from '@nexgile/adk'

const SALES = role('sales-head')
const COPIED = { companyMap: '2027-01-04T09:00:00Z' } as const
const LIVE = { state: 'approved', owner: SALES, valid: { from: '2027-01-01', until: null } } as const
const from = (ref: string, place: string) => ({ ...LIVE, source: { kind: 'database', ref, place } }) as const
const said = (ref: string) => ({ ...LIVE, source: { kind: 'person', ref } }) as const
const WAREHOUSE = said('The head of the warehouse')
const APPROVED = { by: person('mia@acme.test'), at: '2027-01-04T09:00:00Z', digest: `sha256:${'0123456789abcdef'.repeat(4)}`, tested: true } as const
const [show, join_, group, addUp] = [['show'], ['show', 'join'], ['show', 'group'], ['show', 'add_up']] as const
/** Who sees which rows is the same in every table of this company. */
const ROWS = [{ who: role('sales-de'), where: 'country == "DE"' }, { who: role('finance-lead'), all: true }] as const

const country = text({ title: 'Country' })
const account = object('account', {
  title: 'Accounts of the CRM', description: 'The companies with which the sales people talk.', table: 'accounts', key: ['account_no'],
  fields: {
    account_no: text({ title: 'Account number', description: 'Such as C-004711.' }), account_name: text({ title: 'Name' }), country,
    key_account: boolean({ title: 'Key account' }), account_manager: text({ title: 'Person in charge' }),
  },
  personal: ['account_manager'],
  questions: { connection: 'crm', rows: ROWS, columns: { account_no: { agentsMay: join_ }, account_name: { agentsMay: group }, country: { agentsMay: group }, key_account: { agentsMay: group }, account_manager: { agentsMay: show } } },
  ...from('crm', 'accounts'),
})
const kna1 = object('kna1', {
  title: 'Customers of the ERP', description: 'The companies to which we send invoices.', table: 'dbo.KNA1', key: ['kunnr'],
  fields: {
    kunnr: text({ title: 'Customer number', description: 'Ten digits, such as 0000004711.' }), name: text({ title: 'Name' }), country, credit_limit: decimal({ currency: 'EUR', title: 'Credit limit' }),
    delivering_plant: integer({ title: 'Plant that delivers', description: 'A whole number here, such as 1000.' }), account_manager: text({ title: 'Person in charge' }),
  },
  columns: { kunnr: 'KUNNR', name: 'NAME1', country: 'LAND1', credit_limit: 'KLIMK', delivering_plant: 'VWERK', account_manager: 'VKBUR' },
  personal: ['account_manager'],
  questions: { connection: 'erp', rows: ROWS, columns: {
    kunnr: { agentsMay: join_ }, name: { agentsMay: group }, country: { agentsMay: group }, credit_limit: { agentsMay: addUp }, delivering_plant: { agentsMay: ['show', 'group', 'join'] },
    account_manager: { agentsMay: show },
  } },
  ...from('erp', 'dbo.KNA1'),
})
const client = object('client', {
  title: 'Clients of the support', description: 'The companies that have asked for help at least once.', table: 'support.clients', key: ['ref'],
  fields: {
    ref: text({ title: 'Number of the client', description: 'Typed by hand, such as c4711 or C 4711.' }),
    new_ref: text({ nullable: true, title: 'New number', description: 'Only of a client who was typed in twice.' }), since: date({ title: 'First asked' }), name: text({ title: 'Name' }), country,
    happy: integer({ title: 'How happy they are', description: 'From 1 to 5.' }),
  },
  questions: { connection: 'support', rows: ROWS, columns: { ref: { agentsMay: join_ }, new_ref: { agentsMay: join_ }, since: { agentsMay: group }, name: { agentsMay: group }, country: { agentsMay: group }, happy: { agentsMay: group } } },
  ...from('support', 'support.clients'), ...COPIED,
})
const invoice = object('invoice', {
  title: 'Invoices', description: 'One row for each invoice that went out.', table: 'dbo.INVOICES', key: ['invoice_no'],
  fields: {
    invoice_no: integer({ title: 'Invoice number' }), customer_no: integer({ title: 'Customer number', description: 'A whole number here, such as 4711.' }),
    order_ref: text({ title: 'Order', description: 'With the year behind it, such as so-0045000123/26.' }),
    line_ref: text({ title: 'Line of the order', description: 'Such as "10.0", or "all" for the first line of a short order.' }), country,
    net_amount: decimal({ currency: 'EUR', title: 'Net amount' }), state: text({ oneOf: ['open', 'paid', 'cancelled'], title: 'State' }), day: date({ title: 'Day of the invoice' }),
  },
  columns: { invoice_no: 'INVNO', customer_no: 'CUSTNO', order_ref: 'XBLNR', line_ref: 'POSREF', country: 'LAND1', net_amount: 'NETWR', state: 'STATE', day: 'FKDAT' },
  questions: { connection: 'erp', rows: ROWS, columns: {
    invoice_no: { agentsMay: show }, customer_no: { agentsMay: join_ }, order_ref: { agentsMay: join_ }, line_ref: { agentsMay: join_ }, country: { agentsMay: group }, net_amount: { agentsMay: addUp },
    state: { agentsMay: group }, day: { agentsMay: group },
  } },
  ...from('erp', 'dbo.INVOICES'),
})
const orderLine = object('order-line', {
  title: 'Lines of the orders', description: 'One row for each line of an order in the ERP.', table: 'dbo.VBAP', key: ['order_no', 'line_no'],
  fields: {
    order_no: text({ title: 'Order number' }), line_no: text({ title: 'Number of the line', description: 'Six digits, such as 000010.' }), country, plant: text({ title: 'Plant' }),
    customs_duty: decimal({ currencyField: 'parcel.currency', title: 'Customs duty', description: 'In the currency in which its parcel is paid.' }),
  },
  columns: { order_no: 'VBELN', line_no: 'POSNR', country: 'LAND1', plant: 'WERKS', customs_duty: 'ZOLLB' },
  questions: { connection: 'erp', rows: ROWS, columns: { order_no: { agentsMay: join_ }, line_no: { agentsMay: join_ }, country: { agentsMay: group }, plant: { agentsMay: group }, customs_duty: { agentsMay: addUp } } },
  ...from('erp', 'dbo.VBAP'),
})
const parcel = object('parcel', {
  title: 'Parcels', description: 'One row for each line of an order that the freight company brings to the customer.', table: 'parcels', key: ['ref'],
  fields: {
    ref: text({ title: 'Line of the order', description: 'Typed by hand, such as de/45000123-10 (urgent).' }), country, depot: text({ title: 'Depot', description: 'The depot from which it is sent, with its country, such as Depot DE/Hamburg (hall 3)*. The star means by night.' }),
    cost: decimal({ currencyField: 'currency', title: 'Cost', description: 'What the freight company gets for it.' }), currency: text({ oneOf: ['EUR', 'CHF'], title: 'Currency' }), sent_on: date({ title: 'Sent on' }),
  },
  questions: { connection: 'freight', rows: ROWS, columns: { ref: { agentsMay: join_ }, country: { agentsMay: group }, depot: { agentsMay: ['show', 'group', 'join'] }, cost: { agentsMay: addUp }, currency: { agentsMay: group }, sent_on: { agentsMay: group } } },
  ...from('freight', 'parcels'),
})
const depot = object('depot', {
  title: 'Depots', description: 'The towns from which the freight company fetches our goods.', table: 'depots', key: ['town'],
  fields: { town: text({ title: 'Town' }), country, open_until: text({ title: 'Open until', description: 'As a time of the day, such as 18:00.' }) },
  questions: { connection: 'freight', rows: ROWS, columns: { town: { agentsMay: join_ }, country: { agentsMay: group }, open_until: { agentsMay: show } } },
  ...from('freight', 'depots'),
})
const plantOfErp = object('plant', {
  title: 'Plants', description: 'The places in which we make our goods.', table: 'dbo.T001W', key: ['werks'],
  fields: { werks: text({ title: 'Number of the plant', description: 'Four signs, such as 1000.' }), name: text({ title: 'Name' }), country },
  columns: { werks: 'WERKS', name: 'NAME1', country: 'LAND1' },
  questions: { connection: 'erp', rows: ROWS, columns: { werks: { agentsMay: join_ }, name: { agentsMay: group }, country: { agentsMay: group } } },
  ...from('erp', 'dbo.T001W'),
})

const rate = object('rate', {
  title: 'Rates of currencies', description: 'How much one of a currency is worth in euros, from a day on.', table: 'dbo.TCURR', key: ['valid_from', 'currency', 'kind'],
  fields: {
    valid_from: date({ title: 'Valid from' }), currency: text({ title: 'Currency' }), rate: decimal({ title: 'Rate' }), kind: text({ oneOf: ['M', 'B'], title: 'Kind', description: 'M is the rate in the middle, and B the one of the bank.' }),
  },
  columns: { valid_from: 'GDATU', currency: 'FCURR', rate: 'UKURS', kind: 'KURST' },
  rates: { currency: 'currency', since: 'valid_from', rate: 'rate', into: 'EUR', where: ({ row }) => row.kind.is('M') },
  questions: { connection: 'erp', rows: [{ who: role('sales-de'), all: true }, { who: role('finance-lead'), all: true }], columns: { valid_from: { agentsMay: show }, currency: { agentsMay: show }, rate: { agentsMay: show }, kind: { agentsMay: show } } },
  ...from('erp', 'dbo.TCURR'),
})

const TOWNS = { capitals: true, only: 'letters_and_digits', values: [{ from: 'HAMBURG', to: '1000' }, { from: 'LINZ', to: '2000' }] } as const
const DEPOTS = { ...TOWNS, strip: 'DEPOT', stripEnd: '*', after: '/', before: '(' } as const

const customer = thing('customer', {
  description: 'A company that buys from us. Each system has its own number for it, and all of them mean the same one.',
  in: {
    crm: { object: account, key: 'account_no', strip: 'C-', zeros: 'none', fields: { name: 'account_name' } }, // C-004711 becomes 4711
    erp: { object: kna1, key: 'kunnr', zeros: 'none' }, // 0000004711 becomes 4711
    support: { object: client, key: 'ref', only: 'digits', zeros: 'none', movedTo: 'new_ref', firstBy: 'since', missing: { beside: 10, noNumber: 30 } }, // c4711 becomes 4711
  },
  leading: 'crm',
  leads: { name: 'crm', country: 'erp', account_manager: 'crm' },
  ...LIVE,
  source: { kind: 'person', ref: 'The head of sales', quote: 'The CRM says who our customers are.' },
  approved: APPROVED, ...COPIED,
})
const lineOfOrder = thing('order-line', {
  title: 'Line of an order', description: 'One line of an order, from the order to the parcel.',
  in: {
    erp: { object: orderLine, key: ['order_no', 'line_no'], join: '-', zeros: 'none', byField: { order_no: { strip: '00', zeros: 'none' } } },
    parcels: { source: 'freight', object: parcel, key: 'ref', after: '/', before: '(', stripEnd: '!' },
  },
  leading: 'erp', leads: { country: 'erp' }, ...WAREHOUSE,
})
const plant = thing('plant', {
  description: 'A place in which we make our goods, and from which the freight company fetches them.',
  in: { erp: { object: plantOfErp, key: 'werks', zeros: 4 }, freight: { object: depot, key: 'town', ...TOWNS } },
  leading: 'erp', leads: { country: 'erp' }, ...WAREHOUSE,
})

const turnover = number('turnover', {
  description: 'What we have invoiced without tax. An invoice that was cancelled does not count.',
  object: invoice, formula: ({ row, sum }) => sum(row.net_amount), where: ({ row }) => row.state.isNot('cancelled'), unit: 'EUR', tax: 'excluded', day: 'day',
  known: { from: '2026-10-01', to: '2026-12-31', is: '1240000.00' }, ...said('The head of finance'), owner: role('finance-head'),
  ...COPIED,
})
const freightCost = number('freight-cost', {
  description: 'What the freight company gets for our parcels. An amount in francs is changed with the rate of the day on which the parcel was sent.',
  thing: lineOfOrder, formula: ({ row, sum }) => sum(row.cost), unit: 'EUR', tax: 'excluded', rates: { object: rate, day: 'sent_on' }, day: 'sent_on',
  known: { from: '2026-10-01', to: '2026-12-31', is: '31000.00' }, ...said('The head of the warehouse'), owner: role('finance-head'),
})
const freightShare = number('freight-share', {
  title: 'Share of the freight', description: 'Freight cost out of the turnover. Each of the two is worked out in its own system first.',
  thing: customer, formula: ({ of }) => of(freightCost).times('100').dividedBy(of(turnover)), unit: '%', also: ['freight ratio'],
  known: { from: '2026-10-01', to: '2026-12-31', is: '2.5' }, ...said('The head of finance'), owner: role('finance-head'),
})
const depotsInUse = number('depots-in-use', {
  description: 'The depots from which something was sent in the 30 days up to the one that somebody asks about.',
  thing: lineOfOrder, formula: ({ row, countDifferent }) => countDifferent(row.depot), unit: 'depots', day: 'sent_on', looksBack: '30 days', known: { from: '2026-12-02', to: '2026-12-31', is: '3' }, ...said('The head of the warehouse'), owner: role('finance-head'),
})

export default agentPackage({
  name: 'one-customer', version: '1.0.0', title: 'One customer in three systems', description: 'How the numbers of three systems become one customer, which system counts for which field, and the words that the company uses.', owner: SALES,
  connections: {
    crm: { kind: 'sql', title: 'The CRM', access: 'itself' }, erp: { kind: 'sql', title: 'The ERP', access: 'itself' }, support: { kind: 'sql', title: 'The support system', access: 'itself' },
    freight: { kind: 'sql', title: 'The system of the freight company', access: 'itself' },
  },
  contents: [
    customer, lineOfOrder, plant, turnover, freightShare, depotsInUse,
    number('credit-given', {
      description: 'The credit limits of all customers that the sales people talk with.', thing: customer, formula: ({ row, sum }) => sum(row.credit_limit), where: ({ row }) => row.key_account.is(true), unit: 'EUR',
      known: { is: '3600000.00' }, ...said('The head of finance'), owner: role('finance-head'),
    }),
    askTables('ask-company', {
      title: 'Ask about customers and their invoices', description: 'Answers one question out of the CRM, the ERP and the support. The freight company is not asked.',
      connection: 'crm', about: [invoice], things: [customer], across: ['erp', 'support'], limit: 200, ...said('The head of sales'),
    }),
    link('customer-plant', { title: 'gets its goods from', from: { thing: customer, fields: ['delivering_plant'], keyRule: { zeros: 4 } }, to: { thing: plant }, many: 'from', missing: { beside: 5, noNumber: 40 }, ...WAREHOUSE }),
    link('invoice-customer', {
      title: 'went to', description: 'The invoice has the number of the customer as a whole number, which is the common one already.',
      from: { object: invoice, fields: ['customer_no'] }, to: { thing: customer }, many: 'from', ...from('erp', 'dbo.INVOICES.CUSTNO'), ...COPIED,
    }),
    link('invoice-order-line', {
      title: 'is for', description: 'so-0045000123/26 and 10.0 become 45000123-10.',
      from: {
        object: invoice, fields: ['order_ref', 'line_ref'],
        keyRule: { join: '-', byField: { order_ref: { capitals: true, strip: 'SO', after: '-', before: '/', zeros: 'none' }, line_ref: { stripEnd: '.0', only: 'letters_and_digits', values: [{ from: 'all', to: '10' }] } } },
      },
      to: { thing: lineOfOrder }, many: 'from', ...WAREHOUSE,
    }),
    link('plant-parcel', { title: 'sent', description: 'Depot DE/Hamburg (hall 3)* becomes HAMBURG, and that is the plant 1000.', from: { thing: plant }, to: { object: parcel, fields: ['depot'], keyRule: DEPOTS }, many: 'to', ...WAREHOUSE }),
    word('customer', {
      title: 'Customer', description: 'A company that has ordered from us at least once. Somebody who only asked for an offer is none.', also: ['client', 'buyer'], avoid: ['account', 'debtor'], language: 'en',
      standsFor: { thing: customer }, ...said('The head of sales'), approved: APPROVED, ...COPIED,
    }),
    word('key-account', { title: 'Key account', description: 'A customer with one person in charge at our side who knows them by name.', ...said('The head of sales') }),
    word('turnover', {
      title: 'Turnover', description: 'What we have invoiced without tax. An invoice that was cancelled does not count.', also: ['revenue', 'sales'], standsFor: { number: turnover },
      ...said('The head of finance'), owner: role('finance-head'),
    }),
    word('fiscal-year', {
      title: 'Fiscal year', description: 'The twelve months by which we count, from the first of October to the end of September.', also: ['business year', 'FY'], businessYear: { beginsIn: 10, calledAfter: 'end' },
      ...said('The head of finance'), owner: role('finance-head'),
    }),
    word('working-day', {
      title: 'Working day', description: 'A day on which our warehouse in Berlin sends goods out.', also: ['business day'], workingDays: { week: ['mon', 'tue', 'wed', 'thu', 'fri'], holidays: 'de-be', daysOff: ['2026-12-24', '2026-12-31'] },
      ...said('The head of finance'), owner: role('finance-head'),
    }),
  ],
})
