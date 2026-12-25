/** The digest of an input that holds something hidden: known again with any key of the settings, and guessed by nobody without one. */
import { describe, expect, test } from 'bun:test'
import { inputDigest } from '../key.ts'
import { sameInput } from '../same-input.ts'

const key = (byte: number) => new Uint8Array(32).fill(byte)
const plain = inputDigest({ ssn: '078-05-1120' })
const other = inputDigest({ ssn: '078-05-1121' })
const now = sameInput({ current: 'b', keys: new Map([['a', key(1)], ['b', key(2)]]) })

describe('the digest of an input', () => {
  test('with something hidden is made with the current key, and without it stays plain', () => {
    expect(now.write(plain, false)).toBe(plain)
    const written = now.write(plain, true)
    expect(written).toMatch(/^hidden:[0-9a-f]{64}$/)
    expect(written).not.toContain(plain)
    expect(sameInput({ current: 'b', keys: new Map([['b', key(2)]]) }).write(plain, true)).toBe(written)
    expect(sameInput({ current: 'a', keys: new Map([['a', key(1)]]) }).write(plain, true)).not.toBe(written)
  })

  test('is known again, whether it was written with this key, with the one before, or plain', () => {
    const before = sameInput({ current: 'a', keys: new Map([['a', key(1)]]) })
    for (const written of [plain, now.write(plain, true), before.write(plain, true)]) {
      expect(now.is(written, plain)).toBe(true)
      expect(now.is(written, other)).toBe(false)
    }
    // a key that is not in the settings any more
    expect(before.is(now.write(plain, true), plain)).toBe(false)
  })

  test('without keys, as in tests, is plain', () => {
    expect(sameInput().write(plain, true)).toBe(plain)
    expect(sameInput().is(now.write(plain, true), plain)).toBe(false)
  })

  test('needs the current key', () => {
    expect(() => sameInput({ current: 'c', keys: new Map([['a', key(1)]]) })).toThrow('The current key of the Runtime is missing')
  })
})
