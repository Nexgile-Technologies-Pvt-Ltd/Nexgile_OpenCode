import { describe, expect, it } from 'bun:test'
import { parseBaselineArgs, pickBaselineRun, type ArtifactListing } from '../ci/perf-baseline'

const REPO = 1000
const artifact = (id: number, runId: number, createdAt: string, extra: Partial<ArtifactListing> = {}, run: Partial<NonNullable<ArtifactListing['workflow_run']>> = {}): ArtifactListing => ({
  id,
  name: 'perf-ubuntu-latest',
  expired: false,
  created_at: createdAt,
  workflow_run: { id: runId, repository_id: REPO, head_repository_id: REPO, head_branch: 'main', head_sha: `sha${runId}`, ...run },
  ...extra,
})
const options = { name: 'perf-ubuntu-latest', branch: 'main', currentRunId: 99 }

describe('pickBaselineRun', () => {
  it('picks the newest main run that still has the artifact', () => {
    const pick = pickBaselineRun([artifact(1, 10, '2026-11-28T10:00:00Z'), artifact(3, 30, '2026-11-29T09:00:00Z'), artifact(2, 20, '2026-11-29T08:00:00Z')], options)
    expect(pick).toEqual({ runId: 30, artifactId: 3, headSha: 'sha30', createdAt: '2026-11-29T09:00:00Z' })
  })

  it('skips the current run, other branches, forks, expired artifacts and other names', () => {
    const pick = pickBaselineRun([
      artifact(1, 10, '2026-11-28T10:00:00Z'),
      artifact(2, 99, '2026-11-29T12:00:00Z'),
      artifact(3, 30, '2026-11-29T11:00:00Z', {}, { head_branch: 'feature' }),
      artifact(4, 40, '2026-11-29T10:00:00Z', {}, { head_repository_id: 2000 }),
      artifact(5, 50, '2026-11-29T09:00:00Z', { expired: true }),
      artifact(6, 60, '2026-11-29T08:00:00Z', { name: 'perf-macos-latest' }),
      artifact(7, 70, '2026-11-29T07:00:00Z', { workflow_run: null }),
    ], options)
    expect(pick).toMatchObject({ runId: 10, artifactId: 1 })
  })

  it('says why there is no baseline', () => {
    expect(pickBaselineRun([], options)).toEqual({ runId: null, reason: 'no run has uploaded perf-ubuntu-latest yet (or every one has been deleted)' })
    expect(pickBaselineRun([artifact(1, 10, '2026-11-01T00:00:00Z', { expired: true })], options)).toEqual({ runId: null, reason: 'every perf-ubuntu-latest artifact has expired (they are kept 14 days)' })
    expect(pickBaselineRun([artifact(1, 10, '2026-11-29T00:00:00Z', {}, { head_branch: 'claude/x' })], options)).toEqual({ runId: null, reason: 'no main run has a perf-ubuntu-latest artifact that has not expired' })
    expect(pickBaselineRun([artifact(1, 99, '2026-11-29T00:00:00Z')], options).runId).toBeNull()
  })
})

describe('parseBaselineArgs', () => {
  it('needs --artifact; --branch defaults to main', () => {
    expect(parseBaselineArgs(['--artifact', 'perf-windows-latest'])).toEqual({ artifact: 'perf-windows-latest', branch: 'main' })
    expect(parseBaselineArgs(['--artifact=perf-a', '--branch=release'])).toEqual({ artifact: 'perf-a', branch: 'release' })
    expect(() => parseBaselineArgs([])).toThrow('give --artifact <name>')
    expect(() => parseBaselineArgs(['--artifact'])).toThrow('--artifact needs a value')
    expect(() => parseBaselineArgs(['--artifact', 'a', '--token', 'x'])).toThrow('unknown argument --token')
  })
})
