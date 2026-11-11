/**
 * THR-14: a thread keeps its newest journey runs, and never one whose recording an open report of
 * it still shows.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pruneJourneyRuns } from '../prune.ts'

let runs: string

beforeEach(() => {
  runs = mkdtempSync(join(tmpdir(), 'journey-runs-'))
  for (let i = 1; i <= 6; i++) {
    const folder = join(runs, `2026-11-1${i}T10-00-00-000Z`, 'local')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'video.webm'), 'v')
    writeFileSync(join(folder, 'trace.zip'), 't')
  }
})

afterEach(() => {
  rmSync(runs, { recursive: true, force: true })
})

describe('pruneJourneyRuns', () => {
  it('keeps the newest runs and every run a report still shows', () => {
    const shown = join(runs, '2026-11-12T10-00-00-000Z', 'local', 'video.webm')
    const removed = pruneJourneyRuns(runs, { kept: 3, keep: [shown] })
    expect(readdirSync(runs).sort()).toEqual([
      '2026-11-12T10-00-00-000Z',
      '2026-11-14T10-00-00-000Z',
      '2026-11-15T10-00-00-000Z',
      '2026-11-16T10-00-00-000Z',
    ])
    expect(removed).toHaveLength(2)
    expect(existsSync(shown)).toBe(true)
  })

  it('removes what no report shows once the thread is resolved', () => {
    pruneJourneyRuns(runs, { kept: 2, keep: [] })
    expect(readdirSync(runs)).toHaveLength(2)
  })

  it('does nothing without a runs folder', () => {
    expect(pruneJourneyRuns(join(runs, 'missing'))).toEqual([])
  })
})
