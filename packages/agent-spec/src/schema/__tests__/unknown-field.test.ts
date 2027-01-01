import { expect, test } from 'bun:test'
import { parse } from 'yaml'
import { EditSchema } from '../../improve/change.ts'
import { checkData } from '../data-check.ts'
import { RuleSchema } from '../rules.ts'
import { readPart } from '../problems.ts'
import { TestSchema } from '../tests.ts'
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

const problemsOf = (value: unknown) => { const read = readPart(WorkflowSchema, value); return read.ok ? [] : read.problems.map(({ path, message }) => [path.join('.'), message]) }
const END = { id: 'over', title: 'Over', kind: 'end', result: 'done' }
const LATE = { ...END, id: 'late' }
const flow = (steps: object[], more: object = {}) => ({ id: 'w', title: 'W', time_zone: 'Europe/Berlin', case: { key: '${input.a}' }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { type: 'object', properties: { a: { type: 'string' } } }, steps, deadline: '1d', ...more })

test('a comma in a text without quotes, which makes a field of the rest', () => {
  const written = parse('{ value: yes, label: Yes, the access is there }') as object
  const ask = { id: 'ask', title: 'Ask', kind: 'ask', to: 'role:lead', question: 'Is it there?', form: [{ id: 'there', title: 'There', kind: 'choice', options: [written] }], deadline: '1d' }
  const said = problemsOf(flow([ask, END])).find(([path]) => path!.endsWith('the access is there'))
  expect(said![1]).toBe('There is no field "the access is there" here. Inside { } a comma ends a text. Put the whole text in quotes, as in { label: "Yes, it is there" }.')
  // one word behind the comma can also be a field that somebody has begun, so that is a question
  const one = { ...ask, form: [{ ...ask.form[0]!, options: [parse('{ value: true, label: Yes, confirmed }') as object] }] }
  expect(problemsOf(flow([one, END])).find(([path]) => path!.endsWith('confirmed'))![1]).toBe('There is no field "confirmed" here. Does it belong to the text before it? Inside { } a comma ends a text. Put the whole text in quotes, as in { label: "Yes, it is there" }.')
  expect(problemsOf(flow([END], { owner: null })).map(([, message]) => message)).toEqual([expect.stringContaining('Possible here: ')])
  // a name of two words with a value was meant as a field
  expect(problemsOf(flow([END], { 'what for': 'x' })).map(([, message]) => message)).toEqual([expect.not.stringContaining('comma')])
})

test('"then" beside the steps of the whole workflow: there is nothing after them', () => {
  expect(problemsOf(flow([END], { on_failure: { steps: [LATE], then: 'stop' } }))).toEqual([['on_failure.then', 'There is no field "then" here. The "on_failure" of the whole workflow has only "steps": after them the run has ended.']])
})

test('a mistake in the steps of "otherwise" is said, and not that the list should be empty', () => {
  const choose = (steps: unknown[]) => flow([{ id: 'which', title: 'Which', kind: 'choose', branches: [{ id: 'yes', title: 'Yes', when: "${input.a} == 'x'", steps: [END] }], otherwise: { steps } }])
  expect(problemsOf(choose([]))).toEqual([])
  expect(problemsOf(choose([LATE]))).toEqual([])
  const { result: _, ...without } = LATE
  expect(problemsOf(choose([without])).map(([path]) => path)).toEqual(['steps.0.otherwise.steps.0.result'])
  expect(problemsOf(choose([{ id: 'go-on', title: 'Go on', kind: 'nothing' }])).map(([, message]) => message)).toEqual([expect.stringContaining('The kind of a step is one of')])
})

test('an empty list: how "nothing" is said at this place', () => {
  const branch = { id: 'yes', title: 'Yes', when: "${input.a} == 'x'" }
  const choose = { id: 'which', title: 'Which', kind: 'choose', branches: [{ ...branch, steps: [] }], otherwise: { steps: [END] } }
  expect(problemsOf(flow([choose]))).toEqual([['steps.0.branches.0.steps', expect.stringContaining('Only "otherwise" may have no steps.')]])
  const read = { id: 'look', title: 'Look', kind: 'read', read: 'get-a', on_failure: { steps: [], then: 'continue' } }
  expect(problemsOf(flow([read, END]))).toEqual([['steps.0.on_failure.steps', expect.stringContaining('"on_failure: continue"')]])
  expect(problemsOf(flow([{ ...read, on_failure: 'continue' }, END]))).toEqual([])
  expect(problemsOf(flow([END], { on_failure: { steps: [] } }))).toEqual([['on_failure.steps', 'This list is empty. Take the field "on_failure" out when nothing has to be done.']])
  expect(problemsOf(flow([]))).toEqual([['steps', 'This list is empty. Write at least one.']])

  const test = readPart(TestSchema, { id: 't', title: 'T', workflow: 'w', input: {}, answers: [], expect: { state: 'done', actions: [] } })
  expect(test.ok ? [] : test.problems.map(({ path, message }) => [path.join('.'), message])).toEqual([
    ['answers', 'This list is empty. Take the field "answers" out when nobody is asked.'],
    ['expect.actions', expect.stringContaining('"- { action: <id>, times: 0 }"')],
  ])
})

test('a field that says which form is meant: the words that there are, in our own sentence', () => {
  const input = (account: object) => problemsOf(flow([END], { input: { type: 'object', properties: { account }, required: [] } }))
  expect(input({})).toEqual([['input.properties.account.type', expect.stringMatching(/^The field "type" is missing\. Write one of "string", .*"object"\.$/)]])
  // a form that has no sentence of its own for a wrong word
  const move = readPart(EditSchema, { do: 'throw' })
  expect(move.ok ? [] : move.problems.map(({ path, message }) => [path.join('.'), message])).toEqual([['do', expect.stringMatching(/^Write one of "[^']*", not the text "throw"\.$/)]])
  expect(problemsOf(flow([{ id: 'a', title: 'A' }, END]))).toEqual([['steps.0.kind', expect.stringMatching(/^The field "kind" is missing\. Write one of "agent", /)]])
})
