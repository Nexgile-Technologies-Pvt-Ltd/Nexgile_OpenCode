import { describe, expect, it } from 'bun:test'
import { isDrawn, zoneAfter } from '../FocusContext'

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

describe('isDrawn', () => {
  it('is false for a zone without an element: the sidebar of a phone, which took Tab and led nowhere', () => {
    expect(isDrawn(null)).toBe(false)
    expect(isDrawn(undefined)).toBe(false)
  })

  it('is false in a part of the shell that is folded away, and else true', () => {
    const inside = (part: string | null) => ({ closest: ((selector: string) => selector === part ? {} : null) as Element['closest'] })
    expect(isDrawn(inside('[inert]'))).toBe(false)
    expect(isDrawn(inside(null))).toBe(true)
  })
})
