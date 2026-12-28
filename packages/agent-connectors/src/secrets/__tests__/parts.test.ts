import { expect, test } from 'bun:test'
import { partsFor } from '../index.ts'

const namesOf = (settings: Parameters<typeof partsFor>[0]) => partsFor(settings).map(({ name, isRequired, isLong }) => name + (isRequired ? '' : '?') + (isLong ? ' long' : ''))
const KEY = ['key long', 'key_password?']
const CERTIFICATE = ['certificate long', 'certificate_key? long', 'certificate_password?']

test.each([
  ['nothing', 'none', []],
  ['a word that stands there', 'bearer', ['token']],
  ['a header', { header: 'X-Key' }, ['key']],
  ['a password', { basic: { user: 'a' } }, ['password']],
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
