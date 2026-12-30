/**
 * HLP-4: what the app says of a repository's reading, from what its runner said last: `mainView`, `onDemandView` and
 * `notWholeView`; what is kept of the runner's words for it, and what an ended answer keeps. With a database and a runner:
 * code-repositories.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { CodeIndexErrorCode, CodeIndexRepoStatus } from '@nexgile/shared/protocol'
import { keptStatus, type IndexRow } from '../../code-index/store.ts'
import type { KeptReading } from '../../code-index/reading.ts'
import { withoutWait } from '../agent-chat/code-read.ts'
import { mainView, notWholeView, onDemandView, type AgentMachine } from '../code-repositories.ts'

const REPO = { repositoryId: 'r1', fullName: 'acme-dev/shop', branch: 'main' }
const COMMIT = 'ab'.repeat(20)
const AT = Date.UTC(2026, 11, 28, 1, 2, 3)

const row = (status: Partial<CodeIndexRepoStatus> | null, commit: string | null = null): IndexRow => ({
  workspaceId: 'w', repositoryId: 'r1', fullName: 'acme-dev/shop', defaultBranch: 'main', removed: false, position: 0,
  commit, pendingCommit: null, pendingPushes: 0, status: status && keptStatus(status), updatedAt: null,
})
const view = (status: Partial<CodeIndexRepoStatus> | null, commit: string | null = null, machine: AgentMachine = 'running') => mainView(REPO, row(status, commit), machine)
const ready = (over: Partial<CodeIndexRepoStatus> = {}): Partial<CodeIndexRepoStatus> => ({ state: 'ready', fileCount: 542, fileTotal: 542, commit: COMMIT, updatedAt: AT, ...over })
const failure = (code: string) => ({ code: code as CodeIndexErrorCode, message: 'x', at: AT })

describe('a repository that nobody read yet', () => {
  test('waits for the next question while the machine sleeps, for its turn while it runs', () => {
    expect(mainView(REPO, undefined, 'running')).toMatchObject({ state: 'not_indexed', waits: 'question', files: null, total: null, commit: null, readAt: null, branch: 'main' })
    expect(view(null)).toMatchObject({ state: 'not_indexed', waits: 'turn' })
    expect(view({ state: 'idle' }, null, 'starting')).toMatchObject({ state: 'not_indexed', waits: 'turn' })
    expect(view({ state: 'idle' }, null, 'asleep')).toMatchObject({ state: 'not_indexed', waits: 'question' })
  })

  test('is empty when its branch has no commit: that is no failure', () => {
    expect(view({ state: 'error', lastError: failure('commit_not_found') })).toMatchObject({ state: 'not_indexed', waits: 'first_commit', error: null })
    // one whose clone failed has no commit either
    expect(view({ state: 'error', lastError: failure('commit_not_found'), checkoutError: 'auth_failed' })).toMatchObject({ state: 'failed', error: 'auth_failed', waits: null })
  })
})

describe('a repository that is read', () => {
  test('says how many files of how many, once they are listed', () => {
    expect(view({ state: 'indexing', progress: { done: 214, total: 542 } })).toMatchObject({ state: 'indexing', files: 214, total: 542, partly: false, waits: null })
    expect(view({ state: 'indexing', fileCount: 0 })).toMatchObject({ state: 'indexing', files: 0, total: null })
    // a runner that is wrong about it does not make it more than all
    expect(view({ state: 'indexing', progress: { done: 600, total: 542 } })).toMatchObject({ files: 542, total: 542 })
    expect(view({ state: 'indexing', progress: { done: -1, total: 0 } })).toMatchObject({ files: 0, total: null })
  })

  test('is not ready before its commit is known', () => {
    expect(view(ready({ commit: '' }))).toMatchObject({ state: 'indexing', partly: false })
  })

  test('waits for the next question when the machine stopped in the middle of the first reading; an update that stopped leaves the code from before', () => {
    expect(view({ state: 'indexing', progress: { done: 214, total: 542 } }, null, 'asleep')).toMatchObject({ state: 'not_indexed', waits: 'question', files: null })
    expect(view(ready({ state: 'indexing', progress: { done: 1, total: 542 } }), COMMIT, 'asleep')).toMatchObject({ state: 'ready', files: 542, total: 542, commit: COMMIT })
    expect(view(ready({ state: 'indexing', progress: { done: 1, total: 542 } }), COMMIT)).toMatchObject({ state: 'indexing', files: 542, total: 542, commit: COMMIT, partly: false })
  })
})

describe('a repository that was read', () => {
  test('is ready, with its commit, its branch and when', () => {
    expect(view(ready(), COMMIT)).toEqual({
      ...REPO, place: 'main', state: 'ready', reason: null, step: null, percent: null, error: null, files: 542, total: 542, partly: false, leftOut: null, submodules: [],
      waits: null, commit: COMMIT, readAt: new Date(AT).toISOString(), triedAt: null, bytes: null, openMs: null,
    })
    // one of pictures only
    expect(view(ready({ fileCount: 0, fileTotal: 0, leftOut: { files: 3, groups: [{ reason: 'binary', label: '.png', files: 3 }] } }), COMMIT)).toMatchObject({ state: 'ready', files: 0, total: 0, partly: false, leftOut: { files: 3, groups: [{ reason: 'binary', label: '.png', files: 3 }], asText: [] } })
    // a runner from before RPO-6 does not say how many there are
    expect(view({ state: 'ready', fileCount: 7, commit: COMMIT }, COMMIT)).toMatchObject({ files: 7, total: 7, readAt: null })
  })

  test('is partly read without room for all files, with code that is too large, or with a submodule that is not connected', () => {
    expect(view(ready({ fileCount: 50_000, fileTotal: 60_000, truncated: true }), COMMIT)).toMatchObject({ state: 'ready', partly: true, files: 50_000, total: 60_000 })
    expect(view(ready({ leftOut: { files: 2, groups: [{ reason: 'too_large', label: '.sql', files: 2 }] } }), COMMIT)).toMatchObject({ partly: true, files: 542, total: 542 })
    expect(view(ready({ leftOut: { files: 9, groups: [{ reason: 'dependency', label: 'node_modules', files: 9 }] } }), COMMIT)).toMatchObject({ partly: false })
    const submodules = [{ path: 'vendor/a', repository: 'acme/a', host: null, state: 'read' as const }, { path: 'vendor/b', repository: 'acme/b', host: null, state: 'not_connected' as const }]
    expect(view(ready({ submodules }), COMMIT)).toMatchObject({ partly: true, submodules: submodules.slice(1) })
    expect(view(ready({ submodules: submodules.slice(0, 1) }), COMMIT)).toMatchObject({ partly: false, submodules: [] })
  })

  test('keeps being ready when its last update failed, and says why', () => {
    expect(view(ready({ lastError: failure('fetch_failed') }), COMMIT)).toMatchObject({ state: 'ready', error: 'fetch_failed', files: 542 })
    expect(view(ready({ lastError: failure('fetch_failed'), checkoutError: 'auth_failed' }), COMMIT)).toMatchObject({ state: 'ready', error: 'auth_failed' })
    // a clone's old error alone says nothing of an index that is whole
    expect(view(ready({ checkoutError: 'auth_failed' }), COMMIT)).toMatchObject({ state: 'ready', error: null })
  })
})

describe('a repository that could not be read', () => {
  test('says why by the names of the Git host\'s failures first', () => {
    expect(view({ state: 'error', lastError: failure('clone_failed'), checkoutError: 'disk_full' })).toMatchObject({ state: 'failed', error: 'low_disk', triedAt: new Date(AT).toISOString() })
    expect(view({ state: 'error', lastError: failure('worktree_failed') })).toMatchObject({ state: 'failed', error: 'worktree_failed' })
    expect(view({ state: 'error' })).toMatchObject({ state: 'failed', error: 'index_failed' })
    // a code that no version knows is not shown
    expect(view({ state: 'error', lastError: failure('clone_failed'), checkoutError: 'https://x:secret@host' })).toMatchObject({ error: 'clone_failed' })
  })

  test('stays failed while the machine sleeps', () => {
    expect(view({ state: 'error', checkoutError: 'auth_failed' }, null, 'asleep')).toMatchObject({ state: 'failed', error: 'auth_failed' })
  })
})

describe('a repository that is opened when a question needs it', () => {
  const reading = (over: Partial<KeptReading>): KeptReading => ({ state: 'open', percent: null, error: null, files: 107, commit: COMMIT, bytes: 5, ms: 9, ...over }) as KeptReading

  test('says how much of it was read', () => {
    expect(onDemandView(REPO, null)).toMatchObject({ place: 'on_demand', state: 'on_demand', files: null, total: null, partly: false, waits: null })
    expect(onDemandView(REPO, reading({}))).toMatchObject({ state: 'open', files: 107, total: 107, partly: false, commit: COMMIT, branch: 'main' })
    expect(onDemandView(REPO, reading({ filesTotal: 60_000 }))).toMatchObject({ state: 'open', files: 107, total: 60_000, partly: true })
    expect(onDemandView(REPO, reading({ state: 'cloning', percent: 61, files: null, commit: null }))).toMatchObject({ state: 'opening', step: 'cloning', percent: 61, total: null, partly: false })
    expect(onDemandView(REPO, reading({ state: 'failed', error: 'auth_failed', files: null, commit: null }))).toMatchObject({ state: 'failed', error: 'auth_failed' })
  })
})

describe('what an answer that begins now says', () => {
  const told = (status: Partial<CodeIndexRepoStatus> | null, commit: string | null = null) => notWholeView(row(status, commit))

  test('nothing of what is read, also while it is brought to a newer commit or could not be, and nothing of an empty one', () => {
    expect(told(ready(), COMMIT)).toBeNull()
    expect(told(ready({ state: 'indexing', progress: { done: 1, total: 542 } }), COMMIT)).toBeNull()
    expect(told(ready({ lastError: failure('fetch_failed'), checkoutError: 'auth_failed' }), COMMIT)).toBeNull()
    // what was left out on purpose is no reason to doubt the answer
    expect(told(ready({ leftOut: { files: 2, groups: [{ reason: 'too_large', label: '.sql', files: 2 }] } }), COMMIT)).toBeNull()
    expect(told({ state: 'error', lastError: failure('commit_not_found') })).toBeNull()
  })

  test('that it waits, is read, was read in part, or failed', () => {
    const name = { fullName: 'acme-dev/shop' }
    expect(told(null)).toEqual({ ...name, state: 'waiting', files: null, total: null })
    expect(told({ state: 'indexing', progress: { done: 214, total: 542 } })).toEqual({ ...name, state: 'reading', files: 214, total: 542 })
    expect(told(ready({ fileCount: 50_000, fileTotal: 60_000, truncated: true }), COMMIT)).toEqual({ ...name, state: 'partly', files: 50_000, total: 60_000 })
    expect(told({ state: 'error', checkoutError: 'auth_failed', fileCount: 3 })).toEqual({ ...name, state: 'failed', files: null, total: null })
  })

  test('the ended answer keeps it, and keeps nothing that says nothing', () => {
    const wait = { state: 'over' as const, at: new Date(AT).toISOString() }
    const notWhole = [{ fullName: 'acme-dev/shop', state: 'reading' as const, files: 1, total: 2 }]
    expect(withoutWait({ main: 1, onDemand: 0, opened: [], wait, notWhole })).toEqual({ main: 1, onDemand: 0, opened: [], notWhole })
    expect(withoutWait({ main: 1, onDemand: 0, opened: [], wait })).toBeNull()
    expect(withoutWait({ main: 1, onDemand: 0, opened: [] })).toBeNull()
    // TIM-4: the time of an answer that waited in line counts from when it began, also once it ended
    expect(withoutWait({ main: 0, onDemand: 0, opened: [], wait: { ...wait, state: 'over', for: 'line', changed: wait.at } })).toEqual({ main: 0, onDemand: 0, opened: [], wait: { state: 'over', at: wait.at, for: 'line' } })
    expect(withoutWait({ main: 0, onDemand: 0, opened: [], wait: { ...wait, state: 'getting', for: 'line' } })).toBeNull()
    expect(withoutWait({ main: 5, onDemand: 7, opened: [] })).toEqual({ main: 5, onDemand: 7, opened: [] })
  })
})
