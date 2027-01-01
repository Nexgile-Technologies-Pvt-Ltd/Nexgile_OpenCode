/** Values for the tests of this folder: for each kind of file the smallest one that is valid, and one that uses many fields. */
import { PACKAGE_LIMITS as L, type Action, type Agent, type Step, type Workflow } from '../index.ts'

export const digest = `sha256:${'0123456789abcdef'.repeat(4)}`
export const long = (count: number, letter = 'x') => letter.repeat(count)

/** The action of the issue PKG-1, word for word. */
export const bookRefund: Action = {
  id: 'book-refund',
  title: 'Book a refund',
  object: 'invoice',
  connection: 'ledgerly',
  call: { method: 'POST', path: '/refunds' },
  input: { type: 'object', properties: { invoiceId: { type: 'string' }, amount: { type: 'string' } }, required: ['invoiceId', 'amount'] },
  effect: 'final',
  undo: null,
  key: ['${run.caseId}', '${input.invoiceId}'],
  key_sent_as: { header: 'Idempotency-Key' },
  check: { read: 'get-refund', expect: "${output.status} == 'booked'" },
  limit: { sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'agent' },
  approval: { when: 'decimal(${input.amount}) > 500', by: 'role:finance-lead', deadline: '48h', stand_in: 'role:finance-head' },
  state: 'approved',
  source: { kind: 'document', ref: 'refund-policy.pdf', quote: 'Refunds above 500 euros need a second person.' },
  owner: 'role:finance-head',
  valid: { from: '2027-01-01', until: null },
}

export const smallestAgent: Agent = {
  id: 'a',
  title: 'A',
  role: 'R',
  instructions: 'I',
  model: 'main',
  mode: 'read',
  tools: [],
  output: { type: 'object', properties: {} },
  budget: { money: { amount: '0.01', currency: 'EUR' } },
  max_model_calls: 1,
}

export const largestAgent: Agent = {
  id: long(L.id, 'a'),
  title: long(L.title),
  description: long(L.description),
  role: long(L.role),
  instructions: long(L.instructions),
  model: long(L.id, 'm'),
  model_labels: Array.from({ length: L.modelLabels }, (_, index) => `label-${index}`),
  temperature: '2.00',
  top_p: '1.00',
  mode: 'act',
  tools: Array.from({ length: L.tools }, (_, index) => `read:r-${index}`),
  knows: Array.from({ length: L.tools }, (_, index) => `object:o-${index}`),
  skills: Array.from({ length: L.skills }, (_, index) => `s-${index}`),
  input: { type: 'object', properties: Object.fromEntries(Array.from({ length: L.fields }, (_, index) => [`f${index}`, { type: 'string' as const }])) },
  output: { type: 'object', properties: { choice: { type: 'string', enum: Array.from({ length: L.choices }, (_, index) => `c${index}`) } } },
  budget: { money: { amount: `${'9'.repeat(18)}.999999`, currency: 'EUR' }, tokens: L.tokens },
  max_model_calls: L.modelCalls,
  sign_of_life: { question: '?'.repeat(L.signOfLife) },
  max_answer_tokens: L.answerTokens,
  max_tool_calls: L.toolCalls,
  timeout: `${L.days}d`,
  chat: {
    open_to: Array.from({ length: L.openTo }, (_, index) => `role:r-${index}` as const),
    time_zone: 'America/Argentina/ComodRivadavia', keep: `${L.days}d`, max_turns: L.chatTurns,
    budget: { money: { amount: `${'9'.repeat(18)}.999999`, currency: 'EUR' }, tokens: L.tokens },
    history: { last: L.chatHistory, older: 'summary', model: 'main' },
    examples: Array.from({ length: L.chatExamples }, (_, index) => `${index}${'x'.repeat(L.chatExample - 1)}`),
  },
}

const readStep: Step = { kind: 'read', id: 'find', title: 'Find', read: 'get-invoice' }

export const smallestWorkflow: Workflow = {
  id: 'w',
  title: 'W',
  time_zone: 'UTC',
  case: { key: '${input.id}' },
  triggers: [],
  input: { type: 'object', properties: {} },
  steps: [{ kind: 'end', id: 'e', title: 'E', result: 'nothing' }],
  deadline: '1s',
}

/** One step of each kind, with every field that the kind has. */
export const everyStep: Step[] = [
  { kind: 'agent', id: 'read-letter', title: 'Read the letter', description: 'The customer wrote it.', after: [], when: 'true', agent: 'reader', with: { letter: '${input.letter}' }, retry: { attempts: 3, wait: '5s', errors: 'any_error' }, timeout: '5m', on_failure: 'stop' },
  { kind: 'read', id: 'invoice', title: 'Read the invoice', read: 'get-invoice', with: { invoiceId: '${input.invoiceId}' }, retry: { attempts: 2, wait: '1s' }, timeout: '30s', on_failure: 'continue' },
  { kind: 'rule', id: 'decide', title: 'Is it allowed?', rule: 'refund-allowed', with: { amount: '${steps.read-letter.output.amount}' }, on_failure: 'stop' },
  {
    kind: 'choose',
    id: 'allowed',
    title: 'Allowed or not',
    branches: [
      {
        id: 'yes',
        title: 'Allowed',
        when: '${steps.decide.output.allowed}',
        steps: [
          {
            kind: 'action',
            id: 'book',
            title: 'Book the refund',
            action: 'book-refund',
            with: { invoiceId: '${input.invoiceId}', amount: '${steps.read-letter.output.amount}' },
            retry: { attempts: 2, wait: '10s', errors: 'before_effect' },
            timeout: '1m',
            on_failure: { steps: [{ kind: 'ask', id: 'help', title: 'Ask finance', to: 'role:finance-lead', question: 'The refund for ${input.invoiceId} could not be booked. What now?', form: [{ id: 'note', label: 'What do we do?', kind: 'text', required: true }], deadline: '24h', stand_in: 'role:finance-head', give_up: '72h', on_failure: 'stop' }], then: 'stop' },
          },
        ],
      },
    ],
    otherwise: { title: 'Not allowed', steps: [{ kind: 'end', id: 'refused', title: 'Refused', result: 'refused', state: 'done', message: 'No refund for ${input.invoiceId}.' }] },
    on_failure: 'stop',
  },
  { kind: 'parallel', id: 'both', title: 'Both at once', at_once: 2, branches: [{ id: 'one', title: 'One', steps: [{ ...readStep, id: 'one-read' }] }, { id: 'two', title: 'Two', steps: [{ ...readStep, id: 'two-read' }] }], on_failure: 'continue' },
  { kind: 'each', id: 'lines', title: 'Each line', items: '${steps.invoice.output.lines}', at_once: 5, max: 100, steps: [{ ...readStep, id: 'line-read', with: { line: '${item}' } }], output: { price: '${steps.line-read.output.price}' }, on_failure: 'stop' },
  { kind: 'repeat', id: 'again', title: 'Until it is there', until: '${steps.look.output.found}', max: 50, steps: [{ ...readStep, id: 'look' }], output: { found: '${steps.look.output.found}' }, on_failure: 'stop' },
  { kind: 'wait', id: 'a-day', title: 'Wait a day', for: '1d', on_failure: 'stop' },
  { kind: 'wait', id: 'moment', title: 'Wait for the day', until: '${steps.invoice.output.due}' },
  { kind: 'wait', id: 'payment', title: 'Wait for the payment', event: 'payment-received', key: '${input.invoiceId}', deadline: '5d', output: { type: 'object', properties: { amount: { type: 'string', format: 'decimal' } } } },
  {
    kind: 'data', id: 'shape', title: 'Put lines and prices together',
    results: {
      priced: 'merge(${input.lines}, ${steps.invoice.output.prices}, "part = number", "left")',
      answer: { value: 'parse_json(${input.body})', schema: { type: 'object', properties: { ok: { type: 'boolean' } } } },
      dated: { each: '${steps.shape.output.priced}', fields: { day: 'format_date(${item.day}, "dd.MM.yyyy")' }, only: true },
    },
    on_failure: 'continue',
  },
  {
    kind: 'script', id: 'days-late', title: 'Work out the days late', language: 'python', script: 'days-late',
    input: { type: 'object', properties: { due: { type: 'string', format: 'date' } }, required: ['due'] }, with: { due: '${steps.invoice.output.due}' },
    output: { type: 'object', properties: { days: { type: 'integer' } }, required: ['days'] }, limits: { seconds: 5, memory_mb: 128 }, retry: { attempts: 3, wait: '10s' }, on_failure: 'stop',
  },
  {
    kind: 'write-file', id: 'letter', title: 'Write the letter', name: 'Letter to ${steps.invoice.output.supplier}', template: 'claim.docx', with: { invoice: '${steps.invoice.output}', days: 14 },
    as: 'pdf', language: 'de', retry: { attempts: 3, wait: '10s' }, on_failure: 'stop',
  },
  { kind: 'write-file', id: 'note', title: 'Write the note', name: 'Note', content: '# {{number}}\n\n{{free text}}', with: { number: '${steps.invoice.output.id}', text: '${steps.find.output.text}' }, as: 'md' },
  { kind: 'write-file', id: 'list', title: 'Write the list', name: 'Lines', rows: '${steps.invoice.output.lines}', columns: [{ field: 'article', heading: 'Article' }, { field: 'amount' }], as: 'csv' },
  { kind: 'code', id: 'tax', title: 'Compute the tax', connection: 'my-worker', function: 'computeTax', version: '1.2', with: { amount: '${steps.invoice.output.amount}' }, output: { type: 'string', format: 'decimal' }, retry: { attempts: 2, wait: '1s' }, timeout: '10s', on_failure: 'stop' },
  {
    kind: 'classify', id: 'about', title: 'What is it about?', of: { text: '${steps.find.output.text}' }, question: 'What does the customer want?',
    classes: [{ id: 'order', title: 'Order', description: 'Wants to buy something.', examples: ['Please send 200 pieces.'] }, { id: 'other', title: 'Something else', description: 'Everything else.' }],
    model: 'small', votes: 5, set_right: { cases: 200, of: digest, points: [{ said: 60, right: 41 }, { said: 95, right: 88 }] },
    budget: { money: { amount: '0.02', currency: 'EUR' }, tokens: 20_000 }, retry: { attempts: 2, wait: '10s' }, timeout: '1m', on_failure: 'stop',
  },
  { kind: 'rank', id: 'first', title: 'What comes first?', items: '${steps.invoice.output.lines}', by: 'The dearest one first.', max: 100, model: 'small', at_once: 2, budget: { money: { amount: '0.10', currency: 'EUR' } } },
  {
    kind: 'improve', id: 'write', title: 'Write the letter', agent: 'writer', with: { letter: '${steps.find.output.text}' }, score: { judges: ['good-letter', 'polite'] }, good_from: '4.5', at_once: 2, max: 6, without_gain: 2,
    budget: { money: { amount: '0.60', currency: 'EUR' } }, timeout: '5m', on_failure: 'continue',
  },
  { kind: 'improve', id: 'shorten', title: 'Make it short', agent: 'writer', score: { rule: 'letter-points', with: { text: '${output.text}' }, field: 'points' }, good_from: '100', at_once: 1, max: 3, budget: { money: { amount: '0.20', currency: 'EUR' } } },
  {
    kind: 'plan', id: 'offer', title: 'Work out the offer', agent: 'writer', goal: 'One offer with a price for each part.', with: { letter: '${steps.find.output.text}' }, tools: ['read:get-invoice'], at_once: 8, max: 40, rounds: 3,
    worker: { model: 'small', max_model_calls: 5, timeout: '2m', budget: { money: { amount: '0.10', currency: 'EUR' } } }, approval: { to: 'role:finance-lead', deadline: '4h', stand_in: 'role:finance-head' },
    budget: { money: { amount: '2.00', currency: 'EUR' } }, timeout: '10m', on_failure: 'stop',
  },
  {
    kind: 'computer', id: 'prices', title: 'Fetch prices', agent: 'writer', goal: 'Fetch the price of every article.', with: { letter: '${steps.find.output.text}' },
    browser: { connection: 'portal', sites: ['portal.example.com', '*.shop.example.com'], start: 'https://portal.example.com/${input.orderId}', sign_in: 'vault', without_asking: ['Search'] },
    files: true, commands: { seconds: 60, memory_mb: 256 }, ask: { to: 'role:finance-lead', deadline: '4h', stand_in: 'role:finance-head', give_up: '6h' },
    budget: { money: { amount: '1.00', currency: 'EUR' }, tokens: 100_000 }, timeout: '15m', on_failure: 'stop',
  },
  {
    kind: 'workbench', id: 'repair', title: 'Repair the files', agent: 'writer', goal: 'Find the files that do not fit and repair them.', with: { letter: '${steps.find.output.text}' },
    workbench: {
      image: 'node', network: { connection: 'computers', sites: ['files.example.com', '*.cdn.example.com'], packages: { npm: ['typescript', '@acme/*'], pypi: ['pandas', 'uvicorn[standard]'], maven: ['org.apache.commons:commons-lang3', 'org.example:*'] } },
      commands: 100, command_seconds: 300, processors: 2, memory_mb: 1024, disk_mb: 512, keep: '14d', ask: { to: 'role:finance-lead', deadline: '4h', stand_in: 'role:finance-head', give_up: '6h' },
    },
    budget: { money: { amount: '1.00', currency: 'EUR' }, tokens: 100_000 }, timeout: '30m', on_failure: 'stop',
  },
  { kind: 'remember', id: 'keep-last', title: 'Keep how far this run came', name: 'last-letter', key: '${input.orderId}', set: { number: '${steps.invoice.output.amount}' }, only_if: '${kept.last-letter}', on_failure: 'stop' },
  { kind: 'remember', id: 'count', title: 'Count', name: 'count', add: 1 },
  { kind: 'remember', id: 'known', title: 'Was it here before?', name: 'seen', put: '${input.invoiceId}' },
  { kind: 'remember', id: 'look-up', title: 'What is it now?', name: 'count', look: true },
  { kind: 'remember', id: 'begin-again', title: 'Forget it', name: 'seen', forget: '${input.invoiceId}' },
  {
    kind: 'keep-in-knowledge', id: 'keep-solution', title: 'Keep the solution', connection: 'solutions', key: 'ticket-${input.invoiceId}', name: 'Solution of ${input.invoiceId}', text: '# What helped\n\n${steps.invoice.output.status}',
    fields: { country: '${input.country}', tags: ['refund', '${input.invoiceId}'] }, readers: ['role:finance-lead'], hide: ['name', 'email'], then: 'wait', deadline: '3d', on_failure: 'continue',
  },
  { kind: 'keep-in-knowledge', id: 'keep-files', title: 'Keep the files', connection: 'solutions', items: '${input.files}', key: 'file-${index}', file: '${item}', then: 'go_on' },
  { kind: 'keep-in-knowledge', id: 'is-kept', title: 'Is it there?', connection: 'solutions', key: 'ticket-${input.invoiceId}', look: true },
  { kind: 'keep-in-knowledge', id: 'not-any-more', title: 'Take it out', connection: 'solutions', key: 'ticket-${input.invoiceId}', take_out: true },
  {
    kind: 'protect', id: 'open-salaries', title: 'Open the salaries', do: 'decrypt', way: 'openpgp', key: 'salary-pgp', value: '${input.salaries}', signed_by: 'provider-pgp', agents_may_read: ['Personnel number'],
    file_name: 'Salaries ${input.month}.csv', on_failure: 'stop',
  },
  { kind: 'protect', id: 'lock-accounts', title: 'Lock the accounts', do: 'encrypt', way: 'aes-256-gcm', key: 'accounts', value: '${steps.rows.output}', fields: ['iban', 'bank.code'], layout: { as: 'hex', order: ['nonce', 'tag', 'text'] }, bound_to: 'salaries ${input.month}' },
  { kind: 'protect', id: 'for-bank', title: 'For the bank', do: 'encrypt', way: 'openpgp', key: 'bank-pgp', more_keys: ['audit-pgp'], sign_with: 'salary-pgp', value: '${steps.table.output.file}' },
  { kind: 'protect', id: 'open-receipt', title: 'Open the receipt', do: 'decrypt', way: 'rsa-oaep-256', key: 'receipts', value: '${input.receipt}', output: { type: 'object', properties: { number: { type: 'string' } } }, agents_may_read: true },
  { kind: 'protect', id: 'sign-answer', title: 'Sign the answer', do: 'sign', way: 'ed25519', key: 'our-signature', value: '${steps.answer.output}', layout: { as: 'jws' } },
  { kind: 'protect', id: 'is-right', title: 'Is it right?', do: 'check', way: 'hmac-sha256', key: 'bank-signature', value: '${input.receipt}', signature: '${input.signature}', layout: { as: 'hex' } },
  { kind: 'workflow', id: 'tell', title: 'Tell the customer', workflow: 'tell-customer', with: { text: 'Done' }, on_failure: 'continue' },
  { kind: 'end', id: 'done', title: 'Done', result: 'booked' },
]

export const fullWorkflow: Workflow = {
  id: 'refund',
  title: 'Refund a customer',
  description: 'A customer asks for money back.',
  time_zone: 'Europe/Berlin',
  case: { key: '${input.invoiceId}', keep: '30d' },
  triggers: [
    { kind: 'manual', id: 'by-hand', title: 'A person starts it', open_to: ['role:employee', 'role:finance-lead'] },
    { kind: 'api', id: 'from-program', limit: { at_once: 5, per_hour: 100 } },
    { kind: 'event', id: 'from-shop', proof: 'signature', case_key: '${input.orderId}' },
    { kind: 'schedule', id: 'mornings', cron: '0 6 * * 1-5', time_zone: 'America/New_York', when_missed: 'never', input: { invoiceId: 'all' } },
  ],
  input: { type: 'object', properties: { invoiceId: { type: 'string' }, letter: { type: 'string', nullable: true }, orderId: { type: 'string' } }, required: ['invoiceId'] },
  kept: {
    'last-letter': { description: 'How far the last run came', schema: { type: 'object', properties: { number: { type: 'integer' } } }, begin: { number: 0 }, key: '${input.orderId}', keep: '400d' },
    count: { schema: { type: 'integer' }, begin: 0, keep: '30d' },
    seen: { entries: { type: 'string', maxLength: 100 }, keep: '90d' },
  },
  steps: everyStep,
  output: { refundId: '${steps.book.output.refundId}' },
  deadline: '10d',
  on_failure: { steps: [{ kind: 'end', id: 'overdue', title: 'Too late', result: 'overdue', state: 'failed' }] },
}
