/** Calls of the made-up Google Workspace for the tests (BAS-3, #1982): in the name of a person, or of the service account, with exactly the scopes that a test names. */
import { createPrivateKey, sign, type KeyObject } from 'node:crypto'
import { DEV_GOOGLE, type FakeApps } from '../../fake-apps.ts'
import { ask, bearer, form, pkce, sentTo, type Got } from './help.ts'

export const BACK = 'http://127.0.0.1:9999/back'
const { clientId, clientSecret } = DEV_GOOGLE.client
export const scopeOf = (name: string) => (name === 'openid' || name.startsWith('https://') ? name : `https://www.googleapis.com/auth/${name}`)
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

export interface KeyFile { client_email: string; private_key: string; private_key_id: string; token_uri: string }

/** `now`: the clock of the made-up services, where a test does not leave it at today. */
export function googleOf(apps: () => FakeApps, now: () => number = Date.now) {
  const authorize = (key: string, scopes: readonly string[], more: Record<string, string> = {}) =>
    ask(`${apps().at('accounts.google.com')}/o/oauth2/v2/auth?${form({ client_id: clientId, response_type: 'code', redirect_uri: BACK, scope: scopes.map(scopeOf).join(' '), state: 's', access_type: 'offline', as: key, ...more })}`)
  const token = (fields: Record<string, string>) => ask(`${apps().at('oauth2.googleapis.com')}/token`, 'POST', form(fields))
  const signIn = async (key: string, scopes: readonly string[], more: Record<string, string> = {}): Promise<Got> => {
    const proof = pkce()
    const back = sentTo(await authorize(key, scopes, { code_challenge: proof.challenge, code_challenge_method: 'S256', ...more }))
    if (!back.get('code')) throw new Error(`no code: ${back}`)
    return token({ grant_type: 'authorization_code', client_id: clientId, client_secret: clientSecret, code: back.get('code')!, redirect_uri: BACK, code_verifier: proof.verifier })
  }
  /** The statement with which the service account asks for a token. */
  const statement = (file: KeyFile, claims: Record<string, unknown>, more: { key?: KeyObject; kid?: string } = {}) => {
    const iat = Math.floor(now() / 1000)
    const text = `${part({ alg: 'RS256', typ: 'JWT', kid: more.kid ?? file.private_key_id })}.${part({ iss: file.client_email, aud: file.token_uri, iat, exp: iat + 3600, ...claims })}`
    return `${text}.${sign('sha256', Buffer.from(text), more.key ?? createPrivateKey(file.private_key)).toString('base64url')}`
  }
  const state = (assertion: string) => token({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
  const newKey = async () => (await apps().do('google', 'service_account', { new_key: true })).file as KeyFile
  return {
    authorize,
    token,
    signIn,
    statement,
    state,
    newKey,
    /** The token of a person who agreed to these scopes and to nothing else. */
    asPerson: async (key: string, ...scopes: string[]): Promise<string> => (await signIn(key, scopes)).body.access_token,
    /** The token of the service account: for somebody of the company, or (`null`) in its own name. */
    async asService(mail: string | null, ...scopes: string[]): Promise<string> {
      const got = await state(statement(await newKey(), { scope: scopes.map(scopeOf).join(' '), ...(mail === null ? {} : { sub: mail }) }))
      if (got.status !== 200) throw new Error(`no token: ${got.text}`)
      return got.body.access_token
    },
    /** `gmail.googleapis.com/gmail/v1/users/me/messages`, or a whole address. */
    call: (access: string, method: string, address: string, body?: unknown, headers: Record<string, string> = {}) =>
      ask(address.startsWith('http://') ? address : `${apps().at(address.split('/')[0]!)}/${address.split('/').slice(1).join('/')}`, method, body, { ...bearer(access), ...headers }),
  }
}
/** The status and the reason of a refusal, or its word (`NOT_FOUND`) where Google gives no reason. */
export const refusal = async (got: Promise<Got>) => {
  const { status, body } = await got
  return [status, body?.error?.errors?.[0]?.reason ?? body?.error?.status ?? body?.error]
}
