/** By what the sign-in service of an MCP server knows this program (CNX-11). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { createPublicKey, verify } from 'node:crypto'
import { programSigner } from '@nexgile/agent-runtime/connectors/mcp'
import { call } from './callers.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const PATH = '/connect/client.json'
/** A service on the internet, without any sign-in. */
const NOBODY = { id: 'nobody', headers: {} }
let t: TestInstallation

beforeAll(async () => {
  t = await createInstallation()
})
afterAll(() => t.drop())

test('the document stands at its own address, names the page that people come back to, and holds the public half of the key with which the program signs', async () => {
  const settings = t.settings(withFeatures('mcp'))
  const program = await t.start({}, settings)
  const { status, body, headers } = await call(program, NOBODY, 'GET', PATH)
  const home = `${settings.address.origin}${settings.address.path}`
  expect([status, headers.get('content-type')]).toEqual([200, 'application/json;charset=utf-8'])
  expect(body).toMatchObject({ client_id: `${home}${PATH}`, client_name: 'Nexgile Agent Runtime', redirect_uris: [`${home}/connect/callback`], token_endpoint_auth_method: 'private_key_jwt' })
  await program.stop()
  // nothing of the private half
  expect(Object.keys(body.jwks.keys[0]).sort()).toEqual(['alg', 'crv', 'kid', 'kty', 'use', 'x', 'y'])

  const said = programSigner(settings.encryptionKeys, () => new Date('2027-01-04T09:00:00Z'))({ clientId: body.client_id, issuer: 'https://login.example.com' })
  const [head, claims, signature] = said.split('.') as [string, string, string]
  const [{ kty, crv, x, y, kid }] = body.jwks.keys
  expect(JSON.parse(Buffer.from(head, 'base64url').toString())).toEqual({ alg: 'ES256', typ: 'JWT', kid })
  expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key: createPublicKey({ key: { kty, crv, x, y }, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))).toBeTrue()
})

test('without the switch in any area it is not there', async () => {
  const program = await t.start({}, t.settings(undefined, 'as-written'))
  expect((await call(program, NOBODY, 'GET', PATH)).status).toBe(404)
})
