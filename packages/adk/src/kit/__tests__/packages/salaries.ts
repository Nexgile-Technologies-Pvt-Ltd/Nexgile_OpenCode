/**
 * packages/agent-spec/fixtures/v1/salaries in TypeScript: files and values that come and go encrypted. The keys stand in the area, under the names
 * that the steps say. The tests encrypt and sign their input themselves, with keys that are made up.
 */
import { action, agent, agentPackage, date, decimal, file, integer, list, money, object, policy, read, role, testCase, text, workflow } from '@nexgile/adk'

const LEAD = role('payroll-lead')
const APPROVED = { state: 'approved', source: { kind: 'person', ref: 'Mia Berg' }, owner: LEAD, valid: { from: '2027-01-01', until: null } } as const
const EUROS = decimal({ currency: 'EUR' })
const MONTH = text({ minLength: 7, maxLength: 7 })

const salaryMonth = object('salary-month', { title: 'Salaries of a month', key: ['month'], fields: { month: text({ title: 'Month' }), people: 'integer', gross: EUROS }, ...APPROVED })

const getConfirmation = read('get-confirmation', {
  title: 'Read the confirmation of a month', object: salaryMonth, connection: 'provider', call: { method: 'GET', path: '/confirmations/{month}' }, input: { month: MONTH }, output: { status: 'text' }, ...APPROVED,
})
const confirmSalaries = action('confirm-salaries', {
  title: 'Confirm the sums of a month',
  object: salaryMonth,
  connection: 'provider',
  call: { method: 'POST', path: '/confirmations' },
  input: { month: MONTH, people: integer({ minimum: 0 }), gross: EUROS, net: EUROS, signature: text({ maxLength: 1000 }) },
  output: { status: 'text' },
  effect: 'final',
  key: ({ input }) => [input.month],
  keySentAs: { header: 'Idempotency-Key' },
  check: { read: getConfirmation, expect: ({ output }) => output.status.is('confirmed') },
  limit: { countOf: 'actions', max: 2, per: 'day', for: 'workflow' },
  approval: { when: 'never', reason: 'It says only what the provider has sent, and changes no salary.' },
  ...APPROVED,
})

const noteWriter = agent('note-writer', {
  title: 'Writer of notes',
  role: 'You work in the payroll office.',
  instructions: 'Write one sentence for the books that says which payment was booked, and when.',
  model: 'main',
  mode: 'read',
  tools: [],
  input: { number: text({ maxLength: 60 }), booked: 'date' },
  output: { note: text({ maxLength: 300 }) },
  budget: { money: money('0.05', 'EUR') },
  maxModelCalls: 3,
})

export const takeSalaries = workflow(
  'take-salaries',
  {
    title: 'Take the salaries of a month',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.month, keep: '90d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-the-provider', kind: 'api' }],
    input: { month: text({ title: 'Month', minLength: 7, maxLength: 7 }), file: file({ title: 'The encrypted file of the provider' }) },
    deadline: '1d',
  },
  (w) => {
    const { month } = w.input
    const open = w.decrypt('open', {
      title: 'Open the file',
      description: 'It opens only when the provider has signed it.',
      file: w.input.file,
      way: 'openpgp',
      key: 'salary-pgp',
      signedBy: 'provider-pgp',
      fileName: `Salaries ${month}.csv`,
      onFailure: {
        steps: (f) => f.end('not-opened', { title: 'The file cannot be opened', state: 'failed', message: `The salaries of ${month} are not encrypted for us, or the provider has not signed them.` }),
        then: 'stop',
      },
    })
    const sums = w.data(
      'sums',
      (data) => {
        const people = data.rows('people', open.output.file, {
          number: { heading: 'Personnel number' }, name: { heading: 'Name' }, iban: { heading: 'IBAN', optional: true }, gross: { heading: 'Gross', type: 'decimal' }, net: { heading: 'Net', type: 'decimal' },
        }, { language: 'de' })
        return { people, gross: people.sum('gross'), net: people.sum('net') }
      },
      { title: 'Take the rows and add them up' },
    )
    const lock = w.encrypt('lock', {
      title: 'Encrypt the account numbers',
      description: 'Whoever opens the table reads everything else in it.',
      value: sums.output.people,
      fields: ['iban'],
      way: 'aes-256-gcm',
      key: 'salary-table',
      boundTo: `salaries ${month}`,
    })
    const table = w.writeFile('table', {
      title: 'Write the table', name: `Salaries ${month}`, rows: lock.output.value, columns: [{ field: 'number', heading: 'Number' }, { field: 'iban', heading: 'Account' }, { field: 'net', heading: 'Net' }], as: 'csv',
    })
    const forBank = w.encrypt('for-bank', {
      title: 'Encrypt the table for the bank',
      description: 'The bank can open it, and so can the auditors.',
      when: sums.output.people.length().above(0),
      file: table.output.file,
      way: 'openpgp',
      key: 'bank-pgp',
      moreKeys: ['audit-pgp'],
      signWith: 'salary-pgp',
      fileName: `Bank ${month}.csv.pgp`,
    })
    const answer = w.data('answer', () => ({ month, people: sums.output.people.length(), gross: sums.output.gross, net: sums.output.net }), { title: 'What the provider is told' })
    const signed = w.sign('sign', { title: 'Sign the answer', after: [answer, forBank], value: answer.output, way: 'ed25519', key: 'our-signature', layout: { as: 'jws' } })
    const { people, gross, net } = answer.output
    w.action('confirm', confirmSalaries, { month, people, gross, net, signature: signed.output.signature }, {
      title: 'Confirm the sums',
      onFailure: {
        steps: (f) => f.end('not-told', { title: 'The provider was not told', state: 'failed', message: `The provider did not take the sums of ${month}. The table for the bank is written.` }),
        then: 'stop',
      },
    })
    w.end('taken', { title: 'The salaries are taken' })
    return { people, gross, net, rows: lock.output.value, for_bank: forBank.output.file, locked_with: lock.output.key, signed_by: open.output.signedBy }
  },
)

export const takeReceipt = workflow(
  'take-receipt',
  {
    title: 'Take the receipt of the bank',
    timeZone: 'Europe/Berlin',
    case: { key: ({ input }) => input.month, keep: '90d' },
    triggers: [{ id: 'by-hand', kind: 'manual' }, { id: 'from-the-bank', kind: 'api' }],
    input: {
      month: text({ title: 'Month', minLength: 7, maxLength: 7 }),
      receipt: text({ title: 'The encrypted receipt', minLength: 1, maxLength: 20_000 }),
      signature: text({ title: 'Its signature', minLength: 1, maxLength: 200 }),
    },
    deadline: '1d',
  },
  (w) => {
    const { month, receipt, signature } = w.input
    const right = w.checkSignature('is-right', { title: 'Is the signature right?', value: receipt, signature, way: 'hmac-sha256', key: 'bank-signature', layout: { as: 'hex' } })
    w.end('refused', { title: 'Somebody has changed it', when: right.output.valid.not(), state: 'failed', message: 'The signature of the bank is not right.' })
    const open = w.decrypt('open', {
      title: 'Open the receipt',
      value: receipt,
      way: 'aes-256-gcm',
      key: 'bank-box',
      // The bank writes the tag before the text, and all of it in hex
      layout: { as: 'hex', order: ['nonce', 'tag', 'text'] },
      boundTo: `receipt ${month}`,
      output: { number: text({ maxLength: 60 }), booked: date(), account: 'text', amount: EUROS },
      agentsMayRead: ['number', 'booked'],
    })
    const { number, booked, amount } = open.output.value
    const note = w.agent('note', noteWriter, { number, booked }, { title: 'Write a sentence for the books' })
    w.end('booked', { title: 'The payment is booked' })
    return { note: note.output.note, amount }
  },
)

export const takeAccounts = workflow(
  'take-accounts',
  {
    title: 'Take new account numbers',
    timeZone: 'Europe/Berlin',
    case: { key: '${run.id}', keep: '30d' },
    triggers: [{ id: 'from-the-portal', kind: 'api' }],
    input: {
      changes: list(
        { number: text({ title: 'Personnel number', maxLength: 40 }), iban: text({ title: 'The encrypted account number', maxLength: 2000 }), signature: text({ title: 'The signature of the portal', maxLength: 200 }) },
        { title: 'Who has a new account', minItems: 1, maxItems: 1000 },
      ),
    },
    deadline: '1d',
  },
  (w) => {
    const right = w.checkSignature('is-right', { title: 'Has the portal signed each one?', value: w.input.changes, fields: ['number', 'iban'], way: 'ed25519', key: 'portal-signature' })
    w.end('refused', { title: 'Some are not from the portal', when: right.output.wrong.length().above(0), state: 'failed', message: 'One of the signatures is not right.' })
    const open = w.decrypt('open', { title: 'Open the account numbers', value: w.input.changes, fields: ['iban'], way: 'rsa-oaep-256', key: 'new-accounts' })
    w.end('taken', { title: 'The new accounts are there' })
    return { accounts: open.output.value }
  },
)

const BOX = { way: 'aes-256-gcm', key: 'bank-box', layout: { as: 'hex', order: ['nonce', 'tag', 'text'] }, boundTo: 'receipt 2027-01' } as const
const tests = [
  testCase('taken', {
    title: 'The file of the provider is opened, added up and confirmed',
    workflow: takeSalaries,
    at: '2027-02-01T09:00:00Z',
    input: { month: '2027-01', file: { name: 'salaries.csv', text: 'Personnel number;Name;IBAN;Gross;Net\n1001;Jo Vale;DE89 3704 0044 0532 0130 00;4.200,00;2.710,15\n1002;Kim Alder;;3.950,50;2.544,20\n' } },
    protect: [{ at: 'file', do: 'encrypt', way: 'openpgp', key: 'salary-pgp', moreKeys: ['audit-pgp'], signWith: 'provider-pgp' }],
    expect: {
      result: 'taken',
      output: [
        'not is_missing(${output.people}) and ${output.people} == 2',
        'not is_missing(${output.gross}) and ${output.gross} == 8150.50',
        'not is_missing(${output.net}) and ${output.net} == 5254.35',
        'not is_missing(${output.rows}) and not contains(join(pick(where(${output.rows}, "iban"), "iban"), " "), "DE89")',
      ],
      actions: [{ action: confirmSalaries, times: 1, with: { month: '2027-01', people: 2 } }],
    },
  }),
  testCase('not-signed', {
    title: 'A file that the provider has not signed is not opened',
    workflow: takeSalaries,
    input: { month: '2027-01', file: { name: 'salaries.csv', text: 'Personnel number;Name;IBAN;Gross;Net\n1001;Jo Vale;;1,00;1,00\n' } },
    protect: [{ at: 'file', do: 'encrypt', way: 'openpgp', key: 'salary-pgp' }],
    expect: { result: 'not-opened', actions: [{ action: confirmSalaries, times: 0 }] },
  }),
  testCase('booked', {
    title: 'The receipt of the bank is right',
    workflow: takeReceipt,
    input: { month: '2027-01', receipt: '{"number":"R-17","booked":"2027-01-29","account":"DE89 3704 0044 0532 0130 00","amount":"5254.35"}', signature: '-' },
    protect: [{ at: 'receipt', do: 'encrypt', ...BOX }, { at: 'signature', do: 'sign', of: 'receipt', way: 'hmac-sha256', key: 'bank-signature', layout: { as: 'hex' } }],
    expect: { result: 'booked', output: ['not is_missing(${output.amount}) and ${output.amount} == 5254.35'] },
  }),
  testCase('changed', {
    title: 'A receipt with another signature goes no further',
    workflow: takeReceipt,
    input: { month: '2027-01', receipt: '{"number":"R-17","booked":"2027-01-29","account":"DE89 3704 0044 0532 0130 00","amount":"1.00"}', signature: '6e6f74207269676874' },
    protect: [{ at: 'receipt', do: 'encrypt', ...BOX }],
    expect: { result: 'refused' },
  }),
  testCase('new-accounts', {
    title: 'Two people have a new account',
    workflow: takeAccounts,
    input: { changes: [{ number: '1001', iban: 'DE89 3704 0044 0532 0130 00', signature: '-' }, { number: '1002', iban: 'AT61 1904 3002 3457 3201', signature: '-' }] },
    protect: [{ at: 'changes', do: 'encrypt', way: 'rsa-oaep-256', key: 'new-accounts', fields: ['iban'] }, { at: 'changes', do: 'sign', way: 'ed25519', key: 'portal-signature', fields: ['number', 'iban'] }],
    expect: {
      result: 'taken',
      output: [
        'not is_missing(${output.accounts}) and len(${output.accounts}) == 2',
        'not is_missing(${output.accounts}) and join(pick(${output.accounts}, "iban"), ", ") == "DE89 3704 0044 0532 0130 00, AT61 1904 3002 3457 3201"',
      ],
    },
  }),
  testCase('one-is-not-signed', {
    title: 'One of the changes does not come from the portal',
    workflow: takeAccounts,
    input: { changes: [{ number: '1001', iban: 'DE89 3704 0044 0532 0130 00', signature: 'AAAA' }] },
    protect: [{ at: 'changes', do: 'encrypt', way: 'rsa-oaep-256', key: 'new-accounts', fields: ['iban'] }],
    expect: { result: 'refused' },
  }),
]

const payroll = policy(
  'payroll',
  `// The workflow "take-salaries" tells the provider which sums it has found.
permit (
  principal == Workflow::"take-salaries",
  action == Action::"confirm-salaries",
  resource
);
// And it looks whether the provider has taken them.
permit (
  principal == Workflow::"take-salaries",
  action == Action::"get-confirmation",
  resource
);
`,
)

export default agentPackage({
  name: 'salaries',
  version: '1.0.0',
  title: 'Salaries of the provider',
  description:
    'Opens the encrypted salary file of the provider, adds it up, encrypts the account numbers, writes the encrypted file for the bank, and answers with a signature. Two more open the receipt of the bank and the new account numbers of people.',
  owner: LEAD,
  models: { main: {} },
  connections: { provider: { kind: 'http', title: 'The provider that calculates the salaries', access: 'itself' } },
  contents: [takeSalaries, takeReceipt, takeAccounts, payroll, ...tests],
})
