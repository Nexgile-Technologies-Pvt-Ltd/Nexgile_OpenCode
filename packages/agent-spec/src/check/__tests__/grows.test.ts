/** Small packages that take long when something is worked out anew each time it is used. Whoever writes a package decides how long a Runtime works on it. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { describe, expect, test } from 'bun:test'
import type { PackageFiles } from '../../files/index.ts'
import { checkPackage } from '../index.ts'
import { bytes, good } from './helpers.ts'

type Fields = Record<string, unknown>
const many = <T>(count: number, make: (index: number) => T): T[] => Array.from({ length: count }, (_, index) => make(index))

function withFiles(files: Readonly<Record<string, Fields>>): PackageFiles {
  return new Map([...good('refund'), ...Object.entries(files).map(([path, file]) => [path, bytes(JSON.stringify(file))] as const)])
}
const workflow = (id: string, steps: Fields[], more: Fields = {}): Fields => ({ id, title: id, time_zone: 'Europe/Berlin', case: { key: '${run.id}' }, triggers: [], input: { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }, deadline: '30d', steps, ...more })
const wait = (id: string) => ({ id, title: id, kind: 'wait', for: '1m' })
const round = (id: string, output: Fields) => ({ id, title: id, kind: 'repeat', max: 2, until: 'true', steps: [wait(`wait-${id}`)], output })
const read = (id: string, input: Fields, output: Fields) => ({
  id, title: id, connection: 'ledgerly', call: { method: 'GET', path: '/x' }, input: { type: 'object', properties: input }, output: { type: 'object', properties: output },
  state: 'approved', source: { kind: 'document', ref: 'made-up.pdf' }, owner: 'role:finance-head', valid: { from: '2027-01-01', until: null },
})

/** Each of these takes a part of a second. The way that works things out anew takes from five seconds to some minutes with the same sizes. */
const MOST_MS = 4_000
/** What is found, as `code file: sentence`, when it was found in time. */
function inTime(files: PackageFiles): { said: string[]; errors: number } {
  const began = performance.now()
  const { findings, errors } = checkPackage(files, { cedar })
  expect(performance.now() - began).toBeLessThan(MOST_MS)
  return { said: findings.filter(({ code }) => !['READ_WITHOUT_RULE', 'READ_NOT_APPROVED'].includes(code)).map(({ code, file, path, message }) => `${code} ${file} ${path.join('.')}: ${message}`), errors }
}

describe('a package takes time by its size, and not by its shape', () => {
  test('workflows that start each other, five deep, each in many steps', () => {
    const level = (depth: number) => depth === 4
      ? workflow('w4', [wait('last')], { output: { p: '${input.a}' } })
      : workflow(`w${depth}`, many(36, (index) => ({ id: `s${index}`, title: 'S', kind: 'workflow', workflow: `w${depth + 1}`, with: { a: '${input.a}' } })), { output: { p: '${steps.s35.output.p}' } })
    expect(inTime(withFiles(Object.fromEntries(many(5, (depth) => [`workflows/w${depth}.yaml`, level(depth)])))).said).toEqual([])
  })

  test('a result that is handed on twice by each step', () => {
    const twice = (index: number) => ({ last: [`\${steps.s${index - 1}.output}`, `\${steps.s${index - 1}.output}`], all: `\${steps.s${index - 1}.output}` })
    const { said, errors } = inTime(withFiles({ 'workflows/w.yaml': workflow('w', many(23, (index) => round(`s${index}`, index === 0 ? { last: '${input.a}' } : twice(index)))) }))
    expect(said[0]).toBe('too_many_values workflows/w.yaml steps.16.output: This holds more than 200000 values, with those inside the results that it hands on. A step that hands on the same result twice makes it twice as large.')
    // what comes after it is unknown, and begins to grow again
    expect(errors).toBe(1)
  })

  test('a fixed text that is handed on twice by each step', () => {
    const steps = many(60, (index) => round(`s${index}`, { text: index === 0 ? 'x'.repeat(1_000) : `\${steps.s${index - 1}.output.text}\${steps.s${index - 1}.output.text}` }))
    expect(inTime(withFiles({ 'workflows/w.yaml': workflow('w', steps) })).said).toEqual([])
  })

  test('a list whose items are alike, but not the same', () => {
    const output = (index: number, more: Fields) => ({ a: [`\${steps.x${index - 1}.output}`, `\${steps.y${index - 1}.output}`], b: [`\${steps.x${index - 1}.output}`, `\${steps.y${index - 1}.output}`], ...more })
    const steps = many(21, (index) => (index === 0 ? [round('x0', { a: 'x' }), round('y0', { a: 'y' })] : [round(`x${index}`, output(index, {})), round(`y${index}`, output(index, { c: 1 }))])).flat()
    expect(inTime(withFiles({ 'workflows/w.yaml': workflow('w', steps) })).said[0]).toStartWith('too_many_values workflows/w.yaml')
  })

  // 20 parts with 200 fields each, and each of them has another name in the thing: a file of 90 KB
  const PARTS = many(20, (part) => ({ id: `o${part}`, source: ['crm', 'erp', 'support'][part % 3]! }))
  const entry = { state: 'draft', source: { kind: 'person', ref: 'The head of sales' }, owner: 'role:sales-head', valid: { from: '2027-01-01', until: null } }
  const wideThing = (fields: (index: number) => string[]): PackageFiles => new Map([...good('one-customer'), ...Object.entries<Fields>({
    ...Object.fromEntries(PARTS.map(({ id, source }) => [`ontology/objects/${id}.yaml`, { id, title: id, description: 'A table.', table: id, key: ['f0'], fields: Object.fromEntries(many(200, (at) => [`f${at}`, { type: 'string', title: `F ${at}`, agents_may: ['show', 'join'] }])), questions: { connection: source, rows: [{ who: 'role:finance-lead', all: true }] }, ...entry }])),
    'ontology/things/wide.yaml': { id: 'wide', title: 'Wide', description: 'A thing.', in: Object.fromEntries(PARTS.map(({ id, source }, part) => [`p${part}`, { source, object: id, key: 'f0', fields: Object.fromEntries(many(199, (at) => [`field_${part}_${at}`, `f${at + 1}`])) }])), leading: 'p0', ...entry },
    ...Object.fromEntries(many(900, (index) => [`ontology/links/l${index}.yaml`, { id: `l${index}`, title: 'has', from: { thing: 'wide', fields: fields(index), ...(fields(index).length > 1 && { key_rule: { join: '-' } }) }, to: { thing: 'wide' }, many: 'from', ...entry }])),
  }).map(([path, file]) => [path, bytes(JSON.stringify(file))] as const)])

  test('a thing of 20 sources with 4,000 fields, and 900 links that go to it', () => {
    expect(inTime(wideThing((index) => [`field_3_${index % 199}`])).said).toEqual([])
  })

  test('900 links with 9,000 wrong names, and 4,000 names that could be meant', () => {
    const { said } = inTime(wideThing((index) => many(10, (at) => `feild_${at}_${index % 199}`)))
    expect(said).toHaveLength(200)
    expect(said[0]).toBe('UNKNOWN_OBJECT_FIELD ontology/links/l0.yaml from.fields.0: No part of the thing "wide" has a field "feild_0_0". Did you mean "field_0_0"?')
  })

  test('many names with a mistake, and many names that could be meant', () => {
    const steps = [...many(100, (index) => wait(`step-with-a-long-name-${index}`)), ...many(90, (ask) => ({
      id: `ask-${ask}`, title: 'Ask', kind: 'ask', to: 'role:finance-lead', deadline: '1h', stand_in: 'role:finance-head', form: [{ id: 'ok', label: 'Ok', kind: 'text', required: true }],
      question: many(100, (index) => `\${steps.step-with-a-lng-name-${index}.output}`).join(' '),
    }))]
    const { said, errors } = inTime(withFiles({ 'workflows/w.yaml': workflow('w', steps) }))
    expect(errors).toBe(9_000)
    expect(said[0]).toBe('unknown_reference workflows/w.yaml steps.100.question: There is no step "step-with-a-lng-name-0" in this workflow. Did you mean "step-with-a-long-name-0"?')
  })

  test('a large answer that many steps read', () => {
    const answer = Object.fromEntries(many(100, (a) => [`a${a}`, { type: 'object', properties: Object.fromEntries(many(100, (b) => [`b${b}`, { type: 'string' }])) }]))
    const steps = many(200, (index) => ({ id: `s${index}`, title: 'S', kind: 'read', read: 'large', with: {} }))
    const files = withFiles({ 'ontology/reads/large.yaml': read('large', {}, answer), ...Object.fromEntries(many(20, (index) => [`workflows/w${index}.yaml`, workflow(`w${index}`, steps)])) })
    expect(inTime(files).said).toEqual([])
  })

  test('more mistakes than anybody reads are counted', () => {
    const files = withFiles({ 'workflows/w.yaml': workflow('w', [round('one', { a: many(60_000, () => '${input.b}') })]) })
    const { findings, rest, errors, warnings, ok } = checkPackage(files, { cedar })
    expect({ ok, errors, warnings, shown: findings.length, rest }).toEqual({ ok: false, errors: 60_000, warnings: 0, shown: 200, rest: 59_800 })
    expect(findings[0]).toMatchObject({ code: 'unknown_field', path: ['steps', 0, 'output', 'a', 0] })
  })

  test('lists in lists that do not fit', () => {
    const lists = (inside: Fields) => many(27, () => null).reduce<Fields>((items) => ({ type: 'array', items }), inside)
    const files = withFiles({
      'ontology/reads/gives.yaml': read('gives', {}, { list: lists({ type: 'string' }) }),
      'ontology/reads/takes.yaml': { ...read('takes', { list: lists({ type: 'integer' }) }, {}), call: { method: 'POST', path: '/x', body: { list: '${input.list}' } } },
      'workflows/w.yaml': workflow('w', [{ id: 'one', title: 'One', kind: 'read', read: 'gives', with: {} }, ...many(2, (index) => ({ id: `s${index}`, title: 'S', kind: 'read', read: 'takes', with: { list: '${steps.one.output.list}' } }))]),
    })
    const [wrong] = inTime(files).said.filter((one) => one.startsWith('wrong_type'))
    expect(wrong).toEndWith('This has to be a whole number, and it is a text.')
  })
})
