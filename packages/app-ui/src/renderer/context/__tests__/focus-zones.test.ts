import { describe, expect, it } from 'bun:test'
import { zoneAfter } from '../FocusContext'

const all = () => true

describe('zoneAfter', () => {
  it('goes round the three zones in both directions', () => {
    expect(zoneAfter('sidebar', 1, all)).toBe('navigator')
    expect(zoneAfter('chat', 1, all)).toBe('sidebar')
    expect(zoneAfter('sidebar', -1, all)).toBe('chat')
    expect(zoneAfter(null, 1, all)).toBe('sidebar')
    expect(zoneAfter(null, -1, all)).toBe('chat')
  })

  it('passes by the list where the view has none (a chat of the history)', () => {
    const noList = (id: string) => id !== 'navigator'
    expect(zoneAfter('sidebar', 1, noList)).toBe('chat')
    expect(zoneAfter('chat', -1, noList)).toBe('sidebar')
    expect(zoneAfter('navigator', 1, noList)).toBe('chat')
  })

  it('stays where it is when nothing else is on screen, and nowhere when nothing is', () => {
    expect(zoneAfter('chat', 1, id => id === 'chat')).toBe('chat')
    expect(zoneAfter('chat', 1, () => false)).toBeNull()
  })
})
