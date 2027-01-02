/** Settled cases of the refund example become tests, and every row that gives none says why. */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { filesOf } from '../../../../scripts/check-folder.ts'
import { checkPackage } from '../../../check/index.ts'
import { bytesOf } from '../../../release/bytes.ts'
import { fixture, fixtureRoot, refundUntil } from '../../../schema/__tests__/fixtures.ts'
import { filesOfTest } from '../../../places/index.ts'
import { type AgentPackage, type Json, PACKAGE_LIMITS, type PackageTest, readPart, type Rule, TestFileSchema, TestSchema } from '../../../schema/index.ts'
import { failure } from '../../__tests__/helpers.ts'
import { checkReading, type PastCases, type PastFile, type PastReading, PastReadingSchema, proposeReading, readPastCases, readPastFile, ruleRunner, testOfPastCase } from '../../index.ts'
import { find } from './find.ts'

const pkg = fixture('refund')
const rule = pkg.rules['refund-allowed']!
const secret = 'only for this test'
const fileOf = (text: string): PastFile => {
  const { file } = readPastFile(new TextEncoder().encode(text))
  if (!file) throw new Error('no file')
  return file
}
const RULE = { kind: 'rule', id: 'refund-allowed' } as const
/** How the people of the shop wrote their cases down. */
const OF_RULE: PastReading = {
  tests: RULE,
  input: { amount: { column: 'Betrag' }, status: { column: 'Status', words: { bezahlt: 'paid', offen: 'open' } } },
  decision: { allowed: { column: 'Genehmigt' } },
  day: 'Datum',
  writing: { decimal: ',', days: 'dmy' },
  personal: {},
}
const HEAD = 'Betrag;Status;Genehmigt;Datum\n'
const ofRule = (lines: string, more: Partial<PastReading> = {}, from: AgentPackage = pkg) => readPastCases(from, fileOf(HEAD + lines), { ...OF_RULE, ...more }, { find, secret })
const short = ({ cases, questions, unusable }: PastCases) => ({ cases: cases.map(({ place, input, decision, now }) => [place, input, decision, now?.row ?? now?.message ?? null]), questions: questions.map(({ sides }) => sides.map(({ decision, past }) => [past.place, ...past.also, decision])), unusable: unusable.map(({ place, code, message }) => [place, code, message]) })

const OF_WORKFLOW: PastReading = {
  tests: { kind: 'workflow', id: 'refund' },
  input: { invoiceId: { column: 'invoice' }, letter: { column: 'letter' } },
  decision: { result: { column: 'decision', words: { yes: 'booked', no: 'refused' } } },
  start: { 'ledgerly.invoices.0.invoiceId': { column: 'invoice' }, 'ledgerly.invoices.0.customerId': { column: 'customer' }, 'ledgerly.invoices.0.amount': { column: 'amount', as: 'amount' }, 'ledgerly.invoices.0.status': { always: 'paid' } },
  day: 'day',
  writing: { decimal: '.', days: 'ymd' },
  personal: { customer: 'number', name: 'name' },
}

describe('cases of a rule', () => {
  test('a row becomes a case, and today\'s rule is asked', async () => {
    const found = await ofRule('1.200,00 €;bezahlt;ja;15.02.2027\n6.000,00 €;bezahlt;ja;16.02.2027\n10,00;Offen;nein;17.02.2027\n')
    expect(short(found)).toEqual({
      cases: [
        [2, { amount: '1200.00', status: 'paid' }, { allowed: true }, null],
        [3, { amount: '6000.00', status: 'paid' }, { allowed: true }, 'too-much'],
        [4, { amount: '10.00', status: 'open' }, { allowed: false }, null],
      ],
      questions: [], unusable: [],
    })
    expect(found.cases[1]).toMatchObject({ day: '2027-02-16', now: { decision: { allowed: false }, row: 'too-much', message: null } })
    expect(found.notes).toEqual([])
  })

  test('the same case twice is one, and two decisions about it are a question', async () => {
    const found = await ofRule('100,00;bezahlt;ja;15.02.2027\n5,00;bezahlt;ja;15.02.2027\n100,0;Bezahlt;nein;16.02.2027\n100;bezahlt;ja;17.02.2027\n5,00;bezahlt;ja;15.03.2027\n')
    expect(short(found)).toMatchObject({ cases: [[3, { amount: '5.00' }, { allowed: true }, null]], questions: [[[2, 5, { allowed: true }], [4, { allowed: false }]]], unusable: [] })
    expect(found.cases[0]!.also).toEqual([6])
    expect(found.questions[0]!.sides.map(({ past }) => past.id)).toEqual([found.questions[0]!.id, found.questions[0]!.id])
  })

  test('a case of an older rule is left out, unless a person says that the rule was the same then', async () => {
    const lines = '100,00;bezahlt;ja;31.12.2026\n100,00;bezahlt;nein;01.01.2027\n50,00;bezahlt;ja;31.12.2027\n50,00;offen;nein;01.01.2028\n'
    const found = await ofRule(lines, {}, refundUntil('2027-12-31'))
    expect([found.cases.map(({ place }) => place), found.questions, short(found).unusable]).toEqual([[3, 4], [], [
      [2, 'older_rule', 'It was decided on 2026-12-31, and "When a refund is allowed" holds since 2027-01-01. An older rule decided it.'],
      [5, 'older_rule', 'It was decided on 2028-01-01, and "When a refund is allowed" held until 2027-12-31.'],
    ]])
    const since = await ofRule(lines, { same_since: '2026-06-01' }, refundUntil('2027-12-31'))
    expect([since.cases.length, since.questions.length, since.unusable.length]).toEqual([1, 1, 1])
  })

  test('without a column for the day, it says what nobody can see', async () => {
    const { day: _, ...noDay } = OF_RULE
    const found = await readPastCases(pkg, fileOf(`${HEAD}100,00;bezahlt;ja;\n`), noDay, { find, secret })
    expect([found.cases[0]!.day, found.notes]).toEqual([null, ['No column holds the day of the decision, so nobody can see whether an older rule decided a case.']])
    expect(run(testOfRule(found, 0))).toBeNull()
  })

  test('each row that cannot be used says why, and where', async () => {
    const found = await ofRule(['1.200,00;bezahlt;ja;15.02.2027', '=B2*2;bezahlt;ja;15.02.2027', 'viel;bezahlt;ja;15.02.2027', '100,00;storniert;ja;15.02.2027', '100,00;bezahlt;;15.02.2027', ';bezahlt;ja;15.02.2027', '100,00;bezahlt;ja;', '100,00;bezahlt;ja;31.02.2027', '100;00;bezahlt;ja;15.02.2027', '"100,00;bezahlt;ja;15.02.2027'].join('\n'))
    expect(short(found).unusable).toEqual([
      [3, 'formula', 'Betrag: This cell holds a formula and not its value. Save the table with its values.'],
      [4, 'not_readable', 'Betrag: "viel" is no amount in the form 1.234,56.'],
      [5, 'not_readable', 'Status: "storniert" is none of: open, paid, refunded. Say what it means.'],
      [6, 'empty', 'Nobody decided here: the decision is empty.'],
      [7, 'does_not_fit', expect.stringContaining('amount') as unknown as string],
      [8, 'empty', 'Datum: Without its day, nobody can see which rule decided this case.'],
      [9, 'not_readable', expect.stringContaining('31.02.2027') as unknown as string],
      [10, 'broken', expect.stringContaining('5 cells') as unknown as string],
      [11, 'broken', 'A quotation mark in this line is never closed.'],
    ])
    expect(found.cases).toHaveLength(1)
    expect(found.unusable[0]!.column).toBe('Betrag')
  })

  test('a rule that a person decides or that is broken is not asked', async () => {
    const { table: _, ...rest } = rule as Rule & { table: unknown }
    const byPerson = { ...pkg, rules: { 'refund-allowed': { ...rest, decided_by: { by: 'person', to: 'role:finance-head' } } as unknown as Rule } }
    expect((await ofRule('6.000,00;bezahlt;ja;15.02.2027\n', {}, byPerson)).cases[0]!.now).toBeNull()
  })

  const run = (one: PackageTest) => failure(rule, { ...one, expect: { state: 'done', ...one.expect } })
  const testOfRule = (found: PastCases, index: number) => testOfPastCase(pkg, RULE, found.cases[index]!, found.cases[index]!.decision)!

  test('its test runs the rule: green when both agree, red when they do not, and somebody may say that the person was wrong', async () => {
    const found = await ofRule('1.200,00;bezahlt;ja;15.02.2027\n6.000,00;bezahlt;ja;16.02.2027\n')
    const made = testOfRule(found, 0)
    expect(made).toEqual({
      id: `refund-allowed-past-${found.cases[0]!.id}`, title: 'When a refund is allowed: a past case of 2027-02-15', description: 'A settled case. What is expected is what a person decided.',
      rule: 'refund-allowed', at: '2027-02-15T12:00:00Z', input: { amount: '1200.00', status: 'paid' }, expect: { output: ['${output.allowed} == true'] },
    } as unknown as PackageTest)
    expect(TestSchema.safeParse(made).error?.issues ?? []).toEqual([])
    const red = testOfRule(found, 1)
    expect([run(made), run(red)]).toEqual([null, expect.stringContaining('is not true')])
    expect(run(testOfPastCase(pkg, RULE, found.cases[1]!, { allowed: false })!)).toBeNull()
  })

  test('an id is never longer than the format allows, and a decision that no expression can hold gives no test', async () => {
    const id = `${'long-'.repeat(12)}name`
    const long = { ...pkg, rules: { [id]: { ...rule, id } } }
    const { cases } = await ofRule('5,00;bezahlt;ja;15.02.2027\n', { tests: { kind: 'rule', id } }, long)
    const made = testOfPastCase(long, { kind: 'rule', id }, cases[0]!, { allowed: true })!
    expect(made.id.length).toBeLessThanOrEqual(PACKAGE_LIMITS.id)
    expect(TestSchema.safeParse(made).success).toBe(true)
    expect(testOfPastCase(pkg, RULE, cases[0]!, { reason: 'pay ${input.amount}' })).toBeNull()
  })
})

describe('cases of a workflow, with letters of customers', () => {
  const LETTERS = `invoice,customer,name,amount,decision,day,letter
INV-1,K-4711,"Miller, Jane",120.00,yes,2027-02-01,"Dear team,
the lamp arrived broken. Write to jane@corp.example.
Jane Miller"
INV-2,K-815,Tom Okafor,900.00,no,2027-02-02,"I am Tom Okafor. My wife Mary Okafor-Lund bought it, customer K-815."
INV-3,K-4711,Jane Miller,15.00,yes,2027-02-03,"It is Jane again: the vase broke too."
`
  test('personal data is out of everything that is kept, and the same person stays one person', async () => {
    const found = await readPastCases(pkg, fileOf(LETTERS), OF_WORKFLOW, { find, secret })
    expect(found.unusable).toEqual([])
    const [first, second, third] = found.cases
    expect(first).toMatchObject({
      input: { invoiceId: 'INV-1', letter: 'Dear team,\nthe lamp arrived broken. Write to person1@example.test.\nAda Example' }, decision: { result: 'booked' }, day: '2027-02-01',
      start: { ledgerly: { invoices: [{ invoiceId: 'INV-1', customerId: 'K-0001', amount: '120.00', status: 'paid' }] } }, replaced: { email: 1, name: 1, number: 1 }, perhapsNames: [], now: null,
    } as object)
    expect(second).toMatchObject({ input: { letter: 'I am Ben Example. My wife Mary Example-Lund bought it, customer K-002.' }, perhapsNames: ['Mary Example-Lund'] } as object)
    expect(third).toMatchObject({ input: { letter: 'It is Ada again: the vase broke too.' }, start: { ledgerly: { invoices: [{ customerId: 'K-0001' }] } } })
    expect(found.notes).toEqual(['One case has something in the text that may be a name. Look at it before you keep it.'])
    const kept = JSON.stringify(found)
    for (const real of ['Jane', 'Miller', 'Tom', 'corp.example', '4711', '815']) expect([real, kept.includes(real)]).toEqual([real, false])
  })

  test('a name that a person saw in one text is replaced in every row, and nothing is left to look at', async () => {
    const found = await readPastCases(pkg, fileOf(`${LETTERS}INV-4,K-9,Zoe Zed,1.00,no,2027-02-04,"mary okafor-lund wrote for me."\n`), { ...OF_WORKFLOW, names: ['Mary Okafor-Lund'] }, { find, secret })
    // she is the first one that is named, so she is Ada
    expect([1, 3].map((index) => found.cases[index]!.input.letter)).toEqual(['I am Cora Example. My wife Ada Example bought it, customer K-002.', 'Ada Example wrote for me.'])
    expect([found.notes, JSON.stringify(found).toLowerCase().includes('mary')]).toEqual([[], false])
  })

  test('its test fits the package', async () => {
    const { cases } = await readPastCases(pkg, fileOf(LETTERS), OF_WORKFLOW, { find, secret })
    const made = testOfPastCase(pkg, OF_WORKFLOW.tests, cases[1]!, cases[1]!.decision)!
    expect(TestSchema.safeParse(made).error?.issues ?? []).toEqual([])
    expect(made).toMatchObject({ workflow: 'refund', at: '2027-02-02T12:00:00Z', expect: { result: 'refused' }, start: { ledgerly: { invoices: [{ status: 'paid' }] } } })
    const files = new Map(filesOf(join(fixtureRoot, 'refund')))
    files.set(`tests/${made.id}.yaml`, bytesOf(JSON.stringify(made)))
    expect(checkPackage(files).findings.filter(({ file }) => file?.startsWith('tests/'))).toEqual([])
  })

  test('the id follows from the real case: the same in the next file, where people have other made-up names, and another with another secret', async () => {
    const [head, first, second, third] = LETTERS.trim().split(/\n(?=INV)/)
    const other = [head, second, third, first].join('\n')
    const [one, next, elsewhere] = await Promise.all([readPastCases(pkg, fileOf(LETTERS), OF_WORKFLOW, { find, secret }), readPastCases(pkg, fileOf(other), OF_WORKFLOW, { find, secret }), readPastCases(pkg, fileOf(other), OF_WORKFLOW, { find, secret: 'another' })])
    expect([2, 0, 1].map((index) => next.cases[index]!.id)).toEqual(one.cases.map(({ id }) => id))
    expect(next.cases[2]!.input.letter).not.toBe(one.cases[0]!.input.letter)
    expect(elsewhere.cases[0]!.id).not.toBe(next.cases[0]!.id)
  })
})

describe('what a person says about the file', () => {
  const file = { columns: ['Betrag', 'Status', 'Genehmigt', 'Datum'] }
  test('a reading that fits has no problems, and the format takes it', () => {
    expect(checkReading(pkg, file, OF_RULE)).toEqual([])
    expect(checkReading(pkg, fileOf('invoice,customer,name,amount,decision,day,letter\n1,2,3,4,5,6,7'), OF_WORKFLOW)).toEqual([])
    for (const one of [OF_RULE, OF_WORKFLOW]) expect(PastReadingSchema.safeParse(one).success).toBe(true)
  })

  test.each([
    [{ tests: { kind: 'rule', id: 'constructor' } }, 'tests', 'The package has no rule "constructor".'],
    [{ input: { amount: { column: 'Betrag' } } }, 'input.status', 'Say where "status" comes from: it is needed.'],
    [{ input: { ...OF_RULE.input, colour: { always: 'red' } } }, 'input.colour', 'There is no field "colour" in the input of "refund-allowed".'],
    [{ input: { ...OF_RULE.input, amount: { column: 'Amount' } } }, 'input.amount', 'The file has no column "Amount".'],
    [{ decision: { __proto__x: { column: 'Genehmigt' } } }, 'decision.__proto__x', 'There is no field "__proto__x" in the output of "refund-allowed".'],
    [{ start: { 'ledgerly.invoices': { always: [] } } }, 'start', 'A rule asks no business system.'],
    [{ day: 'Tag' }, 'day', 'The file has no column "Tag".'],
    [{ personal: { Kunde: 'name' } }, 'personal', 'The file has no column "Kunde".'],
  ] as Array<[Partial<PastReading>, string, string]>)('%j', (more, field, message) => expect(checkReading(pkg, file, { ...OF_RULE, ...more })).toEqual([{ field, message }]))

  test('columns are proposed by their names', () => {
    expect(proposeReading(pkg, { columns: ['Amount', 'STATUS', 'allowed', 'Decided on', 'Customer name', 'E-Mail', 'Colour', 'Kunde'] }, RULE)).toEqual({
      input: { amount: { column: 'Amount' }, status: { column: 'STATUS' } }, decision: { allowed: { column: 'allowed' } }, day: 'Decided on', personal: { 'Customer name': 'name', 'E-Mail': 'email', Kunde: 'name' },
    })
  })
})

test('an empty cell is null where the rule wants the field to be there and it may be null, and a choice is found without the space at its end', async () => {
  const input: Rule['input'] = { type: 'object', properties: { ...rule.input.properties, manager: { type: 'string', nullable: true }, size: { type: 'string', enum: ['L ', 'l', 'XL'] } }, required: [...rule.input.required!, 'manager'] }
  const from: AgentPackage = { ...pkg, rules: { 'refund-allowed': { ...rule, input } } }
  const reading: PastReading = {
    tests: RULE, input: { amount: { column: 'amount' }, status: { column: 'status' }, manager: { column: 'manager' }, size: { column: 'size' } }, decision: { allowed: { column: 'allowed' } }, writing: { decimal: '.', days: 'ymd' }, personal: {},
  }
  const found = await readPastCases(from, fileOf('amount,status,manager,size,allowed\n5.00,paid,Ada,L,yes\n6.00,paid,,xl,yes\n7.00,paid, ,l,yes\n8.00,,Ada,L,yes\n'), reading, { find, secret })
  expect(found.cases.map(({ input }) => input)).toEqual([
    { amount: '5.00', status: 'paid', manager: 'Ada', size: 'L ' }, { amount: '6.00', status: 'paid', size: 'XL', manager: null }, { amount: '7.00', status: 'paid', size: 'l', manager: null },
  ])
  // a field that is needed and may not be null is still a reason
  expect(found.unusable.map(({ place, code }) => [place, code])).toEqual([[5, 'does_not_fit']])
})

describe('personal data in fields with a shape', () => {
  const withInput = (properties: Rule['input']['properties']): AgentPackage => ({ ...pkg, rules: { 'refund-allowed': { ...rule, input: { type: 'object', properties: { ...rule.input.properties, ...properties }, required: rule.input.required! } } } })
  const read = (from: AgentPackage, cell: string, name: string, kind: 'number' | 'other' | 'email') =>
    readPastCases(from, fileOf(`amount,status,allowed,x\n5.00,paid,yes,${cell}\n`), { tests: RULE, input: { amount: { column: 'amount' }, status: { column: 'status' }, [name]: { column: 'x' } }, decision: { allowed: { column: 'allowed' } }, writing: { decimal: '.', days: 'ymd' }, personal: { x: kind } }, { find, secret })

  test('a customer number that is a whole number, and an email address', async () => {
    const both = withInput({ customer: { type: 'integer', minimum: 1000 }, mail: { type: 'string', format: 'email' } })
    expect((await read(both, '4711', 'customer', 'number')).cases[0]!.input.customer).toBe(1001)
    expect((await read(both, 'a@b.example', 'mail', 'email')).cases[0]!.input.mail).toBe('person1@example.test')
  })

  test('a day of birth that the rule needs stays, and it says so', async () => {
    const found = await read(withInput({ born: { type: 'string', format: 'date' } }), '1990-05-01', 'born', 'other')
    expect([found.cases[0]!.input.born, found.notes[1]]).toEqual(['1990-05-01', '"x": the decision needs the real value, so it is not replaced.'])
  })

  test('a made-up value that does not fit the field is a reason, not a broken case', async () => {
    const found = await read(withInput({ note: { type: 'string', maxLength: 5 } }), 'abcde', 'note', 'other')
    expect([found.cases.length, found.unusable[0]!.code]).toEqual([0, 'does_not_fit'])
    expect(found.unusable[0]!.message).toStartWith('"note": The made-up value for the personal data does not fit this field.')
  })
})

test('10,000 rows with letters take less than a minute, and every row is a case, a question or has a reason', async () => {
  const lines = Array.from({ length: 10_000 }, (_, index) => {
    const amount = index % 100 === 7 ? 'much' : `${index}.00`
    return `INV-${index},K-${index % 900},"Person${index % 900} Family${index % 900}",${amount},${index % 3 ? 'yes' : 'no'},2027-02-01,"Dear team, my order ${index} came late. ${'It was a long wait. '.repeat(40)}Write to p${index}@corp.example. Person${index % 900}"`
  })
  const started = performance.now()
  const found = await readPastCases(pkg, fileOf(`invoice,customer,name,amount,decision,day,letter\n${lines.join('\n')}\n`), { ...OF_WORKFLOW, names: Array.from({ length: 500 }, (_, index) => `Other${index} Somebody${index}`) }, { find, secret })
  expect(performance.now() - started).toBeLessThan(60_000)
  expect([found.cases.length, found.questions.length, found.unusable.length]).toEqual([9_900, 0, 100])
  expect(new Set(found.unusable.map(({ message }) => message))).toEqual(new Set(['amount: "much" is no amount in the form 1,234.56.']))
  expect(JSON.stringify(found)).not.toContain('corp.example')
}, 90_000)

describe('cases in which somebody gave a file: the table has its text', () => {
  const file = { type: 'string', format: 'file', title: 'The letter' } as const
  const reader = pkg.agents['letter-reader']!
  const withFile: AgentPackage = {
    ...pkg,
    agents: { ...pkg.agents, [reader.id]: { ...reader, input: { type: 'object', required: ['letter'], properties: { letter: file, others: { type: 'array', items: file } } } } },
    workflows: { ...pkg.workflows, refund: { ...pkg.workflows.refund!, input: { type: 'object', required: ['invoiceId', 'letter'], properties: { invoiceId: { type: 'string' }, letter: file } } } },
    rules: { ...pkg.rules, [rule.id]: { ...rule, input: { ...rule.input, properties: { ...rule.input.properties, letter: file } } } },
  }
  const AGENT = { kind: 'agent', id: 'letter-reader' } as const
  const field = Object.keys(reader.output.properties)[0]!
  const ofAgent = (text: string) => readPastCases(withFile, fileOf(text), { tests: AGENT, input: { letter: { column: 'letter' }, 'others.0': { column: 'other' } }, decision: { [field]: { column: 'decided' } }, writing: { decimal: '.', days: 'ymd' }, personal: {} }, { find, secret })

  test('the case keeps the text for the page, without personal data, and its test gives a file with this text', async () => {
    const { cases, unusable } = await ofAgent('letter,other,decided\n"The lamp broke. Write to jane@corp.example.",A second letter,120.00\n')
    expect(unusable).toEqual([])
    const text = 'The lamp broke. Write to person1@example.test.'
    expect(cases[0]!.input).toEqual({ letter: text, others: ['A second letter'] })
    const made = testOfPastCase(withFile, AGENT, cases[0]!, cases[0]!.decision)!
    expect(made.input as object).toEqual({ letter: { name: 'letter.txt', text }, others: [{ name: 'others.txt', text: 'A second letter' }] })
    expect(filesOfTest(made, withFile).map(({ path, file: given }) => [path.join('.'), TestFileSchema.safeParse(given).success])).toEqual([['input.letter', true], ['input.others.0', true]])
  })

  test('also of a workflow, and one that is a file already stays as it is', () => {
    const past = { id: '0'.repeat(16), start: null, day: null }
    const input = (kind: 'workflow' | 'rule', letter: Json) => testOfPastCase(withFile, { kind, id: kind === 'rule' ? rule.id : 'refund' }, { ...past, input: { letter } }, kind === 'rule' ? { allowed: true } : { result: 'booked' })!.input as object
    expect(input('workflow', 'It broke.')).toEqual({ letter: { name: 'letter.txt', text: 'It broke.' } })
    expect(input('workflow', { name: 'letter.pdf', text: 'It broke.' })).toEqual({ letter: { name: 'letter.pdf', text: 'It broke.' } })
    // a rule reads no file: for it, the field holds a text
    expect(input('rule', 'file-1')).toEqual({ letter: 'file-1' })
  })

  test('a text that is too long for the file of a test is a row that gives none, and says why', async () => {
    const { cases, unusable } = await ofAgent(`letter,other,decided\n${'x'.repeat(PACKAGE_LIMITS.documentText + 1)},,120.00\n${'x'.repeat(PACKAGE_LIMITS.documentText)},,120.00\n`)
    expect([cases.map(({ place }) => place), unusable]).toEqual([[3], [{ place: 2, code: 'does_not_fit', message: expect.stringMatching(/^"letter": .*100,?000/) }]])
    // the longest one is a test that a package takes
    expect(readPart(TestSchema, testOfPastCase(withFile, AGENT, cases[0]!, cases[0]!.decision))).toMatchObject({ ok: true })
  })

  test('a rule that is tested with a file gets a text, as in a real case', () => {
    const run = ruleRunner(withFile)
    const from = (letter: Json) => run({ rule: rule.id, input: { amount: '5.00', status: 'paid', letter } as PackageTest['input'], at: '2027-02-15T12:00:00Z', expect: { output: ['${output.allowed} == true', '${input.letter} != "x"'] } })
    expect([from({ name: 'letter.pdf', text: 'It broke.' }).result, from('file-1').result, from({ text: 'no name' }).result]).toEqual(['passed', 'passed', 'failed'])
  })
})
