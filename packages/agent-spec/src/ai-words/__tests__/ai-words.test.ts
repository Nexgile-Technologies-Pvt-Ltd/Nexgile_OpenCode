import { describe, expect, test } from 'bun:test'
import { checkExpression, checkValue, type ExprType, type ExprTypes, type ExprValues } from '../../expr/index.ts'
import type { Json, Step, Workflow } from '../../schema/index.ts'
import { aiWordsIn, holdsAiText, holdsText, isMoreThanALine } from '../index.ts'

type Made = Record<string, unknown> & { kind: string }
const steps = (of: Record<string, Made>): Step[] => Object.entries(of).map(([id, step]) => ({ id, title: id, ...step })) as unknown as Step[]
const workflow = (of: Record<string, Made>, more: Partial<Workflow> = {}): Workflow => ({ id: 'letter', steps: steps(of), ...more }) as unknown as Workflow
const WRITE = { kind: 'agent', agent: 'writer', with: {} }
const LETTER = { kind: 'write-file', name: 'Letter' }

/** Whether `value` in a step behind these steps holds words of a model. */
function ask(of: Record<string, Made>, value: Json, more: { workflows?: Workflow[]; input?: string[]; of?: Partial<Workflow> } = {}): boolean {
  const all = workflow({ ...of, letter: LETTER }, more.of)
  const words = aiWordsIn(all, Object.fromEntries((more.workflows ?? []).map((one) => [one.id, one])), more.input && ((field) => field === undefined || more.input!.includes(field)))
  return words.value(all.steps.at(-1)!, value)
}

describe('a value holds words of a model', () => {
  test('when an agent has written it, however deep it stands', () => {
    expect(ask({ write: WRITE }, '${steps.write.output.text}')).toBe(true)
    expect(ask({ write: WRITE }, { head: 'Dear customer', body: ['Hello', { text: 'So: ${steps.write.output.text}!' }] })).toBe(true)
    for (const kind of ['improve', 'plan', 'computer', 'workbench']) expect([kind, ask({ write: { ...WRITE, kind } }, '${steps.write.output}')]).toEqual([kind, true])
  })

  test('when a step has only handed it on or made another form of it', () => {
    const text = '${steps.write.output.text}'
    const through: Record<string, Made> = {
      data: { kind: 'data', results: { text: `upper(${text})`, day: '${input.day}' } },
      value: { kind: 'data', results: { text: { value: text, schema: { type: 'string' } } } },
      script: { kind: 'script', with: { a: '${input.day}', b: [text] } },
      code: { kind: 'code', with: { a: text } },
      protect: { kind: 'protect', value: text },
      remember: { kind: 'remember', name: 'last', set: text },
      workflow: { kind: 'workflow', workflow: 'sign', with: { words: text } },
      other: { kind: 'workflow', package: 'mail', workflow: 'sign', with: {} },
    }
    const sign = workflow({}, { id: 'sign', output: { text: '${input.words}', day: '${input.day}' } })
    for (const [name, step] of Object.entries(through)) expect([name, ask({ write: WRITE, between: step }, '${steps.between.output.text}', { workflows: [sign] })]).toEqual([name, true])
    // one field of the result is not the other
    expect(ask({ write: WRITE, between: through.data! }, '${steps.between.output.day}')).toBe(false)
    expect(ask({ write: WRITE, between: through.data! }, '${steps.between.output}')).toBe(true)
    expect(ask({ write: WRITE, between: through.workflow! }, '${steps.between.output.day}', { workflows: [sign] })).toBe(false)
  })

  test('in the items of a list, in a step around it or in a list that is made', () => {
    const lines = '${steps.write.output.lines}'
    const inside = (items: string, value: Json): boolean => {
      const all = workflow({ write: WRITE, read: { kind: 'read', read: 'orders' }, all: { kind: 'each', items, steps: steps({ letter: LETTER }), output: { text: '${item.text}' } } })
      return aiWordsIn(all, {}).value((all.steps[2] as Extract<Step, { kind: 'each' }>).steps[0]!, value)
    }
    expect(inside(lines, '${item.text}')).toBe(true)
    expect(inside('${steps.read.output.orders}', '${item.text}')).toBe(false)
    expect(inside(lines, '${index}')).toBe(false)
    const each = (items: string) => ({ all: { kind: 'each', items, steps: [], output: { text: '${item.text}' } } })
    expect(ask({ write: WRITE, ...each(lines) }, '${steps.all.output}')).toBe(true)
    expect(ask({ write: WRITE, read: { kind: 'read', read: 'orders' }, ...each('${steps.read.output.orders}') }, '${steps.all.output}')).toBe(false)
    const list = (each: string, text: string) => ({ made: { kind: 'data', results: { rows: { each, fields: { text } } } } })
    expect(ask({ write: WRITE, ...list(lines, '${item.text}') }, '${steps.made.output.rows}')).toBe(true)
    expect(ask({ write: WRITE, ...list('${input.orders}', '${item.text}') }, '${steps.made.output.rows}')).toBe(false)
    expect(ask({ write: WRITE, ...list('${input.orders}', '${steps.write.output.text}') }, '${steps.made.output.rows}')).toBe(true)
  })

  test('when a run before this one has kept it', () => {
    const keep = { keep: { kind: 'remember', name: 'last', set: '${steps.write.output.text}' } }
    expect(ask({ write: WRITE, ...keep }, '${kept.last}')).toBe(true)
    expect(ask({ write: WRITE, ...keep }, '${kept.other}')).toBe(false)
    // it is made longer each time
    expect(ask({ write: WRITE, more: { kind: 'remember', name: 'last', set: 'x ${kept.last}' } }, '${kept.last}')).toBe(false)
  })

  test('when the input of the run was written by one', () => {
    expect(ask({}, '${input.words}', { input: ['words'] })).toBe(true)
    expect(ask({}, '${input.day}', { input: ['words'] })).toBe(false)
    expect(ask({}, '${input.words}')).toBe(false)
  })

  test('not when somebody or something else has written it', () => {
    const others: Record<string, Made> = {
      read: { kind: 'read', read: 'customer', with: { name: '${steps.write.output.name}' } },
      action: { kind: 'action', action: 'book', with: { text: '${steps.write.output.text}' } },
      ask: { kind: 'ask', question: 'Is this right? ${steps.write.output.text}', form: [] },
      rule: { kind: 'rule', rule: 'limit', with: { text: '${steps.write.output.text}' } },
      classify: { kind: 'classify', of: '${steps.write.output.text}', classes: [] },
      rank: { kind: 'rank', items: '${input.items}' },
      file: { kind: 'write-file', name: 'x', with: { text: '${steps.write.output.text}' } },
    }
    for (const [name, step] of Object.entries(others)) expect([name, ask({ write: WRITE, other: step }, '${steps.other.output}')]).toEqual([name, false])
    expect(ask({ write: WRITE }, 'Dear customer, on ${run.startedAt} you wrote ${input.text}')).toBe(false)
    expect(ask({}, '${steps.nobody.output.text}')).toBe(false)
  })

  test('two workflows that start each other come to an end', () => {
    const [a, b] = ['b', 'a'].map((other, at) => workflow({ call: { kind: 'workflow', workflow: other, with: { text: '${input.text}' } } }, { id: ['a', 'b'][at], output: { text: '${steps.call.output.text}' } }))
    expect(ask({ call: { kind: 'workflow', workflow: 'a', with: {} } }, '${steps.call.output.text}', { workflows: [a!, b!] })).toBe(false)
  })
})

test('a text is more than a line', () => {
  const no = ['', ' ', 'Yes', 'Lamp "Aurora", brass, 40 W', 'Example Street 12, 10115 Berlin, Germany', `https://example.com/${'a'.repeat(200)}`, 'A'.repeat(500), '12 400,50 EUR', '東京都千代田区']
  const yes = [
    'We are sorry that your parcel came late. You get the cost of sending it back by Friday.', 'Ihre Lampe wurde am Montag geprüft.\nDer Schalter ist gebrochen, und wir schicken Ihnen heute eine neue.',
    '荷物の到着が遅れて申し訳ございません。送料は金曜日までにお返しいたします。',
  ]
  for (const text of no) expect([text, isMoreThanALine(text)]).toEqual([text, false])
  for (const text of yes) expect([text, isMoreThanALine(text)]).toEqual([text, true])
  expect(holdsText({ a: 1, b: null, c: [true, { d: yes[0]! }] })).toBe(true)
  expect(holdsText([no[3]!, 4, null])).toBe(false)
})

test('the words of the package around it, and a name that a model has read, are no text of a model', () => {
  const LONG = 'We are sorry that your parcel came late. You get the cost of sending it back by Friday, without doing anything.'
  const isFrom = (reference: string) => reference.startsWith('${steps.write.')
  const values = (output: Json, input: Json = {}) => ({ steps: { write: { output } }, input }) as unknown as ExprValues
  const ask = (template: Json, output: Json, input?: Json): boolean => {
    const { value } = checkValue(template, typesOf(output, input))
    if (!value) throw new Error('The template has a mistake')
    return holdsAiText(value, values(output, input), isFrom)
  }
  const head = 'Dear ${steps.write.output.name}, thank you for your letter of ${input.day}. We have read it, and a person looks at it until Monday at the latest. Your number is ${input.number}'
  expect(ask(head, { name: 'Olivia' }, { day: '2 January', number: '17' })).toBe(false)
  expect(ask('Hello,\n\n${steps.write.output.text}\n\nYour team', { text: LONG })).toBe(true)
  expect(ask('${steps.write.output.text}', { text: LONG })).toBe(true)
  expect(ask('${steps.write.output.text}', { text: 'Yes' })).toBe(false)
  // the long text is what the customer wrote
  for (const template of ['${steps.write.output.name}: ${input.letter}', '${input.letter} ${steps.write.output.name}', '${input.letter}${steps.write.output.name}']) expect(ask(template, { name: 'Olivia' }, { letter: LONG })).toBe(false)
  expect(ask({ to: 'a@acme.test', lines: ['x', { body: '${steps.write.output.text}' }] }, { text: LONG })).toBe(true)
  expect(ask({ rows: '${steps.write.output.rows}' }, { rows: [{ text: LONG }] })).toBe(true)
  expect(ask({ body: LONG }, { text: LONG })).toBe(false)
  const { expression } = checkExpression('${steps.write.output.rows}', typesOf({ rows: [{ text: LONG }] }))
  expect(holdsAiText(expression!, values({ rows: [{ text: LONG }] }), isFrom)).toBe(true)
  expect(holdsAiText(expression!, values({ rows: [{ text: 'Yes' }] }), isFrom)).toBe(false)
})

/** As the schemas of the package would say it. */
const typesOf = (output: Json, input: Json = {}): ExprTypes => ({ steps: { write: { type: typeLike(output) } }, input: typeLike(input) }) as unknown as ExprTypes
const typeLike = (value: Json): ExprType =>
  typeof value !== 'object' || value === null ? { kind: 'text' } : Array.isArray(value) ? { kind: 'list', of: typeLike(value[0]!) } : { kind: 'object', fields: Object.fromEntries(Object.entries(value).map(([name, one]) => [name, { type: typeLike(one) }])) }
