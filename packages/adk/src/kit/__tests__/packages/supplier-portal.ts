/** packages/agent-spec/fixtures/v1/supplier-portal in TypeScript: an agent works in the portal of a supplier, on a computer of its own. */
import { agent, agentPackage, decimal, fields, integer, list, money, optional, role, testCase, text, workflow } from '@nexgile/adk'

const PURCHASING = role('purchasing')
const PRICES = 'https://portal.example.test/prices'
const order = optional(fields({ article: text({ title: 'Number of the article', maxLength: 40 }), pieces: integer({ title: 'Pieces', minimum: 1, maximum: 10_000 }) }, { title: 'What to order' }))

const buyer = agent('buyer', {
  title: 'Buyer',
  description: 'Works in the portal of a supplier. It reads prices and orders what somebody asked for.',
  role: 'You work in the purchasing team. You are exact, and you never guess a price.',
  instructions: `The price list of the portal has several pages. Read every page to the last one, and take each article once, with its number and its price in euros.
Write the list into the file "prices.csv", with the columns "article" and "price", when you have all of them.
Order only when the input says what to order: open the page for orders, fill in the article and the number of pieces, and order once.
Give the number of the order as the page shows it. When something does not work, say so in the note, and do not try the order a second time.
`,
  model: 'main',
  mode: 'act',
  tools: [],
  input: { order },
  output: {
    prices: list({ article: text({ maxLength: 40 }), price: decimal({ currency: 'EUR' }) }, { maxItems: 1000 }),
    order: optional(text({ title: 'Number of the order', maxLength: 80 })),
    note: optional(text({ title: 'What somebody has to know', maxLength: 2000 })),
  },
  budget: { money: money('1.00', 'USD') },
  maxModelCalls: 60,
})

const prices = workflow('prices', {
  title: 'Fetch the prices of a supplier',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.number, keep: '30d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-shop', kind: 'api' }],
  input: { number: text({ title: 'Number of the case', minLength: 1, maxLength: 60 }), order },
  deadline: '2d',
}, (w) => {
  const fetched = w.computer('fetch', buyer, { order: w.input.order }, {
    title: 'Fetch prices from the portal',
    goal: 'Fetch the price of every article from the price list and write them into prices.csv. Then order what the input asks for, if it does.',
    // the search of the portal is a form, and it changes nothing
    browser: { connection: 'portal', sites: ['portal.example.test'], start: PRICES, signIn: 'vault', withoutAsking: ['Search'] },
    files: true,
    commands: { seconds: 30 },
    ask: { to: PURCHASING, deadline: '4h', standIn: role('purchasing-head') },
    budget: { money: money('1.00', 'USD') },
    timeout: '15m',
  })
  w.end('ready', { title: 'The prices are here' })
  return { prices: fetched.output.result.prices, files: fetched.output.files, order: fetched.output.result.order }
})

const twoPages = testCase('two-pages', {
  title: 'The prices of two pages, each of them once',
  workflow: prices,
  at: '2027-02-01T09:00:00Z',
  start: {
    portal: [
      {
        address: PRICES, title: 'Prices, page 1 of 2',
        text: `# Prices

NW-1001 Screw M8x40, box of 100: EUR 12.40

NW-1002 Washer M8, box of 200: EUR 6.10

[Next page](${PRICES}?page=2)
`,
      },
      {
        address: `${PRICES}?page=2`, title: 'Prices, page 2 of 2',
        text: `# Prices

NW-1003 Drill 8 mm: EUR 4.50

This is the last page.
`,
      },
    ],
  },
  input: { number: 'P-1' },
  expect: { result: 'ready', output: [({ output }) => output.prices.length().is(3), ({ output }) => output.files.length().is(1)] },
})

export default agentPackage({
  name: 'supplier-portal',
  version: '1.0.0',
  title: 'Prices from the portal of a supplier',
  description: 'Fetches all prices from the portal of a supplier, writes them into a list, and orders an article when somebody asked for it. A person sees each order before it is sent.',
  owner: PURCHASING,
  connections: { portal: { kind: 'web', sites: ['portal.example.test'], title: 'The portal of the supplier', access: 'itself' } },
  models: { main: { description: 'Reads the pages of the portal and decides what to press next.' } },
  contents: [prices, twoPages],
})
