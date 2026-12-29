/** packages/agent-spec/fixtures/v1/parts-offer in TypeScript: an agent plans its own work, and several workers look up the parts side by side. */
import { agent, agentPackage, decimal, integer, list, money, object, optional, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const LEAD = role('sales-lead')
const NUMBER = text({ minLength: 1, maxLength: 40 })
const EUR = decimal({ currency: 'EUR' })
const from = (place: string) => ({ state: 'approved', source: { kind: 'service', ref: 'stock', place }, owner: LEAD, valid: { from: '2026-12-01', until: null } }) as const

const part = object('part', { title: 'Part', key: ['number'], fields: { number: 'text', name: 'text', price: EUR }, ...from('GET /parts/{number}') })
const getPart = read('get-part', {
  title: 'Read a part and its price',
  object: part,
  connection: 'stock',
  call: { method: 'GET', path: '/parts/{number}' },
  input: { number: NUMBER },
  output: { number: 'text', name: 'text', price: EUR },
  ...from('GET /parts/{number}'),
})
const getStock = read('get-stock', {
  title: 'Read how many pieces are there',
  object: part,
  connection: 'stock',
  call: { method: 'GET', path: '/stock/{number}' },
  input: { number: NUMBER },
  output: { number: 'text', pieces: integer({ minimum: 0 }), more_in_days: optional(integer({ minimum: 0, description: 'When more pieces come.' })) },
  ...from('GET /stock/{number}'),
})

const offerWriter = agent('offer-writer', {
  title: 'Offer writer',
  description: 'Finds the parts of a request with their prices and their stock, and writes the lines of the offer.',
  role: 'You work in the sales team of a wholesaler for tools and small parts. You are exact, and you never guess a price.',
  instructions: `Each line of the offer is one part of the request: its number, how many pieces, the price of one piece, and in how many days it can be sent.
Read the price with read:get-part and the stock with read:get-stock. When enough pieces are there, it is sent in 1 day.
When a part cannot be found, leave it out of the lines and say so in the note.
`,
  model: 'main',
  mode: 'read',
  tools: [getPart, getStock],
  input: { request: text({ title: 'What the customer asks for', maxLength: 20_000 }) },
  output: {
    lines: list({ number: 'text', pieces: integer({ minimum: 1 }), price: EUR, days: integer({ minimum: 1 }) }, { maxItems: 200 }),
    note: optional(text({ title: 'What the customer has to know', maxLength: 2000 })),
  },
  budget: { money: money('0.50', 'EUR') },
  maxModelCalls: 12,
})

const offer = workflow('offer', {
  title: 'Work out an offer',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.number, keep: '30d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-shop', kind: 'api' }],
  input: { number: text({ title: 'Number of the request', minLength: 1, maxLength: 40 }), request: text({ title: 'What the customer asks for', minLength: 1, maxLength: 20_000 }) },
  deadline: '2d',
}, (w) => {
  const work = w.plan('work-out', offerWriter, { request: w.input.request }, {
    title: 'Work out the offer',
    goal: 'Work out one offer with a line for each part of the request. Give a worker about five parts at once.',
    // the workers may only read, whatever a plan says
    tools: [getPart, getStock],
    atOnce: 8,
    max: 40,
    rounds: 3,
    worker: { model: 'small', maxModelCalls: 8, timeout: '3m', budget: { money: money('0.10', 'EUR') } },
    approval: { to: LEAD, deadline: '4h', standIn: role('sales-head') },
    budget: { money: money('2.00', 'EUR') },
    timeout: '30m',
  })
  // a program adds up, no model
  const sum = w.data('sum', (data) => {
    const lines = data.each('lines', work.output.result.lines, (line) => ({ total: line.pieces.times(line.price) }))
    return { lines, total: lines.sum('total') }
  }, { title: 'Add it up' })
  w.choose('whole', {
    title: 'Is something missing?',
    branches: {
      'part-of-it': {
        title: 'Something is missing',
        when: work.output.complete.not(),
        steps: (b) => {
          b.ask('look', {
            title: 'Look at what is missing',
            to: LEAD,
            question: `The offer for ${w.input.number} is not complete. The step "Work out the offer" says what is missing. Please look at it before it goes out.`,
            form: [{ id: 'note', label: 'What did you do about it?', kind: 'text', required: true }],
            deadline: '8h',
          })
        },
      },
    },
    otherwise: () => {},
  })
  w.end('ready', { title: 'The offer is ready' })
  return { lines: sum.output.lines, total: sum.output.total, complete: work.output.complete }
})

const sales = policy('sales', `// The agent and its workers read parts and stock. They change nothing.
permit (
  principal == Agent::"offer-writer",
  action in [Action::"get-part", Action::"get-stock"],
  resource
);
`)

const threeParts = testCase('three-parts', {
  title: 'An offer for three parts, one of them after five days',
  workflow: offer,
  start: {
    stock: {
      parts: [{ number: 'P-1', name: 'Screw M8x40', price: '0.12' }, { number: 'P-2', name: 'Washer M8', price: '0.03' }, { number: 'P-3', name: 'Drill 8 mm', price: '4.50' }],
      stock: [{ number: 'P-1', pieces: 5000 }, { number: 'P-2', pieces: 100, more_in_days: 5 }, { number: 'P-3', pieces: 12 }],
    },
  },
  input: { number: 'R-1', request: 'We need 200 pieces of P-1, 200 pieces of P-2 and 2 pieces of P-3.' },
  answers: [{ step: 'work-out', by: LEAD, value: { answer: 'start' } }],
  expect: { result: 'ready', output: [({ output }) => output.complete, ({ output }) => output.total.is(39)] },
})

export default agentPackage({
  name: 'parts-offer',
  version: '1.0.0',
  title: 'Work out an offer for many parts',
  description: 'A customer asks for the prices of many parts at once. One agent plans the work, several workers look up the parts side by side, and the results become one offer.',
  owner: LEAD,
  models: {
    main: { description: 'Plans the work and puts the offer together.' },
    small: { description: 'Looks up a few parts. Many of them work side by side.' },
  },
  connections: { stock: { kind: 'http', title: 'The system of the warehouse, with parts, prices and stock', access: 'itself' } },
  contents: [offer, sales, threeParts],
})
