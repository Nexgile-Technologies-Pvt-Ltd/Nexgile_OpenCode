import { expect, test } from 'bun:test'
import { checkCodeUnusedRequest, CodeIndexRequestError } from '../index'

test('codeGraph:unused takes a connected repository, and nothing else', () => {
  const repositories = ['acme/app', 'acme/billing']
  expect(checkCodeUnusedRequest({ repository: 'acme/app', hidden: [1], maxMs: 1 }, repositories)).toStrictEqual({ repository: 'acme/app' })
  expect(checkCodeUnusedRequest({ repository: 'acme/app', forReview: true }, repositories)).toStrictEqual({ repository: 'acme/app', forReview: true })
  expect(checkCodeUnusedRequest({ repository: 'acme/app', forReview: 'yes' }, repositories)).toStrictEqual({ repository: 'acme/app' })
  for (const raw of [{ repository: 'acme/other' }, { repository: ['acme/app'] }, {}, null, 'acme/app', []]) expect(() => checkCodeUnusedRequest(raw, repositories)).toThrow(CodeIndexRequestError)
})
