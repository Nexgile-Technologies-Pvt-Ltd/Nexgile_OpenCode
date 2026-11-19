import { describe, expect, it } from 'bun:test'
import { turnArtifactCards } from '../turn-utils'
import type { ActivityItem } from '../TurnCard'

let seq = 0
function tool(toolName: string, extra: Partial<ActivityItem> = {}): ActivityItem {
  seq++
  return { id: `a${seq}`, type: 'tool', status: 'completed', toolName, timestamp: seq, ...extra }
}

describe('turnArtifactCards (ART-21)', () => {
  it('one card per artifact the turn wrote, at the last version, in call order', () => {
    const cards = turnArtifactCards([
      tool('mcp__session__create_artifact', { artifact: { id: 'plan', version: 1, action: 'created', type: 'doc', name: 'Launch plan' } }),
      tool('Read'),
      tool('mcp__session__create_artifact', { artifact: { id: 'deck', version: 1, action: 'created', type: 'slides', name: 'Deck' } }),
      tool('mcp__session__update_artifact', { artifact: { id: 'plan', version: 2, action: 'updated' } }),
    ])
    expect(cards).toEqual([
      { kind: 'ref', key: cards[0]!.key, id: 'plan', version: 2, action: 'created', type: 'doc', name: 'Launch plan' },
      { kind: 'ref', key: cards[1]!.key, id: 'deck', version: 1, action: 'created', type: 'slides', name: 'Deck' },
    ])
  })

  it('an update in its own turn is a "Version N" card', () => {
    const [card] = turnArtifactCards([tool('update_artifact', { artifact: { id: 'plan', version: 3, action: 'updated', type: 'doc', name: 'Plan' } })])
    expect(card).toMatchObject({ kind: 'ref', action: 'updated', version: 3 })
  })

  it('a running write shows a writing card with the name from its input; a guide-only call and failures show nothing', () => {
    const cards = turnArtifactCards([
      tool('mcp__session__create_artifact', { status: 'running', toolInput: { type: 'doc', name: 'Risks', content: '# Risks' } }),
      tool('mcp__session__create_artifact', { status: 'running', toolInput: { type: 'slides' } }),
      tool('mcp__session__create_artifact', { status: 'error', error: 'bad', toolInput: { type: 'doc', name: 'X', content: 'x' } }),
      tool('mcp__session__read_artifact', { status: 'running', toolInput: { id: 'plan' } }),
    ])
    expect(cards).toEqual([{ kind: 'writing', key: cards[0]!.key, type: 'doc', name: 'Risks' }])
  })

  it('a delete leaves the card (it reads Deleted from the store)', () => {
    const cards = turnArtifactCards([
      tool('create_artifact', { artifact: { id: 'x', version: 1, action: 'created', name: 'X' } }),
      tool('delete_artifact', { artifact: { id: 'x', version: 0, action: 'deleted' } }),
    ])
    expect(cards.map(c => c.kind === 'ref' && c.id)).toEqual(['x'])
  })
})
