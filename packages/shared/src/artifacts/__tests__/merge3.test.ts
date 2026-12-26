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

  it('marks it in a Markdown document with lines of their own, which change nothing beside them', () => {
    const mine = BASE.replace('Second paragraph.', 'Second, mine.').replace('Third paragraph.', 'Third, mine.')
    const theirs = BASE.replace('Second paragraph.', 'Second, theirs.').replace('Third paragraph.\n', 'Third, theirs.')
    const merged = merge3(BASE, mine, theirs, { mine: 'Your edits', theirs: 'Version 4', markdown: true })
    expect(merged.conflicts).toBe(2)
    const marked = (n: string) => `**▼ Your edits**\n\n${n}, mine.\n\n**▼ Version 4**\n\n${n}, theirs.\n\n**▲ Your edits / Version 4**\n`
    expect(merged.text).toBe(`# Plan\n\nFirst paragraph.\n\n${marked('Second')}\n${marked('Third')}`)
    // Every line that both wrote is still a paragraph: no underlined heading, no quote
    expect(merged.text).not.toMatch(/^(={3,}|-{3,}|[<>]{2,}.*)$/m)
  })

  it('writes no text without a conflict into the marks', () => {
    const merged = merge3('a\nb\nc\n', 'mine\nb\nc\n', 'theirs\nb\nC\n', { mine: 'Your edits', theirs: 'Version 2', markdown: true })
    expect(merged.text).toBe('**▼ Your edits**\n\nmine\n\n**▼ Version 2**\n\ntheirs\n\n**▲ Your edits / Version 2**\n\nb\nC\n')
  })

  it('keeps a marker apart from a list or a paragraph that the conflict follows directly', () => {
    const merged = merge3('- a\n- b\n', '- a\n- mine\n', '- a\n- theirs\n', { mine: 'Your edits', theirs: 'Version 2', markdown: true })
    expect(merged.text).toBe('- a\n\n**▼ Your edits**\n\n- mine\n\n**▼ Version 2**\n\n- theirs\n\n**▲ Your edits / Version 2**\n')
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

  it('finds one marker that was left behind, and no underlined heading or quotation', () => {
    expect(hasConflictMarkers('Two minutes.\n>>>>>>> theirs\n')).toBe(true)
    expect(hasConflictMarkers('<<<<<<< mine\nTwo minutes.\n')).toBe(true)
    expect(hasConflictMarkers('Terms\n=======\n\n>>> a quotation in a quotation\n')).toBe(false)
  })

  it('marks two different insertions at one place, never dropping one', () => {
    const merged = merge3('a\n', 'a\nmine\n', 'a\ntheirs\n')
    expect(merged.conflicts).toBe(1)
    expect(merged.text).toContain('mine\n')
    expect(merged.text).toContain('theirs\n')
  })

  it('knows one place whichever blank line the comparison took for the new one', () => {
    const base = '# Design\n\n## Overview\n\n## Data Models\n\n## Errors\n\n## Tests\n'
    const mine = base.replace('## Overview\n', '## Overview\n\nA line.\n').replace('## Data Models\n', '## Data Models\n\nA file on disk.\n')
    const theirs = base.replace('## Data Models\n', '## Data Models\n\nA table.\n').replace('## Tests\n', '## Tests\n\nUnit tests.\n')
    const conflict = { kind: 'conflict' as const, mine: 'A file on disk.\n\n', theirs: 'A table.\n\n', base: '' }
    // written with the blank line before the paragraph on one side and after it on the other
    const before = 'One.\n\nTwo.\n\nThree.\n'
    for (const [m, t] of [['One.\n\nMine.\n\nTwo.\n\nThree.\n', 'One.\n\nTheirs.\n\nTwo.\n\nThree, too.\n'], ['One!\n\nMine.\n\nTwo.\n\nThree.\n', 'One.\n\nTheirs.\n\nTwo.\n\nThree.\n']] as const) {
      expect(merge3Chunks(before, m, t).filter((c) => c.kind === 'conflict')).toEqual([{ kind: 'conflict', mine: 'Mine.\n\n', theirs: 'Theirs.\n\n', base: '' }])
    }
    expect(merge3Chunks(base, mine, theirs).filter((c) => c.kind === 'conflict')).toEqual([conflict])
  })

  it('takes a paragraph both sides added, or removed, at one place once', () => {
    const base = '# A\n\nOne.\n\nTwo.\n\nThree.\n'
    expect(merge3(base, '# A\n\nNew.\n\nOne.\n\nTwo.\n\nThree.\n', '# B\n\nNew.\n\nOne.\n\nTwo.\n\nThree.\n')).toEqual({ text: '# B\n\nNew.\n\nOne.\n\nTwo.\n\nThree.\n', conflicts: 0 })
    expect(merge3(base, '# A\n\nOne.\n\nThree.\n', '# B\n\nOne.\n\nThree.\n')).toEqual({ text: '# B\n\nOne.\n\nThree.\n', conflicts: 0 })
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

  describe('long files (DSI-1)', () => {
    /** An API contract of `routes` paths, about eight lines each; many lines occur in every route. */
    const contract = (routes: number, change: (i: number) => string = () => 'OK') =>
      Array.from({ length: routes }, (_, i) => `  /things/${i}:\n    get:\n      operationId: getThing${i}\n      responses:\n        '200':\n          description: ${change(i)}\n          content: {}\n\n`).join('')

    it('merges changes at both ends of a file of 60,000 lines, in little time and memory', () => {
      const base = contract(7_500)
      const mine = contract(7_500, (i) => (i === 3 || i === 7_400 ? 'Mine' : 'OK'))
      const theirs = contract(7_500, (i) => (i === 90 || i === 7_300 ? 'Theirs' : 'OK'))
      const started = performance.now()
      const merged = merge3(base, mine, theirs)
      expect(performance.now() - started).toBeLessThan(3_000)
      expect(merged).toEqual({ text: contract(7_500, (i) => (i === 3 || i === 7_400 ? 'Mine' : i === 90 || i === 7_300 ? 'Theirs' : 'OK')), conflicts: 0 })
    })

    it('finds the one conflict among far apart changes, and keeps added and removed routes', () => {
      const base = contract(6_000)
      const mine = `${contract(6_000, (i) => (i === 10 || i === 5_000 ? 'Mine' : 'OK'))}  /mine: {}\n`
      const theirs = `  /theirs: {}\n${contract(6_000, (i) => (i === 5_000 ? 'Theirs' : 'OK')).replace(/ {2}\/things\/2000:\n(?: {4}.*\n)+\n/, '')}`
      const chunks = merge3Chunks(base, mine, theirs)
      expect(chunks.filter((c) => c.kind === 'conflict')).toEqual([{ kind: 'conflict', mine: '          description: Mine\n', theirs: '          description: Theirs\n', base: '          description: OK\n' }])
      const text = chunks.map((c) => (c.kind === 'merged' ? c.text : c.theirs)).join('')
      expect(text.startsWith('  /theirs: {}\n')).toBe(true)
      expect(text.endsWith('  /mine: {}\n')).toBe(true)
      expect(text).not.toContain('/things/2000:')
      expect(text.match(/description: Mine/g)).toHaveLength(1)
    })

    it('loses no line of files with no line in common, or of one repeated line', () => {
      const lines = (word: string, n: number) => Array.from({ length: n }, (_, i) => `${word}${i}\n`).join('')
      const base = lines('base', 20_000)
      expect(merge3Chunks(base, lines('mine', 20_000), lines('theirs', 20_000))).toEqual([{ kind: 'conflict', mine: lines('mine', 20_000), theirs: lines('theirs', 20_000), base }])
      const blank = '\n'.repeat(300_000)
      expect(merge3(blank, `a\n${blank}`, `${blank}b\n`)).toEqual({ text: `a\n${blank}b\n`, conflicts: 0 })
    })
  })
})
