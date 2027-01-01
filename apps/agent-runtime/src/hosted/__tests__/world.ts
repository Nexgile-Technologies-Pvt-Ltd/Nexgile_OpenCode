/** What the tests of the machine of a hosted Runtime share: a made-up sign-in service, a spec as the platform sends one, and a browser without a page. */
import { createHash, randomBytes } from 'node:crypto'
import { exportJWK, generateKeyPair, SignJWT } from 'jose'
import { DOOR_KEY_HEADER } from '../gate.ts'
import type { Spec } from '../settings.ts'

export const ADDRESS = 'http://acme.hosted.localhost:4100'
export const CLIENT = { id: 'hosted-runtime', secret: 'client-secret-of-the-test' }
export const DOOR = randomBytes(32).toString('base64url')
export const SEED = randomBytes(32).toString('base64url')
export const KEY = randomBytes(32).toString('base64')

const PEOPLE: Record<string, { name: string; groups: string[] }> = {
  'ada@acme.test': { name: 'Ada Ådmin', groups: ['runtime-admins', 'everybody'] },
  'bo@acme.test': { name: 'Bo', groups: ['everybody'] },
}

/** The customer's own sign-in service, which asks nobody for a password: Ada is in the group of the administrators, Bo is not. */
export async function signInService() {
  const { publicKey, privateKey } = await generateKeyPair('ES256')
  const codes = new Map<string, { email: string; nonce: string; challenge: string }>()
  const refuse = (error: string) => Response.json({ error }, { status: 400 })
  const server = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(request) {
      const { origin, pathname, searchParams: asked } = new URL(request.url)
      if (pathname === '/.well-known/openid-configuration') return Response.json({ issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, jwks_uri: `${origin}/keys`, token_endpoint_auth_methods_supported: ['client_secret_post'] })
      if (pathname === '/keys') return Response.json({ keys: [{ ...(await exportJWK(publicKey)), alg: 'ES256', use: 'sig' }] })
      if (pathname === '/authorize') {
        const code = randomBytes(16).toString('hex')
        if (asked.get('redirect_uri') !== `${ADDRESS}/sign-in/callback`) return refuse('invalid_request')
        codes.set(code, { email: asked.get('login_hint')!, nonce: asked.get('nonce')!, challenge: asked.get('code_challenge')! })
        return Response.redirect(`${ADDRESS}/sign-in/callback?${new URLSearchParams({ code, state: asked.get('state')! })}`)
      }
      const form = new URLSearchParams(await request.text())
      const known = codes.get(form.get('code') ?? '')
      if (form.get('client_secret') !== CLIENT.secret || !known || createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== known.challenge) return refuse('invalid_grant')
      const { email, nonce } = known
      const id = await new SignJWT({ email, email_verified: true, nonce, ...PEOPLE[email] }).setProtectedHeader({ alg: 'ES256' }).setIssuer(origin).setAudience(CLIENT.id).setSubject(email).setIssuedAt().setExpirationTime('5m').sign(privateKey)
      return Response.json({ id_token: id, access_token: randomBytes(16).toString('hex'), token_type: 'Bearer', expires_in: 300 })
    },
  })
  return { issuer: server.url.origin, close: () => server.stop(true) }
}

export const OWN_PART = `areas:
  service:
    name: Kundenservice „Süd“ <b>
    timeZone: Europe/Berlin
    features: [chat, files, flows, runs]
    roles:
      administrator: { groups: [runtime-admins] }
      builder: { groups: [everybody] }
`

export const specOf = (issuer: string | null, more: Partial<Spec> = {}): Spec => ({
  generation: 1, isPaused: false, address: ADDRESS, seed: SEED, encryptionKeys: [{ id: 'k1', key: KEY }], bucket: null,
  signIn: issuer === null ? null : { issuer, clientId: CLIENT.id, clientSecret: CLIENT.secret, groupsClaim: 'groups', scopes: ['openid', 'profile', 'email', 'groups', 'offline_access'], trustAddresses: false, formerly: null },
  studio: { address: 'http://127.0.0.1:1', code: null, keys: [] }, settings: OWN_PART, secrets: {}, copies: null, begin: { kind: 'new' }, use: 'work', signInBack: null, ...more,
})

export const go = (port: number, path: string, init: RequestInit & { cookie?: string } = {}): Promise<Response> => {
  const { cookie, ...rest } = init
  return fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual', ...rest, headers: { [DOOR_KEY_HEADER]: DOOR, ...(cookie && { cookie }), ...(rest.headers as Record<string, string>) } })
}
const cookiesOf = (res: Response): string => res.headers.getSetCookie().map((one) => one.split(';')[0]!).filter((one) => !one.endsWith('=')).join('; ')
const pathOf = (res: Response): string => res.headers.get('location')!.replace(ADDRESS, '')

/** As a browser does it: to the customer's sign-in service and back. */
export async function signIn(port: number, email: string): Promise<string> {
  const begun = await go(port, '/sign-in?to=%2Fareas%2Fservice')
  const cookie = cookiesOf(begun)
  const service = new URL(begun.headers.get('location')!)
  service.searchParams.set('login_hint', email)
  const back = await go(port, pathOf(await fetch(service, { redirect: 'manual' })), { cookie })
  if (back.status !== 302 || pathOf(back) !== '/areas/service') throw new Error(`${email} did not come in: ${back.status} ${await back.text()}`)
  return cookiesOf(back)
}
