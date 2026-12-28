/** Made-up key services over HTTP. They answer as the documentation of each real one says, and keep what they were asked. */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface Asked {
  method: string
  path: string
  headers: Record<string, string>
  body: string
}
type Given = { status: number; body?: unknown; headers?: Record<string, string> }

/** One port. `answer` says what it gives. */
export class MadeUpService {
  readonly asked: Asked[] = []
  /** In place of the answer, for as long as it is set. `no_answer`: it takes the question and says nothing. */
  fault: 'none' | 'no_answer' | Given = 'none'
  /** So long after its work it answers: whoever asks can end in between. */
  answersAfterMs = 0
  private server: Server
  private port = 0

  constructor(private readonly answer: (asked: Asked) => Given) {
    this.server = createServer(async (request, response) => {
      const chunks: Buffer[] = []
      for await (const chunk of request) chunks.push(chunk as Buffer)
      const asked: Asked = { method: request.method!, path: request.url!, headers: Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)])), body: Buffer.concat(chunks).toString('utf8') }
      this.asked.push(asked)
      if (this.fault === 'no_answer') return
      const { status, body, headers = {} } = this.fault === 'none' ? this.answer(asked) : this.fault
      if (this.answersAfterMs > 0) await new Promise<void>((resolve) => setTimeout(resolve, this.answersAfterMs))
      response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(body === undefined ? '' : JSON.stringify(body))
    })
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`
  }
  async open(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(this.port, '127.0.0.1', resolve))
    this.port = (this.server.address() as AddressInfo).port
    return this
  }
  async close(): Promise<void> {
    if (!this.server.listening) return
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve())
      this.server.closeAllConnections()
    })
  }
}

/** Vault with one engine of each version. The token `t-root` always holds; those of a sign-in end after `lease` seconds. */
export function madeUpVault({ lease = 1200, namespace }: { lease?: number; namespace?: string } = {}) {
  const secrets: Record<string, Record<string, unknown>> = { 'finance/ledger': { key: 'vault-value-1', port: 443 }, 'hr/payroll': { key: 'not for finance' } }
  const tokens = new Set(['t-root'])
  let last = 0
  const denied = { status: 403, body: { errors: ['permission denied'] } }
  const service = new MadeUpService(({ method, path, headers, body }) => {
    if (headers['x-vault-request'] !== 'true') return { status: 412, body: { errors: ['missing X-Vault-Request header'] } }
    if (namespace !== undefined && headers['x-vault-namespace'] !== namespace) return { status: 404, body: { errors: [] } }
    const login = /^\/v1\/auth\/([\w/-]+)\/login$/.exec(path)
    if (login && method === 'POST') {
      const given = JSON.parse(body) as Record<string, string>
      const isRight = login[1] === 'approle' ? given.role_id === 'finance-role' && given.secret_id === 'made-up-secret-id' : login[1] === 'clusters/west' && given.role === 'agents' && given.jwt === 'made-up-pod-token'
      if (!isRight) return { status: 400, body: { errors: ['invalid role or secret ID'] } }
      const token = `t-${++last}`
      tokens.add(token)
      return { status: 200, body: { auth: { client_token: token, lease_duration: lease, renewable: true } } }
    }
    if (!tokens.has(headers['x-vault-token'] ?? '')) return denied
    if (path.startsWith('/v1/closed/')) return denied
    const second = /^\/v1\/secret\/data\/(.+)$/.exec(path)
    const first = /^\/v1\/kv\/(.+)$/.exec(path)
    const values = secrets[second?.[1] ?? first?.[1] ?? '']
    if (!values) return { status: 404, body: { errors: [] } }
    return { status: 200, body: { data: second ? { data: values, metadata: { version: 3, destroyed: false, deletion_time: '' } } : values } }
  })
  return { service, secrets, tokens }
}

export function madeUpAzure() {
  const secrets: Record<string, string> = { 'finance-ledger': 'azure-value-1' }
  const tokens = new Set<string>()
  let last = 0
  const service = new MadeUpService(({ method, path, headers, body }) => {
    const url = new URL(path, 'http://made-up')
    const signIn = (isRight: boolean, seconds: number | string) => {
      if (!isRight) return { status: 401, body: { error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret' } }
      const token = `azure-token-${++last}`
      tokens.add(token)
      return { status: 200, body: { access_token: token, expires_in: seconds, token_type: 'Bearer' } }
    }
    if (url.pathname === '/tenant-1/oauth2/v2.0/token' && method === 'POST') {
      const form = new URLSearchParams(body)
      const isClient = form.get('client_id') === 'client-1' && form.get('scope') === 'https://vault.azure.net/.default' && form.get('grant_type') === 'client_credentials'
      const isPod = form.get('client_assertion_type') === 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer' && form.get('client_assertion') === 'made-up-pod-token'
      return signIn(isClient && (form.get('client_secret') === 'made-up-client-secret' || isPod), 3599)
    }
    if (url.pathname === '/metadata/identity/oauth2/token') return signIn(headers.metadata === 'true' && url.searchParams.get('resource') === 'https://vault.azure.net' && url.searchParams.get('api-version') === '2018-02-01', '86399')
    if (url.pathname === '/secrets/finance-foreign' || !tokens.has((headers.authorization ?? '').replace('Bearer ', ''))) return { status: 401, body: { error: { code: 'Unauthorized', message: 'AKV10032: Invalid issuer.' } } }
    if (url.searchParams.get('api-version') !== '2025-07-01') return { status: 400, body: { error: { code: 'BadParameter' } } }
    const name = /^\/secrets\/([\w-]+)$/.exec(url.pathname)?.[1] ?? ''
    if (name === 'finance-off') return { status: 403, body: { error: { code: 'Forbidden', innererror: { code: 'SecretDisabled' } } } }
    if (name === 'finance-empty') return { status: 200, body: { attributes: { enabled: true } } }
    const value = secrets[name]
    if (value === undefined) return { status: 404, body: { error: { code: 'SecretNotFound' } } }
    return { status: 200, body: { value, id: `https://acme.vault.azure.net/secrets/${name}/4387e9f3d6e14c459867679a90fd0f79`, attributes: { enabled: true } } }
  })
  return { service, secrets, tokens }
}

/** It looks at who signed and what is asked, not at the signature itself: the library of AWS makes that. */
export function madeUpAws() {
  const secrets: Record<string, { SecretString: string } | { SecretBinary: string } | object> = { 'finance/ledger': { SecretString: 'aws-value-1' }, 'finance/login': { SecretString: '{"user":"agents","password":"aws-field-1","port":5432}' }, 'finance/empty': {}, 'finance/bytes': { SecretBinary: Buffer.from('aws-bytes-1').toString('base64') } }
  const refuse = (status: number, type: string) => ({ status, body: { __type: type, message: 'made-up' } })
  const service = new MadeUpService(({ headers, body }) => {
    if (headers['x-amz-target'] !== 'secretsmanager.GetSecretValue') return refuse(400, 'UnknownOperationException')
    if (!/^AWS4-HMAC-SHA256 Credential=AKIAMADEUP\/\d{8}\/eu-central-1\/secretsmanager\/aws4_request, SignedHeaders=[\w;-]+, Signature=[0-9a-f]{64}$/.test(headers.authorization ?? '')) return refuse(400, 'UnrecognizedClientException')
    const { SecretId: name } = JSON.parse(body) as { SecretId: string }
    if (name === 'finance/closed') return refuse(400, 'AccessDeniedException')
    if (name === 'finance/leaving') return refuse(400, 'InvalidRequestException')
    if (name === 'finance/busy') return refuse(400, 'ThrottlingException')
    const value = secrets[name]
    return value ? { status: 200, body: { ARN: `arn:aws:secretsmanager:eu-central-1:000000000000:secret:${name}-a1b2c3`, Name: name, VersionId: 'v', ...value } } : refuse(400, 'ResourceNotFoundException')
  })
  return { service, secrets }
}
