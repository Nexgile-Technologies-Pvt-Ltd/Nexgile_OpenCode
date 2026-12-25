import { expect, test } from 'bun:test'
import { z } from 'zod'
import { ROUTES } from '../src/index.ts'
import type { AnyRouteDef } from '../src/define.ts'

interface JsonSchema { type?: string; maximum?: number; properties?: Record<string, JsonSchema>; anyOf?: JsonSchema[]; allOf?: JsonSchema[] }

/** The whole numbers in `schema` that may be larger than one that an `integer` of PostgreSQL holds. */
const tooWide = (schema: JsonSchema, at: string): string[] => [
  ...(schema.type === 'integer' && !(schema.maximum !== undefined && schema.maximum <= 2 ** 31 - 1) ? [at] : []),
  ...Object.entries(schema.properties ?? {}).flatMap(([name, inner]) => tooWide(inner, `${at}.${name}`)),
  ...[...(schema.anyOf ?? []), ...(schema.allOf ?? [])].flatMap((inner) => tooWide(inner, at)),
]

// The path and the query of a request go into the question to the database as they are: a larger number answered 500 (#1351)
test('every number in the address of a Studio route is one that the database takes', () => {
  const studio = Object.entries(ROUTES as Record<string, AnyRouteDef>).filter(([id]) => id.startsWith('studio.'))
  expect(studio.length).toBeGreaterThan(80)
  const found = studio.flatMap(([id, route]) =>
    (['params', 'query'] as const).flatMap((part) => (route[part] ? tooWide(z.toJSONSchema(route[part], { io: 'input', unrepresentable: 'any' }) as JsonSchema, `${id} ${part}`) : [])),
  )
  expect(found).toEqual([])
})
