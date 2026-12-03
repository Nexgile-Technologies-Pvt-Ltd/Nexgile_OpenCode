import { describe, expect, it } from 'bun:test'
import { hasConflictMarkers, merge3, merge3Chunks, type Merge3Chunk } from '../merge3'

const BASE = '# Plan\n\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n'

describe('merge3', () => {
  it('keeps both changes when they touch different paragraphs', () => {
    const mine = BASE.replace('First paragraph.', 'First paragraph, edited by the person.')
    const theirs = `${BASE}\n## Risks\n\nAdded by the agent.\n`
    const merged = merge3(BASE, mine, theirs)
    expect(merged.conflicts).toBe(0)
    expect(merged.text).toBe('# Plan\n\nFirst paragraph, edited by the person.\n\nSecond paragraph.\n\nThird paragraph.\n\n## Risks\n\nAdded by the agent.\n')
  })

  it('merges edits on neighbouring lines', () => {
    const base = 'a\nb\nc\n'
    expect(merge3(base, 'A\nb\nc\n', 'a\nB\nc\n')).toEqual({ text: 'A\nB\nc\n', conflicts: 0 })
  })

  it('takes one side when the other did not change, and the same change once', () => {
    expect(merge3(BASE, BASE, 'x').text).toBe('x')
    expect(merge3(BASE, 'y', BASE).text).toBe('y')
    const same = BASE.replace('Second', '2nd')
    expect(merge3(BASE, `${same}mine\n`, same.replace('Third', '3rd'))).toEqual({ text: same.replace('Third', '3rd') + 'mine\n', conflicts: 0 })
  })

  it('marks a paragraph both sides changed, keeping both texts', () => {
    const mine = BASE.replace('Second paragraph.', 'Second, the person’s words.')
    const theirs = BASE.replace('Second paragraph.', 'Second, the agent’s words.')
    const merged = merge3(BASE, mine, theirs, { mine: 'Your edits', theirs: 'Agent v4' })
    expect(merged.conflicts).toBe(1)
    expect(merged.text).toContain('<<<<<<< Your edits\nSecond, the person’s words.\n=======\nSecond, the agent’s words.\n>>>>>>> Agent v4\n')
    expect(merged.text).toContain('First paragraph.')
    expect(merged.text).toContain('Third paragraph.')
    expect(hasConflictMarkers(merged.text)).toBe(true)
    expect(hasConflictMarkers(BASE)).toBe(false)
  })

  it('marks two different insertions at one place, never dropping one', () => {
    const merged = merge3('a\n', 'a\nmine\n', 'a\ntheirs\n')
    expect(merged.conflicts).toBe(1)
    expect(merged.text).toContain('mine\n')
    expect(merged.text).toContain('theirs\n')
  })

  it('handles a last line without a newline', () => {
    const merged = merge3('a\nb', 'A\nb', 'a\nb!')
    expect(merged).toEqual({ text: 'A\nb!', conflicts: 0 })
    const conflict = merge3('a', 'x', 'y')
    expect(conflict.text).toBe('<<<<<<< Your edits\nx\n=======\ny\n>>>>>>> Agent version\n')
  })

  it('deletes on one side and edits elsewhere on the other', () => {
    const merged = merge3('1\n2\n3\n4\n', '1\n3\n4\n', '1\n2\n3\nfour\n')
    expect(merged).toEqual({ text: '1\n3\nfour\n', conflicts: 0 })
  })

  it('gives the same merge as chunks: merged text, and each conflict with both sides and the base it replaced (SPC-13)', () => {
    const mine = BASE.replace('Second paragraph.', 'Second, mine.').replace('First paragraph.', 'First, mine only.')
    const theirs = BASE.replace('Second paragraph.', 'Second, theirs.').replace('Third paragraph.', 'Third, theirs only.')
    const chunks = merge3Chunks(BASE, mine, theirs)
    expect(chunks).toEqual([
      { kind: 'merged', text: '# Plan\n\nFirst, mine only.\n\n' },
      { kind: 'conflict', mine: 'Second, mine.\n', theirs: 'Second, theirs.\n', base: 'Second paragraph.\n' },
      { kind: 'merged', text: '\nThird, theirs only.\n' },
    ])
    const take = (side: 'mine' | 'theirs') => chunks.map((c: Merge3Chunk) => (c.kind === 'merged' ? c.text : c[side])).join('')
    expect(take('theirs')).toBe('# Plan\n\nFirst, mine only.\n\nSecond, theirs.\n\nThird, theirs only.\n')
    expect(take('mine')).toBe('# Plan\n\nFirst, mine only.\n\nSecond, mine.\n\nThird, theirs only.\n')
    expect(merge3Chunks(BASE, BASE, BASE)).toEqual([{ kind: 'merged', text: BASE }])
    expect(merge3Chunks('', '', '')).toEqual([])
    expect(merge3Chunks('a', 'x', 'y')).toEqual([{ kind: 'conflict', mine: 'x', theirs: 'y', base: 'a' }])
  })
})
