/**
 * packages/agent-spec/fixtures/v1/everything in TypeScript: every field of the format at least once. It is no sensible process.
 *
 * Two things differ from the YAML on purpose, and the test that compares both names them: the kit takes an entry where the format takes a
 * name, so the object "person" that the link names is here although the YAML does not have it, and what the types rightly refuse is marked.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { action, agent, agentPackage, askTables, boolean, date, decimal, document, facts, fields, file, fromPerson, gtin, iban, integer, isMissing, link, list, money, not, object, oneOf, optional, person, policy, read, role, rule, script, skill, sql, template, testCase, text, type ActionEntry, type WorkflowEntry, uri, vatId, workflow } from '@nexgile/adk'

const DIGEST = 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
const [LEAD, HEAD, MIA] = [role('shop-lead'), role('shop-head'), person('mia@acme.test')] as const
const NOON = '2028-02-29T09:00:00Z'
const TESTED = { state: 'tested', source: { kind: 'code', ref: 'shop' }, owner: LEAD, valid: { from: '2027-01-01', until: '2099-12-31' } } as const
const OF_2028 = { state: 'approved', owner: LEAD, valid: { from: '2028-02-29', until: null } } as const
const BENCH = {
  image: 'java', network: { connection: 'pages', sites: ['files.shop.example.test'], packages: { npm: ['prettier', '@shop/*'], pypi: ['pandas', 'numpy'], maven: ['org.shop:*', 'org.shop.tools:printer'] } },
  commands: 50, commandSeconds: 60, processors: 1, memoryMb: 512, diskMb: 256, keep: '7d', ask: { to: LEAD, deadline: '2h', standIn: HEAD, giveUp: '3h', clock: 'working_hours' },
} as const
const NOT_TESTED = { by: MIA, at: NOON, digest: DIGEST, tested: false } as const

// --- The business map ------------------------------------------------------------------------------------------------------------------------

export const order = object('order', {
  description: 'What a customer has ordered.',
  table: 'shop.orders',
  key: ['orderId', 'line'],
  fields: {
    // an address that is one of two words
    orderId: uri({ title: 'Number', description: 'The number.', nullable: false, oneOf: ['a', 'b'], minLength: 1, maxLength: 20 }),
    price: decimal({ minimum: '0.00', maximum: '9.99', currency: 'EUR', sentAs: 'number' }),
    other: decimal({ currencyField: 'currency' }),
    vat: decimal({ currency: 'EUR' }),
    freight: decimal({ currency: 'EUR' }),
    paid: decimal({ currencyField: 'currency' }),
    rate: decimal(),
    currency: 'text',
    weight: decimal(),
    quantity: integer(),
    loaded: decimal(),
    pallets: integer(),
    uom: text({ title: 'Unit' }),
    line: integer({ title: 'Line', description: 'Its place.', nullable: false, oneOf: [1, 2], minimum: 1, maximum: 2 }),
    open: boolean({ title: 'Open', description: 'Still open.', nullable: false }),
    asked: sql({ database: 'postgres', maxLength: 4_000 }),
    contract: 'openapi',
    account: iban({ title: 'Account', description: 'Where the money goes.', nullable: true }),
    bank: 'bic',
    bankOfTheUs: 'routing-number',
    taxNumber: vatId(),
    article: gtin({ title: 'Number under the bar code' }),
    tags: list('text', { title: 'Tags', description: 'Words.', nullable: true, minItems: 0, maxItems: 5 }),
    scan: file({ title: 'Scan', description: 'On paper.', nullable: true, types: ['application/pdf', 'image/*'], maxBytes: 5_000_000, reading: 'text' }),
    buyer: fields({ name: 'text' }, { title: 'Buyer', description: 'Who ordered.', nullable: true }),
    placed: date({ nullable: true }),
    promised: date({ nullable: true }),
  },
  columns: { orderId: 'ORDER_NO', freight: 'FRACHT_CT', rate: 'KURS', line: 'LINE_NO', open: 'OPEN', tags: 'TAGS', scan: 'SCAN', buyer: 'BUYER', placed: 'ERDAT', promised: 'LFDAT' },
  personal: { orderId: false, line: false, open: false, tags: false, scan: true, buyer: true },
  ignoreChanges: { orderId: false, line: false, open: true, tags: true, scan: false, buyer: false },
  written: { placed: 'yyyymmdd', promised: 'yyyy-mm-dd' },
  tax: { price: 'included', other: 'excluded', vat: 'alone' },
  keptIn: { freight: 'hundredths', paid: 'minor_units' },
  rate: { rate: { from: 'currency', to: 'EUR' } },
  unit: { weight: 'kg', pallets: 'pallets' },
  unitField: { quantity: 'uom', loaded: 'uom' },
  questions: { connection: 'warehouse', columns: {}, rows: [{ who: LEAD, all: true }] },
  ...OF_2028,
  source: [
    { kind: 'document', ref: 'handbook.pdf', place: 'page 4', quote: 'An order has a number.', digest: DIGEST, readAt: '2027-01-31T14:30:00+01:00', foundBy: { method: 'model', model: 'maker/model-large-1', prompt: 'v3' } },
    { kind: 'person', ref: 'Mia' },
  ],
  approved: { by: MIA, at: NOON, digest: DIGEST, tested: true, note: 'Compared with the handbook.' },
})

/** Only here: the YAML names this object in its link and does not have it. */
export const buyer = object('person', { key: ['orderId', 'line'], fields: { orderId: 'text', line: 'integer' }, ...TESTED })

export const orderBuyer = link('order-buyer', {
  title: 'The buyer of an order',
  description: 'Who ordered it. The same column names a company when the type is 2.',
  from: { object: order, fields: ['orderId', 'line'] },
  to: { object: buyer, fields: ['orderId', 'line'] },
  many: 'from',
  // the YAML names a field that the object does not have, and the types say so
  when: { field: 'type' as never, equals: 1 },
  ...OF_2028,
  source: { kind: 'database', ref: 'shop.orders', place: 'orders.buyer', foundBy: { method: 'match', share: 98 } },
  approved: { by: MIA, at: NOON, digest: DIGEST, tested: true },
})

export const orderInOrder = link('order-in-order', {
  title: 'The order that an order is part of',
  description: 'A large order is made of smaller ones.',
  from: { object: order, fields: ['orderId', 'line'] },
  to: { object: order, fields: ['orderId', 'line'] },
  many: 'from',
  inside: true,
  ...OF_2028,
  source: { kind: 'database', ref: 'shop.orders', place: 'orders.parent', foundBy: { method: 'match', share: 98 } },
  approved: { by: MIA, at: NOON, digest: DIGEST, tested: true },
})

export const oneOrder = read('one-order', {
  description: 'By its number.',
  object: order,
  connection: 'finance',
  call: ({ input, output }) => ({ method: 'POST', path: '/orders/{orderId}/search', query: { lang: 'en' }, headers: { 'Accept-Language': 'en' }, body: { all: true, number: input.orderId }, isError: not(isMissing(output.error)) }),
  input: { orderId: 'text' },
  output: { status: 'text', lines: list('text'), error: optional('text') },
  ...TESTED,
  approved: NOT_TESTED,
})

const ORDER_ID = { orderId: optional('text') } as const

export const byTable = read('by-table', {
  title: 'By a table',
  connection: 'warehouse',
  call: ({ input }) => ({
    table: 'shop.orders',
    columns: { orderId: 'ORDER_NO' },
    where: [{ column: 'ORDER_NO', is: 'equals', value: input.orderId }, { column: 'CLOSED_AT', is: 'is_empty' }],
    person: { column: 'BUYER_MAIL' },
    order: [{ column: 'ORDER_NO', direction: 'down' }],
    limit: 1000,
    wholeTable: true,
    behind: '1d',
  }),
  needsAll: true,
  input: ORDER_ID,
  output: list(ORDER_ID),
  ...TESTED,
})

export const byQuery = read('by-query', {
  title: 'By a query',
  connection: 'warehouse',
  call: { query: 'select ORDER_NO as "orderId"\nfrom shop.orders where ORDER_NO = :orderId and BUYER_MAIL = :for_person\n', person: 'in_query', limit: 10, behind: '10m' },
  input: ORDER_ID,
  output: list(ORDER_ID),
  ...TESTED,
})

export const byQuestion = askTables('by-question', { title: 'By a question in plain language', connection: 'warehouse', about: [order], person: 'row_rules', limit: 100, behind: '10m', ...TESTED })

export const byOwnDocuments = read('by-own-documents', {
  title: 'By the documents of the package',
  connection: 'papers',
  call: ({ input }) => ({ search: input.question, by: 'both', limit: 5 }),
  input: { question: optional('text') },
  output: list('text'),
  ...TESTED,
})

export const byKnowledge = read('by-knowledge', {
  title: 'By a knowledge base of the area',
  connection: 'rules',
  call: ({ input }) => ({
    search: input.question,
    where: [
      { field: 'country', is: 'one_of', case: 'customer.country', orEmpty: true },
      { field: 'binding', is: 'equals', value: true },
      { field: 'valid from', is: 'at_most', today: true },
    ],
  }),
  input: { question: optional('text') },
  output: list('text'),
  ...TESTED,
})

export const byFacts = read('by-facts', {
  title: 'By the facts of the documents',
  connection: 'papers',
  call: ({ input }) => ({ facts: input.question, to: input.question, steps: 4, limit: 200 }),
  input: { question: optional('text') },
  output: list('text'),
  ...TESTED,
})

export const bySearch = read('by-search', {
  title: 'By a search',
  connection: 'handbook',
  call: ({ input }) => ({ search: input.question, limit: 5 }),
  use: 'decide',
  input: { question: optional('text') },
  output: list('text'),
  ...TESTED,
})

export const lookByFunction = read('look-by-function', { title: 'By a function', connection: 'own', call: { function: 'findOrder', version: '3' }, input: {}, output: 'text', ...TESTED })
export const lookByTool = read('look-by-tool', { title: 'By a tool', connection: 'tools', call: { tool: 'find_order', digest: DIGEST }, input: {}, output: 'text', ...TESTED })

export const mayClose = rule('may-close', {
  title: 'May it be closed?',
  description: 'Only what is paid.',
  input: { country: optional('text'), amount: optional('decimal'), days: optional('integer') },
  output: { yes: optional('boolean'), who: optional('text') },
  table: {
    fits: 'first',
    rows: [
      { id: 'near', when: { country: ['DE', 'AT'], amount: { atLeast: '0.00', less: '10.00' }, days: 3 }, then: { yes: true, who: '${input.country}' }, note: 'From the handbook.' },
      { id: 'far', when: { country: 'CH', amount: { more: '10.00', atMost: '20.00' }, days: { expr: ({ input }) => input.days.above(5) } }, then: { yes: false } },
    ],
    otherwise: { yes: false },
  },
  ...TESTED,
  approved: NOT_TESTED,
})

export const byWords = rule('by-words', {
  title: 'By an expression',
  input: { amount: optional('decimal') },
  output: { yes: optional('boolean') },
  expressions: { yes: ({ input }) => input.amount.asDecimal().atMost('500') },
  ...TESTED,
})

export const byPerson = rule('by-person', { title: 'By a person', description: 'Whoever knows the customer decides.', input: {}, output: { yes: optional('boolean') }, decidedBy: LEAD, ...TESTED })

export const closeOrder = action('close-order', {
  title: 'Close an order',
  description: 'It can be opened again.',
  object: order,
  connection: 'finance',
  call: ({ output }) => ({ method: 'PATCH', path: '/orders/{orderId}', query: { lang: 'en' }, headers: { 'X-Version': '3' }, body: { status: 'closed' }, isError: not(isMissing(output.error)) }),
  input: { orderId: 'text', amount: optional('decimal') },
  output: { status: optional('text'), error: optional('text') },
  effect: 'reversible',
  // the two actions name each other, so one of them is given as a function
  undo: () => openOrder,
  key: ({ input }) => [input.orderId],
  keySentAs: { field: 'request_id' },
  check: { read: oneOrder, with: ({ input }) => ({ orderId: input.orderId }), expect: ({ output }) => output.status.is('closed'), times: ({ output }) => output.lines.length(), late: '15m' },
  limit: [
    { sumOf: 'amount', max: money('500.00', 'EUR'), per: 'week', for: 'area' },
    { countOf: 'actions', max: 20, per: 'hour', for: 'person' },
  ],
  approval: { when: 'always', by: LEAD, people: 2, deadline: '4h', standIn: HEAD, giveUp: '24h', clock: 'working_days', own: { reason: 'There are only two people.' }, together: { maxAmount: money('50.00', 'EUR'), reason: 'They are many and small.' } },
  dependsOn: ['open', 'customer.country'],
  unansweredLetter: 'ask',
  ...TESTED,
  approved: NOT_TESTED,
})

export const openOrder: ActionEntry<{ readonly orderId: 'text' }> = action('open-order', {
  title: 'Open an order again',
  object: order,
  connection: 'desk',
  call: ({ input }) => ({ table: 'incident', change: 'update', record: input.orderId, values: { state: 2, note: 'Open again' } }),
  input: { orderId: 'text' },
  effect: 'compensated',
  undo: closeOrder,
  key: ({ run }) => [run.caseId],
  keySentAs: 'none',
  check: { read: oneOrder, expect: ({ output }) => output.status.is('open') },
  limit: { max: 'none', reason: 'It only sets a mark.' },
  approval: { when: 'never', reason: 'It only sets a mark.' },
  ...TESTED,
})

const AMOUNT = { amount: 'decimal' } as const

export const byFunction = action('by-function', {
  title: 'By a function',
  object: order,
  connection: 'own',
  call: { function: 'closeOrder', version: '3' },
  input: fields({
    amount: 'decimal',
    askedBy: optional(fromPerson('email')),
    word: optional(text({ title: 'Word', description: 'The word.', nullable: false, oneOf: ['a', 'b'], minLength: 1, maxLength: 20 })),
    price: optional(decimal({ minimum: '0.00', maximum: '9.99', currency: 'EUR', sentAs: 'number' })),
    other: optional(decimal({ currencyField: 'currency' })),
    currency: optional('text'),
    line: optional(integer({ title: 'Line', description: 'Its place.', nullable: false, oneOf: [1, 2], minimum: 1, maximum: 2 })),
    open: optional(boolean({ title: 'Open', description: 'Still open.', nullable: false })),
    asked: optional(sql({ database: 'postgres' })),
    tags: optional(list('text', { title: 'Tags', description: 'Words.', nullable: true, minItems: 0, maxItems: 5 })),
    scan: optional(file({ types: ['application/pdf'], maxBytes: 5_000_000, reading: 'everything' })),
    buyer: optional(fields({ name: 'text' }, { title: 'Buyer', description: 'Who ordered.', nullable: true })),
  }, { title: 'Order', description: 'Which one.', nullable: false }),
  effect: 'final',
  key: ({ run }) => [run.caseId],
  keySentAs: 'none',
  check: { read: oneOrder, expect: 'true', changedSince: { then: 'do_it', reason: 'Others change it all day.' }, same: ({ output }) => ({ word: output.status }), mayDiffer: { price: 'It rounds.' } },
  limit: { sumOf: ({ input }) => input.amount, max: money('1.00', 'USD'), per: 'month', for: 'agent' },
  approval: { when: ({ input }) => input.amount.above('0.50'), by: LEAD, deadline: '1m', standIn: HEAD, inParts: { over: 'none', reason: 'Each one stands by itself.' }, asBefore: { to: 'anywhere', reason: 'It may go anywhere.' } },
  ...TESTED,
})

export const byTool = action('by-tool', {
  title: 'By a tool',
  object: order,
  connection: 'tools',
  call: { tool: 'close_order', digest: DIGEST },
  input: AMOUNT,
  effect: 'final',
  undo: null,
  key: ['${run.caseId}'],
  keySentAs: { header: 'X-Request-Id' },
  check: { read: oneOrder, expect: 'true', changedSince: { then: 'ask' } },
  limit: { countOf: 'actions', max: 1, per: 'case', for: 'workflow' },
  approval: {
    when: ({ input }) => input.amount.is('1.00'), by: LEAD, deadline: '1m', standIn: HEAD,
    inParts: { sumOf: 'amount', over: money('10.00', 'USD'), within: '7d', same: ({ run, input }) => [run.caseId, input.amount], name: 'sums' },
    asBefore: { to: ({ input }) => [input.amount], for: ({ run }) => [run.caseId], within: '30d', first: 'fine', name: 'places' },
    neverBy: ({ run }) => ['mia@shop.test', `${run.caseId}@shop.test`],
  },
  ...TESTED,
})

// --- The agent -------------------------------------------------------------------------------------------------------------------------------

export const closingOrders = document('closing-orders', {
  title: 'Closing orders', source: 'closing-orders.pdf', date: '2026-11-02', class: 'official',
  body: '# Closing orders\n\n## When an order is closed\n\nAn order is closed when it was paid and sent. Until then it stays open.\n\n## An example\n\nMia ordered number 7. Tom paid for it.\n',
})
export const closingFacts = facts(closingOrders, {
  things: {
    'order-7': { kind: order, name: 'Order 7', also: ['The order of May'], about: 'The one that was sent twice.' },
    mia: { kind: buyer, name: 'Mia' },
    tom: { kind: buyer, name: 'Tom' },
  },
  facts: [
    { id: 'mia-ordered', from: 'order-7', link: orderBuyer, to: 'mia', words: 'Mia ordered number 7.', state: 'approved' },
    { id: 'not-read-yet', from: 'order-7', link: orderBuyer, to: 'tom', words: 'Tom paid for it.', state: 'draft' },
  ],
})
export const tidyDesk = skill('tidy-desk', { description: 'How to keep a desk tidy.', body: 'Put things back.\n' })
export const howWeWrite = skill('how-we-write', { description: 'How we write to customers. Read it before you write to one.', body: '# How we write\n\nShort sentences. The answer comes first, and then the reason.\n' })
export const ourProducts = skill('our-products', { description: 'What our products are called.', body: '# Our products\n\nA "Kit" is a box with parts, and a "Set" is one that is put together.\n' })

export const helper = agent('helper', {
  description: 'Looks and acts.',
  role: 'You help.',
  instructions: 'Help.\n\n  With an indented line, 指示, and تعليمات.\n',
  model: 'main',
  mode: 'act',
  tools: [oneOrder, closeOrder, mayClose],
  knows: [order, mayClose],
  skills: [tidyDesk],
  alwaysRead: [howWeWrite, ourProducts],
  memory: { about: 'orderId', what: 'How the order is packed.', keep: '90d', propose: { kinds: ['How the order is packed', 'Who takes it at the door'], ask: false, model: 'small' } }, calculate: { seconds: 60, memoryMb: 512 }, languages: { only: ['en', 'de', 'uk'], others: 'en' }, sources: { everySentence: true, whatWasDone: true, everyQuestion: true, least: '0.85', below: 'try_again', model: 'small' },
  workbench: BENCH,
  writeFiles: { kinds: ['docx', 'csv', 'picture'], templates: ({ input, run }) => [{ template: letter, name: `Order ${input.orderId} in ${run.caseId}`, with: { orderId: input.orderId, lines: ['a', 'b'] }, as: 'pdf' }, { template: page, name: `Page ${input.orderId}`, with: { orderId: input.orderId, photo: input.photo }, html: { scripts: true, picturesFrom: ['pictures.example.test'] } }],
    data: ({ input }) => [
      { id: 'lines', name: `Lines ${input.orderId}`, description: 'For the next program.', shape: list({ line: 'text' }), as: 'jsonl' },
      { id: 'order', name: `Order ${input.orderId}`, shape: { orderId: 'text', price: decimal({ currency: 'EUR' }) }, with: { orderId: input.orderId }, amounts: 'number', layout: 'compact' },
    ], language: 'de' },
  input: fields(
    {
      orderId: text({ title: 'Number', description: 'The number of the order.', minLength: 1, maxLength: 20 }),
      photo: optional(file({ title: 'Photo', description: 'Of the order.', nullable: true, types: ['application/pdf', 'image/*'], maxBytes: 5_000_000, reading: 'itself' })),
    },
    { title: 'What it gets', description: 'One order.' },
  ),
  output: fields(
    {
      text: text({ nullable: true }),
      kind: optional(oneOf('a', 'b')),
      price: optional(decimal({ minimum: '0.00', maximum: '99.99', currencyField: 'currency', sentAs: 'number' })),
      fee: optional(decimal({ currency: 'EUR' })),
      query: optional(sql({ database: 'sqlserver' })),
      currency: optional('text'),
      count: optional(integer({ title: 'Count', description: 'How many.', nullable: true, oneOf: [1, 2, 3], minimum: 1, maximum: 3 })),
      ready: optional(boolean({ title: 'Ready', description: 'Whether it is ready.', nullable: true })),
      buyer: optional(fields({ name: 'text' }, { title: 'Buyer', description: 'Who ordered.', nullable: true })),
      lines: optional(list('text', { title: 'Lines', description: 'Its lines.', nullable: true, minItems: 0, maxItems: 9 })),
    },
    { nullable: false },
  ),
  budget: { money: money('1.00', 'EUR'), tokens: 100_000 },
  signOfLife: { question: 'Which orders do you close?' },
  maxModelCalls: 5,
  maxAnswerTokens: 2000,
  maxToolCalls: 5,
  timeout: '10m',
})

// --- The workflows ---------------------------------------------------------------------------------------------------------------------------

export const aboutAPerson = workflow(
  'about-a-person',
  { title: 'Decide about a person', timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.orderId }, input: ORDER_ID, deadline: '1d', decidesAbout: { person: 'the customer', review: { by: HEAD, how: 'Write to us within a month.' } } },
  (w) => w.end('closed', { id: 'over', message: 'Your order is closed.' }),
)

const THEN = { description: 'Then.', when: 'true' } as const

// it starts itself as a step, so its type is written out
const COUNTS = { input: { a: optional('integer') }, output: 'integer' } as const
export const count = script('count', { ...COUNTS, language: 'python', text: 'def run(input):\n    return input.get("a", 0) + 1\n', limits: { seconds: 5, memoryMb: 128 } })
export const countAgain = script('count-again', { ...COUNTS, language: 'javascript', text: 'export const run = ({ a = 0 }) => a + 1\n' })

const letter = template('everything.docx', readFileSync(resolve(import.meta.dir, '../../../../../agent-spec/fixtures/v1/everything/templates/everything.docx')))
const page = template('everything.html', readFileSync(resolve(import.meta.dir, '../../../../../agent-spec/fixtures/v1/everything/templates/everything.html')))

export const everything: WorkflowEntry<typeof ORDER_ID> = workflow(
  'everything',
  {
    description: 'Every kind of step, with every field.',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.orderId, keep: '7d', again: { open: 'wait', over: 'begin', ignore: ['orderId'] }, class: 'official-sensitive' },
    triggers: [
      { id: 'by-hand', title: 'By hand', kind: 'manual', openTo: [LEAD], caseKey: '${run.id}', limit: { atOnce: 1, perHour: 10 } },
      { id: 'by-program', title: 'By a program', kind: 'api', caseKey: '${run.id}', about: '${input.orderId}', from: '${input.orderId}', limit: { atOnce: 1, inARow: 50, perSender: 40 } },
      { id: 'by-event', title: 'By an event', kind: 'event', proof: 'access_key', caseKey: '${run.id}', about: '${input.orderId}', from: '${input.orderId}', limit: { atOnce: 1, inARow: 30, perSender: 20 }, thanks: 'nothing', sameLetter: 'begin', tryAgain: { times: 2 } },
      {
        id: 'at-night', title: 'At night', kind: 'schedule', cron: '30 2 * * *', timeZone: 'UTC', whenMissed: 'once', input: { orderId: 'all' }, caseKey: '${run.id}', limit: { atOnce: 1 },
        tryAgain: { times: 5, pause: '30m', longer: true, notAfter: '06:00', errors: ['system_away', 'time_up'], tellEach: true },
      },
    ],
    input: ORDER_ID,
    deadline: '30d',
    onFailure: (f) => f.end('failed', { state: 'failed' }),
    safeAgain: 'from_failed_step',
  },
  (w) => {
    const think = w.agent('think', helper, { orderId: 'a' }, { description: 'First.', after: [], when: 'true', sources: { everySentence: true, whatWasDone: true, everyQuestion: true, least: '1', below: 'say_so', model: 'small' }, retry: { attempts: 2, wait: '1s', errors: 'any_error' }, timeout: '1m', onFailure: 'continue' })
    const look = w.read('look', oneOrder, { orderId: 'a' }, { ...THEN, after: [think], retry: { attempts: 2, wait: '1s' }, timeout: '1m', onFailure: 'continue' })
    const judge = w.rule('judge', mayClose, { country: 'DE' }, { ...THEN, after: [look], onFailure: 'continue' })
    const close = w.action('close', closeOrder, { orderId: 'a' }, { ...THEN, after: [judge], retry: { attempts: 2, wait: '1s', errors: 'before_effect' }, timeout: '1m', onFailure: { steps: (f) => f.end('sorry'), then: 'continue' } })
    const ask = w.ask('ask', {
      ...THEN,
      after: [close],
      to: LEAD,
      question: 'What now?',
      form: [
        { id: 'choice', label: 'Choice', help: 'Take one.', required: true, kind: 'choice', options: [{ value: 'x', label: 'The X' }] },
        { id: 'number', label: 'Number', help: 'Write one.', required: false, kind: 'number', min: '0', max: '9.5' },
        { id: 'day', label: 'Day', help: 'Take one.', required: false, kind: 'date', min: '2027-01-01', max: '2027-12-31' },
        { id: 'words', label: 'Words', help: 'Write some.', required: false, kind: 'text', maxLength: 100 },
        { id: 'file', label: 'File', help: 'Take one.', required: false, kind: 'file', maxBytes: 1_000_000, types: ['application/pdf', 'image/*'], reading: 'everything' },
      ],
      deadline: '1h',
      standIn: HEAD,
      giveUp: '3h',
      clock: 'working_hours',
      neverBy: [`${w.run.caseId}@shop.test`],
      onFailure: 'stop',
    })
    const fork = w.choose('fork', {
      ...THEN,
      after: [ask],
      branches: { left: { when: 'false', steps: (b) => { b.read('left-look', oneOrder, { orderId: 'a' }, { title: 'Look' }) } } },
      otherwise: { title: 'Neither', steps: () => {} },
      onFailure: 'stop',
    })
    const both = w.parallel('both', { ...THEN, after: [fork], branches: { up: (b) => { b.read('up-look', oneOrder, { orderId: 'a' }, { title: 'Look' }) } }, atOnce: 1, onFailure: 'stop' })
    const every = w.each('every', look.output.lines, { ...THEN, after: [both], atOnce: 2, max: 10, onFailure: 'stop' }, (b) => {
      const one = b.read('every-look', oneOrder, { orderId: 'a' }, { title: 'Look' })
      return { status: one.output.status }
    })
    const again = w.repeat('again', { ...THEN, after: [every], max: 2, onFailure: 'stop' }, (b) => {
      const one = b.read('again-look', oneOrder, { orderId: 'a' }, { title: 'Look' })
      return { until: 'true', output: { status: one.output.status } }
    })
    w.wait('rest', { ...THEN, after: [again], for: '1h', onFailure: 'stop' })
    w.wait('morning', { until: ask.output.day })
    const news = w.wait('news', { event: 'order-paid', key: w.input.orderId, deadline: '2d', output: {} })
    const compute = w.code('compute', { ...THEN, after: [news], connection: 'own', function: 'sum', version: '1', with: { a: 1 }, output: 'integer', retry: { attempts: 1, wait: '1s' }, timeout: '5s', onFailure: 'stop' })
    const counted = w.script('counted', count, { a: 1 }, { ...THEN, title: 'Count again', after: [compute], retry: { attempts: 1, wait: '1s' }, onFailure: 'stop' })
    const written = w.writeFile('letter', { ...THEN, after: [counted], name: 'Letter', template: letter, with: { orderId: 'a', lines: look.output.lines }, as: 'pdf', language: 'de', retry: { attempts: 2, wait: '1s' }, onFailure: 'stop' })
    w.writeFile('words', { name: 'Words', content: 'Order {{orderId}}', with: { orderId: 'a' }, as: 'txt' })
    w.writeFile('table', { name: 'Table', rows: every.output, columns: [{ field: 'status', heading: 'Status' }], as: 'csv' })
    w.writeFile('page', {
      name: 'Page',
      blocks: [{ heading: 'Order {{orderId}}', level: 1 }, { text: 'It is here.' }, { figures: [{ label: 'Lines', value: '{{count}}' }] }, { table: 'lines', columns: [{ field: 'line', heading: 'Line' }] }, { picture: 'photo', alt: 'The order' }],
      with: { orderId: 'a', count: 1, lines: [{ line: 'One' }], photo: 'https://pictures.example.test/a.png' }, as: 'html', html: { picturesFrom: ['pictures.example.test'] },
    })
    w.writeFile('site', { name: 'Site', template: page, with: { orderId: 'a', photo: written.output.file }, html: { scripts: true } })
    const data = w.writeFile('data', { name: 'Data', value: { orderId: w.input.orderId, fee: '1.50' }, shape: { orderId: 'text', fee: optional('decimal') }, amounts: 'number', layout: 'compact', as: 'json' })
    const sorted = w.classify('sort', w.input.orderId, {
      ...THEN, after: [data], question: 'Which one is it?',
      classes: { near: { title: 'Near', description: 'The first one.', examples: ['One'] }, far: { title: 'Far', description: 'The second one.' } },
      model: 'small', votes: 3, setRight: { cases: 200, of: 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', points: [{ said: 60, right: 50 }, { said: 95, right: 90 }] },
      budget: { money: money('0.05', 'EUR'), tokens: 10_000 }, retry: { attempts: 2, wait: '1s' }, timeout: '1m', onFailure: 'stop',
    })
    const best = w.rank('best', look.output.lines, {
      ...THEN, after: [sorted], by: 'The shortest one first.', max: 9, model: 'small', atOnce: 2, budget: { money: money('0.05', 'EUR'), tokens: 10_000 }, retry: { attempts: 2, wait: '1s' }, timeout: '1m', onFailure: 'stop',
    })
    const better = w.improve('better', helper, { orderId: 'a' }, {
      ...THEN, after: [best], score: { rule: mayClose, with: ({ output }) => ({ country: output.text }), field: 'who' }, goodFrom: '4.5', atOnce: 2, max: 6, withoutGain: 2,
      budget: { money: money('1.00', 'EUR'), tokens: 200_000 }, timeout: '10m', onFailure: 'stop',
    })
    const shared = w.plan('shared', helper, { orderId: 'a' }, {
      ...THEN, after: [better], goal: 'Look at it.', tools: [oneOrder], atOnce: 2, max: 6, rounds: 2, worker: { model: 'main', maxModelCalls: 5, timeout: '2m', budget: { money: money('0.10', 'EUR'), tokens: 50_000 } },
      approval: { to: LEAD, deadline: '2h', standIn: HEAD, giveUp: '3h', clock: 'working_hours' }, budget: { money: money('1.00', 'EUR'), tokens: 200_000 }, timeout: '10m', onFailure: 'stop',
    })
    const office = w.computer('office', helper, { orderId: 'a' }, {
      ...THEN, after: [shared], goal: 'Look at the page.',
      browser: { connection: 'pages', sites: ['shop.example.test', '*.shop.example.test'], start: `https://shop.example.test/${w.input.orderId}`, signIn: 'person', withoutAsking: ['Search'] },
      files: true, commands: { seconds: 20, memoryMb: 256 }, ask: { to: LEAD, deadline: '2h', standIn: HEAD, giveUp: '3h', clock: 'working_hours' }, budget: { money: money('0.50', 'EUR'), tokens: 50_000 }, timeout: '5m', onFailure: 'stop',
    })
    w.keepInKnowledge('kept', {
      ...THEN, after: [office], connection: 'rules', key: `order-${w.input.orderId}`, name: `Order ${w.input.orderId}`, text: `Order ${w.input.orderId} is here.`, fields: { order: `${w.input.orderId}`, of: ['shop'] },
      readers: [LEAD], hide: ['name', 'email'], then: 'wait', deadline: '3d', onFailure: 'stop',
    })
    w.keepInKnowledge('files', { connection: 'rules', items: every.output, document: (_, index) => ({ key: `file-${index}`, file: written.output.file }), then: 'go_on' })
    w.keepInKnowledge('there', { connection: 'rules', key: `order-${w.input.orderId}`, look: true })
    const out = w.keepInKnowledge('out', { connection: 'rules', key: `order-${w.input.orderId}`, takeOut: true })
    const bench = w.workbench('bench', helper, { orderId: 'a' }, {
      ...THEN, after: [out], goal: 'Repair the file.',
      workbench: { ...BENCH, image: 'node', network: { ...BENCH.network, packages: { npm: ['prettier', '@shop/*'], pypi: ['pandas'], maven: ['org.shop:*'] } } },
      budget: { money: money('0.50', 'EUR'), tokens: 100_000 }, timeout: '10m', onFailure: 'stop',
    })
    const more = w.workflow('more', () => everything, { orderId: 'b' }, { ...THEN, after: [bench], onFailure: 'stop', connections: { finance: 'second' } })
    w.end('closed', { id: 'over', description: 'Last.', after: [more], when: 'true', state: 'done', message: `Closed ${w.input.orderId}.` })
    return { text: think.output.text }
  },
)

// --- The tests -------------------------------------------------------------------------------------------------------------------------------

export const all = testCase('all', {
  title: 'Everything that a test can say',
  description: 'It would not pass.',
  workflow: everything,
  must: false,
  at: '2027-03-28T01:59:00+01:00',
  person: { account: 'mia.member', roles: [LEAD], name: 'Mia Member', email: 'mia.member@example.test' },
  start: { finance: { orders: [] }, desk: { incident: [{ state: 1 }] } },
  input: { orderId: 'a' },
  answers: [
    { step: 'close', by: LEAD, answer: 'none', reason: 'On holiday.', after: '2h' },
    { step: 'ask', value: { choice: 'x' } },
  ],
  events: [{ step: 'news', brings: {}, after: '1h' }],
  faults: [{ connection: 'finance', fault: 'slow', tool: oneOrder, times: 2, delay: '10s' }],
  expect: {
    result: 'closed',
    state: 'overdue',
    systems: [{ read: oneOrder, with: { orderId: 'a' }, expect: 'true', within: '3s' }],
    actions: [{ action: closeOrder, times: 0, with: { orderId: 'a' } }],
    output: [({ output }) => output.text.isNot('')],
    judge: ['Is the text polite?'],
    otherChanges: [{ connection: 'finance', place: 'orders.last_seen', reason: 'The system sets it at each read.' }],
  },
})

// the YAML leaves out the number of the order, which the action needs: the types say so
export const oneAction = testCase('one-action', { title: 'The action alone', action: closeOrder, input: { amount: '1.00' } as never, expect: { state: 'failed', actions: [{ action: closeOrder, times: 0 }] } })
export const oneAgent = testCase('one-agent', { title: 'The agent alone', agent: helper, memory: [{ agent: helper, about: 'o-1', text: 'Pack it in one box.' }], input: { orderId: 'o-1' }, recorded: [
  { read: oneOrder, with: { orderId: 'o-1' }, gave: { status: 'open', lines: ['a lamp', 'a chair'] } },
  { action: closeOrder, with: { orderId: 'o-1' }, after: '2h' },
  { action: openOrder, refused: { code: 'not_found', message: 'There is no such order.' } },
  { function: 'shop.count', gave: 2 },
], expect: { state: 'done' } })
export const oneRule = testCase('one-rule', { title: 'The rule alone', rule: mayClose, madeFrom: { digest: DIGEST, test: DIGEST }, input: { country: 'DE', amount: '9.99', days: 3 }, expect: { output: [({ output }) => output.yes.is(true)] } })

export default agentPackage({
  name: 'everything',
  version: '2.0.0-draft.1',
  title: 'كل شيء · 一切 · Everything 🧰',
  description: 'Every field of the format at least once.\nIt is no sensible process.\n',
  owner: MIA,
  contentRules: {
    data: [{ kinds: ['name', 'birth_date'], places: ['from_outside', 'to_model'], then: 'hide' }, { kinds: ['iban'], then: 'refuse' }, { kinds: ['date', 'link'], places: ['to_model'], then: 'hide' }],
    hiddenAs: { date: 'moved', link: 'person' },
    own: [{ name: 'Price list', words: ['Preisliste 2027', 'price list 2027'], pattern: 'K-[0-9]{6}', places: ['to_system'], then: 'ask', severity: 'critical' }],
    topics: [{ name: 'Legal advice', about: 'Whether somebody has a right, how a lawsuit would end, or what to write to a court.', places: ['input', 'to_system'], then: 'by_severity', severity: 'medium' }],
    harm: [{ kinds: ['threats', 'hate'], level: 'medium', places: ['input'], then: 'note' }],
    ordersWait: true,
    onlyTopics: {
      topics: [{ name: 'Orders', about: 'Orders, what they cost and when they come', examples: ['Where is my order?', 'Wo ist meine Bestellung?'] }, { name: 'Returns', about: 'Sending something back' }],
      sure: 'strict', several: 'refuse', then: 'ask_again', says: { de: 'Ich helfe Ihnen bei Bestellungen und Rückgaben.', any: 'I can help you with orders and returns.' }, away: 'wait',
    },
    sense: { least: '0.9', then: 'say', says: 'I did not understand that.' },
    severity: { then: { low: 'warn', medium: 'ask', high: 'ask', critical: 'refuse' }, of: { iban: 'critical', 'claims-human': 'critical' } },
    judged: {
      sets: { gdpr: ['asks-health-data', 'refuses-rights'], common: ['legal-advice'] },
      own: [{ name: 'Discounts', rule: 'No discount above 10 percent is promised.', against: ['You get 25 percent off.'], fine: ['You get 5 percent off.'], severity: 'high', places: ['to_system'] }],
      places: ['input', 'to_system'], model: 'judge', away: 'go_on', most: { usd: '0.02', seconds: 8 },
    },
  },
  keepFiles: '90d',
  connections: {
    finance: { kind: 'http', title: 'Finance', description: 'Invoices and refunds.', access: 'itself' },
    tools: { kind: 'mcp', access: 'person' },
    warehouse: { kind: 'sql', access: 'person' },
    handbook: { kind: 'sharepoint', access: 'person' },
    desk: { kind: 'servicenow', access: 'itself' },
    own: { kind: 'worker', access: 'itself' },
    papers: { kind: 'documents', access: 'itself' },
    rules: { kind: 'knowledge', base: 'shop-rules', access: 'person' },
    pages: { kind: 'web', sites: ['shop.example.test', '*.shop.example.test'], access: 'itself' },
  },
  models: { main: { description: 'Does the work.', testedWith: 'maker/model-large-1', reserve: 'small' }, small: { testedWith: 'maker/model-small-1' } },
  contents: [everything, countAgain, aboutAPerson, orderBuyer, orderInOrder, byTable, byQuery, byQuestion, bySearch, byOwnDocuments, byKnowledge, byFacts, closingOrders, closingFacts, lookByFunction, lookByTool, byWords, byPerson, byFunction, byTool, policy('all', 'permit (principal == Agent::"helper", action, resource);\n'), all, oneAction, oneAgent, oneRule],
})
