import { describe, expect, test } from 'bun:test'
import { checkCodeJobsRequest, CODE_JOBS_LIMITS, CodeIndexRequestError } from '../index'

describe('codeGraph:jobs', () => {
  const repositories = ['acme/batch', 'acme/billing']
  test('takes a connected repository and names, each once', () => {
    expect(checkCodeJobsRequest({ repository: 'acme/batch', names: ['PAYCALC', ' load.sh ', 'PAYCALC'], hidden: [1] }, repositories)).toStrictEqual({ repository: 'acme/batch', names: ['PAYCALC', 'load.sh'] })
  })
  test('takes a plan of the largest size', () => {
    expect(checkCodeJobsRequest({ repository: 'acme/batch', names: Array.from({ length: CODE_JOBS_LIMITS.names }, (_, i) => `JOB${i}`) }, repositories).names).toHaveLength(CODE_JOBS_LIMITS.names)
  })
  test('refuses anything else', () => {
    for (const raw of [
      { repository: 'acme/other', names: ['a'] },
      { repository: 'acme/batch' },
      { repository: 'acme/batch', names: [] },
      { repository: 'acme/batch', names: ['a', null] },
      { repository: 'acme/batch', names: ['a\nb'] },
      { repository: 'acme/batch', names: ['x'.repeat(CODE_JOBS_LIMITS.nameChars + 1)] },
      { repository: 'acme/batch', names: Array.from({ length: CODE_JOBS_LIMITS.names + 1 }, (_, i) => `f${i}`) },
      { repository: 'acme/batch', names: Array.from({ length: CODE_JOBS_LIMITS.names }, (_, i) => `${i}`.padEnd(CODE_JOBS_LIMITS.nameChars, 'x')) },
      null,
    ]) {
      expect(() => checkCodeJobsRequest(raw, repositories)).toThrow(CodeIndexRequestError)
    }
  })
})
