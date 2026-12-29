/** The check of `format: openapi` against the schemas that the makers of OpenAPI publish, with right documents and with the same ones changed by chance. */
import { describe, expect, test } from 'bun:test'
import { openapi as published } from '@readme/openapi-schemas'
import { Validator } from '@cfworker/json-schema'
import { join } from 'node:path'
import { parse } from 'yaml'
import { randomFrom } from '../../testing/index.ts'
import { openApiProblem } from '../index.ts'
import { BIG_30, BIG_31, BIG_32 } from './documents.ts'

type Schema = ConstructorParameters<typeof Validator>[0]
const OFFICIAL: Record<string, Validator> = {
  '3.0': new Validator(published.v3 as Schema, '4'),
  '3.1': new Validator(published.v31 as Schema, '2020-12'),
  '3.2': new Validator(published.v32 as Schema, '2020-12'),
}
const official = (document: unknown): boolean => {
  const version = String((document as { openapi?: unknown } | null)?.openapi).slice(0, 3)
  return Object.hasOwn(OFFICIAL, version) && OFFICIAL[version]!.validate(document).valid
}

const right = (more: object, version = '3.0.3') => ({ openapi: version, info: { title: 'T', version: '1' }, paths: {}, ...more })
const said = (document: object): string | null => openApiProblem(JSON.stringify(document))
const answers = { responses: { '200': { description: 'Fine' } } }

test('large documents with every part of the standard are right, for us and for the published schemas', () => {
  for (const text of [BIG_30, BIG_31, BIG_32]) {
    expect(openApiProblem(text)).toBeNull()
    expect(official(parse(text))).toBe(true)
    // the same as JSON
    expect(openApiProblem(JSON.stringify(parse(text), null, 2))).toBeNull()
  }
})

test('the documents of our own two programs are right', async () => {
  const root = join(import.meta.dir, '../../../../..')
  for (const file of ['docs/agents/runtime-openapi.json', 'apps/platform-api/test/__snapshots__/openapi.json']) {
    // as a system sends it: the lines and spaces of the file are for whoever reads a change of it
    const sent = JSON.stringify(await Bun.file(join(root, file)).json())
    expect({ file, problem: openApiProblem(sent) }).toEqual({ file, problem: null })
  }
})

test('what the published schemas refuse, we refuse too, in 3,000 changes by chance', () => {
  const random = randomFrom(2039)
  const documents = [BIG_30, BIG_31, BIG_32].map((text) => parse(text) as Record<string, unknown>)
  const [taken, counted]: [string[], { both: number; stricter: number }] = [[], { both: 0, stricter: 0 }]
  for (let round = 0; round < 3_000; round++) {
    const document = structuredClone(documents[round % 3]!)
    const spots: Array<[Record<string, unknown>, string]> = []
    const walk = (node: unknown) => { if (typeof node === 'object' && node !== null) for (const name of Object.keys(node)) { spots.push([node as Record<string, unknown>, name]); walk((node as Record<string, unknown>)[name]) } }
    walk(document)
    const [group, name] = spots[random.below(spots.length)]!
    const [other, from] = spots[random.below(spots.length)]!
    let what: string
    switch (random.below(4)) {
      case 0: what = `without ${name}`; if (Array.isArray(group)) group.splice(Number(name), 1); else delete group[name]; break
      case 1: { const value = [5, 'x', true, null, [], {}, ['a'], { a: 1 }][random.below(8)]; what = `${name} is ${JSON.stringify(value)}`; group[name] = value; break }
      case 2: what = `${name} is the value of ${from}`; group[name] = structuredClone(other[from]); break
      default: what = `${name}z instead of ${name}`; if (!Array.isArray(group)) { group[`${name}z`] = group[name]; delete group[name] }
    }
    const [ours, theirs] = [said(document), official(document)]
    if (theirs && ours !== null) counted.stricter++
    else if (!theirs && ours === null) taken.push(`${String(document.openapi)}: ${what}`)
    else counted.both++
  }
  // what is left are fields at a place where the published schema takes two objects for one, such as a scheme "basic" with a field "name"
  expect({ taken: taken.slice(0, 20), few: taken.length < 15 }).toEqual({ taken: taken.slice(0, 20), few: true })
  expect(counted.both).toBeGreaterThan(2_600)
}, 60_000)

describe('what the published schemas do not find', () => {
  test.each<[string, object, string]>([
    ['a reference that leads nowhere', right({ paths: { '/a': { get: { responses: { '200': { $ref: '#/components/responses/No' } } } } } }), 'paths > "/a" > get > responses > 200 > $ref: It leads nowhere: there is no such place in this document.'],
    ['a part of the path without its parameter', right({ paths: { '/a/{id}': { get: answers } } }), 'paths > "/a/{id}" > get: The part {id} of the path has no parameter with "in: path".'],
    ['one operation id for two operations', right({ paths: { '/a': { get: { ...answers, operationId: 'x' }, put: { ...answers, operationId: 'x' } } } }), 'paths > "/a" > put > operationId: '],
    ['a way to sign in that is nowhere described', right({ security: [{ key: [] }] }), 'security > 0 > key: There is no such way to sign in under "components > securitySchemes".'],
    ['a type that does not exist', right({ components: { schemas: { A: { type: 'text' } } } }, '3.1.0'), 'components > schemas > A > type: '],
  ])('%s', (_, document, problem) => {
    expect(said(document)).toStartWith(problem)
  })

  test('a reference with signs of an address in the name of its place', () => {
    const paths = { '/a b/{id}~x': { get: { ...answers, parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }] } }, '/c': { $ref: '#/paths/~1a%20b~1%7Bid%7D~0x' } }
    expect(said(right({ paths: { '/a b/{id}~x': paths['/a b/{id}~x'] }, components: { callbacks: { a: { x: { $ref: '#/paths/~1a%20b~1%7Bid%7D~0x' } } } } }))).toBeNull()
    expect(said(right({ components: { schemas: { A: { $ref: '#/components/schemas/%ZZ' } } } }))).toContain('leads nowhere')
    expect(said(right({ components: { schemas: { A: { $ref: 'other.yaml#/A' }, B: { $ref: 'https://acme.test/a.json' } } } }))).toBeNull()
  })
})

describe('a text that is no document', () => {
  test.each<[string, string, RegExp]>([
    ['nothing', '', /./],
    ['prose', 'Here is the document that you asked for.', /./],
    ['a list', '[]', /./],
    ['a fence', '```yaml\nopenapi: 3.0.3\n```', /```/],
    ['Swagger 2.0', '{"swagger":"2.0","info":{"title":"T","version":"1"},"paths":{}}', /2\.0/],
    ['no version', '{"info":{"title":"T","version":"1"},"paths":{}}', /openapi/],
    ['a version as a number', 'openapi: 3.0\ninfo: { title: T, version: "1" }\npaths: {}', /quotes|openapi/],
    ['a version that nobody knows', '{"openapi":"3.9.0","info":{"title":"T","version":"1"},"paths":{}}', /3\.9|3\.0/],
    ['half of a JSON', '{"openapi":"3.0.3","info":{"title":"T"', /Line|JSON/],
    ['a field twice', 'openapi: 3.0.3\ninfo: { title: T, version: "1" }\npaths: {}\npaths: {}', /Line 4|twice|unique/],
    ['a wrong indentation', 'openapi: 3.0.3\ninfo:\n  title: T\n version: "1"\npaths: {}', /Line/],
  ])('%s', (_, text, problem) => {
    expect(openApiProblem(text)).toMatch(problem)
  })

  test('that wants to fill the memory, runs in circles or names what every object has', () => {
    const start = performance.now()
    const bomb = ['a0: &a0 [x, x, x, x, x, x, x, x, x]', ...Array.from({ length: 12 }, (_, at) => `a${at + 1}: &a${at + 1} [${Array(9).fill(`*a${at}`).join(', ')}]`)].join('\n')
    expect(openApiProblem(`${bomb}\nopenapi: 3.0.3`)).not.toBeNull()
    const inside = (schemas: string) => openApiProblem(`openapi: 3.1.0\ninfo: { title: T, version: '1' }\ncomponents:\n  schemas:\n    ${schemas}`)
    expect(inside('A: &a { properties: { b: *a, c: *a, d: *a, e: *a } }')).toContain('too deep')
    expect(inside(['A0: &a0 {}', ...Array.from({ length: 11 }, (_, at) => `A${at + 1}: &a${at + 1} { allOf: [${Array(9).fill(`*a${at}`).join(', ')}] }`)].join('\n    '))).not.toBeNull()
    expect(openApiProblem(`{"openapi":"3.1.0","info":{"title":"T","version":"1"},"components":{"schemas":{"A":${'{"not":'.repeat(5_000)}{}${'}'.repeat(5_000)}}}}`)).not.toBeNull()
    expect(said(right({ components: { schemas: { A: { $ref: '#/components/schemas/B' }, B: { $ref: '#/components/schemas/A' } } } }))).toContain('It leads back to itself')
    expect(openApiProblem('{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{},"__proto__":{"a":1}}')).toContain('__proto__')
    expect(openApiProblem('{"openapi":"3.0.3","info":{"title":"T","version":"1"},"paths":{},"constructor":{"a":1}}')).toContain('constructor')
    expect(openApiProblem('x'.repeat(500_001))).toContain('500,000')
    expect(performance.now() - start).toBeLessThan(5_000)
  })
})
