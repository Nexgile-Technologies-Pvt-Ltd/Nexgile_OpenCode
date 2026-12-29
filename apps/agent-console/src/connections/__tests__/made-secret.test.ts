import { expect, test } from 'bun:test'
import { madeSecret } from '../made-secret.ts'

test('a made secret has 32 random bytes, and every system can take its characters', () => {
  const made = Array.from({ length: 200 }, madeSecret)
  expect(new Set(made).size).toBe(200)
  for (const one of made) {
    expect(one).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(one, 'base64url').byteLength).toBe(32)
  }
})
