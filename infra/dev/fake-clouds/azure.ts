/**
 * Made-up Azure (MCH-13): the sign-in of an application with somebody else's token, and a storage account.
 *
 *   https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-considerations
 *   https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow#third-case-access-token-request-with-a-federated-credential
 *   https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes
 *   https://learn.microsoft.com/en-us/rest/api/storageservices/put-blob
 */
import { type CloudAnswer, type CloudCall, type Files, formOf, type Issuers, random, TokenRefused } from './core.ts'

export interface AzureTenant {
  id: string
  apps: Array<{
    client: string
    /** At most 20, each for exactly one subject: "The issuer, subject and audience values are case-sensitive" and take no `*`. */
    federated: Array<{ issuer: string; subject: string; audiences: string[] }>
  }>
  /** The application's rights on the files of an account. */
  storage: Array<{ account: string; containers: string[]; clients: string[] }>
}

const json = (status: number, body: object): CloudAnswer => ({ status, body })
const blobError = (status: number, code: string, message: string): CloudAnswer => ({ status, body: `<?xml version="1.0" encoding="utf-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`, headers: { 'content-type': 'application/xml', 'x-ms-error-code': code } })

export class FakeAzure {
  private readonly tokens = new Map<string, { client: string; scope: string; until: number }>()
  readonly files: Files = new Map()
  constructor(readonly tenant: AzureTenant, private readonly issuers: Issuers) {}

  handles = (host: string): boolean => host === 'login.microsoftonline.com' || host.endsWith('.blob.core.windows.net')

  isFor = (call: CloudCall): boolean => call.path.startsWith(`/${this.tenant.id}/`) || this.tenant.storage.some(({ account }) => account === call.host.split('.')[0])

  async handle(call: CloudCall): Promise<CloudAnswer> {
    if (call.host !== 'login.microsoftonline.com') return this.blob(call)
    const metadata = /^\/([^/]+)\/v2\.0\/\.well-known\/openid-configuration$/.exec(call.path)?.[1]
    if (call.method === 'GET' && metadata) {
      const at = `https://login.microsoftonline.com/${metadata}`
      return json(200, { token_endpoint: `${at}/oauth2/v2.0/token`, issuer: `${at}/v2.0`, authorization_endpoint: `${at}/oauth2/v2.0/authorize`, end_session_endpoint: `${at}/oauth2/v2.0/logout`, jwks_uri: `${at}/discovery/v2.0/keys` })
    }
    const tenant = /^\/([^/]+)\/oauth2\/v2\.0\/token$/.exec(call.path)?.[1]
    if (call.method !== 'POST' || !tenant) return json(404, {})
    const no = (error: string, code: number, said: string, status = 400): CloudAnswer =>
      json(status, { error, error_description: `AADSTS${code}: ${said} Trace ID: ${crypto.randomUUID()} Timestamp: ${new Date(call.now).toISOString()}`, error_codes: [code] })
    if (tenant !== this.tenant.id) return no('invalid_request', 90002, `Tenant '${tenant}' not found.`)
    const form = formOf(call)
    const app = this.tenant.apps.find((one) => one.client === form.client_id)
    if (form.grant_type !== 'client_credentials') return no('unsupported_grant_type', 70003, 'The app requested an unsupported grant type.')
    if (!app) return no('unauthorized_client', 700016, `Application with identifier '${form.client_id}' was not found in the directory.`)
    if (form.client_assertion_type !== 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' || !form.client_assertion) return no('invalid_client', 7000218, "The request body must contain the following parameter: 'client_assertion' or 'client_secret'.", 401)
    if (!/^https:\/\/[^ ]+\/\.default$/.test(form.scope ?? '')) return no('invalid_scope', 1002012, 'The provided value for scope is not valid. Client credential flows must have a scope value with /.default suffixed to the resource identifier.')
    let claims: Record<string, any>
    try {
      claims = await this.issuers.believe(
        form.client_assertion,
        (issuer) => {
          const of = app.federated.filter((one) => one.issuer === issuer)
          return of.length ? { issuer, audiences: of.flatMap((one) => one.audiences) } : null
        },
        call.now,
        { leeway: 300 },
      )
    } catch (error) {
      if (!(error instanceof TokenRefused)) throw error
      const { fault, claims: said } = error
      if (fault === 'issuer') return no('invalid_client', 700211, `No matching federated identity record found for presented assertion issuer '${String(said.iss)}'.`, 401)
      if (fault === 'audience') return no('invalid_client', 700212, `No matching federated identity record found for presented assertion audience '${String(said.aud)}'.`, 401)
      if (fault === 'expired') return no('invalid_client', 700024, 'Client assertion is not within its valid time range.', 401)
      return no('invalid_client', 700027, 'The certificate with identifier used to sign the client assertion is not registered on application.', 401)
    }
    if (!app.federated.some((one) => one.issuer === claims.iss && one.subject === claims.sub && one.audiences.includes(claims.aud))) return no('invalid_client', 700213, `No matching federated identity record found for presented assertion subject '${String(claims.sub)}'.`, 401)
    const token = `eyJ.${random(60)}`
    this.tokens.set(token, { client: app.client, scope: form.scope!.replace(/\/\.default$/, ''), until: call.now + 3_599_000 })
    return json(200, { token_type: 'Bearer', expires_in: 3599, ext_expires_in: 3599, access_token: token })
  }

  private blob(call: CloudCall): CloudAnswer {
    const account = this.tenant.storage.find((one) => one.account === call.host.split('.')[0])
    const token = this.tokens.get(/^Bearer (.+)$/.exec(call.headers.authorization ?? '')?.[1] ?? '')
    if (!token || token.until <= call.now) return blobError(401, 'NoAuthenticationInformation', 'Server failed to authenticate the request.')
    if (token.scope !== 'https://storage.azure.com' && token.scope !== `https://${call.host}`) return blobError(401, 'InvalidAuthenticationInfo', 'Authentication scheme Bearer is not supported for this audience.')
    if (!call.headers['x-ms-version']) return blobError(403, 'AuthenticationFailed', 'x-ms-version is missing')
    if (!account?.clients.includes(token.client)) return blobError(403, 'AuthorizationPermissionMismatch', 'This request is not authorized to perform this operation using this permission.')
    const [, container, name] = /^\/([^/]+)\/(.+)$/.exec(decodeURIComponent(call.path)) ?? []
    if (!container || !account.containers.includes(container)) return blobError(404, 'ContainerNotFound', 'The specified container does not exist.')
    const key = `${container}/${name}`
    if (call.method === 'PUT') {
      if (call.headers['x-ms-blob-type'] !== 'BlockBlob') return blobError(400, 'MissingRequiredHeader', 'x-ms-blob-type')
      this.files.set(key, call.body)
      return { status: 201 }
    }
    const file = this.files.get(key)
    return file ? { status: 200, body: file, headers: { 'content-type': 'application/octet-stream' } } : blobError(404, 'BlobNotFound', 'The specified blob does not exist.')
  }
}
