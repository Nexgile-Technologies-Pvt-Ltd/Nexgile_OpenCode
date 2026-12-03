import { describe, expect, it } from 'bun:test'
import { createHash, randomBytes } from 'node:crypto'
import { createSha256 } from '../sha256'

const reference = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

describe('createSha256', () => {
  it('answers the FIPS 180-4 examples', () => {
    expect(createSha256().hex()).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(createSha256().update(new TextEncoder().encode('abc')).hex()).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    expect(createSha256().update(new TextEncoder().encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).hex())
      .toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
  })

  it('matches node:crypto for every length up to 300 bytes, in one update and byte by byte', () => {
    const bytes = randomBytes(300)
    for (let n = 0; n <= 300; n++) {
      const message = bytes.subarray(0, n)
      expect(createSha256().update(message).hex()).toBe(reference(message))
      const byByte = createSha256()
      for (let i = 0; i < n; i++) byByte.update(message.subarray(i, i + 1))
      expect(byByte.hex()).toBe(reference(message))
    }
  })

  it('matches node:crypto however the input is split, across the 64 KiB runs and the padding\'s edges', () => {
    for (const size of [55, 56, 63, 64, 65, 119, 120, 127, 128, 65_535, 65_536, 65_537, 200_003]) {
      const bytes = randomBytes(size)
      for (const step of [1, 3, 63, 64, 65, 4_096, 65_536, 70_000, size]) {
        if (step === 1 && size > 1_000) continue
        const hash = createSha256()
        for (let i = 0; i < size; i += step) hash.update(bytes.subarray(i, i + step))
        expect(hash.hex(), `${size} bytes in steps of ${step}`).toBe(reference(bytes))
      }
    }
  })

  it('matches node:crypto for random splits of random lengths', () => {
    for (let round = 0; round < 50; round++) {
      const bytes = randomBytes(Math.floor(Math.random() * 300_000))
      const hash = createSha256()
      for (let i = 0; i < bytes.length; ) {
        const step = 1 + Math.floor(Math.random() * 100_000)
        hash.update(bytes.subarray(i, i + step))
        i += step
      }
      expect(hash.hex()).toBe(reference(bytes))
    }
  })

  it('writes the length past 2^32 bits (a message over 512 MiB) as node:crypto does', () => {
    const block = randomBytes(8 * 1024 * 1024)
    const ours = createSha256()
    const theirs = createHash('sha256')
    // 65 blocks of 8 MiB and 3 bytes: 545,259,523 bytes, 4,362,076,184 bits
    for (let i = 0; i < 65; i++) {
      ours.update(block)
      theirs.update(block)
    }
    ours.update(block.subarray(0, 3))
    theirs.update(block.subarray(0, 3))
    expect(ours.hex()).toBe(theirs.digest('hex'))
  }, 60_000)

  it('takes no bytes once finished', () => {
    const hash = createSha256()
    hash.hex()
    expect(() => hash.update(new Uint8Array(1))).toThrow('already finished')
    expect(() => hash.hex()).toThrow('already finished')
  })
})
