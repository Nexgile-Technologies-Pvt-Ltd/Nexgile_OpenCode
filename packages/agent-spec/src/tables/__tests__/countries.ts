/** One rule for refunds in eleven countries, written twice: as eleven tables, and as one basis with what is different in each of them. */
import type { ObjectData } from '../../schema/data.ts'
import { type Row, type Rule, RuleSchema, type Table, type Variant } from '../../schema/rules.ts'
import { differenceFrom } from '../index.ts'

export const INPUT: ObjectData = {
  type: 'object',
  properties: {
    customer: { type: 'object', properties: { region: { type: 'string', title: 'Region' }, plan: { type: 'string' } } },
    amount: { type: 'string', format: 'decimal', title: 'Amount' },
    reason: { type: 'string', enum: ['broken', 'too late', 'changed mind'], title: 'Reason' },
  },
  required: ['amount', 'reason'],
}
const OUTPUT: ObjectData = { type: 'object', properties: { result: { type: 'string', enum: ['pay', 'ask', 'refuse'] }, role: { type: 'string' } }, required: ['result'] }

export const BASIS: Table = {
  rows: [
    { id: 'small', when: { amount: { at_most: '500.00' }, reason: 'broken' }, then: { result: 'pay' } },
    { id: 'medium', when: { amount: { more: '500.00', at_most: '2000.00' }, reason: 'broken' }, then: { result: 'ask', role: 'finance-head' } },
    { id: 'large', when: { amount: { more: '2000.00' }, reason: 'broken' }, then: { result: 'ask', role: 'board' } },
    { id: 'late', when: { reason: ['too late', 'changed mind'] }, then: { result: 'refuse' } },
  ],
}

const change = (table: Table, id: string, to: Partial<Row>): Table => ({ ...table, rows: table.rows.map((row) => (row.id === id ? { ...row, ...to } : row)) })
/** The border between a small refund and a medium one. */
const border = (amount: string, table: Table = BASIS): Table =>
  change(change(table, 'small', { when: { amount: { at_most: amount }, reason: 'broken' } }), 'medium', { when: { amount: { more: amount, at_most: '2000.00' }, reason: 'broken' } })

/** Each country as if it had a table of its own. */
export const COUNTRIES: Readonly<Record<string, { title: string; table: Table }>> = {
  DE: { title: 'Germany', table: BASIS },
  AT: { title: 'Austria', table: change(border('300.00'), 'medium', { when: { amount: { more: '300.00', at_most: '2000.00' }, reason: 'broken' }, then: { result: 'ask', role: 'head-of-austria' } }) },
  CH: { title: 'Switzerland', table: { rows: [...BASIS.rows.slice(0, 3), { id: 'late-small', when: { amount: { at_most: '50.00' }, reason: 'too late' }, then: { result: 'pay' }, note: 'Only in Switzerland.' }, { id: 'late-other', when: { amount: { more: '50.00' }, reason: 'too late' }, then: { result: 'refuse' } }, { id: 'mind', when: { reason: 'changed mind' }, then: { result: 'refuse' } }] } },
  FR: { title: 'France', table: { rows: BASIS.rows.slice(0, 3), otherwise: { result: 'ask', role: 'head-of-france' } } },
  IT: { title: 'Italy', table: border('750.00') },
  ES: { title: 'Spain', table: change(BASIS, 'large', { then: { result: 'ask', role: 'head-of-spain' } }) },
  NL: { title: 'Netherlands', table: change(BASIS, 'late', { then: { result: 'ask', role: 'head-of-netherlands' } }) },
  BE: { title: 'Belgium', table: BASIS },
  LU: { title: 'Luxembourg', table: change(BASIS, 'medium', { then: { result: 'pay' } }) },
  DK: { title: 'Denmark', table: { rows: [{ id: 'nothing', when: { amount: { at_most: '0.00' }, reason: 'broken' }, then: { result: 'refuse' } }, ...border('400.00').rows.map((row) => (row.id === 'small' ? { ...row, when: { amount: { more: '0.00', at_most: '400.00' }, reason: 'broken' } } : row))] } },
  PL: { title: 'Poland', table: change(BASIS, 'large', { when: { amount: { more: '2000.00' }, reason: 'broken' }, then: { result: 'refuse' } }) },
}

export const ruleWith = (table: Table): Rule => RuleSchema.parse({
  id: 'refund-needs-person', title: 'Which refund needs a person?', input: INPUT, output: OUTPUT, table, state: 'approved', source: { kind: 'person', ref: 'person:olivia' }, owner: 'role:finance-head', valid: { from: '2027-01-01', until: null },
})

export const variantOf = (code: string, table: Table = BASIS): Variant => {
  const { title, table: whole } = COUNTRIES[code]!
  return { id: title.toLowerCase(), title, values: [code], ...differenceFrom(ruleWith(table) as Rule & { table: Table }, whole), state: 'approved' }
}

/** All in one table. */
export const allInOne = (more: Partial<NonNullable<Table['variants']>> = {}): Rule & { table: Table & { variants: NonNullable<Table['variants']> } } =>
  ruleWith({ ...BASIS, variants: { by: 'customer.region', of: Object.keys(COUNTRIES).map((code) => variantOf(code)), ...more } }) as ReturnType<typeof allInOne>
