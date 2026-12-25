/** Secrets in Azure Key Vault. https://learn.microsoft.com/rest/api/keyvault/secrets/get-secret/get-secret */
import type { Fetch } from '../http/index.ts'
import type { SecretSource } from './local.ts'
import type { AzureAccess, AzureSettings } from './places.ts'
import { Access, ask, inside, type KeyService } from './service.ts'
import { SecretUnreadable } from './unreadable.ts'
import { readOwn } from './vault.ts'

const SERVICE = 'Azure Key Vault'
const API_VERSION = '2025-07-01'
/** Where a machine in Azure asks for its own identity. It never leaves the machine's host. */
const MACHINE = 'http://169.254.169.254/metadata/identity/oauth2/token'

export interface AzureIdentity {
  access: AzureAccess
  signInAddress: string
  /** For which service of Azure the token is. */
  audience: string
  /** The field of the settings that says who the program is. */
  setting: string
}
interface AzureParts {
  fetch: Fetch
  own: SecretSource
  now: () => Date
  machineAddress?: string
}

/** Tokens of the program for one service of Azure. */
export function azureLogin({ access, signInAddress, audience, setting }: AzureIdentity, { fetch, own, now, machineAddress = MACHINE }: AzureParts): Access {
  async function signIn(): Promise<{ token: string; seconds: number }> {
    const { status, body } = access === 'machine'
      ? await ask(fetch, 'The identity service of the machine', `${machineAddress}?${new URLSearchParams({ 'api-version': '2018-02-01', resource: audience })}`, { headers: { metadata: 'true' } })
      : await ask(fetch, 'The sign-in of Azure', `${signInAddress}/${encodeURIComponent(access.tenant)}/oauth2/v2.0/token`, {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'client_credentials',
            client_id: access.clientId,
            scope: `${audience}/.default`,
            ...('secret' in access
              ? { client_secret: await readOwn(own, access.secret) }
              : { client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: await readOwn(own, { file: access.tokenFile }) }),
          }).toString(),
        })
    const token = inside(body, 'access_token')
    if (status !== 200 || typeof token !== 'string') throw new SecretUnreadable('not_allowed', `Azure does not let the Runtime in (HTTP ${status}). Look at "${setting}" in the settings.`)
    // the identity of the machine writes the number as a text
    const seconds = Number(inside(body, 'expires_in'))
    return { token, seconds: Number.isFinite(seconds) ? seconds : 3_600 }
  }
  return new Access(signIn, now)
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
  }
}
