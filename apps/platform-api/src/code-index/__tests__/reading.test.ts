/**
 * RPO-5.1: what platform-api keeps of a runner's words about a repository opened on demand (`keptReading`: known states,
 * codes and numbers only), what a stopped workspace answers, and the statuses when the runner does not answer.
 */
import { describe, expect, test } from 'bun:test'
import type { Db } from '@nexgile/db'
import { CODE_REPOSITORY_ERRORS } from '@nexgile/platform-client'
import { CODE_READING_ERROR_MESSAGES } from '@nexgile/shared/protocol'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { freshReadingRows, keptReading, openingStep, whenStopped, type KeptReading, type ReadingRow } from '../reading.ts'

const COMMIT = 'c'.repeat(40)
const OPEN: KeptReading = { state: 'open', percent: null, ms: 12_000, commit: COMMIT, files: 420, bytes: 9_000_000, error: null }

describe('what is kept of the runner', () => {
  test('the platform and the runner know the same failures', () => {
    expect([...CODE_REPOSITORY_ERRORS].sort()).toEqual((Object.keys(CODE_READING_ERROR_MESSAGES) as typeof CODE_REPOSITORY_ERRORS[number][]).sort())
  })

  test("only what the words can be: known states and codes, whole numbers, a commit; the runner's own sentence and any path are dropped", () => {
    expect(keptReading({ repositoryId: 'x', repository: 'acme/api', state: 'open', percent: null, ms: 12_000.4, lastMs: 3, commit: COMMIT, files: 420, bytes: 9_000_000, mine: true })).toEqual(OPEN)
    expect(keptReading({ state: 'cloning', percent: 250, ms: -1, commit: '../../etc', files: 'many', bytes: Number.NaN })).toEqual({ state: 'cloning', percent: 100, ms: null, commit: null, files: null, bytes: null, error: null })
    expect(keptReading({ state: 'failed', error: { code: 'low_disk', message: 'at /data/workspace' } })).toEqual({ state: 'failed', percent: null, ms: null, commit: null, files: null, bytes: null, error: 'low_disk' })
    // a code of a newer runner reads as Git's failure; an error beside a state that did not fail is none
    expect(keptReading({ state: 'failed', error: { code: 'brand_new' } })!.error).toBe('git_error')
    expect(keptReading({ state: 'failed' })!.error).toBe('git_error')
    expect(keptReading({ state: 'open', error: { code: 'low_disk' } })!.error).toBeNull()
    // RPO-6: how many files a larger room would hold, only from a runner that has not indexed them all
    expect(keptReading({ state: 'open', commit: COMMIT, files: 20_000, filesTotal: 90_000 })).toMatchObject({ files: 20_000, filesTotal: 90_000 })
    expect(Object.keys(keptReading({ state: 'open', files: 420 })!)).not.toContain('filesTotal')
    // what was kept reads as itself
    expect(keptReading(keptReading({ state: 'failed', error: { code: 'too_large', message: 'x' } }))).toEqual(keptReading({ state: 'failed', error: { code: 'too_large' } }))
    for (const raw of [null, undefined, 'open', 7, [], {}, { state: 'exploded' }, { state: 1 }]) expect(keptReading(raw)).toBeNull()
  })

  test('a step only while it is being opened', () => {
    expect((['on_demand', 'kept', 'waiting', 'cloning', 'indexing', 'open', 'failed'] as const).map(openingStep)).toEqual([null, null, 'waiting', 'cloning', 'indexing', null, null])
  })

  test('a stopped workspace has nothing open: an open one is a clone that was kept, one on its way is not there; a failure stays', () => {
    expect(whenStopped(OPEN)).toEqual({ ...OPEN, state: 'kept' })
    expect(whenStopped({ ...OPEN, state: 'cloning', percent: 40, commit: null })).toEqual({ ...OPEN, state: 'on_demand', commit: null })
    const failed: KeptReading = { ...OPEN, state: 'failed', error: 'auth_failed' }
    expect(whenStopped(failed)).toBe(failed)
    expect(whenStopped(null)).toBeNull()
  })
})

describe('the statuses', () => {
  const rows: ReadingRow[] = [{ repositoryId: 'r-1', fullName: 'acme/api', removed: false, reading: OPEN }]
  const noDb = { withOrg: () => Promise.reject(new Error('nothing is kept')) } as unknown as Db
  const target = { orgId: 'o', workspaceId: 'w-reading-test', userId: 'u' }
  const logged: unknown[] = []
  const log = { info: (_: string, fields?: unknown) => void logged.push(fields) }
  const env = (callRunner: () => Promise<never>) => ({ db: noDb, runnerCalls: { callRunner } })

  test('a workspace that does not run is not asked', async () => {
    const asked = env(() => Promise.reject(new Error('asked')))
    expect(await freshReadingRows(asked, log, target, { running: false, rows })).toEqual({ rows: [{ ...rows[0]!, reading: { ...OPEN, state: 'kept' } }], cached: true })
    expect(await freshReadingRows(asked, log, target, { running: true, rows: [] })).toEqual({ rows: [], cached: false })
  })

  test('a runner that does not answer: what was kept, marked cached, and one log line without a name; any other failure is thrown', async () => {
    const silent = env(() => Promise.reject(new RunnerCallError('timeout', 'No answer in time')))
    expect(await freshReadingRows(silent, log, target, { running: true, rows })).toEqual({ rows, cached: true })
    expect(logged).toEqual([{ event: 'code_reading.status_cached', reason: 'timeout' }])
    await expect(freshReadingRows(env(() => Promise.reject(new TypeError('a mistake'))), log, target, { running: true, rows })).rejects.toThrow('a mistake')
  })
})
