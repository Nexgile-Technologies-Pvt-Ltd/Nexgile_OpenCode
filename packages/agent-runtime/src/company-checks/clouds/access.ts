/** Who the Runtime is for the service of a cloud: the identity of its machine or an account where there is one, and else a key. */
import { machineNow } from '../../clock/index.ts'
import { signedForAws } from '../../http/aws.ts'
import type { Fetch } from '../../http/index.ts'
import { type GoogleAccess, GoogleAccessProblem } from '../../models/google-access.ts'
import { awsMachine, azureLogin, SecretMissing, type SecretSource, SecretUnreadable } from '../../secrets/index.ts'
import type { Clock } from '../../contracts/index.ts'
import { NoAnswer } from '../servers.ts'
import type { CloudServer, OuterPlace } from './servers.ts'

export interface AccessParts {
  fetch: Fetch
  clock: Pick<Clock, 'now'>
  google: GoogleAccess
  /** For the secrets of the sign-in at Azure, which the program reads itself. */
  own: SecretSource
  /** The value of a key, wherever it lies. The operators of the area hear of one that cannot be read. */
  readKey(areaId: string, server: Pick<CloudServer, 'id' | 'name'>, place: OuterPlace): Promise<string>
  /** Why no text may go to this service now, not even one that is made up: a sentence. Null: it may. */
  whyNot?(id: string): string | null
}
export interface Asked {
  areaId: string
  url: string
  body: string
  signal: AbortSignal
  /** The last request came back with 401, so another token is needed. */
  isRefused: boolean
}
/** The headers for one request. They are made again for each try, since a signature has the time in it. */
export type Access = (asked: Asked) => Promise<() => Record<string, string>>

const bearer = (token: string) => () => ({ authorization: `Bearer ${token}` })

function accessOf(server: CloudServer, { fetch, clock, google, own, readKey }: AccessParts): Access {
  const now = () => machineNow(clock)
  const setting = `checks.${server.id}.access`
  switch (server.kind) {
    case 'azure-content-safety':
    case 'azure-ai-language': {
      const { access, signInAddress, audience } = server
      if (access !== 'machine' && 'key' in access) {
        return async ({ areaId }) => {
          const key = await readKey(areaId, server, access.key)
          return () => ({ 'ocp-apim-subscription-key': key })
        }
      }
      const login = azureLogin({ access, signInAddress, audience, setting }, { fetch, own, now })
      return async ({ isRefused }) => bearer(isRefused ? await login.token(await login.token()) : await login.token())
    }
    case 'bedrock-guardrail': {
      const { access, region } = server
      const machine = access === 'machine' ? awsMachine(region, fetch, setting) : null
      const keys = async (areaId: string, { accessKeyId, secretAccessKey, sessionToken }: Exclude<typeof access, 'machine'>) => ({
        accessKeyId: await readKey(areaId, server, accessKeyId), secretAccessKey: await readKey(areaId, server, secretAccessKey), ...(sessionToken && { sessionToken: await readKey(areaId, server, sessionToken) }),
      })
      return async ({ areaId, url, body }) => {
        const identity = machine ? await machine() : await keys(areaId, access as Exclude<typeof access, 'machine'>)
        const { host, pathname } = new URL(url)
        return () => {
          const { host: _, ...headers } = signedForAws({ method: 'POST', host, path: pathname, headers: { 'content-type': 'application/json' }, body }, identity, { service: 'bedrock', region, now: now() })
          return headers
        }
      }
    }
    case 'model-armor': {
      const { access } = server
      return async ({ areaId, signal }) => bearer(await google.token(access === 'machine' ? null : await readKey(areaId, server, access.serviceAccount), signal))
    }
    case 'nemo-guardrails': {
      const { access } = server
      return async ({ areaId }) => (access === 'none' ? () => ({}) : bearer(await readKey(areaId, server, access.key)))
    }
  }
}

/** Throws `NoAnswer` with the reason, which never holds a key. */
export function accessTo(server: CloudServer, parts: AccessParts): Access {
  const access = accessOf(server, parts)
  return async (asked) => {
    try {
      return await access(asked)
    } catch (err) {
      asked.signal.throwIfAborted()
      if (err instanceof SecretMissing || err instanceof SecretUnreadable || err instanceof GoogleAccessProblem) throw new NoAnswer('no_access', err.message)
      throw err
    }
  }
}
