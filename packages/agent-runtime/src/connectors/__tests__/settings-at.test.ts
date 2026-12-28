/** The settings of a connection for another copy of its system (STU-10): only what is a part of the system goes along. */
import { expect, test } from 'bun:test'
import { settingsAt } from '../sign-in.ts'

const THERE = 'http://127.0.0.1:4151/_worlds/w1/ledgerly'

test('the address changes, and what else the settings say stays', () => {
  const settings = { url: 'https://ledger.example.com/api', sign_in: { header: 'X-Api-Key' }, headers: { accept: 'application/json' } }
  expect(settingsAt(settings, THERE)).toEqual({ ...settings, url: THERE })
  expect(settingsAt({ ...settings, sign_in: 'none' }, THERE)).toEqual({ ...settings, sign_in: 'none', url: THERE })
})

test('a service for access tokens moves along when it is a part of the system, and one of another address does not', () => {
  const signIn = (token_url: string) => ({ sign_in: { oauth: { token_url, client_id: 'https://ledger.example.com/api/me' } } })
  const at = (url: string, token_url: string) => settingsAt({ url, ...signIn(token_url) }, `${THERE}/`)
  expect(at('https://ledger.example.com/api/', 'https://ledger.example.com/api/oauth/token')).toEqual({ url: `${THERE}/`, ...signIn(`${THERE}/oauth/token`) })
  for (const other of ['https://login.example.com/token', 'https://ledger.example.com/api-login/token', 'https://ledger.example.com/oauth/token']) expect(at('https://ledger.example.com/api', other)).toEqual({ url: `${THERE}/`, ...signIn(other) })
})

test('and so do the names by which the service and the server call themselves', () => {
  const at = 'https://ledger.example.com/api'
  const signIn = (base: string) => ({ oauth: { token_url: `${base}/oauth/token`, client_id: 'x', issuer: base, resource: `${base}/mcp` } })
  expect(settingsAt({ url: `${at}/`, sign_in: signIn(at) }, THERE)).toEqual({ url: THERE, sign_in: signIn(THERE) })
  const other = { oauth: { token_url: 'https://login.example.com/token', client_id: 'x', issuer: 'https://login.example.com', resource: `${at}-of-others` } }
  expect(settingsAt({ url: at, sign_in: other }, THERE)).toEqual({ url: THERE, sign_in: other })
})
