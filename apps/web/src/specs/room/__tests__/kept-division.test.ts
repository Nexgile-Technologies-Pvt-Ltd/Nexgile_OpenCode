/** BIG-1: what was divided and is not deleted here yet, as the tab keeps it. */
import { describe, expect, test } from 'bun:test'
import type { ProjectCopy } from '@nexgile/platform-client'
import { forgetDivision, keepDivision, keptDivision, type Division } from '../kept-division'

const [HERE, THERE] = ['01a2c921-8f71-7377-89be-3bbdf1f4bcad', '01a2c921-8f71-7377-89be-3bbdf1f4bcae']
const store = () => {
  const held = new Map<string, string>()
  return { held, getItem: (key: string) => held.get(key) ?? null, setItem: (key: string, value: string) => void held.set(key, value), removeItem: (key: string) => void held.delete(key) }
}
const copy: ProjectCopy = {
  id: crypto.randomUUID(), sourceProjectId: HERE, projectId: THERE, parts: ['features', 'design'], done: ['features', 'design'], status: 'done', failedPart: null, error: null,
  counts: [{ part: 'features', copied: 3, skipped: 0 }], createdBy: null, createdAt: '2026-12-30T10:00:00.000Z', updatedAt: '2026-12-30T10:00:00.000Z',
}
const division: Division = { key: 'BAS', copy, ids: ['c', 'b', 'a'], withDesigns: true, of: 'features' }

describe('a divided project whose parts are not deleted here yet', () => {
  test('is as it was after a reload, for its own project and the notice it began at, until it is forgotten', () => {
    const s = store()
    keepDivision(HERE, division, s)
    expect(keptDivision(HERE, 'features', s)).toEqual(division)
    expect(keptDivision(THERE, 'features', s)).toBeNull()
    expect(keptDivision(HERE, 'designs', s)).toBeNull()
    keepDivision(HERE, { ...division, ids: ['a'] }, s)
    expect(keptDivision(HERE, 'features', s)?.ids).toEqual(['a'])
    forgetDivision(HERE, s)
    expect(keptDivision(HERE, 'features', s)).toBeNull()
    expect(s.held.size).toBe(0)
  })
  test('what is no division opens nothing', () => {
    for (const kept of ['', '{', 'null', '1', '[]', '{}', JSON.stringify({ ...division, ids: [] }), JSON.stringify({ ...division, ids: [1] }), JSON.stringify({ ...division, key: 1 }), JSON.stringify({ ...division, copy: { ...copy, status: 'x' } }), JSON.stringify({ ...division, copy: { ...copy, sourceProjectId: THERE } })]) {
      const s = store()
      s.setItem(`nexgile.specs.divided.${HERE}`, kept)
      expect([kept, keptDivision(HERE, 'features', s)]).toEqual([kept, null])
    }
  })
})
