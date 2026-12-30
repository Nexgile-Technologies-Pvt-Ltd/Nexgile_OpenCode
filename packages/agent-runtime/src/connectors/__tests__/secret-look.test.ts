/** What the Runtime says about a secret before it keeps it. The ways to sign in against a strict system: apps/agent-runtime, `connection-pages`. */
import { describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { yardlyKeys } from '../../../../../infra/dev/fake-business.ts'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { certificateIn, lookAtSecret, secretText } from '../secret-look.ts'

const DAY = 86_400_000
const NOW = new Date('2027-03-01T09:00:00Z')
const dates = (from: number, until: number) => ({ from: new Date(NOW.getTime() + from * DAY), until: new Date(NOW.getTime() + until * DAY) })
const good = yardlyKeys().issue('agents', dates(-10, 30))
const http = (settings: JsonObject) => ({ kind: 'http', name: 'yard', settings: { url: 'https://yard.example', ...settings } })
const LINE = http({ sign_in: 'none', client_certificate: true })
const look = async (connection: Parameters<typeof lookAtSecret>[0], text: string) => {
  const said = await lookAtSecret(connection, text, NOW)
  return said.ok ? said.certificate : said.message
}

describe('the parts as one text', () => {
  test('one part is the text as it stands, several are JSON, and what is empty is left out', () => {
    const basic = http({ sign_in: { basic: { user: 'a' } } })
    expect(secretText(basic, { password: ' with spaces ' })).toEqual({ text: ' with spaces ' })
    expect(secretText(LINE, { certificate: 'C', certificate_key: 'K', certificate_password: '' })).toEqual({ text: '{"certificate":"C","certificate_key":"K"}' })
    // what is not JSON for a person who writes the secret by hand
    expect(secretText({ kind: 'mcp', settings: { sign_in: 'bearer' } }, { token: 'word' })).toEqual({ text: 'word' })
    expect(secretText({ kind: 'sql', settings: { sign_in: 'certificate' } }, { certificate: 'C', password: 'P' })).toEqual({ text: '{"certificate":"C","password":"P"}' })
  })

  test('which part is missing, and which belongs to another way', () => {
    expect(secretText(LINE, { certificate: ' \n', certificate_key: 'K' })).toEqual({ part: 'certificate', message: 'is missing' })
    expect(secretText(LINE, { certificate: 'C', password: 'P' })).toMatchObject({ part: 'password' })
    expect(secretText(http({ sign_in: 'none' }), { token: 'T' })).toMatchObject({ part: 'token' })
  })
})

describe('the look', () => {
  test('says whose certificate it is and until when it holds: the first end of its chain', async () => {
    const authority = yardlyKeys().ca
    expect(await look(LINE, good.certificate + good.key)).toEqual({ name: 'agents', issuer: 'Yardly, a made-up authority', ...dates(-10, 30) })
    const short = yardlyKeys().issue('short', dates(-2, 5)).certificate
    expect(await look(LINE, good.certificate + short + good.key)).toMatchObject({ name: 'agents', from: dates(-2, 5).from, until: dates(-2, 5).until })
    expect(authority).toStartWith('-----BEGIN CERTIFICATE-----')
  })

  test('also of the certificate that a token names, and of one for a database', async () => {
    const both = JSON.stringify({ certificate: good.certificate, key: good.key })
    for (const signIn of [{ signed_token: { algorithm: 'PS256', certificate_as: 'x5c' } }, { oauth: { token_url: 'https://id.example/token', client_id: 'a', signed: { as: 'client', algorithm: 'PS256', certificate_as: 'x5t#S256' } } }] as Json[]) expect(await look(http({ sign_in: signIn }), both)).toMatchObject({ name: 'agents' })
    const database = { kind: 'sql', name: 'books', settings: { sign_in: 'certificate' } }
    expect(await look(database, JSON.stringify({ certificate: good.certificate + good.key }))).toMatchObject({ name: 'agents' })
    expect(await look(database, 'word')).toStartWith('The secret of this connection has to be JSON')
    expect(await look({ ...database, settings: { sign_in: 'password' } }, 'word')).toBeNull()
  })

  test('of a Git server: a token is one word that a header takes, and the key of an app is one that signs', async () => {
    const code = (settings: JsonObject) => ({ kind: 'git', name: 'code', settings: { server: 'github', repositories: ['acme/shop'], ...settings } })
    const app = code({ sign_in: { app: { app_id: '4711', installation_id: '15' } } })
    expect([secretText(code({}), { token: 'word' }), secretText(code({ sign_in: { basic: { user: 'agents' } } }), { password: 'word' }), secretText(app, { key: 'K' })]).toEqual([{ text: 'word' }, { text: 'word' }, { text: 'K' }])
    expect([await look(code({}), 'word'), await look(app, generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey)]).toEqual([null, null])
    expect(await look(code({}), 'two\nlines')).toBe(await look(http({ sign_in: 'bearer' }), 'two\nlines').then((said) => String(said).replace('yard', 'code')))
    expect(await look(app, 'no-key-MARKER')).toStartWith('The key in the secret of the connection to code has no private key')
    expect(await look(app, 'no-key-MARKER')).not.toContain('MARKER')
  })

  test('the key of a search on the web is one word that a header takes', async () => {
    const web = { kind: 'web', name: 'the-web', settings: { search: 'brave', sites: ['customs.example.test'] } }
    expect(secretText(web, { key: 'word' })).toEqual({ text: 'word' })
    expect(await look(web, 'word')).toBeNull()
    expect(await look(web, 'two\nlines')).toBe(await look(http({ sign_in: 'bearer' }), 'two\nlines').then((said) => String(said).replace('yard', 'the-web')))
  })

  test('refuses one that has ended or does not hold yet, on the day of the clock that is given', async () => {
    const at = (from: number, until: number) => {
      const { certificate, key } = yardlyKeys().issue('other', dates(from, until))
      return certificate + key
    }
    expect(await look(LINE, at(-30, 0))).toBe('The certificate ended on 2027-03-01. Give one that still holds.')
    expect(await look(LINE, at(1, 30))).toBe('The certificate holds from 2027-03-02 on, and until then every call would be refused. Give it then.')
    expect(await look(LINE, at(0, 1))).toMatchObject({ name: 'other' })
  })

  test('a key that cannot do what the settings say', async () => {
    const [ec, longer] = ['P-256', 'P-384'].map((namedCurve) => generateKeyPairSync('ec', { namedCurve }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string) as [string, string]
    const token = (algorithm: string) => http({ sign_in: { signed_token: { algorithm } } })
    expect(await look(token('ES256'), ec)).toBeNull()
    expect(await look(token('ES256'), longer)).toContain('is no key for ES256')
    for (const algorithm of ['RS256', 'PS256']) expect(await look(token(algorithm), ec)).toContain(`is no key for ${algorithm}, which needs one of RSA`)
    expect(await look(LINE, good.certificate + ec)).toContain('belongs to no certificate')
    // the token of the client is signed as well, and only its service is not asked
    expect(await look(http({ sign_in: { oauth: { token_url: 'https://id.example/token', client_id: 'a', signed: { as: 'client', algorithm: 'RS256' } } } }), ec)).toBeString()
  })

  test('a word that no header can carry', async () => {
    expect(await look(http({ sign_in: 'bearer' }), 'one\ntwo')).toBeString()
    expect(await look(http({ sign_in: { aws: { service: 's3', region: 'eu-central-1' } } }), JSON.stringify({ access_key_id: 'AKIA\u0000', secret_access_key: 'x' }))).toBeString()
    expect(await look(http({ sign_in: 'bearer' }), 'word')).toBeNull()
  })

  test('nothing that was given stands in what it says', async () => {
    const said = [await look(http({ sign_in: 'bearer' }), 'se-cret\nword'), await look(LINE, 'se-cret'), await look(LINE, '{"certificate":"se-cret"}'), await look(http({ sign_in: { signed_token: { algorithm: 'RS256' } } }), 'se-cret')]
    for (const one of said) {
      expect(one).toBeString()
      expect(one).not.toContain('se-cret')
    }
  })
})

test('of a kept secret that has ended or can no longer be read, the page still says what it can', () => {
  const { certificate, key } = yardlyKeys().issue('old', dates(-30, -1))
  expect(certificateIn(LINE, certificate + key)).toMatchObject({ certificate: { name: 'old', until: dates(0, -1).until }, problem: null })
  expect(certificateIn(LINE, 'word')).toMatchObject({ certificate: null, problem: expect.stringMatching(/^The certificate|^The secret|yard/) })
  expect(certificateIn(http({ sign_in: 'bearer' }), 'word')).toEqual({ certificate: null, problem: null })
})
