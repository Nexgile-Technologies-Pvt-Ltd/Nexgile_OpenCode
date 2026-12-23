/**
 * RPO-10: what platform-api takes of a runner's words about the code of a release: known states, codes, numbers and
 * paths only; and which release a name can mean.
 */
import { describe, expect, test } from 'bun:test'
import { CODE_RELEASE_ERRORS } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS } from '@nexgile/platform-client/mcp-tools'
import { CODE_RELEASE_ERROR_MESSAGES, CODE_RELEASE_LIMITS, type CodeReleaseRef } from '@nexgile/shared/protocol'
import { RunnerCallError } from '../../modules/runners/call-runner.ts'
import { releasesNamed } from '../../specs/releases/code.ts'
import { compareReleases, openRelease, releaseState, searchRelease } from '../releases.ts'

const COMMIT = 'c'.repeat(40)
const V5: CodeReleaseRef = { type: 'tag', name: 'v5' }
let n = 0
const at = () => ({ orgId: 'o', workspaceId: `w-releases-${++n}`, userId: 'u', repositoryId: 'R-1', ref: V5, session: 'chat:x' })
/** A runner that answers `answer` to the one question about a release. */
const env = (answer: unknown, asked: unknown[] = []) => ({ runnerCalls: { callRunner: async (_: unknown, channel: string, args: readonly unknown[]) => (channel === 'workspaces:get' ? [{ id: 'e', rootPath: '/x' }] : (asked.push([channel, args[1]]), answer)) as never } })

describe('the runner about a release', () => {
  test('both sides know the same failures and limits', () => {
    expect([...CODE_RELEASE_ERRORS].sort() as string[]).toEqual(Object.keys(CODE_RELEASE_ERROR_MESSAGES).sort())
    expect([SPECS_MCP_LIMITS.releaseFiles, SPECS_MCP_LIMITS.releaseDifferences]).toEqual([CODE_RELEASE_LIMITS.comparedFiles, CODE_RELEASE_LIMITS.comparedPaths])
  })

  test('an opening is taken field by field; one without a known state is a failure of the runner', async () => {
    const asked: unknown[] = []
    const release = { repositoryId: 'r-1', repository: 'acme/shop', ref: V5, folder: '/data/secret', state: 'open', commit: COMMIT, files: 3, mine: true }
    expect(await openRelease(env({ release, closed: '.releases/acme/shop@v4' }, asked), at())).toEqual({ release: { state: 'open', percent: null, ms: null, commit: COMMIT, files: 3, bytes: null, error: null }, closed: '.releases/acme/shop@v4' })
    expect(asked).toEqual([['codeRelease:open', { repositoryId: 'R-1', ref: V5, session: 'chat:x' }]])
    const failed = (code: unknown) => openRelease(env({ release: { ...release, state: 'failed', error: { code, message: 'at /data' } } }), at()).then((r) => r.release.error)
    expect([await failed('release_not_found'), await failed('low_disk'), await failed('brand_new'), await failed(7)]).toEqual(['release_not_found', 'low_disk', 'git_error', 'git_error'])
    for (const bad of [null, {}, { release: { state: 'haunted' } }]) expect(await openRelease(env(bad), at()).catch((e) => e instanceof RunnerCallError)).toBe(true)
  })

  test('the state is of the ref that was asked about, not of another in the same repository', async () => {
    const list = (...releases: unknown[]) => env({ releases })
    const other = { repositoryId: 'r-1', ref: { type: 'branch', name: 'v5' }, state: 'failed', error: { code: 'low_disk' } }
    expect(await releaseState(list(other, null, { repositoryId: 'r-1', ref: V5, state: 'indexing' }), at())).toMatchObject({ state: 'indexing', error: null })
    expect(await releaseState(list(other), at())).toBeNull()
    expect(await releaseState(env({}), at())).toBeNull()
  })

  test('a search: hits of this repository with what they can be', async () => {
    const hit = { repositoryId: 'r-1', path: 'src/a.ts', startLine: 1, endLine: 4, line: 2, symbols: ['a', 7], matched: 1, text: 'x' }
    expect(await searchRelease(env({ state: 'searched', hits: [hit, { ...hit, repositoryId: 'r-2' }, { ...hit, path: '' }], partly: true }), at(), 'a')).toEqual({ searched: true, hits: [{ ...hit, repositoryId: 'R-1', symbols: ['a'] }], partly: true })
    for (const none of [null, { state: 'not_open', hits: [hit] }]) expect(await searchRelease(env(none), at(), 'a')).toEqual({ searched: false, hits: [], partly: false })
  })

  test('a comparison: known changes, numbers and paths; anything else is a failure', async () => {
    const { ref: _ref, ...place } = at()
    const nothing = { folder: '', files: 0, added: 0, removed: 0, changed: 0, renamed: 0 }
    const got = await compareReleases(
      env({ state: 'compared', from: COMMIT, to: 'main', files: [{ path: 'a.ts', change: 'renamed', was: 'b.ts', added: 1, removed: null }, { path: 'c.ts', change: 'exploded' }, { change: 'added' }, null], areas: [{ folder: 'src', files: 2, added: '2' }, {}], total: { files: 3, changed: -1 }, hidden: 1.4, differences: [{ path: 'a.ts', text: 'x', cut: 1 }, { path: 'a.ts' }] }),
      place,
      { from: V5, to: null },
    )
    expect(got).toEqual({ state: 'compared', from: COMMIT, to: null, files: [{ path: 'a.ts', change: 'renamed', was: 'b.ts', added: 1, removed: null }], areas: [{ ...nothing, folder: 'src', files: 2 }], total: { ...nothing, files: 3 }, hidden: 1, differences: [{ path: 'a.ts', text: 'x', cut: false }] })
    expect(await compareReleases(env(null), place, { from: V5, to: null })).toEqual({ state: 'failed', from: null, to: null, files: [], areas: [], total: nothing, hidden: 0, differences: [] })
  })
})

describe('the release a name means', () => {
  const releases = ['Release 5', 'Release 15', 'v5.1', 'Release 5 LTS', 'Frühjahr 2026', '東京'].map((name, i) => ({ id: `id-${i}`, name }))
  const found = (ref: string) => releasesNamed(releases, ref).map((r) => r.name)
  test('its whole name in any case or its id, else the words of its own', () => {
    expect(found(' RELEASE 5 ')).toEqual(['Release 5'])
    expect(found('id-1')).toEqual(['Release 15'])
    expect(found('15')).toEqual(['Release 15'])
    expect(found('5.1')).toEqual(['v5.1'])
    expect(found('LTS')).toEqual(['Release 5 LTS'])
    expect(found('frühjahr')).toEqual(['Frühjahr 2026'])
    expect(found('東京')).toEqual(['東京'])
    // two can be meant: the caller asks
    expect(found('5')).toEqual(['Release 5', 'Release 5 LTS'])
    for (const none of ['6', '1', 'release', 'v', '  ', '%', '.']) expect(found(none)).toEqual([])
  })
})
