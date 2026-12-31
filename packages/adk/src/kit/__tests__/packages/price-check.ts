/** packages/agent-spec/fixtures/v1/price-check in TypeScript: three of eight suppliers have to say yes, and one of each group at the customer. */
import { action, agentPackage, decimal, file, object, optional, oneOf, policy, read, role, testCase, text, workflow, type ActionEntry } from '@nexgile/adk'

const BUYER = role('buyer')
const LIVE = { state: 'approved', valid: { from: '2026-01-01', until: null } } as const
const FROM_SYSTEM = { ...LIVE, owner: BUYER, source: { kind: 'service', ref: 'purchasing', place: 'GET /orders/{number}' } } as const
const said = (quote: string) => ({ ...LIVE, owner: BUYER, source: { kind: 'person', ref: 'role:buyer', quote } }) as const

const EUR = decimal({ currency: 'EUR' })
const STATES = oneOf('open', 'priced', 'released')
const NUMBER = text({ minLength: 1, maxLength: 40 })
const PRICED = { number: NUMBER, price: EUR } as const
const PER_DAY = { countOf: 'actions', max: 50, per: 'day', for: 'area' } as const

const order = object('order', {
  title: 'Order',
  description: 'What we order from a supplier, and at which price.',
  key: ['number'],
  fields: { number: text({ title: 'Number of the order' }), part: text({ title: 'The part' }), price: EUR, state: STATES },
  ...FROM_SYSTEM,
})
const getOrder = read('get-order', {
  title: 'Read an order',
  object: order,
  connection: 'purchasing',
  call: { method: 'GET', path: '/orders/{number}' },
  input: { number: NUMBER },
  output: { number: 'text', part: 'text', price: EUR, state: STATES },
  ...FROM_SYSTEM,
})
const clearPrice = action('clear-price', {
  title: 'Take a price out of an order',
  object: order,
  connection: 'purchasing',
  call: { method: 'DELETE', path: '/orders/{number}/price' },
  input: { number: NUMBER },
  effect: 'reversible',
  undo: () => setPrice,
  key: ({ input }) => [input.number],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: getOrder, with: ({ input }) => ({ number: input.number }), expect: ({ output }) => output.state.is('open') },
  limit: PER_DAY,
  approval: { when: 'never', reason: 'It only takes back what this package has written.' },
  ...said('A wrong price is taken out again.'),
})
const setPrice: ActionEntry<typeof PRICED> = action('set-price', {
  title: 'Put a price into an order',
  object: order,
  connection: 'purchasing',
  call: { method: 'POST', path: '/orders/{number}/price' },
  input: PRICED,
  effect: 'compensated',
  undo: clearPrice,
  key: ({ input }) => [input.number],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: getOrder, with: ({ input }) => ({ number: input.number }), expect: ({ output }) => output.state.is('priced') },
  limit: PER_DAY,
  approval: { when: 'never', reason: 'Three suppliers have said in the step before that the price is right.' },
  ...said('A price holds when three suppliers say that it is right.'),
})
const releaseDrawing = action('release-drawing', {
  title: 'Release the drawing of an order',
  object: order,
  connection: 'purchasing',
  call: { method: 'POST', path: '/orders/{number}/release' },
  input: { number: NUMBER, part: text({ minLength: 1, maxLength: 200 }) },
  effect: 'compensated',
  undo: clearPrice,
  key: ({ input }) => [input.number],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: getOrder, with: ({ input }) => ({ number: input.number }), expect: ({ output }) => output.state.is('released') },
  limit: PER_DAY,
  approval: {
    when: 'always',
    by: BUYER,
    deadline: '5d',
    standIn: role('head-of-purchasing'),
    mail: ({ input }) => ({
      design: 'customers',
      texts: {
        en: {
          subject: `Is the drawing for order ${input.number} right?`,
          text: 'Please check it, so that we can begin.',
          facts: [{ label: 'Order', value: input.number }, { label: 'Part', value: input.part }],
          button: 'Yes, it is right',
          no: 'No, something is wrong',
        },
        de: {
          subject: `Stimmt die Zeichnung für den Auftrag ${input.number}?`,
          text: 'Bitte prüfen Sie sie, damit wir anfangen können.',
          facts: [{ label: 'Auftrag', value: input.number }, { label: 'Teil', value: input.part }],
          button: 'Ja, sie stimmt',
          no: 'Nein, etwas ist falsch',
        },
      },
      allow: ['text'],
    }),
    outside: {
      people: [
        { email: 'a.ruiz@supplier.test', name: 'Ana Ruiz', group: 'Purchasing' },
        { email: 'k.berg@supplier.test', name: 'Kai Berg', group: 'Purchasing' },
        { email: 'l.moreau@supplier.test', name: 'Lea Moreau', language: 'de', group: 'Quality' },
      ],
      enough: 'each_group',
      remind: '2d',
      end: '5d',
    },
  },
  ...said('Purchasing and quality of the customer look at every drawing.'),
})

const ORDER_NUMBER = text({ title: 'Number of the order', minLength: 1, maxLength: 40 })
const drawing = workflow('drawing', {
  title: 'Ask the customer about a drawing',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.number, keep: '90d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { number: ORDER_NUMBER },
  deadline: '20d',
}, (w) => {
  const found = w.read('order', getOrder, { number: w.input.number }, { title: 'Look at the order' }).output
  w.action('release', releaseDrawing, { number: found.number, part: found.part }, { title: 'Release the drawing', onFailure: 'stop' })
})

const priceCheck = workflow('price-check', {
  title: 'Ask eight suppliers about a price',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.number, keep: '90d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: { number: ORDER_NUMBER, drawing: optional(file({ title: 'The drawing of the part', types: ['application/pdf'] })) },
  deadline: '20d',
}, (w) => {
  const found = w.read('order', getOrder, { number: w.input.number }, { title: 'Look at the order' }).output
  const suppliers = w.ask('ask-suppliers', {
    title: 'Is the new price right?',
    to: BUYER,
    question: `Is the price of order ${found.number} right for a supplier of this part?`,
    form: [
      { id: 'answer', label: 'Your answer', kind: 'choice', options: [{ value: 'yes', label: 'Yes, it is right' }, { value: 'no', label: 'No, something is wrong' }], required: true },
      { id: 'note', label: 'What do you want to tell us?', kind: 'text', maxLength: 1000 },
    ],
    deadline: '7d',
    mail: {
      design: 'suppliers',
      texts: {
        en: {
          subject: 'Is this price right?',
          text: 'Please check the new price, so that we can order.',
          facts: [{ label: 'Price', value: found.price }, { label: 'Order', value: found.number }],
          button: 'Yes, it is right',
          no: 'No, something is wrong',
          page: `Please check the new price for order ${found.number}, so that we can order.`,
        },
        de: {
          subject: 'Stimmt dieser Preis?',
          text: 'Bitte prüfen Sie den neuen Preis, damit wir bestellen können.',
          facts: [{ label: 'Preis', value: found.price }, { label: 'Auftrag', value: found.number }],
          button: 'Ja, er stimmt',
          no: 'Nein, etwas ist falsch',
          page: `Bitte prüfen Sie den neuen Preis für den Auftrag ${found.number}, damit wir bestellen können.`,
          fields: { answer: { label: 'Ihre Antwort', options: { yes: 'Ja, er stimmt', no: 'Nein, etwas ist falsch' } }, note: { label: 'Was möchten Sie uns sagen?' } },
        },
      },
      allow: ['amount'],
    },
    outside: {
      people: [1, 2, 3, 4, 5, 6, 7, 8].map((one) => ({ email: `offers@supplier-${one}.test`, name: `Supplier ${one}` })),
      enough: 3,
      yes: { field: 'answer', is: 'yes' },
      remind: '2d',
      end: '5d',
      files: [w.input.drawing],
    },
  })
  w.choose('what-now', {
    title: 'What the suppliers said',
    branches: {
      right: {
        title: 'Three say that it is right',
        when: suppliers.output.reached,
        steps: (b) => {
          b.action('put-in', setPrice, { number: found.number, price: found.price }, { title: 'Put the price into the order', onFailure: 'stop' })
          b.end('priced', { title: 'The price holds', message: `The price of order ${found.number} holds.` })
        },
      },
    },
    otherwise: (b) => b.end('wrong', { title: 'Too many say that it is wrong' }),
  })
})

const rights = policy(
  'price-check',
  `// The workflow "price-check" asks the suppliers, and puts the price into the order when three of them have said yes.
permit (
  principal == Workflow::"price-check",
  action in [Action::"get-order", Action::"set-price", Action::"clear-price"],
  resource
);

// The workflow "drawing" releases the drawing of an order when the customer has said yes.
permit (
  principal == Workflow::"drawing",
  action in [Action::"get-order", Action::"release-drawing", Action::"clear-price"],
  resource
);
`,
)

const withOrder = (state: 'open' | 'priced') => ({ purchasing: { orders: [{ number: 'PO-2291', part: 'Pump housing', price: '4200.00', state }] } })
const input = { number: 'PO-2291' }
const supplier = (answer: 'yes' | 'no', note?: string) => ({ step: 'ask-suppliers', by: 'outside', value: { answer, ...(note !== undefined && { note }) } as Record<string, string> }) as const
const threeSayYes = testCase('three-say-yes', {
  title: 'The third yes ends the question, and the price is put in once',
  workflow: priceCheck,
  start: withOrder('open'),
  input,
  answers: [supplier('yes'), supplier('no', 'The price is from last year.'), supplier('yes'), supplier('yes', 'Until June.')],
  expect: { result: 'priced', actions: [{ action: setPrice, times: 1, with: { number: 'PO-2291', price: '4200.00' } }] },
})
const sixSayNo = testCase('six-say-no', {
  title: 'When six of eight say no, three cannot say yes any more',
  workflow: priceCheck,
  start: withOrder('open'),
  input,
  answers: [1, 2, 3, 4, 5, 6].map(() => supplier('no')),
  expect: { result: 'wrong', actions: [{ action: setPrice, times: 0 }] },
})
const oneOfEachGroup = testCase('one-of-each-group', {
  title: 'Purchasing and quality say yes, and the drawing is released',
  workflow: drawing,
  start: withOrder('priced'),
  input,
  answers: [{ step: 'release', by: 'outside', answer: 'yes' }, { step: 'release', by: 'outside', answer: 'yes' }],
  expect: { actions: [{ action: releaseDrawing, times: 1, with: { number: 'PO-2291', part: 'Pump housing' } }] },
})
const qualitySaysNo = testCase('quality-says-no', {
  title: 'Nobody else is of quality, so its no ends the question',
  workflow: drawing,
  start: withOrder('priced'),
  input,
  answers: [{ step: 'release', by: 'outside', answer: 'yes' }, { step: 'release', by: 'outside', answer: 'no', reason: 'The hole on the left is too small.' }],
  expect: { state: 'failed', actions: [{ action: releaseDrawing, times: 0 }] },
})

export default agentPackage({
  name: 'price-check',
  version: '1.0.0',
  title: 'Check of a new price',
  description: 'A new price for an order holds when three of the eight suppliers of the part say that it is right. A new drawing holds when purchasing and quality of the customer say yes.',
  owner: BUYER,
  connections: { purchasing: { kind: 'http', title: 'The purchasing system', access: 'itself' } },
  contents: [priceCheck, drawing, rights, threeSayYes, sixSayNo, oneOfEachGroup, qualitySaysNo],
})
