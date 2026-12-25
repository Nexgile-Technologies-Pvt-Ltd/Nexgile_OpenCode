import { describe, expect, test } from 'bun:test'
import { createSealer, SealError, SEALING_KEY_BYTES } from '../index.ts'

const key = (byte: number) => new Uint8Array(SEALING_KEY_BYTES).fill(byte)
const about = ['finance', 'case-1', 'card']

function codeOf(work: () => unknown): string {
  try {
    work()
  } catch (error) {
    if (error instanceof SealError) return error.code
    throw error
  }
  return 'opened'
}

describe('sealing', () => {
  const sealer = createSealer({ current: key(1) })

  test.each(['4111 1111 1111 1111', '', 'Zoë 🙂 日本', 'x'.repeat(100_000)])('gives a text back %#', (text) => {
    expect(sealer.open(sealer.seal(text, about), about)).toBe(text)
  })

  test('the bytes do not hold the text, and the same text gives other bytes each time', () => {
    const [a, b] = [sealer.seal('4111111111111111', about), sealer.seal('4111111111111111', about)]
    expect(Buffer.from(a.bytes).includes('4111')).toBe(false)
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(false)
    expect(a.keyId).toBe(b.keyId)
  })

  test('bytes that were changed, cut or moved to another row do not open', () => {
    const sealed = sealer.seal('4111111111111111', about)
    for (let i = 0; i < sealed.bytes.length; i++) {
      const bytes = Uint8Array.from(sealed.bytes)
      bytes[i]! ^= 1
      expect(codeOf(() => sealer.open({ ...sealed, bytes }, about))).toBe('not_readable')
    }
    for (const length of [0, 1, 20, sealed.bytes.length - 1]) expect(codeOf(() => sealer.open({ ...sealed, bytes: sealed.bytes.slice(0, length) }, about))).toBe('not_readable')
    for (const other of [['sales', 'case-1', 'card'], ['finance', 'case-2', 'card'], ['finance', 'case-1'], ['financ', 'ecase-1', 'card']]) {
      expect(codeOf(() => sealer.open(sealed, other))).toBe('not_readable')
    }
    expect(codeOf(() => sealer.open(sealed, about))).toBe('opened')
  })

  test('after a change of the key the old values still open, as long as the old key is there', () => {
    const old = sealer.seal('a value', about)
    const changed = createSealer({ current: key(2), older: [key(1)] })
    expect(changed.open(old, about)).toBe('a value')
    expect(changed.seal('a value', about).keyId).not.toBe(old.keyId)
    expect(codeOf(() => createSealer({ current: key(2) }).open(old, about))).toBe('key_missing')
    // the new value is known by the old digest too
    expect(changed.digests('a value', about)[1]).toBe(sealer.digests('a value', about)[0]!)
  })

  test('a digest is the same for the same value in the same place alone', () => {
    const [digest] = sealer.digests('123-45-6789', about)
    expect(sealer.digests('123-45-6789', about)).toEqual([digest!])
    expect(sealer.digests('123-45-6780', about)).not.toEqual([digest!])
    expect(sealer.digests('123-45-6789', ['finance', 'case-2', 'card'])).not.toEqual([digest!])
    // without the key nobody can try out all numbers
    expect(createSealer({ current: key(2) }).digests('123-45-6789', about)).not.toEqual([digest!])
  })

  test('a key of another length is refused, and the message does not show it', () => {
    expect(() => createSealer({ current: new Uint8Array(16).fill(7) })).toThrow('a sealing key has 32 bytes, not 16')
    expect(() => createSealer({ current: key(1), older: [new Uint8Array(0)] })).toThrow(TypeError)
  })
})
