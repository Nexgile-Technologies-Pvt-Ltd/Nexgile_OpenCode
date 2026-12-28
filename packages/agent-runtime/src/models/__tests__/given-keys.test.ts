/** What an administrator gives on a page for a connection to models (MDL-1, #2029): held to the connection before anything is saved. */
import { describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { createCertificateDer, derToPem, newRsaKeyPair } from '../../../../../infra/dev/certificates.ts'
import { areaConnection, givenKeys, isOfMachine, ofArea, partsToGive } from '../index.ts'

type Loose = Record<string, unknown>
const NOW = new Date('2026-12-28T12:00:00Z')
const connection = (value: Loose) => ofArea(areaConnection.parse(value), 'finance', 'eu')
const AZURE = { kind: 'azure-openai', address: 'https://contoso-eu.openai.azure.com' }
const BY_CERTIFICATE = connection({ ...AZURE, access: { tenant: 'contoso', clientId: 'loan-agents', certificate: 'stored' } })
const VERTEX = connection({ kind: 'google-vertex', project: 'acme-agents', location: 'europe-west4', access: { serviceAccount: 'stored' } })
/** What somebody would read, and never the value. */
const said = (value: ReturnType<typeof connection>, given: Record<string, string>): string => {
  const answer = givenKeys(value, given, NOW)
  return answer.ok ? 'taken' : `${answer.part} ${answer.message}`
}

const pair = newRsaKeyPair()
function certificate(from: string, to: string): string {
  const der = createCertificateDer({ commonName: 'loan-agents', organization: 'Made-up', publicKey: pair.publicKey, signingKey: pair.privateKey, notBefore: new Date(from), notAfter: new Date(to), isCa: false, usage: 'client' })
  return `${derToPem(der)}${pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string}`
}
const account = (more: Loose = {}): string =>
  JSON.stringify({ type: 'service_account', client_email: 'agents@acme-agents.iam.gserviceaccount.com', private_key: generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } }).privateKey, token_uri: 'https://oauth2.googleapis.com/token', ...more })

describe('the parts of a sign-in', () => {
  test.each([
    [{ ...AZURE, key: 'stored' }, ['key']],
    [{ ...AZURE, access: 'machine' }, []],
    [{ ...AZURE, access: { identity: 'agents-finance' } }, []],
    [{ ...AZURE, access: { tenant: 'contoso', clientId: 'one', secret: 'stored' } }, ['secret']],
    [{ ...AZURE, access: { tenant: 'contoso', clientId: 'one', certificate: 'stored', password: 'stored' } }, ['certificate', 'password']],
    // only what is `stored`: the other one lies where the settings file says
    [{ kind: 'amazon-bedrock', region: 'eu-central-1', access: { accessKeyId: { env: 'AWS_KEY' }, secretAccessKey: 'stored' } }, ['secretAccessKey']],
    [{ kind: 'openai-compatible', address: 'https://models.example.com/v1', key: 'none' }, []],
    [{ kind: 'google-vertex', project: 'acme-agents', location: 'global', access: { serviceAccount: 'stored' } }, ['serviceAccount']],
  ] as Array<[Loose, string[]]>)('%j', (value, parts) => {
    expect(partsToGive(connection(value))).toEqual(parts)
    expect(Object.keys(parts).length === 0 || !isOfMachine(connection(value))).toBe(true)
  })

  test('each of them is given together, and nothing else', () => {
    const both = connection({ kind: 'amazon-bedrock', region: 'eu-central-1', access: { accessKeyId: 'stored', secretAccessKey: 'stored' } })
    expect(givenKeys(both, { accessKeyId: 'AKIAMADEUP', secretAccessKey: ' made-up/secret+one\n' }, NOW)).toEqual({ ok: true, parts: { accessKeyId: 'AKIAMADEUP', secretAccessKey: 'made-up/secret+one' } })
    expect(said(both, { accessKeyId: 'AKIAMADEUP' })).toBe('secretAccessKey is missing')
    expect(said(both, { accessKeyId: 'AKIAMADEUP', secretAccessKey: 'x', sessionToken: 'y' })).toBe('sessionToken is nothing that this connection signs in with')
    expect(said(both, {})).toBe('accessKeyId is missing')
    // a name that every object has
    expect(said(connection({ ...AZURE, key: 'stored' }), { constructor: 'x' })).toBe('constructor is nothing that this connection signs in with')
    expect(said(connection({ ...AZURE, access: 'machine' }), {})).toBe('taken')
  })
})

describe('what is no key', () => {
  test('a text with something around it, an empty one, and the sign-in of a person', () => {
    const anthropic = connection({ kind: 'anthropic', key: 'stored' })
    expect(said(anthropic, { key: 'sk-ant-api03-made-up' })).toBe('taken')
    expect(said(anthropic, { key: '  \n' })).toStartWith('key ')
    for (const odd of ['made up key', 'Bearer made-up', 'made-up\nsecond', 'schlüssel', 'made\u200bup']) expect(said(anthropic, { key: odd })).toStartWith('key ')
    expect(said(anthropic, { key: 'sk-ant-oat01-made-up' })).toBe('key is the sign-in of a person and not a key of the API. Make a key in the Claude Console')
  })

  test('a certificate that has ended, that has no private key, and one that is something else', () => {
    const sound = certificate('2026-01-01T00:00:00Z', '2027-06-01T00:00:00Z')
    expect(said(BY_CERTIFICATE, { certificate: sound })).toBe('taken')
    expect(said(BY_CERTIFICATE, { certificate: certificate('2025-01-01T00:00:00Z', '2026-12-27T00:00:00Z') })).toBe('certificate has ended on 2026-12-27')
    expect(said(BY_CERTIFICATE, { certificate: sound.slice(0, sound.indexOf('-----BEGIN PRIVATE KEY')) })).toStartWith('certificate ')
    expect(said(BY_CERTIFICATE, { certificate: sound.slice(sound.indexOf('-----BEGIN PRIVATE KEY')) })).toStartWith('certificate ')
    expect(said(BY_CERTIFICATE, { certificate: 'my certificate' })).toStartWith('certificate ')
  })

  test('the key of a service account: the whole file, of a program, with a sign-in address of Google', () => {
    expect(said(VERTEX, { serviceAccount: account() })).toBe('taken')
    for (const odd of ['{', '[]', '{}', JSON.stringify({ type: 'authorized_user', client_id: 'one', client_secret: 'two', refresh_token: 'three' }), account({ client_email: undefined })]) expect(said(VERTEX, { serviceAccount: odd })).toBe('serviceAccount is not the key of a service account. Download it from Google Cloud in the form JSON, and give the whole file')
    expect(said(VERTEX, { serviceAccount: account({ private_key: '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----' }) })).toStartWith('serviceAccount has a private key that ')
    // whoever signs something with it for another address gives that one a way in
    for (const address of ['https://tokens.example.com/token', 'http://oauth2.googleapis.com/token', 'https://oauth2.googleapis.com.example.com/token']) expect(said(VERTEX, { serviceAccount: account({ token_uri: address }) })).toContain('"token_uri" that is not Google\'s')
  })

  test('no sentence has a piece of what was given', () => {
    const marker = 'MARKER-7c1e'
    const all = [
      said(connection({ kind: 'anthropic', key: 'stored' }), { key: `sk-ant-oat01-${marker}` }), said(connection({ ...AZURE, key: 'stored' }), { key: `${marker} ${marker}` }), said(BY_CERTIFICATE, { certificate: marker }),
      said(VERTEX, { serviceAccount: marker }), said(VERTEX, { serviceAccount: account({ private_key: marker }) }), said(VERTEX, { serviceAccount: account({ token_uri: `https://${marker}.example.com` }) }),
    ]
    expect(all).not.toContain('taken')
    expect(all.join('\n').toLowerCase()).not.toContain(marker.toLowerCase())
  })
})
