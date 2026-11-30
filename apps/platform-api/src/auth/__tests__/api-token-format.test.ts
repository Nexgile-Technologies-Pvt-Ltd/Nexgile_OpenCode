/** The API token format (PLT-14 step 1): generation, the checksum, the pattern, what is stored. */
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { API_TOKEN_LENGTH, API_TOKEN_PATTERN, generateApiToken, hashApiToken, parseApiToken } from '../api-token-format.ts'

describe('API token format', () => {
  test('53 characters, ngp_ or ngs_, base64url, its kind read back; the hash is SHA-256 of the whole token; the display prefix is 8 characters', () => {
    for (const kind of ['personal', 'service'] as const) {
      const t = generateApiToken(kind)
      expect(t.token).toHaveLength(API_TOKEN_LENGTH)
      expect(t.token).toMatch(kind === 'personal' ? /^ngp_[A-Za-z0-9_-]{49}$/ : /^ngs_[A-Za-z0-9_-]{49}$/)
      expect(API_TOKEN_PATTERN.test(t.token)).toBe(true)
      expect(parseApiToken(t.token)).toBe(kind)
      expect(t.hash.equals(createHash('sha256').update(t.token).digest())).toBe(true)
      expect(t.hash.equals(hashApiToken(t.token))).toBe(true)
      expect(t.displayPrefix).toBe(t.token.slice(0, 8))
    }
  })

  test('10,000 tokens: all different, all valid', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 10_000; i += 1) {
      const t = generateApiToken(i % 2 ? 'service' : 'personal').token
      expect(parseApiToken(t)).not.toBeNull()
      seen.add(t)
    }
    expect(seen.size).toBe(10_000)
  })

  test('a changed character anywhere, a swapped prefix, a wrong length or alphabet is malformed', () => {
    const t = generateApiToken('personal').token
    for (let i = 4; i < t.length; i += 1) {
      const c = t[i] === 'A' ? 'B' : 'A'
      expect([i, parseApiToken(`${t.slice(0, i)}${c}${t.slice(i + 1)}`)]).toEqual([i, null])
    }
    // the checksum covers the prefix: a personal body under ngs_ does not pass
    expect(parseApiToken(`ngs_${t.slice(4)}`)).toBeNull()
    for (const bad of ['', 'ngp_', 'ngp_wrong', `${t}A`, t.slice(0, -1), `ngx_${t.slice(4)}`, `${t.slice(0, 20)}+${t.slice(21)}`, `${t.slice(0, 20)}=${t.slice(21)}`, ` ${t.slice(1)}`, t.toUpperCase()]) {
      expect(parseApiToken(bad)).toBeNull()
    }
    expect(parseApiToken(undefined as unknown as string)).toBeNull()
  })
})
