/** Choosing a value of the run (STU-5): what it is called, which type it has, and what stands in the field afterwards. */
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { formAt, referencesFor, type FormField } from '@nexgile/agent-spec/forms'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { StepPath } from '@nexgile/agent-spec/schema'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { example } from '../../edit/__tests__/examples'
import { originOf, typeWord, ValueChoice, withValue } from '../ValueChoice'

setupI18n()
const t = i18n.t
const refund = example('refund')
const FLOW = 'workflows/refund.yaml'
const BOOK: StepPath = ['steps', 3, 'branches', 0, 'steps', 0]
const TITLES = new Map([['read-letter', 'Read the letter'], ['invoice', 'Look at the invoice']])
const fieldAt = (files: PackageFiles, file: string, path: StepPath): FormField => formAt(files, file, path)!

const htmlOf = (file: string, path: StepPath) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><ValueChoice files={refund} file={file} field={fieldAt(refund, file, path)} label="Amount" titles={TITLES} onChoose={() => {}} /></I18nextProvider>)
/** `[group] text: words` for each choice. */
const choicesIn = (html: string) => [...html.matchAll(/<optgroup label="([^"]*)">(.*?)<\/optgroup>/g)].flatMap(([, group, inner]) => [...inner!.matchAll(/<option value="([^"]*)"[^>]*>([^<]*)</g)].map(([, value, words]) => `[${group}] ${value}: ${words}`))

describe('the list', () => {
  test('has the values that fit first, by the step that gives them, and each with its type', () => {
    expect(choicesIn(htmlOf(FLOW, [...BOOK, 'with', 'amount']))).toMatchSnapshot()
  })
  test('shows which one stands in the field', () => {
    expect(/<option value="([^"]*)" selected/.exec(htmlOf(FLOW, [...BOOK, 'with', 'amount']))?.[1]).toBe('${steps.read-letter.output.amount}')
  })
  test('has nothing of a later step', () => {
    const names = referencesFor(refund, FLOW, ['steps', 1, 'with', 'invoiceId']).map(({ name }) => name)
    expect(names).toContain('input.invoiceId')
    expect(names.filter((name) => /^steps\.(invoice|decide|book)\b/.test(name))).toEqual([])
  })
  test('speaks of an action as of an action', () => {
    const [first] = choicesIn(htmlOf('ontology/actions/book-refund.yaml', ['limit', 'sum_of']))
    expect(first).toBe('[What it gets] ${input.amount}: amount (an amount in EUR)')
  })
})

test('where a value comes from is said in words', () => {
  const of = (name: string, step?: string) => {
    const { from, name: own } = originOf(t, TITLES, true, { name, text: '', type: { kind: 'text' }, isOptional: false, fits: true, ...(step && { step }) } as Parameters<typeof originOf>[3])
    return `${from}: ${own}`
  }
  expect([
    of('input.invoiceId'), of('steps.invoice.output.customer.name', 'invoice'), of('steps.unknown.output.a', 'unknown'), of('steps.invoice.output', 'invoice'), of('run.caseId'), of('item.price'), of('item'), of('index'),
  ]).toEqual([
    'What the workflow gets: invoiceId', 'Result of “Look at the invoice”: output.customer.name', 'Result of “unknown”: output.a', 'Result of “Look at the invoice”: everything', 'About this run: caseId', 'The entry of this round: price',
    'The entry of this round: everything', 'The entry of this round: its number',
  ].map((words) => words.replace(': output.', ': ')))
  expect(typeWord(t, { kind: 'money', currency: null } as Parameters<typeof typeWord>[1])).toBe('an amount')
})

describe('after a choice', () => {
  const now = (form: 'expression' | 'template' | 'value' | 'xml', value?: string) => withValue({ value, takes: { form, into: null } }, form === 'xml' ? '${input.no}' : '${b}')
  test('an empty field has it', () => expect([now('expression'), now('template', ''), now('value')]).toEqual(['${b}', '${b}', '${b}']))
  test('another value alone is replaced', () => expect([now('expression', '${a}'), now('value', '${a}'), now('value', '500.00')]).toEqual(['${b}', '${b}', '${b}']))
  test('the words of a person stay', () => {
    expect([now('expression', '${a} >'), now('expression', '${a} > ${c}'), now('template', 'Dear '), now('template', '${a}')]).toEqual(['${a} > ${b}', '${a} > ${c} ${b}', 'Dear ${b}', '${a} ${b}'])
  })
  test('in XML it gets an element with its name, last inside of the one that is there', () => {
    expect(now('xml')).toBe('<no>${input.no}</no>')
    expect(now('xml', '<Order></Order>')).toBe('<Order><no>${input.no}</no></Order>')
    expect(now('xml', '<f:Order xmlns:f="urn:f">\n  <f:Day>1</f:Day>\n</f:Order>\n')).toBe('<f:Order xmlns:f="urn:f">\n  <f:Day>1</f:Day>\n  <f:no>${input.no}</f:no>\n</f:Order>')
    // the header of a message can have several elements beside each other, and none that is closed
    expect(now('xml', '<a:MessageID xmlns:a="urn:a"/>')).toBe('<a:MessageID xmlns:a="urn:a"/>\n<no>${input.no}</no>')
    expect(withValue({ value: '<A/>', takes: { form: 'xml', into: null } }, '${input}')).toBe('<A/>\n<input>${input}</input>')
  })
})
