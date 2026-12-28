/**
 * The sign-in service of a company as far as programs need it (OPN-4): it describes itself, gives its keys, and gives a program a token for itself.
 * `token` signs whatever a test wants, also what no service would.
 */
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from 'jose'

interface Key {
  kid: string
  privateKey: CryptoKey
  jwk: object
}
async function newKey(): Promise<Key> {
  const { publicKey, privateKey } = await generateKeyPair('ES256', { extractable: true })
  const kid = crypto.randomUUID()
  return { kid, privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg: 'ES256', use: 'sig' } }
}

export const AUDIENCE = 'https://agents.acme.test'
export const SECRET = 'made-up-secret-of-a-program'

export class TokenService {
  /** Whoever asks for something, by the last part of the address. */
  readonly asked: string[] = []
  isAway = false
  private readonly server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => this.answer(request) })
  private constructor(private key: Key) {}

  static async start(): Promise<TokenService> {
    return new TokenService(await newKey())
  }

  get issuer(): string {
    return `${this.server.url.origin}/issuer`
  }

  /** The settings with this service, which programs can come from. */
  settings = (text: string): string => text.replace(/^( {2})issuer: .*\n/m, `$1issuer: ${this.issuer}\n$1programs: { audience: "${AUDIENCE}", scopes: [agents.ask] }\n`)

  /** From now on it signs with another key, and names only that one. */
  async changeKey(): Promise<void> {
    this.key = await newKey()
  }

  /** A token as RFC 9068 has it, for a program that comes for itself, with `claims` in the place of what they name. `undefined` takes one out. */
  async token(claims: JWTPayload = {}, { header = {}, key = this.key, lastsS = 600 }: { header?: { typ?: string; kid?: string }; key?: Pick<Key, 'privateKey' | 'kid'>; lastsS?: number } = {}): Promise<string> {
    const now = Math.floor(Date.now() / 1000)
    const all = { iss: this.issuer, aud: AUDIENCE, sub: 'shop', client_id: 'shop', iat: now - 5, exp: now + lastsS, jti: crypto.randomUUID(), ...claims }
    return await new SignJWT(JSON.parse(JSON.stringify(all)) as JWTPayload).setProtectedHeader({ alg: 'ES256', typ: 'at+jwt', kid: key.kid, ...header }).sign(key.privateKey)
  }

  /** In the name of a person, for a program. */
  personToken(subject: string, client = 'shop', more: JWTPayload = {}, how?: Parameters<TokenService['token']>[1]): Promise<string> {
    return this.token({ sub: subject, client_id: undefined, azp: client, sid: crypto.randomUUID(), scope: 'agents.ask', ...more }, how)
  }

  private async answer(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url)
    this.asked.push(pathname.split('/').at(-1)!)
    if (this.isAway) return Response.json({ error: 'server_error' }, { status: 503 })
    const { issuer } = this
    if (pathname.endsWith('/.well-known/openid-configuration')) return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` })
    if (pathname.endsWith('/keys')) return Response.json({ keys: [this.key.jwk] })
    if (pathname.endsWith('/token') && request.method === 'POST') {
      const [client = '', secret] = Buffer.from((request.headers.get('authorization') ?? '').replace('Basic ', ''), 'base64').toString().split(':').map(decodeURIComponent)
      const form = new URLSearchParams(await request.text())
      if (secret !== SECRET || form.get('grant_type') !== 'client_credentials') return Response.json({ error: 'invalid_client' }, { status: 401 })
      return Response.json({ access_token: await this.token({ sub: client, client_id: client, scope: form.get('scope') ?? undefined }), token_type: 'Bearer', expires_in: 600 })
    }
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  stop(): Promise<void> {
    return this.server.stop(true)
  }
}

export const strangeKey = newKey
