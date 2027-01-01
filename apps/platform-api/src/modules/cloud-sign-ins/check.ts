/**
 * **Check** on the page Settings, Cloud sign-in (MCH-13): makes a token as a thread would get one, verifies it the way a cloud does, and, where every name is
 * filled in, hands it to the cloud's own token service. What the cloud gives for it is thrown away at once, and neither it nor the token is in the answer.
 *
 *   https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRoleWithWebIdentity.html
 *   https://docs.cloud.google.com/iam/docs/reference/sts/rest/v1/TopLevel/token
 *   https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow
 *   https://developer.hashicorp.com/vault/api-docs/auth/jwt
 */
import { audienceOf, type CloudSettings, type CloudSignIn, type CloudSignInCheck, IDENTITY_TOKEN_TYPE, isFilledIn, type SettingsOf } from '@nexgile/platform-client'
import { createLocalJWKSet, jwtVerify } from 'jose'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { SafeFetchError } from '../../http/safe-fetch.ts'
import type { KeyServices } from '../keys/index.ts'
import { type Ask, type AskDeps, type Asked, askWith, exchange, JSON_BODY, no, object, words, works } from './exchange.ts'
import { fixIdentityName } from './names.ts'
import { identityIssuer, makeToken } from './tokens.ts'

export interface CheckDeps extends AskDeps {
  db: AppDeps['db']
  now: AppDeps['now']
  config: Pick<AppDeps['config'], 'publicUrl' | 'identityIssuer' | 'cloudsFakeUrl'>
  keys: Pick<KeyServices, 'identity'>
}

/** Whether somebody outside can read the two documents: clouds take only an address with HTTPS, and Amazon none with a port. */
export function isPublicIssuer(issuer: string): boolean {
  const { protocol, hostname, port } = new URL(issuer)
  return protocol === 'https:' && port === '' && hostname.includes('.') && !/^[\d.]+$|^\[|\.(?:localhost|local|internal|test|example|invalid)$/.test(hostname)
}

async function vault(ask: Ask, { address, mount, role, namespace }: SettingsOf<'vault'>, token: string): Promise<Asked> {
  const base = `${address.replace(/\/+$/, '')}/v1/auth`
  const headers = { ...JSON_BODY, ...(namespace && { 'x-vault-namespace': namespace }) }
  const answer = await ask(`${base}/${mount}/login`, { headers, body: JSON.stringify({ role, jwt: token }) })
  const got = object(answer.text)
  const auth = got.auth as { client_token?: unknown; policies?: unknown } | null | undefined
  if (answer.status !== 200 || typeof auth?.client_token !== 'string') return no(answer, words(Array.isArray(got.errors) ? got.errors.join(' ') : null))
  // it would be good for as long as the role says; nobody needs it any more
  await ask(`${base}/token/revoke-self`, { headers: { ...headers, 'x-vault-token': auth.client_token }, body: '{}' }).catch(() => undefined)
  return works(Array.isArray(auth.policies) ? words(auth.policies.join(', ')) : null)
}

async function askCloud(deps: CheckDeps, settings: CloudSettings, token: string): Promise<Asked> {
  const made = (why: NonNullable<Asked['why']>): Asked => ({ result: 'made', why, said: null })
  if (settings.cloud === 'other') return made('other_cloud')
  if (!isFilledIn(settings)) return made('not_filled_in')
  if (!deps.config.cloudsFakeUrl && !isPublicIssuer(identityIssuer(deps.config))) return made('not_public')
  const ask = askWith(deps, 'work')
  try {
    switch (settings.cloud) {
      case 'aws':
      case 'google':
      case 'azure':
        return (await exchange(ask, settings, token, { as: 'nexgile-check', now: deps.now() })).asked
      case 'vault':
        return await vault(ask, settings, token)
    }
  } catch (error) {
    // the company's own Vault stands in its network, which the platform does not reach
    if (error instanceof SafeFetchError && settings.cloud === 'vault' && ['address_blocked', 'dns_failed', 'scheme'].includes(error.reason)) return made('private_address')
    return { result: 'away', why: null, said: null }
  }
}

export async function checkSignIn(
  deps: CheckDeps,
  orgId: string,
  signIn: CloudSignIn,
  { repositoryId, person }: { repositoryId: string | null; person: { id: string; name: string } },
): Promise<CloudSignInCheck> {
  const audience = audienceOf(signIn)
  if (audience === null) throw new ApiError('validation_failed', 'The names that the cloud gave are missing, so nobody knows yet for whom the token is.', { details: { reason: 'no_audience' } })
  const repository = repositoryId === null ? (signIn.repositories[0] ?? null) : (signIn.repositories.find(({ id }) => id === repositoryId) ?? null)
  if (repositoryId !== null && !repository) throw new ApiError('not_found', 'This sign-in is not for that repository.', { details: { reason: 'place_not_found' } })
  const organization = await fixIdentityName(deps.db, orgId)
  const { token, claims } = await makeToken(
    deps,
    { organization, orgId, workspaceId: null, thread: null, repository, startedBy: 'person', people: [person.id], ruleSets: repository ? [] : signIn.ruleSets.map(({ name }) => name).slice(0, 200), isCheck: true },
    { audience, minutes: signIn.minutes },
  )
  // as a cloud does it: with the published keys, for this audience, from this issuer, now
  await jwtVerify(token, createLocalJWKSet(await deps.keys.identity.jwks()), { issuer: identityIssuer(deps.config), audience, algorithms: ['RS256'], typ: IDENTITY_TOKEN_TYPE, currentDate: new Date(deps.now()) })
  return { ...(await askCloud(deps, signIn.settings, token)), person, claims }
}
