/**
 * ART-37 (#270): retention removes an old artifact only when nothing links it: no live chat card,
 * thread report, project Library, owner chat or thread, and not pinned.
 */

import { describe, expect, it } from 'bun:test'
import type { ArtifactConfig } from '@nexgile/core/types'
import { artifactProjectId, artifactRetentionHold, artifactsPastRetention, type ArtifactRetentionLinks } from '../retention'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.parse('2026-11-19T12:00:00Z')
const daysAgo = (n: number) => new Date(NOW - n * DAY).toISOString()

function artifact(id: string, patch: Partial<ArtifactConfig> = {}): ArtifactConfig {
  return {
    id,
    type: 'doc',
    name: id,
    description: 'A test artifact.',
    icon: 'file',
    createdAt: daysAgo(40),
    updatedAt: daysAgo(40),
    currentVersion: 1,
    provenance: { place: 'chat', sessionId: 'gone-chat', turnId: 't1', createdBy: 'agent' },
    owner: { kind: 'session', sessionId: 'gone-chat' },
    origin: 'local',
    ...patch,
  }
}

const links = (alive: { sessions?: string[]; threads?: string[]; projects?: string[] } = {}): ArtifactRetentionLinks => ({
  sessionExists: (id) => (alive.sessions ?? []).includes(id),
  threadExists: (id) => (alive.threads ?? []).includes(id),
  projectExists: (id) => (alive.projects ?? []).includes(id),
})

describe('artifactRetentionHold', () => {
  it('keeps everything without a limit, and anything changed within it', () => {
    expect(artifactRetentionHold(artifact('a'), null, NOW, links())).toEqual({ kind: 'recent' })
    expect(artifactRetentionHold(artifact('a', { updatedAt: daysAgo(20) }), 30, NOW, links())).toEqual({ kind: 'recent' })
    // Exactly at the limit is still within it
    expect(artifactRetentionHold(artifact('a', { updatedAt: daysAgo(30) }), 30, NOW, links())).toEqual({ kind: 'recent' })
    // An unreadable date never counts as old
    expect(artifactRetentionHold(artifact('a', { updatedAt: 'whenever' }), 30, NOW, links())).toEqual({ kind: 'recent' })
  })

  it('removes an unlinked 40-day-old artifact under a 30-day limit', () => {
    expect(artifactRetentionHold(artifact('a'), 30, NOW, links())).toBeNull()
  })

  it('keeps a pinned one', () => {
    expect(artifactRetentionHold(artifact('a', { pinned: true }), 30, NOW, links())).toEqual({ kind: 'pinned' })
  })

  it('keeps one a chat card shows while that chat exists', () => {
    const carded = artifact('a', { references: { 'chat:s1:m1': 1 } })
    expect(artifactRetentionHold(carded, 30, NOW, links({ sessions: ['s1'] }))).toEqual({ kind: 'chat_card', referrer: 'chat:s1:m1' })
    expect(artifactRetentionHold(carded, 30, NOW, links())).toBeNull()
  })

  it('keeps one a thread report names while that thread exists', () => {
    const reported = artifact('a', { references: { 'thread-report:t1:abc': 2 } })
    expect(artifactRetentionHold(reported, 30, NOW, links({ threads: ['t1'] }))).toEqual({ kind: 'thread_report', referrer: 'thread-report:t1:abc' })
    expect(artifactRetentionHold(reported, 30, NOW, links())).toBeNull()
  })

  it('keeps one any other referrer holds (a kind it does not know never loses work)', () => {
    expect(artifactRetentionHold(artifact('a', { references: { 'automation-run:r1': 1 } }), 30, NOW, links())).toEqual({ kind: 'reference', referrer: 'automation-run:r1' })
  })

  it("keeps one in a project's Library while the project exists", () => {
    const made = artifact('a', { provenance: { place: 'chat', projectId: 'p1', sessionId: 'x', turnId: 't1', createdBy: 'agent' } })
    expect(artifactRetentionHold(made, 30, NOW, links({ projects: ['p1'] }))).toEqual({ kind: 'library', projectId: 'p1' })
    expect(artifactRetentionHold(made, 30, NOW, links())).toBeNull()
    // A thread's artifact belongs to the thread's project
    const threads = artifact('b', { owner: { kind: 'thread', projectId: 'p2', threadId: 't9', sessionId: 'x' } })
    expect(artifactProjectId(threads)).toBe('p2')
    expect(artifactRetentionHold(threads, 30, NOW, links({ projects: ['p2'] }))).toEqual({ kind: 'library', projectId: 'p2' })
  })

  it('keeps one whose owning chat or thread still exists', () => {
    expect(artifactRetentionHold(artifact('a', { owner: { kind: 'session', sessionId: 's2' } }), 30, NOW, links({ sessions: ['s2'] }))).toEqual({ kind: 'owner' })
    expect(artifactRetentionHold(artifact('b', { owner: { kind: 'thread', projectId: 'gone', threadId: 't2', sessionId: 'x' } }), 30, NOW, links({ threads: ['t2'] }))).toEqual({ kind: 'owner' })
    expect(artifactRetentionHold(artifact('c', { owner: { kind: 'user' } }), 30, NOW, links({ sessions: ['gone-chat'] }))).toBeNull()
  })
})

describe('artifactsPastRetention', () => {
  it('removes only the old, unlinked ones', () => {
    const configs = [
      artifact('old-unlinked'),
      artifact('old-linked', { references: { 'chat:s1:m1': 1 } }),
      artifact('new', { updatedAt: daysAgo(2) }),
      artifact('old-pinned', { pinned: true }),
    ]
    expect(artifactsPastRetention(configs, 30, NOW, links({ sessions: ['s1'] })).map((c) => c.id)).toEqual(['old-unlinked'])
    expect(artifactsPastRetention(configs, null, NOW, links())).toEqual([])
  })
})
