import { describe, expect, test } from 'bun:test'
import { API_CALL_KINDS, API_CALLS_LIMITS, checkApiCallsRequest, CodeIndexRequestError } from '../index'

const REPOSITORIES = ['acme/web', 'acme/billing']
const REQUEST = {
  repository: 'acme/web',
  names: ['Orders API', 'orders.openapi.yaml'],
  servers: ['https://api.shop.test/v2'],
  routes: [{ method: 'get', path: '/orders/{id}', operationId: 'getOrder' }, { method: 'post', path: '/orders', operationId: null }],
  fields: ['total', 'state'],
}

describe('codebaseIndex:apiCalls', () => {
  test('a request keeps what it is made of, and nothing else', () => {
    expect(checkApiCallsRequest({ ...REQUEST, hidden: true, routes: [{ method: 'get', path: '/orders', extra: 1 }] }, REPOSITORIES)).toStrictEqual({
      ...REQUEST,
      routes: [{ method: 'get', path: '/orders', operationId: null }],
    } as never)
    expect(checkApiCallsRequest(REQUEST, REPOSITORIES)).toStrictEqual(REQUEST as never)
    // which of its parameters are numbers
    const numbered = { ...REQUEST, routes: [{ method: 'get', path: '/orders/{id}', operationId: null, numbers: ['id'] }] }
    expect(checkApiCallsRequest(numbered, REPOSITORIES)).toStrictEqual(numbered as never)
  })

  test.each([
    ['another repository', { repository: 'globex/web' }, 'unknown_repository'],
    ['no list of routes', { routes: undefined }, 'invalid_argument'],
    ['a method that is none', { routes: [{ method: 'connect', path: '/orders' }] }, 'invalid_argument'],
    ['a path without a slash', { routes: [{ method: 'get', path: 'orders' }] }, 'invalid_argument'],
    ['a parameter that is no name', { routes: [{ method: 'get', path: '/orders/{id}', numbers: [1] }] }, 'invalid_argument'],
    ['too many parameters', { routes: [{ method: 'get', path: '/orders/{id}', numbers: Array.from({ length: API_CALLS_LIMITS.numbers + 1 }, () => 'id') }] }, 'invalid_argument'],
    ['a path of two lines', { routes: [{ method: 'get', path: '/orders\n/x' }] }, 'invalid_argument'],
    ['a field that is too long', { fields: ['x'.repeat(API_CALLS_LIMITS.fieldChars + 1)] }, 'invalid_argument'],
    ['a field that is no text', { fields: [7] }, 'invalid_argument'],
    ['a field that is empty', { fields: [null] }, 'invalid_argument'],
    ['too many routes', { routes: Array.from({ length: API_CALLS_LIMITS.routes + 1 }, () => ({ method: 'get', path: '/a' })) }, 'invalid_argument'],
    ['too many addresses', { servers: Array.from({ length: API_CALLS_LIMITS.servers + 1 }, () => '/a') }, 'invalid_argument'],
  ])('%s is refused', (_what, change, code) => {
    let refused: unknown
    try {
      checkApiCallsRequest({ ...REQUEST, ...change }, REPOSITORIES)
    } catch (error) {
      refused = error
    }
    expect(refused).toBeInstanceOf(CodeIndexRequestError)
    expect((refused as CodeIndexRequestError).code).toBe(code as never)
  })

  test('how a call names its route', () => {
    expect(API_CALL_KINDS).toEqual(['address', 'configured', 'generated'])
  })
})
