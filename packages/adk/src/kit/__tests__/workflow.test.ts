/**
 * A workflow in code: every kind of step, what a step gives to the steps after it, and what the kit says when the code asks for something
 * that a workflow cannot be. What is built is read again by the reader of the format (packages/agent-spec), not by a double.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import { action, agent, agentPackage, build, decimal, fromPerson, list, money, object, oneOf, optional, policy, read, role, rule, workflow, type BuildProblem, type Built, type Contents, type StepBuilder, type WorkflowEntry } from '@nexgile/adk'

const ENTRY = { state: 'approved', source: { kind: 'service', ref: 'ledgerly' }, owner: role('finance-head'), valid: { from: '2026-01-01', until: null } } as const
const HEAD = { name: 'refund', version: '1.0.0', title: 'Refund a customer', description: 'A customer asks for money back.', owner: role('finance-head') } as const
const CONNECTIONS = { ledgerly: { kind: 'http', access: 'itself' }, own: { kind: 'worker', access: 'itself' } } as const

const invoice = object('invoice', { key: ['id'], fields: { id: 'text', total: decimal({ currency: 'EUR' }), status: oneOf('open', 'paid') }, ...ENTRY })
const getInvoice = read('get-invoice', {
  object: invoice, connection: 'ledgerly', call: { method: 'GET', path: '/invoices/{invoiceId}' },
  input: { invoiceId: 'text' }, output: { id: 'text', total: decimal({ currency: 'EUR' }), status: oneOf('open', 'paid'), lines: list({ sku: 'text', count: 'integer' }), paidOn: optional('date') }, ...ENTRY,
})
const refundAllowed = rule('refund-allowed', {
  input: { amount: decimal({ currency: 'EUR' }), status: oneOf('open', 'paid') }, output: { allowed: 'boolean', reason: 'text' },
  expressions: { allowed: ({ input }) => input.status.is('paid'), reason: 'The invoice is paid.' }, ...ENTRY,
})
const askedFor = action('asked-for', {
  object: invoice, connection: 'ledgerly', call: { method: 'POST', path: '/orders' }, input: { invoiceId: 'text', askedBy: fromPerson('email') }, effect: 'final',
  key: ({ run }) => [run.id], keySentAs: { header: 'Idempotency-Key' }, check: { read: getInvoice, expect: ({ output }) => output.status.is('paid') },
  limit: { max: 'none', reason: 'Few order.' }, approval: { when: 'never', reason: 'It is their own.' }, ...ENTRY,
})
const bookRefund = action('book-refund', {
  object: invoice, connection: 'ledgerly', call: { method: 'POST', path: '/refunds' },
  input: { invoiceId: 'text', amount: decimal({ currency: 'EUR' }) }, output: { refundId: 'text' },
  effect: 'final', key: ({ run, input }) => [run.caseId, input.invoiceId], keySentAs: { header: 'Idempotency-Key' },
  check: { read: getInvoice, expect: ({ output }) => output.status.is('paid') },
  limit: { sumOf: 'amount', max: money('5000.00', 'EUR'), per: 'day', for: 'area' },
  approval: { when: 'never', reason: 'The rule decided.' }, ...ENTRY,
})
const reader = agent('reader', {
  role: 'You read letters.', instructions: 'Read the letter.', model: 'main', mode: 'read', tools: [getInvoice],
  input: { letter: 'text' }, output: { invoiceId: 'text', amount: decimal({ currency: 'EUR' }), urgent: 'boolean' },
  budget: { money: money('0.20', 'EUR') }, maxModelCalls: 4,
})

const SPEC = { timeZone: 'Europe/Berlin', case: { key: '${input.letterId}' }, input: { letterId: 'text', letter: 'text', urgent: optional('boolean') }, deadline: '10d' } as const
type Input = typeof SPEC.input
type W = StepBuilder<Input>

const result = (contents: Contents) => build(agentPackage({ ...HEAD, connections: CONNECTIONS, models: { main: {} }, contents }))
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
/** The workflow "w" with these steps, as the format holds it. */
const flow = (steps: (w: W) => unknown, more: object = {}) => built([workflow('w', { ...SPEC, ...more }, steps as (w: W) => void)]).package.workflows.w as unknown as { steps: Record<string, unknown>[]; output?: unknown } & Record<string, unknown>
const wrong = (steps: (w: W) => unknown, more: object = {}) => problems([workflow('w', { ...SPEC, ...more } as never, steps as (w: W) => void)])
const lineOf = (place: { line: number } | null | undefined) => readFileSync(import.meta.path, 'utf8').split('\n')[(place?.line ?? 0) - 1]?.trim()

describe('workflow', () => {
  test('the smallest one: its head, and what holds when nothing is said', () => {
    const made = built([workflow('say-no', SPEC, (w) => w.end('refused'))])
    expect(made.package.workflows['say-no']).toEqual({
      id: 'say-no', title: 'Say no', time_zone: 'Europe/Berlin', case: { key: '${input.letterId}' }, triggers: [],
      input: { type: 'object', properties: { letterId: { type: 'string' }, letter: { type: 'string' }, urgent: { type: 'boolean' } }, required: ['letterId', 'letter'] },
      steps: [{ id: 'refused', title: 'Refused', kind: 'end', result: 'refused' }], deadline: '10d',
    })
    expect(new TextDecoder().decode(made.files.get('workflows/say-no.yaml'))).toBe(
      ['id: say-no', 'title: Say no', 'time_zone: Europe/Berlin', 'case:', '  key: ${input.letterId}', 'triggers: []',
        'input:', '  type: object', '  properties:', '    letterId: { type: string }', '    letter: { type: string }', '    urgent: { type: boolean }', '  required: [letterId, letter]',
        'steps:', '  - id: refused', '    title: Refused', '    kind: end', '    result: refused', 'deadline: 10d', ''].join('\n'),
    )
  })

  test('every field of the head, with the key of the case as a function', () => {
    const made = flow((w) => w.end('done', { message: 'It is done.' }), {
      title: 'Refund', description: 'From the letter to the booking.', case: { key: ({ input }: { input: W['input'] }) => input.letterId, keep: '30d' },
      triggers: [
        { id: 'by-hand', kind: 'manual', openTo: [role('employee'), role('finance-lead')] },
        { id: 'by-program', title: 'By a program', kind: 'api', caseKey: '${run.id}', limit: { atOnce: 10, perHour: 100 } },
        { id: 'by-event', kind: 'event', proof: 'signature' },
        { id: 'at-night', kind: 'schedule', cron: '30 2 * * *', timeZone: 'UTC', whenMissed: 'never', input: { letterId: 'all', letter: '' }, tryAgain: { times: 3, notAfter: '4h', tellEach: false } },
      ],
      budget: { money: money('2.00', 'EUR'), tokens: 9000 },
      onFailure: (f: W) => f.end('failed', { state: 'failed', message: 'It failed.' }),
      decidesAbout: { person: 'the customer', review: { by: role('finance-head'), how: 'Write to us within a month.' } },
    })
    expect(made).toMatchObject({
      title: 'Refund', description: 'From the letter to the booking.', case: { key: '${input.letterId}', keep: '30d' },
      triggers: [
        { id: 'by-hand', kind: 'manual', open_to: ['role:employee', 'role:finance-lead'] },
        { id: 'by-program', title: 'By a program', kind: 'api', case_key: '${run.id}', limit: { at_once: 10, per_hour: 100 } },
        { id: 'by-event', kind: 'event', proof: 'signature' },
        { id: 'at-night', kind: 'schedule', cron: '30 2 * * *', time_zone: 'UTC', when_missed: 'never', input: { letterId: 'all', letter: '' }, try_again: { times: 3, not_after: '4h', tell_each: false } },
      ],
      budget: { money: { amount: '2.00', currency: 'EUR' }, tokens: 9000 },
      on_failure: { steps: [{ id: 'failed', title: 'Failed', kind: 'end', result: 'failed', state: 'failed', message: 'It failed.' }] },
      decides_about: { person: 'the customer', review: { by: 'role:finance-head', how: 'Write to us within a month.' } },
    })
  })

  test('agent, read, rule and action: each gives its typed output to the steps after it', () => {
    const made = flow((w) => {
      const facts = w.agent('read-letter', reader, { letter: w.input.letter }, { title: 'Read the letter', description: 'First.', retry: { attempts: 2, wait: '10s', errors: 'any_error' }, timeout: '2m' })
      const found = w.read('look', getInvoice, { invoiceId: facts.output.invoiceId }, { retry: { attempts: 3, wait: '1s' }, onFailure: 'continue' })
      const verdict = w.rule('decide', refundAllowed, { amount: facts.output.amount, status: found.output.status }, { when: facts.output.urgent.not() })
      const booked = w.action('book', bookRefund, { invoiceId: found.output.id, amount: '12.50' }, { after: [verdict, 'look'], when: verdict.output.allowed, onFailure: 'stop', retry: { attempts: 2, wait: '5s', errors: 'before_effect' } })
      w.end('booked', { message: `Refund ${booked.output.refundId} for ${found.output.total} euros, because: ${verdict.output.reason}` })
      return { refundId: booked.output.refundId, lines: found.output.lines, first: 1, fixed: 'yes', nothing: null }
    })
    expect(made.steps).toEqual([
      { id: 'read-letter', title: 'Read the letter', description: 'First.', kind: 'agent', agent: 'reader', with: { letter: '${input.letter}' }, retry: { attempts: 2, wait: '10s', errors: 'any_error' }, timeout: '2m' },
      { id: 'look', title: 'Look', kind: 'read', read: 'get-invoice', with: { invoiceId: '${steps.read-letter.output.invoiceId}' }, retry: { attempts: 3, wait: '1s' }, on_failure: 'continue' },
      { id: 'decide', title: 'Decide', kind: 'rule', when: 'not ${steps.read-letter.output.urgent}', rule: 'refund-allowed', with: { amount: '${steps.read-letter.output.amount}', status: '${steps.look.output.status}' } },
      { id: 'book', title: 'Book', kind: 'action', after: ['decide', 'look'], when: '${steps.decide.output.allowed}', action: 'book-refund', with: { invoiceId: '${steps.look.output.id}', amount: '12.50' }, retry: { attempts: 2, wait: '5s', errors: 'before_effect' }, on_failure: 'stop' },
      { id: 'booked', title: 'Booked', kind: 'end', result: 'booked', message: 'Refund ${steps.book.output.refundId} for ${steps.look.output.total} euros, because: ${steps.decide.output.reason}' },
    ])
    expect(made.output).toEqual({ refundId: '${steps.book.output.refundId}', lines: '${steps.look.output.lines}', first: 1, fixed: 'yes', nothing: null })
  })

  test('what a step uses belongs to the package, although only the workflow is in "contents"', () => {
    const made = built([workflow('w', SPEC, (w) => {
      const facts = w.agent('read-letter', reader, { letter: w.input.letter })
      w.action('book', bookRefund, { invoiceId: facts.output.invoiceId, amount: facts.output.amount }, { onFailure: 'stop' })
      w.end('booked')
    }), policy('all', 'permit (principal, action, resource);\n')])
    expect([...made.files.keys()]).toEqual(['agent-package.yaml', 'agents/reader.yaml', 'connections.yaml', 'models.yaml', 'ontology/actions/book-refund.yaml', 'ontology/objects/invoice.yaml', 'ontology/reads/get-invoice.yaml', 'policies/all.cedar', 'workflows/w.yaml'])
    // the reader and the check of the format take it
    expect(readPackage(made.files).ok).toBe(true)
    expect(checkPackage(made.files).findings.filter(({ severity }) => severity === 'error')).toEqual([])
  })

  test('an agent and a read without input need none in the step', () => {
    const noInput = agent('idle', { role: 'You wait.', instructions: 'Wait.', model: 'main', mode: 'read', tools: [], output: { text: 'text' }, budget: { money: money('0.01', 'EUR') }, maxModelCalls: 1 })
    const all = read('all', { connection: 'ledgerly', call: { method: 'GET', path: '/invoices' }, input: {}, output: list('text'), ...ENTRY })
    const made = flow((w) => {
      w.agent('idle', noInput)
      w.read('all', all, undefined, { title: 'All of them' })
      w.end('done')
    })
    expect(made.steps.slice(0, 2)).toEqual([{ id: 'idle', title: 'Idle', kind: 'agent', agent: 'idle' }, { id: 'all', title: 'All of them', kind: 'read', read: 'all' }])
  })

  test('ask: the form, and the answers as the output of the step', () => {
    const made = flow((w) => {
      const answer = w.ask('ask-finance', {
        title: 'Ask finance', to: role('finance-lead'), question: `What happens with the letter ${w.input.letterId}?`, deadline: '48h', standIn: role('finance-head'), giveUp: '5d', onFailure: 'stop',
        form: [
          { id: 'way', label: 'Which way?', kind: 'choice', help: 'Take one.', required: true, options: [{ value: 'refund', label: 'Refund' }, { value: 'refuse', label: 'Refuse' }] },
          { id: 'amount', label: 'How much?', kind: 'number', min: '0', max: '500.00' },
          { id: 'day', label: 'When?', kind: 'date', min: '2027-01-01', max: '2027-12-31' },
          { id: 'note', label: 'Why?', kind: 'text', maxLength: 1000 },
          { id: 'proof', label: 'Proof', kind: 'file', maxBytes: 1_000_000, types: ['application/pdf', 'image/*'] },
        ],
      })
      w.wait('until-then', { until: answer.output.day })
      w.end('answered', { when: answer.output.way.is('refuse'), message: answer.output.note })
      w.end('paid', { id: 'paid-out', after: ['until-then'], state: 'done', description: 'The other end.' })
    })
    expect(made.steps).toEqual([
      {
        id: 'ask-finance', title: 'Ask finance', kind: 'ask', to: 'role:finance-lead', question: 'What happens with the letter ${input.letterId}?',
        form: [
          { id: 'way', label: 'Which way?', kind: 'choice', help: 'Take one.', required: true, options: [{ value: 'refund', label: 'Refund' }, { value: 'refuse', label: 'Refuse' }] },
          { id: 'amount', label: 'How much?', kind: 'number', min: '0', max: '500.00' },
          { id: 'day', label: 'When?', kind: 'date', min: '2027-01-01', max: '2027-12-31' },
          { id: 'note', label: 'Why?', kind: 'text', max_length: 1000 },
          { id: 'proof', label: 'Proof', kind: 'file', max_bytes: 1_000_000, types: ['application/pdf', 'image/*'] },
        ],
        deadline: '48h', stand_in: 'role:finance-head', give_up: '5d', on_failure: 'stop',
      },
      { id: 'until-then', title: 'Until then', kind: 'wait', until: '${steps.ask-finance.output.day}' },
      { id: 'answered', title: 'Answered', kind: 'end', when: '${steps.ask-finance.output.way} == "refuse"', result: 'answered', message: '${steps.ask-finance.output.note}' },
      { id: 'paid-out', title: 'Paid out', description: 'The other end.', kind: 'end', after: ['until-then'], result: 'paid', state: 'done' },
    ])
    // a field that the form does not have is no answer
    expect(wrong((w) => {
      const answer = w.ask('ask', { to: role('a'), question: 'What?', deadline: '1h', form: [{ id: 'note', label: 'Why?', kind: 'text' }] })
      w.end('done', { message: (answer.output as unknown as { nope: string }).nope })
    })[0]!.message).toBe('The workflow "w": There is no field "nope" in the output of the step "ask" (the answers of the person). Its fields are: note.')
  })

  test('choose: the short form, and the steps of a branch for the code after it', () => {
    const made = flow((w) => {
      const facts = w.agent('read-letter', reader, { letter: w.input.letter })
      const way = w.choose('large', facts.output.amount.above('500'), {
        yes: (b) => b.ask('ask', { to: role('finance-lead'), question: 'May we?', form: [{ id: 'yes', label: 'Yes?', kind: 'choice', options: [{ value: 'yes', label: 'Yes' }] }], deadline: '48h' }),
        no: (b) => {
          const found = b.read('look', getInvoice, { invoiceId: facts.output.invoiceId })
          return { found }
        },
      }, { title: 'Is it much?', onFailure: 'stop' })
      w.end('done', { message: `${way.yes.output.yes} ${way.no.found.output.status}` })
      return { status: way.no.found.output.status }
    })
    expect(made.steps[1]).toEqual({
      id: 'large', title: 'Is it much?', kind: 'choose',
      branches: [{ id: 'yes', title: 'Yes', when: '${steps.read-letter.output.amount} > 500', steps: [{ id: 'ask', title: 'Ask', kind: 'ask', to: 'role:finance-lead', question: 'May we?', form: [{ id: 'yes', label: 'Yes?', kind: 'choice', options: [{ value: 'yes', label: 'Yes' }] }], deadline: '48h' }] }],
      otherwise: { steps: [{ id: 'look', title: 'Look', kind: 'read', read: 'get-invoice', with: { invoiceId: '${steps.read-letter.output.invoiceId}' } }] },
      on_failure: 'stop',
    })
    expect(made.steps[2]).toMatchObject({ message: '${steps.ask.output.yes} ${steps.look.output.status}' })
    expect(made.output).toEqual({ status: '${steps.look.output.status}' })
    // without "no" nothing is written for the other way
    expect(flow((w) => { w.choose('c', w.input.urgent, { yes: (b) => b.end('fast') }); w.end('slow') }).steps[0]).toEqual({ id: 'c', title: 'C', kind: 'choose', branches: [{ id: 'yes', title: 'Yes', when: '${input.urgent}', steps: [{ id: 'fast', title: 'Fast', kind: 'end', result: 'fast' }] }] })
  })

  test('choose: the long form, with branches by name in the order of the code', () => {
    const made = flow((w) => {
      const facts = w.agent('read-letter', reader, { letter: w.input.letter })
      const way = w.choose('size', {
        description: 'By the amount.',
        branches: {
          large: { title: 'A lot', when: facts.output.amount.above('500'), steps: (b) => b.read('look-large', getInvoice, { invoiceId: facts.output.invoiceId }) },
          'not-small': { when: facts.output.amount.above('50').and(facts.output.urgent), steps: (b) => { b.end('middle') } },
        },
        otherwise: { title: 'Small', steps: () => 'nothing to do' as const },
      })
      w.end('done', { message: way.branches.large.output.status })
      expect(way.branches['not-small']).toBeUndefined()
      expect(way.otherwise).toBe('nothing to do')
      expect(way.id).toBe('size')
    })
    expect(made.steps[1]).toEqual({
      id: 'size', title: 'Size', description: 'By the amount.', kind: 'choose',
      branches: [
        { id: 'large', title: 'A lot', when: '${steps.read-letter.output.amount} > 500', steps: [{ id: 'look-large', title: 'Look large', kind: 'read', read: 'get-invoice', with: { invoiceId: '${steps.read-letter.output.invoiceId}' } }] },
        { id: 'not-small', title: 'Not small', when: '${steps.read-letter.output.amount} > 50 and ${steps.read-letter.output.urgent}', steps: [{ id: 'middle', title: 'Middle', kind: 'end', result: 'middle' }] },
      ],
      otherwise: { title: 'Small', steps: [] },
    })
    // "otherwise" as a function alone
    expect(flow((w) => { w.choose('c', { branches: { a: { when: 'true', steps: (b) => b.end('a') } }, otherwise: (b) => b.end('b') }) }).steps[0]).toMatchObject({ otherwise: { steps: [{ id: 'b', kind: 'end' }] } })
  })

  test('a "choose" and a "parallel" give nothing themselves, and say so', () => {
    const message = (steps: (w: W) => unknown) => wrong(steps)[0]!.message
    expect(message((w) => { const way = w.choose('c', w.input.urgent, { yes: (b) => b.end('a') }); w.end('b', { message: (way as unknown as { output: string }).output }) }))
      .toBe('The workflow "w": The step "c" (choose) gives nothing itself. Use the output of a step inside it, and ask with isMissing() whether that step was done.')
    expect(message((w) => { const both = w.parallel('p', { branches: { a: (b) => b.read('look', getInvoice, { invoiceId: 'x' }) } }); w.end('b', { message: (both as unknown as { output: string }).output }) }))
      .toStartWith('The workflow "w": The step "p" (parallel) gives nothing itself.')
  })

  test('parallel: branches side by side, each with what it gave back', () => {
    const made = flow((w) => {
      const both = w.parallel('look', {
        atOnce: 2, when: w.input.urgent,
        branches: {
          one: (b) => b.read('look-one', getInvoice, { invoiceId: 'INV-1' }),
          two: { title: 'The second', steps: (b) => b.read('look-two', getInvoice, { invoiceId: 'INV-2' }) },
        },
      })
      w.rule('decide', refundAllowed, { amount: both.branches.one.output.total, status: both.branches.two.output.status })
      w.end('done')
    })
    expect(made.steps[0]).toEqual({
      id: 'look', title: 'Look', kind: 'parallel', when: '${input.urgent}',
      branches: [
        { id: 'one', title: 'One', steps: [{ id: 'look-one', title: 'Look one', kind: 'read', read: 'get-invoice', with: { invoiceId: 'INV-1' } }] },
        { id: 'two', title: 'The second', steps: [{ id: 'look-two', title: 'Look two', kind: 'read', read: 'get-invoice', with: { invoiceId: 'INV-2' } }] },
      ],
      at_once: 2,
    })
    expect(made.steps[1]).toMatchObject({ with: { amount: '${steps.look-one.output.total}', status: '${steps.look-two.output.status}' } })
  })

  test('each: one item and its place, typed by the list', () => {
    const made = flow((w) => {
      const found = w.read('look', getInvoice, { invoiceId: 'INV-1' })
      const lines = w.each('lines', found.output.lines, { atOnce: 1, max: 50, title: 'Every line' }, (b, item, index) => {
        const again = b.read('look-line', getInvoice, { invoiceId: item.sku }, { when: item.count.above(0).and(index.below(10)) })
        return { status: again.output.status, sku: item.sku, place: index }
      })
      w.end('done', { message: `${lines.output}` })
    })
    expect(made.steps[1]).toEqual({
      id: 'lines', title: 'Every line', kind: 'each', items: '${steps.look.output.lines}', at_once: 1, max: 50,
      steps: [{ id: 'look-line', title: 'Look line', kind: 'read', when: '${item.count} > 0 and ${index} < 10', read: 'get-invoice', with: { invoiceId: '${item.sku}' } }],
      output: { status: '${steps.look-line.output.status}', sku: '${item.sku}', place: '${index}' },
    })
    expect(made.steps[2]).toMatchObject({ message: '${steps.lines.output}' })
    // a field that one item does not have
    expect(wrong((w) => {
      const found = w.read('look', getInvoice, { invoiceId: 'INV-1' })
      w.each('lines', found.output.lines, { atOnce: 1, max: 5 }, (b, item) => { b.read('one', getInvoice, { invoiceId: (item as unknown as { nope: string }).nope }) })
      w.end('done')
    })[0]!.message).toBe('The workflow "w": There is no field "nope" in one item of the step "lines". Its fields are: sku, count.')
    // the list as a text of the format, and no output
    expect(flow((w) => { w.each('all', '${steps.x.output.list}', { atOnce: 2, max: 3 }, (b) => { b.read('one', getInvoice, { invoiceId: 'a' }) }); w.end('done') }).steps[0])
      .toEqual({ id: 'all', title: 'All', kind: 'each', items: '${steps.x.output.list}', at_once: 2, max: 3, steps: [{ id: 'one', title: 'One', kind: 'read', read: 'get-invoice', with: { invoiceId: 'a' } }] })
    // what is no list
    expect(wrong((w) => { w.each('all', 5 as never, { atOnce: 2, max: 3 }, (b) => { b.end('x') }) })[0]!.message).toBe('The workflow "w": the list of the step "all" needs a value of the case or something that was calculated from one. This is number 5.')
    expect(wrong((w) => { w.each('all', '${input.x}', {} as never, (b) => { b.end('x') }) })[0]!.message).toBe('The workflow "w": "atOnce", "max" are missing. Every one of them has to be said, also when the answer is "none".')
  })

  test('repeat: the function gives back when the last round was', () => {
    const made = flow((w) => {
      const rounds = w.repeat('until-paid', { max: 10, onFailure: 'continue' }, (b) => {
        const found = b.read('look', getInvoice, { invoiceId: 'INV-1' })
        b.wait('rest', { for: '1h' })
        return { until: found.output.status.is('paid'), output: { total: found.output.total } }
      })
      w.end('done', { message: `${rounds.output}` })
    })
    expect(made.steps[0]).toEqual({
      id: 'until-paid', title: 'Until paid', kind: 'repeat', until: '${steps.look.output.status} == "paid"', max: 10,
      steps: [{ id: 'look', title: 'Look', kind: 'read', read: 'get-invoice', with: { invoiceId: 'INV-1' } }, { id: 'rest', title: 'Rest', kind: 'wait', for: '1h' }],
      output: { total: '${steps.look.output.total}' }, on_failure: 'continue',
    })
    const message = (steps: (w: W) => unknown) => wrong(steps)[0]!.message
    expect(message((w) => { w.repeat('r', { max: 2 }, ((b: W) => { b.read('look', getInvoice, { invoiceId: 'a' }) }) as never) })).toBe('The workflow "w": The function of the step "r" gives back when the last round was: return { until: look.output.status.is(\'paid\') }.')
    expect(message((w) => { w.repeat('r', { max: 2 }, ((b: W) => { b.end('x'); return { until: 'true', then: 1 } }) as never) })).toBe('The workflow "w": What the function of the step "r" gives back has no field "then". Its fields are: until, output.')
    expect(message((w) => { w.repeat('r', {} as never, (b) => { b.end('x'); return { until: 'true' } }) })).toBe('The workflow "w": "max" is missing. Every one of them has to be said, also when the answer is "none".')
  })

  test('wait, code and workflow', () => {
    const other = workflow('other', { ...SPEC, input: { letterId: 'text' } }, (w) => w.end('done'))
    const made = flow((w) => {
      w.wait('rest', { for: '2d', description: 'A pause.' })
      const news = w.wait('news', { event: 'invoice-paid', key: w.input.letterId, deadline: '7d', output: { paidOn: 'date', by: optional('text') } })
      w.wait('morning', { until: news.output.paidOn, onFailure: 'continue' })
      const score = w.code('score', { connection: 'own', function: 'riskScore', version: '3', with: { letter: w.input.letter, weight: 2 }, output: { score: 'integer', words: list('text') }, retry: { attempts: 2, wait: '1s' }, timeout: '5s', onFailure: 'stop' })
      const whole = w.code('count', { connection: 'own', function: 'count', version: '1', output: 'integer' })
      const more = w.workflow('more', other, { letterId: w.input.letterId }, { when: score.output.score.above(whole.output) })
      w.end('done', { message: `${more.output}` })
    })
    expect(made.steps).toEqual([
      { id: 'rest', title: 'Rest', description: 'A pause.', kind: 'wait', for: '2d' },
      { id: 'news', title: 'News', kind: 'wait', event: 'invoice-paid', key: '${input.letterId}', deadline: '7d', output: { type: 'object', properties: { paidOn: { type: 'string', format: 'date' }, by: { type: 'string' } }, required: ['paidOn'] } },
      { id: 'morning', title: 'Morning', kind: 'wait', until: '${steps.news.output.paidOn}', on_failure: 'continue' },
      { id: 'score', title: 'Score', kind: 'code', connection: 'own', function: 'riskScore', version: '3', output: { type: 'object', properties: { score: { type: 'integer' }, words: { type: 'array', items: { type: 'string' } } }, required: ['score', 'words'] }, with: { letter: '${input.letter}', weight: 2 }, retry: { attempts: 2, wait: '1s' }, timeout: '5s', on_failure: 'stop' },
      { id: 'count', title: 'Count', kind: 'code', connection: 'own', function: 'count', version: '1', output: { type: 'integer' } },
      { id: 'more', title: 'More', kind: 'workflow', when: '${steps.score.output.score} > ${steps.count.output}', workflow: 'other', with: { letterId: '${input.letterId}' } },
      { id: 'done', title: 'Done', kind: 'end', result: 'done', message: '${steps.more.output}' },
    ])
    // the format says what a "wait" may hold, with the line of the step
    const [problem] = wrong((w) => {
      w.wait('both', { for: '1h', until: '${input.x}' } as never)
      w.end('done')
    })
    expect(problem).toMatchObject({ file: 'workflows/w.yaml', path: ['steps', 0], message: 'A "wait" has exactly one of "for", "until" and "event". Here are "for" and "until".' })
    expect(lineOf(problem!.source)).toBe("w.wait('both', { for: '1h', until: '${input.x}' } as never)")
  })

  test('a workflow can use itself as a step, through a function', () => {
    const again: WorkflowEntry<Input> = workflow('again', SPEC, (w) => {
      w.workflow('once-more', () => again, { letterId: w.input.letterId, letter: w.input.letter }, { when: w.input.urgent })
      w.end('done')
    })
    expect(built([again]).package.workflows.again!.steps[0]).toEqual({ id: 'once-more', title: 'Once more', kind: 'workflow', when: '${input.urgent}', workflow: 'again', with: { letterId: '${input.letterId}', letter: '${input.letter}' } })
  })

  test('steps of "onFailure" are steps like the others', () => {
    const made = flow((w) => {
      w.action('book', bookRefund, { invoiceId: 'INV-1', amount: '1.00' }, {
        onFailure: {
          steps: (f) => {
            const answer = f.ask('ask', { to: role('finance-lead'), question: `What now, ${f.input.letterId}?`, form: [{ id: 'note', label: 'What now?', kind: 'text' }], deadline: '48h' })
            f.end('gave-up', { state: 'failed', message: answer.output.note })
          },
          then: 'stop',
        },
      })
      w.end('booked')
    })
    expect(made.steps[0]!.on_failure).toEqual({
      steps: [
        { id: 'ask', title: 'Ask', kind: 'ask', to: 'role:finance-lead', question: 'What now, ${input.letterId}?', form: [{ id: 'note', label: 'What now?', kind: 'text' }], deadline: '48h' },
        { id: 'gave-up', title: 'Gave up', kind: 'end', result: 'gave-up', state: 'failed', message: '${steps.ask.output.note}' },
      ],
      then: 'stop',
    })
  })

  test('a step is found again by its line in the code, also inside a branch', () => {
    const made = built([workflow('w', SPEC, (w) => {
      w.read('first', getInvoice, { invoiceId: 'a' })
      w.choose('way', w.input.urgent, {
        yes: (b) => {
          b.read('inside', getInvoice, { invoiceId: 'b' })
        },
      })
      w.end('done')
    })])
    const at = (...path: (string | number)[]) => lineOf(made.sourceOf('workflows/w.yaml', path))
    expect(at('steps', 0)).toBe("w.read('first', getInvoice, { invoiceId: 'a' })")
    expect(at('steps', 0, 'with', 'invoiceId')).toBe("w.read('first', getInvoice, { invoiceId: 'a' })")
    expect(at('steps', 1)).toBe("w.choose('way', w.input.urgent, {")
    expect(at('steps', 1, 'branches', 0, 'steps', 0)).toBe("b.read('inside', getInvoice, { invoiceId: 'b' })")
    expect(at('steps', 2, 'result')).toBe("w.end('done')")
    expect(at()).toBe("const made = built([workflow('w', SPEC, (w) => {")
    expect(at('deadline')).toBe("const made = built([workflow('w', SPEC, (w) => {")
  })
})

describe('what JavaScript decides, and what the case decides', () => {
  test('a loop of JavaScript that makes ten steps: ten steps, in the order of the loop', () => {
    const made = flow((w) => {
      let before: { id: string } | undefined
      for (let round = 0; round < 10; round++) before = w.read(`look-${round}`, getInvoice, { invoiceId: `INV-${round}` }, before && round % 2 === 0 ? { after: [before.id] } : {})
      w.end('done')
    })
    expect(made.steps).toHaveLength(11)
    expect(made.steps.slice(0, 10).map(({ id, with: input }) => `${String(id)} ${(input as { invoiceId: string }).invoiceId}`)).toEqual(Array.from({ length: 10 }, (_, round) => `look-${round} INV-${round}`))
    expect(made.steps[2]).toEqual({ id: 'look-2', title: 'Look 2', kind: 'read', after: ['look-1'], read: 'get-invoice', with: { invoiceId: 'INV-2' } })
    expect(made.steps[3]).toEqual({ id: 'look-3', title: 'Look 3', kind: 'read', read: 'get-invoice', with: { invoiceId: 'INV-3' } })
  })

  test('a loop that gives every round the same id is named, with both lines and what to do', () => {
    const [problem, ...more] = wrong((w) => {
      for (let round = 0; round < 10; round++) w.read('look', getInvoice, { invoiceId: `INV-${round}` })
      w.end('done')
    })
    expect(more).toEqual([])
    expect(problem!.message).toMatch(/^The workflow "w": The id "look" is there twice in this workflow: at .*workflow\.test\.ts:(\d+) and at .*workflow\.test\.ts:\1\. Every step has its own, also inside other steps\. In a loop, put the number of the round into the id: `look-\$\{index\}`\.$/)
    expect(lineOf(problem!.source)).toBe("for (let round = 0; round < 10; round++) w.read('look', getInvoice, { invoiceId: `INV-${round}` })")
  })

  test('the same id in two branches, and an end with the result of another end', () => {
    const [problem] = wrong((w) => {
      w.choose('way', w.input.urgent, {
        yes: (b) => b.read('look', getInvoice, { invoiceId: 'a' }),
        no: (b) => {
          b.read('look', getInvoice, { invoiceId: 'b' })
        },
      })
      w.end('done')
    })
    expect(problem!.message).toContain('The id "look" is there twice in this workflow')
    expect(lineOf(problem!.source)).toBe("b.read('look', getInvoice, { invoiceId: 'b' })")
    // two ends with one result: each needs its own id
    expect(wrong((w) => { w.end('refused', { when: w.input.urgent }); w.end('refused') })[0]!.message).toContain('The id "refused" is there twice in this workflow')
    expect(flow((w) => { w.end('refused', { id: 'refused-fast', when: w.input.urgent }); w.end('refused') }).steps.map(({ id, result }) => `${String(id)}=${String(result)}`)).toEqual(['refused-fast=refused', 'refused=refused'])
  })

  test('"if" on a value of the case inside the function of a workflow is found, with its line', () => {
    const [sign, ...more] = wrong((w) => {
      const facts = w.agent('read-letter', reader, { letter: w.input.letter })
      // @ts-expect-error a value of the case is no number of JavaScript
      if (facts.output.amount > 500) w.end('large')
      w.end('small')
    })
    expect(more).toEqual([])
    expect(sign!.message).toStartWith('The workflow "w": A sign of JavaScript (such as >, <, +, - or ==) does not work on a value of the case.')
    expect(lineOf(sign!.source)).toBe("if (facts.output.amount > 500) w.end('large')")

    const [truth] = wrong((w) => {
      const facts = w.agent('read-letter', reader, { letter: w.input.letter })
      if (facts.output.urgent) w.end('fast')
      w.end('slow')
    })
    expect(truth!.message).toStartWith('The workflow "w": "${steps.read-letter.output.urgent}" was looked at here and is not part of the result. JavaScript decides "if", "&&", "||", "!" and "? :" at once, when the package is built')
    expect(truth!.message).toEndWith('Write .and(...), .or(...) and .not() in an expression, and the step "choose" in a workflow. If the value is only not needed, take it out.')
    // the line on which the code looked at the value
    expect(lineOf(truth!.source)).toBe("if (facts.output.urgent) w.end('fast')")

    // the same inside a branch
    const [inside] = wrong((w) => {
      w.choose('way', w.input.urgent, {
        yes: (b) => {
          const found = b.read('look', getInvoice, { invoiceId: 'a' })
          if (found.output.status.is('paid')) b.end('paid')
        },
      })
      w.end('done')
    })
    expect(inside!.message).toStartWith('The workflow "w": "${steps.look.output.status} == "paid"" was looked at here and is not part of the result.')
    expect(lineOf(inside!.source)).toBe("if (found.output.status.is('paid')) b.end('paid')")
  })

  test('a value that is used first and looked at later is named with the line of the last look', () => {
    const [problem] = wrong((w) => {
      const facts = w.agent('read-letter', reader, { letter: w.input.letter })
      w.read('look', getInvoice, { invoiceId: 'a' }, { when: facts.output.urgent })
      if (facts.output.urgent) w.end('fast')
      w.end('slow')
    })
    expect(problem!.message).toStartWith('The workflow "w": "${steps.read-letter.output.urgent}" was looked at here and is not part of the result.')
    expect(lineOf(problem!.source)).toBe("if (facts.output.urgent) w.end('fast')")
  })

  test('a step written with the steps of the list around it is refused: it would stand after the branch, not in it', () => {
    const [problem, ...more] = wrong((w) => {
      w.choose('way', w.input.urgent, {
        yes: () => {
          w.read('look', getInvoice, { invoiceId: 'a' })
        },
      })
      w.end('done')
    })
    expect(more).toEqual([])
    expect(problem!.message).toBe('The workflow "w": The step "look" is written inside the function of a branch, a loop or "onFailure", with the steps of the list around it. So it would stand after that step and not in it. Use the argument of the inner function: (b) => { b.read(…) }.')
    expect(lineOf(problem!.source)).toBe("w.read('look', getInvoice, { invoiceId: 'a' })")
    // the values of the list around it are there for the inner steps, as before
    expect(flow((w) => {
      const found = w.read('look', getInvoice, { invoiceId: w.input.letterId })
      w.each('lines', found.output.lines, { atOnce: 1, max: 5 }, (b) => { b.read('again', getInvoice, { invoiceId: w.input.letterId }, { when: found.output.status.is('open') }) })
      w.end('done')
    }).steps[1]).toMatchObject({ steps: [{ id: 'again', when: '${steps.look.output.status} == "open"', with: { invoiceId: '${input.letterId}' } }] })
    // and a builder that was kept for later takes nothing
    let kept: W | undefined
    built([workflow('first', SPEC, (w) => { kept = w; w.end('done') })])
    expect(() => kept!.end('late')).toThrow('The step "late" is written after the function that describes its list has ended. Every step is written while that function runs: keep nothing of "w" or "b" for later.')
  })

  test('a branch can give back the step around its own branches', () => {
    const made = flow((w) => {
      const outer = w.choose('outer', w.input.urgent, {
        yes: (b) => b.choose('inner', '${input.letter} == ""', { yes: (c) => c.read('look', getInvoice, { invoiceId: 'a' }), no: (c) => c.end('empty') }),
        no: (b) => b.parallel('both', { branches: { one: (c) => c.read('one', getInvoice, { invoiceId: 'b' }) } }),
      })
      w.end('done', { message: `${outer.yes.yes.output.status} ${outer.no.branches.one.output.status}` })
    })
    expect(made.steps[1]).toMatchObject({ message: '${steps.look.output.status} ${steps.one.output.status}' })
    expect((made.steps[0] as { branches: { steps: { id: string }[] }[] }).branches[0]!.steps.map(({ id }) => id)).toEqual(['inner'])
  })

  test('what JavaScript knows when the package is built may decide: a flag of the project', () => {
    const steps = (withCheck: boolean) => flow((w) => {
      if (withCheck) w.read('look', getInvoice, { invoiceId: 'a' })
      w.end('done')
    }).steps.map(({ id }) => id)
    expect(steps(true)).toEqual(['look', 'done'])
    expect(steps(false)).toEqual(['done'])
  })

  test('an "async" function is refused: a workflow waits for nothing while it is written down', async () => {
    const pending: Promise<unknown>[] = []
    const message = (steps: unknown) => wrong(steps as (w: W) => void)[0]!.message
    expect(message(async (w: W) => { w.end('done') })).toBe('The workflow "w": The function of "steps" is "async" or gives a promise. A workflow is written down at once and waits for nothing: take "async" and "await" out. What takes time in a run is a step.')
    expect(message((w: W) => { w.choose('c', w.input.urgent, { yes: ((b: W) => { const made = Promise.resolve(b.end('x')); pending.push(made); return made }) as never }) })).toStartWith('The workflow "w": The function of "the steps of the branch "yes"" is "async" or gives a promise.')
    await Promise.all(pending)
  })
})

describe('what a workflow cannot be', () => {
  const message = (steps: (w: W) => unknown, more: object = {}) => wrong(steps, more)[0]!.message

  test('fields in the words of the format, and fields that are not there', () => {
    expect(message((w) => w.end('done'), { time_zone: 'UTC' })).toBe('The workflow "w": A workflow has no field "time_zone". Write "timeZone".')
    expect(message((w) => { w.read('look', getInvoice, { invoiceId: 'a' }, { on_failure: 'stop' } as never) })).toBe('The workflow "w": The step "look" (read) has no field "on_failure". Write "onFailure".')
    expect(message((w) => { w.rule('decide', refundAllowed, { amount: '1.00', status: 'paid' }, { retry: { attempts: 2, wait: '1s' } } as never) })).toBe('The workflow "w": The step "decide" (rule) has no field "retry". Its fields are: title, description, after, when, onFailure.')
    expect(message((w) => { w.read('look', getInvoice, { invoiceId: 'a' }, { retry: { attempts: 2, wait: '1s', error: 'any_error' } } as never) })).toBe('The workflow "w": "retry" of the step "look" has no field "error". Did you mean "errors"? Its fields are: attempts, wait, errors.')
    expect(message((w) => { w.read('look', getInvoice, { invoiceId: 'a' }, { onFailure: { steps: () => {}, than: 'stop' } } as never) })).toBe('The workflow "w": "onFailure" of the step "look" has no field "than". Did you mean "then"? Its fields are: steps, then.')
    expect(message((w) => { w.choose('ways', { branches: { a: { when: 'true', steps: (b: W) => b.end('x') } }, otherwise: { titel: 'No', steps: (b: W) => b.end('y') } } as never) })).toBe('The workflow "w": "otherwise" of the step "ways" has no field "titel". Did you mean "title"? Its fields are: title, steps.')
    expect(message((w) => { w.end('done', { onFailure: 'stop' } as never) })).toStartWith('The workflow "w": The end "done" has no field "onFailure". Its fields are: id, title, description, after, when, state, message.')
    expect(message((w) => { w.ask('ask', { to: role('a'), question: 'What?', deadline: '1h', form: [{ id: 'note', label: 'Why?', kind: 'text', max_length: 5 } as never] }) })).toBe('The workflow "w": A field of the form of the step "ask" has no field "max_length". Write "maxLength".')
    expect(message((w) => w.end('done'), { triggers: [{ id: 'a', kind: 'manual', case_key: 'x' }] })).toBe('The workflow "w": A trigger has no field "case_key". Write "caseKey".')
    expect(message((w) => w.end('done'), { case: { key: 'x', keeps: '1d' } })).toBe('The workflow "w": "case" has no field "keeps". Did you mean "keep"? Its fields are: key, keep, again, class.')
  })

  test('what is wrong in the description itself has the line of workflow(), and never the line that called build()', () => {
    const description = workflow('w', { ...SPEC, time_zone: 'UTC' } as never, (w) => w.end('done'))
    const outcome = build(agentPackage({ ...HEAD, contents: [description] }))
    expect(outcome.ok ? [] : outcome.problems.map(({ source }) => lineOf(source))).toEqual(["const description = workflow('w', { ...SPEC, time_zone: 'UTC' } as never, (w) => w.end('done'))"])
  })

  test('what is missing', () => {
    expect(problems([workflow('w', { timeZone: 'UTC' } as never, (w) => w.end('done'))])[0]!.message).toBe('The workflow "w": "case", "input", "deadline" are missing. Every one of them has to be said, also when the answer is "none".')
    expect(problems([workflow('w', SPEC, undefined as never)])[0]!.message).toBe('The workflow "w": The third argument of workflow() is the function that writes the steps down: (w) => { w.agent(…); w.end(…) }.')
    expect(message((w) => { w.ask('ask', { to: role('a'), question: 'What?' } as never) })).toBe('The workflow "w": "form", "deadline" are missing. Every one of them has to be said, also when the answer is "none".')
    expect(message((w) => { w.choose('c', w.input.urgent, {} as never) })).toStartWith('The workflow "w": The step "c" decides: w.choose(\'c\', condition, { yes: (b) => …, no: (b) => … })')
    expect(message((w) => { w.choose('c', { branches: { a: { steps: (b: W) => b.end('x') } as never } }) })).toBe('The workflow "w": "when" is missing. Every one of them has to be said, also when the answer is "none".')
    expect(message((w) => { w.code('c', { connection: 'own', function: 'f' } as never) })).toBe('The workflow "w": "version", "output" are missing. Every one of them has to be said, also when the answer is "none".')
    expect(message((w) => { w.read(undefined as never, getInvoice, { invoiceId: 'a' }) })).toBe('The workflow "w": The first argument of a step is its id, a text such as "read-letter". This is undefined.')
    // a workflow without a step: the format says it
    expect(wrong(() => {})[0]).toMatchObject({ file: 'workflows/w.yaml', path: ['steps'] })
  })

  test('what a step names has to be an entry of the right kind', () => {
    expect(message((w) => { w.read('look', bookRefund as never, { invoiceId: 'a' }) })).toBe('The workflow "w": "the read of the step "look"" needs a read, and "book-refund" is an action.')
    expect(message((w) => { w.agent('think', 'reader' as never, { letter: 'a' }) })).toStartWith('The workflow "w": "the agent of the step "think"" names an entry of the package, and this is the text "reader". Give the value that')
    expect(message((w) => { w.action('book', undefined as never, { invoiceId: 'a', amount: '1.00' }) })).toStartWith('The workflow "w": "the action of the step "book"" names an entry of the package, and this is undefined. When two files import each other')
  })

  test('the types refuse what the kit refuses', () => {
    const typed = () => workflow('typed', SPEC, (w) => {
      const facts = w.agent('read-letter', reader, { letter: w.input.letter })
      // @ts-expect-error the agent needs "letter"
      w.agent('a', reader, {})
      // @ts-expect-error the input of the workflow has no such field
      w.read('b', getInvoice, { invoiceId: w.input.nope })
      // @ts-expect-error the Runtime writes in who the run works for, and no step does
      w.action('for-somebody', askedFor, { invoiceId: 'a', askedBy: 'hans@example.test' })
      w.action('for-the-person', askedFor, { invoiceId: 'a' })
      // @ts-expect-error an amount is no true or false
      w.rule('c', refundAllowed, { amount: facts.output.urgent, status: 'paid' })
      // @ts-expect-error "refunded" is not one of the values of "status"
      w.rule('d', refundAllowed, { amount: facts.output.amount, status: 'refunded' })
      // @ts-expect-error the output of the agent has no such field
      w.end('e', { message: facts.output.nope })
      // @ts-expect-error a rule has no retry
      w.rule('f', refundAllowed, { amount: '1.00', status: 'paid' }, { retry: { attempts: 2, wait: '1s' } })
      // @ts-expect-error a duration has a unit
      w.wait('g', { for: '2' })
      // @ts-expect-error a read is no action
      w.action('h', getInvoice, { invoiceId: 'a' })
      w.choose('i', facts.output.urgent, {
        // @ts-expect-error inside a branch the input of the workflow has the same fields
        yes: (b) => b.read('j', getInvoice, { invoiceId: b.input.nope }),
      })
    })
    expect(typeof typed).toBe('function')
  })
})
