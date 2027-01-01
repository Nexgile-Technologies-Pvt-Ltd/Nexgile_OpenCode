import { describe, expect, test } from 'bun:test'
import { createHash, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { fingerprintOf, makeSshKey, pairFromBytes, privateBytes, readPrivateKey, readPublicKey, signSsh, SshKeyError, SSH_KEY_KINDS, verifySshSignature, type SshKeyKind } from '../ssh-signature.ts'

// ── files as ssh-keygen writes them, made here with other code than the one under test ──

const part = (...bytes: Uint8Array[]) => {
  const all = Buffer.concat(bytes)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(all.length)
  return Buffer.concat([length, all])
}
const word = (text: string) => part(Buffer.from(text))
const number = (value: string | undefined) => {
  const bytes = Buffer.from(value!, 'base64url')
  return bytes[0]! & 0x80 ? part(Buffer.from([0]), bytes) : part(bytes)
}
const wide = (value: string | undefined, length: number) => Buffer.from(Buffer.from(value!, 'base64url').toString('hex').padStart(length * 2, '0'), 'hex')
const WIDTHS: Record<string, number> = { nistp256: 32, nistp384: 48, nistp521: 66 }

function newKey(kind: SshKeyKind, bits = 2048): KeyObject {
  if (kind === 'ssh-ed25519') return generateKeyPairSync('ed25519').privateKey
  if (kind === 'ssh-rsa') return generateKeyPairSync('rsa', { modulusLength: bits }).privateKey
  return generateKeyPairSync('ec', { namedCurve: { 'ecdsa-sha2-nistp256': 'P-256', 'ecdsa-sha2-nistp384': 'P-384', 'ecdsa-sha2-nistp521': 'P-521' }[kind] }).privateKey
}

function halves(kind: SshKeyKind, key: KeyObject): { blob: Buffer; secret: Buffer } {
  const j = key.export({ format: 'jwk' })
  if (kind === 'ssh-ed25519') return { blob: Buffer.concat([word(kind), number0(j.x)]), secret: Buffer.concat([word(kind), number0(j.x), part(raw(j.d), raw(j.x))]) }
  if (kind === 'ssh-rsa') return { blob: Buffer.concat([word(kind), number(j.e), number(j.n)]), secret: Buffer.concat([word(kind), number(j.n), number(j.e), number(j.d), number(j.qi), number(j.p), number(j.q)]) }
  const curve = kind.slice('ecdsa-sha2-'.length)
  const point = part(Buffer.from([4]), wide(j.x, WIDTHS[curve]!), wide(j.y, WIDTHS[curve]!))
  return { blob: Buffer.concat([word(kind), word(curve), point]), secret: Buffer.concat([word(kind), word(curve), point, number(j.d)]) }
}
const raw = (value: string | undefined) => Buffer.from(value!, 'base64url')
const number0 = (value: string | undefined) => part(raw(value))

function fileOf(kind: SshKeyKind, key: KeyObject, { cipher = 'none', checks = [7, 7] as [number, number], blob, line = '\n' }: { cipher?: string; checks?: [number, number]; blob?: Buffer; line?: string } = {}): string {
  const own = halves(kind, key)
  const check = Buffer.alloc(8)
  check.writeUInt32BE(checks[0])
  check.writeUInt32BE(checks[1], 4)
  let secret = Buffer.concat([check, own.secret, word('a comment')])
  for (let i = 1; secret.length % 8; i++) secret = Buffer.concat([secret, Buffer.from([i])])
  const all = Buffer.concat([Buffer.from('openssh-key-v1\0'), word(cipher), word(cipher === 'none' ? 'none' : 'bcrypt'), part(), Buffer.from([0, 0, 0, 1]), part(blob ?? own.blob), part(secret)])
  return ['-----BEGIN OPENSSH PRIVATE KEY-----', ...all.toString('base64').match(/.{1,70}/g)!, '-----END OPENSSH PRIVATE KEY-----', ''].join(line) // gitleaks:allow: a test value, not a secret (OPS-05)
}
const problemOf = (text: string): string | undefined => {
  try {
    readPrivateKey(text)
    return undefined
  } catch (error) {
    if (!(error instanceof SshKeyError)) throw error
    return error.problem
  }
}

describe('a private half that somebody brings', () => {
  test.each([...SSH_KEY_KINDS])('%s, as ssh-keygen writes it and as PEM: both are the same key and sign', (kind) => {
    const key = newKey(kind)
    const line = `${kind} ${halves(kind, key).blob.toString('base64')}`
    const forms = [fileOf(kind, key), fileOf(kind, key, { line: '\r\n' }), `\n  \n${fileOf(kind, key)}\n\n`, key.export({ type: 'pkcs8', format: 'pem' }).toString()]
    if (kind === 'ssh-rsa') forms.push(key.export({ type: 'pkcs1', format: 'pem' }).toString())
    if (kind.startsWith('ecdsa')) forms.push(key.export({ type: 'sec1', format: 'pem' }).toString())
    for (const text of forms) {
      const pair = readPrivateKey(text)
      expect([pair.kind, pair.publicKey]).toEqual([kind, line])
      expect(verifySshSignature(signSsh(pair, 'words'), 'words')).toEqual({ kind, publicKey: line })
    }
  })

  test('says what is wrong with a text that is no key for this', () => {
    const key = newKey('ssh-ed25519')
    const line = `ssh-ed25519 ${halves('ssh-ed25519', key).blob.toString('base64')}`
    expect(problemOf(fileOf('ssh-ed25519', key, { cipher: 'aes256-ctr' }))).toBe('passphrase')
    expect(problemOf(newKey('ssh-rsa').export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'x' }).toString())).toBe('passphrase')
    expect(problemOf(`${line} somebody@example.test`)).toBe('public_half')
    expect(problemOf('PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\n')).toBe('putty')
    expect(problemOf(generateKeyPairSync('x25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())).toBe('kind')
    expect(problemOf(['-----BEGIN DSA PRIVATE KEY-----', 'AAAA', '-----END DSA PRIVATE KEY-----'].join('\n'))).toBe('kind') // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(problemOf(fileOf('ssh-ed25519', key, { blob: Buffer.concat([word('sk-ssh-ed25519@openssh.com'), part(Buffer.alloc(32)), word('ssh:')]) }))).toBe('kind')
    expect(problemOf(newKey('ssh-rsa', 1024).export({ type: 'pkcs8', format: 'pem' }).toString())).toBe('too_short')
    expect(problemOf(fileOf('ssh-rsa', newKey('ssh-rsa', 1024)))).toBe('too_short')
    for (const text of ['', 'hello', '-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----', '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----']) expect(problemOf(text)).toBe('not_a_key')
    expect(problemOf(fileOf('ssh-ed25519', key, { checks: [1, 2] }))).toBe('not_a_key')
    expect(problemOf(fileOf('ssh-ed25519', key).replace(/.{20}\n-----END/, '\n-----END'))).toBe('not_a_key')
  })

  test('refuses a file whose halves do not belong together', () => {
    for (const kind of SSH_KEY_KINDS) expect(problemOf(fileOf(kind, newKey(kind), { blob: halves(kind, newKey(kind)).blob }))).toBe('not_a_key')
  })

  test('is kept as one form, whatever it came as', () => {
    for (const kind of SSH_KEY_KINDS) {
      const pair = readPrivateKey(fileOf(kind, newKey(kind)))
      expect(pairFromBytes(privateBytes(pair)).publicKey).toBe(pair.publicKey)
    }
  })
})

describe('public halves', () => {
  test('a line of a .pub file, with and without a comment', () => {
    const { publicKey } = makeSshKey()
    expect(publicKey).toMatch(/^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}$/)
    expect(readPublicKey(` ${publicKey}  some body@somewhere \n`).publicKey).toBe(publicKey)
    expect(fingerprintOf(publicKey)).toBe(`SHA256:${createHash('sha256').update(Buffer.from(publicKey.split(' ')[1]!, 'base64')).digest('base64').replace(/=+$/, '')}`)
  })
  test('nothing else is one', () => {
    const [kind, body] = makeSshKey().publicKey.split(' ') as [string, string]
    for (const line of ['', kind, `ssh-rsa ${body}`, `${kind} ${body.slice(0, -8)}`, `${kind} ${Buffer.concat([Buffer.from(body, 'base64'), Buffer.from([0])]).toString('base64')}`, `${kind} <b>`]) {
      expect(() => readPublicKey(line)).toThrow(SshKeyError)
    }
  })
})

describe('a signature', () => {
  test('counts for its words, its purpose and its key alone', () => {
    const pair = makeSshKey()
    const signature = signSsh(pair, 'words')
    expect(verifySshSignature(signature, 'words')?.publicKey).toBe(pair.publicKey)
    expect(verifySshSignature(signature, 'other words')).toBeNull()
    expect(verifySshSignature(signature, 'words', 'file')).toBeNull()
    expect(verifySshSignature(signSsh(pair, 'words', 'file'), 'words')).toBeNull()
    expect(verifySshSignature(signSsh(makeSshKey(), 'words'), 'words')?.publicKey).not.toBe(pair.publicKey)
    for (const text of ['', 'x', signature.slice(0, 80), signature.replace('SSH SIGNATURE', 'PGP SIGNATURE')]) expect(verifySshSignature(text, 'words')).toBeNull()
  })
  test('has the lines that ssh-keygen writes', () => {
    const lines = signSsh(makeSshKey(), 'words').split('\n')
    expect([lines[0], lines.at(-2), lines.at(-1)]).toEqual(['-----BEGIN SSH SIGNATURE-----', '-----END SSH SIGNATURE-----', ''])
    expect(lines.slice(1, -3).every((line) => line.length === 70)).toBe(true)
  })
})
