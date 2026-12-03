import { describe, expect, test } from 'bun:test'
import { JobRegistry } from '../../../jobs/registry.ts'
import { OAUTH_CLEANUP_JOB, registerOAuthJobs } from '../jobs.ts'

describe('oauth jobs', () => {
  test('oauth.cleanup runs daily with an empty payload, and registering twice is harmless', () => {
    const registry = new JobRegistry()
    registerOAuthJobs(registry)
    registerOAuthJobs(registry)
    expect(registry.names).toEqual([OAUTH_CLEANUP_JOB])
    expect(registry.get(OAUTH_CLEANUP_JOB)!.schedule).toEqual({ everySeconds: 86_400 })
    expect(registry.get(OAUTH_CLEANUP_JOB)!.samplePayload).toEqual({})
  })
})
