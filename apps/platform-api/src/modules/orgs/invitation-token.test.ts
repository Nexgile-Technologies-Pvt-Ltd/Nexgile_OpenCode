import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { acceptUrl, emailHash, INVITATION_DAYS, INVITATION_TTL_MS, invitationTokenHash, maskEmail, newInvitationToken } from './invitation-token.ts'

describe('invitation tokens', () => {
  test('a token is 32 random bytes, base64url, and only its SHA-256 is kept', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const { token, hash } = newInvitationToken()
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(Buffer.from(token, 'base64url')).toHaveLength(32)
      expect(Buffer.from(hash).toString('hex')).toBe(createHash('sha256').update(token).digest('hex'))
      expect(Buffer.from(invitationTokenHash(token) as Uint8Array).equals(Buffer.from(hash))).toBe(true)
      seen.add(token)
    }
    expect(seen.size).toBe(200)
  })

  test('anything that is not a token shape has no hash (refused before any lookup)', () => {
    const t = newInvitationToken().token
    for (const bad of ['', 'x', t.slice(1), `${t}A`, `${t.slice(0, 42)}=`, `${t.slice(0, 42)}+`, ` ${t.slice(1)}`, `${t.slice(0, 42)}\n`]) {
      expect(invitationTokenHash(bad)).toBeNull()
    }
  })

  test('the link puts the token after # so it never reaches a server', () => {
    expect(acceptUrl('https://app.example.com', 'T0K')).toBe('https://app.example.com/invite#token=T0K')
    expect(acceptUrl('https://app.example.com//', 'T0K')).toBe('https://app.example.com/invite#token=T0K')
    const u = new URL(acceptUrl('http://localhost:8080', 'abc'))
    expect(u.pathname).toBe('/invite')
    expect(u.search).toBe('')
    expect(u.hash).toBe('#token=abc')
  })

  test('an invitation lasts 7 days', () => {
    expect(INVITATION_DAYS).toBe(7)
    expect(INVITATION_TTL_MS).toBe(7 * 24 * 3600 * 1000)
  })
})

describe('emails in audit rows and on the mismatch page', () => {
  test('emailHash is the SHA-256 hex of the trimmed, lower-cased address', () => {
    const want = createHash('sha256').update('bob@example.com').digest('hex')
    expect(emailHash('bob@example.com')).toBe(want)
    expect(emailHash('  Bob@Example.COM ')).toBe(want)
    expect(emailHash('bob@example.com')).toMatch(/^[0-9a-f]{64}$/)
  })

  test('maskEmail keeps the first letters and the top-level domain', () => {
    expect(maskEmail('bob@example.com')).toBe('b**@e******.com')
    expect(maskEmail('b@e.io')).toBe('b*@e*.io')
    expect(maskEmail('averyveryverylongname@mail.example.co.uk')).toBe('a********@m********.uk')
    expect(maskEmail('x@localhost')).toBe('x*@l********')
    expect(maskEmail('nobody')).toBe('***')
    expect(maskEmail('@example.com')).toBe('***')
    const masked = maskEmail('carol.secret@corp.example.org')
    expect(masked).not.toContain('carol')
    expect(masked).not.toContain('corp')
  })
})
