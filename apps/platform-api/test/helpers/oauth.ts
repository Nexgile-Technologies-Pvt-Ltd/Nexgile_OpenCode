/**
 * OAuth test helpers (HND-06 step 13) for the tests of this issue and of HND-01, HND-03, HND-04 and HND-05.
 *
 *   const { accessToken } = await issueTestGrant({ db: w.t.db, userId: alice.userId, scopes: ['specs:read'], resources: ['/mcp'] })
 *   const { redirectTo } = await approveConsentForTest({ baseUrl: BASE, authorizeUrl, email: 'alice@acme.test', fetch: w.fetch })
 *
 * `issueTestGrant` writes a grant and one token pair straight into the database (no consent page, no audit row), with
 * the module's one token-issuing function; `approveConsentForTest` plays the browser of the consent step: it opens the
 * authorize URL, signs the person in with PLT-03's `signIn`, reads the request as the consent page does and posts the
 * decision with the session cookie and CSRF token, and returns where the page would send the tab (the client's
 * redirect URI with `code`, `state` and `iss`, or `error=access_denied`).
 */
import { randomUUID } from 'node:crypto'
import type { Db } from '@nexgile/db'
import { FIRST_PARTY_CLIENT_ID, type OAuthResourcePath, type OAuthScope } from '@nexgile/platform-client'
import { textArray } from '../../src/modules/oauth/clients.ts'
import { issuePair, orderedResources, orderedScopes } from '../../src/modules/oauth/store.ts'
import { familyEnd, type TokenLifetimes } from '../../src/modules/oauth/tokens.ts'
import { authHeaders, signIn, type FetchLike, type SignedIn } from './sign-in.ts'

/** The lifetimes of the defaults of OAUTH_ACCESS_TOKEN_TTL_SECONDS, OAUTH_REFRESH_IDLE_DAYS and OAUTH_REFRESH_ABSOLUTE_DAYS. */
export const DEFAULT_TEST_LIFETIMES: TokenLifetimes = { accessTokenTtlSeconds: 3600, refreshIdleDays: 30, refreshAbsoluteDays: 90 }

export interface TestGrantInput {
  db: Db
  userId: string
  /** Default: the first-party client `nexgile-desktop-cloud`. The client must exist. */
  clientId?: string
  scopes: OAuthScope[]
  resources: OAuthResourcePath[]
  /** The access token's resource; default: the first of `resources` in registry order (`/mcp` before `/api`). */
  resource?: OAuthResourcePath
  /** Default: the current time. */
  now?: Date
  lifetimes?: TokenLifetimes
}

export interface TestGrant {
  accessToken: string
  refreshToken: string
  grantId: string
}

/**
 * A live grant of `userId` to `clientId` with an access token and a refresh token. A live grant of the same person and
 * client is extended (scopes and resources added), as a second consent would.
 */
export async function issueTestGrant(input: TestGrantInput): Promise<TestGrant> {
  const scopes = orderedScopes(input.scopes)
  const resources = orderedResources(input.resources)
  if (scopes.length === 0 || resources.length === 0) throw new Error('issueTestGrant needs at least one scope and one resource')
  const resource = input.resource ?? resources[0]!
  if (!resources.includes(resource)) throw new Error(`the token's resource ${resource} is not one of the grant's`)
  const clientId = input.clientId ?? FIRST_PARTY_CLIENT_ID
  const now = input.now ?? new Date()
  const lifetimes = input.lifetimes ?? DEFAULT_TEST_LIFETIMES
  return input.db.system('oauth.verify', async (tx) => {
    const [live] = await tx.named('oauth.test.grant_live')<{ id: string; scopes: string[]; resources: string[] }>`
      select id, scopes, resources from oauth_grants where user_id = ${input.userId} and client_id = ${clientId} and revoked_at is null for update`
    let grantId: string
    if (live) {
      grantId = live.id
      await tx.named('oauth.test.grant_extend')`
        update oauth_grants set scopes = ${textArray(orderedScopes([...live.scopes, ...scopes]))}::text[],
          resources = ${textArray(orderedResources([...live.resources, ...resources]))}::text[], last_used_at = ${now}
        where id = ${grantId}`
    } else {
      grantId = randomUUID()
      await tx.named('oauth.test.grant')`
        insert into oauth_grants (id, user_id, client_id, scopes, resources, created_at, last_used_at)
        values (${grantId}, ${input.userId}, ${clientId}, ${textArray(scopes)}::text[], ${textArray(resources)}::text[], ${now}, ${now})`
    }
    const pair = await issuePair(tx, { grantId, familyId: randomUUID(), resource, scopes, familyEnd: familyEnd(now, lifetimes), now, lifetimes })
    return { accessToken: pair.accessToken, refreshToken: pair.refreshToken, grantId }
  })
}

export interface ApproveConsentInput {
  /** Where platform-api answers (its PLATFORM_PUBLIC_URL); the authorize URL is sent here whatever its origin. */
  baseUrl: string
  authorizeUrl: string
  /** The person who decides; signed in through the fake identity provider unless `person` is given. */
  email: string
  /** A session of that person already signed in (skips the sign-in). */
  person?: Pick<SignedIn, 'cookie' | 'csrfToken'>
  /** Default: the global fetch. `testAppFetch(app)` or the world's `fetch` sends requests to an in-process app. */
  fetch?: FetchLike
  /** Default: Allow. `{ allow: true, scopes: ['specs:read'] }` is Allow read only. */
  decision?: { allow: boolean; scopes?: OAuthScope[] }
}

export interface ApprovedConsent {
  /** The client's redirect URI with the answer, where the consent page sends the tab. */
  redirectTo: string
  requestId: string
  person: Pick<SignedIn, 'cookie' | 'csrfToken'>
}

/** Play the browser of the consent step for `authorizeUrl` (see the file comment). */
export async function approveConsentForTest(input: ApproveConsentInput): Promise<ApprovedConsent> {
  const doFetch = input.fetch ?? fetch
  const base = input.baseUrl.replace(/\/+$/, '')
  const asked = new URL(input.authorizeUrl)
  const res = await doFetch(`${base}${asked.pathname}${asked.search}`, { redirect: 'manual' })
  const location = res.headers.get('location') ?? ''
  if (res.status !== 302) throw new Error(`authorize answered ${res.status}, not a redirect`)
  const consent = new URL(location, base)
  const requestId = consent.pathname === '/oauth/consent' ? consent.searchParams.get('request') : null
  if (!requestId) throw new Error(`authorize did not lead to the consent page: ${consent.pathname}${consent.search}`)
  const person = input.person ?? (await signIn(base, input.email, { fetch: doFetch, returnTo: `${consent.pathname}${consent.search}` }))
  const opened = await doFetch(`${base}/api/v1/oauth/requests/${requestId}`, { headers: { cookie: person.cookie } })
  if (opened.status !== 200) throw new Error(`the consent request answered ${opened.status}: ${await opened.text()}`)
  const decided = await doFetch(`${base}/api/v1/oauth/requests/${requestId}/decision`, {
    method: 'POST',
    headers: { ...authHeaders(person, new URL(base).origin), 'content-type': 'application/json' },
    body: JSON.stringify(input.decision ?? { allow: true }),
  })
  const body = (await decided.json().catch(() => ({}))) as { redirectTo?: string }
  if (decided.status !== 200 || !body.redirectTo) throw new Error(`the consent decision answered ${decided.status}`)
  return { redirectTo: body.redirectTo, requestId, person }
}
