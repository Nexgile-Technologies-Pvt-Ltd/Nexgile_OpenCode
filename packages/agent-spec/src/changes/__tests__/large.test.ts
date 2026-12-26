/** Two versions of a package at the limits of the format. A page asks for this, and the program that answers it has other work. */
import { describe, expect, test } from 'bun:test'
import { example } from '../../files/__tests__/helpers.ts'
import { readPackage } from '../../files/index.ts'
import type { AgentPackage, PackageTest, Read, Step, Workflow } from '../../schema/index.ts'
import { MOST_OF_A_RISK } from '../compare.ts'
import { describeChanges, type Change, type PackageChanges, type Version } from '../index.ts'

const model = readPackage(example('v1/refund')).package.model
const version = (over: Partial<AgentPackage>): Version => ({ model: { ...model, ...over }, files: new Map(), broken: new Set() })
const many = <T>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => make(index))
const line = ({ risk, key, kind, inside, before, after }: Change) => [risk, key, kind, ...inside.map(({ what, id }) => id ?? what), JSON.stringify(before), JSON.stringify(after)].join(' ')

/** Each of these takes a part of this. When everything is worked out anew each time, the same sizes take from ten seconds to a minute. */
const MOST_MS = 5_000
function inTime(before: Version, after: Version): PackageChanges {
  const began = performance.now()
  const said = describeChanges(before, after)
  expect(performance.now() - began).toBeLessThan(MOST_MS)
  return said
}

const workflows = (count: number, steps: (index: number) => object[]) => ({
  workflows: { ...model.workflows, ...Object.fromEntries(many(count, (index) => [`w${index}`, { ...model.workflows.refund!, id: `w${index}`, steps: steps(index) as Step[], output: {} } satisfies Workflow])) },
})

describe('two large versions', () => {
  test('steps that wait for all earlier ones', () => {
    const waits = (text: string) => many(200, (index) => ({ id: `s${index}`, title: 'S', kind: 'wait', for: index === 199 ? text : '1m', after: many(index, (earlier) => `s${earlier}`) }))
    const { changes, total } = inTime(version(workflows(80, () => waits('1m'))), version(workflows(80, (index) => (index === 7 ? waits('1h') : waits('1m').reverse()))))
    expect(changes.map(line)).toEqual(['neutral step.for changed s199 "1m" "1h"'])
    expect(total).toEqual({ riskier: 0, unclear: 0, neutral: 1, safer: 0 })
  })

  test('steps with other names, each of which names the one below it', () => {
    const chain = (letter: string) => many(200, (index) => ({
      id: `${letter}${index}`, title: 'S', kind: 'read', read: 'get-invoice', after: index === 199 ? [] : [`${letter}${index + 1}`],
      with: { invoiceId: `${'x'.repeat(3_000)}${index === 199 ? '' : `\${steps.${letter}${index + 1}.output.status}`}` },
    }))
    const { changes } = inTime(version(workflows(15, () => chain('a'))), version(workflows(15, () => chain('b'))))
    expect(changes).toHaveLength(15 * 200)
    expect(changes.every(({ key, kind, before, after }) => key === 'step' && kind === 'renamed' && String(before).slice(1) === String(after).slice(1))).toBe(true)
  })

  test('tests with a hundred expectations', () => {
    const tests = (last: string, equals: string) => ({
      tests: Object.fromEntries(many(80, (index) => {
        const all = many(100, (one) => (index === 79 && one === 99 ? last : many(6, (part) => `\${output.a} ${equals} 'some text ${one} and ${part}'`).join(' and ')))
        const small = model.tests['small-refund']!
        return [`t${index}`, { ...small, id: `t${index}`, expect: { state: 'done', output: all, systems: all.map((expect) => ({ read: 'get-refund', with: {}, expect })) } } as PackageTest]
      })),
    })
    // the others are only written in another way
    const { changes } = inTime(version(tests('${output.b} > 5', '!=')), version(tests('${output.b} > 6', ' != ')))
    expect(changes.map(line)).toEqual([
      'safer test.expect.systems changed {"read":"get-refund","with":{},"expect":"${output.b} > 5"} {"read":"get-refund","with":{},"expect":"${output.b} > 6"}',
      'riskier test.expect.output removed "${output.b} > 5" ',
      'safer test.expect.output added  "${output.b} > 6"',
    ])
  })

  test('more other values than anybody reads: the first of each risk are there, and all are counted', () => {
    const read = (id: string, first: number): Read => ({ ...model.reads['get-invoice']!, id, output: { type: 'object', properties: Object.fromEntries(many(200, (field) => [`f${field}`, { type: 'string' as const, enum: many(500, (value) => `v${2 * value + first}`) }])) } })
    const reads = (first: number) => ({ reads: { ...model.reads, ...Object.fromEntries(many(3, (index) => [`r${index}`, read(`r${index}`, first)])) } })
    // a limit that is higher now, behind all of them
    const limit = { ...model.actions['book-refund']!, limit: { sum_of: '${input.amount}', currency: 'EUR', max: '8000.00', per: 'day', for: 'agent' } } as AgentPackage['actions'][string]
    const { changes, total, form } = inTime(version(reads(0)), version({ ...reads(1), actions: { ...model.actions, 'book-refund': limit } }))
    expect(total).toEqual({ riskier: 1, unclear: 0, neutral: 3 * 200 * 500 * 2, safer: 0 })
    expect(changes).toHaveLength(MOST_OF_A_RISK + 1)
    expect(changes.filter(({ risk }) => risk === 'riskier').map(({ key }) => key)).toEqual(['action.limit'])
    expect(form).toEqual([])
  })
})
