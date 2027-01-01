/**
 * Made-up Azure (MCH-13): the sign-in of an application with somebody else's token, and a storage account; and a key vault (CTL-9).
 *
 *   https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-considerations
 *   https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-client-creds-grant-flow#third-case-access-token-request-with-a-federated-credential
 *   https://learn.microsoft.com/en-us/entra/identity-platform/reference-error-codes
 *   https://learn.microsoft.com/en-us/rest/api/storageservices/put-blob
 *   https://learn.microsoft.com/en-us/rest/api/keyvault/keys/wrap-key/wrap-key, …/unwrap-key and …/get-key
 *   https://learn.microsoft.com/en-us/azure/key-vault/general/rest-error-codes
 */
import { type CloudAnswer, type CloudCall, type Files, formOf, type Issuers, jsonOf, random, TokenRefused } from './core.ts'
import { type Keys, keysNamed } from './keys.ts'

/** A vault, and a Managed HSM, whose keys are asked in the same words. */
const VAULTS = /\.(vault\.azure\.net|managedhsm\.azure\.net)$/

export interface AzureTenant {
  id: string
  apps: Array<{
    client: string
    /** At most 20, each for exactly one subject: "The issuer, subject and audience values are case-sensitive" and take no `*`. */
    federated: Array<{ issuer: string; subject: string; audiences: string[] }>
  }>
  /** The application's rights on the files of an account. */
  storage: Array<{ account: string; containers: string[]; clients: string[] }>
  /** The application's right to wrap and unwrap with the keys of a vault (the role Key Vault Crypto Service Encryption User); `name`: `https://<vault>.vault.azure.net/keys/<key>`. */
  keys?: Array<{ name: string; clients: string[] }>
}

const json = (status: number, body: object): CloudAnswer => ({ status, body })
const blobError = (status: number, code: string, message: string): CloudAnswer => ({ status, body: `<?xml version="1.0" encoding="utf-8"?><Error><Code>${code}</Code><Message>${message}</Message></Error>`, headers: { 'content-type': 'application/xml', 'x-ms-error-code': code } })

export class FakeAzure {
  private readonly tokens = new Map<string, { client: string; scope: string; until: number }>()
  readonly files: Files = new Map()
  readonly keys: Keys
  constructor(readonly tenant: AzureTenant, private readonly issuers: Issuers) {
    this.keys = keysNamed((tenant.keys ?? []).map(({ name }) => name), 'rsa')
  }

  handles = (host: string): boolean => host === 'login.microsoftonline.com' || host.endsWith('.blob.core.windows.net') || VAULTS.test(host)

  isFor = (call: CloudCall): boolean => call.path.startsWith(`/${this.tenant.id}/`) || this.tenant.storage.some(({ account }) => call.host === `${account}.blob.core.windows.net`) || (this.tenant.keys ?? []).some(({ name }) => name.startsWith(`https://${call.host}/`))

  async handle(call: CloudCall): Promise<CloudAnswer> {
    if (VAULTS.test(call.host)) return this.vault(call)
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

  private async vault(call: CloudCall): Promise<CloudAnswer> {
    const [, path = '', id, verb] = /^(\/keys\/[A-Za-z0-9-]+)(?:\/([a-z0-9]{32}))?(?:\/(wrapkey|unwrapkey))?$/.exec(call.path) ?? []
    const use = verb === 'wrapkey' ? 'wrap' : verb === 'unwrapkey' ? 'unwrap' : 'describe'
    const name = `https://${call.host}${path}`
    const key = this.keys.get(name)
    const token = this.tokens.get(/^Bearer (.+)$/.exec(call.headers.authorization ?? '')?.[1] ?? '')
    const error = (status: number, code: string, message: string, inner?: string): CloudAnswer => {
      if (token) key?.write(use, token.client, null, inner ?? code, call.now)
      return json(status, { error: { code, message, ...(inner && { innererror: { code: inner } }) } })
    }
    if (!path || (verb && call.method !== 'POST') || (!verb && call.method !== 'GET')) return error(404, 'NotFound', 'Not found')
    if (!token || token.until <= call.now) return error(401, 'Unauthorized', 'AKV10000: Request is missing a Bearer or PoP token.')
    const meant = `https://${VAULTS.exec(call.host)![1]}`
    if (token.scope !== meant) return error(401, 'Unauthorized', `AKV10022: Invalid audience. Expected ${meant}.`)
    if (!/^(7\.\d|2025-07-01)$/.test(call.query.get('api-version') ?? '')) return error(400, 'BadParameter', 'The specified version is not recognized.')
    if (!this.tenant.keys?.find((one) => one.name === name)?.clients.includes(token.client)) return error(403, 'Forbidden', "Caller is not authorized to perform action on resource. If role assignments, deny assignments or role definitions were changed recently, please observe propagation time.", 'ForbiddenByRbac')
    const missing = () => error(404, 'KeyNotFound', `A key with (name/id) ${path.slice('/keys/'.length)}${id ? `/${id}` : ''} was not found in this key vault. If you recently deleted this key you may be able to recover it using the correct recovery command.`)
    // a key that was deleted is kept for some weeks, and until somebody brings it back it is as good as gone
    if (!key || key.standing === 'gone' || key.standing === 'leaving') return missing()
    const failing = await key.trouble()
    if (failing) return error(failing, failing === 429 ? 'Throttled' : 'ServiceUnavailable', failing === 429 ? 'Request was not processed because too many requests were received.' : 'The service is unavailable.')
    const version = id ? key.version(id) : key.now
    if (!version) return missing()
    const isOn = key.standing === 'on' && version.isOn
    if (use === 'describe') {
      const { n, e } = version.pair!.publicKey.export({ format: 'jwk' }) as { n: string; e: string }
      key.write(use, token.client, null, null, call.now)
      return json(200, { key: { kid: `${name}/${version.id}`, kty: 'RSA', key_ops: ['wrapKey', 'unwrapKey'], n, e }, attributes: { enabled: isOn, recoveryLevel: 'Recoverable+Purgeable' } })
    }
    if (!isOn) return error(403, 'Forbidden', `Operation ${use === 'wrap' ? 'wrapKey' : 'unwrapKey'} is not allowed on a disabled key.`, 'KeyDisabled')
    const body = jsonOf(call)
    if (!id || body.alg !== 'RSA-OAEP-256') return error(400, 'BadParameter', `Property alg has invalid value ${String(body.alg)}`)
    const given = new Uint8Array(Buffer.from(String(body.value ?? ''), 'base64url'))
    const answer = use === 'wrap' ? key.closeFor(version, given) : key.openFor(version, given)
    if (!answer) return error(400, 'BadParameter', 'The parameter is incorrect.')
    key.write(use, token.client, null, null, call.now)
    return json(200, { kid: `${name}/${version.id}`, value: Buffer.from(answer).toString('base64url') })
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
