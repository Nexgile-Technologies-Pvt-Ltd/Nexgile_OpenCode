/** What an administrator can write for a sign-in, and which secret belongs to it. */
import { describe, expect, test } from 'bun:test'
import { X509Certificate } from 'node:crypto'
import { partsFor, type SignsIn } from '@nexgile/agent-connectors/secrets'
import { yardlyKeys } from '../../../../../../../infra/dev/fake-business.ts'
import { CallFailure } from '../../../failure.ts'
import { needsNoSecret } from '../../../settings.ts'
import { httpSettingsProblem } from '../../index.ts'
import { certificateIn, UnusableKey } from '../../../../secrets/keys.ts'
import { clientCertificate, partsIn, signingKey } from '../secret.ts'

const URL_ = 'https://ledger.example.com'
const problem = (sign_in: unknown, more: object = {}) => httpSettingsProblem({ url: URL_, sign_in, ...more })
const TOKEN_SERVICE = { token_url: 'https://login.example.com/token', client_id: 'agents' }
const SIGNED = { signed_token: { algorithm: 'RS256' } }
const AWS = { service: 'execute-api', region: 'eu-central-1' }
const BODY = { header: 'X-Signature', over: '{body}' }

describe('the settings', () => {
  test.each<[string, unknown, object]>([
    ['a signed token', SIGNED, {}],
    ['a signed token with all there is', { signed_token: { algorithm: 'ES256', key_id: 'k', issuer: 'us', subject: 's', audience: 'https://them.example', seconds: 60, claims: { roles: ['a'], tenant: 7, test: true }, certificate_as: 'x5t#S256' } }, {}],
    ['a signed client', { oauth: { ...TOKEN_SERVICE, signed: { as: 'client', algorithm: 'PS256' } } }, {}],
    ['a signed grant, and the client with its secret beside it', { oauth: { ...TOKEN_SERVICE, client_in: 'body', signed: { as: 'grant', algorithm: 'RS256', subject: 'dispatch' } } }, {}],
    ['the certificate as the client', { oauth: { ...TOKEN_SERVICE, client_in: 'certificate' } }, { client_certificate: true }],
    ['a certificate alone', 'none', { client_certificate: true }],
    ['a certificate beside a person', { person: { authorize_url: 'https://login.example.com/agree', token_url: 'https://login.example.com/token', client_id: 'agents' } }, { client_certificate: true }],
    ['AWS', { aws: AWS }, {}],
    ['AWS as the machine, with a role', { aws: { ...AWS, access: 'machine', role: 'arn:aws:iam::123456789012:role/agents', external_id: 'x-1', sts_url: 'https://sts.example.com/' } }, {}],
    ['a signature over the body', { signed_body: { header: 'X-Signature', value: 'v1={signature}', over: '{time}\n{number}\n{key_id}\n{body_sha256}', digest: 'sha512', written: 'base64', key_is: 'hex', key_id: 'p-1', headers: { 'X-Time': '{time}', 'X-Number': '{number}' }, time_as: 'iso' } }, {}],
    ['a name in the message', { soap_header: { user: 'Jörg Müller', password_as: 'text', seconds: 60 } }, {}],
    ['an authority', 'bearer', { ca: yardlyKeys().ca }],
  ])('take %s', (_, sign_in, more) => {
    expect(problem(sign_in, more)).toBeNull()
  })
  test.each<[string, unknown, object, string]>([
    ['another algorithm', { signed_token: { algorithm: 'HS256' } }, {}, 'RS256, ES256 or PS256'],
    ['no algorithm at all', { signed_token: { algorithm: 'none' } }, {}, 'RS256, ES256 or PS256'],
    ['a token for a day', { signed_token: { algorithm: 'RS256', seconds: 86_400 } }, {}, '3600'],
    ['a claim that has its own field', { signed_token: { algorithm: 'RS256', claims: { aud: 'x' } } }, {}, 'The Runtime writes "aud" itself'],
    ['a signed client that also sends its secret', { oauth: { ...TOKEN_SERVICE, client_in: 'body', signed: { as: 'client', algorithm: 'RS256' } } }, {}, 'Leave one of the two out'],
    ['a client by certificate without one', { oauth: { ...TOKEN_SERVICE, client_in: 'certificate' } }, {}, 'client_certificate: true'],
    ['a certificate without encryption', 'none', { client_certificate: true, tls: 'off' }, 'A certificate is shown while the line is encrypted'],
    ['a certificate for http', 'none', { client_certificate: true, url: 'http://127.0.0.1:1' }, 'begins with "https:"'],
    ['client_certificate: false', 'none', { client_certificate: false }, 'leave it out'],
    ['an address of AWS that is not encrypted', { aws: { ...AWS, role: 'arn:aws:iam::123456789012:role/agents', sts_url: 'http://sts.example.com' } }, {}, 'This address is not encrypted'],
    ['an external id without a role', { aws: { ...AWS, external_id: 'x-1' } }, {}, 'only for a role'],
    ['a region that is none', { aws: { ...AWS, region: 'Frankfurt' } }, {}, 'eu-central-1'],
    ['a role that is none', { aws: { ...AWS, role: 'agents' } }, {}, 'arn:aws:iam::123456789012:role/agents'],
    ['a word that nobody knows', { signed_body: { ...BODY, over: '{body}{date}' } }, {}, '"{date}" is nothing that can stand here'],
    ['a text without what is sent', { signed_body: { ...BODY, over: '{method}' } }, {}, 'What is sent has to be a part'],
    ['a time that nobody is told', { signed_body: { ...BODY, over: '{time}{body}' } }, {}, 'X-Time: "{time}"'],
    ['a number that nobody is told', { signed_body: { ...BODY, over: '{number}{body}' } }, {}, 'X-Number: "{number}"'],
    ['a name of the key that is missing', { signed_body: { ...BODY, headers: { 'X-Key': '{key_id}' } } }, {}, 'stands for a name that is missing'],
    ['a header without the signature', { signed_body: { ...BODY, value: 'v1' } }, {}, '"{signature}" has to stand in it'],
    ['the same header twice', { signed_body: { ...BODY, headers: { 'x-signature': '{time}' } } }, {}, 'stands in this header already'],
    ['a header of the call', { signed_body: { ...BODY, header: 'Content-Type' } }, {}, 'belongs to the call'],
    ['a second line in a header', { signed_body: { ...BODY, value: 'a\n{signature}' } }, {}, 'one line of simple signs'],
    ['a name with a space at its end', { soap_header: { user: 'agent ' } }, {}, 'without a space at its ends'],
    ['a description behind a sign-in in the message', { soap_header: { user: 'agent' } }, { openapi: '/openapi.json' }, 'fetched without one'],
    ['an authority that is no certificate', 'none', { ca: 'x' }, '-----BEGIN CERTIFICATE-----'],
    ['a way to write a digest that is none', { signed_body: { ...BODY, written: 'base32' } }, {}, '"sign_in.signed_body.written"'],
    ['a signed token without its algorithm', { signed_token: {} }, {}, 'RS256, ES256 or PS256'],
    ['two ways at once', { ...SIGNED, bearer: true }, {}, 'Unrecognized key: "bearer"'],
    ['a way that nobody knows', { kerberos: {} }, {}, 'Say how the Runtime signs in'],
  ])('refuse %s', (_, sign_in, more, words) => {
    expect(problem(sign_in, more)).toContain(words)
  })
})

const names = (settings: SignsIn) => partsFor(settings).map(({ name, isRequired }) => (isRequired ? name : `${name}?`))
describe('the secret', () => {
  test.each<[SignsIn, string[]]>([
    [{ sign_in: 'none' }, []],
    [{ sign_in: 'bearer' }, ['token']],
    [{ sign_in: { header: 'X' } }, ['key']],
    [{ sign_in: { basic: { user: 'u' } } }, ['password']],
    [{ sign_in: SIGNED }, ['key', 'key_password?']],
    [{ sign_in: { signed_token: { algorithm: 'RS256', certificate_as: 'x5c' } } }, ['certificate', 'key?', 'key_password?']],
    [{ sign_in: { oauth: TOKEN_SERVICE } }, ['secret']],
    [{ sign_in: { oauth: { ...TOKEN_SERVICE, signed: { as: 'client', algorithm: 'RS256' } } } }, ['key', 'key_password?']],
    [{ sign_in: { oauth: { ...TOKEN_SERVICE, client_in: 'header', signed: { as: 'grant', algorithm: 'RS256' } } } }, ['key', 'key_password?', 'secret']],
    [{ sign_in: { aws: AWS } }, ['access_key_id', 'secret_access_key', 'session_token?']],
    [{ sign_in: { aws: { ...AWS, access: 'machine' } } }, []],
    [{ sign_in: { signed_body: BODY } }, ['key']],
    [{ sign_in: { soap_header: { user: 'u' } } }, ['password']],
    [{ sign_in: 'none', client_certificate: true }, ['certificate', 'certificate_key?', 'certificate_password?']],
    [{ sign_in: { basic: { user: 'u' } }, client_certificate: true }, ['password', 'certificate', 'certificate_key?', 'certificate_password?']],
    [{ sign_in: { oauth: { ...TOKEN_SERVICE, client_in: 'certificate' } }, client_certificate: true }, ['certificate', 'certificate_key?', 'certificate_password?']],
    [{ sign_in: { signed_token: { algorithm: 'RS256', certificate_as: 'x5t' } }, client_certificate: true }, ['key?', 'key_password?', 'certificate', 'certificate_key?', 'certificate_password?']],
  ])('of %j has the parts %j', (settings, parts) => {
    expect(names(settings)).toEqual(parts)
    // whoever stores a connection asks for a secret in the same cases
    expect(needsNoSecret(settings)).toBe(parts.length === 0)
  })
  const { client, ca, signing } = yardlyKeys()
  const failure = (work: () => unknown): string => {
    try {
      work()
      return 'nothing'
    } catch (error) {
      return error instanceof CallFailure || error instanceof UnusableKey ? error.message : 'another error'
    }
  }
  test('is the word itself where there is one part, whatever it looks like', () => {
    for (const text of ['word', '{"key":"x"}', '{}']) expect(partsIn({ sign_in: { header: 'X' } }, text, 's')).toEqual({ key: text })
  })
  test('can be the key itself, or JSON with the key as a text or as an object', () => {
    const jwk = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd' }
    const file = JSON.stringify({ type: 'service_account', private_key: 'p', client_email: 'e' })
    expect(partsIn({ sign_in: SIGNED }, signing.rsa.pem, 's')).toEqual({ key: signing.rsa.pem })
    expect(partsIn({ sign_in: SIGNED }, file, 's')).toEqual({ key: file })
    expect(partsIn({ sign_in: SIGNED }, JSON.stringify(jwk), 's')).toEqual({ key: JSON.stringify(jwk) })
    expect(partsIn({ sign_in: SIGNED }, JSON.stringify({ key: jwk, key_password: null }), 's')).toEqual({ key: JSON.stringify(jwk) })
    expect(partsIn({ sign_in: SIGNED }, JSON.stringify({ key: 'pem', key_password: 'word', other: 1 }), 's')).toEqual({ key: 'pem', key_password: 'word' })
  })
  test('says which part is missing, and never what is there', () => {
    const both = { sign_in: { basic: { user: 'u' } }, client_certificate: true }
    for (const [text, words] of [['my-password', 'has to be JSON with "password" and "certificate". It can also have "certificate_key" and "certificate_password".'], ['{"password":"my-password"}', 'and "certificate" is missing']] as const) {
      expect(failure(() => partsIn(both, text, 'the system "x"'))).toContain(words)
      expect(failure(() => partsIn(both, text, 'the system "x"'))).not.toContain('my-password')
    }
  })
  test('has the certificate first that belongs to the key, and the rest of the chain behind it', () => {
    const text = `${ca}\n${client.key}\n${client.certificate}`
    const found = certificateIn(text)
    expect(found.chain.map(({ subject }) => /CN=(.*)/.exec(subject)?.[1])).toEqual(['nexgile-agents', 'Yardly\\, a made-up authority'])
    expect(found.cert.indexOf(client.certificate.trim().slice(30, 200))).toBeLessThan(found.cert.indexOf(ca.trim().slice(30, 200)))
    expect(found.endsAt).toEqual(new Date(new X509Certificate(client.certificate).validTo))
    expect(clientCertificate({ certificate: client.certificate, certificate_key: client.key }, 's').key).toBe(client.key)
  })
  test.each<[string, () => unknown, string]>([
    ['a certificate without a key', () => clientCertificate({ certificate: client.certificate }, 's'), 'has no private key as PEM'],
    ['a key without a certificate', () => clientCertificate({ certificate: client.key }, 's'), 'has no certificate as PEM'],
    ['the key of another one', () => clientCertificate({ certificate: client.certificate, certificate_key: yardlyKeys().server.key }, 's'), 'belongs to no certificate in it'],
    ['a certificate that is cut off', () => clientCertificate({ certificate: `-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n${client.key}` }, 's'), 'has a certificate that cannot be read'],
    ['a signing key that belongs to another certificate', () => signingKey({ certificate: client.certificate, key: signing.ec.pem }, true, 's'), 'belongs to no certificate that is there'],
    ['a token with a certificate and no key anywhere', () => signingKey({ certificate: client.certificate }, true, 's'), 'neither "key" nor "certificate" has one'],
    ['a public key', () => signingKey({ key: '{"kty":"EC","crv":"P-256","x":"x","y":"y"}' }, false, 's'), 'neither a private JSON Web Key'],
    ['a broken JSON Web Key', () => signingKey({ key: '{"kty":"EC","crv":"P-256","x":"x","y":"y","d":"d"}' }, false, 's'), 'a JSON Web Key that cannot be read'],
  ])('that cannot be used: %s', (_, work, words) => {
    expect(failure(work)).toContain(words)
  })
})
