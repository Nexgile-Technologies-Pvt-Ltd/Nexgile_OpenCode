/**
 * The tests of a package in code: what a test says, what it is about, and what the kit says when the code asks for a test that cannot be.
 * What is built is read again by the reader of the format (packages/agent-spec).
 */
import { describe, expect, test } from 'bun:test'
import { checkPackage } from '@nexgile/agent-spec/check'
import { action, agent, agentPackage, build, decimal, file, list, money, object, oneOf, optional, policy, read, role, rule, testCase, workflow, type BuildProblem, type Built, type Contents, type Step } from '@nexgile/adk'

const ENTRY = { state: 'approved', source: { kind: 'service', ref: 'ledgerly' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null } } as const
const HEAD = { name: 'refund', version: '1.0.0', title: 'Refund a customer', description: 'A customer asks for money back.', owner: role('finance-head') } as const
const DIGEST = `sha256:${'0123456789abcdef'.repeat(4)}` as const

const invoice = object('invoice', { key: ['id'], fields: { id: 'text', total: decimal({ currency: 'EUR' }), status: oneOf('open', 'paid') }, ...ENTRY })
const getInvoice = read('get-invoice', { object: invoice, connection: 'ledgerly', call: { method: 'GET', path: '/invoices/{invoiceId}' }, input: { invoiceId: 'text' }, output: { id: 'text', total: decimal({ currency: 'EUR' }), status: oneOf('open', 'paid') }, ...ENTRY })
const refundAllowed = rule('refund-allowed', { input: { amount: decimal({ currency: 'EUR' }), status: oneOf('open', 'paid') }, output: { allowed: 'boolean' }, expressions: { allowed: ({ input }) => input.status.is('paid') }, ...ENTRY })
const bookRefund = action('book-refund', {
  object: invoice, connection: 'ledgerly', call: { method: 'POST', path: '/refunds' }, input: { invoiceId: 'text', amount: decimal({ currency: 'EUR' }) }, output: { refundId: 'text' },
  effect: 'final', key: ({ run }) => [run.caseId], keySentAs: { header: 'Idempotency-Key' }, check: { read: getInvoice, expect: ({ output }) => output.status.is('paid') },
  limit: { sumOf: 'amount', max: money('5000.00', 'EUR'), per: 'day', for: 'area' }, approval: { when: 'always', by: role('finance-lead'), deadline: '48h', standIn: role('finance-head') }, ...ENTRY,
})
const reader = agent('reader', { role: 'You read letters.', instructions: 'Read the letter.', model: 'main', mode: 'read', tools: [getInvoice], input: { letter: 'text' }, output: { invoiceId: 'text' }, budget: { money: money('0.20', 'EUR') }, maxModelCalls: 4 })
const refund = workflow('refund', { timeZone: 'Europe/Berlin', case: { key: '${input.invoiceId}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text', letter: 'text' }, deadline: '10d' }, (w) => {
  const booked = w.action('book', bookRefund, { invoiceId: w.input.invoiceId, amount: '10.00' }, { onFailure: 'stop' })
  const asked = w.ask('ask', { to: role('finance-lead'), question: 'Why?', form: [{ id: 'note', label: 'Why?', kind: 'text' }], deadline: '1h' })
  w.end('booked', { message: asked.output.note })
  return { refundId: booked.output.refundId }
})

const result = (contents: Contents) => build(agentPackage({ ...HEAD, connections: { ledgerly: { kind: 'http', access: 'itself' } }, models: { main: {} }, contents }))
function built(contents: Contents): Built {
  const made = result(contents)
  if (!made.ok) throw new Error(made.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  return made
}
function problems(contents: Contents): BuildProblem[] {
  const made = result(contents)
  if (made.ok) throw new Error('This was built, and it should not have been.')
  return made.problems
}
const message = (spec: object) => problems([testCase('t', spec as never)])[0]!.message
const INPUT = { invoiceId: 'INV-1', letter: 'The lamp is broken.' }

describe('testCase', () => {
  test('the smallest one, and the entries it names belong to the package', () => {
    const made = built([testCase('small-refund', { workflow: refund, input: INPUT, expect: { result: 'booked' } })])
    expect(made.package.tests['small-refund']).toEqual({ id: 'small-refund', title: 'Small refund', workflow: 'refund', input: INPUT, expect: { result: 'booked' } })
    expect([...made.files.keys()]).toEqual(['agent-package.yaml', 'connections.yaml', 'models.yaml', 'ontology/actions/book-refund.yaml', 'ontology/objects/invoice.yaml', 'ontology/reads/get-invoice.yaml', 'tests/small-refund.yaml', 'workflows/refund.yaml'])
  })

  test('every field of a test', () => {
    let book!: Step<unknown>
    const withStep = workflow('with-step', { timeZone: 'UTC', case: { key: '${input.invoiceId}' }, input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
      const booked = w.action('book', bookRefund, { invoiceId: w.input.invoiceId, amount: '10.00' }, { onFailure: 'stop' })
      book = booked
      w.ask('ask', { to: role('finance-lead'), question: 'Why?', form: [{ id: 'note', label: 'Why?', kind: 'text' }], deadline: '1h' })
      w.end('booked')
      return { refundId: booked.output.refundId }
    })
    // the workflow is described first, so that the test can name its step by the value itself
    built([withStep])
    const made = built([policy('all', 'permit (principal, action, resource);\n'), testCase('all', {
      title: 'Everything that a test can say', description: 'It would not pass.', workflow: withStep, must: false, at: '2027-03-28T01:59:00+01:00',
      start: { ledgerly: { invoices: [{ id: 'INV-1', total: '10.00', open: true, lines: [], nothing: null }] } },
      input: { invoiceId: 'INV-1' },
      answers: [
        { step: book, by: role('finance-lead'), answer: 'none', reason: 'On holiday.', after: '2h' },
        { step: 'ask', value: { note: 'Because.' } },
      ],
      faults: [{ connection: 'ledgerly', fault: 'slow', tool: getInvoice, times: 2, delay: '10s' }, { connection: 'ledgerly', fault: 'twice', tool: () => bookRefund }],
      expect: {
        result: 'booked', state: 'overdue',
        systems: [
          { read: getInvoice, with: { invoiceId: 'INV-1' }, expect: ({ input, output }) => output.status.is('paid').and(output.id.is(input.invoiceId)), within: '3s' },
          { read: getInvoice, expect: '${output.total} == 10.00' },
        ],
        actions: [{ action: bookRefund, times: 0, with: { invoiceId: 'INV-1' } }, { action: bookRefund, times: 1 }],
        output: [({ output }) => output.refundId.isNot(''), '${output.refundId} != "x"'],
        judge: ['Is the text polite?'],
        otherChanges: [{ connection: 'ledgerly', place: 'invoices.lastSeen', reason: 'The system sets it at each read.' }],
      },
    })])
    expect(made.package.tests.all).toEqual({
      id: 'all', title: 'Everything that a test can say', description: 'It would not pass.', workflow: 'with-step', must: false, at: '2027-03-28T01:59:00+01:00',
      start: { ledgerly: { invoices: [{ id: 'INV-1', total: '10.00', open: true, lines: [], nothing: null }] } },
      input: { invoiceId: 'INV-1' },
      answers: [{ step: 'book', by: 'role:finance-lead', answer: 'none', reason: 'On holiday.', after: '2h' }, { step: 'ask', value: { note: 'Because.' } }],
      faults: [{ connection: 'ledgerly', fault: 'slow', tool: 'get-invoice', times: 2, delay: '10s' }, { connection: 'ledgerly', fault: 'twice', tool: 'book-refund' }],
      expect: {
        result: 'booked', state: 'overdue',
        systems: [{ read: 'get-invoice', with: { invoiceId: 'INV-1' }, expect: '${output.status} == "paid" and ${output.id} == ${input.invoiceId}', within: '3s' }, { read: 'get-invoice', expect: '${output.total} == 10.00' }],
        actions: [{ action: 'book-refund', times: 0, with: { invoiceId: 'INV-1' } }, { action: 'book-refund', times: 1 }],
        output: ['${output.refundId} != ""', '${output.refundId} != "x"'],
        judge: ['Is the text polite?'],
        other_changes: [{ connection: 'ledgerly', place: 'invoices.lastSeen', reason: 'The system sets it at each read.' }],
      },
    })
    expect(checkPackage(made.files).findings.filter(({ severity }) => severity === 'error')).toEqual([])
  })

  test('a test of one agent, one rule or one action alone, and a test that the program made', () => {
    const made = built([
      testCase('one-agent', { agent: reader, input: { letter: 'Hello.' }, expect: { state: 'done' } }),
      testCase('one-rule', { rule: refundAllowed, madeFrom: { digest: DIGEST, test: DIGEST }, input: { amount: '9.99', status: 'paid' }, expect: { output: [({ output }) => output.allowed.is(true)] } }),
      testCase('one-action', { action: () => bookRefund, input: { invoiceId: 'INV-1', amount: '1.00' }, expect: { state: 'failed', actions: [{ action: bookRefund, times: 0 }] } }),
    ])
    expect(made.package.tests).toEqual({
      'one-agent': { id: 'one-agent', title: 'One agent', agent: 'reader', input: { letter: 'Hello.' }, expect: { state: 'done' } },
      'one-rule': { id: 'one-rule', title: 'One rule', rule: 'refund-allowed', made_from: { entry: 'rule:refund-allowed', digest: DIGEST, test: DIGEST }, input: { amount: '9.99', status: 'paid' }, expect: { output: ['${output.allowed} == true'] } },
      'one-action': { id: 'one-action', title: 'One action', action: 'book-refund', input: { invoiceId: 'INV-1', amount: '1.00' }, expect: { state: 'failed', actions: [{ action: 'book-refund', times: 0 }] } },
    } as never)
    expect(Object.keys(made.package.agents)).toEqual(['reader'])
  })

  test('a file that somebody gives, in the input of an agent alone and with an answer', () => {
    const readsFile = agent('reads-file', { role: 'You read letters.', instructions: 'Read the letter.', model: 'main', mode: 'read', tools: [], input: { letter: file(), more: optional(list('file', { maxItems: 3 })) }, output: { days: 'integer' }, budget: { money: money('0.20', 'EUR') }, maxModelCalls: 4 })
    const asks = workflow('asks', { timeZone: 'UTC', case: { key: '${input.order}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { order: 'text' }, deadline: '2d' }, (w) => {
      const asked = w.ask('ask', { to: role('finance-lead'), question: 'Which letter came?', form: [{ id: 'letter', label: 'The letter', kind: 'file', required: true }], deadline: '1d' })
      const read = w.agent('read', readsFile, { letter: asked.output.letter })
      return { days: read.output.days }
    })
    const letter = { name: 'letter.pdf', text: 'I send the lamp back within 14 days.' }
    const made = built([
      testCase('alone', { agent: readsFile, input: { letter, more: [{ name: 'damage.jpg' }] }, expect: { output: ['${output.days} == 14'] } }),
      testCase('asked', { workflow: asks, input: { order: 'A-1' }, answers: [{ step: 'ask', value: { letter } }], expect: { state: 'done' } }),
    ])
    expect(made.package.tests).toMatchObject({ alone: { input: { letter, more: [{ name: 'damage.jpg' }] } }, asked: { answers: [{ step: 'ask', value: { letter } }] } })
    expect(checkPackage(made.files).findings.filter(({ severity }) => severity === 'error')).toEqual([])
    // @ts-expect-error -- a file has a name
    testCase('t', { agent: readsFile, input: { letter: { text: 'Hello.' } }, expect: { state: 'done' } })
    // @ts-expect-error -- and a text is none
    testCase('t', { agent: reader, input: { letter: { name: 'letter.pdf' } }, expect: { state: 'done' } })
  })

  test('what the systems answered in a real case', () => {
    const invoiceThen = { id: 'INV-1', total: '10.00', status: 'paid' }
    const made = built([testCase('t', {
      workflow: refund, input: INPUT, expect: { result: 'booked' },
      recorded: [
        { read: getInvoice, with: { invoiceId: 'INV-1' }, gave: invoiceThen },
        { read: getInvoice, refused: { code: 'not_found', message: 'There is no such invoice.' }, after: '2h' },
        { action: () => bookRefund },
        { function: 'shop.count', gave: null },
      ],
    })])
    expect(made.package.tests.t!.recorded).toEqual([
      { read: 'get-invoice', with: { invoiceId: 'INV-1' }, gave: invoiceThen },
      { read: 'get-invoice', refused: { code: 'not_found', message: 'There is no such invoice.' }, after: '2h' },
      { action: 'book-refund' },
      { function: 'shop.count', gave: null },
    ])
    // what a test names belongs to the package
    expect([...made.files.keys()]).toContain('ontology/actions/book-refund.yaml')
    const wrong = (one: object) => message({ workflow: refund, input: INPUT, recorded: [one], expect: { result: 'booked' } })
    expect(wrong({ read: bookRefund, gave: 1 })).toBe('The test "t": "recorded[0].read" needs a read, and "book-refund" is an action.')
    expect(wrong({ read: getInvoice, gives: 1 })).toStartWith('The test "t": recorded[0] has no field "gives".')
    expect(wrong({ read: getInvoice })).toBe('Say what came back: "gave", or "refused" when the system said no.')
    expect(wrong({ read: getInvoice, gave: invoiceThen, refused: { code: 'x', message: 'y' } })).toBe('The system either gave something or said no: write "gave" or "refused".')
    // @ts-expect-error -- one answer is of one thing
    testCase('t', { workflow: refund, input: INPUT, recorded: [{ read: getInvoice, function: 'shop.count', gave: 1 }], expect: { result: 'booked' } })
  })

  test('what a test is about: exactly one thing, of the right kind', () => {
    expect(message({ input: INPUT, expect: { result: 'booked' } })).toBe('The test "t": A test says what is tested: exactly one of "workflow", "agent", "rule" and "action". None is there.')
    expect(message({ workflow: refund, agent: reader, input: INPUT, expect: { result: 'booked' } })).toBe('The test "t": A test says what is tested: exactly one of "workflow", "agent", "rule" and "action". Here are "workflow" and "agent".')
    expect(message({ workflow: reader, input: INPUT, expect: { result: 'booked' } })).toBe('The test "t": "workflow" needs a workflow, and "reader" is an agent.')
    expect(message({ workflow: 'refund', input: INPUT, expect: { result: 'booked' } })).toStartWith('The test "t": "workflow" names an entry of the package, and this is the text "refund". Give the value that')
    expect(message({ workflow: refund, madeFrom: { digest: DIGEST, test: DIGEST }, input: INPUT, expect: { result: 'booked' } })).toBe('The test "t": "madeFrom" stands only in a test that the program made from a rule or an action. Take it out of a test by hand.')
    expect(message({ rule: refundAllowed, madeFrom: { entry: 'rule:x', digest: DIGEST, test: DIGEST }, input: {}, expect: { state: 'done' } })).toBe('The test "t": "madeFrom" has no field "entry". Its fields are: digest, test.')
  })

  test('an event for which the workflow waits: the step by its value or its name, what it brings, and when it comes', () => {
    let news!: Step<unknown>
    const waits = workflow('waits', { timeZone: 'UTC', case: { key: '${input.order}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { order: 'text' }, deadline: '9d' }, (w) => {
      const came = w.wait('news', { event: 'parcel-came', key: w.input.order, deadline: '7d', output: { weight: 'integer', receipt: optional(file()) } })
      news = came
      w.wait('paid', { event: 'paid', key: w.input.order, deadline: '1d', output: {} })
      return { weight: came.output.weight }
    })
    built([waits])
    const receipt = { name: 'receipt.txt', text: 'Paid.' }
    const made = built([
      testCase('comes', { workflow: waits, input: { order: 'A-1' }, events: [{ step: news, brings: { weight: 3, receipt }, after: '2d' }, { step: 'paid' }], expect: { state: 'done' } }),
      testCase('too-late', { workflow: waits, input: { order: 'A-1' }, events: [{ step: news, after: '8d' }], expect: { state: 'failed' } }),
    ])
    expect(made.package.tests).toMatchObject({ comes: { events: [{ step: 'news', brings: { weight: 3, receipt }, after: '2d' }, { step: 'paid' }] }, 'too-late': { events: [{ step: 'news', after: '8d' }] } })
    expect(checkPackage(made.files).findings.filter(({ severity }) => severity === 'error')).toEqual([])
    const input = { order: 'A-1' }
    expect(message({ workflow: waits, input, events: [{ step: 'news', value: {} }], expect: { state: 'done' } })).toBe('The test "t": events[0] has no field "value". Its fields are: step, brings, after.')
    // what the step does not know, and a step that does not wait for an event, are said at their place
    const said = (events: object[]) => checkPackage(built([testCase('t', { workflow: waits, input, events, expect: { state: 'done' } } as never)]).files).findings.filter(({ severity }) => severity === 'error').map(({ file: at, path }) => [at, path.join('.')])
    expect(said([{ step: 'news', brings: { weight: 3, colour: 'red' } }])).toEqual([['tests/t.yaml', 'events.0.brings.colour']])
    expect(said([{ step: 'nobody' }])).toEqual([['tests/t.yaml', 'events.0.step']])
  })

  test('fields in the words of the format, fields that are missing, and entries of the wrong kind', () => {
    expect(message({ workflow: refund, expect: { result: 'booked' } })).toBe('The test "t": "input" is missing. Every one of them has to be said, also when the answer is "none".')
    expect(message({ workflow: refund, input: INPUT })).toBe('The test "t": "expect" is missing. Every one of them has to be said, also when the answer is "none".')
    expect(message({ workflow: refund, input: INPUT, expect: { result: 'booked', other_changes: [] } })).toBe('The test "t": "expect" has no field "other_changes". Write "otherChanges".')
    expect(message({ workflow: refund, input: INPUT, expects: {}, expect: { result: 'booked' } })).toStartWith('The test "t": A test has no field "expects".')
    expect(message({ workflow: refund, input: INPUT, answers: [{ step: 'book', answer: 'yes', because: 'x' }], expect: { result: 'booked' } })).toBe('The test "t": answers[0] has no field "because". Its fields are: step, by, answer, value, reason, after.')
    expect(message({ workflow: refund, input: INPUT, faults: [{ connection: 'ledgerly', fault: 'slow', tool: invoice }], expect: { result: 'booked' } })).toBe('The test "t": "faults[0].tool" needs a read or an action, and "invoice" is an object.')
    expect(message({ workflow: refund, input: INPUT, expect: { systems: [{ read: bookRefund, expect: 'true' }] } })).toBe('The test "t": "expect.systems[0].read" needs a read, and "book-refund" is an action.')
    expect(message({ workflow: refund, input: INPUT, expect: { actions: [{ action: getInvoice, times: 1 }] } })).toBe('The test "t": "expect.actions[0].action" needs an action, and "get-invoice" is a read.')
    expect(message({ workflow: refund, input: INPUT, expect: { systems: [{ read: getInvoice, expect: ({ output }: { output: { nope: unknown } }) => output.nope }] } })).toBe('The test "t": There is no field "nope" in the output of the read "get-invoice". Its fields are: id, total, status.')
    // a sign of JavaScript in what a test expects
    expect(message({ workflow: refund, input: INPUT, expect: { systems: [{ read: getInvoice, expect: ({ output }: { output: { total: number } }) => output.total > 5 }] } })).toStartWith('The test "t": A sign of JavaScript (such as >, <, +, - or ==) does not work on a value of the case.')
  })

  test('what the format refuses comes back with the place in the file and the line of the test', () => {
    // an answer is either a yes or no, or a filled form
    const [problem] = problems([testCase('t', { workflow: refund, input: INPUT, answers: [{ step: 'book' }], expect: { result: 'booked' } })])
    expect(problem).toMatchObject({ file: 'tests/t.yaml', path: ['answers', 0], message: 'Write either "answer" for an approval, or "value" for a question, or "answer: none" when nobody answers.', source: { file: import.meta.path } })
    // a test that expects nothing
    expect(problems([testCase('t', { workflow: refund, input: INPUT, expect: {} })])[0]).toMatchObject({ file: 'tests/t.yaml', path: ['expect'], message: 'A test expects at least one thing. Best is "systems": what a business system shows at the end.' })
  })

  test('the types refuse an input that the workflow does not take', () => {
    const typed = () => [
      // @ts-expect-error "letter" is missing
      testCase('a', { workflow: refund, input: { invoiceId: 'INV-1' }, expect: { result: 'booked' } }),
      // @ts-expect-error an amount is a text in quotes
      testCase('b', { rule: refundAllowed, input: { amount: 9.99, status: 'paid' }, expect: { state: 'done' } }),
      // @ts-expect-error "closed" is not one of the values of "status"
      testCase('c', { rule: refundAllowed, input: { amount: '9.99', status: 'closed' }, expect: { state: 'done' } }),
      // @ts-expect-error a test is about one thing
      testCase('d', { workflow: refund, agent: reader, input: INPUT, expect: { result: 'booked' } }),
      // @ts-expect-error there is no such fault
      testCase('e', { workflow: refund, input: INPUT, faults: [{ connection: 'ledgerly', fault: 'broken' }], expect: { result: 'booked' } }),
    ]
    expect(typeof typed).toBe('function')
  })
})
