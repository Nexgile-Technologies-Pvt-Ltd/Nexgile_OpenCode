/** ART-08 (#241): the renderer's one artifact list follows the `artifacts:changed` push. */

import { describe, expect, it } from 'bun:test'
import type { ArtifactConfig } from '@nexgile/core/types'
import { applyArtifactChange } from '../artifacts'

function artifact(id: string, updatedAt: string, name = id): ArtifactConfig {
  return {
    id,
    type: 'doc',
    name,
    description: 'd.',
    icon: 'note',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt,
    currentVersion: 1,
    provenance: { sessionId: 's', turnId: 't', place: 'chat', createdBy: 'agent' },
    owner: { kind: 'user' },
    origin: 'local',
  }
}

describe('applyArtifactChange', () => {
  const list = [artifact('b', '2026-01-03'), artifact('a', '2026-01-02')]

  it('adds a created artifact at the top', () => {
    const next = applyArtifactChange(list, { id: 'c', version: 1, change: 'created', artifact: artifact('c', '2026-01-04') })
    expect(next.map(a => a.id)).toEqual(['c', 'b', 'a'])
  })

  it('replaces an updated one in place of the old record, newest change first', () => {
    const next = applyArtifactChange(list, { id: 'a', version: 2, change: 'updated', artifact: { ...artifact('a', '2026-01-05'), currentVersion: 2 } })
    expect(next.map(a => [a.id, a.currentVersion])).toEqual([['a', 2], ['b', 1]])
  })

  it('keeps the order for a rename that did not change the date', () => {
    const next = applyArtifactChange(list, { id: 'a', version: 1, change: 'renamed', artifact: artifact('a', '2026-01-02', 'New name') })
    expect(next.map(a => [a.id, a.name])).toEqual([['b', 'b'], ['a', 'New name']])
  })

  it('removes a deleted one, and never changes the list it was given', () => {
    const next = applyArtifactChange(list, { id: 'b', version: 1, change: 'deleted' })
    expect(next.map(a => a.id)).toEqual(['a'])
    expect(list.map(a => a.id)).toEqual(['b', 'a'])
  })
})
