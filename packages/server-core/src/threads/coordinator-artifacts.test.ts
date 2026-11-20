import { describe, expect, it } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createArtifact, updateArtifact } from '@nexgile/shared/artifacts/store'
import { coordinatorTurnArtifacts } from './coordinator-artifacts'

const at = (iso: string) => ({ now: () => iso })
const provenance = (sessionId: string) => ({ sessionId, turnId: 't', place: 'project-chat' as const, projectId: 'p1', createdBy: 'agent' as const })

describe('coordinatorTurnArtifacts', () => {
  it("lists what the coordinator's session wrote in the turn, at its last version, newest first", async () => {
    const root = mkdtempSync(join(tmpdir(), 'coord-artifacts-'))
    const before = await createArtifact(root, { type: 'doc', name: 'Old launch plan', icon: 'rocket', description: 'Before the turn.', content: '# Old', provenance: provenance('coord'), owner: { kind: 'coordinator' as const, projectId: 'p1', sessionId: 'coord' } }, at('2026-11-20T10:00:00.000Z'))
    const made = await createArtifact(root, { type: 'doc', name: 'Launch checklist', icon: 'rocket', description: 'Made in the turn.', content: '# A', provenance: provenance('coord'), owner: { kind: 'coordinator' as const, projectId: 'p1', sessionId: 'coord' } }, at('2026-11-20T10:05:00.000Z'))
    await updateArtifact(root, made.config.id, { base: 1, content: '# A2', author: 'agent', sessionId: 'coord' }, at('2026-11-20T10:06:00.000Z'))
    // Changed in the turn by the coordinator: listed at that version
    await updateArtifact(root, before.config.id, { base: 1, content: '# Old 2', author: 'agent', sessionId: 'coord' }, at('2026-11-20T10:07:00.000Z'))
    // Written by a thread meanwhile: not the coordinator's
    await createArtifact(root, { type: 'doc', name: 'Thread sales page', icon: 'chart', description: 'A thread made it.', content: '# T', provenance: { ...provenance('thread-s'), place: 'thread', threadId: 'th' }, owner: { kind: 'thread' as const, projectId: 'p1', threadId: 'th', sessionId: 'thread-s' } }, at('2026-11-20T10:05:30.000Z'))

    const listed = await coordinatorTurnArtifacts(root, 'coord', '2026-11-20T10:04:00.000Z')
    expect(listed).toEqual([
      { id: before.config.id, version: 2, name: 'Old launch plan', type: 'doc' },
      { id: made.config.id, version: 2, name: 'Launch checklist', type: 'doc' },
    ])
    expect(await coordinatorTurnArtifacts(root, 'coord', '2026-11-20T10:30:00.000Z')).toEqual([])
    expect(await coordinatorTurnArtifacts(join(root, 'missing'), 'coord', '2026-11-20T10:00:00.000Z')).toEqual([])
  })
})
