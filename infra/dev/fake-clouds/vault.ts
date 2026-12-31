/**
 * A made-up HashiCorp Vault (MCH-13): the sign-in with a token (`auth/jwt`) and secrets in version 2 of the key-value store.
 *
 *   https://developer.hashicorp.com/vault/api-docs/auth/jwt
 *   https://developer.hashicorp.com/vault/docs/auth/jwt#bound-claims
 *   https://developer.hashicorp.com/vault/api-docs/secret/kv/kv-v2
 */
import { type CloudAnswer, type CloudCall, type Issuers, jsonOf, like, random, TokenRefused } from './core.ts'

export interface VaultServer {
  host: string
  mount: string
  issuer: string
  roles: Array<{
    name: string
    bound_audiences: string[]
    bound_subject?: string
    bound_claims?: Record<string, string | string[]>
    bound_claims_type?: 'string' | 'glob'
    user_claim: string
    policies: string[]
    ttl: number
  }>
  /** By name: which paths, and what may be done there. */
  policies: Record<string, Array<{ path: string; capabilities: string[] }>>
  secrets: Record<string, Record<string, string>>
}

const json = (status: number, body: object): CloudAnswer => ({ status, body })
const no = (status: number, ...errors: string[]): CloudAnswer => json(status, { errors })

export class FakeVault {
  private readonly tokens = new Map<string, { policies: string[]; until: number }>()
  constructor(readonly server: VaultServer, private readonly issuers: Issuers) {}

  handles = (host: string): boolean => host === this.server.host

  isFor = (call: CloudCall): boolean => this.handles(call.host)

  async handle(call: CloudCall): Promise<CloudAnswer> {
    const path = decodeURIComponent(call.path).replace(/^\/v1\//, '')
    if (path === `auth/${this.server.mount}/login` && (call.method === 'POST' || call.method === 'PUT')) return this.login(call)
    const token = this.tokens.get(call.headers['x-vault-token'] ?? '')
    if (!token || token.until <= call.now) return no(403, 'permission denied')
    if (path === 'auth/token/revoke-self' && (call.method === 'POST' || call.method === 'PUT')) {
      this.tokens.delete(call.headers['x-vault-token']!)
      return { status: 204 }
    }
    const may = call.method === 'GET' ? 'read' : call.method === 'POST' || call.method === 'PUT' ? 'update' : 'delete'
    if (!token.policies.some((name) => this.server.policies[name]?.some((rule) => like(rule.path, path) && rule.capabilities.includes(may)))) return no(403, '1 error occurred:\n\t* permission denied\n\n')
    const name = path.replace(/^secret\/data\//, '')
    if (call.method !== 'GET') {
      this.server.secrets[name] = (jsonOf(call).data ?? {}) as Record<string, string>
      return json(200, { data: { version: 1 } })
    }
    const data = this.server.secrets[name]
    return data ? json(200, { request_id: crypto.randomUUID(), lease_id: '', renewable: false, lease_duration: 0, data: { data, metadata: { version: 1 } } }) : no(404)
  }

  private async login(call: CloudCall): Promise<CloudAnswer> {
    const { role: name, jwt } = jsonOf(call)
    const role = this.server.roles.find((one) => one.name === name)
    if (!jwt) return no(400, 'missing token')
    if (!role) return no(400, `role "${String(name)}" could not be found`)
    let claims: Record<string, any>
    try {
      claims = await this.issuers.believe(jwt, (issuer) => (issuer === this.server.issuer ? { issuer, audiences: role.bound_audiences } : null), call.now, { leeway: 60 })
    } catch (error) {
      if (!(error instanceof TokenRefused)) throw error
      const words: Partial<Record<TokenRefused['fault'], string>> = { issuer: 'invalid issuer (iss) claim', audience: 'invalid audience (aud) claim: audience claim does not match any bound audience', expired: 'token is expired', early: 'token not yet valid' }
      return no(400, `error validating token: ${words[error.fault] ?? 'error verifying token signature: no known key successfully validated the token signature'}`)
    }
    if (role.bound_subject !== undefined && role.bound_subject !== claims.sub) return no(400, 'error validating token: invalid subject (sub) claim')
    for (const [claim, wanted] of Object.entries(role.bound_claims ?? {})) {
      const value = claims[claim]
      const has = value === undefined ? [] : [value].flat().map(String)
      if (![wanted].flat().some((one) => has.some((mine) => (role.bound_claims_type === 'glob' ? like(one, mine) : one === mine)))) return no(400, `error validating claims: claim "${claim}" ${has.length ? 'does not match any associated bound claim values' : 'is missing'}`)
    }
    if (typeof claims[role.user_claim] !== 'string') return no(400, `claim "${role.user_claim}" not found in token`)
    const token = `hvs.${random(24)}`
    this.tokens.set(token, { policies: ['default', ...role.policies], until: call.now + role.ttl * 1000 })
    return json(200, { auth: { client_token: token, accessor: random(24), policies: ['default', ...role.policies], token_policies: ['default', ...role.policies], metadata: { role: role.name }, lease_duration: role.ttl, renewable: true, token_type: 'service' } })
  }
}
