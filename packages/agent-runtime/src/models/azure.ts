/**
 * Azure without a key (MDL-1): the token of the program for the resource of a connection, and the addresses of its models. Read on 28 December 2026:
 * - https://learn.microsoft.com/azure/foundry/foundry-models/how-to/configure-entra-id
 * - https://learn.microsoft.com/azure/foundry-classic/openai/how-to/managed-identity
 */
import type { Fetch } from '../http/index.ts'
import { type AzureAccess, azureLogin, type AzureParts, nameInToken } from '../secrets/index.ts'
import type { ConnectionSettings } from './settings.ts'

export type AzureConnection = Extract<ConnectionSettings, { kind: 'azure-openai' }>

/** Azure keeps a token of a machine for hours and gives the same one again, so one that a resource refuses is not asked for at each call. */
const AGAIN_MS = 60_000

/** Each cloud of Azure has its own sign-in and its own names for the services. */
const CLOUDS = [
  { hosts: /\.azure\.us$/, signIn: 'https://login.microsoftonline.us', audience: 'https://cognitiveservices.azure.us' },
  { hosts: /\.azure\.cn$/, signIn: 'https://login.partner.microsoftonline.cn', audience: 'https://cognitiveservices.azure.cn' },
  { hosts: /\.services\.ai\.azure\.com$/, signIn: 'https://login.microsoftonline.com', audience: 'https://ai.azure.com' },
]
const USUAL_CLOUD = { signIn: 'https://login.microsoftonline.com', audience: 'https://cognitiveservices.azure.com' }

const hostOf = ({ address }: Pick<AzureConnection, 'address'>): string => new URL(address).hostname.toLowerCase()

/** Where the program signs in for this connection, and for which service the token is. */
export function azureCloud(connection: Pick<AzureConnection, 'address' | 'signInAddress' | 'audience'>): { signInAddress: string; audience: string } {
  const { signIn, audience } = CLOUDS.find(({ hosts }) => hosts.test(hostOf(connection))) ?? USUAL_CLOUD
  return { signInAddress: connection.signInAddress ?? signIn, audience: connection.audience ?? audience }
}

/** The resource as an administrator finds it in Azure: the first part of its own address. */
export function azureResource(connection: Pick<AzureConnection, 'address'>): string {
  const host = hostOf(connection)
  const [, name] = /^([^.]+)\.(?:openai|cognitiveservices|services\.ai)\.azure\.(?:com|us|cn)$/.exec(host) ?? []
  return name === undefined ? `the resource at ${host}` : `the resource "${name}"`
}

/** The address of the resource without the way to one of its APIs, which many copy with it. */
const rootOf = ({ address }: Pick<AzureConnection, 'address'>): string => address.replace(/\/+$/, '').replace(/\/(openai(\/v1)?|anthropic(\/v1(\/messages)?)?)$/, '')

export function azureAddress(connection: AzureConnection): string {
  if (connection.api === 'chat') return `${rootOf(connection)}/openai/v1`
  if (connection.api === 'messages') return `${rootOf(connection)}/anthropic`
  return connection.address.replace(/\/+$/, '')
}

export function azureVectorsAddress(connection: AzureConnection, deployment: string): string {
  const { apiVersion } = connection
  const root = rootOf(connection)
  if (/^(v1|preview|latest)$/.test(apiVersion)) return `${root}/openai/v1/embeddings${apiVersion === 'v1' ? '' : `?api-version=${apiVersion}`}`
  return `${root}/openai/deployments/${encodeURIComponent(deployment)}/embeddings?api-version=${encodeURIComponent(apiVersion)}`
}

export interface AzureToken {
  /** Rejects with `SecretUnreadable`. */
  token(): Promise<string>
  /** Another one in place of one that was refused, or null when there is none. */
  again(refused: string): Promise<string | null>
  /** The one that is there already, or null. Nobody is asked for it. */
  held(): string | null
}

/** The tokens of all connections, each asked for once for all calls. */
export type AzureTokens = (name: string, connection: AzureConnection & { access: AzureAccess }) => AzureToken

export function azureTokens(parts: AzureParts): AzureTokens {
  const known = new Map<string, AzureToken>()
  return (name, connection) => {
    const identity = { access: connection.access, ...azureCloud(connection), setting: `models.connections.${name}.access`, orOnPage: 'how it signs in, on the page Models of the Console' }
    const id = JSON.stringify(identity)
    let one = known.get(id)
    if (!one) known.set(id, (one = tokenOf(azureLogin(identity, parts), parts.now)))
    return one
  }
}

function tokenOf(login: ReturnType<typeof azureLogin>, now: () => Date): AzureToken {
  let askedAt = 0
  return {
    token: () => login.token(),
    held: () => login.held(),
    async again(refused) {
      try {
        const current = await login.token()
        if (current !== refused) return current
        const at = now().getTime()
        if (at - askedAt < AGAIN_MS) return null
        askedAt = at
        const fresh = await login.token(refused)
        return fresh === refused ? null : fresh
      } catch {
        // the answer that the resource has given says more than this
        return null
      }
    },
  }
}

/** Sends with the token, and once more with another one when it is refused: an administrator can take a token back before its end. */
export function withAzureToken(send: Fetch, login: AzureToken, first: string, onToken: (token: string) => void): Fetch {
  return async (input, init) => {
    const ask = (token: string) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      for (const name of ['api-key', 'x-api-key']) headers.delete(name)
      headers.set('authorization', `Bearer ${token}`)
      return send(input, { ...init, headers })
    }
    const response = await ask(first)
    if (response.status !== 401) return response
    const other = await login.again(first)
    if (other === null) return response
    onToken(other)
    await response.body?.cancel()
    return ask(other)
  }
}

/** A page waits so long for the name of an identity, and then does without it. */
const NAME_WITHIN_MS = 1000

/**
 * The name of the identity with which the program signs in for this connection. Null: it has none, or nobody knows it. `wasTested`: the program signs in
 * for the name if it has to. Another copy of it can have made the test, or this one before it began again.
 */
export async function signedInAs(tokens: AzureTokens, name: string, connection: ConnectionSettings, wasTested: boolean): Promise<string | null> {
  if (connection.kind !== 'azure-openai' || connection.access === undefined) return null
  const login = tokens(name, { ...connection, access: connection.access })
  const token = login.held() ?? (wasTested ? await Promise.race([login.token().catch(() => null), Bun.sleep(NAME_WITHIN_MS).then(() => null)]) : null)
  return token === null ? null : nameInToken(token).name
}

/** Who the program is there, in the words of an administrator. */
export function azureName(access: AzureAccess, token: string): { who: string; tenant: string | null } {
  const { name, clientId, tenant } = nameInToken(token)
  const written = access === 'machine' ? null : 'identity' in access ? access.identity : access.clientId
  const id = name ?? written ?? clientId
  return { who: id === null ? 'the identity of this machine' : `the identity "${id}"`, tenant: tenant ?? (access !== 'machine' && 'tenant' in access ? access.tenant : null) }
}
