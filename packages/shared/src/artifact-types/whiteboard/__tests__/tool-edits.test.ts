import { describe, expect, it } from 'bun:test'
import { contrastRatio } from '../../../artifacts/design-tokens.ts'
import {
  applyWhiteboardToolEdits,
  isWhiteboardPath,
  overlappingNodes,
  parseWhiteboardContent,
  WHITEBOARD_COLORS,
  WHITEBOARD_PALETTES,
  type WhiteboardContent,
} from '../index.ts'

function board(): WhiteboardContent {
  const r = parseWhiteboardContent({
    nodes: [
      { id: 'f1', kind: 'frame', text: 'Went well' },
      { id: 's1', kind: 'sticky', frame: 'f1', text: 'Feature flags' },
      { id: 's2', kind: 'sticky', frame: 'f1', text: 'Pairing' },
      { id: 'a', kind: 'shape', text: 'Plan' },
      { id: 'b', kind: 'shape', text: 'Ship' },
    ],
    edges: [{ id: 'e1', from: 'a', to: 'b' }],
  })
  if (!r.ok) throw new Error(r.error)
  return r.content
}

const ok = (result: ReturnType<typeof applyWhiteboardToolEdits>): WhiteboardContent => {
  if (!result || !result.ok) throw new Error(result ? result.error : 'not a board edit')
  return result.content
}

describe('whiteboard tool edits', () => {
  it('tells board paths from quoted text', () => {
    expect(isWhiteboardPath('nodes.s1.text')).toBe(true)
    expect(isWhiteboardPath('edges.e1')).toBe(true)
    expect(isWhiteboardPath(' layout ')).toBe(true)
    expect(isWhiteboardPath('"nodes": [')).toBe(false)
    expect(applyWhiteboardToolEdits(board(), [{ old: '"Plan"', new: '"Design"' }])).toBeNull()
  })

  it('sets a field: text as written, other values as JSON', () => {
    const next = ok(applyWhiteboardToolEdits(board(), [
      { old: 'nodes.s1.text', new: '42 flags, all green' },
      { old: 'nodes.s1.color', new: 'green' },
      { old: 'edges.e1.label', new: 'then' },
    ]))
    const s1 = next.nodes.find((n) => n.id === 's1')!
    expect([s1.text, s1.color]).toEqual(['42 flags, all green', 'green'])
    expect(next.edges[0]!.label).toBe('then')
    // Only what was named changed
    expect(next.nodes.find((n) => n.id === 's2')).toEqual(board().nodes.find((n) => n.id === 's2'))
  })

  it('adds a node without a place where it overlaps nothing, inside its frame', () => {
    const before = board()
    const next = ok(applyWhiteboardToolEdits(before, [
      { old: 'nodes.s3', new: JSON.stringify({ kind: 'sticky', frame: 'f1', text: 'Short standups' }) },
      { old: 'nodes.c', new: JSON.stringify({ kind: 'shape', text: 'Announce' }) },
      { old: 'edges.e2', new: JSON.stringify({ from: 'b', to: 'c', label: 'after' }) },
    ]))
    expect(overlappingNodes(next)).toEqual([])
    const s3 = next.nodes.find((n) => n.id === 's3')!
    const f1 = next.nodes.find((n) => n.id === 'f1')!
    expect(s3.x >= f1.x && s3.y >= f1.y && s3.x + s3.w <= f1.x + f1.w && s3.y + s3.h <= f1.y + f1.h).toBe(true)
    expect(next.edges.map((e) => e.id)).toEqual(['e1', 'e2'])
  })

  it('replaces a node keeping its place and edges; removes a node with its edges', () => {
    const before = board()
    const a = before.nodes.find((n) => n.id === 'a')!
    const replaced = ok(applyWhiteboardToolEdits(before, [{ old: 'nodes.a', new: JSON.stringify({ kind: 'shape', text: 'Plan v2', shape: 'diamond' }) }]))
    expect(replaced.nodes.find((n) => n.id === 'a')).toMatchObject({ x: a.x, y: a.y, text: 'Plan v2', shape: 'diamond' })
    expect(replaced.edges).toHaveLength(1)
    const removed = ok(applyWhiteboardToolEdits(before, [{ old: 'nodes.b', new: '' }]))
    expect(removed.nodes.some((n) => n.id === 'b')).toBe(false)
    expect(removed.edges).toEqual([])
  })

  it('lays the board out again on "layout"', () => {
    const next = ok(applyWhiteboardToolEdits(board(), [{ old: 'layout', new: 'TB' }]))
    expect(overlappingNodes(next)).toEqual([])
    const y = (id: string) => next.nodes.find((n) => n.id === id)!.y
    expect(y('a')).toBeLessThan(y('b'))
  })

  it('refuses a mix, a missing id, a bad layout, an id change and an edge to nowhere', () => {
    const errorOf = (edits: { old: string; new: string }[]) => {
      const r = applyWhiteboardToolEdits(board(), edits)
      return r && !r.ok ? r.error : ''
    }
    expect(errorOf([{ old: 'nodes.a.text', new: 'x' }, { old: '"Ship"', new: '"Go"' }])).toContain('mix of board edits')
    expect(errorOf([{ old: 'nodes.zz.text', new: 'x' }])).toContain('no node "zz"')
    expect(errorOf([{ old: 'nodes.zz', new: '' }])).toContain('no node "zz"')
    expect(errorOf([{ old: 'layout', new: 'diagonal' }])).toContain('"LR"')
    expect(errorOf([{ old: 'nodes.a.id', new: 'b' }])).toContain('cannot change')
    expect(errorOf([{ old: 'edges.e9', new: JSON.stringify({ from: 'a', to: 'nowhere' }) }])).toContain('not a node')
    expect(errorOf([{ old: 'nodes.a', new: '[1]' }])).toContain('JSON object')
  })
})

describe('whiteboard palette (ART-12 tokens)', () => {
  it('the ink reads on every sticky, frame and shape in light and dark', () => {
    for (const theme of ['light', 'dark'] as const) {
      const p = WHITEBOARD_PALETTES[theme]
      for (const c of WHITEBOARD_COLORS) expect(contrastRatio(p.text, p.sticky[c]), `${theme} ${c}`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(p.text, p.frameFill)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(p.text, p.background)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(p.line, p.background)).toBeGreaterThanOrEqual(3)
    }
    // Stickies are told apart
    expect(new Set(Object.values(WHITEBOARD_PALETTES.light.sticky)).size).toBe(WHITEBOARD_COLORS.length)
  })
})
