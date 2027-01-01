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
import type { FetchRules } from '../../knowledge/connections/session.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { safeFetch, SafeFetchError } from '../../http/safe-fetch.ts'
import type { KeyServices } from '../keys/index.ts'
import { fixIdentityName } from './names.ts'
import { identityIssuer, makeToken } from './tokens.ts'

export interface CheckDeps {
  db: AppDeps['db']
  now: AppDeps['now']
  config: Pick<AppDeps['config'], 'publicUrl' | 'identityIssuer' | 'cloudsFakeUrl'>
  keys: Pick<KeyServices, 'identity'>
  /** What `safeFetch` may reach in tests. */
  fetchRules?: FetchRules | undefined
}

type Asked = Pick<CloudSignInCheck, 'result' | 'why' | 'said'>
const ANSWERS_WITHIN_MS = 10_000
const words = (text: unknown): string | null => (typeof text === 'string' && text.trim() !== '' ? text.replace(/\p{Cc}+/gu, ' ').trim().slice(0, 1_000) : null)

/** Whether somebody outside can read the two documents: clouds take only an address with HTTPS, and Amazon none with a port. */
export function isPublicIssuer(issuer: string): boolean {
  const { protocol, hostname, port } = new URL(issuer)
  return protocol === 'https:' && port === '' && hostname.includes('.') && !/^[\d.]+$|^\[|\.(?:localhost|local|internal|test|example|invalid)$/.test(hostname)
}

interface Answer {
  status: number
  text: string
}
type Ask = (url: string, init: { headers: Record<string, string>; body: string }) => Promise<Answer>

const askWith = ({ config, fetchRules }: CheckDeps): Ask => async (url, { headers, body }) => {
  const fake = config.cloudsFakeUrl?.replace(/\/+$/, '')
  if (fake) {
    // a developer's machine: the made-up clouds answer under the name of the real host (infra/dev/fake-clouds.ts)
    const to = new URL(url)
    const answer = await fetch(`${fake}/${to.host}${to.pathname}${to.search}`, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(ANSWERS_WITHIN_MS) })
    return { status: answer.status, text: await answer.text() }
  }
  const answer = await safeFetch(url, { out: 'sources', ...fetchRules, method: 'POST', headers, body, sensitiveHeaders: ['authorization', 'x-vault-token'], timeoutMs: ANSWERS_WITHIN_MS, maxBytes: 256 * 1024, maxRedirects: 0 })
  return { status: answer.status, text: new TextDecoder().decode(answer.body) }
}

const FORM = { 'content-type': 'application/x-www-form-urlencoded' }
const JSON_BODY = { 'content-type': 'application/json' }
const form = (fields: Record<string, string>): string => new URLSearchParams(fields).toString()
function object(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
const works = (said: string | null): Asked => ({ result: 'works', why: null, said })
/** 5xx and 429 say nothing about the token. */
const no = ({ status }: Answer, said: string | null): Asked => ({ result: status >= 500 || status === 429 ? 'away' : 'refused', why: null, said: said ?? `HTTP ${status}` })

async function aws(ask: Ask, { role, region }: SettingsOf<'aws'>, token: string): Promise<Asked> {
  const partition = role.split(':')[1]!
  const at = region || (partition === 'aws-cn' ? 'cn-north-1' : partition === 'aws-us-gov' ? 'us-gov-west-1' : 'us-east-1')
  const answer = await ask(`https://sts.${at}.amazonaws.com${partition === 'aws-cn' ? '.cn' : ''}/`, {
    headers: FORM,
    body: form({ Action: 'AssumeRoleWithWebIdentity', Version: '2011-06-15', RoleArn: role, RoleSessionName: 'nexgile-check', DurationSeconds: '900', WebIdentityToken: token }),
  })
  const of = (name: string): string | null => words(new RegExp(`<${name}>([^<]*)</${name}>`).exec(answer.text)?.[1]?.replace(/&(amp|lt|gt|quot|apos);/g, (_, one: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[one]!))
  return answer.status === 200 && of('AccessKeyId') !== null ? works(of('Arn')) : no(answer, [of('Code'), of('Message')].filter(Boolean).join(': ') || null)
}

async function google(ask: Ask, { provider, account }: SettingsOf<'google'>, token: string): Promise<Asked> {
  const answer = await ask('https://sts.googleapis.com/v1/token', {
    headers: JSON_BODY,
    body: JSON.stringify({
      audience: `//iam.googleapis.com/${provider}`,
      grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
      requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt',
      subjectToken: token,
    }),
  })
  const { access_token: access, error, error_description: said } = object(answer.text)
  if (answer.status !== 200 || typeof access !== 'string') return no(answer, words([error, said].filter((one) => typeof one === 'string').join(': ')))
  if (account === '') return works(null)
  const second = await ask(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${account}:generateAccessToken`, {
    headers: { ...JSON_BODY, authorization: `Bearer ${access}` },
    body: JSON.stringify({ scope: ['https://www.googleapis.com/auth/cloud-platform'], lifetime: '300s' }),
  })
  const got = object(second.text)
  return second.status === 200 && typeof got.accessToken === 'string' ? works(account) : no(second, words((got.error as { message?: unknown } | undefined)?.message))
}

async function azure(ask: Ask, { tenant, client }: SettingsOf<'azure'>, token: string): Promise<Asked> {
  const answer = await ask(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    headers: FORM,
    body: form({
      client_id: client,
      client_assertion: token,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      grant_type: 'client_credentials',
      scope: 'https://management.azure.com/.default',
    }),
  })
  const got = object(answer.text)
  return answer.status === 200 && typeof got.access_token === 'string' ? works(null) : no(answer, words(got.error_description) ?? words(got.error))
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
  const ask = askWith(deps)
  try {
    switch (settings.cloud) {
      case 'aws':
        return await aws(ask, settings, token)
      case 'google':
        return await google(ask, settings, token)
      case 'azure':
        return await azure(ask, settings, token)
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
