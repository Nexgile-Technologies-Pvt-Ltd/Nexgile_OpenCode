/** packages/agent-spec/fixtures/v1/customer-papers in TypeScript: contracts whose customers lie in the CRM. One question goes from a customer to the documents, and from a document to the invoices. */
import { agent, agentPackage, askTables, boolean, date, decimal, integer, link, list, object, optional, policy, read, role, text, thing } from '@nexgile/adk'

const [SALES, FINANCE, GERMANY, CARE] = [role('sales-head'), role('finance-lead'), role('sales-de'), role('care')]
const LIVE = { state: 'approved', owner: SALES, valid: { from: '2027-01-01', until: null } } as const
const [CRM, ERP] = [{ ...LIVE, source: { kind: 'database', ref: 'crm', place: 'accounts' } }, { ...LIVE, source: { kind: 'database', ref: 'erp', place: 'invoices' } }] as const
const SAID = { ...LIVE, source: { kind: 'person', ref: 'The head of sales' } } as const
const country = text({ title: 'Country' })
const ROWS = [{ who: GERMANY, where: 'country == "DE"' }, { who: FINANCE, all: true }] as const

const account = object('account', {
  title: 'Accounts of the CRM', description: 'The companies that buy from us, with their addresses.', table: 'accounts', key: ['account_no'],
  fields: {
    account_no: text({ title: 'Customer number', description: 'Such as C-004711.' }), account_name: text({ title: 'Name' }), street: text({ title: 'Street' }), town: text({ title: 'Town' }), country,
    credit_limit: decimal({ currency: 'EUR', title: 'Credit limit' }),
  },
  questions: { connection: 'crm', rows: ROWS, columns: {
    account_no: { agentsMay: ['show', 'join'] }, account_name: { agentsMay: ['show', 'group'] }, street: { agentsMay: ['show'] }, town: { agentsMay: ['show', 'group'] }, country: { agentsMay: ['show', 'group'] },
    credit_limit: { agentsMay: ['show', 'add_up'] },
  } },
  ...CRM,
})
const invoice = object('invoice', {
  title: 'Invoices', description: 'One row for each invoice that went out.', table: 'invoices', key: ['invoice_no'],
  fields: {
    invoice_no: integer({ title: 'Invoice number' }), customer_no: integer({ title: 'Customer number', description: 'A whole number here, such as 4711.' }), country,
    net_amount: decimal({ currency: 'EUR', title: 'Net amount' }), state: text({ oneOf: ['open', 'paid', 'cancelled'], title: 'State' }), due: date({ title: 'Day by which it has to be paid' }),
  },
  questions: { connection: 'erp', rows: ROWS, columns: {
    invoice_no: { agentsMay: ['show'] }, customer_no: { agentsMay: ['show', 'join'] }, country: { agentsMay: ['show', 'group'] }, net_amount: { agentsMay: ['show', 'add_up'] }, state: { agentsMay: ['show', 'group'] },
    due: { agentsMay: ['show', 'group'] },
  } },
  ...ERP,
})
const customer = thing('customer', {
  title: 'Customer', description: 'A company that buys from us.', leading: 'crm',
  in: { crm: { object: account, key: 'account_no', fields: { name: 'account_name' }, strip: 'C-', zeros: 'none' } }, ...SAID,
})
const invoiceCustomer = link('invoice-customer', { title: 'went to', from: { object: invoice, fields: ['customer_no'] }, to: { thing: customer }, many: 'from', ...ERP })

const findPapers = read('find-papers', {
  title: 'Search the contracts and notes', connection: 'contracts',
  description: 'The documents about one customer, when "customer" has its number or its name, and else all of them. Beside each part stands which customer the document names.',
  call: ({ input }) => ({ search: input.question, things: [customer], across: ['crm'], about: input.customer, limit: 8 }),
  input: { question: text({ maxLength: 500 }), customer: optional(text({ maxLength: 100 })) },
  output: list({
    title: 'text', place: 'text', address: 'text', text: 'text',
    about: list({
      title: 'text', key: text({ nullable: true }), name: text({ nullable: true }), in: 'text', place: 'text', is_asked: boolean(),
      may_be: optional(list({ key: text({ nullable: true }), name: text({ nullable: true }) })),
    }),
  }),
  ...SAID,
})
const askCustomers = askTables('ask-customers', {
  title: 'Ask about customers and their invoices', description: 'Answers one question out of the CRM and the ERP.', connection: 'crm', about: [account, invoice], things: [customer], across: ['erp'], limit: 200, ...SAID,
})

const papers = agent('papers', {
  title: 'Papers of our customers',
  description: 'Answers what was agreed with a customer, and what the customer has to pay.',
  role: 'You work for the sales team of a trading company. You say what is written, and where.',
  instructions: `Answer what was agreed with a customer out of read:find-papers, and what stands in the systems out of read:ask-customers.
Many questions need both: take the number of the customer that stands beside a document into the second question, or the
other way round.

Say behind each fact in words where it stands: the title and the place of the document, or the title of the table, such as
"Accounts of the CRM", and the number of the record.

When a name can be several customers ("may_be"), or when no customer stands beside a document, say so and ask. Never
guess a number or a name.
`,
  model: 'main',
  mode: 'read',
  tools: [findPapers, askCustomers],
  output: { answer: text({ maxLength: 3000 }) },
  chat: { openTo: [GERMANY, FINANCE, CARE], timeZone: 'Europe/Berlin', keep: '90d', maxTurns: 50, budget: { money: { amount: '2.00', currency: 'EUR' }, tokens: 400_000 }, examples: ['When does Nordwerk have to pay, and which of their invoices are late?'] },
  budget: { money: { amount: '0.30', currency: 'EUR' } },
  maxModelCalls: 10,
  maxToolCalls: 8,
})

export default agentPackage({
  name: 'customer-papers', version: '1.0.0', title: 'Papers of our customers', description: 'Finds what was agreed with a customer in contracts and notes, together with the invoices of the same customer.', owner: SALES,
  connections: {
    crm: { kind: 'sql', title: 'The CRM', access: 'itself' }, erp: { kind: 'sql', title: 'The ERP', access: 'itself' },
    contracts: { kind: 'knowledge', title: 'Contracts and notes', base: 'contracts', access: 'person' },
  },
  models: { main: { description: 'Looks into documents and tables, and says what stands there.' } },
  contents: [papers, customer, invoiceCustomer, policy('papers', `// The agent looks into the contracts, and asks about customers and invoices. Which rows somebody sees stands at each table.
permit (
  principal == Agent::"papers",
  action in [Action::"find-papers", Action::"ask-customers"],
  resource
);

// In a conversation it works for the person who talks with it, so that person needs the same right.
permit (principal, action in [Action::"find-papers", Action::"ask-customers"], resource)
when {
  principal in Role::"sales-de" ||
  principal in Role::"finance-lead"
};

// The people of the care team read contracts. Which customer a document names, they do not hear.
permit (principal, action == Action::"find-papers", resource)
when { principal in Role::"care" };
`)],
})
