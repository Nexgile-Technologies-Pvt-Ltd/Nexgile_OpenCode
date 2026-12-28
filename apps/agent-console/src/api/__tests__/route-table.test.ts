/** The table of the routes says the same as the description of the API from which it is written. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { readRoutes, shortPath } from '../route-table.ts'
import { API_ROUTES } from '../routes.ts'

const OPENAPI = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../docs/agents/runtime-openapi.json'), 'utf8')) as { paths: Record<string, Record<string, { operationId: string; 'x-roles'?: string[] }>> }

// what agents of other platforms ask under /a2a no page calls
test('every route has the method, the path and the roles that the Runtime says', () => {
  const said = Object.entries(OPENAPI.paths).filter(([path]) => !path.startsWith('/a2a/')).flatMap(([path, methods]) => Object.entries(methods).map(([method, { operationId, 'x-roles': roles }]) => [operationId, { method: method.toUpperCase(), path, roles: roles ?? null }] as const))
  expect(Object.fromEntries(Object.entries(API_ROUTES).map(([id, { method, path, roles }]) => [id, { method, path, roles }]))).toEqual(Object.fromEntries(said) as never)
})

test('a route with a file, one of no area, and one for every role', () => {
  expect(readRoutes<string>(`
releases.add POST ~/releases builder,administrator application/gzip
me.get GET /api/v1/me -
area.get GET ~ *
`)).toEqual({
    'releases.add': { method: 'POST', path: '/api/v1/areas/{area}/releases', roles: ['builder', 'administrator'], file: 'application/gzip' },
    'me.get': { method: 'GET', path: '/api/v1/me', roles: null },
    'area.get': { method: 'GET', path: '/api/v1/areas/{area}', roles: ['*'] },
  })
  expect(['/api/v1/areas/{area}/memory', '/api/v1/areas/{area}', '/api/v1/me'].map(shortPath)).toEqual(['~/memory', '~', '/api/v1/me'])
})
