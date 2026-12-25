import { describe, expect, test } from 'bun:test'
import { CannotDecrypt, type RuntimeKeys } from '../../record/index.ts'
import { createSealer } from '../seal.ts'

const bytes = (byte: number) => new Uint8Array(32).fill(byte)
const keys = (...list: Array<[name: string, byte: number]>): RuntimeKeys => ({ current: list[0]![0], keys: new Map(list.map(([name, byte]) => [name, bytes(byte)])) })
const about = ['finance', 'case-1', 'card']

const opens = (work: () => unknown): boolean => {
  try {
    work()
    return true
  } catch (error) {
    if (error instanceof CannotDecrypt) return false
    throw error
  }
}

describe('sealed values', () => {
  const sealer = createSealer(keys(['a', 1]))

  test.each(['4111 1111 1111 1111', '', 'Zoë 🙂 日本', 'x'.repeat(100_000)])('come back as they were %#', (text) => {
    expect(sealer.open(sealer.seal(text, about), about)).toBe(text)
  })

  test('do not show themselves, and are other bytes each time', () => {
    const [a, b] = [sealer.seal('4111111111111111', about), sealer.seal('4111111111111111', about)]
    expect(Buffer.from(a.bytes).includes('4111')).toBe(false)
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(false)
  })

  test('do not open when they were changed, cut or moved to another row', () => {
    const sealed = sealer.seal('4111111111111111', about)
    for (let i = 0; i < sealed.bytes.length; i++) {
      const changed = Uint8Array.from(sealed.bytes)
      changed[i]! ^= 1
      expect(opens(() => sealer.open({ ...sealed, bytes: changed }, about))).toBe(false)
    }
    for (const length of [0, 1, 20, sealed.bytes.length - 1]) expect(opens(() => sealer.open({ ...sealed, bytes: sealed.bytes.slice(0, length) }, about))).toBe(false)
    for (const other of [['sales', 'case-1', 'card'], ['finance', 'case-2', 'card'], ['finance', 'case-1'], ['financ', 'ecase-1', 'card']]) {
      expect(opens(() => sealer.open(sealed, other))).toBe(false)
    }
    expect(opens(() => sealer.open(sealed, about))).toBe(true)
  })

  test('open after a change of the key, as long as the settings keep the old one', () => {
    const old = sealer.seal('a value', about)
    const changed = createSealer(keys(['b', 2], ['a', 1]))
    expect(changed.open(old, about)).toBe('a value')
    expect(changed.seal('a value', about).keyId).toBe('b')
    expect(opens(() => createSealer(keys(['b', 2])).open(old, about))).toBe(false)
    // the same value is known by the old digest too
    expect(changed.digests('a value', about)[1]).toBe(sealer.digests('a value', about)[0]!)
  })

  test('have a digest that is the same for the same value in the same place alone', () => {
    const [digest] = sealer.digests('125-17-7153', about)
    expect(sealer.digests('125-17-7153', about)).toEqual([digest!])
    expect(sealer.digests('125-17-7154', about)).not.toEqual([digest!])
    expect(sealer.digests('125-17-7153', ['finance', 'case-2', 'card'])).not.toEqual([digest!])
    // without the key nobody can try out all numbers
    expect(createSealer(keys(['a', 2])).digests('125-17-7153', about)).not.toEqual([digest!])
  })

  test('need the current key', () => {
    expect(() => createSealer({ current: 'b', keys: new Map([['a', bytes(1)]]) })).toThrow(TypeError)
  })
})
