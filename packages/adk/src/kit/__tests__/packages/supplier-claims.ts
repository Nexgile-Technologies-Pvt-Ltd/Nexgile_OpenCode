/**
 * packages/agent-spec/fixtures/v1/supplier-claims in TypeScript: a letter from a template of Word, a table from one of Excel, slides from one
 * of PowerPoint, and two files without a template.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { action, agentPackage, date, decimal, file, integer, kept, list, object, optional, policy, read, role, template, testCase, text, today, workflow } from '@nexgile/adk'

const FOLDER = resolve(import.meta.dir, '../../../../../agent-spec/fixtures/v1/supplier-claims')
const bytes = (path: string) => new Uint8Array(readFileSync(join(FOLDER, path)))

const PURCHASING = role('purchasing')
const PURCHASING_LEAD = role('purchasing-lead')
const FINANCE_LEAD = role('finance-lead')

// --- What the supplier's page can do -----------------------------------------------------------------------------------------------------------

const ENTRY = { state: 'approved', source: { kind: 'service', ref: 'suppliers', place: 'GET /claims/{order}' }, owner: PURCHASING_LEAD, valid: { from: '2026-12-01', until: null } } as const

const claim = object('claim', {
  description: 'What a supplier has to deliver later or to pay back.',
  key: ['order'],
  fields: {
    order: text({ title: 'Number of the order' }),
    supplierId: text({ title: 'Number of the supplier' }),
    total: decimal({ currency: 'EUR' }),
    state: text({ oneOf: ['none', 'sent'] }),
  },
  ...ENTRY,
})

const getClaim = read('get-claim', {
  title: 'Look whether a claim is out',
  object: claim,
  connection: 'suppliers',
  call: { method: 'GET', path: '/claims/{order}' },
  input: { order: text({ minLength: 1, maxLength: 40 }) },
  output: { order: 'text', state: text({ oneOf: ['none', 'sent'] }) },
  ...ENTRY,
})

const sendClaim = action('send-claim', {
  title: 'Send a claim to a supplier',
  object: claim,
  connection: 'suppliers',
  call: { method: 'POST', path: '/claims' },
  input: {
    supplierId: text({ minLength: 1, maxLength: 40 }),
    order: text({ minLength: 1, maxLength: 40 }),
    total: decimal({ currency: 'EUR', minimum: '0.01' }),
    letter: file({ title: 'The letter', types: ['application/pdf'] }),
    table: file({ title: 'The table', types: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'] }),
  },
  // whoever has read a letter cannot forget it
  effect: 'final',
  undo: null,
  key: ({ input }) => [input.order],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: getClaim, with: ({ input }) => ({ order: input.order }), expect: ({ output }) => output.state.is('sent') },
  limit: { sumOf: 'total', max: { amount: '100000.00', currency: 'EUR' }, per: 'day', for: 'area' },
  approval: { when: 'always', by: FINANCE_LEAD, deadline: '5d', standIn: role('finance-head') },
  ...ENTRY,
  source: { kind: 'person', ref: 'role:finance-head', quote: 'Nothing leaves the company before the finance lead has said yes.' },
})

// --- The letter and its table ------------------------------------------------------------------------------------------------------------------

const claimLetter = template('claim.docx', bytes('templates/claim.docx'))
const differences = template('differences.xlsx', bytes('templates/differences.xlsx'))
const weekSlides = template('week.pptx', bytes('templates/week.pptx'))

const sentence = kept('sentence', { description: 'What the letter has to say as well, until it is written again.', holds: text({ maxLength: 1000 }), key: '${run.caseId}', keep: '30d' })

const claimDelivery = workflow('claim-delivery', {
  title: 'Claim a short delivery',
  description: 'What came is compared with what was ordered. The supplier gets a letter as a PDF, with a table for their own program.',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.order, keep: '365d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-the-goods-desk', kind: 'api' }],
  input: {
    order: text({ title: 'Number of the order', minLength: 1, maxLength: 40 }),
    delivered: date({ title: 'Day of the delivery' }),
    supplier: {
      id: text({ title: 'Number of the supplier', minLength: 1, maxLength: 40 }),
      name: text({ title: 'Name', minLength: 1, maxLength: 200 }),
      street: optional(text({ title: 'Street', maxLength: 200 })),
      city: text({ title: 'Town', minLength: 1, maxLength: 200 }),
      contact: optional(text({ title: 'Who the letter speaks to', maxLength: 200 })),
    },
    lines: list({
      part: text({ title: 'Number of the part', minLength: 1, maxLength: 40 }),
      name: text({ title: 'Name', maxLength: 200 }),
      ordered: integer({ title: 'Ordered', minimum: 0 }),
      came: integer({ title: 'Came', minimum: 0 }),
      price: decimal({ title: 'Price of one', currency: 'EUR' }),
      note: optional(text({ title: 'What the goods desk wrote', maxLength: 500 })),
    }, { title: 'The parts of the delivery', maxItems: 5000 }),
  },
  kept: [sentence],
  deadline: '30d',
}, (w) => {
  const compare = w.data('compare', (data) => {
    const counted = data.each('counted', w.input.lines, (item) => {
      const missing = item.ordered.minus(item.came)
      return { missing, value: missing.times(item.price) }
    })
    const short = data.result('short', counted.where('missing', '>', 0))
    const day = data.result('today', today())
    return { short, total: short.sum('value'), today: day, answer_by: day.plus(10, 'working_days') }
  }, { title: 'Compare what came with the order' })
  w.end('complete', { title: 'Nothing is missing', when: compare.output.short.length().is(0), message: `All parts of the order ${w.input.order} came.` })

  const table = w.writeFile('table', {
    title: 'Write the table for the supplier',
    description: 'The workbook calculates by itself, so the supplier can change a number and see what comes out.',
    name: `Differences ${w.input.order}`,
    template: differences,
    with: { order: w.input.order, supplier: w.input.supplier.name, delivered: w.input.delivered, lines: compare.output.short },
  })

  const right = w.repeat('until-it-is-right', { title: 'Write the letter until it is right', max: 5 }, (b) => {
    const wish = b.remember('sentence', sentence, { look: true, title: 'Does the letter have to say something as well?' })
    const letter = b.writeFile('letter', {
      title: 'Write the letter',
      description: 'In the second round it is version 2 of the same file.',
      name: `Letter to ${w.input.supplier.name}`,
      template: claimLetter,
      as: 'pdf',
      language: 'en',
      retry: { attempts: 3, wait: '30s' },
      with: {
        order: w.input.order,
        day: compare.output.today,
        delivered: w.input.delivered,
        supplier: w.input.supplier,
        lines: compare.output.short,
        total: compare.output.total,
        answer_by: compare.output.answer_by,
        wish: wish.output.value,
      },
    })
    const look = b.ask('look', {
      title: 'Is the letter right?',
      to: PURCHASING,
      question: `Letter ${letter.output.version} for the order ${w.input.order} claims ${compare.output.total}. Is it right? The letter is ${letter.output.file} and its table is ${table.output.file}.`,
      form: [
        { id: 'answer', label: 'Is it right?', kind: 'choice', required: true, options: [{ value: 'send', label: 'Yes, it can go to the finance lead' }, { value: 'again', label: 'No, it has to say something as well' }] },
        { id: 'sentence', label: 'What it has to say as well', help: 'The supplier reads this sentence as you write it.', kind: 'text', maxLength: 1000 },
      ],
      deadline: '2d',
      standIn: PURCHASING_LEAD,
    })
    b.remember('keep-sentence', sentence, { set: look.output.sentence, title: 'Keep the sentence for the next letter', when: look.output.sentence.isMissing().not() })
    return { until: look.output.answer.is('send'), output: { letter: letter.output.file, version: letter.output.version } }
  })

  w.action('send', sendClaim, { supplierId: w.input.supplier.id, order: w.input.order, total: compare.output.total, letter: right.output.letter, table: table.output.file }, { title: 'Send the claim to the supplier', onFailure: 'stop' })

  const note = w.writeFile('note', {
    title: 'Write a note for the goods desk',
    name: `Note ${w.input.order}`,
    content: `# Claim for order {{order}}

{{supplier}} was asked for {{total}} euros until {{answer_by}}.

{{#lines}}
- {{missing}} of {{part}}, {{name}}{{#note}}: {{note}}{{/note}}
{{/lines}}

Please put the parts that still come on the shelf **"Claims"**, and not with the others.
`,
    as: 'md',
    with: { order: w.input.order, supplier: w.input.supplier.name, total: compare.output.total, answer_by: compare.output.answer_by, lines: compare.output.short },
  })
  w.end('claimed', { title: 'The claim is out', message: `${w.input.supplier.name} has the claim.` })
  return { total: compare.output.total, letter: right.output.letter, table: table.output.file, note: note.output.file }
})

// --- The slides for the meeting ------------------------------------------------------------------------------------------------------------------

const claimsOfTheWeek = workflow('claims-of-the-week', {
  title: 'Claims of a week',
  description: 'Slides for the meeting on Monday, and the same numbers for the accounting program.',
  timeZone: 'Europe/Berlin',
  case: { key: ({ input }) => input.from, keep: '365d' },
  triggers: [{ id: 'by-hand', kind: 'manual' }],
  input: {
    from: date({ title: 'First day' }),
    until: date({ title: 'Last day' }),
    claims: list({
      order: text({ title: 'Number of the order', maxLength: 40 }),
      supplier: text({ title: 'Supplier', maxLength: 200 }),
      missing: integer({ title: 'Missing parts' }),
      value: decimal({ title: 'Value', currency: 'EUR' }),
    }, { title: 'The claims of the week', maxItems: 200 }),
    plan: text({ title: 'What we do next', maxLength: 4000 }),
  },
  deadline: '1h',
}, (w) => {
  const sums = w.data('sums', () => ({ count: w.input.claims.length(), total: w.input.claims.sum('value') }), { title: 'Add up the claims' })
  const slides = w.writeFile('slides', {
    title: 'Write the slides for the meeting',
    name: `Claims from ${w.input.from}`,
    template: weekSlides,
    language: 'en',
    with: { from: w.input.from, until: w.input.until, claims: w.input.claims, plan: w.input.plan, count: sums.output.count, total: sums.output.total },
  })
  const table = w.writeFile('list', {
    title: 'Write the list for the accounting program',
    description: 'It reads numbers with a comma, and columns with a semicolon between them.',
    name: `Claims from ${w.input.from}`,
    rows: w.input.claims,
    columns: [{ field: 'order', heading: 'Order' }, { field: 'supplier', heading: 'Supplier' }, { field: 'value', heading: 'Amount in euros' }],
    as: 'csv',
    language: 'de',
  })
  w.end('written', { title: 'Both files are there' })
  return { slides: slides.output.file, list: table.output.file }
})

// --- The tests -----------------------------------------------------------------------------------------------------------------------------------

const RING = { part: 'P-1', name: 'Seal ring', ordered: 10, came: 8, price: '2.50' } as const

const aSentenceMore = testCase('a-sentence-more', {
  title: 'The purchasing lead wants a sentence more, and the second letter goes out',
  workflow: claimDelivery,
  input: {
    order: 'O-4711',
    delivered: '2027-03-01',
    supplier: { id: 'S-7', name: 'Nordwind Parts', city: '20095 Test Town', contact: 'Ms Jansen' },
    lines: [RING, { part: 'P-2', name: 'Impeller', ordered: 4, came: 4, price: '80.00' }, { part: 'P-3', name: 'Housing', ordered: 2, came: 1, price: '210.00', note: 'The box was open.' }],
  },
  answers: [
    { step: 'look', by: PURCHASING, value: { answer: 'again', sentence: 'Please close the boxes with tape.' } },
    { step: 'look', by: PURCHASING, value: { answer: 'send' } },
    { step: 'send', by: FINANCE_LEAD, answer: 'yes' },
  ],
  expect: {
    result: 'claimed',
    output: ['${output.total} == 215.00', ({ output }) => output.letter.isMissing().not().and(output.table.isMissing().not())],
    kept: [{ name: 'sentence', key: '${run.caseId}', is: 'Please close the boxes with tape.' }],
    actions: [{ action: sendClaim, times: 1, with: { order: 'O-4711', total: '215.00' } }],
  },
})

const nothingIsMissing = testCase('nothing-is-missing', {
  title: 'When all parts came, no letter is written',
  workflow: claimDelivery,
  input: { order: 'O-4712', delivered: '2027-03-01', supplier: { id: 'S-7', name: 'Nordwind Parts', city: '20095 Test Town' }, lines: [{ ...RING, came: 10 }] },
  expect: { result: 'complete', actions: [{ action: sendClaim, times: 0 }] },
})

const slidesAndList = testCase('slides-and-list', {
  title: 'Slides and a list for a week with one claim',
  workflow: claimsOfTheWeek,
  input: { from: '2027-03-01', until: '2027-03-07', claims: [{ order: 'O-4711', supplier: 'Nordwind Parts', missing: 3, value: '215.00' }], plan: 'We ask **Nordwind Parts** to close the boxes.' },
  expect: { result: 'written', output: [({ output }) => output.slides.isMissing().not().and(output.list.isMissing().not())] },
})

export default agentPackage({
  name: 'supplier-claims',
  version: '1.0.0',
  title: 'Claim a short delivery',
  description: 'A delivery is compared with its order. A letter and a table say what is missing, a person reads them, and nothing leaves the company before the finance lead has said yes.',
  owner: PURCHASING_LEAD,
  connections: { suppliers: { kind: 'http', title: 'The page on which suppliers take claims', access: 'itself' } },
  contents: [claimDelivery, claimsOfTheWeek, aSentenceMore, nothingIsMissing, slidesAndList, policy('claims', readFileSync(join(FOLDER, 'policies/claims.cedar'), 'utf8'))],
})
