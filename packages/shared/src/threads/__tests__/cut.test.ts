import { describe, expect, it } from 'bun:test'
import { cutForPeople } from '../cut.ts'

describe('a text that is cut for people', () => {
  it('stays as it is when it fits', () => {
    expect(cutForPeople('', 10)).toBe('')
    expect(cutForPeople('All fits.', 9)).toBe('All fits.')
  })
  it('ends after a whole sentence where the sentences are most of it', () => {
    expect(cutForPeople('The basket keeps the higher count. Tests were added for both devices.', 50)).toBe('The basket keeps the higher count. …')
  })
  it('ends after a whole word where the first sentence is too long, or says too little', () => {
    expect(cutForPeople('The basket keeps the higher count of both devices', 30)).toBe('The basket keeps the higher …')
    expect(cutForPeople('Done. The basket keeps the higher count of both devices', 40)).toBe('Done. The basket keeps the higher …')
  })
  it('takes no point inside of a name or a number for the end of a sentence', () => {
    expect(cutForPeople('It changes src/basket/merge.ts and 1.5 seconds were saved', 40)).toBe('It changes src/basket/merge.ts and 1.5 …')
  })
  it('keeps a word that ends where the room ends', () => {
    expect(cutForPeople('abc defg hij', 10)).toBe('abc defg …')
  })
  it('cuts a text without a gap, and no sign in two', () => {
    expect(cutForPeople('x'.repeat(50), 20)).toBe(`${'x'.repeat(18)} …`)
    expect(cutForPeople('😀'.repeat(20), 9)).toBe('😀😀😀 …')
  })
  it('keeps the lines of a plan', () => {
    expect(cutForPeople('1. Change the merge\n2. Add tests for it\n3. Say it in the notes', 45)).toBe('1. Change the merge\n2. Add tests for it\n3. …')
  })
  it('never is longer than its room, and never counts what is missing', () => {
    const text = 'One sentence stands here. Another one follows it, with more words! Does a third one come? It does, and it is the longest of them all.'
    for (let max = 3; max <= text.length; max++) {
      const cut = cutForPeople(text, max)
      expect(cut.length).toBeLessThanOrEqual(max)
      expect(cut).not.toContain('more characters')
      if (max < text.length) expect(cut.endsWith(' …')).toBe(true)
    }
  })
})
