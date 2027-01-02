/**
 * The page for a connection over HTTP (CNX-13) in two places: the Runtime makes the form from the schema that checks the settings, and the Console turns what a
 * person types into settings, and settings into the form again. The real form is taken here, so a field that comes into the schema without words on the page is
 * seen. The Console imports only types of the Runtime, so this test stands here.
 */
import { describe, expect, test } from 'bun:test'
import {
  CERTIFICATE, claimOf, claimText, type Draft, draftOf, emptyDraft, ENTRA, fieldsOfPlace, fieldsOfWay, type Form, type FormField, formOf, inOrder, isOtherClient, leadsElsewhere, NAME, partsIn, placeOf, problemsOf, settingsOf, SHOWS_CERTIFICATE, waysOf, YES,
} from '../../apps/agent-console/src/http-services/form.ts'
import { choiceWords, fieldWords, partWords, wayWords } from '../../apps/agent-console/src/http-services/words.ts'
import { LOCALES } from '../../apps/agent-console/src/i18n/all.ts'
import { connectionForms } from '../../packages/agent-runtime/src/connectors/forms.ts'
import { HttpSettingsSchema } from '../../packages/agent-runtime/src/connectors/http/settings.ts'

/** Over the line, as the page gets it. */
const form: Form = formOf(JSON.parse(JSON.stringify(connectionForms())), 'http')!
type Settings = ReturnType<typeof settingsOf>

const URL = 'https://api.yardly.example/v1/'
const TOKEN = { algorithm: 'ES256', key_id: 'ours-1', issuer: 'nexgile', subject: 'agents', audience: 'https://api.yardly.example', seconds: 60, certificate_as: 'x5c' }
const ENTRA_OF = 'https://login.microsoftonline.com/house.example/oauth2/v2.0/token'
/** One of each way with every field that it has. */
const FULL: Record<string, Settings> = {
  basic: { url: URL, sign_in: { basic: { user: 'agents' } } },
  entra: { url: URL, sign_in: { oauth: { token_url: ENTRA_OF, client_id: '7d1', scope: 'api://yard/.default', signed: { as: 'client', algorithm: 'PS256', certificate_as: 'x5t#S256' } } } },
  [CERTIFICATE]: { url: URL, sign_in: 'none', client_certificate: true },
  signed_token: { url: URL, sign_in: { signed_token: { ...TOKEN, claims: { tier: 3, live: true, number: '3', word: 'three', quoted: '"3"', groups: ['a', 'b'], empty: '' } } } },
  aws: { url: URL, sign_in: { aws: { service: 'execute-api', region: 'eu-central-1', role: 'arn:aws:iam::123456789012:role/agents', external_id: 'house-7', sts_url: 'https://sts.eu-central-1.amazonaws.com' } } },
  bearer: { url: URL, sign_in: 'bearer' },
  header: { url: URL, sign_in: { header: 'X-Api-Key' }, client_certificate: true },
  key_as_user: { url: URL, sign_in: 'key_as_user' },
  oauth: { url: URL, sign_in: { oauth: { token_url: 'https://id.yardly.example/token', client_id: 'agents', scope: 'orders', audience: 'yard', client_in: 'body', signed: { ...TOKEN, as: 'grant', claims: { a: 'b' } } } } },
  person: { url: URL, sign_in: { person: { token_url: 'https://id.yardly.example/token', authorize_url: 'https://id.yardly.example/authorize', client_id: 'agents', scope: 'orders' } } },
  signed_body: {
    url: URL,
    sign_in: { signed_body: { header: 'X-Signature', value: 'v1={signature}', over: '{time}\n{body}', digest: 'sha512', written: 'base64', key_is: 'hex', key_id: 'ours', headers: { 'X-Time': '{time}', 'X-Key': '{key_id}' }, time_as: 'iso' } },
  },
  soap_header: { url: URL, sign_in: { soap_header: { user: 'Jörg Yard', password_as: 'text', seconds: 300 } } },
  none: { url: URL, sign_in: 'none' },
}
const EVERYWHERE: Settings = { tls: 'verify', ca: '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n', openapi: 'https://api.yardly.example/openapi.json', test_path: '/orders?limit=1', at_once: 4, per_second: 10 }

const draft = (way: string, values: Draft['values'] = {}, pairs: Draft['pairs'] = {}): Draft => ({ way, values, pairs, test: false })
/** Every field with its place, also those inside of a group. */
const flat = (fields: readonly FormField[], place = ''): Array<{ place: string; field: FormField }> =>
  fields.flatMap((field) => {
    const here = place === '' ? field.name : `${place}.${field.name}`
    return [{ place: here, field }, ...flat((field.fields ?? []) as FormField[], here)]
  })
const allFields = [...flat(fieldsOfPlace(form)), ...waysOf(form).flatMap((way) => flat(fieldsOfWay(form, way), way))]

describe('every setting has its place on the page', () => {
  test('there is a tab for each way of the schema, with Entra and the certificate, and the target picture has the first five', () => {
    expect(waysOf(form)).toEqual(Object.keys(FULL))
    expect(waysOf({ ...form, signIn: [...form.signIn, { way: 'later', isOne: false, fields: [] }] }).at(-1)).toBe('later')
  })
  test('each way, field, choice and part of a secret has words in both languages', () => {
    const missing: string[] = []
    const has = (what: string, key: string | null | undefined): void => {
      if (!key || !Object.values(LOCALES).every((texts) => (texts as Record<string, string>)[key])) missing.push(what)
    }
    for (const way of waysOf(form)) for (const key of Object.values(wayWords(way))) has(way, key)
    for (const { place, field } of allFields) {
      has(place, fieldWords(place).label)
      // null: it is called the same in every language, such as RS256
      for (const choice of field.choices ?? []) if (choiceWords(place, choice) !== null) has(`${place}: ${choice}`, choiceWords(place, choice))
    }
    for (const settings of Object.values(FULL)) for (const part of partsIn(form, draftOf(form, settings, false))) has(part.name, partWords(part).label)
    expect(missing).toEqual([])
  })
  test('what these words do not know has its own name there, and nothing of an object passes for a word', () => {
    expect([wayWords('later').label, fieldWords('aws.later').label, partWords({ name: 'later', isLong: false }).label]).toEqual([null, null, null])
    expect([choiceWords('tls', 'later'), choiceWords('later', 'x')]).toEqual([undefined, undefined])
  })
})

describe('settings become a form, and the form becomes the same settings', () => {
  for (const [way, settings] of Object.entries(FULL)) {
    test(way, () => {
      for (const given of [settings, { ...EVERYWHERE, ...settings }]) {
        expect(HttpSettingsSchema.safeParse(given).error?.issues ?? []).toEqual([])
        const shown = draftOf(form, given, true)
        expect([shown.way, shown.test]).toEqual([way, true])
        expect([...problemsOf(form, shown)]).toEqual([])
        expect(settingsOf(form, shown)).toEqual(given)
      }
    })
  }
  test('a service inside of the house, without encryption', () => {
    const settings = { url: 'http://yard.house.example/', sign_in: 'none', tls: 'off', openapi: '/openapi.json' }
    expect(HttpSettingsSchema.safeParse(settings).success).toBe(true)
    expect(settingsOf(form, draftOf(form, settings, false))).toEqual(settings)
  })
  test('Entra with a secret has no field for a certificate, and OAuth that says more than Entra asks stays OAuth', () => {
    const oauth = { token_url: ENTRA_OF, client_id: '7d1', scope: 'api://yard/.default' }
    const wayIs = (given: object): string => {
      const settings = { url: URL, sign_in: { oauth: given } }
      const shown = draftOf(form, settings, false)
      expect(settingsOf(form, shown)).toEqual(settings)
      return shown.way
    }
    expect(wayIs(oauth)).toBe(ENTRA)
    expect(wayIs({ ...oauth, audience: 'yard' })).toBe('oauth')
    expect(wayIs({ ...oauth, signed: { as: 'client', algorithm: 'RS256' } })).toBe('oauth')
    expect(wayIs({ ...oauth, token_url: ENTRA_OF.replace('house.example', 'a/b') })).toBe('oauth')
    expect(wayIs({ ...oauth, token_url: ENTRA_OF.replace('microsoftonline.com', 'microsoftonline.us') })).toBe('oauth')
    expect(wayIs({ token_url: ENTRA_OF, client_id: '7d1' })).toBe('oauth')
  })
  test('settings of a file without a way to sign in are shown as "nothing"', () => {
    expect(draftOf(form, { url: URL }, false).way).toBe('none')
  })
  test('a value of a claim keeps what it is: a number, a text that looks like one, and a list', () => {
    for (const value of [3, '3', true, 'true', 'null', '"x"', 'plain', '', ' 3 ', '[1]', ['a'], '{"a":1}', 'ü"\\']) expect([value, claimOf(claimText(value))]).toEqual([value, value])
    expect([claimText('plain'), claimText('3'), claimText(3), claimText('')]).toEqual(['plain', '"3"', '3', ''])
  })
})

describe('what a person has typed', () => {
  test('only the fields of the way that is chosen go out, without spaces at their ends', () => {
    const typed = draft('basic', { url: `  ${URL} `, 'basic.user': ' agents ', 'aws.region': 'eu-central-1', [SHOWS_CERTIFICATE]: '', openapi: '  ', at_once: ' 4 ' })
    expect(settingsOf(form, typed)).toEqual({ url: URL, sign_in: { basic: { user: 'agents' } }, at_once: 4 })
    expect(settingsOf(form, { ...typed, way: 'none' })).toEqual({ url: URL, sign_in: 'none', at_once: 4 })
  })
  test('a choice that must be made goes out as the first one, which the page shows, and any other only when somebody chose', () => {
    expect(settingsOf(form, draft('signed_token', { url: URL }))).toEqual({ url: URL, sign_in: { signed_token: { algorithm: 'RS256' } } })
    expect(settingsOf(form, draft('oauth', { url: URL, 'oauth.signed': YES })).sign_in).toEqual({ oauth: { signed: { algorithm: 'RS256', as: 'client' } } })
    expect(settingsOf(form, draft('oauth', { url: URL, 'oauth.signed': '', 'oauth.signed.key_id': 'x' })).sign_in).toEqual({ oauth: {} })
  })
  test('the tenant of Entra stands in the address, and cannot lead anywhere else', () => {
    const of = (tenant: string) => draft(ENTRA, { url: URL, 'entra.tenant': tenant, 'entra.client_id': 'c', 'entra.scope': 's' })
    expect(settingsOf(form, of(' house.example ')).sign_in).toEqual({ oauth: { token_url: ENTRA_OF, client_id: 'c', scope: 's' } })
    for (const tenant of ['a/b', '../x', 'a?b', 'a b', 'ü', '{tenant}', 'a@b']) {
      expect([tenant, problemsOf(form, of(tenant)).get('entra.tenant')]).toEqual([tenant, { kind: 'noTenant' }])
      expect((settingsOf(form, of(tenant)).sign_in as { oauth: { token_url: string } }).oauth.token_url).toStartWith('https://login.microsoftonline.com/')
    }
    expect(problemsOf(form, of('7d1c2f0e-0000-4000-8000-00000000abcd')).size).toBe(0)
  })
  test('rows without anything in them are left out, and a value without a name is no row', () => {
    const typed = (...rows: Array<[string, string]>) => draft('signed_token', { url: URL }, { 'signed_token.claims': rows.map(([name, value]) => ({ name, value })) })
    expect(settingsOf(form, typed(['', ''], [' tier ', '3'], ['  ', ''])).sign_in).toEqual({ signed_token: { algorithm: 'RS256', claims: { tier: 3 } } })
    expect(settingsOf(form, typed(['', ''])).sign_in).toEqual({ signed_token: { algorithm: 'RS256' } })
    expect(problemsOf(form, typed(['', 'x'])).get('signed_token.claims')).toEqual({ kind: 'noName' })
    expect(problemsOf(form, typed(['a', '1'], [' a', '2'])).get('signed_token.claims')).toEqual({ kind: 'twice' })
    expect(problemsOf(form, typed(['a', ''])).size).toBe(0)
  })
  test('a name like that of a part of every object stays a name', () => {
    const typed = draft('signed_token', { url: URL }, { 'signed_token.claims': [{ name: '__proto__', value: 'x' }, { name: 'constructor', value: 'y' }] })
    const { claims } = (settingsOf(form, typed).sign_in as { signed_token: { claims: object } }).signed_token
    expect(Object.entries(claims)).toEqual([['__proto__', 'x'], ['constructor', 'y']])
    expect(({} as { x?: string }).x).toBeUndefined()
  })
  test('the page says by itself what is missing and what is no number', () => {
    expect([...problemsOf(form, emptyDraft())]).toEqual([['url', { kind: 'missing' }], ['basic.user', { kind: 'missing' }]])
    const at = (at_once: string) => problemsOf(form, draft('none', { url: URL, at_once })).get('at_once')
    expect(at('')).toBeUndefined()
    for (const wrong of ['x', '1.5', '-1', '1e2', '１２']) expect([wrong, at(wrong)]).toEqual([wrong, { kind: 'noNumber' }])
    // a number with too many digits is a number, and too large
    for (const wrong of ['0', '99999999999']) expect(at(wrong)).toMatchObject({ kind: 'outside', least: 1 })
    expect(problemsOf(form, draft('oauth', { url: URL, 'oauth.token_url': 'x', 'oauth.client_id': 'c', 'oauth.signed': YES, 'oauth.signed.seconds': '5' })).get('oauth.signed.seconds')).toEqual({ kind: 'outside', least: 30, most: 3600 })
    // the group is not chosen, so nobody asks for what is in it
    expect(problemsOf(form, draft('oauth', { url: URL, 'oauth.token_url': 'x', 'oauth.client_id': 'c', 'oauth.signed.seconds': '5' })).size).toBe(0)
  })
})

describe('the secret', () => {
  test('has the parts of the way, and a certificate that both use is asked for once', () => {
    const parts = (way: string, more: Draft['values'] = {}) => partsIn(form, draft(way, { url: URL, ...more })).map(({ name }) => name)
    expect(parts('basic')).toEqual(['password'])
    expect(parts('none')).toEqual([])
    expect(parts(CERTIFICATE)).toEqual(['certificate', 'certificate_key', 'certificate_password'])
    expect(parts('basic', { [SHOWS_CERTIFICATE]: YES })).toEqual(['password', 'certificate', 'certificate_key', 'certificate_password'])
    expect(parts('aws')).toEqual(['access_key_id', 'secret_access_key', 'session_token'])
    expect(parts(ENTRA)).toEqual(['secret'])
    expect(parts(ENTRA, { 'entra.by': 'certificate' })).toEqual(['certificate', 'key', 'key_password'])
    expect(parts('signed_token', { 'signed_token.certificate_as': 'x5t', [SHOWS_CERTIFICATE]: YES })).toEqual(['key', 'key_password', 'certificate', 'certificate_key', 'certificate_password'])
  })
  test('is needed again when it would go elsewhere, or over another line, and for nothing else', () => {
    const before = { ...EVERYWHERE, ...FULL.basic! }
    expect(leadsElsewhere(before, { ...before, at_once: 9, per_second: 1, openapi: 'x' })).toBe(false)
    expect(leadsElsewhere(before, Object.fromEntries(Object.entries(before).reverse()))).toBe(false)
    for (const change of [{ url: 'https://other.example/' }, { sign_in: { basic: { user: 'x' } } }, { tls: 'off' }, { ca: 'x' }, { client_certificate: true }]) expect([change, leadsElsewhere(before, { ...before, ...change })]).toEqual([change, true])
  })

  test('is needed again for another client too, to which nobody else has to agree', () => {
    for (const way of ['oauth', 'entra']) {
      const before = { url: URL, ...FULL[way]! }
      const { oauth } = before.sign_in as { oauth: object }
      const other = { ...before, sign_in: { oauth: { ...oauth, client_id: 'somebody-else' } } }
      expect([way, leadsElsewhere(before, other), isOtherClient(before, other), isOtherClient(before, { ...before, at_once: 9 })]).toEqual([way, false, true, false])
      const elsewhere = { ...before, sign_in: { oauth: { ...oauth, client_id: 'somebody-else', token_url: 'https://other.example/token' } } }
      expect([way, leadsElsewhere(before, elsewhere), isOtherClient(before, elsewhere)]).toEqual([way, true, false])
    }
    const person = { url: URL, sign_in: { person: { issuer: 'https://id.example', client_id: 'one' } } }
    expect(isOtherClient(person, { ...person, sign_in: { person: { issuer: 'https://id.example', client_id: 'two' } } })).toBe(true)
  })
})

describe('what the Runtime says about a setting', () => {
  /** Every place of the schema, by breaking each value once. */
  test('stands at the field that the person sees, for each field of each way', () => {
    for (const [way, settings] of Object.entries(FULL)) {
      const places = new Set(flat([...form.fields, ...fieldsOfWay(form, way)].filter(({ name }) => name !== SHOWS_CERTIFICATE)).map(({ place }) => place))
      const walk = (value: unknown, path: string[]): void => {
        const place = placeOf(form, way, ['settings', ...path].join('.'))
        expect([path, place]).toEqual([path, expect.any(String)])
        if (path[0] === 'sign_in' && path.length > 2 && place !== 'way') expect([...places].map((one) => `${way}.${one}`)).toContain(place)
        if (typeof value === 'object' && value !== null && !Array.isArray(value)) for (const [name, one] of Object.entries(value)) walk(one, [...path, name])
      }
      for (const [name, value] of Object.entries({ ...EVERYWHERE, ...settings })) walk(value, [name])
    }
  })
  test('of one place: the address, the region, a header among several, the tenant for its address', () => {
    expect(placeOf(form, 'aws', 'settings.sign_in.aws.region')).toBe('aws.region')
    expect(placeOf(form, 'aws', 'settings.sign_in')).toBe('way')
    expect(placeOf(form, 'aws', 'settings.sign_in.oauth.client_id')).toBe('way')
    expect(placeOf(form, 'header', 'settings.sign_in.header')).toBe('header.header')
    expect(placeOf(form, 'signed_body', 'settings.sign_in.signed_body.headers.X-Time')).toBe('signed_body.headers')
    expect(placeOf(form, 'oauth', 'settings.sign_in.oauth.signed.algorithm')).toBe('oauth.signed.algorithm')
    expect(placeOf(form, ENTRA, 'settings.sign_in.oauth.token_url')).toBe('entra.tenant')
    expect(placeOf(form, 'basic', 'secret.password')).toBe('secret.password')
    expect(placeOf(form, 'basic', 'settings.url')).toBe('url')
    for (const unknown of ['settings.later', 'reason', 'value', '']) expect([unknown, placeOf(form, 'basic', unknown)]).toEqual([unknown, null])
  })
})

test('values are the same in whatever order their fields stand, and lists are not', () => {
  expect(inOrder({ b: 1, a: { d: [2, 1], c: null } })).toBe(inOrder({ a: { c: null, d: [2, 1] }, b: 1 }))
  expect(inOrder([1, 2])).not.toBe(inOrder([2, 1]))
})

test('a connection has a name as the settings take it', () => {
  for (const name of ['yardly', 'a', 'yard-2', `a${'b'.repeat(62)}`]) expect([name, NAME.test(name)]).toEqual([name, true])
  for (const name of ['', '2yard', 'Yardly', 'yard_2', 'yard 2', 'a.b', `a${'b'.repeat(63)}`, 'ü', 'a\n']) expect([name, NAME.test(name)]).toEqual([name, false])
})
