/**
 * The runner events registry (PLT-15 step 2, RUN-05 step 5): the envelope, a sample of each type, and what the
 * platform answers for an event it cannot take.
 */
import { describe, expect, test } from 'bun:test'
import {
  RUNNER_EVENT_DATA_MAX_BYTES,
  RUNNER_EVENT_TYPES,
  RunnerEventsRequest,
  RunnerEventsResponse,
  TRUST_FILES_CHANGED_MAX_FILES,
  isRunnerEventType,
  runnerEventRejection,
} from '../../src/internal/index.ts'

const sha = 'a'.repeat(40)
const SAMPLES: Record<keyof typeof RUNNER_EVENT_TYPES, Record<string, unknown>> = {
  'repository.trusted': { repository: 'acme/app', path: '/data/workspace/acme/app', commitSha: sha },
  'repository.untrusted': { repository: 'acme/app', path: '/data/workspace/acme/app', reason: 'taken_back' },
  'repository.trust_files_changed': { repository: 'acme/app', path: '/data/workspace/acme/app', commitSha: sha, files: ['.nexgile/hooks/pre.json'], fileCount: 1, truncated: false },
}

const event = (type: string, data: unknown, extra: Record<string, unknown> = {}) => ({
  id: crypto.randomUUID(),
  type,
  at: '2026-11-29T12:00:00.000Z',
  data,
  ...extra,
})

describe('RUNNER_EVENT_TYPES', () => {
  test('a sample of each type is accepted, and the registry has exactly the sampled types', () => {
    expect(Object.keys(RUNNER_EVENT_TYPES).sort()).toEqual(Object.keys(SAMPLES).sort())
    for (const [type, data] of Object.entries(SAMPLES)) {
      expect(isRunnerEventType(type)).toBe(true)
      expect(runnerEventRejection(event(type, data, { userId: 'usr_1' }))).toBeNull()
    }
  })

  test('repository.trusted without a commit (an empty repository) or a path is accepted; a short or upper-case sha is not', () => {
    expect(runnerEventRejection(event('repository.trusted', { repository: 'acme/app' }))).toBeNull()
    expect(runnerEventRejection(event('repository.trusted', { repository: 'acme/app', commitSha: 'b'.repeat(64) }))).toBeNull()
    expect(runnerEventRejection(event('repository.trusted', { repository: 'acme/app', commitSha: 'abc123' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('repository.trusted', { repository: 'acme/app', commitSha: 'A'.repeat(40) }))).toBe('invalid_data')
  })

  test('repository.untrusted takes only the two reasons', () => {
    expect(runnerEventRejection(event('repository.untrusted', { repository: 'acme/app', reason: 'record_mismatch' }))).toBeNull()
    expect(runnerEventRejection(event('repository.untrusted', { repository: 'acme/app', reason: 'other' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('repository.untrusted', { repository: 'acme/app' }))).toBe('invalid_data')
  })

  test('data is strict: an unknown field or a path over 200 characters is invalid_data', () => {
    expect(runnerEventRejection(event('repository.trusted', { ...SAMPLES['repository.trusted'], command: 'rm -rf /' }))).toBe('invalid_data')
    expect(runnerEventRejection(event('repository.trusted', { repository: 'acme/app', path: `/${'p'.repeat(200)}` }))).toBe('invalid_data')
    expect(runnerEventRejection(event('repository.trusted', { repository: '' }))).toBe('invalid_data')
  })

  test('trust_files_changed holds at most the listed number of files', () => {
    const files = Array.from({ length: TRUST_FILES_CHANGED_MAX_FILES + 1 }, (_, i) => `.nexgile/agents/a${i}.md`)
    const data = { repository: 'acme/app', files, fileCount: files.length, truncated: false }
    expect(runnerEventRejection(event('repository.trust_files_changed', data))).toBe('invalid_data')
    expect(runnerEventRejection(event('repository.trust_files_changed', { ...data, files: files.slice(0, TRUST_FILES_CHANGED_MAX_FILES), truncated: true }))).toBeNull()
  })

  test('the platform answers unknown_type, too_large and invalid_data for events it cannot take', () => {
    expect(runnerEventRejection(event('repository.renamed', {}))).toBe('unknown_type')
    // Over 8 KiB of data is too large even before its schema is read
    const big = { repository: 'acme/app', files: ['x'.repeat(RUNNER_EVENT_DATA_MAX_BYTES)], fileCount: 1, truncated: false }
    expect(runnerEventRejection(event('repository.trust_files_changed', big))).toBe('too_large')
    expect(runnerEventRejection({ ...event('repository.trusted', SAMPLES['repository.trusted']), id: 'not-a-uuid' })).toBe('invalid_data')
    expect(runnerEventRejection({ ...event('repository.trusted', SAMPLES['repository.trusted']), at: 'yesterday' })).toBe('invalid_data')
    expect(runnerEventRejection({ ...event('repository.trusted', SAMPLES['repository.trusted']), extra: 1 })).toBe('invalid_data')
    expect(runnerEventRejection(null)).toBe('invalid_data')
    // `toString` is no event type (the registry is checked by own key)
    expect(runnerEventRejection(event('toString', {}))).toBe('unknown_type')
  })

  test('the request holds 1 to 100 events, and the answer accepts extra fields', () => {
    expect(RunnerEventsRequest.safeParse({ events: [] }).success).toBe(false)
    expect(RunnerEventsRequest.safeParse({ events: Array.from({ length: 101 }, () => event('repository.trusted', SAMPLES['repository.trusted'])) }).success).toBe(false)
    expect(RunnerEventsRequest.safeParse({ events: [event('repository.trusted', SAMPLES['repository.trusted'])] }).success).toBe(true)
    expect(RunnerEventsResponse.parse({ accepted: 1, rejected: [{ id: 'e1', reason: 'unknown_type' }], later: true }).accepted).toBe(1)
  })
})
