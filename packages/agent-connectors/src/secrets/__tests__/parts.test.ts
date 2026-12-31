import { expect, test } from 'bun:test'
import { mayOverlap, partsFor } from '../index.ts'

const namesOf = (settings: Parameters<typeof partsFor>[0]) => partsFor(settings).map(({ name, isRequired, isLong }) => name + (isRequired ? '' : '?') + (isLong ? ' long' : ''))
const KEY = ['key long', 'key_password?']
const CERTIFICATE = ['certificate long', 'certificate_key? long', 'certificate_password?']

test.each([
  ['nothing', 'none', []],
  ['a word that stands there', 'bearer', ['token']],
  ['a header', { header: 'X-Key' }, ['key']],
  ['a header, and a second word that signs for some addresses', { header: 'X-Key', signs: { below: ['https://hooks.example.com'] } }, ['key', 'signing_key?']],
  ['a password', { basic: { user: 'a' } }, ['password']],
  ['a key in the place of a name', 'key_as_user', ['key']],
  ['a password inside of the message', { soap_header: { user: 'a' } }, ['password']],
  ['a signature over what is sent', { signed_body: { header: 'X' } }, ['key']],
  ['a signed token', { signed_token: { algorithm: 'RS256' } }, KEY],
  ['a signed token that names its certificate', { signed_token: { algorithm: 'RS256', certificate_as: 'x5c' } }, ['certificate long', 'key? long', 'key_password?']],
  ['the signature of AWS', { aws: { service: 's3', region: 'eu-central-1' } }, ['access_key_id', 'secret_access_key', 'session_token?']],
  ['AWS, with what the machine is', { aws: { service: 's3', region: 'eu-central-1', access: 'machine' } }, []],
  ['a service for tokens', { oauth: { client_id: 'a' } }, ['secret']],
  ['one that sees who asks by a signature', { oauth: { signed: { as: 'client' } } }, KEY],
  ['one that wants both', { oauth: { client_in: 'body', signed: { as: 'grant' } } }, [...KEY, 'secret']],
  ['one that sees who asks by the certificate of the line', { oauth: { client_in: 'certificate' } }, []],
  ['each person', { person: { client_id: 'a' } }, ['secret']],
  ['each person, at a service without a secret', { person: { client_in: 'none' } }, []],
  ['a way that is newer than this program', { hologram: {} }, ['secret']],
] as const)('%s: these parts, and with a certificate for the line also that one', (_, signIn, parts) => {
  expect(namesOf({ sign_in: signIn })).toEqual([...parts])
  const both = namesOf({ sign_in: signIn, client_certificate: true })
  // one certificate serves the line and the token
  expect(both).toEqual([...parts.filter((name) => name !== 'certificate long'), ...CERTIFICATE])
  expect(new Set(both.map((name) => name.replace(/\W.*/, ''))).size).toBe(both.length)
})

test('settings that say nothing need nothing', () => {
  expect([partsFor({}), partsFor({ sign_in: null })]).toEqual([[], [{ name: 'token', isRequired: true, isLong: false }]])
})

test('a way to sign in that nobody has checked yet never ends the program', () => {
  for (const signIn of [[null], { signed_token: null }, { aws: 'x' }, { oauth: 7 }, {}, []]) expect(Array.isArray(partsFor({ sign_in: signIn }))).toBe(true)
  expect(partsFor({ sign_in: { signed_token: null } }).map(({ name }) => name)).toEqual(['key', 'key_password'])
})

test('two secrets at the same time: where a system can know two keys, and never where an account has one password', () => {
  const both = (kind: string, settings: Record<string, unknown>) => mayOverlap(kind, settings)
  for (const signIn of ['bearer', { header: 'X-Key' }, 'key_as_user', { signed_body: { header: 'X' } }, { signed_token: { algorithm: 'RS256' } }, { aws: { service: 's3', region: 'x' } }, { oauth: { client_id: 'a' } }, { person: { client_id: 'a' } }, { area: { client_id: 'a' } }]) {
    for (const kind of ['http', 'mcp', 'app', 'servicenow', 'sharepoint']) expect([kind, signIn, both(kind, { sign_in: signIn })]).toEqual([kind, signIn, true])
  }
  expect(both('http', { sign_in: 'none', client_certificate: true })).toBe(true)
  for (const signIn of ['none', { basic: { user: 'a' } }, { soap_header: { user: 'a' } }, { aws: { access: 'machine' } }, undefined]) expect([signIn, both('http', { sign_in: signIn })]).toEqual([signIn, false])
  // the password beside a certificate is still the one of an account
  expect(both('http', { sign_in: { basic: { user: 'a' } }, client_certificate: true })).toBe(false)
  expect(['postgresql', 'sqlserver', 'mariadb', 'mysql', 'oracle'].filter((system) => both('sql', { system }))).toEqual(['mysql', 'oracle'])
  expect([both('sql', { system: 'postgresql', sign_in: 'certificate' }), both('sql', { system: 'oracle', sign_in: 'wallet' })]).toEqual([true, true])
  // Snowflake knows two public keys of one user, and a service for tokens two secrets of one client
  expect([undefined, 'key_pair', 'oauth'].map((signIn) => both('sql', { system: 'snowflake', sign_in: signIn }))).toEqual([true, true, true])
  // so does an application in Microsoft Entra, and the machine keeps nothing that could overlap
  expect([undefined, 'password', 'oauth', 'certificate', 'machine', 'kerberos'].map((signIn) => both('sql', { system: 'sqlserver', sign_in: signIn }))).toEqual([false, false, true, true, false, false])
  // a server for files knows several keys of one account, and one password
  expect([undefined, 'password', 'key'].map((signIn) => both('sftp', { host: 'files.example.com', user: 'a', ...(signIn && { sign_in: signIn }) }))).toEqual([false, false, true])
  expect(both('worker', { functions: { computeTax: { secrets: ['key'] } } })).toBe(false)
  // a key of a search belongs to a program, and without a search there is none
  expect([both('web', { search: 'brave', sites: ['customs.example.com'] }), both('web', { sites: ['customs.example.com'] }), both('web', { sites: ['customs.example.com'], sign_ins: { 'customs.example.com': { name: 'clerk' } } })]).toEqual([true, false, false])
})
