/**
 * An administrator sets up a system over HTTP on a page (CNX-13, #2021), over the routes of the real program and against Yardly, which checks each
 * way to sign in strictly (infra/dev/fake-business/yardly-sign-ins.ts): what is saved works at once, and a secret that does not fit is never kept.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { listSecrets } from '@nexgile/agent-runtime/store'
import { startFakeBusiness, YARDLY_SIGN_INS, yardlyKeys, type FakeBusiness, type World } from '../../../../infra/dev/fake-business.ts'
import type { PartsBase, Program } from '../program.ts'
import type { Off } from './all-parts.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'
import { DELIVERIES, delivery as deliveryOf } from './yardly-things.ts'

setDefaultTimeout(120_000)

const AREA = '/api/v1/areas/finance'
const DAY = 24 * 3_600_000
const { ca, client, signing, issue } = yardlyKeys()
const { token, oauth, aws, signedBody, soap } = YARDLY_SIGN_INS
let business: FakeBusiness
let world: World
let t: TestInstallation
let program: Program
let ada: TestCaller
let max: TestCaller

const PARTS = ({ areaSettingsPart, actions }: PartsBase) => [areaSettingsPart, actions]
const start = (features: Parameters<typeof withFeatures> = ['connections', 'settings'], lines = '    connectionHosts: [127.0.0.1, localhost]\n', off: Off = []) =>
  t.start({ parts: PARTS, fetch: undefined }, t.settings((text) => withFeatures(...features)(text).replace(/^( {2}finance:\n)/m, `$1${lines}`), off))

beforeAll(async () => {
  business = await startFakeBusiness({ port: 0, tlsPort: 0 })
  world = business.openWorld({ yardly: { deliveries: DELIVERIES } })
  t = await createInstallation()
  program = await start()
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await business?.stop()
})

const plain = () => world.urls.yardly!
const encrypted = () => plain().replace(business.url, business.tlsUrl!)
const api = async (method: string, path: string, body?: unknown, who = ada, by = program) => {
  const { status, body: said } = await call(by, who, method, `${AREA}${path}`, body)
  return { status, ...said }
}
const get = (name: string, who = ada) => api('GET', `/connections/${name}`, undefined, who)
const save = async (name: string, settings: object, secret: object | null, more: object = {}, who = ada) =>
  api('PUT', `/connections/${name}`, { kind: 'http', settings, secret, test: false, replaces: (await get(name)).change ?? null, reason: 'We need the deliveries', ...more }, who)
async function agree(name: string) {
  const asked = (await api('GET', '/settings/proposals', undefined, max)).proposals.find((one: { name: string }) => one.name === `connections.${name}`)
  return api('POST', `/settings/proposals/${asked.id}/approve`, { digest: asked.digest }, max)
}
const takeAway = async (name: string) => api('POST', `/settings/connections.${name}/back`, { to: 0, replaces: (await get(name)).change, reason: 'Not needed' })
/** What an agent would get for a read of this connection. */
const delivery = (name: string, by = program): Promise<string> => deliveryOf(by, 'finance', name)
const seenSince = (count: number): string[] => [...new Set<string>(world.calls.slice(count).filter(({ path }) => path.includes('/services/')).map(({ signIn }) => signIn))]
const kept = async (name: string) => (await program.runtime.store.inArea('finance', (tx) => listSecrets(tx))).filter((one) => one.name === name).length

const shown = { certificate: client.certificate, certificate_key: client.key }
interface Way {
  settings(): object
  secret: Record<string, string>
  seen: string
  parts: string[]
}
const WAYS: Record<string, Way> = {
  certificate: { settings: () => ({ url: encrypted(), ca, client_certificate: true, sign_in: 'none' }), secret: shown, seen: 'certificate', parts: ['certificate', 'certificate_key?', 'certificate_password?'] },
  token: { settings: () => ({ url: plain(), sign_in: { signed_token: { algorithm: 'ES256', key_id: signing.ec.id, issuer: token.issuer, audience: token.audience } } }), secret: { key: signing.ec.pem }, seen: 'bearer', parts: ['key', 'key_password?'] },
  oauth: { settings: () => ({ url: plain(), sign_in: { oauth: { token_url: plain() + oauth.tokenPath, client_id: oauth.clientId, signed: { as: 'client', algorithm: 'PS256', key_id: signing.rsa.id } } } }), secret: { key: signing.rsa.pem }, seen: 'bearer', parts: ['key', 'key_password?'] },
  aws: { settings: () => ({ url: plain(), sign_in: { aws: { service: aws.service, region: aws.region, role: aws.role, external_id: aws.externalId, sts_url: plain() + aws.stsPath } } }), secret: { access_key_id: aws.accessKeyId, secret_access_key: aws.secretAccessKey }, seen: 'aws', parts: ['access_key_id', 'secret_access_key', 'session_token?'] },
  body: { settings: () => ({ url: plain(), sign_in: { signed_body: { header: 'X-Yardly-Signature', value: 'sha256={signature}', over: '{time}.{number}.{method}.{path_and_query}.{body}', key_id: signedBody.keyId, headers: { 'X-Yardly-Time': '{time}', 'X-Yardly-Number': '{number}', 'X-Yardly-Key': '{key_id}' } } } }), secret: { key: signedBody.key }, seen: 'signed', parts: ['key'] },
  // it signs in inside of the message, where the door of Yardly does not look
  soap: { settings: () => ({ url: plain(), sign_in: { soap_header: { user: soap.user, seconds: 60 } } }), secret: { password: soap.password }, seen: 'none', parts: ['password'] },
}

describe('what somebody sets up on the page', () => {
  test.each(Object.entries(WAYS))('%s: is saved with its secret, and an agent reads with it in the same moment', async (name, { settings, secret, seen, parts }) => {
    const before = world.calls.length
    expect(await save(name, settings(), secret)).toMatchObject({ status: 200, state: 'changed', number: expect.any(Number), proposal: null, secret: 'kept' })
    expect(await delivery(name)).toBe('W-77')
    expect(seenSince(before)).toEqual([seen])
    const said = await get(name)
    expect(said).toMatchObject({ kind: 'http', from: 'page', settings: settings(), secret: 'kept', test: false, change: expect.any(Number), certificateProblem: null, timeZone: expect.any(String) })
    expect(said.parts.map(({ name: part, isRequired }: { name: string; isRequired: boolean }) => (isRequired ? part : `${part}?`))).toEqual(parts)
    if (name === 'certificate') expect(said.certificate).toMatchObject({ name: expect.any(String), issuer: expect.any(String), until: expect.any(String) })
    else expect(said.certificate).toBeNull()
  })

  test('holds in another copy of the program within five seconds', async () => {
    const second = await start()
    expect(await delivery('certificate', second)).toBe('W-77')
    await save('late', WAYS.soap!.settings(), WAYS.soap!.secret)
    await until('the other copy knows it', async () => (await delivery('late', second)) === 'W-77', 5_000)
    await second.stop()
  })

  test('another secret takes the place of the first one, in its parts or as one text', async () => {
    await save('again', { ...WAYS.certificate!.settings() }, shown)
    const next = issue('next', { from: new Date(Date.now() - DAY), until: new Date(Date.now() + 90 * DAY) })
    expect(await api('PUT', '/connections/again/secret', { parts: { certificate: next.certificate, certificate_key: next.key } })).toMatchObject({ status: 200, wasCut: false })
    expect((await get('again')).certificate).toMatchObject({ name: 'next' })
    expect(await delivery('again')).toBe('W-77')
    expect(await api('PUT', '/connections/again/secret', { value: JSON.stringify(shown) })).toMatchObject({ status: 200 })
    expect(await delivery('again')).toBe('W-77')
  })

  test('where it leads and how it signs in needs a second administrator, and the secret is asked for again then', async () => {
    await save('moved', WAYS.soap!.settings(), WAYS.soap!.secret)
    expect(await save('moved', { ...WAYS.soap!.settings(), at_once: 2 }, null)).toMatchObject({ state: 'changed', secret: 'kept' })
    expect(await delivery('moved')).toBe('W-77')
    // it is held to the new settings, and not kept: nobody has agreed to them yet
    expect(await save('moved', WAYS.token!.settings(), WAYS.token!.secret)).toMatchObject({ state: 'waits', number: null, proposal: expect.any(String) })
    expect((await get('moved')).settings.sign_in).toHaveProperty('soap_header')
    expect(await delivery('moved')).toBe('W-77')
    expect(await agree('moved')).toMatchObject({ state: 'changed' })
    expect(await delivery('moved')).toStartWith('not_sent no_s')
    expect([await kept('moved'), (await get('moved')).secret]).toEqual([0, 'missing'])
    expect(await api('PUT', '/connections/moved/secret', { parts: WAYS.token!.secret })).toMatchObject({ status: 200 })
    expect(await delivery('moved')).toBe('W-77')
  })

  test('a password that only the system can judge is kept, and the agent hears that it is wrong', async () => {
    expect(await save('wrong', WAYS.soap!.settings(), { password: 'another-made-up-word' })).toMatchObject({ status: 200, secret: 'kept' })
    expect(await delivery('wrong')).toMatch(/its password is wrong/)
  })

  test('is taken away with its secret', async () => {
    await save('short', WAYS.soap!.settings(), WAYS.soap!.secret)
    expect(await takeAway('short')).toMatchObject({ state: 'changed' })
    expect([(await get('short')).status, await delivery('short'), await kept('short')]).toEqual([404, 'no connection', 0])
  })
})

describe('a secret that does not fit', () => {
  const refused = async (settings: object, secret: Record<string, string>) => {
    const { status, error } = await save('never', settings, secret)
    expect((await get('never')).status).toBe(404)
    const said = JSON.stringify(error)
    for (const value of Object.values(secret).flatMap((text) => text.split('\n')).filter((line) => line.length > 5 && !line.startsWith('-----'))) expect(said).not.toContain(value)
    return { status, reason: error?.reason, fields: error?.fields }
  }
  const wrong = (field: string, words: RegExp) => ({ status: 400, reason: 'wrong_secret', fields: [{ field, message: expect.stringMatching(words) }] })
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
  const locked = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'made-up-word' }) as string

  test('is said before anything is saved: a missing part, another key, a locked one, one of another kind', async () => {
    const { certificate, token: signed } = WAYS
    expect(await refused(certificate!.settings(), {})).toEqual(wrong('secret.certificate', /^is missing$/))
    expect(await refused(certificate!.settings(), { ...shown, token: 'x' })).toEqual(wrong('secret.token', /^is nothing that this way/))
    expect(await refused(certificate!.settings(), { certificate: client.certificate })).toEqual(wrong('secret', /has no private key as PEM/))
    expect(await refused(certificate!.settings(), { certificate: client.certificate, certificate_key: rsa })).toEqual(wrong('secret', /belongs to no certificate/))
    expect(await refused(signed!.settings(), { key: rsa })).toEqual(wrong('secret', /no key for ES256/))
    expect(await refused(signed!.settings(), { key: locked })).toEqual(wrong('secret', /locked with a password, and none is there/))
    expect(await refused(signed!.settings(), { key: locked, key_password: 'nobody-gave-this' })).toEqual(wrong('secret', /locked with another password/))
    expect(await refused(signed!.settings(), { key: 'hello' })).toEqual(wrong('secret', /has no private key/))
    expect(await save('never', signed!.settings(), { key: locked, key_password: 'made-up-word' })).toMatchObject({ status: 200, secret: 'kept' })
    await takeAway('never')
  })

  test('a certificate that has ended or does not hold yet is not taken', async () => {
    const at = (from: number, until: number) => {
      const { certificate, key } = issue('other', { from: new Date(Date.now() + from * DAY), until: new Date(Date.now() + until * DAY) })
      return { certificate, certificate_key: key }
    }
    expect(await refused(WAYS.certificate!.settings(), at(-400, -1))).toEqual(wrong('secret', /^The certificate ended on \d{4}-\d\d-\d\d\. Give one that still holds\.$/))
    expect(await refused(WAYS.certificate!.settings(), at(2, 90))).toEqual(wrong('secret', /holds from/))
  })

  test('the settings are looked at first, and their mistakes are said by the names in the request', async () => {
    expect(await refused({ url: plain(), sign_in: { aws: { service: 'execute-api', region: 'Frankfurt' } } }, {})).toMatchObject({ status: 400, reason: 'not_usable', fields: [{ field: expect.stringMatching(/^settings\.sign_in/) }] })
    expect(await refused({ url: 'https://169.254.169.254/latest', sign_in: 'none' }, {})).toMatchObject({ status: 400, reason: 'not_usable', fields: [{ field: 'settings.url' }] })
    expect(await refused({ url: plain(), sign_in: { aws: { service: 'execute-api', region: 'eu-central-1', access: 'machine' } } }, {})).toMatchObject({ status: 400, fields: [{ field: 'settings.sign_in.aws.access' }] })
  })

  test('of a ready system, only the field that is wrong is said, and not also that the secret is missing which was given', async () => {
    const box = (enterprise?: string, sign_in: unknown = { program: { client_id: 'made-up' } }) => ({ app: 'box', sign_in, ...(enterprise !== undefined && { fields: { enterprise } }) })
    const more = { kind: 'app', test: false, replaces: null }
    for (const secret of [{ client_secret: 'made-up-secret-of-box' }, null]) {
      for (const settings of [box(), box('no number'), { ...box('4711001'), actions: ['no_such_action'] }]) {
        const { status, error } = await save('never', settings, secret, more)
        const field = settings.fields?.enterprise === '4711001' ? expect.stringMatching(/^settings\.actions/) : 'settings.fields.enterprise'
        expect({ status, reason: error.reason, fields: error.fields.map((one: { field: string }) => one.field) }).toEqual({ status: 400, reason: 'not_usable', fields: [field] })
      }
    }
    // whoever writes a way to sign in that is none hears that
    expect((await save('never', box('4711001', 'by_hand'), { client_secret: 'x' }, more)).error.fields.map((one: { field: string }) => one.field)).toEqual([expect.stringMatching(/^settings\.sign_in/)])
    expect((await get('never')).status).toBe(404)
  })

  test('the same request twice is one change, and the secret of the second one counts', async () => {
    const settings = WAYS.soap!.settings()
    const first = await save('twice', settings, { password: 'mistyped' }, { replaces: null })
    expect(first).toMatchObject({ state: 'changed', secret: 'kept' })
    expect(await delivery('twice')).not.toBe('W-77')
    expect(await save('twice', settings, WAYS.soap!.secret, { replaces: null })).toMatchObject({ state: 'changed', number: first.number, secret: 'kept' })
    expect(await delivery('twice')).toBe('W-77')
  })

  test('also not later, in the place of a good one', async () => {
    await save('good', WAYS.certificate!.settings(), shown)
    expect(await api('PUT', '/connections/good/secret', { parts: { certificate: client.certificate, certificate_key: rsa } })).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'value' }] } })
    expect(await api('PUT', '/connections/good/secret', { parts: {} })).toMatchObject({ status: 400, error: { reason: 'wrong_secret', fields: [{ field: 'parts.certificate' }] } })
    expect(await delivery('good')).toBe('W-77')
  })
})

describe('a new secret, and the one before that goes on for a while', () => {
  const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString()
  const put = (name: string, secret: Record<string, string>, times: object = {}) => api('PUT', `/connections/${name}/secret`, { parts: secret, ...times })
  const NEXT = { access_key_id: 'MADEUPYARDLYKEY00002', secret_access_key: 'made-up/next+secret+of+an+access+key' }
  const troubles = async (code: string) => (await api('GET', '/troubles')).troubles.filter((one: { code: string }) => one.code === code)
  const timesOf = async (name: string) => { const { endsAt, oldUntil, mayGoOn } = await get(name); return { endsAt, oldUntil, mayGoOn } }

  test('the system does not know the new one yet: every call works, the operators hear of it, and with the end of the old one the calls stop', async () => {
    expect(await save('keys', WAYS.aws!.settings(), WAYS.aws!.secret)).toMatchObject({ status: 200, secret: 'kept' })
    expect(await timesOf('keys')).toEqual({ endsAt: null, oldUntil: null, mayGoOn: true })
    const [endsAt, oldUntil] = [inDays(90), inDays(7)]
    expect(await put('keys', NEXT, { endsAt, oldUntil })).toMatchObject({ status: 200, wasCut: false })
    expect(await timesOf('keys')).toEqual({ endsAt, oldUntil, mayGoOn: true })
    const listed = (await api('GET', '/connections')).connections.find((one: { name: string }) => one.name === 'keys')
    expect(listed.secret.kept).toMatchObject({ endsAt, oldUntil })
    expect(await Promise.all(Array.from({ length: 5 }, () => delivery('keys')))).toEqual(Array(5).fill('W-77'))
    await until('the operators hear of it', async () => (await troubles('secret.new_refused')).length === 1)
    expect((await troubles('secret.new_refused'))[0]).toMatchObject({ about: { secret: 'keys' }, message: expect.stringContaining('"keys"') })

    expect(await api('DELETE', '/connections/keys/secret/old')).toMatchObject({ status: 204 })
    expect((await api('DELETE', '/connections/keys/secret/old')).status).toBe(404)
    // no call signs in with that one any more, so the news is over
    expect(await troubles('secret.new_refused')).toEqual([])
    expect([await timesOf('keys'), await delivery('keys')]).toEqual([{ endsAt, oldUntil: null, mayGoOn: true }, expect.stringMatching(/^not_sent sign_in_needed/)])
    // the right one again, and nothing of before beside it
    expect(await put('keys', WAYS.aws!.secret)).toMatchObject({ status: 200 })
    expect([await timesOf('keys'), await delivery('keys')]).toEqual([{ endsAt: null, oldUntil: null, mayGoOn: true }, 'W-77'])
    expect((await api('GET', '/connections/keys/changes')).changes.map(({ what }: { what: string }) => what)).toEqual(['secret_stored', 'old_secret_ended', 'secret_stored', 'secret_stored', 'added'])
  })

  test('its end is given with it or later, and a certificate says its own', async () => {
    const soon = issue('soon', { from: new Date(Date.now() - DAY), until: new Date(Date.now() + 30 * DAY) })
    const parts = { certificate: soon.certificate, certificate_key: soon.key }
    expect(await save('dated', WAYS.certificate!.settings(), parts, { secretEndsAt: inDays(400) })).toMatchObject({ status: 200 })
    const own = (await get('dated')).certificate.until
    expect((await timesOf('dated')).endsAt).toBe(own)
    const sooner = inDays(3)
    const setEnd = (endsAt: string | null, more: object = {}, name = 'dated') => api('PUT', `/connections/${name}/secret/end`, { endsAt, ...more })
    expect([(await setEnd(sooner)).status, (await timesOf('dated')).endsAt]).toEqual([204, sooner])
    expect([(await setEnd(null)).status, (await timesOf('dated')).endsAt]).toEqual([204, own])
    expect(await setEnd(inDays(-1))).toMatchObject({ status: 400, error: { fields: [{ field: 'endsAt', message: 'is over already' }] } })
    for (const wrong of ['tomorrow', 7, '2027-13-01T00:00:00Z', undefined]) expect([wrong, (await setEnd(wrong as string)).status]).toEqual([wrong, 400])
    // two administrators at the same moment: one of them is told, and the same once more is not a change of somebody else (#2215)
    const wishes = [inDays(5), inDays(6)]
    const answers = await Promise.all(wishes.map((wish) => setEnd(wish, { was: own })))
    expect(answers.map(({ status }) => status).toSorted()).toEqual([204, 409])
    expect(answers.find(({ status }) => status === 409)).toMatchObject({ error: { reason: 'changed' } })
    const first = wishes[answers.findIndex(({ status }) => status === 204)]!
    expect([(await timesOf('dated')).endsAt, (await setEnd(first, { was: own })).status, (await setEnd(null, { was: first })).status, (await timesOf('dated')).endsAt]).toEqual([first, 204, 204, own])
    expect([(await setEnd(sooner, { part: 'other' })).status, (await setEnd(sooner, {}, 'nothing')).status]).toEqual([404, 404])
    expect(await save('dated-too', WAYS.body!.settings(), WAYS.body!.secret, { secretEndsAt: inDays(-1) })).toMatchObject({ status: 400, error: { fields: [{ field: 'secretEndsAt' }] } })
    expect((await get('dated-too')).status).toBe(404)
    expect(await save('dated-too', WAYS.body!.settings(), WAYS.body!.secret, { secretEndsAt: sooner })).toMatchObject({ status: 200 })
    expect((await timesOf('dated-too')).endsAt).toBe(sooner)
  })

  test('a password has no one before beside it, and times that cannot be are said with their field', async () => {
    await save('one', WAYS.soap!.settings(), WAYS.soap!.secret)
    expect((await timesOf('one')).mayGoOn).toBe(false)
    expect(await put('one', { password: 'another' }, { oldUntil: inDays(7) })).toMatchObject({ status: 400, error: { fields: [{ field: 'oldUntil' }] } })
    await save('two', WAYS.body!.settings(), WAYS.body!.secret)
    for (const [field, value] of [['oldUntil', inDays(91)], ['oldUntil', inDays(-1)], ['endsAt', inDays(-1)], ['oldUntil', 'soon']]) expect(await put('two', { key: 'another-key' }, { [field!]: value })).toMatchObject({ status: 400, error: { fields: [{ field }] } })
    expect([await delivery('one'), await delivery('two')]).toEqual(['W-77', 'W-77'])
  })

  test('nobody but an administrator changes them, and not in an area without the part', async () => {
    const otto = await addPerson(program, 'Otto T.', { finance: ['operator', 'builder', 'auditor'] })
    for (const [method, path, body] of [['PUT', 'end', { endsAt: null }], ['DELETE', 'old', undefined]] as const) expect((await api(method, `/connections/two/secret/${path}`, body, otto)).status).toBe(403)
    const without = await start(['settings'], '', ['connections'])
    expect((await api('PUT', '/connections/two/secret/end', { endsAt: null }, ada, without)).status).toBe(404)
    expect((await api('DELETE', '/connections/two/secret/old', undefined, ada, without)).status).toBe(404)
    await without.stop()
  })
})

describe('who may', () => {
  test('an administrator changes, operators and auditors read, and nobody else sees where it leads', async () => {
    const [operator, auditor, builder, approver] = await Promise.all(['operator', 'auditor', 'builder', 'approver'].map((role) => addPerson(program, role, { finance: [role] })))
    const other = await addPerson(program, 'Gus', { sales: ['administrator'] })
    const body = { kind: 'http', settings: WAYS.soap!.settings(), secret: null, test: false, replaces: null, reason: 'x' }
    const of = async (who: TestCaller) => [(await get('soap', who)).status, (await api('GET', '/connection-forms', undefined, who)).status, (await api('PUT', '/connections/theirs', body, who)).status]
    expect(await Promise.all([ada, operator!, auditor!, builder!, approver!, other].map(of))).toEqual([[200, 200, 200], [200, 403, 403], [200, 403, 403], [403, 403, 403], [403, 403, 403], [404, 404, 404]])
  })

  test('the form names every way, and what it says fits the settings', async () => {
    const { forms } = await api('GET', '/connection-forms')
    const http = forms.find(({ kind }: { kind: string }) => kind === 'http')
    expect(http.signIn.map(({ way }: { way: string }) => way)).toContain('signed_token')
    expect(http.fields[0]).toEqual({ name: 'url', type: 'text', isRequired: true, longest: 2000 })
  })

  test('a body with a mistake: which field it is', async () => {
    const good = { kind: 'http', settings: {}, secret: null, test: false, replaces: null, reason: 'x' }
    for (const [change, field] of [[{ kind: 'ftp' }, 'kind'], [{ settings: 'x' }, 'settings'], [{ secret: 'x' }, 'secret'], [{ secret: { a: 1 } }, 'secret.a'], [{ test: 1 }, 'test'], [{ replaces: 0 }, 'replaces'], [{ reason: ' ' }, 'reason'], [{ more: 1 }, 'body']] as const) {
      const { status, error } = await api('PUT', '/connections/x', { ...good, ...change })
      expect([field, status, error?.fields?.[0]?.field]).toEqual([field, 400, field])
    }
    expect(await api('PUT', '/connections/X_1', good)).toMatchObject({ status: 400 })
  })
})

test('two administrators at the same moment: the second one hears that somebody was faster', async () => {
  await save('both', WAYS.soap!.settings(), WAYS.soap!.secret)
  const { change } = await get('both')
  const answers = await Promise.all([ada, max].map((who, at) => save('both', { ...WAYS.soap!.settings(), at_once: at + 2 }, null, { replaces: change, reason: `By ${at}` }, who)))
  expect(answers.map(({ status }) => status).sort()).toEqual([200, 409])
  expect(answers.find(({ status }) => status === 409)!.error.reason).toBe('behind')
})

test('in an area without the switches nothing of it is there', async () => {
  const without = await start(['settings'], '', 'as-written')
  expect([(await api('GET', '/connection-forms', undefined, ada, without)).status, (await api('GET', '/connections/soap', undefined, ada, without)).status]).toEqual([404, 404])
  await without.stop()
  const alone = await start(['connections'], undefined, ['settings'])
  expect(await api('PUT', '/connections/own', { kind: 'http', settings: WAYS.soap!.settings(), secret: null, test: false, replaces: null, reason: 'x' }, ada, alone)).toMatchObject({ status: 409, error: { reason: 'only_in_file' } })
  await alone.stop()
})

test('no secret stands in an answer, in the log or in the database', async () => {
  const secrets = [client.key, signing.ec.pem, signing.rsa.pem].map((pem) => pem.split('\n')[2]!).concat(aws.secretAccessKey, signedBody.key, soap.password)
  const names = (await api('GET', '/connections')).connections.map(({ name }: { name: string }) => name)
  expect(names).toContain('soap')
  const answers = await Promise.all([...names.map((name: string) => get(name)), api('GET', '/settings'), api('GET', '/settings/changes'), api('GET', '/connections')])
  const tables = (await t.owner`select table_schema as schema, table_name as name from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')`) as Array<{ schema: string; name: string }>
  const rows = await Promise.all(tables.map(({ schema, name }) => t.owner.unsafe(`select row_to_json(one)::text as row from "${schema}"."${name}" one`)))
  const all = JSON.stringify([answers, t.lines, rows])
  expect(all).toContain('connections.soap')
  for (const secret of secrets) expect(all.includes(secret)).toBe(false)
})
