/** Secrets in HashiCorp Vault or OpenBao: the engine for keys and values, version 1 or 2. https://developer.hashicorp.com/vault/api-docs */
import type { Fetch } from '../http/index.ts'
import type { SecretSource } from './local.ts'
import { type KeyPlace, splitReference, type VaultSettings } from './places.ts'
import { Access, ask, inside, type KeyService } from './service.ts'
import { fieldOf, SecretUnreadable } from './unreadable.ts'

const SERVICE = 'Vault'

export function vaultService(settings: VaultSettings, { fetch, own, now }: { fetch: Fetch; own: SecretSource; now: () => Date }): KeyService {
  const { address, namespace, access } = settings
  // a proxy of Vault can ask for the second header, and Vault itself does not mind it
  const common = { accept: 'application/json', 'x-vault-request': 'true', ...(namespace === undefined ? {} : { 'x-vault-namespace': namespace }) }

  async function signIn(mount: string, body: () => Promise<object>): Promise<{ token: string; seconds: number }> {
    const { status, body: answer } = await ask(fetch, SERVICE, `${address}/v1/auth/${mount}/login`, { method: 'POST', headers: { ...common, 'content-type': 'application/json' }, body: JSON.stringify(await body()) })
    const token = inside(answer, 'auth', 'client_token')
    if (status !== 200 || typeof token !== 'string') throw new SecretUnreadable('not_allowed', `${SERVICE} does not let the Runtime in (HTTP ${status} at "auth/${mount}/login"). Look at "secrets.vault.access" in the settings.`)
    // 0: it holds until somebody takes it back
    const seconds = Number(inside(answer, 'auth', 'lease_duration'))
    return { token, seconds: seconds > 0 ? seconds : 3_600 }
  }
  const login =
    'token' in access
      ? null
      : new Access(
          'roleId' in access
            ? () => signIn(access.mount, async () => ({ role_id: access.roleId, secret_id: await readOwn(own, access.secretId) }))
            : () => signIn(access.mount, async () => ({ role: access.kubernetesRole, jwt: await readOwn(own, { file: access.tokenFile }) })),
          now,
        )

  return {
    async read(reference, signal) {
      const { path, field } = splitReference(reference)
      const place = `"${path}" in ${SERVICE}`
      const get = async (token: string) => ask(fetch, SERVICE, `${address}/v1/${path}`, { headers: { ...common, 'x-vault-token': token } }, signal)
      const first = 'token' in access ? await readOwn(own, access.token) : await login!.token()
      let { status, body } = await get(first)
      // the same number says "not with this token" and "not this secret"
      if (status === 403 && login) ({ status, body } = await get(await login.token(first)))
      if (status === 403) throw new SecretUnreadable('not_allowed', `${SERVICE} does not let the Runtime read "${path}".`)
      // also for one that was deleted, and for one that the token may not see
      if (status === 404) throw new SecretUnreadable('not_there', `There is no ${place}, or it was deleted. With version 2 of the engine, "data/" stands behind the name of the engine.`)
      if (status !== 200) throw new SecretUnreadable('not_allowed', `${SERVICE} refused to give "${path}" (HTTP ${status}).`)
      const data = inside(body, 'data')
      const isSecondVersion = typeof inside(data, 'metadata') === 'object' && typeof inside(data, 'data') === 'object'
      return fieldOf(isSecondVersion ? inside(data, 'data') : data, field!, place)
    },
  }
}

/** What the Runtime itself needs for the service. */
export async function readOwn(own: SecretSource, place: KeyPlace, without = 'The Runtime has no access to the key service.'): Promise<string> {
  try {
    return await own.read(place)
  } catch (error) {
    throw new SecretUnreadable('not_allowed', `${without} ${error instanceof Error ? error.message : ''}`.trim())
  }
}
