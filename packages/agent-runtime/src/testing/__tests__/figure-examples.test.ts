/** The ten examples of the made-up company, held against the sixty questions without any model: which of them would a model be told, and does it fit? */
import { expect, test } from 'bun:test'
import { askableOf, checkQuestion, exampleOf, shapeOf, tellTables, type Askable } from '@nexgile/agent-spec/asked'
import { PACKAGE_PARTS, readPart, type PackageExample } from '@nexgile/agent-spec/schema'
import { FIGURE_EXAMPLES, figureExampleFiles } from '../figure-examples.ts'
import { FIGURE_QUESTIONS } from '../figure-questions.ts'
import { figureMap } from '../figures.ts'

const TODAY = '2027-06-01'
const OPTIONS = { today: TODAY, limit: 100 }
const read = (): Record<string, PackageExample> =>
  Object.fromEntries(Object.entries(figureExampleFiles()).map(([path, text]) => {
    const found = readPart(PACKAGE_PARTS.examples.schema, JSON.parse(text) as object)
    if (!found.ok) throw new Error(`${path}: ${JSON.stringify(found.problems)}`)
    return [(found.value as PackageExample).id, found.value as PackageExample]
  }))
const map = figureMap()
const askable: Askable = askableOf({ ...map, examples: read() }, Object.keys(map.objects), TODAY)
const checked = (query: string) => {
  const found = checkQuestion(query, askable, OPTIONS)
  if (!found.ok) throw new Error(`${query}: ${found.problems[0]!.message}`)
  return found.question
}

test('each of the ten can be asked, and none of them is one of the sixty', () => {
  expect(FIGURE_EXAMPLES).toHaveLength(10)
  expect(new Set(FIGURE_EXAMPLES.map(({ query }) => shapeOf(checked(query)))).size).toBe(10)
  const asked = FIGURE_QUESTIONS.map(({ asks }) => asks.toLowerCase())
  expect(FIGURE_EXAMPLES.filter(({ question, also = [] }) => [question, ...also].some((one) => asked.includes(one.toLowerCase())))).toEqual([])
})

test('a question whose right query has the form of an example is told this example', () => {
  const rows = FIGURE_QUESTIONS.map(({ asks, query }) => ({ asks, follows: exampleOf(askable, checked(query), OPTIONS), told: tellTables(askable, [asks]).examples }))
  const alike = rows.filter(({ follows }) => follows !== null)
  expect(alike.map(({ follows }) => follows).sort()).toEqual(['best-customers', 'cancelled-share', 'complaints-by-reason', 'group-turnover', 'large-orders', 'late-deliveries', 'overdue-invoices', 'pieces-by-group', 'turnover-by-country'])
  // and it is the first one, of at most four
  expect(alike.filter(({ follows, told }) => told[0] !== follows)).toEqual([])
  expect(Math.max(...rows.map(({ told }) => told.length))).toBeLessThanOrEqual(4)
})

test('one question finds its example in other words too', () => {
  const asked = [
    'Show me our top customers of last year', 'Which customers bought the most this year?', 'Our biggest customers in Austria last quarter', 'The five best customers of 2026, please', 'Who are the customers with the highest sales?', 'customers by turnover, best first',
  ]
  expect(asked.filter((words) => !tellTables(askable, [words]).examples.includes('best-customers'))).toEqual([])
})
