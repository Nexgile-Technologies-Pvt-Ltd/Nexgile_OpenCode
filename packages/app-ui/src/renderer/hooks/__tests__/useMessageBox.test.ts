import { describe, expect, it } from 'bun:test'
import { withCapital } from '../useMessageBox'

describe('withCapital (Settings > Input > Auto capitalisation)', () => {
  it('makes only the first letter a capital, and leaves a command, a mention and ß as typed', () => {
    expect(withCapital('état of the train')).toBe('État of the train')
    expect(withCapital('/goal all tests pass')).toBe('/goal all tests pass')
    expect(withCapital('@orca look')).toBe('@orca look')
    expect(withCapital('ß')).toBe('ß')
    expect(withCapital('')).toBe('')
  })
})
