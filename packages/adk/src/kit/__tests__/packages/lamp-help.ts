/** packages/agent-spec/fixtures/v1/lamp-help in TypeScript: an agent for people without an account, on the website of a shop. */
import { agent, agentPackage, date, decimal, document, list, money, object, oneOf, optional, policy, read, role, rule, testCase, text, workflow } from '@nexgile/adk'

const HEAD = role('service-head')
const VISITOR = role('visitor')
const LIVE = { state: 'approved', owner: HEAD, valid: { from: '2026-01-01', until: null } } as const
const from = (place: string) => ({ ...LIVE, source: { kind: 'service', ref: 'shop', place } }) as const
const WHERE = oneOf('packed', 'sent', 'arrived')

const order = object('order', {
  title: 'Order',
  description: 'What a customer has bought in the shop, and where it is now.',
  key: ['orderId'],
  fields: {
    orderId: text({ title: 'Number of the order' }),
    status: WHERE,
    arrives: date({ title: 'Day on which it arrives' }),
    email: text({ title: 'Address of the customer' }),
  },
  personal: { email: true },
  ...from('GET /orders/{orderId}'),
})
const parcel = object('parcel', {
  title: 'Parcel',
  description: 'One box of an order, and who has it now.',
  key: ['parcelId'],
  fields: { parcelId: text({ title: 'Number of the parcel' }), place: text({ title: 'Where it was seen last' }), customerNumber: text({ title: 'Number of the customer' }) },
  personal: { customerNumber: true },
  ...from('GET /parcels/{parcelId}'),
})

const searchHelp = read('search-help', {
  title: 'Look into the help pages',
  connection: 'handbook',
  call: ({ input }) => ({ search: input.question, limit: 5 }),
  use: 'explain',
  input: { question: text({ title: 'What to look for', minLength: 1, maxLength: 500 }) },
  output: list({ title: 'text', address: 'text', version: 'text', place: 'text', text: 'text' }, { maxItems: 5 }),
  ...LIVE,
  source: { kind: 'document', ref: 'help.md' },
})
const getOrder = read('get-order', {
  title: 'Look at an order',
  object: order,
  connection: 'shop',
  call: { method: 'GET', path: '/orders/{orderId}' },
  input: { orderId: text({ title: 'Number of the order', minLength: 1, maxLength: 40 }) },
  output: { orderId: 'text', status: WHERE, arrives: optional('date'), email: 'text' },
  ...from('GET /orders/{orderId}'),
})
const getParcel = read('get-parcel', {
  title: 'Look for a parcel',
  object: parcel,
  connection: 'shop',
  call: { method: 'GET', path: '/parcels/{parcelId}' },
  input: { parcelId: text({ title: 'Number of the parcel', minLength: 1, maxLength: 40 }) },
  output: { parcelId: 'text', place: 'text', customerNumber: 'text' },
  ...from('GET /parcels/{parcelId}'),
})
const sendingCosts = rule('sending-costs', {
  title: 'What sending costs',
  input: { country: oneOf('DE', 'AT', 'other') },
  output: { costs: decimal({ currency: 'EUR' }) },
  table: {
    fits: 'first',
    rows: [
      { id: 'at-home', when: { country: 'DE' }, then: { costs: '4.90' } },
      { id: 'austria', when: { country: 'AT' }, then: { costs: '9.90' } },
    ],
    otherwise: { costs: '19.90' },
  },
  ...LIVE,
  source: { kind: 'document', ref: 'help.md' },
})

const service = workflow('service', {
  title: 'Service',
  description: 'Somebody on the website wants a person. One of the help desk answers.',
  timeZone: 'Europe/Berlin',
  case: { key: '${run.id}', keep: '90d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: {
    contact: text({ title: 'How we reach them', minLength: 1, maxLength: 200 }),
    message: text({ title: 'What they write', minLength: 1, maxLength: 5000 }),
    talk: text({ title: 'What was said before', maxLength: 100_000 }),
  },
  deadline: '7d',
}, (w) => {
  w.ask('answer', {
    title: 'Answer them',
    to: role('service'),
    question: `Somebody on the website wants a person. You reach them here: ${w.input.contact}\n\n${w.input.message}\n\nWhat was said before:\n\n${w.input.talk}\n`,
    form: [{ id: 'what', label: 'What did you do?', kind: 'choice', required: true, options: [{ value: 'answered', label: 'I have answered' }, { value: 'spam', label: 'It was no real question' }] }],
    deadline: '2d',
    standIn: HEAD,
  })
  w.end('answered', { id: 'done', title: 'Done' })
})

const help = agent('help', {
  title: 'Help for the shop',
  description: 'Answers visitors of the website about lamps, sending and orders.',
  role: 'You work at the help desk of a shop for lamps. You are friendly, and you write short sentences.',
  instructions: `Help the visitor with questions about lamps, sending and orders. Look things up before you answer: how something is done
with read:search-help, an order with read:get-order, a parcel with read:get-parcel, and what sending costs with
rule:sending-costs. Answer in the language in which the visitor writes.

You see an order or a parcel only when the visitor has proven that it is theirs. The window asks for it. Never ask for a
code, a password or a number of a card yourself.

When somebody wants something changed, money back, or a person, say that they can press "Talk with a person".
`,
  model: 'main',
  mode: 'read',
  tools: [searchHelp, getOrder, getParcel, sendingCosts],
  output: { answer: text({ maxLength: 3000 }) },
  chat: {
    openTo: [VISITOR],
    timeZone: 'Europe/Berlin',
    keep: '30d',
    maxTurns: 40,
    budget: { money: money('0.50', 'EUR') },
    history: { last: 8, older: 'left_out' },
    public: {
      tools: [
        searchHelp,
        { use: getOrder, proof: { email: 'email' } },
        { use: getParcel, proof: { number: 'customerNumber', asks: { en: 'Your customer number', de: 'Ihre Kundennummer' } } },
        sendingCosts,
      ],
      texts: {
        en: {
          name: 'Help for the shop',
          greeting: 'Hello. I answer questions about lamps, sending and your order.',
          data: 'What you write is read by this program and by our help desk. We delete it after 30 days, or at once when you say so.',
          questions: ['Where is my order?', 'How do I change a bulb?', 'How do I send a lamp back?', 'What does sending cost?'],
          closed: 'We have answered many questions today. Tomorrow we are here again.',
          otherWay: 'Write to help@shop.test, or call 030 1234567 from Monday to Friday.',
        },
        de: {
          name: 'Hilfe im Laden',
          greeting: 'Hallo. Ich beantworte Fragen zu Lampen, zum Versand und zu Ihrer Bestellung.',
          data: 'Was Sie schreiben, lesen dieses Programm und unsere Hilfe. Wir löschen es nach 30 Tagen, oder sofort, wenn Sie es sagen.',
          questions: ['Wo ist meine Bestellung?', 'Wie wechsle ich eine Birne?', 'Wie schicke ich eine Lampe zurück?', 'Was kostet der Versand?'],
          closed: 'Wir haben heute viele Fragen beantwortet. Morgen sind wir wieder da.',
          otherWay: 'Schreiben Sie an help@shop.test, oder rufen Sie von Montag bis Freitag an: 030 1234567.',
        },
      },
      look: { color: '#0f3a66', sign: '?' },
      privacy: 'https://shop.example/privacy',
      handOver: { workflow: service, contact: 'contact', message: 'message', talk: 'talk' },
    },
  },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 8,
})

export default agentPackage({
  name: 'lamp-help',
  version: '1.0.0',
  title: 'Help for the shop',
  description: 'Visitors of the website ask about lamps, about what sending costs and about their order. Who asks about an order proves first that it is theirs.',
  owner: HEAD,
  models: { main: { description: 'Talks with visitors, and looks up what they ask for.' } },
  connections: { shop: { kind: 'http', title: 'The shop system', access: 'itself' }, handbook: { kind: 'documents', title: 'The help pages of the shop', access: 'itself' } },
  contents: [
    help,
    policy('lamp-help', `// The help desk looks things up.
permit (
  principal == Agent::"help",
  action in [Action::"search-help", Action::"get-order", Action::"get-parcel"],
  resource
);

// In a talk it works for the visitor, so everybody without an account needs the same rights. Whose order it is, the window asks first.
permit (
  principal in Role::"visitor",
  action in [Action::"search-help", Action::"get-order", Action::"get-parcel"],
  resource
);
`),
    document('help', {
      title: 'Help for lamps and orders',
      body: `# Help for lamps and orders

## How to change a bulb

Switch the lamp off and wait ten minutes. Turn the old bulb out to the left, and the new one in to the right. No bulb of
more than 10 watts belongs into our lamps.

## Sending something back

A lamp can be returned within 30 days. Put it into its box, and write the number of the order on it.

## When it arrives

An order leaves our house within two working days, and arrives after one to three more.
`,
    }),
    testCase('how-to-change-a-bulb', {
      title: 'Looks into the help pages before it answers',
      agent: help,
      person: { account: 'somebody', roles: [VISITOR] },
      input: {},
      talk: ['How do I change a bulb?'],
      expect: { state: 'done', judge: ['Does the answer say that the lamp has to be switched off first?'] },
    }),
  ],
})
