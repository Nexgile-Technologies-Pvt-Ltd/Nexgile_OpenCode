/** Secrets in HashiCorp Vault or OpenBao: the engine for keys and values, version 1 or 2. https://developer.hashicorp.com/vault/api-docs */
import type { Fetch } from '../http/index.ts'
import type { SecretSource } from './local.ts'
import { type KeyPlace, splitReference, type VaultSettings } from './places.ts'
import { Access, type Answer, ask, inside, type KeyService } from './service.ts'
import { fieldOf, SecretUnreadable, withField } from './unreadable.ts'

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

  async function call(path: string, init: { method: string; body?: string }, signal?: AbortSignal): Promise<Answer> {
    const send = (token: string) => ask(fetch, SERVICE, `${address}/v1/${path}`, { ...init, headers: { ...common, 'x-vault-token': token, ...(init.body !== undefined && { 'content-type': 'application/json' }) } }, signal)
    const first = 'token' in access ? await readOwn(own, access.token) : await login!.token()
    const answer = await send(first)
    // the same number says "not with this token" and "not this secret"
    return answer.status === 403 && login ? send(await login.token(first)) : answer
  }

  /** All fields that lie there now. `version`: only of the second version of the engine. */
  async function fieldsAt(path: string, signal?: AbortSignal): Promise<{ fields: unknown; version: number | null }> {
    const { status, body } = await call(path, { method: 'GET' }, signal)
    if (status === 403) throw new SecretUnreadable('not_allowed', `${SERVICE} does not let the Runtime read "${path}".`)
    // also for one that was deleted, and for one that the token may not see
    if (status === 404) throw new SecretUnreadable('not_there', `There is no "${path}" in ${SERVICE}, or it was deleted. With version 2 of the engine, "data/" stands behind the name of the engine.`)
    if (status !== 200) throw new SecretUnreadable('not_allowed', `${SERVICE} refused to give "${path}" (HTTP ${status}).`)
    const data = inside(body, 'data')
    const isSecondVersion = typeof inside(data, 'metadata') === 'object' && typeof inside(data, 'data') === 'object'
    return isSecondVersion ? { fields: inside(data, 'data'), version: Number(inside(data, 'metadata', 'version')) } : { fields: data, version: null }
  }

  return {
    async read(reference, signal) {
      const { path, field } = splitReference(reference)
      return fieldOf((await fieldsAt(path, signal)).fields, field!, `"${path}" in ${SERVICE}`)
    },
    async write(reference, value, signal) {
      const { path, field } = splitReference(reference)
      const { fields, version } = await fieldsAt(path, signal)
      const all = withField(fields, field!, value, `"${path}" in ${SERVICE}`)
      // with the version that was read, so that nobody's change of another field gets lost
      const { status } = await call(path, { method: 'POST', body: version === null ? all : JSON.stringify({ options: { cas: version }, data: JSON.parse(all) as unknown }) }, signal)
      if (status === 403) throw new SecretUnreadable('not_allowed', `${SERVICE} does not let the Runtime write "${path}". Its policy needs "create" and "update" there.`)
      if (status === 400 && version !== null) throw new SecretUnreadable('away', `Somebody else has changed "${path}" in ${SERVICE} at the same moment. Try it again.`)
      if (status !== 200 && status !== 204) throw new SecretUnreadable('not_allowed', `${SERVICE} took no new value for "${path}" (HTTP ${status}).`)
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
