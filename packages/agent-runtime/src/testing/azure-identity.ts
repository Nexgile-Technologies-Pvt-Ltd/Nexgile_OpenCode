/**
 * Made-up identities of Azure and a resource with models, as strict as the real ones. They know who has which right, and a token ends. Read on 28 December 2026:
 * - https://learn.microsoft.com/entra/identity/managed-identities-azure-resources/how-to-use-vm-token (the header, one of several identities, 404, 410, 429)
 * - https://learn.microsoft.com/azure/app-service/overview-managed-identity (an app: another address, another header, `expires_on` as a text)
 * - https://learn.microsoft.com/entra/identity-platform/certificate-credentials (what a signed assertion has to say)
 * - https://learn.microsoft.com/entra/identity-platform/reference-error-codes
 */
import { constants, verify, X509Certificate } from 'node:crypto'
import { MadeUpService, type Asked } from './key-services.ts'

export interface MadeUpIdentity {
  clientId: string
  name: string
  tenant: string
  /** The roles on the resource. */
  roles: string[]
}
export interface MadeUpAzure {
  service: MadeUpService
  /** Such as `http://127.0.0.1:1234/metadata/identity/oauth2/token`: for `machineAddress`. */
  machineAddress: string
  /** What an app or a container finds in its environment. */
  appEnv: Record<string, string>
  /** Those of the machine. With several, a program has to name one. */
  identities: MadeUpIdentity[]
  /** The clients that sign in with a secret, a certificate or the token of a pod. */
  clients: MadeUpClient[]
  /** How long a token holds, in seconds. */
  life: number
  /** Every token that was given, the oldest first. */
  given: string[]
  /** The answers of the next requests for a token, before the usual ones begin again. */
  faults: Array<{ status: number; body?: unknown }>
  /** What the resource says to a request with this header, or null when it may go on. */
  refuses(authorization: string | undefined, hasKey: boolean): { status: number; code: string; message: string } | null
  /** Takes back every token, as an administrator can. */
  revoke(): void
  close(): Promise<void>
}
export interface MadeUpClient extends MadeUpIdentity {
  secret?: string
  /** PEM. */
  certificate?: string
  podToken?: string
}
/** The resource with the models. */
export interface MadeUpResource {
  tenant: string
  audiences: string[]
  /** One of these roles lets somebody ask its models. */
  roles: string[]
  takesKeys: boolean
}

const JWT_OF_CLIENT = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'

export async function startAzure(resource: MadeUpResource, now: () => Date = () => new Date()): Promise<MadeUpAzure> {
  const tokens = new Map<string, { who: MadeUpIdentity; audience: string; endsAt: number }>()
  const refuse = (status: number, error: string, words: string) => ({ status, body: { error, error_description: words } })

  function tokenFor(who: MadeUpIdentity, audience: string): { token: string; endsAt: number } {
    const at = Math.floor(now().getTime() / 1000)
    const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url')
    const claims = { aud: audience, iss: `https://sts.windows.net/${who.tenant}/`, iat: at, exp: at + azure.life, appid: who.clientId, app_displayname: who.name, tid: who.tenant, jti: String(azure.given.length) }
    const token = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode(claims)}.${Buffer.from(`made-up-signature-${azure.given.length}`).toString('base64url')}`
    azure.given.push(token)
    tokens.set(token, { who, audience, endsAt: (at + azure.life) * 1000 })
    return { token, endsAt: at + azure.life }
  }

  function ofMachine(url: URL, isApp: boolean) {
    const wanted = url.searchParams.get('client_id')
    const audience = url.searchParams.get('resource')
    if (!audience) return refuse(400, 'invalid_request', 'The parameter resource is missing')
    if (azure.identities.length === 0) return refuse(400, 'invalid_request', 'Identity not found')
    if (wanted === null && azure.identities.length > 1) return refuse(400, 'invalid_request', 'Multiple user assigned identities exist, please specify the clientId / resourceId of the identity in the token request')
    const who = wanted === null ? azure.identities[0] : azure.identities.find(({ clientId }) => clientId === wanted)
    if (!who) return refuse(400, 'invalid_request', 'Identity not found')
    const { token, endsAt } = tokenFor(who, audience)
    // the numbers are texts, and an app does not say how long the token holds
    return { status: 200, body: { access_token: token, expires_on: String(endsAt), resource: audience, token_type: 'Bearer', client_id: who.clientId, ...(!isApp && { expires_in: String(azure.life) }) } }
  }

  function ofClient(tenant: string, form: URLSearchParams, address: string) {
    const client = azure.clients.find(({ clientId }) => clientId === form.get('client_id'))
    if (!azure.clients.some((one) => one.tenant === tenant)) return refuse(400, 'invalid_request', `AADSTS90002: Tenant '${tenant}' not found.`)
    if (!client || client.tenant !== tenant) return refuse(400, 'unauthorized_client', `AADSTS700016: Application with identifier '${form.get('client_id')}' was not found in the directory.`)
    if (form.get('grant_type') !== 'client_credentials') return refuse(400, 'unsupported_grant_type', 'AADSTS70003: The app requested an unsupported grant type.')
    const audience = /^(https:\/\/[^/]+)\/\.default$/.exec(form.get('scope') ?? '')?.[1]
    if (audience === undefined) return refuse(400, 'invalid_scope', 'AADSTS1002012: The provided value for scope is not valid.')
    const secret = form.get('client_secret')
    if (secret !== null) return secret === client.secret ? given(client, audience) : refuse(401, 'invalid_client', 'AADSTS7000215: Invalid client secret provided.')
    const assertion = form.get('client_assertion')
    if (assertion === null || form.get('client_assertion_type') !== JWT_OF_CLIENT) return refuse(401, 'invalid_client', "AADSTS7000218: The request body must contain the following parameter: 'client_assertion' or 'client_secret'.")
    if (client.podToken !== undefined) return assertion === client.podToken ? given(client, audience) : refuse(401, 'invalid_client', 'AADSTS700213: No matching federated identity record found for presented assertion subject.')
    // it is for this address alone, under whichever name the made-up service stands
    const wrong = client.certificate === undefined ? 'AADSTS700027' : assertionFault(assertion, client.certificate, client.clientId, address, now())
    return wrong === null ? given(client, audience) : refuse(401, 'invalid_client', `${wrong}: The certificate with identifier used to sign the client assertion is not registered on application, or the assertion is not valid.`)
  }
  const given = (who: MadeUpIdentity, audience: string) => ({ status: 200, body: { access_token: tokenFor(who, audience).token, expires_in: azure.life, token_type: 'Bearer' } })

  const answer = ({ method, path, headers, body }: Asked) => {
    const fault = azure.faults.shift()
    if (fault) return fault
    const url = new URL(path, azure.service.url)
    if (url.pathname === '/metadata/identity/oauth2/token') {
      if (method !== 'GET' || headers.metadata !== 'true' || headers['x-forwarded-for'] !== undefined) return refuse(400, 'invalid_request', 'Required metadata header not specified')
      return url.searchParams.get('api-version') === '2018-02-01' ? ofMachine(url, false) : refuse(400, 'invalid_request', 'The api-version is not supported')
    }
    if (url.pathname === '/msi/token') {
      if (headers['x-identity-header'] !== azure.appEnv.IDENTITY_HEADER) return { status: 401 }
      return url.searchParams.get('api-version') === '2019-08-01' ? ofMachine(url, true) : { status: 400 }
    }
    const tenant = /^\/([^/]+)\/oauth2\/v2\.0\/token$/.exec(url.pathname)?.[1]
    return tenant !== undefined && method === 'POST' ? ofClient(decodeURIComponent(tenant), new URLSearchParams(body), `${azure.service.url}${url.pathname}`) : { status: 404 }
  }

  const service = await new MadeUpService(answer).open()
  const azure: MadeUpAzure = {
    service,
    machineAddress: `${service.url}/metadata/identity/oauth2/token`,
    appEnv: { IDENTITY_ENDPOINT: `${service.url}/msi/token`, IDENTITY_HEADER: 'made-up-proof-of-the-app' },
    identities: [],
    clients: [],
    life: 3_600,
    given: [],
    faults: [],
    refuses(authorization, hasKey) {
      const no = (status: number, code: string, message: string) => ({ status, code, message })
      if (hasKey) return resource.takesKeys ? null : no(403, 'AuthenticationTypeDisabled', 'Key based authentication is disabled for this resource.')
      const known = tokens.get(/^Bearer (.+)$/.exec(authorization ?? '')?.[1] ?? '')
      if (!known || known.endsAt <= now().getTime() || !resource.audiences.includes(known.audience)) return no(401, '401', 'Access denied due to invalid subscription key or wrong API endpoint. Make sure to provide a valid key for an active subscription and use a correct regional API endpoint for your resource.')
      if (known.who.tenant !== resource.tenant) return no(400, 'Tenant provided in token does not match resource token', 'Token tenant does not match resource tenant.')
      if (!known.who.roles.some((role) => resource.roles.includes(role))) return no(401, 'PermissionDenied', `The principal \`00000000-0000-0000-0000-00000000000a\` lacks the required data action \`Microsoft.CognitiveServices/accounts/OpenAI/responses/write\` to perform \`POST /openai/v1/responses\` operation.`)
      return null
    },
    revoke: () => tokens.clear(),
    close: () => service.close(),
  }
  return azure
}

/** Why Azure would not take this word of a client, or null. */
function assertionFault(assertion: string, certificate: string, clientId: string, address: string, now: Date): string | null {
  const [head = '', body = '', signature = ''] = assertion.split('.')
  const read = (part: string): Record<string, unknown> => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>
  const { alg, typ, 'x5t#S256': thumbprint } = read(head)
  const { aud, iss, sub, jti, nbf, exp } = read(body) as { aud: string; iss: string; sub: string; jti: string; nbf: number; exp: number }
  const own = new X509Certificate(certificate)
  if (alg !== 'PS256' || typ !== 'JWT' || thumbprint !== Buffer.from(own.fingerprint256.replaceAll(':', ''), 'hex').toString('base64url')) return 'AADSTS700027'
  if (!verify('sha256', Buffer.from(`${head}.${body}`), { key: own.publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(signature, 'base64url'))) return 'AADSTS700027'
  if (!aud.startsWith('http') || new URL(aud).pathname !== new URL(address).pathname || iss !== clientId || sub !== clientId || !jti) return 'AADSTS700023'
  const at = now.getTime() / 1000
  return nbf > at || exp <= at || exp - at > 600 ? 'AADSTS700024' : null
}
