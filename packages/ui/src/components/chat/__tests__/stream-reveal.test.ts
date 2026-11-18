import { describe, expect, it } from 'bun:test'
import { revealMore, streamRevealTickMs } from '../turn/stream-reveal'

describe('revealMore', () => {
  it('shows a few more words per beat, never cutting one in half', () => {
    const target = 'one two three four five six seven eight nine ten'
    const next = revealMore(target, '')
    expect(next).toBe('one two')
    expect(revealMore(target, next)).toBe('one two three four')
  })

  it('catches up with a long backlog within a handful of beats', () => {
    const target = Array.from({ length: 200 }, (_, i) => `w${i}`).join(' ')
    let shown = ''
    let beats = 0
    while (shown !== target && beats < 50) {
      shown = revealMore(target, shown)
      beats++
    }
    expect(shown).toBe(target)
    expect(beats).toBeLessThan(30)
  })

  it('reads a slow stream word by word', () => {
    expect(revealMore('Hello there', 'Hello')).toBe('Hello there')
    expect(revealMore('Hello', '')).toBe('Hello')
  })

  it('stays put once everything is shown, and shows trailing whitespace', () => {
    expect(revealMore('done', 'done')).toBe('done')
    expect(revealMore('done\n\n', 'done')).toBe('done\n\n')
  })

  it('shows a rewritten text as it is', () => {
    expect(revealMore('A new beginning', 'An old')).toBe('A new beginning')
  })
})

describe('streamRevealTickMs', () => {
  it('beats every 100ms, slower for very long answers', () => {
    expect(streamRevealTickMs(500)).toBe(100)
    expect(streamRevealTickMs(50_000)).toBe(250)
  })
})
