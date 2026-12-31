/**
 * SAG-07 step 5: the code index line of a workspace's repository on the Workspaces settings page, in each state, the
 * file limit and the last failure, who may rebuild and when, and that every key it uses has words.
 */
import { describe, expect, test } from 'bun:test'
import { CODE_INDEX_ERROR_CODES, CODE_INDEX_STATES, type CodeIndexRepository } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { canRebuildNow, CODE_INDEX_READ_MS, codeIndexLine, errorReasonKey, mayRebuild, nextReadMs } from '../pages/code-index-model'

const words = en as Record<string, string>
const AT = '2026-12-01T09:00:00.000Z'
const COMMIT = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const format = { count: (n: number) => new Intl.NumberFormat('en').format(n), when: () => '3 minutes ago' }

function repo(overrides: Partial<CodeIndexRepository> = {}): CodeIndexRepository {
  return {
    repositoryId: '00000000-0000-4000-8000-000000000001',
    fullName: 'acme/app',
    state: 'ready',
    fileCount: 12_345,
    chunkCount: 40_000,
    symbolCount: 9_000,
    fileTotal: null,
    truncated: false,
    areas: [],
    leftOut: null,
    commit: COMMIT,
    pendingCommit: null,
    pendingPushes: 0,
    lastError: null,
    indexedAt: AT,
    updatedAt: AT,
    ...overrides,
  }
}

/** The English sentence of a line's text, as the page renders it (a `reason` is a key of its own). */
function say(text: { key: string; values?: Record<string, string | number> }): string {
  const values = { ...text.values }
  if (typeof values.reason === 'string') values.reason = words[values.reason]!
  const count = typeof values.count === 'number' ? values.count : undefined
  const key = count === undefined ? text.key : `${text.key}_${count === 1 ? 'one' : 'other'}`
  const template = words[key] ?? words[text.key]
  if (!template) throw new Error(`no words for ${key}`)
  return template.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(values[name]))
}

describe('the line', () => {
  test('ready: files, the short commit and when', () => {
    const line = codeIndexLine(repo(), format)
    expect(line.state).toBe('ready')
    expect(say(line.main)).toBe('Ready, 12,345 files, at a1b2c3d, updated 3 minutes ago')
    expect(say(codeIndexLine(repo({ fileCount: 1 }), format).main)).toBe('Ready, 1 file, at a1b2c3d, updated 3 minutes ago')
    expect(say(codeIndexLine(repo({ indexedAt: null }), format).main)).toBe('Ready, 12,345 files, at a1b2c3d')
  })

  test('indexing, idle and not indexed yet', () => {
    expect(say(codeIndexLine(repo({ state: 'indexing' }), format).main)).toBe('Indexing…')
    expect(say(codeIndexLine(repo({ state: 'idle', commit: null }), format).main)).toBe('Waiting to be indexed')
    expect(say(codeIndexLine(repo({ state: 'unknown', commit: null, fileCount: 0 }), format).main)).toBe('No status yet: the workspace says here what it has indexed once it runs')
  })

  test('a push while stopped: waiting, with the pushes since', () => {
    expect(say(codeIndexLine(repo({ pendingCommit: 'b'.repeat(40), pendingPushes: 2 }), format).main)).toBe('Waiting for the workspace to start (2 pushes since)')
    const one = codeIndexLine(repo({ pendingCommit: 'b'.repeat(40), pendingPushes: 0 }), format)
    expect([one.state, say(one.main)]).toEqual(['waiting', 'Waiting for the workspace to start (1 push since)'])
  })

  test('a failure: the reason in words, and whether the previous index still answers', () => {
    const failed = codeIndexLine(repo({ state: 'error', commit: null, lastError: { code: 'fetch_failed', message: 'x', at: AT } }), format)
    expect([failed.state, say(failed.main)]).toEqual(['error', 'The last update failed: the default branch could not be fetched'])
    const kept = codeIndexLine(repo({ lastError: { code: 'index_failed', message: 'x', at: AT } }), format)
    expect(say(kept.main)).toStartWith('Ready, ')
    expect(kept.notes.map(say)).toEqual(['The last update failed: the files could not be indexed. The previous index still answers.'])
    expect(errorReasonKey('something_new')).toBe('specs.codeIndex.error.unexpected')
  })

  test('the file limit', () => {
    expect(codeIndexLine(repo({ truncated: true }), format).notes.map(say)).toEqual(['There is not room for all files: those nearest the root of the repository are indexed.'])
    const part = repo({ truncated: true, fileCount: 42_000, fileTotal: 90_000, areas: [{ folder: 'src', open: false, files: 1, indexed: 1 }] })
    expect(say(codeIndexLine(part, format).main)).toStartWith('Ready, 42,000 of 90,000 files, chosen by area, at ')
    expect(say(codeIndexLine({ ...part, indexedAt: null }, format).main)).toMatch(/^Ready, 42,000 of 90,000 files, chosen by area, at [0-9a-f]{7}$/)
    expect(codeIndexLine(part, format).notes.map(say)).toEqual(['These folders come first:'])
    expect(say(codeIndexLine({ ...part, areas: [], indexedAt: null }, format).main)).toMatch(/^Ready, 42,000 of 90,000 files, at [0-9a-f]{7}$/)
  })

  test('the runner\'s message is never shown (a fixed sentence per code)', () => {
    const line = codeIndexLine(repo({ state: 'error', lastError: { code: 'index_failed', message: 'secret words', at: AT } }), format)
    expect(JSON.stringify(line)).not.toContain('secret words')
  })

  test('every state and error code has words', () => {
    for (const state of CODE_INDEX_STATES) {
      const line = codeIndexLine(repo({ state }), format)
      expect(() => say(line.main)).not.toThrow()
    }
    for (const code of CODE_INDEX_ERROR_CODES) expect(errorReasonKey(code)).toBe(`specs.codeIndex.error.${code}`)
    for (const code of [...CODE_INDEX_ERROR_CODES, 'unexpected']) expect(words[`specs.codeIndex.error.${code}`]).toBeTruthy()
    expect(errorReasonKey('constructor')).toBe('specs.codeIndex.error.unexpected')
    for (const key of ['title', 'help', 'control', 'controlOf', 'rebuild', 'rebuildOf', 'rebuildQueued', 'startToRebuild', 'cachedStopped', 'cachedSlow', 'none', 'loading', 'listLabel']) {
      expect({ key, words: Boolean(words[`specs.codeIndex.${key}`]) }).toEqual({ key, words: true })
    }
  })
})

describe('rebuild', () => {
  test("the workspace's owner and an organisation owner or admin (manage), while the workspace runs", () => {
    expect(mayRebuild({ myAccess: 'owner' }, { role: 'editor' })).toBe(true)
    expect(mayRebuild({ myAccess: 'manage' }, { role: 'admin' })).toBe(true)
    expect(mayRebuild({ myAccess: 'editor' }, { role: 'editor' })).toBe(false)
    expect(mayRebuild({ myAccess: 'viewer' }, { role: 'viewer' })).toBe(false)
    // An organisation admin the owner also added as an editor keeps workspace.manage
    expect(mayRebuild({ myAccess: 'editor' }, { role: 'admin' })).toBe(true)
    expect(mayRebuild({ myAccess: 'viewer' }, { role: 'owner' })).toBe(true)
    expect(mayRebuild({ myAccess: 'editor' }, undefined)).toBe(false)
    expect(canRebuildNow({ state: 'running' })).toBe(true)
    expect(canRebuildNow({ state: 'stopped' })).toBe(false)
    expect(canRebuildNow({ state: 'starting' })).toBe(false)
  })

  test('the dialog reads again every 10 s while something changes, else every 30 s (a push shows within a minute)', () => {
    expect(nextReadMs([repo()], false)).toBe(CODE_INDEX_READ_MS.steady)
    expect(nextReadMs([repo({ state: 'error' })], false)).toBe(CODE_INDEX_READ_MS.steady)
    expect(nextReadMs([repo(), repo({ state: 'indexing' })], false)).toBe(CODE_INDEX_READ_MS.changing)
    expect(nextReadMs([repo({ state: 'idle' })], false)).toBe(CODE_INDEX_READ_MS.changing)
    expect(nextReadMs([repo({ state: 'unknown' })], false)).toBe(CODE_INDEX_READ_MS.changing)
    expect(nextReadMs([repo({ pendingCommit: 'b'.repeat(40), pendingPushes: 1 })], false)).toBe(CODE_INDEX_READ_MS.changing)
    expect(nextReadMs([repo()], true)).toBe(CODE_INDEX_READ_MS.changing)
    expect(nextReadMs([], false)).toBe(CODE_INDEX_READ_MS.steady)
    expect(CODE_INDEX_READ_MS.steady).toBeLessThanOrEqual(60_000)
  })

  test('a workspace starting or stopping is read every 10 s, so Rebuild shows soon after it runs; a settled one every 30 s', () => {
    for (const state of ['pending', 'provisioning', 'starting', 'stopping', 'deleting'] as const) {
      expect(nextReadMs([repo()], false, state)).toBe(CODE_INDEX_READ_MS.changing)
    }
    for (const state of ['running', 'stopped', 'failed', 'deleted'] as const) {
      expect(nextReadMs([repo()], false, state)).toBe(CODE_INDEX_READ_MS.steady)
    }
    // A repository still indexing reads often whatever the workspace does
    expect(nextReadMs([repo({ state: 'indexing' })], false, 'running')).toBe(CODE_INDEX_READ_MS.changing)
  })
})
