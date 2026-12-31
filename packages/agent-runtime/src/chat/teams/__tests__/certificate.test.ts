/** What an administrator pastes as the certificate of the bot, and what Microsoft Entra gets of it. */
import { generateKeyPairSync, X509Certificate } from 'node:crypto'
import { $ } from 'bun'
import { beforeAll, describe, expect, test } from 'bun:test'
import { decodeProtectedHeader, jwtVerify } from 'jose'
import { assertionOf, readCertificate } from '../certificate.ts'
import { certificate } from '../../testing/shown.ts'

const NOW = new Date('2027-01-04T09:00:00Z')
let [both, other] = ['', '']
beforeAll(async () => {
  ;[both, other] = await Promise.all([certificate(), certificate()])
})
const part = (pem: string, name: string): string => new RegExp(`-----BEGIN ${name}-----[^]+?-----END ${name}-----`).exec(pem)![0]
const problemOf = (pem: string): string => {
  const read = readCertificate(pem)
  return 'problem' in read ? read.problem : 'none'
}

describe('the certificate of the bot', () => {
  test('signs for this app, this address and five minutes, and names itself by its thumbprint', async () => {
    const read = readCertificate(`  ${both.replaceAll('\n', '\r\n')}\n`)
    if ('problem' in read) throw new Error(read.problem)
    const token = await assertionOf(read, { appId: 'app-1', address: 'https://login.example.test/token', now: NOW })
    const { publicKey, fingerprint256 } = new X509Certificate(part(both, 'CERTIFICATE'))
    expect(decodeProtectedHeader(token)).toEqual({ alg: 'PS256', typ: 'JWT', 'x5t#S256': Buffer.from(fingerprint256.replaceAll(':', ''), 'hex').toString('base64url') })
    const { payload } = await jwtVerify(token, publicKey, { issuer: 'app-1', subject: 'app-1', audience: 'https://login.example.test/token', currentDate: NOW })
    expect(payload).toMatchObject({ exp: NOW.getTime() / 1000 + 300, jti: expect.any(String) })
  })

  test('says what is wrong with something else, and repeats nothing of it', async () => {
    const small = await $`openssl req -x509 -newkey rsa:1024 -nodes -days 30 -subj /CN=bot -keyout - -out - 2>/dev/null`.text()
    const locked = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'hidden-word' }) as string
    const cases: Array<[string, RegExp]> = [
      ['', /no certificate/], ['a-secret-in-the-wrong-field', /no certificate/], [part(both, 'PRIVATE KEY'), /no certificate/], [part(both, 'CERTIFICATE'), /no private key/],
      [`${part(both, 'CERTIFICATE')}\n${part(other, 'PRIVATE KEY')}`, /do not belong together/], [`${part(both, 'CERTIFICATE')}\n${locked}`, /with a password/], [small, /2048 bits/],
      [both.replace(/MII\w{20}/, 'MIIxxxxxxxxxxxxxxxxxxxx'), /cannot be read/],
    ]
    for (const [pem, words] of cases) {
      expect(problemOf(pem)).toMatch(words)
      expect(problemOf(pem)).not.toContain('hidden')
    }
  })
})
