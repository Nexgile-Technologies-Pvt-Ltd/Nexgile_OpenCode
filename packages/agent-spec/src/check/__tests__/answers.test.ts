/**
 * Whom the answers of a test belong to. A workflow starts others, and a person is asked there: the Runtime takes the answer by the id of the
 * step that asks. Everything that reads the answers has to know it: the check, what an editor offers, another id for a step, and the comparison.
 */
import { describe, expect, test } from 'bun:test'
import { describeChanges } from '../../changes/index.ts'
import { edit } from '../../edit/index.ts'
import { readPackage, valueOfFile, type PackageFiles } from '../../files/index.ts'
import { hintsAt } from '../../hints/index.ts'
import { bytes, good, text } from './helpers.ts'
import { checkPackage } from '../index.ts'

const flow = (id: string, steps: string) => `id: ${id}
title: ${id}
time_zone: Europe/Berlin
case: { key: "\${input.day}" }
triggers: [{ id: by-hand, kind: manual }]
input:
  type: object
  properties:
    day: { type: string, format: date }
    letters: { type: array, maxItems: 5, items: { type: object, properties: { invoiceId: { type: string, minLength: 1, maxLength: 40 }, letter: { type: string, maxLength: 20000 } }, required: [invoiceId, letter] } }
  required: [day, letters]
steps:
${steps}
deadline: 60d
`
const DAY = flow('day', `  - { id: look, title: Who is on duty, kind: read, read: get-invoice, with: { invoiceId: INV-1 } }
  - { id: fair, title: Is it fair?, kind: rule, rule: by-person }
  - { id: letters, title: Each letter, kind: each, items: "\${input.letters}", at_once: 5, max: 5, steps: [{ id: one-letter, title: One letter, kind: workflow, workflow: refund, with: { invoiceId: "\${item.invoiceId}", letter: "\${item.letter}" } }] }
  - { id: sum-up, title: What came of it?, kind: ask, to: role:finance-lead, question: What came of it?, form: [{ id: count, label: How many, kind: number, required: true }], deadline: 2d }`)
const MONTH = flow('month', '  - { id: days, title: The day, kind: workflow, workflow: day, with: { day: "${input.day}", letters: "${input.letters}" } }')
const RULE = `id: by-person
title: Is it fair?
description: Whoever knows the customer decides.
input: { type: object, properties: {} }
output: { type: object, properties: { fair: { type: boolean } }, required: [fair] }
decided_by: role:finance-lead
state: tested
source: { kind: code, ref: shop }
owner: role:finance-lead
valid: { from: 2026-01-01, until: null }
`
const answered = (workflow: string, ...answers: string[]) => `id: answered
title: People answer
workflow: ${workflow}
start: { ledgerly: { invoices: [{ invoiceId: INV-1, customerId: C-1, amount: "900.00", status: paid }] } }
input: { day: 2027-01-04, letters: [{ invoiceId: INV-1, letter: The lamp arrived broken. }] }
answers:
${answers.map((answer) => `  - { ${answer} }\n`).join('')}expect: { state: done }
`
const ANSWERED = 'tests/answered.yaml'
const put = (files: PackageFiles, more: Record<string, string>): Map<string, Uint8Array> => new Map([...files, ...Object.entries(more).map(([path, content]): [string, Uint8Array] => [path, bytes(content)])])
const base = put(good('refund'), { 'workflows/day.yaml': DAY, 'workflows/month.yaml': MONTH, 'ontology/rules/by-person.yaml': RULE })
const withTest = (workflow: string, ...answers: string[]) => put(base, { [ANSWERED]: answered(workflow, ...answers) })
const YES = 'answer: "yes"'

test('the example has no mistake of its own', () => {
  expect(checkPackage(base).findings.map(({ file, code }) => `${file} ${code}`)).toEqual(['workflows/day.yaml READ_WITHOUT_RULE'])
})

describe('the check', () => {
  const said = (files: PackageFiles) => checkPackage(files, { most: 1_000 }).findings.filter(({ file }) => file === ANSWERED).map(({ path, message, fix }) => ({ at: path.join('.'), message, fix }))
  const refused = (workflow: string, step: string) => said(withTest(workflow, `step: ${step}, ${YES}`)).map(({ at, message }) => [at, message])

  test('takes a step that asks in the workflow, and in one that it starts, also through several', () => {
    for (const workflow of ['day', 'month']) {
      expect(said(withTest(workflow, `step: book, ${YES}`, 'step: ask-finance, value: { note: Told. }', `step: read-letter, ${YES}`, 'step: fair, value: { fair: true }', 'step: sum-up, value: { count: "2" }', 'step: sum-up, answer: none'))).toEqual([])
    }
    expect(said(withTest('refund', `step: book, ${YES}`)).filter(({ at }) => at.startsWith('answers'))).toEqual([])
  })

  test('refuses a step that never asks, and says which there are', () => {
    const fix = expect.stringContaining('It can also stand in a workflow that this one starts.')
    expect(said(withTest('day', `step: one-letter, ${YES}`))).toEqual([{ at: 'answers.0.step', fix, message: 'The step "one-letter" asks nobody, it starts the workflow "refund". There are "fair", "sum-up", "read-letter", "book" and "ask-finance".' }])
    expect(refused('month', 'days')).toEqual([['answers.0.step', expect.stringContaining('The step "days" asks nobody, it starts the workflow "day".')]])
    // a read, a rule that a table decides, a loop and an end
    for (const step of ['look', 'decide', 'letters', 'booked']) expect(refused('day', step)).toEqual([['answers.0.step', expect.stringContaining(`The step "${step}" asks nobody. `)]])
    // an MCP server can ask something before it answers a read
    const files = withTest('day', 'step: look, value: { floor: first }')
    const connections = text(files.get('connections.yaml')!)
    expect(said(put(files, { 'connections.yaml': connections.replace('kind: http', 'kind: mcp') })).filter(({ at }) => at.startsWith('answers'))).toEqual([])
    expect(refused('day', 'bok')).toEqual([['answers.0.step', 'Neither the workflow "day" nor one that it starts has a step "bok". Did you mean "book"?']])
    expect(refused('refund', 'fair').filter(([at]) => at === 'answers.0.step')).toEqual([['answers.0.step', expect.stringContaining('The workflow "refund" has no step "fair".')]])
  })

  test('says nothing about a name when a workflow that it starts cannot be read, or is not there', () => {
    const files = withTest('month', `step: book, ${YES}`, `step: look, ${YES}`)
    const only = (now: PackageFiles) => said(now).map(({ message }) => message.split('.')[0])
    expect(only(files)).toEqual(['The step "look" asks nobody'])
    expect(only(put(files, { 'workflows/refund.yaml': 'id: refund\nsteps: 5\n' }))).toEqual(['The step "look" asks nobody'])
    files.delete('workflows/refund.yaml')
    expect(only(files)).toEqual(['The step "look" asks nobody'])
    // the same for a rule: whether a person decides it is not known
    expect(only(put(withTest('month', 'step: fair, value: { fair: true }'), { 'ontology/rules/by-person.yaml': 'id: by-person\n' }))).toEqual([])
  })

  test('compares the answer with the form of the question, and with the output of a rule that a person decides', () => {
    const wrong = (answer: string) => said(withTest('month', answer)).map(({ at }) => at)
    expect(wrong('step: ask-finance, value: { noted: Told. }')).toEqual(['answers.0.value', 'answers.0.value.noted'])
    expect(wrong('step: fair, value: { fair: "yes" }')).toEqual(['answers.0.value.fair'])
    expect(wrong('step: fair, value: {}')).toEqual(['answers.0.value'])
    // two questions of one name in one run: it can be the answer to either
    const twice = put(withTest('month', 'step: ask-finance, value: { count: "2" }', 'step: ask-finance, value: { note: Told. }'), { 'workflows/day.yaml': DAY.replace('id: sum-up', 'id: ask-finance') })
    expect(said(twice)).toEqual([])
  })

  test('a test of one part alone has one step, with the name of its kind', () => {
    const alone = (kind: string, part: string, input: string, ...answers: string[]) => put(base, { [ANSWERED]: answered('day', ...answers).replace('workflow: day', `${kind}: ${part}`).replace(/input: .*/, `input: { ${input} }`) })
    const booking = 'invoiceId: INV-1, amount: "900.00"'
    const letter = 'invoiceId: INV-1, letter: The lamp arrived broken.'
    expect(said(alone('action', 'book-refund', booking, `step: action, ${YES}`))).toEqual([])
    expect(said(alone('agent', 'letter-reader', letter, `step: agent, ${YES}`))).toEqual([])
    expect(said(alone('rule', 'by-person', '', 'step: rule, value: { fair: true }'))).toEqual([])
    expect(said(alone('rule', 'by-person', '', 'step: rule, value: { fair: 1 }')).map(({ at }) => at)).toEqual(['answers.0.value.fair'])
    expect(said(alone('action', 'book-refund', booking, `step: book, ${YES}`))).toEqual([
      { at: 'answers.0.step', message: 'The test is about the action "book-refund" alone. It has one step, with the name "action", and no step "book".', fix: `Write "action" in line 7 of ${ANSWERED}.` },
    ])
    expect(said(alone('rule', 'refund-allowed', 'amount: "1.00", status: paid', 'step: rule, value: { allowed: true }'))).toEqual([{ at: 'answers.0.step', message: 'The rule "refund-allowed" decides by itself and asks nobody.', fix: 'Take "answers" out.' }])
  })

  test('workflows that start each other end the search', () => {
    const circle = put(withTest('month', `step: book, ${YES}`, `step: bok, ${YES}`), { 'workflows/day.yaml': DAY.replace('workflow: refund, with: { invoiceId: "${item.invoiceId}", letter: "${item.letter}" }', 'workflow: month, with: { day: "${input.day}", letters: "${input.letters}" }') })
    expect(said(circle).map(({ at }) => at)).toEqual(['answers.0.step', 'answers.1.step'])
  })
})

test('an editor offers the steps that ask, those of the inner workflows too, and the fields of their forms', () => {
  const offered = (answer: string) => {
    const now = answered('month', answer)
    return hintsAt(base, ANSWERED, now.replace('§', ''), now.indexOf('§'))?.hints.map(({ label, title }) => [label, title])
  }
  expect(offered(`step: §, ${YES}`)).toEqual([['fair', 'Is it fair?'], ['sum-up', 'What came of it?'], ['read-letter', 'Read the letter'], ['book', 'Book the refund'], ['ask-finance', 'Ask finance what to do']])
  expect(offered('step: ask-finance, value: { § }')).toEqual([['note', 'What happens now?']])
  expect(offered('step: fair, value: { § }')?.map(([label]) => label)).toEqual(['fair'])
  const alone = (kind: string, answer: string) => {
    const now = answered('day', answer).replace('workflow: day', kind)
    return hintsAt(base, ANSWERED, now.replace('§', ''), now.indexOf('§'))?.hints.map(({ label }) => label)
  }
  expect(alone('action: book-refund', `step: §, ${YES}`)).toEqual(['action'])
  expect(alone('rule: by-person', 'step: rule, value: { § }')).toEqual(['fair'])
})

describe('a step that gets another id', () => {
  const steps = (files: PackageFiles) => (valueOfFile(ANSWERED, files.get(ANSWERED)!) as { answers: { step: string }[] }).answers.map(({ step }) => step)
  const renamed = (files: PackageFiles, workflow: string, step: string, to: string) => {
    const now = edit(files, { do: 'renameStep', workflow, step, to })
    if (!now.ok) throw new Error(now.problem.message)
    return now.files
  }

  test('has it in the tests of the workflows that start this one, too', () => {
    const files = withTest('month', `step: book, ${YES}`, `step: sum-up, value: { count: "2" }`, `step: book, ${YES}`)
    const now = renamed(files, 'refund', 'book', 'pay-back')
    expect(steps(now)).toEqual(['pay-back', 'sum-up', 'pay-back'])
    expect(checkPackage(now).findings.filter(({ file }) => file === ANSWERED)).toEqual([])
    expect(steps(renamed(files, 'day', 'sum-up', 'count'))).toEqual(['book', 'count', 'book'])
  })

  test('not in a test that never comes there, and not when another workflow of the run has a step of that name', () => {
    expect(steps(renamed(withTest('refund', `step: book, ${YES}`), 'day', 'sum-up', 'book'))).toEqual(['book'])
    const twice = put(withTest('month', `step: book, ${YES}`), { 'workflows/day.yaml': DAY.replace('id: sum-up', 'id: book') })
    expect(steps(renamed(twice, 'refund', 'book', 'pay-back'))).toEqual(['book'])
    // in the tests of the workflow itself its own step is meant
    expect(steps(renamed(put(twice, { [ANSWERED]: answered('day', `step: book, ${YES}`) }), 'day', 'book', 'count'))).toEqual(['count'])
  })

  test('is one change in the comparison, and the answers are none', () => {
    const files = withTest('month', `step: book, ${YES}`)
    const read = (some: PackageFiles) => readPackage(some).package
    const changes = (after: PackageFiles) => describeChanges(read(files), read(after)).changes.map(({ file, key }) => `${file} ${key}`)
    expect(changes(renamed(files, 'refund', 'book', 'pay-back')).filter((one) => one.startsWith('tests/'))).toEqual([])
    expect(changes(withTest('month', `step: ask-finance, answer: none`))).toEqual([`${ANSWERED} test.answers`])
    // an answer that was forgotten is a change of the workflow alone, and the check says what is wrong with the test
    const forgotten = put(renamed(files, 'refund', 'book', 'pay-back'), { [ANSWERED]: answered('month', `step: book, ${YES}`) })
    expect(changes(forgotten).filter((one) => one.startsWith('tests/'))).toEqual([])
    expect(checkPackage(forgotten).findings.filter(({ file }) => file === ANSWERED)).toHaveLength(1)
  })
})

test('deleting a step says which tests answer there, those of the workflows that start this one too', () => {
  const now = edit(withTest('month', 'step: sum-up, value: { count: "2" }', `step: book, ${YES}`), { do: 'removeStep', workflow: 'refund', step: 'allowed' })
  expect(now.ok ? [] : now.problem.places!.filter(({ file }) => file === ANSWERED).map(({ path, uses }) => [path.join('.'), uses])).toEqual([['answers.1.step', 'book']])
  expect(text(base.get('workflows/month.yaml'))).toContain('workflow: day')
})

/** `new-offer` calls the flow and the agent of "credit-check". A test that does not answer in their place is given that package. */
describe('a test that asks another package for real', () => {
  const PAYS = 'tests/pays-first.yaml'
  const others = text(good('new-offer').get(PAYS)).slice(text(good('new-offer').get(PAYS)).indexOf('# What the finance'), text(good('new-offer').get(PAYS)).indexOf('expect:'))
  const lines = others.split('\n').filter((line) => line.startsWith('  - '))
  const start = '  ledgerly: { customers: [] }\n'
  const codesWith = (change: (text: string) => string) => {
    const files = new Map(good('new-offer'))
    const now = change(text(files.get(PAYS)))
    expect(now).not.toBe(text(files.get(PAYS)))
    files.set(PAYS, bytes(now))
    return checkPackage(files).findings.map(({ code, path }) => `${code} ${path.join('.')}`)
  }
  const at = (yaml: string) => yaml.replace('start:\n', `start:\n${start}`)

  test('says how its systems begin, and answers for its people at the step that calls it', () => {
    expect(codesWith((yaml) => at(yaml).replace(others, 'answers:\n  - { step: check-customer, by: role:finance-lead, value: { may: "no" } }\n'))).toEqual([])
    expect(codesWith((yaml) => at(yaml).replace(others, 'faults: [{ connection: ledgerly, tool: get-customer, fault: error_500 }]\n'))).toEqual([])
    // one of the two is asked for real, whichever it is
    expect(lines).toHaveLength(2)
    for (const line of lines) expect(codesWith((yaml) => at(yaml).replace(`${line}\n`, ''))).toEqual([])
  })

  test('one that answers for all of them names no system that nobody here has, and no step that calls nobody', () => {
    expect(codesWith(at)).toEqual(['UNKNOWN_NAME start.ledgerly'])
    expect(codesWith((yaml) => yaml.replace(others, 'answers:\n  - { step: write, answer: "no" }\n  - { step: checking, answer: "no" }\n'))).toEqual(['UNKNOWN_NAME answers.1.step'])
  })
})
