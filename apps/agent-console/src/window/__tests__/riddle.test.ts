import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { sha256, solve } from '../riddle.ts'

test('the digest is that of every other program, at each length of a text', () => {
  for (let length = 0; length < 200; length++) {
    const text = 'riddle.01m'.repeat(20).slice(0, length)
    expect([length, Buffer.from([...sha256(text)].flatMap((word) => [word >>> 24, word >>> 16 & 255, word >>> 8 & 255, word & 255])).toString('hex')]).toEqual([length, createHash('sha256').update(text).digest('hex')])
  }
})

test('the answer to a riddle has as many zeros as it asks for', async () => {
  for (const bits of [0, 8, 13]) {
    const { text, answer } = await solve({ text: `a.riddle.${bits}`, bits })
    const digest = createHash('sha256').update(`${text}:${answer}`).digest()
    expect(BigInt(`0x${digest.toString('hex')}`) >> BigInt(256 - bits)).toBe(0n)
    expect(answer).toMatch(/^[0-9a-z]{1,12}$/)
  }
})
