/**
 * docs/agents/single-people.md is the page that a company lays on the table when its works council asks what the program shows of single people. So each route
 * that can be asked about one person, and each that lists people beside numbers, has to stand there with what becomes of it when `usage.byPerson` is false. A new
 * one turns this red: decide first what it shows then (src/runs/of-one-person.ts), and write it into the table.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

type Shape = { $ref?: string; type?: string; enum?: unknown[]; const?: unknown; properties?: Record<string, Shape>; items?: Shape; additionalProperties?: Shape | boolean; anyOf?: Shape[]; oneOf?: Shape[]; allOf?: Shape[] }
type Operation = { parameters?: Array<{ name: string; in: string; schema: Shape }>; requestBody?: { content: Record<string, { schema: Shape }> }; responses: Record<string, { content?: Record<string, { schema: Shape }> }> }

const DOCS = join(import.meta.dir, '../../../../docs/agents')
const AREA = '/api/v1/areas/{area}/'
const api: { paths: Record<string, Record<string, Operation>>; components: { schemas: Record<string, Shape> } } = JSON.parse(readFileSync(join(DOCS, 'runtime-openapi.json'), 'utf8'))
const guide = readFileSync(join(DOCS, 'single-people.md'), 'utf8')
const inTable = new Set([...guide.slice(guide.indexOf('## For programs')).matchAll(/^\| (`[A-Z]+ .*?) \|/gm)].flatMap(([, cell]) => [...cell!.matchAll(/`([A-Z]+ [^`]+)`/g)].map(([, name]) => name!)))

/** Each form that a value can have. */
function* formsOf(shape: Shape, depth = 0): Generator<Shape> {
  if (depth > 12) return
  if (shape.$ref) return yield* formsOf(api.components.schemas[shape.$ref.split('/').at(-1)!]!, depth + 1)
  yield shape
  for (const one of [...(shape.anyOf ?? []), ...(shape.oneOf ?? []), ...(shape.allOf ?? [])]) yield* formsOf(one, depth + 1)
}
const fieldsOf = (shape: Shape) => new Map([...formsOf(shape)].flatMap((form) => Object.entries(form.properties ?? {})))
const isChoice = (shape: Shape) => [...formsOf(shape)].some((form) => form.enum !== undefined || form.const !== undefined)
const isNumber = (shape: Shape) => [...formsOf(shape)].some(({ type }) => type === 'number' || type === 'integer')
const operations = Object.entries(api.paths).filter(([path]) => path.startsWith(AREA)).flatMap(([path, methods]) => Object.entries(methods).map(([method, operation]) => ({ name: `${method.toUpperCase()} ${path.slice(AREA.length)}`, operation })))

const WHO = /^(by|person|people|who|whom|startedBy|member)$/
/** Of a memory it is whose entries they are. Elsewhere the owner is who answers for a thing, such as a secret or a document. */
const asksForOwner = (name: string) => name.startsWith('GET memory-entries')

test('the page has each route that can be asked about one person', () => {
  const asked = operations.filter(({ name, operation }) => {
    const query = (operation.parameters ?? []).filter((one) => one.in === 'query' && (WHO.test(one.name) || (one.name === 'owner' && asksForOwner(name))) && !isChoice(one.schema))
    const body = Object.values(operation.requestBody?.content ?? {}).flatMap(({ schema }) => [...fieldsOf(schema)])
      // a filter is one of runs, and that can name whoever started them
      .filter(([field, shape]) => (WHO.test(field) && field !== 'by' && !isChoice(shape)) || field === 'filter')
    return query.length + body.length > 0
  }).map(({ name }) => name)
  expect(asked).toContain('GET runs/numbers')
  expect(asked.filter((name) => !inTable.has(name))).toEqual([])
})

test('the page has each route that lists people beside numbers', () => {
  function* listsOf(shape: Shape, depth = 0): Generator<Map<string, Shape>> {
    if (depth > 10) return
    for (const form of formsOf(shape)) {
      for (const field of Object.values(form.properties ?? {})) yield* listsOf(field, depth + 1)
      for (const one of [form.items, form.additionalProperties]) if (typeof one === 'object') yield* (yield fieldsOf(one), listsOf(one, depth + 1))
    }
  }
  const isPerson = (shape: Shape) => fieldsOf(shape).has('name') && fieldsOf(shape).has('id')
  const counted = operations.filter(({ operation }) => Object.entries(operation.responses).some(([status, { content }]) => status.startsWith('2') && Object.values(content ?? {}).some(({ schema }) => [...listsOf(schema)]
    // what has a number or a time of its own is one thing that somebody did, and no sum
    .some((fields) => !['id', 'number', 'at'].some((own) => fields.has(own)) && [...fields].some(([field, one]) => /^(by|person|who|startedBy|subject)$/.test(field) && isPerson(one)) && [...fields.values()].some(isNumber)))))
    .map(({ name }) => name)
  expect(counted).toContain('GET budgets')
  expect(counted.filter((name) => !inTable.has(name))).toEqual([])
})

test('the table names only routes that are there', () => {
  const known = new Set(operations.map(({ name }) => name))
  expect([...inTable].filter((name) => !known.has(name))).toEqual([])
})
