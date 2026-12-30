/** Which questions of a server want a password, a key or a card (CNX-11, #1457), and which only name one. */
import { expect, test } from 'bun:test'
import type { Json, JsonObject } from '../../contracts/index.ts'
import { wantsSecret } from '../asked-secret.ts'

const asks = (properties: JsonObject, message: Json = 'What?'): JsonObject => ({ method: 'elicitation/create', params: { message, requestedSchema: { type: 'object', properties } } })
const text = { type: 'string' }

test.each([
  'password', 'Password', 'PASSWORD', 'db_password', 'dbPassword', 'new-password', 'passphrase', 'pwd', 'apiKey', 'API_KEY', 'api-key', 'x.api.key', 'access_token', 'clientSecret', 'client_secret', 'privateKey', 'token', 'secret',
  'Your password', 'Password for the database', 'Password (again)', 'Password 2', 'API key of the account', 'One-time code', 'Security code', 'CVV', 'Credit card number', 'Credentials',
  'Passwort', 'Ihr Kennwort', 'Kennwort des Kontos', 'Zugangsdaten', 'API-Schlüssel', 'Kreditkartennummer', 'Mot de passe', 'Contraseña', 'Hasło',
])('a field with this name: %s', (name) => {
  expect(wantsSecret(asks({ floor: text, [name]: text }))).toBe(true)
  // the same as the title of a field with any name, and with letters that are written in two signs
  expect(wantsSecret(asks({ value: { ...text, title: name.normalize('NFD') } }))).toBe(true)
  // nothing is given away by a yes, a choice or a day
  expect(wantsSecret(asks({ [name]: { type: 'boolean' }, b: { ...text, enum: ['a', 'b'], title: name }, c: { ...text, format: 'date', title: name }, d: { type: 'array', items: { enum: ['a'] }, title: name } }))).toBe(false)
})

test.each([
  'Please enter your password.', 'The database is locked. Please enter the password of the user "sa".', 'What is the API key?', "What's your one-time code?", 'To go on, provide an access token for the archive.', 'Bitte nennen Sie das Kennwort.', 'Wie lautet das Kennwort?',
])('said in the question or beside a field: %s', (words) => {
  expect(wantsSecret(asks({ value: text }, words))).toBe(true)
  expect(wantsSecret(asks({ value: { ...text, description: words } }))).toBe(true)
  // whoever may only say yes writes nothing
  expect(wantsSecret(asks({}, words))).toBe(false)
  expect(wantsSecret(asks({ sure: { type: 'boolean' } }, words))).toBe(false)
})

test('a field that says itself that it is one', () => expect(wantsSecret(asks({ value: { ...text, format: 'password' } }))).toBe(true))

test.each([
  'floor', 'Reason for the reset', 'Password policy', 'passwordResetReason', 'API key owner', 'Access token lifetime in days', 'Key account', 'keyboard', 'Room key returned by', 'Number of tokens', 'tokens', 'Loyalty card number', 'ID card number', 'PIN code', 'Postcode', 'Zip code', 'Cost code', 'Username',
  'Login', 'Email', 'Schlüsselnummer der Tür', 'Kartennummer der Kantine', 'Passport number', 'Compass', 'Secretary', 'License key',
])('a field that is none: %s', (name) => {
  expect(wantsSecret(asks({ [name]: text }))).toBe(false)
  expect(wantsSecret(asks({ value: { ...text, title: name } }))).toBe(false)
})

test.each([
  'For which floor?', 'The password of Sam Miller was reset. For which department is the account?', 'Sam has forgotten the password. How shall they get a new one: by post or by phone?', 'Enter the name of the person whose password has to be reset.', 'What is the password policy of the department?', 'Provide the date on which the API key expires.', 'Das Passwort wurde geändert. Für welche Abteilung?',
])('a question that is none: %s', (words) => {
  expect(wantsSecret(asks({ value: text }, words))).toBe(false)
  expect(wantsSecret(asks({ value: { ...text, description: words } }))).toBe(false)
})

test('what is no form wants nothing', () => {
  for (const odd of [{}, { params: null }, { params: [] }, { params: { message: 'Enter your password' } }, { params: { requestedSchema: { properties: null } } }, asks({ a: null, b: 'password', c: [] }, 7)] as JsonObject[]) expect(wantsSecret(odd)).toBe(false)
})

test('a very long question costs no time', () => {
  const began = performance.now()
  expect(wantsSecret(asks({ value: { ...text, title: 'enter a '.repeat(50_000), description: 'enter the '.repeat(50_000) } }, 'give me the '.repeat(50_000)))).toBe(false)
  expect(performance.now() - began).toBeLessThan(500)
})
