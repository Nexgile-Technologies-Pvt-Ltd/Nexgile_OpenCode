import { describe, expect, test } from 'bun:test'
import { HeldVersion } from '../held-version'

describe('the version a change names', () => {
  test('is that of the page while nothing is open', () => {
    const version = new HeldVersion<string>()
    expect(version.of('10:00', false)).toBe('10:00')
    expect(version.of('10:05', false)).toBe('10:05')
  })

  test('stays the one a dialog was opened with, whatever the page reads meanwhile', () => {
    const version = new HeldVersion<string>()
    version.of('10:00', false)
    expect(version.of('10:00', true)).toBe('10:00')
    expect(version.of('10:05', true)).toBe('10:00')
    expect(version.of('10:05', false)).toBe('10:05')
  })

  test('a dialog that is open from the start holds the first one', () => {
    const version = new HeldVersion<number>()
    expect([version.of(1, true), version.of(2, true)]).toEqual([1, 1])
  })

  test('once the person was told, the next change is one of what they see now', () => {
    const version = new HeldVersion<string>()
    version.of('10:00', true)
    version.of('10:05', true)
    version.told('10:05')
    expect(version.of('10:05', true)).toBe('10:05')
    expect(version.of('10:09', true)).toBe('10:05')
  })
})
