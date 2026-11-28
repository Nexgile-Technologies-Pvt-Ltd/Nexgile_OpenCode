import { describe, expect, it } from 'bun:test'
import type { ArtifactVersion } from '@nexgile/core/types'
import { comparePairFor, historyRows } from '../artifact-history-model'

const v = (n: number, extra: Partial<ArtifactVersion> = {}): ArtifactVersion => ({
  n, createdAt: `2026-11-19T10:0${n}:00Z`, author: 'agent', digest: `d${n}`, sizeBytes: 10, ...extra,
})

describe('version history rows (ART-38)', () => {
  it('lists newest first and marks the latest', () => {
    const rows = historyRows([v(1), v(3), v(2, { author: 'user' })], 3)
    expect(rows.map(r => [r.version.n, r.isLatest, r.version.author])).toEqual([[3, true, 'agent'], [2, false, 'user'], [1, false, 'agent']])
  })
})

describe('compare pair (ART-38)', () => {
  const versions = [v(1), v(2), v(3), v(4)]
  it('compares an older version with the latest', () => {
    expect(comparePairFor(1, versions, 4)).toEqual({ from: 1, to: 4 })
  })
  it('compares the latest with the version before it', () => {
    expect(comparePairFor(4, versions, 4)).toEqual({ from: 3, to: 4 })
  })
  it('skips versions that cannot be read', () => {
    expect(comparePairFor(4, [v(1), v(2), v(3, { unreadable: true }), v(4)], 4)).toEqual({ from: 2, to: 4 })
    expect(comparePairFor(3, [v(1), v(3, { unreadable: true }), v(4)], 4)).toBeNull()
  })
  it('needs two readable versions', () => {
    expect(comparePairFor(1, [v(1)], 1)).toBeNull()
  })
})
