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

test('a token that the Runtime signs is for the copy then, and keeps who we are', () => {
  const at = 'https://ledger.example.com/api'
  const token = (base: string) => ({ algorithm: 'RS256', issuer: 'nexgile', audience: `${base}/rest`, claims: { audience: `${base}` } })
  expect(settingsAt({ url: at, sign_in: { signed_token: token(at) } }, THERE)).toEqual({ url: THERE, sign_in: { signed_token: token(THERE) } })
  const oauth = (base: string) => ({ oauth: { token_url: `${base}/oauth/token`, client_id: 'x', signed: { as: 'client', algorithm: 'ES256', audience: `${base}/oauth/token` } } })
  expect(settingsAt({ url: at, sign_in: oauth(at) }, THERE)).toEqual({ url: THERE, sign_in: oauth(THERE) })
  const far = { signed_token: { algorithm: 'RS256', audience: 'https://login.example.com' } }
  expect(settingsAt({ url: at, client_certificate: true, sign_in: far }, THERE)).toEqual({ url: THERE, client_certificate: true, sign_in: far })
})

test('of an agent of another platform the card moves, and nothing leads to another host any more', () => {
  const card = (base: string) => `${base}/.well-known/agent-card.json`
  const at = 'https://freight.example.com/agents/freight'
  const signIn = (base: string) => ({ oauth: { token_url: `${base}/token`, client_id: 'x' } })
  expect(settingsAt({ url: card(at), agent_at: 'https://work.example.com', sign_in: signIn(at), hide: ['person'] }, `${THERE}/`)).toEqual({ url: card(THERE), sign_in: signIn(THERE), hide: ['person'] })
  expect(settingsAt({ url: card(at), sign_in: 'none' }, THERE)).toEqual({ url: card(THERE), sign_in: 'none' })
  // a card with an address of its own: whoever makes the copy says where that one lies
  expect(settingsAt({ url: 'https://freight.example.com/v1/card', agent_at: 'https://work.example.com', sign_in: 'none' }, `${THERE}/card`)).toEqual({ url: `${THERE}/card`, sign_in: 'none' })
})
