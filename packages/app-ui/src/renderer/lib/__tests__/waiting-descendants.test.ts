import { expect, it } from 'bun:test'
import { waitingDescendants } from '../waiting-descendants'

it('finds waiting children and grandchildren, excluding unrelated sessions and stale requests', () => {
  const rows = [
    { id: 'parent', workspaceId: 'w' },
    { id: 'child', parentSessionId: 'parent', workspaceId: 'w' },
    { id: 'grandchild', parentSessionId: 'child', workspaceId: 'w' },
    { id: 'unrelated', workspaceId: 'w' },
    { id: 'other-workspace', parentSessionId: 'parent', workspaceId: 'other' },
    { id: 'archived', parentSessionId: 'parent', workspaceId: 'w', isArchived: true },
  ]
  const metas = new Map(rows.map(row => [row.id, row]))
  const pending = new Map(rows.map(row => [row.id, [{}]]))
  expect(waitingDescendants('parent', metas, pending).map(row => row.id)).toEqual(['child', 'grandchild'])
  pending.set('child', [])
  pending.delete('grandchild')
  expect(waitingDescendants('parent', metas, pending)).toEqual([])
  expect(waitingDescendants('missing', metas, pending)).toEqual([])
})

it('terminates for cycles and missing ancestors', () => {
  const rows = [
    { id: 'parent', workspaceId: 'w' },
    { id: 'a', parentSessionId: 'b', workspaceId: 'w' },
    { id: 'b', parentSessionId: 'a', workspaceId: 'w' },
    { id: 'c', parentSessionId: 'missing', workspaceId: 'w' },
  ]
  expect(waitingDescendants('parent', new Map(rows.map(row => [row.id, row])), new Map(rows.map(row => [row.id, [{}]])))).toEqual([])
})
