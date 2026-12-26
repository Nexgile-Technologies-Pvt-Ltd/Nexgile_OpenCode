import { expect, test } from 'bun:test'
import { checkData } from '../data-check.ts'
import { RuleSchema } from '../rules.ts'
import { readPart } from '../problems.ts'
import { WorkflowSchema } from '../workflows.ts'
import { unknownDataField } from '../unknown-field.ts'

const INPUT = { type: 'object' as const, properties: { wanted_until: { type: 'string' as const, format: 'date' as const }, asked_on: { type: 'string' as const, format: 'date' as const } } }
const messages = (value: unknown) => checkData(INPUT, value).map(({ message }) => message)

test('a field that the data does not have: the one that was meant, or the ones that there are', () => {
  expect(messages({ wantedUntil: '2027-01-15' })).toEqual(['There is no field "wantedUntil" here. Did you mean "wanted_until"?'])
  expect(messages({ today: '2027-01-15' })).toEqual(['There is no field "today" here. Possible here: wanted_until, asked_on.'])
  expect(checkData({ type: 'object', properties: {} }, { today: 1 }).map(({ message }) => message)).toEqual(['There is no field "today" here.'])
})

test('of many fields the first twenty are listed, and a long name is cut', () => {
  const many = Array.from({ length: 23 }, (_, index) => `field_${index}`)
  expect(unknownDataField('today', many)).toEndWith(' Possible here: field_0, field_1, field_2, field_3, field_4, field_5, field_6, field_7, field_8, field_9, field_10, field_11, field_12, field_13, field_14, field_15, field_16, field_17, field_18, field_19, and 3 more.')
  expect(unknownDataField('today', many.slice(0, 20))).toEndWith('field_18, field_19.')
  expect(unknownDataField('x'.repeat(200), [])).toBe(`There is no field "${'x'.repeat(57)}..." here.`)
})

test('"otherwise" and "then" at the wrong level: where they stand', () => {
  const end = { id: 'over', title: 'Over', kind: 'end', result: 'done' }
  const branch = { id: 'yes', title: 'Yes', when: "${input.a} == 'x'", steps: [end], otherwise: { steps: [] } }
  const workflow = (step: object) => ({ id: 'w', title: 'W', input: { type: 'object', properties: { a: { type: 'string' } } }, steps: [step], deadline: '1d' })
  const said = (value: unknown, schema: Parameters<typeof readPart>[0] = WorkflowSchema) => { const read = readPart(schema, value); return read.ok ? [] : read.problems.filter(({ code }) => code === 'unknown_field').map(({ path, message }) => [path.join('.'), message]) }
  expect(said(workflow({ id: 'which', title: 'Which', kind: 'choose', branches: [branch] }))).toEqual([['steps.0.branches.0.otherwise', 'There is no field "otherwise" here. It stands beside the "branches" of a step, or beside the "rows" of a table, and not inside one of them.']])
  expect(said(workflow({ id: 'which', title: 'Which', kind: 'choose', branches: [{ id: 'yes', title: 'Yes', when: branch.when, steps: [end] }], otherwise: { steps: [], then: 'stop' } })).map(([path]) => path)).toEqual(['steps.0.otherwise.then'])
  const rule = { id: 'r', title: 'R', input: INPUT, output: INPUT, table: { fits: 'one', rows: [{ id: 'a', when: {}, then: {}, otherwise: {} }] } }
  expect(said(rule, RuleSchema)[0]![1]).toContain('beside the "rows" of a table')
})
