/** What a page shows of a step `data` while somebody writes it (FLW-3): the check, the types and the values that a run would give. */
import { describe, expect, test } from 'bun:test'
import { edit, type Command } from '../../edit/index.ts'
import { readPackage, type PackageFiles } from '../../files/index.ts'
import { calculateResults, resultsAtOnce } from '../../data-step/index.ts'
import { checkExpression, evaluate, type ExprValues } from '../../expr/index.ts'
import type { DataResult, DataStep, StepPath } from '../../schema/index.ts'
import { good } from '../../check/__tests__/helpers.ts'
import { referencesFor, resultsNow, type ResultsOptions } from '../index.ts'

const FLOW = 'workflows/price-order.yaml'
const orders = good('orders')
const VALUES: ExprValues = {
  input: { orderId: 'A-1' },
  steps: {
    order: { output: { remarks: '{ "gift": true }', lines: [
      { part: 'P-10', plant: 'Kiel', quantity: 4, delivery: '2027-01-05T07:30:00Z' }, { part: 'P-20', plant: 'Ulm', quantity: 1, delivery: '2027-07-05T07:30:00Z' }, { part: 'P-99', plant: 'Ulm', quantity: 2, delivery: '2027-01-05T07:30:00Z' },
    ] } },
    prices: { output: [{ number: 'P-10', price: '12.50', currency: 'EUR' }, { number: 'P-20', price: '3.00', currency: 'EUR' }] },
  },
  run: { id: 'try', caseId: null, startedAt: '2027-01-04T10:00:00Z', timeZone: 'Europe/Berlin' },
}
const after = (files: PackageFiles, ...commands: Command[]): PackageFiles => commands.reduce((now, command) => {
  const done = edit(now, command)
  if (!done.ok) throw new Error(done.problem.message)
  return done.files
}, files)
const set = (path: (string | number)[], value: Extract<Command, { do: 'setField' }>['value']): Command => ({ do: 'setField', file: FLOW, path, value })
const shown = (files: PackageFiles, options: ResultsOptions = { values: VALUES }, path: (string | number)[] = ['steps', 2]) =>
  Object.fromEntries([...resultsNow(files, FLOW, path, options)].map(([name, { errors, outcome }]) => [name, errors.length > 0 ? errors.map(({ message }) => message).join(' ') : outcome === null ? null : outcome.ok ? outcome.value : `! ${outcome.message}`]))

describe('the results of a step on a page', () => {
  test('are those of the Runtime', () => {
    const model = readPackage(orders).package.model
    const step = model.workflows['price-order']!.steps[2] as DataStep
    // without the types of the workflow, so nothing here is shared with the page but the calculation itself
    const now = shown(orders)
    expect(Object.keys(now)).toEqual(Object.keys(step.results))
    expect(now).toMatchObject({
      without_price: 1,
      lines: [{ part: 'P-10', total: '50.00', delivery: '05.01.2027 08:30' }, { part: 'P-20', total: '3.00', delivery: '05.07.2027 09:30' }],
      plants: [{ plant: 'Kiel', currency: 'EUR', quantity: 4, total: '50.00' }, { plant: 'Ulm', currency: 'EUR', quantity: 1, total: '3.00' }],
      remarks: { gift: true },
    })
  })

  test('have a type also without values', () => {
    const found = resultsNow(orders, FLOW, ['steps', 2])
    expect(found.get('plants')).toMatchObject({ errors: [], outcome: null, type: { kind: 'list', of: { kind: 'object', fields: { plant: { type: { kind: 'text' } }, quantity: { type: { kind: 'whole' } } } } } })
    expect(found.get('without_price')?.type).toEqual({ kind: 'whole' })
    // the type of the whole result, and not of the list that it is made from: the day is a text now
    expect(found.get('lines')?.type).toMatchObject({ kind: 'list', of: { kind: 'object', fields: { part: { type: { kind: 'text' } }, delivery: { type: { kind: 'text' } }, total: { type: { kind: 'money' } } } } })
    expect(found.get('marked')?.type).toMatchObject({ kind: 'list', of: { kind: 'object', fields: { has_price: { type: { kind: 'boolean' } } } } })
    expect(found.get('remarks')?.type).toMatchObject({ kind: 'object', fields: { gift: { type: { kind: 'boolean' } } } })
  })

  test('that fail or have a mistake take nothing from the others, and those that need them say so', () => {
    const files = after(orders, set(['steps', 2, 'results', 'remarks'], { value: 'parse_json("no")', schema: { type: 'object', properties: {} } }), set(['steps', 2, 'results', 'lines', 'fields', 'total'], '${item.quantity} * ${item.prize}'))
    const now = shown(files)
    expect(now.remarks).toStartWith('! ')
    expect(now.lines).toContain('prize')
    expect(now.without_price).toBe(1)
    expect(now.plants).not.toBeArray()
  })

  test('take one that is not written down yet, or not like this', () => {
    const draft = { name: 'more', result: 'merge(${steps.order.output.lines}, ${steps.prices.output}, "part = number", "both")' }
    expect(shown(orders, { values: VALUES, draft }).more).toHaveLength(2)
    expect(shown(orders, { values: VALUES, draft: { name: 'all', result: draft.result } }).without_price).toBe(0)
    expect(shown(orders)).not.toHaveProperty('more')
    expect(shown(orders, { values: VALUES, draft: { name: 'more', result: 'merge(${steps.order.output.lines}, ${steps.prices.output}, "part = nummer", "both")' } }).more).toContain('nummer')
  })

  test('without a value are left out, and without the values of a step say which one is missing', () => {
    const files = after(orders, set(['steps', 2, 'results', 'discount'], '${steps.together.output.remarks.discount}'))
    expect(resultsNow(files, FLOW, ['steps', 2], { values: VALUES }).get('discount')?.outcome).toEqual({ ok: true, value: undefined })
    const now = shown(orders, { values: { ...VALUES, steps: { order: VALUES.steps!.order! } } })
    expect(now.all).toStartWith('! ')
    expect(now.all).toContain('"prices" has no result yet')
    expect(now.remarks).toEqual({ gift: true })
  })

  test('with a key of the area are not shown: only a run knows the key', () => {
    const files = after(orders, set(['steps', 2, 'results', 'sign'], 'hash(${steps.order.output.remarks}, "partner")'), set(['steps', 2, 'results', 'plain'], 'hash("a")'))
    const now = shown(files, { values: { ...VALUES, hashKey: () => 'a secret' } })
    expect(now.sign).toBe('! This result is signed with a key of the area. Only a run knows the key, so nothing can be shown here.')
    expect(now.plain).toHaveLength(64)
  })

  test('inside a loop are those of its first round', () => {
    const inside = { id: 'one', title: 'One line', kind: 'data', results: { text: 'format_date(${item.delivery}, "dd.MM.yyyy")', place: '${index}' } }
    const files = after(orders, set(['steps', 2], { id: 'each-line', title: 'Each line', kind: 'each', after: ['order', 'prices'], items: '${steps.order.output.lines}', max: 10, steps: [inside] }), set(['output'], {}))
    expect(shown(files, { values: VALUES }, ['steps', 2, 'steps', 0])).toEqual({ text: '05.01.2027', place: 0 })
    const none = { ...VALUES, steps: { ...VALUES.steps, order: { output: { remarks: '', lines: [] } } } }
    expect(shown(files, { values: none }, ['steps', 2, 'steps', 0])).toEqual({ text: null, place: null })
    expect(shown(files, { values: { ...VALUES, steps: {} } }, ['steps', 2, 'steps', 0]).text).toContain('"order" has no result yet')
  })

  test('of what is no step `data`, no workflow or no file are none', () => {
    for (const [file, path] of [[FLOW, ['steps', 0]], [FLOW, ['steps', 40]], [FLOW, []], ['agent.yaml', ['steps', 2]], ['workflows/none.yaml', ['steps', 2]], ['README.md', []]] as Array<[string, StepPath]>) expect(resultsNow(orders, file, path).size).toBe(0)
    expect(resultsNow(new Map([[FLOW, new TextEncoder().encode('steps: [')]]), FLOW, ['steps', 0]).size).toBe(0)
  })

  test('that are half-written are no reason to break', () => {
    for (const result of ['', '${', 'merge(', {}, { each: '' }, { each: '${steps.order.output.lines}', fields: 7 }, { value: 'x', schema: null }, null, 7, ['a']]) {
      const files = after(orders, set(['steps', 2, 'results', 'new'], result as never))
      const now = resultsNow(files, FLOW, ['steps', 2], { values: VALUES })
      expect(now.has('new')).toBe(true)
      expect(now.get('without_price')?.outcome).toEqual({ ok: true, value: 1 })
    }
  })
})

test('a result can choose every other one of its step that does not need it, with its type', () => {
  const offered = (name: string) => referencesFor(orders, FLOW, ['steps', 2, 'results', name]).filter((one) => one.name.startsWith('steps.together.output.')).map((one) => `${one.name.slice('steps.together.output.'.length)} ${one.type.kind}`)
  const all = ['all list', 'marked list', 'without_price whole', 'lines list', 'plants list', 'remarks.gift boolean', 'remarks.discount decimal', 'remarks object']
  expect(offered('new')).toEqual(all)
  expect(offered('plants')).toEqual(all.filter((one) => !one.startsWith('plants')))
  // each of the others is made of it
  expect(offered('all')).toEqual(all.filter((one) => one.startsWith('remarks')))
  expect(offered('lines')).toEqual(all.filter((one) => !/^(lines|plants)/.test(one)))
})

test('a calculation that goes on after a failure gives the same as one that stops, when nothing fails', () => {
  const results: Record<string, DataResult> = { a: '1 + 1', b: 'len("abc")' }
  const checked = (path: readonly string[]) => checkExpression(results[path[1]!] as string, {}).expression!
  const failures: string[] = []
  expect(resultsAtOnce(calculateResults({ id: 'x', results }, checked, {}, (name) => failures.push(name)))).toEqual(resultsAtOnce(calculateResults({ id: 'x', results }, checked, {})))
  expect([failures, evaluate(checked(['results', 'a']), {})]).toMatchObject([[], { ok: true, value: 2 }])
})
