/** A rule as cases (CMP-4): what a person fills in, what stands in the entry afterwards, and the sentences that say it. */
import { expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import { checkRule, evaluateRule } from '@nexgile/agent-spec/tables'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { MapWords } from '../../studio/ontology/map-text'
import { casesInWords } from '../rule-words'
import { COMPANY_WORDS } from '../words'
import { addField, changeField, dataFieldsOf, removeField } from '../write/data-fields'
import { casesOf, cellOf, comparisonsFor, conditionOf, saidOf, valueOf, withCases } from '../write/rule-cases'
import { RuleFields } from '../write/RuleFields'

setupI18n()
const t = i18n.t.bind(i18n)
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}>{node}</MapWords.Provider></I18nextProvider>)
type Content = Record<string, unknown>
const AMOUNT: DataSchema = { type: 'string', format: 'decimal', currency: 'EUR' }
const WHOLE: DataSchema = { type: 'integer' }
const TEXT: DataSchema = { type: 'string' }
const DAY: DataSchema = { type: 'string', format: 'date' }
const KIND: DataSchema = { type: 'string', enum: ['new', 'regular', 'gold'] }

/** What the walk over the form does: three fields, two cases, and what holds otherwise. */
function delivery(): Content {
  let content: Content = { title: 'Free delivery' }
  content = changeField(addField(content, 'input'), 'input', 0, { title: 'Amount of the order' }, true)
  content = changeField(changeField(content, 'input', 0, { type: 'amount' }, true), 'input', 0, { currency: 'eur' }, true)
  content = changeField(addField(content, 'input'), 'input', 1, { title: 'Kind of customer' }, true)
  content = changeField(changeField(content, 'input', 1, { type: 'choice' }, true), 'input', 1, { values: ['new', 'regular', 'gold'] }, true)
  content = changeField(changeField(addField(content, 'output'), 'output', 0, { title: 'Delivery is free' }, true), 'output', 0, { type: 'yesNo' }, true)
  return withCases(content, {
    rows: [
      { id: 'row-1', when: { amountOfTheOrder: cellOf('amountOfTheOrder', 'atLeast', '1,000', AMOUNT) }, then: { deliveryIsFree: true }, note: '' },
      { id: 'row-2', when: { kindOfCustomer: 'gold' }, then: { deliveryIsFree: true }, note: 'Since 2026.' },
    ],
    otherwise: { deliveryIsFree: false }, fits: 'first',
  })
}

test('a rule that was filled in decides as its cases say, and its sentences say the same', () => {
  const rule = { id: 'free-delivery', ...delivery() } as unknown as Parameters<typeof checkRule>[0]
  const { checked, errors } = checkRule(rule)
  expect(errors).toEqual([])
  const decides = (amountOfTheOrder: string, kindOfCustomer: string) => { const found = evaluateRule(checked!, { amountOfTheOrder, kindOfCustomer }, { startedAt: '2027-01-01T00:00:00Z' } as never); return found.ok ? found.output : found }
  expect([decides('1000', 'new'), decides('999.99', 'new'), decides('1', 'gold')]).toEqual([{ deliveryIsFree: true }, { deliveryIsFree: false }, { deliveryIsFree: true }])
  expect(casesInWords(t, rule as never)).toEqual([
    'When Amount of the order is at least 1,000 EUR: Delivery is free: yes.', 'When Kind of customer is gold: Delivery is free: yes.', 'In all other cases: Delivery is free: no.', 'When several cases fit, the first one counts.',
  ])
})

test('the name of a field follows from what people call it, and every case, text and address that names it goes along', () => {
  const content: Content = {
    ...delivery(), key: ['${run.caseId}', '${input.kindOfCustomer}'], call: { method: 'GET', path: '/customers/{kindOfCustomer}/{other}' },
  }
  const next = changeField(content, 'input', 1, { title: 'Level' }, true) as Content & { table: { rows: Array<{ when: object }> }; call: { path: string }; key: string[]; input: { required: string[] } }
  expect(next.table.rows[1]!.when).toEqual({ level: 'gold' })
  expect([next.call.path, next.key[1], next.input.required]).toEqual(['/customers/{level}/{other}', '${input.level}', ['amountOfTheOrder', 'level']])
  // in an entry that is in the map already somebody may use the name: only what people call it changes
  const kept = changeField(content, 'input', 1, { title: 'Level' }, false)
  expect(dataFieldsOf(kept.input)![1]).toMatchObject({ name: 'kindOfCustomer', title: 'Level' })
  // what a rule decides has names of its own
  const given = changeField(content, 'output', 0, { title: 'Free' }, true) as { table: { rows: Array<{ then: object }>; otherwise: object } }
  expect([given.table.rows[0]!.then, given.table.otherwise]).toEqual([{ free: true }, { free: false }])
})

test('two fields with the same name, one without a name, and one that goes', () => {
  let content: Content = changeField(addField({}, 'input'), 'input', 0, { title: 'Day' }, true)
  content = changeField(addField(content, 'input'), 'input', 1, { title: 'Day' }, true)
  content = addField(addField(content, 'input'), 'input')
  expect(dataFieldsOf(content.input)!.map(({ name, title }) => [name, title])).toEqual([['day', 'Day'], ['day2', 'Day'], ['field', ''], ['field2', '']])
  const without = removeField(delivery(), 'input', 1) as { table: { rows: Array<{ when: object }> } }
  expect(without.table.rows.map(({ when }) => when)).toEqual([{ amountOfTheOrder: { at_least: '1000' } }, {}])
  const nothing = removeField(delivery(), 'output', 0) as { table: { otherwise?: object; rows: Array<{ then: object }> } }
  expect([nothing.table.otherwise, nothing.table.rows[0]!.then]).toEqual([undefined, {}])
})

test('each comparison is read again as it was written', () => {
  const all: Array<[DataSchema, string]> = [[AMOUNT, '12.5'], [AMOUNT, '1000'], [WHOLE, '7'], [DAY, '2027-01-31'], [TEXT, 'Köln, am Rhein'], [TEXT, 'it’s "new"'], [TEXT, 'not'], [KIND, 'gold'], [{ type: 'boolean' }, 'yes']]
  for (const [schema, text] of all) for (const how of comparisonsFor(schema)) expect([schema, conditionOf('x', cellOf('x', how, text, schema), schema)]).toEqual([schema, { how, text }])
  expect(conditionOf('x', cellOf('x', 'text', '10 to 20', WHOLE), WHOLE)).toEqual({ how: 'text', text: '>= 10 and <= 20' })
  expect(conditionOf('x', cellOf('x', 'text', 'new, gold', KIND), KIND)).toEqual({ how: 'text', text: 'new, gold' })
  expect([conditionOf('x', undefined, TEXT).how, cellOf('x', 'any', 'left over', TEXT)]).toEqual(['any', undefined])
})

test('an amount is read as people write it, and what nobody can read is said and not kept as a number', () => {
  const read = (text: string, schema: DataSchema = AMOUNT) => [valueOf(text, schema), saidOf('x', 'is', text, schema)]
  expect(read('1,000')).toEqual(['1000', { as: '1000' }])
  expect(read('4.812.330,10')).toEqual(['4812330.10', { as: '4812330.10' }])
  expect(read('1.000')).toEqual(['1.000', null])
  expect(read('about 5')).toEqual(['about 5', { wrong: 'number' }])
  expect(read('1,000', WHOLE)).toEqual([1000, { as: '1000' }])
  expect(read('7.5', WHOLE)).toEqual(['7.5', { wrong: 'number' }])
  expect(read('silver', KIND)).toEqual(['silver', { wrong: 'value' }])
  expect(saidOf('x', 'text', '20 to 10', WHOLE)).toEqual({ wrong: 'value' })
  expect(saidOf('x', 'is', '', WHOLE)).toBeNull()
})

test('what says more than cases keeps the form of the format, and nothing of it is lost', () => {
  const rule = delivery()
  for (const more of [{ expressions: { a: '1' } }, { decided_by: 'role:sales-head' }, { table: { fits: 'list', rows: [] } }, { table: { rows: [], variants: {} } }, { input: { type: 'object', properties: { a: { type: 'array', items: { type: 'string' } } } } }, { input: { type: 'object', properties: { a: { type: 'string', nullable: true } } } }]) expect([more, casesOf({ ...rule, ...more })]).toEqual([more, null])
  expect(withCases(rule, casesOf(rule)!)).toEqual(rule)
  // what somebody noted at a case stays with it, and a case without a note says nothing
  expect((rule.table as { rows: Array<{ id: string; note?: string }> }).rows.map(({ id, note }) => [id, note])).toEqual([['row-1', undefined], ['row-2', 'Since 2026.']])
  expect(casesOf({})).toEqual({ rows: [], otherwise: null, fits: 'one' })
  expect(casesInWords(t, { ...rule, expressions: { a: '1' } })).toBeNull()
})

test('many cases: the head of the entry says the first ones and how many more there are', () => {
  const rule = delivery()
  const rows = Array.from({ length: 9 }, (_, at) => ({ id: `row-${at + 1}`, when: {}, then: { deliveryIsFree: true }, note: '' }))
  const said = casesInWords(t, withCases(rule, { rows, otherwise: null, fits: 'one' }))!
  expect([said.length, said[0], said[6], said[7]]).toEqual([8, 'In every case: Delivery is free: yes.', '3 more cases stand below, field by field.', 'Only one of the cases may fit.'])
})

test('the form shows each case with its values, and waits with the cases until the rule decides something', () => {
  const form = (content: Content) => html(<RuleFields content={content} isNew disabled={false} onChange={() => {}} />)
  const shown = form(delivery())
  for (const part of ['data-rule-case="row-1"', 'data-rule-case="row-2"', 'data-rule-otherwise=""', 'data-rule-fits=""', 'value="1000"']) expect(shown).toContain(part)
  const begun = form({})
  expect(begun).toContain('First say above what the rule decides')
  expect(begun).not.toContain('data-add-case')
})
