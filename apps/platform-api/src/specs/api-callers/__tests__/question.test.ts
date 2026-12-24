import { describe, expect, test } from 'bun:test'
import { checkApiCallsRequest } from '@nexgile/protocol/api-calls'
import { apiSurface } from '@nexgile/spec-model/contracts/surface'
import { questionOf } from '../question.ts'

const CONTRACT = `openapi: 3.0.3
info: {title: Items, version: "1"}
paths:
  /items/{id}: {get: {parameters: [{name: id, in: path, schema: {type: integer}}]}}
  /items/by/{name}: {get: {parameters: [{name: name, in: path, schema: {type: string}}]}}
`

describe('what the agent is asked for', () => {
  test('a route says which of its parameters are numbers, and the runner takes it (#1313)', () => {
    const { request } = questionOf('items.openapi.yaml', { now: apiSurface('items.openapi.yaml', CONTRACT), before: null })
    expect(request.routes).toEqual([
      { method: 'get', path: '/items/{id}', operationId: null, numbers: ['id'] },
      { method: 'get', path: '/items/by/{name}', operationId: null },
    ])
    expect(checkApiCallsRequest({ ...request, repository: 'acme/web' }, ['acme/web']).routes).toEqual(request.routes)
  })
})
