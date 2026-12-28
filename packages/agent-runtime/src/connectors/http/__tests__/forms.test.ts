/** The form of a page for a connection over HTTP is made from the schema that checks the settings. */
import { partsFor } from '@nexgile/agent-connectors/secrets'
import { expect, test } from 'bun:test'
import type { FormField } from '../../form-fields.ts'
import { httpForm } from '../forms.ts'
import { httpSettingsProblem } from '../settings.ts'

const FILLED: Record<string, unknown> = {
  url: 'https://ledger.example.com/api', ca: '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----', openapi: '/openapi.json', header: 'X-Key', token_url: 'https://login.example.com/token', authorize_url: 'https://login.example.com/authorize',
  service: 'execute-api', region: 'eu-central-1', role: 'arn:aws:iam::123456789012:role/agents', external_id: 'from-the-owner', sts_url: 'https://sts.eu-central-1.amazonaws.com', over: '{body}', value: 'sha256={signature}', headers: { 'X-Time': '{time}' }, claims: { scope: 'orders' },
}
const valueOf = ({ name, type, choices, least, fields }: FormField): unknown =>
  FILLED[name] ?? (type === 'choice' ? choices![0] : type === 'number' ? least : type === 'yes' ? true : type === 'group' ? filled(fields!) : 'agents')
const filled = (fields: readonly FormField[], leaveOut: string[] = []) => Object.fromEntries(fields.filter(({ name }) => !leaveOut.includes(name)).map((one) => [one.name, valueOf(one)]))

test('there is every way to sign in, and one that is filled in is right', () => {
  const { fields, signIn } = httpForm()
  expect(signIn.map(({ way }) => way)).toEqual(['none', 'bearer', 'header', 'basic', 'oauth', 'person', 'signed_token', 'aws', 'signed_body', 'soap_header'])
  for (const { way, isOne, fields: own } of signIn) {
    const settingsWith = (some: readonly FormField[], every: readonly FormField[]) => {
      // a signed token stands for the secret of the client, so nobody says where that one is sent
      const given = isOne ? valueOf(some[0]!) : filled(some, ['client_in'])
      return { ...filled(every, way === 'person' || way === 'soap_header' ? ['openapi'] : []), sign_in: some.length === 0 ? way : { [way]: given } }
    }
    expect([way, httpSettingsProblem(settingsWith(own, fields))]).toEqual([way, null])
    // what the form says is needed is enough
    const needed = (some: readonly FormField[]) => some.filter(({ isRequired }) => isRequired)
    expect([way, httpSettingsProblem(settingsWith(needed(own), needed(fields)))]).toEqual([way, null])
    if (way !== 'none') expect(partsFor(settingsWith(needed(own), [])).length).toBeGreaterThan(0)
  }
})

test('the machine of the Runtime is no choice of a page', () => {
  const aws = httpForm().signIn.find(({ way }) => way === 'aws')!
  expect(aws.fields.map(({ name, type, isRequired }) => `${name} ${type}${isRequired ? ' !' : ''}`)).toEqual(['service text !', 'region text !', 'role text', 'external_id text', 'sts_url text'])
})

test('a field with fields of its own, one with names and values, and one that is there or not', () => {
  const { fields, signIn } = httpForm()
  expect(fields.map(({ name, type }) => `${name} ${type}`)).toEqual(['url text', 'client_certificate yes', 'tls choice', 'ca long_text', 'openapi text', 'at_once number', 'per_second number'])
  const signed = signIn.find(({ way }) => way === 'oauth')!.fields.find(({ name }) => name === 'signed')!
  expect(signed).toMatchObject({ type: 'group', isRequired: false })
  expect(signed.fields!.map(({ name, type }) => `${name} ${type}`)).toEqual(['algorithm choice', 'key_id text', 'issuer text', 'subject text', 'audience text', 'seconds number', 'claims words', 'certificate_as choice', 'as choice'])
})

test('what the page writes for Microsoft Entra is right, with a secret and with a certificate', () => {
  const { token_url, signed } = httpForm().entra
  const client = { token_url: token_url.replace('{tenant}', 'acme.example'), client_id: 'agents', scope: 'https://ledger.example.com/.default' }
  for (const given of [client, { ...client, signed }]) expect(httpSettingsProblem({ url: 'https://ledger.example.com', sign_in: { oauth: given } })).toBeNull()
  expect(partsFor({ sign_in: { oauth: { ...client, signed } } }).filter(({ isRequired }) => isRequired).map(({ name }) => name)).toEqual(['certificate'])
})

test('a field says what holds when nobody chooses, and that is one of its choices or lies inside of its bounds', () => {
  const { fields, signIn } = httpForm()
  const all = (some: readonly FormField[], place: string): Array<[string, FormField]> => some.flatMap((field) => [[`${place}${field.name}`, field] as [string, FormField], ...all(field.fields ?? [], `${place}${field.name}.`)])
  const usual = [...all(fields, ''), ...signIn.flatMap(({ way, fields: own }) => all(own, `${way}.`))].filter(([, field]) => field.usual !== undefined)
  expect(Object.fromEntries(usual.map(([place, field]) => [place, field.usual]))).toEqual({
    tls: 'verify', 'oauth.client_in': 'header', 'oauth.signed.seconds': 300, 'person.client_in': 'header', 'signed_token.seconds': 300,
    'signed_body.digest': 'sha256', 'signed_body.written': 'hex', 'signed_body.key_is': 'text', 'signed_body.time_as': 'seconds', 'soap_header.password_as': 'digest',
  })
  for (const [, { usual: value, choices, least = 0, most = 0 }] of usual) expect(typeof value === 'string' ? choices!.includes(value) : value! >= least && value! <= most).toBe(true)
})
