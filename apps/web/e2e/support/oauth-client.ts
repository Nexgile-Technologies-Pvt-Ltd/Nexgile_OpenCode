/**
 * An app that signs a person in through `/oauth/consent`, as the tests play it (oauth-consent.e2e.ts, threads-from-other-tools.e2e.ts, company-map-from-other-tools.e2e.ts): it
 * registers itself, asks with PKCE, and the answer goes to `REDIRECT`, where nothing listens: the test catches it in the browser. Port 47231 is
 * not on the browsers' list of refused ports, which Firefox and WebKit check before `page.route` sees the request.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Page } from '@playwright/test'
import { FIRST_PARTY_CLIENT_ID } from '@nexgile/platform-client'
import { expect } from './fixtures.ts'
import { stack } from './stack.ts'

export const REDIRECT = 'http://127.0.0.1:47231/cb'
export const CLIENT_ORIGIN = new URL(REDIRECT).origin
export const ISSUER = new URL(stack.web).origin

export interface Client {
  clientId: string
  name: string
  /** Where its answer goes, when that is not `REDIRECT`. */
  redirect?: string
}

/** Our own desktop app and terminal program, or whoever takes their id, which is no secret. */
export const OUR_PROGRAM: Client = { clientId: FIRST_PARTY_CLIENT_ID, name: 'Nexgile Code desktop app', redirect: `${CLIENT_ORIGIN}/oauth/callback` }

export async function registerClient(name = `E2E agent ${randomBytes(3).toString('hex')}`): Promise<Client> {
  const res = await fetch(`${stack.web}/api/v1/oauth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'] }),
  })
  expect(res.status).toBe(201)
  const body = (await res.json()) as { client_id: string; client_secret?: string }
  expect(body.client_secret).toBeUndefined()
  return { clientId: body.client_id, name }
}

export function pkce() {
  const verifier = randomBytes(48).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

/** The authorize request's answer (a 302, not followed): the consent page's path, or the app's address with what was refused. */
export async function authorize(client: Client, challenge: string, state: string, scope = 'specs:read specs:write'): Promise<string> {
  const q = new URLSearchParams({ response_type: 'code', client_id: client.clientId, redirect_uri: client.redirect ?? REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state, scope })
  const res = await fetch(`${stack.web}/api/v1/oauth/authorize?${q}`, { redirect: 'manual' })
  expect(res.status).toBe(302)
  return res.headers.get('location') ?? ''
}

export async function consentPath(client: Client, challenge: string, state: string, scope?: string): Promise<string> {
  const location = await authorize(client, challenge, state, scope)
  expect(location).toMatch(/^\/oauth\/consent\?request=[0-9a-f-]{36}$/)
  return location
}

export async function token(fields: Record<string, string>): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${stack.web}/api/v1/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString() })
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

/** Presses `button` and returns the client's redirect, caught before it leaves the browser (once the tab is there). */
export async function decide(page: Page, requestGuard: { allow(origin: string): void }, button: string): Promise<URL> {
  requestGuard.allow(CLIENT_ORIGIN)
  await page.route(`${CLIENT_ORIGIN}/**`, route => route.fulfill({ status: 200, contentType: 'text/plain', body: 'The client got the answer.' }))
  await page.locator(button).click()
  await page.waitForURL(url => url.origin === CLIENT_ORIGIN)
  return new URL(page.url())
}

type SignInAs = (page: Page, email: string, returnTo?: string) => Promise<unknown>
/** The page that an app opens for `email`, who signs in on the way. */
export async function opens(page: Page, signInAs: SignInAs, email: string, scope: string, client?: Client): Promise<{ tool: Client; verifier: string }> {
  const tool = client ?? (await registerClient('Desk assistant'))
  const { verifier, challenge } = pkce()
  const state = randomBytes(12).toString('base64url')
  await signInAs(page, email, await consentPath(tool, challenge, state, scope))
  await expect(page.locator('[data-oauth-consent]')).toBeVisible()
  return { tool, verifier }
}

/** What the app has after the person pressed Allow. */
export async function exchange(back: URL, tool: Client, verifier: string): Promise<{ access: string; scope: string }> {
  const { status, body } = await token({ grant_type: 'authorization_code', code: back.searchParams.get('code')!, client_id: tool.clientId, redirect_uri: tool.redirect ?? REDIRECT, code_verifier: verifier })
  expect(status).toBe(200)
  return { access: String(body.access_token), scope: String(body.scope) }
}
