/** The table of the routes says the same as the description of the API from which it is written. */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { askedByNoPage } from '../../../scripts/api-routes.ts'
import { type ApiRoute, readRoutes, writtenRoutes } from '../route-table.ts'
import { API_ROUTES } from '../routes.ts'

const OPENAPI = JSON.parse(readFileSync(resolve(import.meta.dir, '../../../../../docs/agents/runtime-openapi.json'), 'utf8')) as { paths: Record<string, Record<string, { operationId: string; 'x-roles'?: string[] }>> }

test('every route that a page asks has the method, the path and the roles that the Runtime says', () => {
  const said = Object.entries(OPENAPI.paths).filter(([path]) => !path.startsWith('/a2a/')).flatMap(([path, methods]) => Object.entries(methods).map(([method, { operationId, 'x-roles': roles }]) => [operationId, { method: method.toUpperCase(), path, roles: roles ?? null }] as const)).filter(([id, { path }]) => !askedByNoPage(id, path))
  expect(Object.fromEntries(Object.entries(API_ROUTES).map(([id, { method, path, roles }]) => [id, { method, path, roles }]))).toEqual(Object.fromEntries(said) as never)
})

test('a route with a file, one of no area, and one for every role', () => {
  const table = `
releases.add +~/releases ba application/gzip
.list ~/releases oup
.drop !~/releases/{release} *
files.go_on %~/files/{file} * application/octet-stream
me.get /api/v1/me -
area.get ~
area.kinds.set =~/kinds a
.list ~/kinds`
  const routes: Record<string, ApiRoute> = {
    'releases.add': { method: 'POST', path: '/api/v1/areas/{area}/releases', roles: ['builder', 'administrator'], file: 'application/gzip' },
    'releases.list': { method: 'GET', path: '/api/v1/areas/{area}/releases', roles: ['operator', 'auditor', 'approver'] },
    'releases.drop': { method: 'DELETE', path: '/api/v1/areas/{area}/releases/{release}', roles: ['*'] },
    'files.go_on': { method: 'PATCH', path: '/api/v1/areas/{area}/files/{file}', roles: ['*'], file: 'application/octet-stream' },
    'me.get': { method: 'GET', path: '/api/v1/me', roles: null },
    'area.get': { method: 'GET', path: '/api/v1/areas/{area}', roles: ['*'] },
    'area.kinds.set': { method: 'PUT', path: '/api/v1/areas/{area}/kinds', roles: ['administrator'] },
    'area.kinds.list': { method: 'GET', path: '/api/v1/areas/{area}/kinds', roles: ['*'] },
  }
  expect(readRoutes<string>(table)).toEqual(routes)
  expect(writtenRoutes(Object.entries(routes))).toBe(table.trim().replace('{release} *', '{release}'))
  expect(() => writtenRoutes([['a.b', { method: 'GET', path: '/', roles: ['gardener'] }]])).toThrow('no sign for "gardener"')
})
