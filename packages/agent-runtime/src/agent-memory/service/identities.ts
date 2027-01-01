/**
 * Who the Runtime is for a memory service of a cloud: what its machine, container or pod is there, so that nobody gives it a key, or what an
 * administrator has given. The settings say which, and nothing here writes a key into a message.
 */
import { machineNow } from '../../clock/index.ts'
import type { Clock } from '../../contracts/index.ts'
import { signedForAws } from '../../http/aws.ts'
import type { Fetch } from '../../http/index.ts'
import { type GoogleAccess, googleAccess, GoogleAccessProblem } from '../../models/google-access.ts'
import { awsMachine, type AwsIdentity } from '../../secrets/aws.ts'
import { azureLogin, type AzureIdentity } from '../../secrets/azure.ts'
import { localSecrets, SecretMissing } from '../../secrets/local.ts'
import type { AzureAccess } from '../../secrets/places.ts'
import type { Access } from '../../secrets/service.ts'
import { SecretUnreadable } from '../../secrets/unreadable.ts'
import { McpMemoryServers } from './mcp/server.ts'
import { ServiceProblem } from './service.ts'

/** `machine`: the role or the managed identity of the machine, the container or the pod. `workload`: the identity that Kubernetes gives to the pod, at Azure. `key`: somebody has given one. */
export type SignInWay = 'machine' | 'workload' | 'key'

export interface ToSign {
  method: string
  url: string
  body: string | null
  /** Those that say what is asked, beside the usual ones. A cloud that signs the request signs them too. */
  headers?: Record<string, string>
}
/** The headers that say who asks. `isAgain`: the last ones were refused. Rejects with `ServiceProblem`. */
export type SignIn = (request: ToSign, options: { signal: AbortSignal; isAgain: boolean }) => Promise<Record<string, string>>

export interface IdentityParts {
  fetch: Fetch
  clock: Pick<Clock, 'machineNow' | 'now'>
  env?: Record<string, string | undefined>
}

const CLOUDS = [
  { hosts: /\.azure\.us$/, signIn: 'https://login.microsoftonline.us', audience: 'https://ai.azure.us' },
  { hosts: /\.azure\.cn$/, signIn: 'https://login.partner.microsoftonline.cn', audience: 'https://ai.azure.cn' },
]
const USUAL_CLOUD = { signIn: 'https://login.microsoftonline.com', audience: 'https://ai.azure.com' }

/** One for the program: a token that is there already is used for all areas that sign in with the same identity. */
export class ServiceIdentities {
  private readonly google: GoogleAccess
  private readonly machines = new Map<string, () => Promise<AwsIdentity>>()
  private readonly logins = new Map<string, Access>()

  /** The MCP servers that keep the memory of an area, with their sessions. */
  readonly servers: McpMemoryServers

  constructor(private readonly parts: IdentityParts) {
    this.servers = new McpMemoryServers(parts)
    this.google = googleAccess({ fetch: parts.fetch, clock: parts.clock, ...(parts.env && { env: parts.env }) })
  }

  /** `key`: null for the role of the machine. Else the id of the access key and its secret with a colon between them, and a third part for a session. */
  amazon({ service, region, key }: { service: string; region: string; key: (() => Promise<string>) | null }): SignIn {
    const identity = key === null ? this.machineAt(region) : async () => awsKeyIn(await key())
    return (request) => said(async () => {
      const { host, pathname, searchParams } = new URL(request.url)
      const signed = signedForAws(
        { method: request.method, host, path: pathname, query: [...searchParams], headers: { ...(request.body !== null && { 'content-type': 'application/json' }), ...request.headers }, body: request.body ?? '' },
        await identity(), { service, region, now: machineNow(this.parts.clock) },
      )
      const { host: _, ...headers } = signed
      return headers
    })
  }

  /** `key`: the secret of the app registration `client` in the tenant. */
  microsoft({ host, way, tenant, client, signInAddress, key, audience }: { host: string; way: SignInWay; tenant?: string; client?: string; signInAddress?: string; key(): Promise<string>; /** Left out: that of AI Foundry. */ audience?: string }): SignIn {
    const cloud = CLOUDS.find(({ hosts }) => hosts.test(host)) ?? USUAL_CLOUD
    const token = async (isAgain: boolean): Promise<string> => {
      const access = this.azureAccess(way, tenant, client)
      const secret = way === 'key' ? await key() : null
      const identity: AzureIdentity = { access, signInAddress: signInAddress ?? cloud.signIn, audience: audience ?? cloud.audience, setting: 'signIn', orOnPage: audience === undefined ? 'how the memory service signs in' : 'how the Runtime signs in at the service' }
      // another secret is another sign-in
      const id = JSON.stringify([identity, secret === null ? null : Bun.hash(secret).toString(36)])
      let login = this.logins.get(id)
      if (!login) {
        const { fetch, env, clock } = this.parts
        const own = secret === null ? localSecrets(env ?? process.env) : { read: () => Promise.resolve(secret) }
        login = azureLogin(identity, { fetch, own, now: () => machineNow(clock), ...(env && { env }) })
        this.logins.set(id, login)
      }
      return login.token(isAgain ? login.held() : null)
    }
    return (_request, { isAgain }) => said(async () => ({ authorization: `Bearer ${await token(isAgain)}` }))
  }

  /** `key`: null for the role of the machine or the pod. Else the JSON key of a service account. */
  ofGoogle({ key }: { key: (() => Promise<string>) | null }): SignIn {
    // the one that a request has shown, so that another request beside it, which has a newer one already, does not ask for a third
    const shown = new WeakMap<ToSign, string>()
    return (request, { signal, isAgain }) => said(async () => {
      const token = await this.google.token(key === null ? null : await key(), signal, { refused: isAgain ? shown.get(request) ?? null : null })
      shown.set(request, token)
      return { authorization: `Bearer ${token}` }
    })
  }

  private machineAt(region: string): () => Promise<AwsIdentity> {
    let machine = this.machines.get(region)
    if (!machine) this.machines.set(region, (machine = awsMachine(region, this.parts.fetch, 'signIn')))
    return machine
  }

  private azureAccess(way: SignInWay, tenant: string | undefined, client: string | undefined): AzureAccess {
    // with several identities on one machine, the settings name one by its client id
    if (way === 'machine') return client === undefined ? 'machine' : { identity: client }
    if (way === 'key') return { tenant: tenant!, clientId: client!, secret: { env: 'GIVEN' } }
    // Kubernetes says so to each pod with a workload identity: https://azure.github.io/azure-workload-identity/docs/quick-start.html
    const { AZURE_TENANT_ID: podTenant, AZURE_CLIENT_ID: podClient, AZURE_FEDERATED_TOKEN_FILE: tokenFile } = this.parts.env ?? process.env
    const [ofTenant, clientId] = [tenant ?? podTenant, client ?? podClient]
    if (!ofTenant || !clientId || !tokenFile) throw new ServiceProblem('key', 'This pod has no workload identity of Azure: AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_FEDERATED_TOKEN_FILE say who it is.')
    return { tenant: ofTenant, clientId, tokenFile }
  }
}

/** Null: it does not look like one. */
export function awsKeyParts(text: string): AwsIdentity | null {
  const [accessKeyId, secretAccessKey, sessionToken, ...more] = text.trim().split(':')
  if (!accessKeyId || !secretAccessKey || sessionToken === '' || more.length > 0 || /\s/.test(text.trim())) return null
  return { accessKeyId, secretAccessKey, ...(sessionToken !== undefined && { sessionToken }) }
}
function awsKeyIn(text: string): AwsIdentity {
  const parts = awsKeyParts(text)
  if (parts === null) throw new ServiceProblem('key', 'The key is no access key of AWS: it is the id of the access key, a colon, and its secret.')
  return parts
}

/** Why nobody could sign in, as every other problem of the service. */
async function said<T>(ask: () => Promise<T>): Promise<T> {
  try {
    return await ask()
  } catch (error) {
    if (error instanceof SecretUnreadable) throw new ServiceProblem(error.code === 'away' ? 'away' : 'key', `${error.message.charAt(0).toUpperCase()}${error.message.slice(1)}`)
    if (error instanceof SecretMissing) throw new ServiceProblem('key', error.message)
    if (error instanceof GoogleAccessProblem) throw new ServiceProblem(error.status === null || error.status >= 500 ? 'away' : 'key', error.message)
    throw error
  }
}
