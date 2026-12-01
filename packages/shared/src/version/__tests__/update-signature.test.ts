/**
 * DSK-15: the signed list every update is checked against (update-signature.ts). The app's check of a download is
 * tested in apps/electron update-verify.test.ts, the signing at publish in scripts/__tests__/release-pipeline.test.ts.
 */
import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'child_process'
import { createHash, generateKeyPairSync } from 'crypto'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  normalizeUpdateVersion,
  parseSha256Sums,
  parseUpdateSignature,
  signUpdateSums,
  updateKeyId,
  updatePublicKey,
  updateSignedMessage,
  updateSigningKey,
  verifyUpdateSums,
} from '../update-signature'

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  }
}

const SUMS = `${'a'.repeat(64)}  Nexgile-Code-x64.deb\n${'b'.repeat(64)}  Nexgile-Code-x64.AppImage\n`

describe('the signed message', () => {
  it('is the domain line, the version without v, then the list byte for byte', () => {
    expect(updateSignedMessage('v0.16.1', SUMS).toString('utf-8')).toBe(`nexgile-update-v1\n0.16.1\n${SUMS}`)
    expect(updateSignedMessage('0.16.1', Buffer.from(SUMS)).equals(updateSignedMessage(' v0.16.1 ', SUMS))).toBe(true)
    expect(normalizeUpdateVersion('v1.2.3-rc.1')).toBe('1.2.3-rc.1')
  })
})

describe('keys', () => {
  it('a key id is the first 16 hex characters of the SHA-256 of the public key DER, the same from either half', () => {
    const pair = keyPair()
    const der = updatePublicKey(pair.publicPem).key.export({ type: 'spki', format: 'der' })
    const expected = createHash('sha256').update(der).digest('hex').slice(0, 16)
    expect(updateKeyId(pair.publicPem)).toBe(expected)
    expect(updateKeyId(updateSigningKey(pair.privatePem))).toBe(expected)
    expect(updatePublicKey(pair.publicPem).id).toBe(expected)
  })

  it('the app takes Ed25519 public keys only; the signing key must be an Ed25519 private key, named without its value', () => {
    const pair = keyPair()
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
    expect(() => updatePublicKey(pair.privatePem)).toThrow('This is a private key; the app holds public keys only')
    expect(() => updatePublicKey(rsa.publicKey.export({ type: 'spki', format: 'pem' }).toString())).toThrow('Update keys are Ed25519 keys (this one is rsa)')
    expect(() => updateSigningKey(rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())).toThrow('must be an Ed25519 key (it is rsa)')
    const garbage = 'not-a-key-but-a-secret-looking-value'
    let message = ''
    try { updateSigningKey(garbage) } catch (error) { message = (error as Error).message }
    expect(message).toBe('NEXGILE_UPDATE_SIGNING_KEY is not a PEM private key (docs/release.md "How updates are checked")')
    expect(message).not.toContain(garbage)
    // A secret pasted with \n escapes still works
    expect(updateKeyId(updateSigningKey(pair.privatePem.replace(/\n/g, '\\n')))).toBe(updateKeyId(pair.publicPem))
  })

  it.skipIf(!Bun.which('openssl'))('the owner\'s OpenSSL commands (docs/release.md) make a key this code signs with and whose id it agrees on', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-update-key-'))
    try {
      const run = (args: string[]) => spawnSync('openssl', args, { cwd: dir, encoding: 'buffer' })
      expect(run(['genpkey', '-algorithm', 'ed25519', '-out', 'update-key.pem']).status).toBe(0)
      expect(run(['pkey', '-in', 'update-key.pem', '-pubout', '-out', 'update-key.pub.pem']).status).toBe(0)
      const der = run(['pkey', '-in', 'update-key.pem', '-pubout', '-outform', 'DER'])
      expect(der.status).toBe(0)
      const id = createHash('sha256').update(der.stdout).digest('hex').slice(0, 16)
      const privateKey = updateSigningKey(readFileSync(join(dir, 'update-key.pem'), 'utf-8'))
      const publicKey = updatePublicKey(readFileSync(join(dir, 'update-key.pub.pem'), 'utf-8'))
      expect(updateKeyId(privateKey)).toBe(id)
      expect(publicKey.id).toBe(id)
      expect(verifyUpdateSums([publicKey], '0.16.1', SUMS, signUpdateSums(privateKey, '0.16.1', SUMS))).toBe(id)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('signing and checking', () => {
  const pair = keyPair()
  const other = keyPair()
  const key = updatePublicKey(pair.publicPem)
  const otherKey = updatePublicKey(other.publicPem)
  const signature = signUpdateSums(updateSigningKey(pair.privatePem), '0.16.1', SUMS)

  it('SHA256SUMS.sig is one base64 signature and a newline', () => {
    expect(signature).toMatch(/^[A-Za-z0-9+/]{86}==\n$/)
    expect(parseUpdateSignature(signature)!.length).toBe(64)
    for (const bad of ['', 'abc', `${signature.trim()}A`, signature.trim().replace(/==$/, '='), '-'.repeat(88), `${signature}${signature}`]) {
      expect([bad, parseUpdateSignature(bad)]).toEqual([bad, null])
    }
  })

  it('matches the key that made it, for that version and list only', () => {
    expect(verifyUpdateSums([key], '0.16.1', SUMS, signature)).toBe(key.id)
    expect(verifyUpdateSums([key], 'v0.16.1', Buffer.from(SUMS), `  ${signature}  `)).toBe(key.id)
    expect(verifyUpdateSums([otherKey, key], '0.16.1', SUMS, signature)).toBe(key.id)
    expect(verifyUpdateSums([otherKey], '0.16.1', SUMS, signature)).toBeNull()
    expect(verifyUpdateSums([], '0.16.1', SUMS, signature)).toBeNull()
    expect(verifyUpdateSums([key], '0.16.0', SUMS, signature)).toBeNull()
    expect(verifyUpdateSums([key], '0.16.1', SUMS.replace('a', 'c'), signature)).toBeNull()
    expect(verifyUpdateSums([key], '0.16.1', `${SUMS}\n`, signature)).toBeNull()
    expect(verifyUpdateSums([key], '0.16.1', SUMS, 'not a signature')).toBeNull()
  })
})

describe('parseSha256Sums', () => {
  it('reads sha256sum text and binary lines and CRLF, lower-cases hashes, keeps the first of a repeated name and skips the rest', () => {
    const text = [
      `${'A'.repeat(64)}  Nexgile-Code-x64.deb`,
      `${'b'.repeat(64)} *Nexgile-Code-x64.rpm\r`,
      `${'c'.repeat(64)}  Nexgile-Code-x64.deb`,
      `${'d'.repeat(63)}  short.deb`,
      `${'e'.repeat(64)}\tNexgile-Code-x64.pacman`,
      '# comment',
      `${'f'.repeat(64)}  name with spaces.AppImage`,
      '',
    ].join('\n')
    expect([...parseSha256Sums(text)]).toEqual([
      ['Nexgile-Code-x64.deb', 'a'.repeat(64)],
      ['Nexgile-Code-x64.rpm', 'b'.repeat(64)],
      ['name with spaces.AppImage', 'f'.repeat(64)],
    ])
  })
})
