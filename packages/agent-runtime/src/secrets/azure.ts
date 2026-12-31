/**
 * The way into Azure: who the program is there, and tokens for one of its services. Read on 28 December 2026:
 * - the identity of a machine: https://learn.microsoft.com/entra/identity/managed-identities-azure-resources/how-to-use-vm-token
 * - that of an app or a container: https://learn.microsoft.com/azure/app-service/overview-managed-identity
 * - a certificate in place of a secret: https://learn.microsoft.com/entra/identity-platform/certificate-credentials
 * - the clouds beside the usual one: https://learn.microsoft.com/entra/identity-platform/authentication-national-cloud
 *
 * And secrets in Azure Key Vault: https://learn.microsoft.com/rest/api/keyvault/secrets/get-secret/get-secret
 */
import { randomUUID } from 'node:crypto'
import type { Fetch } from '../http/index.ts'
import { certificateHead, certificateIn, checkFits, privateKeyIn, signedJwt, UnusableKey } from './keys.ts'
import type { SecretSource } from './local.ts'
import type { AzureAccess, AzureSettings, KeyPlace } from './places.ts'
import { Access, type Answer, ask, inside, type KeyService } from './service.ts'
import { SecretUnreadable } from './unreadable.ts'
import { readOwn } from './vault.ts'

const SERVICE = 'Azure Key Vault'
const API_VERSION = '2025-07-01'
/** Where a machine in Azure asks for its own identity. It never leaves the machine's host. */
const MACHINE = 'http://169.254.169.254/metadata/identity/oauth2/token'
const JWT_OF_CLIENT = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
/** So long the signed word of the program holds. Azure takes at most ten minutes. */
const ASSERTION_S = 5 * 60

export interface AzureIdentity {
  access: AzureAccess
  signInAddress: string
  /** For which service of Azure the token is. */
  audience: string
  /** The field of the settings that says who the program is. */
  setting: string
  /** Where else it may stand, for whoever has never opened the settings file. */
  orOnPage?: string
  /** How somebody names one of several identities of a machine there. */
  identityIn?: string
}
export interface AzureParts {
  fetch: Fetch
  own: SecretSource
  now: () => Date
  machineAddress?: string
  /** An app or a container finds its own identity at an address that stands here. */
  env?: Record<string, string | undefined>
}

/** The words of Azure for what an administrator has to repair. Its sentences can change, and they hold names and times. */
const WHY: Readonly<Record<string, string>> = {
  AADSTS7000215: 'The secret of the client is wrong. Azure shows its value only once, and the id beside it is not the secret.',
  AADSTS7000222: 'The secret of the client has ended.',
  AADSTS700016: 'There is no client with this id in the tenant.',
  AADSTS90002: 'There is no such tenant in this cloud of Azure.',
  AADSTS700027: 'Azure does not know the certificate of the client, or its key does not belong to it.',
  AADSTS70021: 'Azure does not trust the token of the pod: the federated credential of the identity names another issuer, account or audience.',
  AADSTS700213: 'Azure does not trust the token of the pod: the federated credential of the identity names another account.',
  AADSTS700211: 'Azure does not trust the token of the pod: the federated credential of the identity names another issuer.',
  AADSTS700212: 'Azure does not trust the token of the pod: the federated credential of the identity names another audience.',
  AADSTS700024: 'What the program has signed is not valid at this time. Look at the clock of this machine.',
  AADSTS500011: 'This cloud of Azure does not know the service that the token is for: look at "audience".',
  AADSTS50001: 'This cloud of Azure does not know the service that the token is for: look at "audience".',
}

const codeIn = (body: unknown): string | null => {
  const text = inside(body, 'error_description')
  return typeof text === 'string' ? (/^AADSTS\d{4,8}\b/.exec(text)?.[0] ?? null) : null
}
const wordIn = (body: unknown): string | null => {
  const word = inside(body, 'error')
  return typeof word === 'string' && /^[\w-]{1,60}$/.test(word) ? word : null
}

/** Tokens of the program for one service of Azure. */
export function azureLogin({ access, signInAddress, audience, setting, orOnPage, identityIn = 'access: { identity: … }' }: AzureIdentity, { fetch, own, now, machineAddress = MACHINE, env = process.env }: AzureParts): Access {
  const readProof = (place: KeyPlace) => readOwn(own, place, 'The Runtime has nothing to sign in to Azure with.')
  const look = `Look at "${setting}" in the settings${orOnPage === undefined ? '' : `, or at ${orOnPage}`}.`
  const refused = ({ status, body }: Answer, why: string): SecretUnreadable => {
    const said = [codeIn(body) ?? wordIn(body)].filter((one) => one !== null)
    return new SecretUnreadable('not_allowed', `Azure does not let the Runtime in (HTTP ${[status, ...said].join(', ')}). ${why === '' ? '' : `${why} `}${look}`)
  }

  async function ofMachine(identity: string | null): Promise<Answer> {
    const { IDENTITY_ENDPOINT: place, IDENTITY_HEADER: proof } = env
    const isApp = !!place && !!proof && machineAddress === MACHINE
    const asked = new URLSearchParams({ 'api-version': isApp ? '2019-08-01' : '2018-02-01', resource: audience, ...(identity !== null && { client_id: identity }) })
    const service = 'The identity service of the machine'
    const answer = await ask(fetch, service, `${isApp ? place : machineAddress}?${asked}`, { headers: isApp ? { 'x-identity-header': proof } : { metadata: 'true' } })
    // it says so while it is renewed, for a minute or so
    if (!isApp && (answer.status === 404 || answer.status === 410)) throw new SecretUnreadable('away', `${service} is not ready (HTTP ${answer.status}).`)
    if (answer.status !== 200) {
      throw refused(answer, identity === null ? `This machine has no identity, or it has several: then name one by its client id, as in ${identityIn}.` : `This machine has no identity with the client id "${identity}".`)
    }
    return answer
  }

  async function ofClient(client: Exclude<AzureAccess, 'machine' | { identity: string }>): Promise<Answer> {
    const address = `${signInAddress}/${encodeURIComponent(client.tenant)}/oauth2/v2.0/token`
    const proof = async (): Promise<Record<string, string>> => {
      if ('secret' in client) return { client_secret: await readProof(client.secret) }
      const signed = 'tokenFile' in client ? await readProof({ file: client.tokenFile }) : await signedFor(client, address)
      return { client_assertion_type: JWT_OF_CLIENT, client_assertion: signed }
    }
    const answer = await ask(fetch, 'The sign-in of Azure', address, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: client.clientId, scope: `${audience}/.default`, ...(await proof()) }).toString(),
    })
    if (answer.status !== 200) throw refused(answer, WHY[codeIn(answer.body) ?? ''] ?? '')
    return answer
  }

  /** A word that only the owner of the certificate can sign, for this address alone. */
  async function signedFor({ clientId, certificate, password }: Extract<AzureAccess, { certificate: unknown }>, address: string): Promise<string> {
    const pem = await readProof(certificate)
    const word = password && (await readProof(password))
    try {
      const { chain, endsAt } = certificateIn(pem, { password: word })
      const { key } = privateKeyIn(pem, word)
      checkFits(key, 'PS256')
      if (endsAt <= now()) throw new UnusableKey(`has ended on ${endsAt.toISOString().slice(0, 10)}`)
      const at = Math.floor(now().getTime() / 1000)
      return signedJwt('PS256', certificateHead('x5t#S256', chain), { aud: address, iss: clientId, sub: clientId, jti: randomUUID(), iat: at, nbf: at - 30, exp: at + ASSERTION_S }, key)
    } catch (error) {
      if (error instanceof UnusableKey) throw new SecretUnreadable('not_usable', `The certificate of the client ${error.message}. ${look}`)
      throw error
    }
  }

  async function signIn(): Promise<{ token: string; seconds: number }> {
    const answer = access === 'machine' ? await ofMachine(null) : 'identity' in access ? await ofMachine(access.identity) : await ofClient(access)
    const token = inside(answer.body, 'access_token')
    if (typeof token !== 'string') throw refused(answer, 'The answer has no token in it.')
    // the identity of a machine writes the numbers as a text, and that of an app says only when it ends
    const [life, end] = [Number(inside(answer.body, 'expires_in')), Number(inside(answer.body, 'expires_on'))]
    const seconds = Number.isFinite(life) ? life : Number.isFinite(end) ? end - now().getTime() / 1000 : 3_600
    return { token, seconds }
  }
  return new Access(signIn, now)
}

/** Who a token of Azure is for, for a sentence to a person. Azure alone says what it may do. */
export interface AzureName {
  /** The name of the identity or of the machine, where the token has it. */
  name: string | null
  clientId: string | null
  tenant: string | null
}
export function nameInToken(token: string): AzureName {
  let claims: unknown = null
  try {
    claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'))
  } catch {
    // some services give tokens that nobody else can read
  }
  const word = (name: string): string | null => {
    const value = inside(claims, name)
    return typeof value === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} ._()/-]{0,300}$/u.test(value.replace(/^\//, '')) ? value : null
  }
  const place = word('xms_mirid')?.split('/').at(-1)
  return { name: place || word('app_displayname'), clientId: word('appid') ?? word('azp'), tenant: word('tid') }
}

export function azureService(settings: AzureSettings, parts: AzureParts): KeyService {
  const { address } = settings
  const { fetch } = parts
  const login = azureLogin({ ...settings, setting: 'secrets.azure.access' }, parts)

  return {
    async read(name, signal) {
      const get = (token: string) => ask(fetch, SERVICE, `${address}/secrets/${encodeURIComponent(name)}?api-version=${API_VERSION}`, { headers: { accept: 'application/json', authorization: `Bearer ${token}` } }, signal)
      const first = await login.token()
      let { status, body } = await get(first)
      if (status === 401) ({ status, body } = await get(await login.token(first)))
      if (status === 401) throw new SecretUnreadable('not_allowed', `${SERVICE} does not accept the identity of the Runtime.`)
      // also for one that is turned off
      if (status === 403) throw new SecretUnreadable('not_allowed', `${SERVICE} does not let the Runtime read "${name}", or the secret is turned off.`)
      if (status === 404) throw new SecretUnreadable('not_there', `There is no "${name}" in ${SERVICE}.`)
      if (status !== 200) throw new SecretUnreadable('not_allowed', `${SERVICE} refused to give "${name}" (HTTP ${status}).`)
      const value = inside(body, 'value')
      if (typeof value !== 'string') throw new SecretUnreadable('not_usable', `"${name}" in ${SERVICE} has no value.`)
      return value
    },
    // https://learn.microsoft.com/rest/api/keyvault/secrets/set-secret/set-secret: it makes a new version, and a new secret where there is none
    async write(name, value, signal) {
      const put = (token: string) => ask(fetch, SERVICE, `${address}/secrets/${encodeURIComponent(name)}?api-version=${API_VERSION}`, { method: 'PUT', headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ value }) }, signal)
      const first = await login.token()
      let { status } = await put(first)
      if (status === 401) ({ status } = await put(await login.token(first)))
      if (status === 401 || status === 403) throw new SecretUnreadable('not_allowed', `${SERVICE} does not let the Runtime write "${name}". It needs the role "Key Vault Secrets Officer" there.`)
      if (status !== 200) throw new SecretUnreadable('not_allowed', `${SERVICE} took no new value for "${name}" (HTTP ${status}).`)
    },
  }
}
