/** The step that reshapes data in TypeScript (./packages/orders.ts) says the same as in YAML (packages/agent-spec/fixtures/v1/orders). */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, decimal, list, optional, role, workflow } from '@nexgile/adk'
import type { ListExpr, ResultBuilder, StepBuilder, TextExpr } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import orders from './packages/orders.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/orders')

test('the step on the page of the guide is the one of this package', () => {
  const read = (path: string) => readFileSync(resolve(import.meta.dir, '../../../../..', path), 'utf8').replaceAll('\r\n', '\n')
  const step = /```ts\n([\s\S]*?)```/.exec(read('docs/agents/reshape-data.md'))![1]!
  expect(read('packages/adk/src/kit/__tests__/packages/orders.ts')).toContain(step.trimEnd().split('\n').map((line) => `    ${line}`).join('\n'))
})

test('lists that are put together, their sums, days and a table are the same in TypeScript and in YAML', () => {
  const built = build(orders)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.workflows).toEqual(theirs.package.model.workflows)
  expect(mine.package.model.tests).toEqual(theirs.package.model.tests)
})

const INPUT = { lines: list({ part: 'text', quantity: 'integer', price: decimal({ currency: 'EUR' }), note: optional('text') }), names: list('text'), answer: 'text' } as const
type W = StepBuilder<typeof INPUT>
/** What a function that writes one step down gives: the steps of the file, or what is wrong. */
function written(describe: (w: W) => unknown): { steps?: any[]; messages: string[] } {
  const one = workflow('one', { timeZone: 'UTC', case: { key: ({ input }) => input.answer }, input: INPUT, deadline: '1h' }, (w) => {
    describe(w)
  })
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('lead'), contents: [one] }))
  if (!built.ok) return { messages: built.problems.map(({ message }) => message) }
  const read = readPackage(built.files)
  if (!read.ok) throw new Error('It cannot be read.')
  return { steps: read.package.model.workflows.one!.steps, messages: checkPackage(built.files).findings.map(({ message }) => message) }
}
const resultsOf = (describe: (w: W) => unknown) => {
  const { steps, messages } = written(describe)
  expect(messages).toEqual([])
  return steps![0].results
}

describe('the step data', () => {
  test('what the function gives back are its results, and one that has a name already is written once', () => {
    expect(resultsOf((w) => w.data('sums', () => ({ total: w.input.lines.sum('price'), count: w.input.lines.length() })))).toEqual({ total: 'sum(${input.lines}, "price")', count: 'len(${input.lines})' })
    expect(resultsOf((w) => w.data('sums', (data) => {
      const dear = data.result('dear', w.input.lines.where('price', '>', '100'))
      return { total: dear.sum('price'), dear, again: dear }
    }))).toEqual({ dear: 'where(${input.lines}, "price", ">", 100)', total: 'sum(${steps.sums.output.dear}, "price")', again: '${steps.sums.output.dear}' })
    // nothing has to be given back
    expect(resultsOf((w) => w.data('sums', (data) => { data.result('count', w.input.names.length()) }))).toEqual({ count: 'len(${input.names})' })
  })

  test('the item, its place and the text of an expression', () => {
    expect(resultsOf((w) => w.data('rows', (data) => ({
      rows: data.each('rows', w.input.lines, (line, index) => ({ place: index.plus(1), total: line.price.times(line.quantity), name: 'lower(${item.part})' })),
      few: data.each('few', w.input.lines, (line) => ({ part: line.part }), { only: true }),
      names: data.each('names', w.input.names, (name) => ({ name: (name as TextExpr).lower() })),
    })))).toEqual({
      rows: { each: '${input.lines}', fields: { place: '${index} + 1', total: '${item.price} * ${item.quantity}', name: 'lower(${item.part})' } },
      few: { each: '${input.lines}', fields: { part: '${item.part}' }, only: true },
      names: { each: '${input.names}', fields: { name: 'lower(${item})' } },
    })
  })

  test('later steps know the kinds of the results', () => {
    const { steps, messages } = written((w) => {
      const step = w.data('rows', (data) => ({
        rows: data.each('rows', w.input.lines, (line) => ({ total: line.price.times(line.quantity) })),
        answer: data.result('answer', w.input.answer.asJson(), { count: 'integer', due: optional('date') }),
        size: w.input.names.length(),
      }))
      const { rows, answer, size } = step.output
      const total: ListExpr<'decimal'> = rows.pick('total')
      w.data('more', () => ({ most: total.largest(), parts: rows.where('part', '==', '7'), dear: rows.where('total', '>', '7') }), { when: answer.count.above(1).and(size.above(2)).and(answer.due.isMissing().or(answer.due.above('2027-01-01'))) })
      // @ts-expect-error a field that no item has
      rows.pick('totals')
      // @ts-expect-error a name that is no result
      if (step.output.row) throw new Error('There is no such result.')
    })
    // the last two lines of the function are what somebody who writes no types would see
    expect(steps).toBeUndefined()
    expect(messages).toEqual([expect.stringContaining('There is no field "row" in the output of the step "rows" (its results). Its fields are: rows, answer, size.')])
  })

  test('a number beside a field is a number, and a text a text', () => {
    const { steps } = written((w) => {
      const step = w.data('rows', (data) => ({ rows: data.each('rows', w.input.lines, (line) => ({ total: line.price.times(line.quantity) })), size: w.input.names.length() }))
      w.data('more', () => ({ parts: step.output.rows.where('part', '==', '7'), dear: step.output.rows.where('total', '>', '7') }), { when: step.output.size.above(2) })
    })
    expect(steps![1]).toMatchObject({ when: '${steps.rows.output.size} > 2', results: { parts: 'where(${steps.rows.output.rows}, "part", "==", "7")', dear: 'where(${steps.rows.output.rows}, "total", ">", 7)' } })
  })

  const wrong: [string, (w: W, data: ResultBuilder) => unknown, string][] = [
    ['no result', () => undefined, 'gives back at least one result'],
    ['a value alone', (w) => w.input.names.length(), 'gives back its results by name: return { lines, plants }.'],
    ['a fixed value', () => ({ yes: true as never }), 'The result "yes" of the step "one" needs a value of the case or something that was calculated from one. This is boolean true.'],
    ['a name twice', (w, data) => { data.result('a', w.input.names); data.result('a', w.input.names) }, 'The step "one" has two results that are called "a".'],
    ['a step inside of it', (w) => { w.wait('rest', { for: '1h' }) }, 'The step "rest" is written inside the function that gives the results of a step "data".'],
    ['no function for the fields', (w, data) => ({ a: data.each('a', w.input.lines, { b: 'x' } as never) }), 'a function says what is calculated for each item'],
    ['fields without names', (w, data) => ({ a: data.each('a', w.input.lines, (line) => line.price as never) }), 'gives back fields by name'],
    ['an option that is not there', (w, data) => ({ a: data.each('a', w.input.lines, (line) => ({ b: line.price }), { onlyNew: true } as never) }), 'has no field "onlyNew"'],
    ['a promise', async (w) => ({ a: w.input.names }), 'is "async" or gives a promise'],
    ['something that is looked at and lost', (w) => ({ a: w.input.names.length(), ...(w.input.answer.is('x') && {}) }), 'was looked at here and is not part of the result'],
  ]
  for (const [what, results, message] of wrong) {
    test(`it says what is wrong: ${what}`, () => {
      const { messages } = written((w) => w.data('one', (data) => results(w, data) as never))
      expect(messages).toHaveLength(1)
      expect(messages[0]).toContain(message)
    })
  }

  test('results in place of a function', () => {
    expect(written((w) => w.data('one', { total: w.input.lines.sum('price') } as never)).messages).toEqual([expect.stringContaining("w.data('one', (data) => ({ total: w.input.lines.sum('price') }))")])
  })

  test('a retry is no field of it: the same values give the same result', () => {
    expect(written((w) => w.data('one', () => ({ a: w.input.names }), { retry: { attempts: 2, wait: '1s' } } as never)).messages).toEqual([expect.stringContaining('has no field "retry"')])
  })
})
