/** Every sign-in against a system that checks it strictly and shares no code with the Runtime (infra/dev/fake-business/yardly-sign-ins.ts). */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { startFakeBusiness, YARDLY_SIGN_INS, yardlyKeys, type FakeBusiness, type World, type YardlyState } from '../../../../../../../infra/dev/fake-business.ts'
import type { JsonObject, ToolCall, ToolOutcome } from '../../../../contracts/index.ts'
import { callOf, connected } from '../../__tests__/world.ts'
import type { HttpSettings } from '../../index.ts'

setDefaultTimeout(30_000)
let business: FakeBusiness
/** How far the clock of Yardly is ahead. */
let ahead = 0
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0, tlsPort: 0, now: () => new Date(Date.now() + ahead) })
})
afterAll(async () => business.stop())

const { ca, client, server, signing, issue } = yardlyKeys()
const { token, oauth, aws, signedBody, soap } = YARDLY_SIGN_INS
const WITH_CERTIFICATE = JSON.stringify({ certificate: client.certificate, certificate_key: client.key })

interface Way {
  settings(at: { url: string }): Partial<HttpSettings>
  secret: string
  /** It needs the line with a certificate. */
  tls?: true
  /** It signs in inside of a SOAP message, and nothing else can be asked. */
  onlySoap?: true
  /** Its parts that nobody may read in an answer. */
  hidden: string[]
}
const signed_token = (algorithm: 'RS256' | 'PS256' | 'ES256', more: Partial<Extract<HttpSettings['sign_in'], { signed_token: unknown }>['signed_token']> = {}): HttpSettings['sign_in'] => ({ signed_token: { algorithm, issuer: token.issuer, audience: token.audience, ...more } })
const proof = (as: 'client' | 'grant', url: string): HttpSettings['sign_in'] => ({ oauth: { token_url: url + oauth.tokenPath, client_id: oauth.clientId, signed: { as, algorithm: 'RS256', key_id: signing.rsa.id, ...(as === 'grant' && { subject: oauth.account }) } } })
const YARDLY_BODY = {
  header: 'X-Yardly-Signature', value: 'sha256={signature}', over: '{time}.{number}.{method}.{path_and_query}.{body}', key_id: signedBody.keyId,
  headers: { 'X-Yardly-Time': '{time}', 'X-Yardly-Number': '{number}', 'X-Yardly-Key': '{key_id}' },
}
const KEYS = JSON.stringify({ access_key_id: aws.accessKeyId, secret_access_key: aws.secretAccessKey })
const BASIC = { basic: { user: soap.user } }

const WAYS: Record<string, Way> = {
  'a token of RS256': { settings: () => ({ sign_in: signed_token('RS256', { key_id: signing.rsa.id }) }), secret: signing.rsa.pem, hidden: [signing.rsa.pem] },
  'a token of PS256': { settings: () => ({ sign_in: signed_token('PS256', { key_id: signing.rsa.id }) }), secret: signing.rsa.pem, hidden: [signing.rsa.pem] },
  'a token of ES256': { settings: () => ({ sign_in: signed_token('ES256', { key_id: signing.ec.id }) }), secret: signing.ec.pem, hidden: [signing.ec.pem] },
  'a token that names the certificate': { settings: () => ({ sign_in: signed_token('RS256', { certificate_as: 'x5t#S256' }) }), secret: `${client.certificate}\n${client.key}`, hidden: [client.key] },
  'a token with the whole certificate': { settings: () => ({ sign_in: signed_token('RS256', { certificate_as: 'x5c' }) }), secret: JSON.stringify({ certificate: client.certificate, key: client.key }), hidden: [client.key] },
  'a signed client of OAuth': { settings: ({ url }) => ({ sign_in: proof('client', url) }), secret: signing.rsa.pem, hidden: [signing.rsa.pem] },
  'a signed grant of OAuth': { settings: ({ url }) => ({ sign_in: proof('grant', url) }), secret: signing.rsa.pem, hidden: [signing.rsa.pem] },
  'the signature of AWS': { settings: () => ({ sign_in: { aws: { service: aws.service, region: aws.region } } }), secret: KEYS, hidden: [aws.secretAccessKey] },
  'a role of AWS': { settings: ({ url }) => ({ sign_in: { aws: { service: aws.service, region: aws.region, role: aws.role, external_id: aws.externalId, sts_url: url + aws.stsPath } } }), secret: KEYS, hidden: [aws.secretAccessKey] },
  'a signature over the body': { settings: () => ({ sign_in: { signed_body: YARDLY_BODY } }), secret: signedBody.key, hidden: [signedBody.key] },
  'a digest in the message': { settings: () => ({ sign_in: { soap_header: { user: soap.user, seconds: 60 } } }), secret: soap.password, onlySoap: true, hidden: [soap.password] },
  'a password in the message': { settings: () => ({ sign_in: { soap_header: { user: soap.user, password_as: 'text' } } }), secret: soap.password, onlySoap: true, hidden: [soap.password] },
  'a certificate alone': { settings: () => ({ sign_in: 'none', client_certificate: true }), secret: `${client.certificate}\n${client.key}`, tls: true, hidden: [client.key] },
  'a certificate and a password': { settings: () => ({ sign_in: BASIC, client_certificate: true }), secret: JSON.stringify({ ...(JSON.parse(WITH_CERTIFICATE) as object), password: soap.password }), tls: true, hidden: [client.key, soap.password] },
  'OAuth with the certificate': { settings: ({ url }) => ({ client_certificate: true, sign_in: { oauth: { token_url: url + oauth.tokenPath, client_id: oauth.clientId, client_in: 'certificate' } } }), secret: WITH_CERTIFICATE, tls: true, hidden: [client.key] },
  'a certificate for the line and for the token': { settings: () => ({ client_certificate: true, sign_in: signed_token('RS256', { certificate_as: 'x5t' }) }), secret: WITH_CERTIFICATE, tls: true, hidden: [client.key] },
}

const F = 'xmlns:f="http://freight.example/2009"'
/** What a package writes for a value of the input. */
const given = (name: string) => `\${input.${name}}`
const READ = { method: 'POST', path: '/services/delivery', soap: { version: '1.1', action: 'http://freight.example/GetDelivery', body: `<f:GetDelivery ${F}><f:Number>${given('number')}</f:Number></f:GetDelivery>` } }
const MOVE = { method: 'POST', path: '/services/planning', soap: { version: '1.2', action: 'http://freight.example/MoveDelivery', header: '<a:MessageID xmlns:a="http://www.w3.org/2005/08/addressing"/>', body: `<f:MoveDelivery ${F}><f:Number>${given('number')}</f:Number><f:Day>${given('day')}</f:Day></f:MoveDelivery>` }, key_sent_as: { field: 'MessageID' } }
const NOTE = { method: 'PUT', path: '/deliveries/{number}/note', headers: { 'Content-Type': 'text/xml; charset=utf-8' }, xml: `<Note><Text>${given('text')}</Text></Note>`, answer: { kind: 'json' } }
const TABLE = { method: 'GET', path: '/export/prices.csv', query: { day: given('day'), 'a b': 'ü+1' }, answer: { kind: 'csv', separator: ';', columns: { day: 'Liefertag' }, limit: 50 } }

const nameOf = (outcome: ToolOutcome): string => (outcome.kind === 'done' ? 'done' : `${outcome.kind} ${outcome.code}`)
const wordsOf = (outcome: ToolOutcome): string => ('message' in outcome ? outcome.message : '')
const urlOf = (world: World, tls = false) => (tls ? world.urls.yardly.replace(business.url, business.tlsUrl!) : world.urls.yardly)
function open(way: Way, world: World, { settings = {}, secret = way.secret, now }: { settings?: Partial<HttpSettings>; secret?: string; now?: () => Date } = {}) {
  const url = urlOf(world, way.tls)
  return connected({ url, ...(way.tls && { ca }), ...way.settings({ url }), ...settings } as never, secret, now && { now })
}
const call = (operation: JsonObject, input: JsonObject = { number: 'D-1' }, more: Partial<ToolCall> = {}) => callOf(operation, input, more)
const freight = () => business.openWorld({ yardly: { deliveries: [{ number: 'D-1' }] } })

describe.each(Object.entries(WAYS))('%s', (_, way) => {
  test('reads and writes, and each request is a new one', async () => {
    const world = freight()
    const { connector } = open(way, world)
    for (let i = 0; i < 3; i++) expect(await connector.read(call(READ))).toMatchObject({ kind: 'done', output: { State: 'planned' } })
    expect(await connector.write(call(MOVE, { number: 'D-1', day: '2027-04-01' }, { key: 'k-1' }))).toMatchObject({ kind: 'done' })
    if (!way.onlySoap) {
      expect(await connector.read(call(TABLE, { day: '2027-03-01' }))).toMatchObject({ kind: 'done' })
      expect(await connector.write(call(NOTE, { number: 'D-1', text: 'Grüße & <5>' }))).toMatchObject({ kind: 'done' })
    }
    const { deliveries, moves, notes } = world.state().yardly as YardlyState
    expect([deliveries[0]!.day, moves.map(({ messageId }) => messageId), notes.map(({ text }) => text)]).toEqual(['2027-04-01', ['k-1'], way.onlySoap ? [] : ['Grüße & <5>']])
    world.close()
  })
  test('many at the same moment, and none of them twice', async () => {
    const world = freight()
    const { connector } = open(way, world, { settings: { at_once: 20 } })
    const outcomes = await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? connector.read(call(READ)) : connector.write(call(MOVE, { number: 'D-1', day: '2027-04-01' }, { key: `k-${i}` })))))
    expect(new Set(outcomes.map(nameOf))).toEqual(new Set(['done']))
    expect((world.state().yardly as YardlyState).moves).toHaveLength(20)
    world.close()
  })
  test('with another secret nothing happens there, and nobody reads what it was', async () => {
    const world = freight()
    const other = (text: string) => text.replaceAll(client.key.slice(160, 180), 'A'.repeat(20)).replaceAll(signing.ec.pem.slice(60, 80), 'B'.repeat(20)).replaceAll(soap.password, 'another-password').replaceAll(aws.secretAccessKey, 'another/secret+of+forty+signs+and+some+9').replaceAll(signedBody.key, 'another-key')
    for (const secret of [other(way.secret), '', '{}', '{"key":""}', 'x', '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----']) {
      const { connector } = open(way, world, { secret })
      for (const outcome of [await connector.write(call(MOVE, { number: 'D-1', day: '2027-04-01' }, { key: 'k-1' })), await connector.read(call(READ))]) {
        expect([secret.slice(0, 40), nameOf(outcome)]).toEqual([secret.slice(0, 40), expect.stringMatching(/^(not_sent (bad_secret|sign_in_needed|sign_in_not_possible)|refused sign_in_needed)$/)])
        for (const hidden of [...way.hidden, ...(secret.length > 5 ? [secret] : [])]) expect(JSON.stringify(outcome)).not.toContain(JSON.stringify(hidden).slice(1, -1))
      }
    }
    expect((world.state().yardly as YardlyState).moves).toEqual([])
    world.close()
  })
})

describe('a clock that is wrong', () => {
  const OF_A_MOMENT = Object.entries(WAYS).filter(([name]) => !['a certificate alone', 'a certificate and a password', 'OAuth with the certificate'].includes(name))
  test.each(OF_A_MOMENT)('%s: half a minute is fine, and minutes are said', async (_, way) => {
    const world = freight()
    for (const seconds of [-25, 25]) {
      ahead = seconds * 1000
      expect([seconds, nameOf(await open(way, world).connector.read(call(READ)))]).toEqual([seconds, 'done'])
    }
    for (const [minutes, words] of [[-5, 'ahead'], [7, 'behind']] as const) {
      // the machine of the Runtime is the one that is wrong: what the other side says about the time is right
      const now = () => new Date(Date.now() - minutes * 60_000)
      ahead = 0
      const outcome = await open(way, world, { now }).connector.write(call(MOVE, { number: 'D-1', day: '2027-04-01' }, { key: 'k-1' }))
      expect([minutes, nameOf(outcome)]).toEqual([minutes, expect.stringMatching(/^(refused|not_sent) sign_in_/)])
      expect(wordsOf(outcome)).toContain(`The clock of the Runtime is about ${Math.abs(minutes)} minutes ${words}, and this sign-in holds only for a moment.`)
    }
    expect((world.state().yardly as YardlyState).moves).toEqual([])
    world.close()
  })
})

describe('what the settings say has to be what the system wants', () => {
  test.each<[string, string, Partial<HttpSettings>]>([
    ['another audience', 'a token of RS256', { sign_in: signed_token('RS256', { key_id: signing.rsa.id, audience: 'https://other.example' }) }],
    ['another sender', 'a token of RS256', { sign_in: signed_token('RS256', { key_id: signing.rsa.id, issuer: 'other' }) }],
    ['another name of the key', 'a token of RS256', { sign_in: signed_token('RS256', { key_id: 'other' }) }],
    ['a token that holds too long', 'a token of RS256', { sign_in: signed_token('RS256', { key_id: signing.rsa.id, seconds: 3600 }) }],
    ['another region', 'the signature of AWS', { sign_in: { aws: { service: aws.service, region: 'us-east-1' } } }],
    ['another service', 'the signature of AWS', { sign_in: { aws: { service: 'lambda', region: aws.region } } }],
    ['another text', 'a signature over the body', { sign_in: { signed_body: { ...YARDLY_BODY, over: '{time}.{number}.{method}.{path}.{body}{key_id}' } } }],
    ['another name', 'a digest in the message', { sign_in: { soap_header: { user: 'eve' } } }],
  ])('%s is refused, and the words say that it is the sign-in', async (_, way, settings) => {
    const world = freight()
    const outcome = await open(WAYS[way]!, world, { settings }).connector.write(call(MOVE, { number: 'D-1', day: '2027-04-01' }, { key: 'k-1' }))
    expect(nameOf(outcome)).toBe('refused sign_in_needed')
    expect((world.state().yardly as YardlyState).moves).toEqual([])
    world.close()
  })
  test('a role that is not for us, or that needs another word of its owner', async () => {
    const world = freight()
    const url = urlOf(world)
    for (const more of [{ external_id: 'other-7' }, { role: `${aws.role}-2` }]) {
      const settings = { sign_in: { aws: { service: aws.service, region: aws.region, role: aws.role, external_id: aws.externalId, sts_url: url + aws.stsPath, ...more } } } satisfies Partial<HttpSettings>
      const outcome = await open(WAYS['a role of AWS']!, world, { settings }).connector.write(call(MOVE, { number: 'D-1', day: '2027-04-01' }, { key: 'k-1' }))
      expect([nameOf(outcome), wordsOf(outcome)]).toEqual(['not_sent sign_in_not_possible', expect.stringContaining('(HTTP 403, AccessDenied)')])
    }
    expect(world.calls.some(({ path }) => path.startsWith('/services'))).toBe(false)
    world.close()
  })
  test('a sign-in in the message, and a call that sends none', async () => {
    const world = freight()
    const outcome = await open(WAYS['a digest in the message']!, world).connector.write(call(NOTE, { number: 'D-1', text: 'x' }))
    expect([nameOf(outcome), wordsOf(outcome)]).toEqual(['not_sent bad_operation', expect.stringContaining('this call sends none')])
    expect(world.calls).toEqual([])
    world.close()
  })
})

describe('what is asked for once', () => {
  const asked = (world: World, path: string) => world.calls.filter((one) => one.path === path).length
  test('an access token serves until it ends, and then one more is asked for, whoever calls', async () => {
    const world = freight()
    let now = Date.now()
    const { connector } = open(WAYS['a signed client of OAuth']!, world, { now: () => new Date(now) })
    try {
      await Promise.all(Array.from({ length: 8 }, () => connector.read(call(READ))))
      expect(asked(world, oauth.tokenPath)).toBe(1)
      now += 290_000
      ahead = 290_000
      expect(nameOf(await connector.read(call(READ)))).toBe('done')
      expect(asked(world, oauth.tokenPath)).toBe(2)
    } finally {
      ahead = 0
    }
    world.close()
  })
  test('a token that is taken back early is asked for again, also for a write', async () => {
    const world = freight()
    const { connector } = open(WAYS['a signed client of OAuth']!, world)
    expect(nameOf(await connector.read(call(READ)))).toBe('done')
    await fetch(`${world.url}/_dev/reset`, { method: 'POST' })
    expect(nameOf(await connector.write(call(MOVE, { number: 'D-1', day: '2027-04-01' }, { key: 'k-1' })))).toBe('done')
    expect((world.state().yardly as YardlyState).moves).toHaveLength(1)
    world.close()
  })
  test('a role serves for almost an hour', async () => {
    const world = freight()
    const { connector } = open(WAYS['a role of AWS']!, world)
    await Promise.all(Array.from({ length: 8 }, () => connector.read(call(READ))))
    expect(asked(world, aws.stsPath)).toBe(1)
    world.close()
  })
  test('another key asks anew: nobody gets what another one was given', async () => {
    const world = freight()
    const { connector, connection } = open(WAYS['a signed client of OAuth']!, world)
    expect(nameOf(await connector.read(call(READ)))).toBe('done')
    connection.secret = server.key
    expect(nameOf(await connector.read(call(READ)))).toBe('not_sent sign_in_needed')
    world.close()
  })
})

describe('a certificate on the line', () => {
  const DAY = 86_400_000
  const ALONE = WAYS['a certificate alone']!
  const textOf = ({ certificate, key }: { certificate: string; key: string }) => `${certificate}\n${key}`
  const write = (key: string = randomUUID()) => call(MOVE, { number: 'D-1', day: '2027-04-01' }, { key })
  test('that has ended, or does not hold yet, sends nothing, and the day is said', async () => {
    const world = freight()
    const over = issue('over', { from: new Date(Date.now() - 2 * DAY), until: new Date(Date.now() - 1000) })
    const later = issue('later', { from: new Date(Date.now() + DAY), until: new Date(Date.now() + 2 * DAY) })
    for (const [certificate, words] of [[over, /ended on \d{4}-\d\d-\d\d \d\d:\d\d UTC\. Put a new one/], [later, /holds from .* and the clock of the Runtime says/]] as const)
      for (const outcome of [await open(ALONE, world, { secret: textOf(certificate) }).connector.write(write()), await open(ALONE, world, { secret: textOf(certificate) }).connector.read(call(READ))]) {
        expect([nameOf(outcome), wordsOf(outcome)]).toEqual(['not_sent sign_in_needed', expect.stringMatching(words)])
      }
    expect(world.calls).toEqual([])
    world.close()
  })
  test('that ends today still works', async () => {
    const world = freight()
    const today = issue('today', { from: new Date(Date.now() - DAY), until: new Date(Date.now() + 60_000) })
    expect(nameOf(await open(ALONE, world, { secret: textOf(today) }).connector.write(write()))).toBe('done')
    world.close()
  })
  test('that nobody there knows: a write has surely not happened', async () => {
    const world = freight()
    // it has signed itself
    const { createCertificateDer, derToPem, newRsaKeyPair } = await import('../../../../../../../infra/dev/certificates.ts')
    const pair = newRsaKeyPair()
    const stranger = { key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, certificate: derToPem(createCertificateDer({ commonName: 'eve', organization: 'x', publicKey: pair.publicKey, signingKey: pair.privateKey, notBefore: new Date(Date.now() - DAY), notAfter: new Date(Date.now() + DAY), isCa: false, usage: 'client' } as never)) }
    const { connector } = open(ALONE, world, { secret: textOf(stranger) })
    const wrote = await connector.write(write())
    expect([nameOf(wrote), wordsOf(wrote)]).toEqual(['not_sent sign_in_needed', expect.stringContaining('may not accept the certificate')])
    const read = await connector.read(call(READ))
    expect(wordsOf(read)).toContain('may not accept the certificate')
    expect(world.calls).toEqual([])
    world.close()
  })
  test('of the system itself has to be signed by the authority of the settings', async () => {
    const world = freight()
    const outcome = await open(ALONE, world, { settings: { ca: undefined } }).connector.write(write())
    expect([nameOf(outcome), wordsOf(outcome)]).toEqual(['not_sent not_trusted', expect.stringContaining('The certificate of the system')])
    world.close()
  })
  test('a line that is asked for before the first write, and not before each', async () => {
    const world = freight()
    const { connector } = open(ALONE, world)
    for (let i = 0; i < 3; i++) await connector.write(write())
    expect(world.calls.map(({ method, signIn }) => `${method} ${signIn}`)).toEqual(['HEAD certificate', ...Array<string>(3).fill('POST certificate')])
    world.close()
  })
  test('a system that speaks an older TLS works, and one that speaks none of ours is said', async () => {
    for (const [versions, expected] of [[{ maxVersion: 'TLSv1.2' }, 'done'], [{ minVersion: 'TLSv1.3' }, 'done'], [{ minVersion: 'TLSv1.1', maxVersion: 'TLSv1.1' }, 'not_sent']] as const) {
      const old = await startFakeBusiness({ port: 0, tlsPort: 0, tlsVersions: versions })
      const outcome = await connected({ url: `${old.tlsUrl}/yardly`, ca, sign_in: 'none', client_certificate: true }, ALONE.secret).connector.write(call(MOVE, { number: 'D-4701', day: '2027-04-01' }, { key: 'k-1' }))
      expect([versions, outcome.kind]).toEqual([versions, expected])
      if (expected !== 'done') expect(wordsOf(outcome)).toMatch(/TLS 1\.2|TLS/)
      expect((old.state().yardly as YardlyState).moves).toHaveLength(expected === 'done' ? 1 : 0)
      await old.stop()
    }
  })
  test('with its key locked with a password, in every form', async () => {
    const world = freight()
    const { createPrivateKey } = await import('node:crypto')
    const locked = createPrivateKey(client.key).export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'open-it' }) as string
    const secretOf = (password?: string) => JSON.stringify({ certificate: client.certificate, certificate_key: locked, ...(password !== undefined && { certificate_password: password }) })
    expect(nameOf(await open(ALONE, world, { secret: secretOf('open-it') }).connector.read(call(READ)))).toBe('done')
    for (const [password, words] of [[undefined, 'is locked with a password, and none is there'], ['something', 'is locked with another password']] as const) {
      const outcome = await open(ALONE, world, { secret: secretOf(password) }).connector.read(call(READ))
      expect([nameOf(outcome), wordsOf(outcome)]).toEqual(['not_sent bad_secret', expect.stringContaining(words)])
    }
    world.close()
  })
})
