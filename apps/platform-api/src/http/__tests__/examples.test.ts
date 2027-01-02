/** The examples of the OpenAPI document (OPN-1): each one is read with the schemas of its route, and each program route of Studio has all of them. */
import { describe, expect, test } from 'bun:test'
import { isNonJsonResponse, ROUTES, type AnyRouteDef } from '@nexgile/platform-client'
import { STUDIO_ROUTE_WORDS } from '../../studio/programs/words.ts'
import { exampleFor } from '../examples.ts'
import { openApiDocument, openApiForOthers } from '../openapi.ts'

const document = openApiDocument()
const studio = (Object.values(ROUTES) as AnyRouteDef[]).filter(({ id, auth }) => id.startsWith('studio.') && auth === 'session_or_token')
const operationOf = ({ path, method }: AnyRouteDef) => document.paths[path.replace(/:([A-Za-z]+)/g, '{$1}')]![method.toLowerCase()] as Record<string, any>
const contentOf = (body: { content?: Record<string, { example?: unknown }> } | undefined) => Object.values(body?.content ?? {})[0]
const wrongIn = (schema: { safeParse(value: unknown): { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } } }, value: unknown) => {
  const read = schema.safeParse(value)
  return read.success ? [] : read.error!.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
}

describe('the examples of Studio', () => {
  test('every route that a program reaches says what it does, and has an example of what goes in and what comes out', () => {
    expect(studio.length).toBeGreaterThan(100)
    const without = studio.flatMap((route) => {
      const operation = operationOf(route)
      const body = contentOf(operation.requestBody)
      const answer = route.status === 204 || isNonJsonResponse(route.response) ? undefined : contentOf(operation.responses[String(route.status ?? 200)])
      return [
        ...(operation.summary ? [] : [`${route.id}: one sentence in STUDIO_ROUTE_WORDS`]), ...(body && !('example' in body) ? [`${route.id}: an example of the body`] : []),
        ...(answer && !('example' in answer) ? [`${route.id}: an example of the answer`] : []),
        ...operation.parameters.filter((one: { required: boolean; example?: unknown }) => one.required && one.example === undefined).map(({ name }: { name: string }) => `${route.id}: an example of ${name}`),
      ]
    })
    expect(without).toEqual([])
  })

  test('each of them fits the schemas of its route, and the rules that only the code knows', () => {
    const wrong = studio.flatMap((route) => {
      const operation = operationOf(route)
      const body = contentOf(operation.requestBody)
      let fields = body?.example
      if (route.form) {
        const { [route.form.file]: file, ...others } = fields as Record<string, unknown>
        if (typeof file !== 'string') return [`${route.id}: no file`]
        fields = others
      }
      const params = Object.fromEntries(operation.parameters.filter(({ in: where }: { in: string }) => where === 'path').map(({ name, example }: { name: string; example: unknown }) => [name, String(example)]))
      const answer = route.status === 204 || isNonJsonResponse(route.response) ? undefined : contentOf(operation.responses[String(route.status ?? 200)])
      return [
        ...(route.params ? wrongIn(route.params, params).map((one) => `params ${one}`) : []), ...(body ? wrongIn(route.body!, fields).map((one) => `body ${one}`) : []),
        ...(answer ? wrongIn(route.response as never, answer.example).map((one) => `answer ${one}`) : []),
      ].map((one) => `${route.id}: ${one}`)
    })
    expect(wrong).toEqual([])
  })

  test('the words name routes that are there, and nothing in an example looks like a real address or a real key', () => {
    expect(Object.keys(STUDIO_ROUTE_WORDS).filter((id) => !studio.some((route) => route.id === id))).toEqual([])
    const examples = JSON.stringify(studio.map((route) => [contentOf(operationOf(route).requestBody)?.example, contentOf(operationOf(route).responses[String(route.status ?? 200)])?.example]))
    for (const [address] of examples.matchAll(/https?:\/\/[^/"\s\\]+|[\w.]+@[\w.]+/g)) expect(address).toMatch(/\.test$/)
    expect(examples).not.toMatch(/ng[ps]_|BEGIN [A-Z ]*PRIVATE/)
  })
})

describe('the document of Studio alone', () => {
  test('has the same routes as the whole one, no other ones, and the same words', () => {
    const alone = openApiForOthers({ area: 'studio' })
    const ids = Object.values(alone.paths).flatMap((methods) => Object.values(methods).map((operation) => (operation as { operationId: string }).operationId))
    expect(ids.sort()).toEqual(studio.map(({ id }) => id).sort())
    const whole = openApiForOthers()
    for (const [path, methods] of Object.entries(alone.paths)) expect(methods).toEqual(whole.paths[path]!)
    expect(alone.components).toEqual(whole.components)
  })
})

describe('exampleFor', () => {
  test('takes a value by the name of the field, only where the schema allows it', () => {
    expect(exampleFor({ type: 'string' }, 'title', 'answer')).toBe('Refunds')
    expect(exampleFor({ type: 'string', maxLength: 6 }, 'title', 'answer')).toBe('refund')
    expect(exampleFor({ type: 'integer', minimum: 1, maximum: 5 }, 'version', 'answer')).toBe(5)
    expect(exampleFor({ anyOf: [{ type: 'string' }, { type: 'null' }] }, 'problem', 'answer')).toBeNull()
    expect(exampleFor({ anyOf: [{ type: 'null' }, { type: 'string' }] }, 'title', 'answer')).toBe('Refunds')
  })

  test('fills what a request needs, and everything that an answer always has', () => {
    const schema = { type: 'object', properties: { title: { type: 'string' }, note: { type: 'string' }, isOver: { type: 'boolean' }, tests: { default: 'start', enum: ['no', 'start'] } }, required: ['title', 'isOver', 'tests'] }
    expect(exampleFor(schema, '', 'request')).toEqual({ title: 'Refunds', isOver: true, tests: 'start' })
    expect(exampleFor(schema, '', 'answer')).toEqual({ title: 'Refunds', isOver: true, tests: 'no' })
  })

  test('is left out when nothing fits, and the document is there all the same', () => {
    expect(exampleFor({ type: 'object', properties: { odd: { type: 'string', pattern: '^\\d{3}-x$' } }, required: ['odd'] }, '', 'answer')).toBeUndefined()
  })
})
