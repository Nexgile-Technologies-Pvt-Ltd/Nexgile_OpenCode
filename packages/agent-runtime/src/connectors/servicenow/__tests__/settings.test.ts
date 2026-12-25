/** What an administrator can write for a connection to ServiceNow, and what they hear about a mistake. */
import { expect, test } from 'bun:test'
import { serviceNowSettingsProblem } from '../index.ts'

const url = 'https://acme.service-now.com'
const sign_in = { basic: { user: 'svc.agents' } }

test('good settings', () => {
  const person = { authorize_url: `${url}/oauth_auth.do`, token_url: `${url}/oauth_token.do`, client_id: 'c' }
  for (const more of [{}, { sign_in: { oauth: { token_url: `${url}/oauth_token.do`, client_id: 'c' } } }, { sign_in: { header: 'x-sn-apikey' } }, { sign_in: { person } }, { url: `${url}/` }, { attempt_column: 'u_nexgile_attempt', at_once: 4, per_second: 10 }, { url: 'http://desk.internal', tls: 'off' }, { url: 'http://127.0.0.1:4151/servicely' }]) {
    expect(serviceNowSettingsProblem({ url, sign_in, ...more })).toBeNull()
  }
})

test.each<[string, object, string]>([
  ['the address of the API', { url: `${url}/api/now/table` }, 'Write only the address of the instance'],
  ['an address with a query', { url: `${url}?x=1` }, '"url"'],
  ['no address', { url: 'acme.service-now.com' }, 'not a full address'],
  ['no encryption', { url: 'http://acme.service-now.com' }, 'not encrypted'],
  ['a sign-in without encryption', { sign_in: { oauth: { token_url: 'http://acme.service-now.com/oauth_token.do', client_id: 'c' } } }, 'not encrypted'],
  ['no sign-in', { sign_in: 'none' }, 'Say how the Runtime signs in'],
  ['another header', { sign_in: { header: 'x-other' } }, 'Say how the Runtime signs in'],
  ['a user with a colon', { sign_in: { basic: { user: 'a:b' } } }, 'cannot be sent'],
  ['a column that is none', { attempt_column: 'correlation_id^state' }, 'Write the name of a column'],
  ['a setting that is not there', { port: 1 }, '"port"'],
])('%s', (_, more, says) => {
  expect(serviceNowSettingsProblem({ url, sign_in, ...more })).toContain(says)
})
