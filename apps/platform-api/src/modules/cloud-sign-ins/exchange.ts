/**
 * How the platform shows a token of its own to a customer's cloud and gets a sign-in for it: for **Check** on the page Cloud sign-in (MCH-13), which throws away
 * what it gets, and for the customer's own key (CTL-9), which is used with it. Whoever asks says what the cloud gives the sign-in for.
 *
 *   https://docs.aws.amazon.com/STS/latest/APIReference/API_AssumeRoleWithWebIdentity.html
 *   https://docs.cloud.google.com/iam/docs/reference/sts/rest/v1/TopLevel/token
 *   https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow
 */
import type { CloudSignInCheck, SettingsOf } from '@nexgile/platform-client'
import type { FetchRules } from '../../knowledge/connections/session.ts'
import type { PlatformConfig } from '../../config.ts'
import { safeFetch } from '../../http/safe-fetch.ts'

export interface AskDeps {
  config: Pick<PlatformConfig, 'cloudsFakeUrl'>
  /** What `safeFetch` may reach in tests. */
  fetchRules?: FetchRules | undefined
}

export type Asked = Pick<CloudSignInCheck, 'result' | 'why' | 'said'>
const ANSWERS_WITHIN_MS = 10_000
export const words = (text: unknown, most = 1_000): string | null => (typeof text === 'string' && text.trim() !== '' ? text.replace(/\p{Cc}+/gu, ' ').trim().slice(0, most) : null)

interface Answer {
  status: number
  text: string
}
export type Ask = (url: string, init: { headers: Record<string, string>; body: string }) => Promise<Answer>

/** For whom a cloud is asked, in the list of whom an installation goes out to (CTL-10): for the work of people who connected it, or for the key of the data. */
const FOR = { work: { out: 'sources' }, key: { out: 'own_cloud' } } as const

export const askWith = ({ config, fetchRules }: AskDeps, what: keyof typeof FOR): Ask => async (url, { headers, body }) => {
  const fake = config.cloudsFakeUrl?.replace(/\/+$/, '')
  if (fake) {
    // a developer's machine: the made-up clouds answer under the name of the real host (infra/dev/fake-clouds.ts)
    const to = new URL(url)
    const answer = await fetch(`${fake}/${to.host}${to.pathname}${to.search}`, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(ANSWERS_WITHIN_MS) })
    return { status: answer.status, text: await answer.text() }
  }
  const answer = await safeFetch(url, { ...FOR[what], ...fetchRules, method: 'POST', headers, body, sensitiveHeaders: ['authorization', 'x-vault-token'], timeoutMs: ANSWERS_WITHIN_MS, maxBytes: 256 * 1024, maxRedirects: 0 })
  return { status: answer.status, text: new TextDecoder().decode(answer.body) }
}

const FORM = { 'content-type': 'application/x-www-form-urlencoded' }
export const JSON_BODY = { 'content-type': 'application/json' }
const form = (fields: Record<string, string>): string => new URLSearchParams(fields).toString()
export function object(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}
export const works = (said: string | null): Asked => ({ result: 'works', why: null, said })
/** 5xx and 429 say nothing about the token. */
export const no = ({ status }: Answer, said: string | null): Asked => ({ result: status >= 500 || status === 429 ? 'away' : 'refused', why: null, said: said ?? `HTTP ${status}` })

/** What a cloud gave: how long it is good, in ms of the clock, and what to sign or to show with. */
export type CloudPass =
  | { cloud: 'aws'; until: number; accessKeyId: string; secretAccessKey: string; sessionToken: string }
  | { cloud: 'google' | 'azure'; until: number; token: string }
export interface SignedIn {
  asked: Asked
  /** Null unless `asked.result` is `works`. */
  pass: CloudPass | null
}
const refused = (asked: Asked): SignedIn => ({ asked, pass: null })

async function aws(ask: Ask, { role, region }: SettingsOf<'aws'>, token: string, { as, now }: ExchangeOptions): Promise<SignedIn> {
  const partition = role.split(':')[1]!
  const at = region || (partition === 'aws-cn' ? 'cn-north-1' : partition === 'aws-us-gov' ? 'us-gov-west-1' : 'us-east-1')
  const answer = await ask(`https://sts.${at}.amazonaws.com${partition === 'aws-cn' ? '.cn' : ''}/`, {
    headers: FORM,
    body: form({ Action: 'AssumeRoleWithWebIdentity', Version: '2011-06-15', RoleArn: role, RoleSessionName: as, DurationSeconds: '900', WebIdentityToken: token }),
  })
  const of = (name: string, most?: number): string | null => words(new RegExp(`<${name}>([^<]*)</${name}>`).exec(answer.text)?.[1]?.replace(/&(amp|lt|gt|quot|apos);/g, (_, one: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[one]!), most)
  const [accessKeyId, secretAccessKey, sessionToken] = [of('AccessKeyId'), of('SecretAccessKey'), of('SessionToken', 20_000)]
  if (answer.status !== 200 || accessKeyId === null) return refused(no(answer, [of('Code'), of('Message')].filter(Boolean).join(': ') || null))
  const until = Date.parse(of('Expiration') ?? '')
  return { asked: works(of('Arn')), pass: { cloud: 'aws', accessKeyId, secretAccessKey: secretAccessKey ?? '', sessionToken: sessionToken ?? '', until: Number.isNaN(until) ? now + 900_000 : until } }
}

async function google(ask: Ask, { provider, account }: SettingsOf<'google'>, token: string, { now }: ExchangeOptions): Promise<SignedIn> {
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
  const { access_token: access, expires_in: seconds, error, error_description: said } = object(answer.text)
  if (answer.status !== 200 || typeof access !== 'string') return refused(no(answer, words([error, said].filter((one) => typeof one === 'string').join(': '))))
  const pass = (token: string, seconds: unknown): CloudPass => ({ cloud: 'google', token, until: now + (Number(seconds) || 300) * 1000 })
  if (account === '') return { asked: works(null), pass: pass(access, seconds) }
  const second = await ask(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${account}:generateAccessToken`, {
    headers: { ...JSON_BODY, authorization: `Bearer ${access}` },
    body: JSON.stringify({ scope: ['https://www.googleapis.com/auth/cloud-platform'], lifetime: '300s' }),
  })
  const got = object(second.text)
  return second.status === 200 && typeof got.accessToken === 'string' ? { asked: works(account), pass: pass(got.accessToken, 300) } : refused(no(second, words((got.error as { message?: unknown } | undefined)?.message)))
}

async function azure(ask: Ask, { tenant, client }: SettingsOf<'azure'>, token: string, { now, scope }: ExchangeOptions): Promise<SignedIn> {
  const answer = await ask(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    headers: FORM,
    body: form({
      client_id: client,
      client_assertion: token,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      grant_type: 'client_credentials',
      scope: scope ?? 'https://management.azure.com/.default',
    }),
  })
  const got = object(answer.text)
  return answer.status === 200 && typeof got.access_token === 'string'
    ? { asked: works(null), pass: { cloud: 'azure', token: got.access_token, until: now + (Number(got.expires_in) || 300) * 1000 } }
    : refused(no(answer, words(got.error_description) ?? words(got.error)))
}

export interface ExchangeOptions {
  /** How the customer's log names the sign-in. */
  as: string
  now: number
  /** Azure gives a token for one service; without this, for its management. */
  scope?: string
}

/** Shows `token` to the cloud. Throws only when nobody answered. */
export function exchange(ask: Ask, settings: SettingsOf<'aws' | 'google' | 'azure'>, token: string, options: ExchangeOptions): Promise<SignedIn> {
  switch (settings.cloud) {
    case 'aws':
      return aws(ask, settings, token, options)
    case 'google':
      return google(ask, settings, token, options)
    case 'azure':
      return azure(ask, settings, token, options)
  }
}
