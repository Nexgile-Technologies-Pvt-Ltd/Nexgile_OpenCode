/** packages/agent-spec/fixtures/v1/product-pages in TypeScript: files for a shop and for programs, as HTML, JSON and XML (BLD-5). */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { agent, agentPackage, boolean, date, decimal, file, integer, isMissing, kept, list, money, oneOf, optional, role, template, testCase, text, workflow, type TextExpr } from '@nexgile/adk'

const TEMPLATES = join(import.meta.dir, '../../../../../agent-spec/fixtures/v1/product-pages/templates')
const HEAD = role('shop-lead')

/** A page of HTML is a file like every other template, and one of XML can stand in the code too. */
const productPage = template('product.html', readFileSync(join(TEMPLATES, 'product.html')))
const feed = template('feed.xml', readFileSync(join(TEMPLATES, 'feed.xml'), 'utf8'))

const picture = (title: string) => file({ title, types: ['image/png', 'image/jpeg'] })
const sizes = { size: 'text', pieces: 'integer' } as const

export const writer = agent('shop-writer', {
  description: 'Writes what stands on the page of a product, and nothing that the data do not say.',
  role: 'You write for a shop. You are clear and friendly, and you never promise what the data do not say.',
  instructions: `Write two or three short paragraphs about the product for its page in the shop. Use only what the input says about it.
Do not write its price or its sizes: a program puts them on the page.
`,
  model: 'main',
  mode: 'read',
  tools: [],
  input: { name: text({ title: 'Name' }), facts: text({ title: 'What is known about it' }) },
  output: { story: text({ title: 'Text for the page', minLength: 1, maxLength: 4000 }) },
  budget: { money: money('0.10', 'EUR') },
  maxModelCalls: 4,
})

const priceNow = kept('price', {
  description: 'The price that stands on the page. The shop lead can change it until the page is right.',
  holds: decimal(), begin: '0.00', key: '${run.caseId}', keep: '7d',
})

export const publishProduct = workflow('publish-product', {
  title: 'Page of a product',
  description: 'An agent writes the text, and the shop lead looks at the page before it goes on. Programs make the page, the data for the shop, the lines for the store and the feed for a price comparison.',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.sku, keep: '365d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-the-shop', kind: 'api' }],
  input: {
    sku: text({ title: 'Number of the article', minLength: 1, maxLength: 40 }),
    name: text({ title: 'Name', minLength: 1, maxLength: 200 }),
    facts: text({ title: 'What is known about it', maxLength: 4000 }),
    price: decimal({ title: 'Price', currency: 'EUR' }),
    before: optional(decimal({ title: 'Price before', currency: 'EUR' })),
    new: boolean({ title: 'It is new' }),
    front: picture('Picture from the front'),
    side: picture('Picture from the side'),
    sole: picture('Picture of the sole'),
    sizes: list({ size: text({ title: 'Size', maxLength: 20 }), pieces: integer({ title: 'Pieces in the store', minimum: 0 }) }, { title: 'Sizes', maxItems: 100 }),
  },
  kept: [priceNow],
  deadline: '7d',
}, (w) => {
  const { sku, name, facts, before, front, side, sole } = w.input
  const written = w.agent('text', writer, { name, facts }, { title: 'Write about the product' })
  w.remember('first-price', priceNow, { set: w.input.price, title: 'Begin with the price that came' })
  const right = w.repeat('until-it-is-right', { title: 'Make the page until it is right', max: 5 }, (b) => {
    const now = b.remember('price', priceNow, { look: true, title: 'Which price counts now?' }).output.value
    const { file: page, version } = b.writeFile('page', {
      title: 'Make the page',
      description: 'The pictures stand in the file, so it can be opened anywhere. With another price it is the next version of the same file.',
      name, template: productPage, language: 'en',
      with: { sku, name, price: now, before, new: w.input.new, front, side, sole, sizes: w.input.sizes, story: written.output.story },
    }).output
    const look = b.ask('look', {
      title: 'Is the page right?',
      to: HEAD,
      question: `Version ${version} of the page for ${name} says ${now} euros. Is it right? The page is ${page}.`,
      form: [
        { id: 'answer', label: 'Is it right?', kind: 'choice', required: true, options: [{ value: 'right', label: 'Yes, it can go to the shop' }, { value: 'price', label: 'No, it needs another price' }] },
        { id: 'price', label: 'The other price in euros', kind: 'number', min: '0.01' },
      ],
      deadline: '2d',
    })
    b.remember('new-price', priceNow, { set: look.output.price, title: 'Take the other price', when: look.output.price.isMissing().not() })
    return { until: look.output.answer.is('right'), output: { page, version, price: now } }
  })
  const { page, version, price } = right.output
  const data = w.writeFile('data', {
    title: 'Write the same for the shop', description: 'The shop takes the names in this order, and refuses a file with others.',
    name: sku,
    value: { sku, name, price: { amount: price, currency: 'EUR' }, text: written.output.story, sizes: w.input.sizes },
    shape: {
      sku: text({ minLength: 1 }), name: text({ minLength: 1 }),
      price: { amount: decimal({ minimum: '0.01', currencyField: 'currency' }), currency: oneOf('EUR') },
      text: 'text', sizes: list(sizes),
    },
  })
  const lines = w.writeFile('lines', { title: 'Write a line for each size', name: `${sku}-sizes`, value: w.input.sizes, shape: list(sizes), as: 'jsonl' })
  const xml = w.writeFile('feed', { title: 'Write the feed', name: sku, template: feed, with: { sku, name, price, before, sizes: w.input.sizes } })
  return { page, version, data: data.output.file, lines: lines.output.file, feed: xml.output.file }
})

const CURRENCY = text({ title: 'Currency', oneOf: ['EUR', 'GBP', 'USD'] })
const MONTH = date({ title: 'First day of the month' })
const SALES = text({ title: 'What was sold', maxLength: 100_000 })

export const bookkeeper = agent('bookkeeper', {
  title: 'Bookkeeper of the shop',
  description: 'Reads the sales of a month as somebody has typed them, and writes them as a file for the books.',
  role: 'You keep the books of a shop. You are exact, and you never guess a number.',
  instructions: `The input holds the sales of a month, as the shop has written them down. Write them with the tool write-turnover: one entry
for each article, with the pieces and the total of all its lines. When the tool says that something does not fit, correct
that place and write the file again. When a number is missing or cannot be read, name the article under "open" and leave it
out of the file.
`,
  model: 'main',
  mode: 'read',
  tools: [],
  writeFiles: {
    data: ({ input }) => [{
      id: 'turnover',
      name: `turnover-${input.month}`,
      description: 'The turnover of a month for the books, with one entry for each article.',
      shape: {
        month: MONTH,
        currency: CURRENCY,
        articles: list({
          sku: text({ title: 'Number of the article', minLength: 1, maxLength: 40 }),
          pieces: integer({ title: 'Pieces', minimum: 0 }),
          total: decimal({ title: 'Total', currencyField: 'currency' }),
          currency: CURRENCY,
        }, { title: 'Articles', maxItems: 5000 }),
      },
      with: { month: input.month, currency: 'EUR' },
      amounts: 'number',
    }],
  },
  input: { month: MONTH, sales: SALES },
  output: { open: list(text({ maxLength: 300 }), { title: 'What is open', maxItems: 100 }) },
  budget: { money: money('0.30', 'EUR') },
  maxModelCalls: 12,
  maxToolCalls: 10,
})

export const turnover = workflow('turnover', {
  title: 'Turnover of a month',
  description: 'An agent writes the file for the books. The shop lead gets a page that says what is open.',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.month, keep: '365d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: {
    month: MONTH,
    sales: SALES,
    chart: picture('Picture of the turnover'),
    days: list({ day: date({ title: 'Day' }), sales: integer({ title: 'Sales' }) }, { title: 'Days with the most sales', maxItems: 31 }),
  },
  deadline: '1d',
}, (w) => {
  const { month, sales, chart, days } = w.input
  const books = w.agent('books', bookkeeper, { month, sales }, { title: 'Write the turnover for the books' })
  const count = w.data('count', (data) => ({ open: data.result('open', books.output.open.length(), 'integer'), has_open: data.result('has_open', books.output.open.length().above(0), 'boolean') }), { title: 'Count what is open' })
  const report = w.writeFile('report', {
    title: 'Write the page for the shop lead',
    name: `Turnover ${month}`,
    blocks: [
      { heading: 'Turnover of {{month}}' },
      { text: `The file for the books is written. {{#has_open}}Somebody has to look at **what is open**.{{/has_open}}

{{#open}}
- {{.}}
{{/open}}
` },
      { figures: [{ label: 'Articles that are open', value: '{{count}}' }, { label: 'Month', value: '{{month}}' }] },
      { heading: 'Days with the most sales', level: 2 },
      { table: 'days', columns: [{ field: 'day', heading: 'Day' }, { field: 'sales', heading: 'Sales' }] },
      { picture: 'chart', alt: 'Turnover of {{month}}, day by day' },
    ],
    language: 'en',
    with: { month, has_open: count.output.has_open, open: books.output.open, count: count.output.open, days, chart },
  })
  return { report: report.output.file }
})

const isThere = (file: TextExpr) => isMissing(file).not()

const shoe = testCase('a-shoe-with-three-pictures', {
  title: 'The shop lead wants another price, and the page, the data and the feed have it',
  workflow: publishProduct,
  input: {
    sku: 'S-0815', name: 'Trail shoe Fjord', facts: 'Light, firm on wet stone, made of recycled yarn.', price: '89.90', new: true,
    front: { name: 'front.png' }, side: { name: 'side.png' }, sole: { name: 'sole.png' },
    sizes: [{ size: '42', pieces: 3 }, { size: '43', pieces: 0 }],
  },
  answers: [
    { step: 'look', by: HEAD, value: { answer: 'price', price: '79.90' } },
    { step: 'look', by: HEAD, value: { answer: 'right' } },
  ],
  expect: {
    output: [({ output }) => output.version.is(2), ({ output }) => isThere(output.page).and(isThere(output.data)).and(isThere(output.lines)).and(isThere(output.feed))],
    kept: [{ name: 'price', key: '${run.caseId}', is: '79.90' }],
  },
})

const december = testCase('december', {
  title: 'The turnover of December is written for the books and for the shop lead',
  workflow: turnover,
  input: {
    month: '2026-12-01',
    sales: 'S-0815 3 pieces 269.70 EUR\nS-0816 1 piece 45.00 EUR\nS-0815 1 piece 89.90 EUR\n',
    chart: { name: 'december.png' },
    days: [{ day: '2026-12-19', sales: 3 }, { day: '2026-12-23', sales: 2 }],
  },
  expect: { output: [({ output }) => isThere(output.report)] },
})

export default agentPackage({
  name: 'product-pages',
  version: '1.0.0',
  title: 'Products for the shop',
  description: 'A product becomes a page for the shop, with its pictures in it, and the same data for the programs behind the shop. An agent writes the turnover of a month in the shape that the books expect.',
  owner: HEAD,
  models: { main: { description: 'Writes about products, and sorts the sales of a month.' } },
  contents: [publishProduct, turnover, shoe, december],
})
