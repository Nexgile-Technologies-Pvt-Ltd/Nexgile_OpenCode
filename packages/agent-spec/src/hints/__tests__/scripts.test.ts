/** SBX-2: what an editor offers while somebody writes a script: the fields that its step hands over, and those that the result needs. */
import { describe, expect, test } from 'bun:test'
import { bytes, good } from '../../check/__tests__/helpers.ts'
import { aboutAt, hintsAt } from '../index.ts'

const PYTHON = 'scripts/days-late.py'
const JAVASCRIPT = 'scripts/supplier-record.js'
const deliveries = good('deliveries')

/** What is offered at the "§", and the text after the first one was taken. */
function offered(path: string, written: string, files = deliveries) {
  const offset = written.indexOf('§')
  const text = written.replace('§', '')
  const found = hintsAt(files, path, text, offset)
  const [first] = found?.hints ?? []
  return { labels: found?.hints.map(({ label }) => label) ?? null, hints: found?.hints ?? [], taken: found && first ? text.slice(0, found.from) + (first.insert ?? first.label) + text.slice(found.to) : null }
}
const inRun = (line: string) => `from datetime import date\n\ndef run(input):\n    ${line}\n`
const inFunction = (line: string) => `export function run(input) {\n  ${line}\n}\n`

describe('Python', () => {
  test.each([
    ['input["§', 'input["due"]'],
    ['input["§"]', 'input["due"]'],
    ["input['§']", "input['due']"],
    ['date.fromisoformat(input["d§ue"])', 'date.fromisoformat(input["due"])'],
    ['x = input.get("§', 'x = input.get("due")'],
    ['due = date.fromisoformat(§)', 'due = date.fromisoformat(input["due"])'],
    ['due = in§', 'due = input["due"]'],
  ])('offers the fields of the input: %s', (line, after) => {
    const { labels, taken } = offered(PYTHON, inRun(line))
    expect(labels!.map((label) => label.replace(/^input\["(.*)"\]$/, '$1'))).toEqual(['due', 'came', 'value'])
    expect(taken).toBe(inRun(after))
  })

  test('says what each is, and what makes a day or an amount of it', () => {
    const { hints } = offered(PYTHON, inRun('input["§'))
    expect(hints.map(({ type, about }) => [type, about])).toEqual([
      ['date', 'A text. date.fromisoformat(…) makes a day of it.'], ['date', 'A text. date.fromisoformat(…) makes a day of it.'], ['money', 'A text, so that no cent is lost. Decimal(…) makes a number of it.'],
    ])
    expect(hints.every(({ isOptional }) => !isOptional)).toBe(true)
  })

  test.each([
    ['return {"§', 'return {"days": '], ['return {"§"}', 'return {"days"}'], ['return {§}', 'return {"days": }'], ['return {\n        "days": max(days, 0),\n        "§": claim}', 'return {\n        "days": max(days, 0),\n        "claim": claim}'],
    ['return {"days": min(days, {"a": 1}["a"]), §}', 'return {"days": min(days, {"a": 1}["a"]), "claim": }'],
  ])('offers the fields of the result that are not there yet: %s', (line, after) => expect(offered(PYTHON, inRun(line)).taken).toBe(inRun(after)))

  test.each([
    'days = §', '# input["§', 'text = "input §', 'other["§', 'return {"days": 1, "claim": "§', 'return {"days": 1, "claim": "0", "§', 'print("in§', 'x.in§', 'input["due"]["§', 'input["nothing"]["§', 'i§',
  ])('offers nothing there: %s', (line) => expect(offered(PYTHON, inRun(line)).labels).toBeNull())

  test('nothing for a script that no step uses, and what all steps hand over for one that several use', () => {
    expect(offered('scripts/other.py', inRun('input["§')).labels).toBeNull()
    const path = 'workflows/late-delivery.yaml'
    const before = new TextDecoder().decode(deliveries.get(path))
    const second = 'steps:\n  - { id: again, title: A, kind: script, language: python, script: days-late, input: { type: object, properties: { due: { type: string }, note: { type: string, title: The note } }, required: [due] }, output: { type: object, properties: { days: { type: integer } } } }\n'
    const files = new Map(deliveries).set(path, bytes(before.replace('steps:\n', second)))
    expect(offered(PYTHON, inRun('input["§'), files).hints.map(({ label, title, isOptional }) => [label, title, isOptional ?? false])).toEqual([['due', undefined, false], ['came', undefined, true], ['value', undefined, true], ['note', 'The note', true]])
  })
})

describe('JavaScript', () => {
  test.each([
    ['const all = input.§', 'const all = input.deliveries'],
    ['const all = input?.§', 'const all = input?.deliveries'],
    ["input['§']", "input['deliveries']"],
    ['const all = inp§', 'const all = input.deliveries'],
    ['return { §', 'return { deliveries'],
    ['return { deliveries, §', 'return { deliveries, late'],
    ['return { deliveries: 1, §late }', 'return { deliveries: 1, late }'],
    ['return ({ "§" })', 'return ({ "deliveries" })'],
  ])('offers the fields of the input and of the result: %s', (line, after) => expect(offered(JAVASCRIPT, inFunction(line)).taken).toBe(inFunction(after)))

  test.each([
    'for (const one of input.deliveries) one.§', 'input.deliveries.map((one) => one.§', 'input.deliveries.filter(one => one.§', 'input["deliveries"][0].§', 'input.deliveries.at(-1).§',
    'const { deliveries } = input; deliveries[0].§', 'const { deliveries: all } = input; for (const it of all) it.§', 'const all = input.deliveries; all.toSorted((a, b) => a.§',
  ])('knows what a list holds, also under another name: %s', (line) => expect(offered(JAVASCRIPT, inFunction(line)).labels).toEqual(['deliveryId', 'due', 'came']))

  test('knows the fields that the function takes out of its input at once', () => {
    for (const head of ['export const run = async ({ deliveries }) => {', 'export function run({ deliveries }) {', 'export default {}\nexport async function run({ deliveries: deliveries }) {']) {
      expect([head, offered(JAVASCRIPT, `${head}\n  deliveries[0].§\n}\n`).labels]).toEqual([head, ['deliveryId', 'due', 'came']])
    }
  })

  test.each(['// input.§', 'input.deliveries.§', 'input.deliveries.map(§', 'const input2 = 1; input2.§', '`${input.§'])('offers nothing there: %s', (line) => {
    expect(offered(JAVASCRIPT, inFunction(line)).labels?.filter((label) => !label.startsWith('input.')) ?? []).toEqual([])
  })
})

test('Python knows what a list holds in a loop, in a list that is made on the way, and behind a function', () => {
  const path = 'workflows/late-delivery.yaml'
  const files = new Map(deliveries).set(path, bytes(new TextDecoder().decode(deliveries.get(path)).replace('language: javascript', 'language: python')))
  for (const line of [
    'for one in input["deliveries"]:\n        one["§', 'late = [one["§"] for one in input["deliveries"]]', 'for at, one in enumerate(input["deliveries"]):\n        one["§', 'worst = max(input["deliveries"], key=lambda one: one["§',
    'all = input["deliveries"]\n    all[0]["§', 'all: list = input["deliveries"]  # every one\n    first = all[-1]\n    first.get("§', 'for one in sorted(input["deliveries"], key=len): one["§',
  ]) expect([line, offered('scripts/supplier-record.py', inRun(line), files).labels]).toEqual([line, ['deliveryId', 'due', 'came']])
  // the same name for something else, further down
  expect(offered('scripts/supplier-record.py', inRun('one = input\n    one["§"]\n    for one in input["deliveries"]:\n        pass'), files).labels).toEqual(['deliveries'])
  expect(offered('scripts/supplier-record.py', inRun('input = input["deliveries"]\n    input = input\n    input["§'), files).labels).toBeNull()
})

test('the pointer on a field says what it is', () => {
  const about = (path: string, written: string) => aboutAt(deliveries, path, written.replace('§', ''), written.indexOf('§'))
  expect(about(PYTHON, inRun('x = input["d§ue"]'))).toMatchObject({ title: 'due', type: 'date' })
  expect(about(PYTHON, inRun('return {"cl§aim": 1}'))).toMatchObject({ title: 'claim', type: 'money', about: 'An exact amount as a text, such as "12.50". Python can give a Decimal.' })
  expect(about(JAVASCRIPT, inFunction('for (const one of input.deliveries) one.ca§me'))).toMatchObject({ title: 'came', type: 'date' })
  expect(about(JAVASCRIPT, inFunction('input.deli§veries'))).toMatchObject({ title: 'deliveries', type: 'list' })
  for (const line of ['x = tod§ay()', '# input["d§ue"]', 'x = "d§ue"']) expect([line, about(PYTHON, inRun(line))]).toEqual([line, null])
})

test('a long script is read in no time, also one that is made to be slow', () => {
  for (const text of [`${'x = input["due"]\n'.repeat(4_000)}input["§`, `${'a.'.repeat(30_000)}§`, `${'a['.repeat(30_000)}§`, `return {${'{'.repeat(60_000)}§`, `${'input["due"]'.repeat(5_000)}["§`]) {
    const began = performance.now()
    offered(PYTHON, `def run(input):\n${text}`)
    offered(JAVASCRIPT, `export function run(input) {\n${text}`)
    expect([text.slice(0, 20), performance.now() - began < 500]).toEqual([text.slice(0, 20), true])
  }
})
