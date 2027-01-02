/** What tables mean and which rows a role sees, in TypeScript (./packages/sales.ts), says the same as the one in YAML (packages/agent-spec/fixtures/v1/sales). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agentPackage, build, date, dateTime, decimal, number, object, optional, role, today, daysBetween, isMissing, workingDaysBetween } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import sales from './packages/sales.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/sales')

test('tables, columns, rows for each role, numbers and examples are the same in TypeScript and in YAML', () => {
  const built = build(sales)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()]).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(mine.package.model.objects).toEqual(theirs.package.model.objects)
  expect(mine.package.model.numbers).toEqual(theirs.package.model.numbers)
  expect(mine.package.model.examples).toEqual(theirs.package.model.examples)
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})

const FROM = { state: 'draft', owner: role('sales-head'), valid: { from: '2027-01-01', until: null }, source: { kind: 'database', ref: 'warehouse' } } as const
const FIELDS = { id: 'text', ordered: dateTime(), promised: date(), shipped: optional(date({ nullable: true })), net: decimal({ currency: 'EUR' }), rep: 'text', region: 'text', not: 'integer' } as const
const COLUMNS = { net: { agentsMay: ['add_up'] }, region: { agentsMay: ['group'] } } as const
const of = (...contents: unknown[]) => build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), connections: { warehouse: { kind: 'sql', access: 'itself' } }, contents: contents as never }))
const modelOf = (...contents: unknown[]) => {
  const built = of(...contents)
  if (!built.ok) throw new Error(JSON.stringify(built.problems))
  return built.package
}
const order = object('order', { table: 'orders', key: ['id'], fields: FIELDS, questions: { connection: 'warehouse', columns: COLUMNS, rows: [] }, ...FROM })

test('conditions and formulas in code become the texts of the format, with the bare names of the columns', () => {
  const rows = object('order', {
    table: 'orders', key: ['id'], fields: FIELDS, ...FROM,
    questions: {
      connection: 'warehouse', columns: {},
      rows: [
        { who: role('a'), where: ({ row, person }) => row.rep.is(person.email).and(row.region.oneOf('DE', 'AT').or(isMissing(row.shipped))) },
        { who: role('b'), where: ({ row }) => daysBetween(row.promised, today()).above(3).not() },
        { who: role('c'), where: 'region == "DE"' },
        { who: role('d'), where: ({ row }) => `${row.region} == "DE"` },
        { who: role('e'), where: ({ row }) => row.not.is(1) },
      ],
    },
  })
  expect(modelOf(rows).objects.order!.questions!.rows.map((one) => one.where)).toEqual([
    'rep == ${person.email} and (one_of(region, "DE", "AT") or is_missing(shipped))', 'not days_between(promised, today()) > 3', 'region == "DE"', 'region == "DE"', '${row.not} == 1',
  ])
  const formulas = [
    number('n1', { object: order, formula: ({ row, average }) => average(daysBetween(row.ordered, row.shipped)), ...FROM }),
    number('n2', { object: () => order, formula: ({ row, count }) => count(row.shipped.atMost(row.promised)).times(100).dividedBy(count()), ...FROM }),
    number('n3', { object: order, formula: ({ row, largest, smallest }) => largest(row.net).minus(smallest(row.net, row.region.is('DE'))), ...FROM }),
    number('n4', { object: order, formula: ({ row, countDifferent }) => countDifferent(row.rep), where: ({ row }) => row.net.above('0.5'), ...FROM }),
    number('n6', { object: order, formula: ({ row, median, average }) => median(daysBetween(row.ordered, row.shipped), row.region.is('DE')).minus(average(daysBetween(row.ordered, row.shipped))), ...FROM }),
    number('n7', { object: order, formula: ({ row, percentile }) => percentile(row.net, '0.9').plus(percentile(row.net, '0.25', row.region.is('DE'))), ...FROM }),
    number('n5', { object: order, formula: ({ row, sum }) => sum(workingDaysBetween(row.ordered, row.shipped)), where: ({ row }) => workingDaysBetween(row.ordered, row.shipped, 'Day in "the shop"').above(2), ...FROM }),
  ]
  const { numbers } = modelOf(...formulas)
  expect(['n1', 'n2', 'n3', 'n4', 'n5'].map((id) => numbers[id]!.formula)).toEqual([
    'average(days_between(ordered, shipped))', 'count(shipped <= promised) * 100 / count()', 'max(net) - min(net, region == "DE")', 'count_different(rep)', 'sum(working_days_between(ordered, shipped))',
  ])
  expect(numbers.n4!.where).toBe('net > 0.5')
  expect([numbers.n6!.formula, numbers.n7!.formula]).toEqual(['median(days_between(ordered, shipped), region == "DE") - average(days_between(ordered, shipped))', 'percentile(net, 0.9) + percentile(net, 0.25, region == "DE")'])
  for (const share of ['90', '0', '1', '.25', '1.5', '-0.5', 'nine']) expect(() => modelOf(number('n8', { object: order, formula: ({ row, percentile }) => percentile(row.net, share), ...FROM }))).toThrow("'0.9' is the value that 90 of a hundred stay below")
  // where the map has more than one kind of working days, a number names the word
  expect(numbers.n5!.where).toBe('working_days_between(ordered, shipped, "Day in \\"the shop\\"") > 2')
})

test('what cannot be right is refused with a sentence', () => {
  const said = (...contents: unknown[]) => {
    const built = of(...contents)
    return built.ok ? [] : built.problems.map(({ message }) => message)
  }
  const asked = (questions: unknown) => said(object('order', { table: 'orders', key: ['id'], fields: FIELDS, questions: questions as never, ...FROM }))[0]
  expect(asked({ connection: 'warehouse', rows: [] })).toStartWith('The object "order": "columns" is missing.')
  expect(asked({ connection: 'warehouse', columns: { nett: { agentsMay: 'never' } }, rows: [] })).toStartWith('The object "order": "questions.columns" names the field "nett", and "fields" has no such field.')
  expect(asked({ connection: 'warehouse', columns: { net: { agents_may: 'never' } }, rows: [] })).toBe('The object "order": questions.columns.net has no field "agents_may". Write "agentsMay".')
  expect(asked({ connection: 'warehouse', columns: { net: {} }, rows: [] })).toStartWith('The object "order": "agentsMay" is missing.')
  expect(asked({ connection: 'warehouse', columns: 'all', rows: [] })).toContain('says for each field what agents may do with it')
  expect(asked({ connection: 'warehouse', columns: {}, rows: 'all' })).toContain('is a list that says which rows each role sees')
  expect(asked({ connection: 'warehouse', columns: {}, rows: [{ who: role('a') }] })).toContain('Say which rows role:a sees')
  expect(asked({ connection: 'warehouse', columns: {}, rows: [{ who: role('a'), where: ({ row }: { row: { regoin: { is(value: string): unknown } } }) => row.regoin.is('DE') }] })).toContain('There is no field "regoin" in the object "order".')
  expect(asked({ connection: 'warehouse', columns: {}, rows: [{ who: role('a'), where: ({ row }: { row: { net: number } }) => row.net > 5 }] })).toContain('A sign of JavaScript')
  const formula = (given: unknown) => said(number('n', { object: order, formula: given as never, ...FROM }))[0]
  expect(formula(({ sum }: { sum(value: unknown): unknown }) => sum(5))).toBe('The number "n": sum() needs a column of the row or something that is calculated from one, such as row.net_amount.')
  expect(formula(({ row, count }: { row: { net: unknown }; count(only: unknown): unknown }) => count(row.net))).toContain('count() needs something that is true or false')
  expect(formula(undefined)).toStartWith('The number "n": "formula" is missing.')
  expect(said(number('n', { object: 'order' as never, formula: 'count()', ...FROM }))[0]).toContain('"object" names an entry of the package, and this is the text "order".')
})
