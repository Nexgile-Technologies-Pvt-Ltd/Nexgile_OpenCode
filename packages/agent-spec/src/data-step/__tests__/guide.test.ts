/** The guide `docs/agents/reshape-data.md`: each function has an example there, and its result is the one that the Runtime calculates. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { checkExpression, evaluate, FUNCTION_NAMES, typeOfData, type Json } from '../../expr/index.ts'
import type { DataSchema } from '../../schema/data.ts'
import { PACKAGE_LIMITS } from '../../schema/limits.ts'
import { MOST_RESULT_ITEMS } from '../index.ts'

const read = (...path: string[]) => readFileSync(join(import.meta.dir, '../../../../..', ...path), 'utf8').replaceAll('\r\n', '\n')
const page = read('docs/agents/reshape-data.md')

const text = (format?: 'date' | 'date-time' | 'decimal') => ({ type: 'string', ...(format && { format }) }) as DataSchema
const object = (properties: Record<string, DataSchema>) => ({ type: 'object', properties, required: Object.keys(properties) }) as DataSchema
const list = (items: DataSchema) => ({ type: 'array', items }) as DataSchema
const INPUT = object({
  // an amount that is shared out needs somebody who gets it
  lines: { ...list(object({ part: text(), plant: text(), pieces: { type: 'integer' } })), minItems: 1 } as DataSchema,
  prices: list(object({ number: text(), price: text('decimal') })),
  orders: list(object({ id: text(), days: list(text('date')) })),
  address: object({ street: text(), city: text() }),
  signed: text('date'), ready: text('date-time'), holidays: list(text('date')), text: text(), file: text(), json: text(), written: text(), amount: text('decimal'),
})
/** Those on the page about expressions. */
const ELSEWHERE = [
  'contains', 'starts_with', 'ends_with', 'is_right_number', 'matches', 'lower', 'trim', 'len', 'number', 'decimal', 'round', 'min', 'max', 'days_between', 'minutes_between', 'today', 'where', 'sort', 'first', 'unique', 'pick', 'sum', 'join', 'one_of', 'is_missing',
]

test('each function has an example, and its result is right', () => {
  const input: unknown = parse(/<!-- input -->\n```yaml\n([\s\S]*?)```/.exec(page)![1]!)
  const examples = [...page.matchAll(/^\| `([a-z_0-9]+)(\(.*?\))` \| `(.*)` \|$/gm)].map(([, name, args, result]) => ({ name: name!, source: `${name}${args}`, result: JSON.parse(result!) as Json }))
  for (const { source, result } of examples) {
    const { expression, errors, warnings } = checkExpression(source, { input: typeOfData(INPUT) })
    expect([source, ...errors, ...warnings]).toEqual([source])
    const outcome = evaluate(expression!, { input, run: { id: 'r', caseId: 'c', startedAt: '2027-01-04T09:00:00Z', timeZone: 'Europe/Berlin' } })
    expect([source, outcome.ok && outcome.value]).toEqual([source, result])
  }
  expect([...new Set(examples.map(({ name }) => name))].sort()).toEqual(FUNCTION_NAMES.filter((name) => !ELSEWHERE.includes(name)).sort())
})

test('the steps on the page are those of the example packages, and the limits are those of the format', () => {
  for (const [id, file] of [['together', 'orders/workflows/price-order.yaml'], ['order', 'bulk-order/workflows/take-order.yaml']]) {
    const step = new RegExp(`\`\`\`yaml\\n(- id: ${id}\\n[\\s\\S]*?)\`\`\``).exec(page)![1]!
    const inFile = step.trimEnd().split('\n').map((line) => (line === '' ? '' : `  ${line}`)).join('\n')
    expect(read(`packages/agent-spec/fixtures/v1/${file}`)).toContain(`\n${inFile}\n`)
  }
  for (const [what, most] of [['Results of one step', PACKAGE_LIMITS.results], ['Fields of `each`', PACKAGE_LIMITS.resultFields], ['Items of a list that a function or a result gives, and rows of a file', MOST_RESULT_ITEMS]] as const) {
    expect(page).toContain(`| ${what} | ${most.toLocaleString('en-US')} |`)
  }
})
