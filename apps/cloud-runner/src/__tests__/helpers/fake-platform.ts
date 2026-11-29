/**
 * The fake platform every runner issue's tests and manual checks use (RUN-01 step 12): a `Bun.serve`
 * on 127.0.0.1 that signs tokens as PLT-08 and PLT-15 would (Ed25519, PLT-09's claims and `typ`
 * values), serves PLT-09's JWKS at `GET /internal/v1/jwks.json`, and answers every other
 * `/internal/v1/runner/*` path with 404 `{ "error": "not_faked" }` until a route is set.
 *
 * Each later issue adds the default answer of the routes it uses, in PLT-15's shapes (RUN-04
 * `register`, `refresh`, `protector-key`, `secrets` and RUN-04's part of `heartbeat`; RUN-03
 * `git-credentials`, `workspace`; RUN-08 the rest of `heartbeat`; RUN-05, RUN-08 and RUN-12 `events`),
 * and `fake-platform.test.ts` parses every default answer with the schemas of
 * `@nexgile/platform-client/internal` so the fake cannot drift. `route()` replaces a default (for
 * example a `protector-key` that answers 500) and `unroute()` brings it back.
 *
 * RUN-04's defaults: `register` takes the bootstrap token once (a second use answers 401 `token_used`)
 * and gives a session token (`nrs_`) every other route needs (401 otherwise); `protector-key` answers
 * the data keys (`TEST_DATA_KEY` until `rotateDataKey()` or `setDataKeys()`); `secrets` answers
 * `setSecrets()`'s set (empty, version `1` at first); `heartbeat` answers both versions and
 * `desiredState: 'running'`.
 *
 * `scripts/dev-platform.ts` starts it for manual checks; `test-tokens.ts` wraps its signing code.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { RunnerHeartbeat } from '@nexgile/platform-client/internal'
import { chmodSync, writeFileSync } from 'node:fs'
import { exportJWK, generateKeyPair, importJWK, SignJWT, type JWK, type JWTPayload } from 'jose'

type SigningSecret = Awaited<ReturnType<typeof importJWK>>
import { PLATFORM_CALL_TOKEN_TYP, RUNNER_ACCESS_TOKEN_TYP } from '../../token-claims.ts'

export const JWKS_PATH = '/internal/v1/jwks.json'

type Handler = (req: Request) => Response | Promise<Response>

export interface SigningKey {
  kid: string
  privateJwk: JWK
  publicJwk: JWK
}

export interface SignOptions {
  /** Header `typ` (default the runner access token's). */
  typ?: string
  /** Header `kid` (default the signing key's own). */
  kid?: string
  /** Sign with this key instead of the platform's current one (a key the JWKS does not have). */
  key?: SigningKey
}

/** A data key as PLT-09 gives it (`key`: 32 bytes in base64). */
export interface FakeDataKey {
  keyId: string
  key: string
}

/** The fixed data key every fake platform starts with (32 bytes, base64). Tests only. */
export const TEST_DATA_KEY: FakeDataKey = { keyId: 'wk_v1_7e57da7a', key: Buffer.alloc(32, 0x5c).toString('base64') }

export function newDataKey(version: number): FakeDataKey {
  return { keyId: `wk_v${version}_${randomBytes(4).toString('hex')}`, key: randomBytes(32).toString('base64') }
}

export interface FakePlatform {
  url: string                                   // http://127.0.0.1:<port>, for NEXGILE_PLATFORM_URL
  issuer: string
  jwksUrl: string
  orgId: string
  workspaceId: string
  runnerId: string
  bootstrapToken: string                        // an nrb_ value; writeCredentialFile(path) writes it with mode 0600
  writeCredentialFile(path: string): void
  mintClientToken(opts: { sub: string; role: 'owner' | 'editor' | 'viewer'; name?: string; rid?: string; ttlSeconds?: number; jti?: string }): Promise<string>
  mintPlatformCall(opts: { service: string; actSub: string }): Promise<string>
  /** Signs any claims with the platform key (or `opts.key`): the base of `test-tokens.ts`. */
  sign(claims: JWTPayload, opts?: SignOptions): Promise<string>
  /** The key tokens are signed with now. */
  currentKey(): SigningKey
  /** A new signing key, published in the JWKS and used from now on; the old one stays published. */
  rotateKey(): Promise<SigningKey>
  route(method: 'GET' | 'POST', path: string, handler: Handler): void
  unroute(method: 'GET' | 'POST', path: string): void
  /** RUN-04: the data keys `protector-key` answers now. */
  dataKeys(): { current: FakeDataKey; previous: FakeDataKey[] }
  /** A new current data key; the old one goes first into `previous` (PLT-09's rotation). */
  rotateDataKey(): FakeDataKey
  setDataKeys(current: FakeDataKey, previous?: FakeDataKey[]): void
  /** What `secrets` answers; the heartbeat answer carries its version. */
  setSecrets(env: Record<string, string>, version: string): void
  /** Every heartbeat body received, oldest first. */
  heartbeats(): RunnerHeartbeat[]
  /** The session tokens `register` and `refresh` gave (tests check they never appear in logs). */
  sessionTokens(): string[]
  requests: Array<{ method: string; path: string; body: unknown }>   // every call received, with the Authorization header removed
  stop(): Promise<void>
}

export interface FakePlatformOptions {
  port?: number
  orgId?: string
  workspaceId?: string
  runnerId?: string
  /** Reuse a key (dev-platform.ts keeps it in <dir>/key.json). */
  key?: SigningKey
  bootstrapToken?: string
  /** Called for every request (dev-platform.ts prints them). */
  onRequest?: (entry: { method: string; path: string; body: unknown }) => void
  /** RUN-04: the data key to start with (default `TEST_DATA_KEY`). */
  dataKey?: FakeDataKey
  /** `register`'s `settings.heartbeatSeconds` (default 30, PLT-15's). */
  heartbeatSeconds?: number
  /** `register`'s session token lifetime (default 24 hours, PLT-15's). */
  sessionTtlSeconds?: number
  /**
   * After each accepted `register`, make a new bootstrap token and hand it over, as PLT-07 does for each
   * start (dev-platform.ts writes it to the credential file, so the runner can be started again).
   */
  onBootstrapReissued?: (token: string) => void
}

export async function generateSigningKey(): Promise<SigningKey> {
  const { privateKey, publicKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true })
  const kid = `fake-${randomUUID().slice(0, 8)}`
  const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: 'EdDSA', use: 'sig' }
  const privateJwk = { ...(await exportJWK(privateKey)), kid, alg: 'EdDSA' }
  return { kid, privateJwk, publicJwk }
}

export function newBootstrapToken(): string {
  return `nrb_${randomBytes(32).toString('base64url')}`
}

const privateKeys = new Map<string, SigningSecret>()

/** Signs claims with a key, as PLT-09's signer does (EdDSA, `typ`, `kid`). */
export async function signToken(key: SigningKey, claims: JWTPayload, opts: Omit<SignOptions, 'key'> = {}): Promise<string> {
  let secret = privateKeys.get(key.kid)
  if (!secret) {
    secret = await importJWK(key.privateJwk, 'EdDSA')
    privateKeys.set(key.kid, secret)
  }
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA', typ: opts.typ ?? RUNNER_ACCESS_TOKEN_TYP, kid: opts.kid ?? key.kid })
    .sign(secret)
}

/** Who a fake platform is: the claims every token it mints carries. */
export interface FakePlatformIds {
  issuer: string
  orgId: string
  workspaceId: string
  runnerId: string
}

export type ClientTokenOptions = Parameters<FakePlatform['mintClientToken']>[0] & { workspaceId?: string }

/** PLT-08's client token claims (PLT-09's `RunnerTokenClaims`); `workspaceId` mints one for another workspace. */
export function clientTokenClaims(ids: FakePlatformIds, o: ClientTokenOptions): JWTPayload {
  const iat = Math.floor(Date.now() / 1000)
  const ws = o.workspaceId ?? ids.workspaceId
  return {
    iss: ids.issuer,
    aud: `nexgile-runner:${ws}`,
    sub: o.sub,
    org: ids.orgId,
    ws,
    rid: o.rid ?? ids.runnerId,
    role: o.role,
    name: o.name ?? 'Test Person',
    cid: `cid-${randomUUID().slice(0, 8)}`,
    scope: 'rpc',
    jti: o.jti ?? randomUUID(),
    iat,
    exp: iat + (o.ttlSeconds ?? 60),
  }
}

/** PLT-15's platform-call token claims (`sub: platform:<service>`, `act.sub`). */
export function platformCallTokenClaims(ids: FakePlatformIds, o: { service: string; actSub: string }): JWTPayload {
  const iat = Math.floor(Date.now() / 1000)
  return {
    iss: ids.issuer,
    aud: `nexgile-runner:${ids.workspaceId}`,
    sub: `platform:${o.service}`,
    act: { sub: o.actSub },
    org: ids.orgId,
    ws: ids.workspaceId,
    rid: ids.runnerId,
    scope: 'platform_call',
    jti: randomUUID(),
    iat,
    exp: iat + 60,
  }
}

export async function startFakePlatform(opts: FakePlatformOptions = {}): Promise<FakePlatform> {
  const orgId = opts.orgId ?? randomUUID()
  const workspaceId = opts.workspaceId ?? randomUUID()
  const runnerId = opts.runnerId ?? randomUUID()
  let bootstrapToken = opts.bootstrapToken ?? newBootstrapToken()
  const keys: SigningKey[] = [opts.key ?? await generateSigningKey()]
  const routes = new Map<string, Handler>()
  const requests: FakePlatform['requests'] = []
  const defaults = new Map<string, Handler>()
  let dataKey = opts.dataKey ?? TEST_DATA_KEY
  let previousKeys: FakeDataKey[] = []
  let keyVersion = Number(/^wk_v(\d+)_/.exec(dataKey.keyId)?.[1] ?? 1)
  let secrets = { env: {} as Record<string, string>, version: '1' }
  let bootstrapUsed = false
  const sessions = new Set<string>()
  const issuedSessions: string[] = []
  const heartbeats: RunnerHeartbeat[] = []
  const newSession = () => {
    const token = `nrs_${randomBytes(32).toString('base64url')}`
    sessions.add(token)
    issuedSessions.push(token)
    return { sessionToken: token, expiresAt: new Date(Date.now() + (opts.sessionTtlSeconds ?? 86_400) * 1000).toISOString() }
  }
  const bearer = (req: Request) => /^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? ''
  const unauthorized = (error: string) => Response.json({ error }, { status: 401 })
  const withSession = (handler: (req: Request) => Response | Promise<Response>): Handler => req => (sessions.has(bearer(req)) ? handler(req) : unauthorized('token_invalid'))
  const noStore = { headers: { 'cache-control': 'no-store' } }


  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: opts.port ?? 0,
    async fetch(req) {
      const url = new URL(req.url)
      const text = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text()
      let body: unknown = undefined
      if (text) {
        try { body = JSON.parse(text) } catch { body = text }
      }
      const entry = { method: req.method, path: url.pathname, body }
      requests.push(entry)
      opts.onRequest?.(entry)
      const handler = routes.get(`${req.method} ${url.pathname}`) ?? defaults.get(`${req.method} ${url.pathname}`)
      if (handler) return handler(new Request(req.url, { method: req.method, headers: req.headers, ...(text ? { body: text } : {}) }))
      if (req.method === 'GET' && url.pathname === JWKS_PATH) {
        return Response.json({ keys: keys.map(k => k.publicJwk) }, { headers: { 'cache-control': 'max-age=300' } })
      }
      if (url.pathname.startsWith('/internal/v1/runner/')) return Response.json({ error: 'not_faked' }, { status: 404 })
      return Response.json({ error: 'not_found' }, { status: 404 })
    },
  })
  const url = `http://127.0.0.1:${server.port}`

  const sign = (claims: JWTPayload, signOpts: SignOptions = {}): Promise<string> =>
    signToken(signOpts.key ?? keys[keys.length - 1]!, claims, signOpts)
  const ids = { issuer: url, orgId, workspaceId, runnerId }

  // RUN-04's default answers, in PLT-15's shapes.
  defaults.set('POST /internal/v1/runner/register', req => {
    if (bearer(req) !== bootstrapToken) return unauthorized('token_invalid')
    if (bootstrapUsed) return unauthorized('token_used')
    bootstrapUsed = true
    if (opts.onBootstrapReissued) {
      bootstrapToken = newBootstrapToken()
      bootstrapUsed = false
      opts.onBootstrapReissued(bootstrapToken)
    }
    return Response.json({
      ...newSession(),
      runnerInstanceId: runnerId,
      workspace: { id: workspaceId, orgId, name: 'Fake workspace', kind: 'standard', repositories: [], repositoriesVersion: '1' },
      platform: { issuer: url, jwksUrl: `${url}${JWKS_PATH}`, audience: `nexgile-runner:${workspaceId}` },
      settings: { heartbeatSeconds: opts.heartbeatSeconds ?? 30, idleStopMinutes: 30 },
    }, noStore)
  })
  defaults.set('POST /internal/v1/runner/refresh', withSession(() => Response.json(newSession(), noStore)))
  defaults.set('GET /internal/v1/runner/protector-key', withSession(() => Response.json({ keyId: dataKey.keyId, key: dataKey.key, previous: previousKeys }, noStore)))
  defaults.set('GET /internal/v1/runner/secrets', withSession(() => Response.json({ env: secrets.env, version: secrets.version }, noStore)))
  defaults.set('POST /internal/v1/runner/heartbeat', withSession(async req => {
    heartbeats.push(await req.json() as RunnerHeartbeat)
    return Response.json({ desiredState: 'running', secretsVersion: secrets.version, repositoriesVersion: '1', protectorKeyId: dataKey.keyId })
  }))

  const platform: FakePlatform = {
    url,
    issuer: url,
    jwksUrl: `${url}${JWKS_PATH}`,
    orgId,
    workspaceId,
    runnerId,
    get bootstrapToken() { return bootstrapToken },
    requests,
    writeCredentialFile(path: string) {
      writeFileSync(path, `${bootstrapToken}\n`, { mode: 0o600 })
      chmodSync(path, 0o600)
    },
    mintClientToken: o => sign(clientTokenClaims(ids, o)),
    mintPlatformCall: o => sign(platformCallTokenClaims(ids, o), { typ: PLATFORM_CALL_TOKEN_TYP }),
    sign,
    currentKey: () => keys[keys.length - 1]!,
    async rotateKey() {
      const next = await generateSigningKey()
      keys.push(next)
      return next
    },
    route(method, path, handler) {
      routes.set(`${method} ${path}`, handler)
    },
    unroute(method, path) {
      routes.delete(`${method} ${path}`)
    },
    dataKeys: () => ({ current: dataKey, previous: [...previousKeys] }),
    rotateDataKey() {
      previousKeys = [dataKey, ...previousKeys]
      keyVersion++
      dataKey = newDataKey(keyVersion)
      return dataKey
    },
    setDataKeys(current, previous = []) {
      dataKey = current
      previousKeys = [...previous]
    },
    setSecrets(env, version) {
      secrets = { env: { ...env }, version }
    },
    heartbeats: () => [...heartbeats],
    sessionTokens: () => [...issuedSessions],
    async stop() {
      server.stop(true)
    },
  }
  return platform
}
