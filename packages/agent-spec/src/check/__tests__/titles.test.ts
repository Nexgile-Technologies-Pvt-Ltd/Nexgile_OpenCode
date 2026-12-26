/** SAME_TITLE: what a person tells apart by its title may not have the same one, at each place where they see titles beside each other. */
import { expect, test } from 'bun:test'
import { bytes, example } from '../../files/__tests__/helpers.ts'
import { checkPackage } from '../index.ts'

const found = (changes: Record<string, (text: string) => string>, name = 'v1/refund') => {
  const files = new Map(example(name))
  for (const [file, change] of Object.entries(changes)) {
    const text = files.has(file) ? new TextDecoder().decode(files.get(file)) : ''
    const next = change(text)
    if (next === text) throw new Error(`${file} is the same`)
    files.set(file, bytes(next))
  }
  return checkPackage(files).findings.filter(({ code }) => code === 'SAME_TITLE').map(({ file, line, path, message, fix, severity }) => ({ at: `${file}:${line} ${path.join('.')}`, message, fix, severity }))
}
const REFUND = 'workflows/refund.yaml'
const ACTION = 'ontology/actions/book-refund.yaml'

test('the examples have none', () => {
  for (const name of ['v1/refund', 'v1/complaints', 'v1/credit', 'v1/everything', 'v1/smallest']) expect(checkPackage(example(name)).findings.filter(({ code }) => code === 'SAME_TITLE'), name).toEqual([])
})

test('two choices with the same words: whoever chooses cannot know which one is which', () => {
  expect(found({ 'workflows/complaint.yaml': (text) => text.replace('label: Do not send it }', 'label: "send  IT" }') }, 'v1/complaints')).toEqual([{
    at: 'workflows/complaint.yaml:56 steps.4.form.0.options.1.label', severity: 'warning',
    message: 'The choices "send" and "stop" are both called "send  IT". Whoever chooses cannot tell them apart.',
    fix: 'Give "stop" another title in line 56 of workflows/complaint.yaml, or "send": the words by which a person knows which one is meant.',
  }])
})

test('two fields beside each other, also when one has no title and is shown by its name, and also inside lists', () => {
  const fields = (properties: string) => (text: string) => text.replace(/properties:\n {4}invoiceId: .*\n {4}amount: .*\n/, `properties:\n    invoiceId: { type: string }\n    amount: { type: string, format: decimal, currency: EUR }\n    ${properties}\n`)
  const places = (properties: string) => found({ [ACTION]: fields(properties) }).map(({ at }) => at)
  expect(places('from: { type: string, title: Account }\n    to: { type: string, title: Account }')).toEqual([`${ACTION}:12 input.properties.to.title`])
  expect(places('total: { type: string, title: Amount }')).toEqual([`${ACTION}:11 input.properties.total.title`])
  expect(places('lines: { type: array, items: { type: object, properties: { a: { type: string, title: Price }, b: { type: string, title: Price }, c: { type: string, title: Price } } } }')).toEqual([
    `${ACTION}:11 input.properties.lines.items.properties.b.title`, `${ACTION}:11 input.properties.lines.items.properties.c.title`,
  ])
  // each stands below another heading
  expect(places('from: { type: object, properties: { account: { type: string, title: Account } } }\n    to: { type: object, properties: { account: { type: string, title: Account } } }')).toEqual([])
  expect(found({ 'ontology/objects/invoice.yaml': (text) => text.replace('title: Number of the customer', 'title: Number of the invoice') }).map(({ at }) => at)).toEqual([expect.stringMatching(/^ontology\/objects\/invoice\.yaml:\d+ fields\.customerId\.title$/)])
})

test('two fields of a form and two ways of a step', () => {
  expect(found({ [REFUND]: (text) => text.replace(/( +)- \{ id: note, .*\n/, (line, space: string) => `${line}${space}- { id: more, label: What happens now?, kind: text }\n`) }).map(({ at, message }) => [at, message])).toEqual([
    [`${REFUND}:69 steps.3.branches.0.steps.0.on_failure.steps.0.form.1.label`, 'The fields "note" and "more" are both called "What happens now?". Whoever fills in the form cannot tell them apart.'],
  ])
  const way = (id: string) => `      - id: ${id}\n        title: The refund is allowed\n        when: "false"\n        steps:\n          - { id: end-${id}, title: The end, kind: end, result: booked, message: It is booked. }\n`
  expect(found({ [REFUND]: (text) => text.replace('      - id: yes-book\n', `${way('first')}      - id: yes-book\n`) }).map(({ message }) => message)).toEqual([
    'The ways "first" and "yes-book" are both called "The refund is allowed". Whoever reads which way a case went cannot tell them apart.',
  ])
})

test('two actions with one title: the finding names the other file, and an agent may be called like an action', () => {
  const second = new TextDecoder().decode(example('v1/refund').get(ACTION)).replace('id: book-refund', 'id: book-again')
  expect(found({ 'ontology/actions/book-again.yaml': () => second }).map(({ at, message, fix }) => [at, message, fix])).toEqual([[
    `${ACTION}:2 title`, 'The actions "book-again" and "book-refund" are both called "Book a refund". Whoever approves, stops or reads what was done cannot tell them apart.',
    `Give "book-refund" another title in line 2 of ${ACTION}, or "book-again" in ontology/actions/book-again.yaml: the words by which a person knows which one is meant.`,
  ]])
  expect(found({ 'agents/letter-reader.yaml': (text) => text.replace(/^title: .*$/m, 'title: Book a refund') })).toEqual([])
})
