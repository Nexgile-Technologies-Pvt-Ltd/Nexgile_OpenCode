import { expect, test } from 'bun:test'
import { isNotTheirs, notRead } from '../choices'

const failed = (status: number, code: string, details?: object) => Object.assign(new Error(code), { status, code, ...(details ? { details } : {}) })

test('a list that could not be read is named, with the reason kept for the next try', () => {
  const problem = notRead('people', failed(503, 'unavailable'))
  expect(problem).toMatchObject({ key: 'specs.project.notRead.people', retryable: true })
  expect(isNotTheirs(problem)).toBe(false)
  expect(isNotTheirs(notRead('people', failed(500, 'internal')))).toBe(false)
})

test('what somebody may not see, and what is switched off, is nothing that is missing', () => {
  for (const error of [failed(403, 'forbidden'), failed(404, 'not_found'), failed(403, 'feature_disabled', { flag: 'specs.knowledge' }), failed(403, 'feature_disabled')]) expect(isNotTheirs(notRead('files', error))).toBe(true)
})
