/** An approval or a branch that hangs on a word which an agent writes freely: where the check warns, and where it has to be quiet. */
import { describe, expect, test } from 'bun:test'
import type { Change } from '../examples/index.ts'
import { swap } from '../examples/example.ts'
import { codes, found } from './helpers.ts'

const MOVE = 'ontology/actions/move-delivery.yaml'
const LETTER = 'ontology/actions/send-letter.yaml'
const CLERK = 'agents/clerk.yaml'
const COMPLAINT = 'workflows/complaint.yaml'
const WARNING = `APPROVAL_BY_A_WORD ${MOVE} approval.when`

const FIELDS = `    reason: { type: string, title: Why, maxLength: 200 }
    mail: { type: string, format: email, title: Who wants it }
    pieces: { type: integer, title: How many, minimum: 1, maximum: 100 }
    kind: { type: string, title: Which kind, enum: [letter, pallet] }
    marks: { type: array, title: Marks on it, maxItems: 5, items: { type: string, maxLength: 20 } }
`
/** The dispatcher moves a delivery itself, and writes each of these fields. */
const moves = (when: string): Change[] => [
  swap(MOVE, 'approval: { when: always,', `approval: { when: ${JSON.stringify(when)},`),
  swap(MOVE, '  required: [number, day]\n', `${FIELDS}  required: [number, day, reason, mail, pieces, kind, marks]\n`),
  swap(MOVE, 'day: "${input.day}" }\n  asks_back', 'day: "${input.day}", reason: "${input.reason}", mail: "${input.mail}", pieces: "${input.pieces}", kind: "${input.kind}", marks: "${input.marks}" }\n  asks_back'),
]

describe('an agent writes the word itself', () => {
  for (const when of [
    "${input.reason} == 'strike'",
    "'strike' == ${input.reason}",
    "lower(${input.reason}) == 'strike'",
    "contains(${input.reason}, 'strike')",
    "starts_with(${input.reason}, 'strike')",
    "one_of(${input.reason}, 'strike', 'snow')",
    "not (${input.reason} != 'strike')",
    "${input.pieces} > 20 or ${input.reason} == 'strike'",
    "${input.pieces} > 20 and ${input.reason} == 'strike'",
    "not (${input.pieces} < 20 and ${input.reason} != 'strike')",
    "${input.mail} == 'anna@shop.test'",
    "contains(${input.marks}, 'glass')",
  ]) test(`warns: ${when}`, () => expect(codes('parcels', ...moves(when))).toEqual([WARNING]))

  for (const when of [
    // each word that nobody knows leads to a person
    "${input.reason} != 'holiday'",
    "not (${input.reason} == 'holiday')",
    "not one_of(${input.reason}, 'holiday', 'late')",
    "not contains(${input.reason}, 'holiday')",
    // a number, a day, a choice and a length have one way of writing
    '${input.pieces} > 20',
    '${input.day} == 2027-12-24',
    "${input.kind} == 'pallet'",
    "one_of(${input.kind}, 'pallet')",
    'len(${input.reason}) > 100',
  ]) test(`is quiet: ${when}`, () => expect(codes('parcels', ...moves(when))).toEqual([]))

  test('one warning for all its words', () => {
    const [finding, ...others] = found('parcels', ...moves("${input.reason} == 'strike' or ${input.reason} == 'snow' or ${input.mail} == 'anna@shop.test'"))
    expect(others).toEqual([])
    expect(finding!.message).toBe('A person is asked about "move-delivery" only when "reason" and "mail" have certain words in them, and the agent "dispatcher" writes them freely. The same in other letters or other words goes past the approval.')
  })
})

describe('a step hands on what an agent has written', () => {
  const asks = (when: string) => swap(LETTER, 'approval: { when: never, reason: The workflow lets a person read every answer before. }', `approval: { when: ${JSON.stringify(when)}, by: role:service-lead, deadline: 24h, stand_in: role:service-head }`)
  const warning = `APPROVAL_BY_A_WORD ${LETTER} approval.when`

  test('through the input of another workflow', () => expect(codes('complaints', asks("contains(${input.text}, 'refund')"))).toEqual([warning]))
  test('in the middle of other words', () =>
    expect(codes('complaints', asks("contains(${input.text}, 'refund')"), swap(COMPLAINT, 'text: "${steps.write.output.answer}"', 'text: "Good day. ${steps.write.output.answer}"'))).toEqual([warning]))
  test('not when the word comes from the system that starts the workflow', () => expect(codes('complaints', asks("${input.customerId} == 'C-1'"))).toEqual([]))
  test('not when the agent can only choose', () =>
    expect(codes('complaints', asks("contains(${input.text}, 'refund')"), swap(CLERK, 'answer: { type: string, maxLength: 5000 }', 'answer: { type: string, enum: [refund, sorry] }'))).toEqual([]))
})

describe('a branch goes by what an agent has written', () => {
  const [CHECK, EXPERT] = ['workflows/check-customer.yaml', 'agents/credit-expert.yaml']
  const RELIABLE = "${steps.assess.output.reliable}"
  const when = (condition: string) => swap(CHECK, `${RELIABLE} != 'good'\n`, `${condition}\n`)
  const free = swap(EXPERT, 'enum: [good, unsure, bad] }', 'maxLength: 20 }')
  const warning = `BRANCH_BY_A_WORD ${CHECK} steps[1].branches[0].when`

  for (const condition of [`${RELIABLE} == 'bad'`, `${RELIABLE} != 'good'`, `lower(trim(${RELIABLE})) == 'bad'`, `one_of(${RELIABLE}, 'bad', 'unsure')`, `not ('good' == ${RELIABLE})`]) {
    test(`warns: ${condition}`, () => expect(codes('credit-check', free, when(condition))).toEqual([warning]))
    test(`is quiet when the agent can only choose: ${condition}`, () => expect(codes('credit-check', when(condition))).toEqual([]))
  }
  // a word for nothing stands in no list of values, and words inside a long text are looked for on purpose
  for (const condition of [`${RELIABLE} == 'none'`, `${RELIABLE} == ''`, `contains(${RELIABLE}, 'bad')`, `len(${RELIABLE}) > 10`, `${RELIABLE} == \${input.customerId}`]) {
    test(`is quiet: ${condition}`, () => expect(codes('credit-check', free, when(condition))).toEqual([]))
  }

  test('each item of a list that an agent has written', () => {
    const mark = swap(COMPLAINT, "        title: Mark the invoice\n", `        title: Mark the invoice\n        when: "\${item} == 'INV-1'"\n`)
    expect(codes('complaints', mark)).toEqual([`BRANCH_BY_A_WORD ${COMPLAINT} steps[1].steps[0].when`])
    expect(found('complaints', mark)[0]!.message).toStartWith('This step goes by what the agent "reader" writes into "invoiceIds"')
  })

  test('one warning for a field, with each word', () => {
    const [finding, ...others] = found('credit-check', free, when(`${RELIABLE} == 'bad' or ${RELIABLE} == 'unsure'`))
    expect(others).toEqual([])
    expect(finding!.message).toBe('This branch goes by what the agent "credit-expert" writes into "reliable", and it can write any text there. Only exactly "bad" and "unsure" count: in other letters or other words, the case takes another way, and nobody is told.')
    expect(finding!.fix).toBe('Name the possible values of "reliable" with "enum" in "output" of agents/credit-expert.yaml: then the agent can write no other one.')
  })
})

describe('a large amount goes out in small parts', () => {
  const REFUND = 'ontology/actions/book-refund.yaml'
  const WARNING = `APPROVAL_IN_PARTS ${REFUND} approval`
  const IN_PARTS = ', in_parts: { sum_of: "${input.amount}", currency: EUR, over: "500.00", within: 90d, same: ["${input.invoiceId}"] }'
  const key = (text: string) => swap(REFUND, 'key: ["${input.invoiceId}"]', `key: ${text}`)
  /** Each case pays once. So several letters of one customer are several refunds of the same invoice. */
  const inEachCase = key('["${run.caseId}", "${input.invoiceId}"]')
  const END = 'stand_in: role:finance-head }'
  const parts = (text: string) => swap(REFUND, END, END.replace(' }', `${text} }`))
  const when = (condition: string) => swap(REFUND, 'when: "decimal(${input.amount}) > 500"', `when: ${JSON.stringify(condition)}`)
  const limit = (text: string) => swap(REFUND, 'limit: { sum_of: "${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }', `limit: ${text}`)

  for (const condition of [
    'decimal(${input.amount}) > 500', '${input.amount} >= 500', '500 < ${input.amount}', '500.00 <= decimal(${input.amount})', 'not (${input.amount} <= 500)', 'not (500 >= ${input.amount})',
    "${input.amount} > 500 or ${input.invoiceId} == 'inv-1'", "${input.invoiceId} != 'inv-1' and ${input.amount} > 500",
  ]) {
    test(`warns: ${condition}`, () => expect(codes('refund', inEachCase, when(condition))).toEqual([WARNING]))
    test(`is quiet when they are added up: ${condition}`, () => expect(codes('refund', inEachCase, parts(IN_PARTS), when(condition))).toEqual([]))
  }
  for (const condition of ['${input.amount} < 5', "${input.invoiceId} != 'inv-1'", 'true', '${input.amount} == 500'])
    test(`is quiet: ${condition}`, () => expect(codes('refund', inEachCase, when(condition))).toEqual([]))

  test('is quiet when the package says why several small ones are fine', () =>
    expect(codes('refund', inEachCase, parts(', in_parts: { over: none, reason: The bank adds them up. }'))).toEqual([]))
  test('is quiet when a limit refuses more than that anyway, and not when that counts for each case, or something else', () => {
    const upTo = (max: string, per: string) => limit(`{ sum_of: "\${input.amount}", currency: EUR, max: "${max}", per: ${per}, for: area }`)
    expect(codes('refund', inEachCase, upTo('500.00', 'month'))).toEqual([])
    expect(codes('refund', inEachCase, upTo('500.01', 'month'))).toEqual([WARNING])
    expect(codes('refund', inEachCase, upTo('500.00', 'case'))).toEqual([WARNING])
    expect(codes('refund', inEachCase, limit('{ count_of: actions, max: 1, per: day, for: area }'))).toEqual([WARNING])
  })
  test('is quiet when the same thing is done once at most: the key is what it is found by, and nothing more', () => {
    expect(codes('refund')).toEqual([])
    // what the check looks up is another thing: nobody can tell what there is one of
    expect(codes('refund', swap('ontology/reads/get-refund.yaml', 'connection: ledgerly', 'object: letter\nconnection: ledgerly'))).toContain(WARNING)
    // the refund of one amount, or of one letter: the next one for the same invoice is another refund
    for (const other of ['["${run.caseId}", "${input.invoiceId}"]', '["${input.invoiceId}", "${input.amount}"]', '["${run.caseId}"]', '["lower(${input.invoiceId})"]']) expect(codes('refund', key(other))).toContain(WARNING)
  })
  test('the repair stands in the message, with the field, the currency and the amount of this package', () => {
    const [finding] = found('refund', inEachCase)
    expect(finding).toMatchObject({ severity: 'warning', fix: expect.stringContaining('in_parts: { sum_of: "${input.amount}", currency: EUR, over: "500", within: 30d, same: ["${input.customerId}"] }') })
  })
  test('what stands in it is checked as every expression: another currency, a field that is not there', () => {
    const other = (from: string, to: string) => codes('refund', inEachCase, parts(IN_PARTS.replace(from, to)))
    expect(other('currency: EUR', 'currency: USD')).toEqual([expect.stringContaining('approval.in_parts.sum_of')])
    expect(other('${input.invoiceId}', '${input.customerId}')).toEqual([expect.stringContaining('approval.in_parts.same[0]')])
  })
})

describe('what is for somebody of the company, and waits for somebody of the company', () => {
  const REFUND = 'ontology/actions/book-refund.yaml'
  const WARNING = `APPROVAL_OF_OWN ${REFUND} approval`
  const END = 'stand_in: role:finance-head }'
  const field = (text: string) => swap(REFUND, '    invoiceId: {', `    ${text}\n    invoiceId: {`)
  const isNeeded = [swap(REFUND, 'required: [invoiceId, ', 'required: [employee, invoiceId, '), swap('workflows/refund.yaml', '            with:\n              invoiceId: ${input.invoiceId}\n              amount:', '            with:\n              employee: mia@acme.test\n              invoiceId: ${input.invoiceId}\n              amount:')]
  const says = (text: string) => swap(REFUND, END, END.replace(' }', `, ${text} }`))

  for (const text of [
    'employee: { type: string }', 'employeeEmail: { type: string, format: email }', 'mitarbeiter_id: { type: string }', 'employee_number: { type: integer }', 'colleagues: { type: array, items: { type: string } }',
  ]) test(`warns: ${text}`, () => expect(codes('refund', field(text))).toEqual([WARNING]))
  for (const text of [
    'customer: { type: string }', 'numberOfEmployees: { type: integer }', 'employeeType: { type: string, enum: [new, old] }', 'employedSince: { type: string, format: date }', 'employee: { type: string, from_person: email }',
  ]) test(`is quiet: ${text}`, () => expect(codes('refund', field(text))).toEqual([]))

  test('is quiet when the package says who must not decide, or why people may decide about their own', () => {
    for (const text of ['never_by: ["${input.employee}"]', 'own: { reason: The branch has one person. }']) expect(codes('refund', field('employee: { type: string }'), ...isNeeded, says(text))).toEqual([])
  })
  test('a field that may be missing is said, because without it nobody is asked', () =>
    expect(codes('refund', field('employee: { type: string }'), says('never_by: ["${input.employee}"]'))).toEqual([`may_be_missing ${REFUND} approval.never_by[0]`]))
  test('the message and the repair name the field and who says yes', () => {
    const [finding] = found('refund', field('employee: { type: string }'))
    // without "required" the next look would name that, so both stand here at once
    expect([finding!, found('refund', field('employee: { type: string }'), ...isNeeded)[0]!].map(({ fix }) => fix.includes('"employee" has to stand under "required" of the input'))).toEqual([true, false])
    expect(finding).toMatchObject({ severity: 'warning', message: expect.stringContaining('("employee"), and a person with role:finance-lead says yes to it'), fix: expect.stringContaining('never_by: ["${input.employee}"]') })
  })
  test('what stands in it is checked as every expression', () =>
    expect(codes('refund', says('never_by: ["${input.nobody}"]'))).toEqual([expect.stringContaining('approval.never_by[0]')]))
})

describe('money goes to a bank account that somebody wrote into the input', () => {
  const REFUND = 'ontology/actions/book-refund.yaml'
  const WARNING = `APPROVAL_ANY_ACCOUNT ${REFUND} approval`
  const END = 'stand_in: role:finance-head }'
  const field = (...texts: string[]) => swap(REFUND, '    invoiceId: {', `${texts.map((text) => `    ${text}\n`).join('')}    invoiceId: {`)
  const needed = (names: string) => [
    swap(REFUND, 'required: [invoiceId, ', `required: [${names}, invoiceId, `),
    swap('workflows/refund.yaml', '            with:\n              invoiceId: ${input.invoiceId}\n              amount:', `            with:\n${names.split(', ').map((name) => `              ${name}: \${input.invoiceId}\n`).join('')}              invoiceId: \${input.invoiceId}\n              amount:`),
  ]
  const says = (text: string, when?: string) => [swap(REFUND, END, END.replace(' }', `, ${text} }`)), ...(when === undefined ? [] : [swap(REFUND, 'when: "decimal(${input.amount}) > 500"', `when: ${when}`)])]
  const IBAN = 'iban: { type: string }'

  for (const text of [
    IBAN, 'supplierIban: { type: string }', 'bankAccount: { type: string }', 'bank_account_number: { type: string }', 'kontonummer: { type: string }', 'neue_bankverbindung: { type: string }', 'payee: { type: object, properties: { name: { type: string }, iban: { type: string } } }',
  ]) test(`warns: ${text}`, () => expect(codes('refund', field(text))).toEqual([WARNING]))
  for (const bank of ['routing_number', 'sortCode', 'bic']) test(`warns: the number of an account beside ${bank}`, () => expect(codes('refund', field(`${bank}: { type: string }`, 'account_number: { type: string }'))).toEqual([WARNING]))
  for (const text of [
    'accountNumber: { type: string }', 'accountId: { type: string }', 'bank: { type: string }', 'ibanIsNew: { type: boolean }', 'iban: { type: string, enum: [DE1, DE2] }', 'ibans: { type: array, items: { type: string } }',
  ]) test(`is quiet: ${text}`, () => expect(codes('refund', field(text))).toEqual([]))

  test('is quiet when the package says what has to stay as it was, or why it may go anywhere, or when a person looks at each one', () => {
    const fields = [field(IBAN, 'supplierId: { type: string }'), ...needed('iban, supplierId')]
    for (const text of ['as_before: { to: ["${input.iban}"], for: ["${input.supplierId}"], within: 366d }', 'as_before: { to: anywhere, reason: The bank asks the owner of the account. }']) expect(codes('refund', ...fields, ...says(text))).toEqual([])
    expect(codes('refund', ...fields, ...says('people: 2', 'always'))).toEqual([])
  })
  test('somebody may be asked about another place alone, and about nothing else', () =>
    expect(codes('refund', field(IBAN, 'supplierId: { type: string }'), ...needed('iban, supplierId'), ...says('as_before: { to: ["${input.iban}"], for: ["${input.supplierId}"], within: 366d }', '"false"'))).toEqual([]))
  test('the message and the repair name the account and whose it is', () => {
    const fix = (...texts: string[]) => found('refund', field(...texts))[0]!.fix
    expect(found('refund', field('payee: { type: object, properties: { iban: { type: string } } }', 'vendorNo: { type: integer }'))[0]).toMatchObject({
      severity: 'warning', message: expect.stringContaining('goes to the bank account in "payee.iban"'), fix: expect.stringContaining('as_before: { to: ["${input.payee.iban}"], for: ["${input.vendorNo}"], within: 366d }'),
    })
    expect(fix(IBAN)).toContain('for: ["${input.supplierId}"]')
  })
  test('what stands in it is checked as every expression, and a list is no place', () => {
    expect(codes('refund', ...says('as_before: { to: ["${input.nobody}"], for: ["${input.invoiceId}"], within: 30d }'))).toEqual([expect.stringContaining('approval.as_before.to[0]')])
    expect(codes('refund', field('places: { type: array, items: { type: string } }'), ...needed('places').slice(0, 1), ...says('as_before: { to: ["${input.places}"], for: ["${input.invoiceId}"], within: 30d }'))).toContainEqual(expect.stringContaining('approval.as_before.to[0]'))
  })
})
