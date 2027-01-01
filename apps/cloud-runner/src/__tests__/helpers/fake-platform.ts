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
 * RUN-03's defaults, with `github` set: `register` and `GET workspace` list `setRepositories()`'s repositories
 * (`github.repositories` at first) with `repositoriesVersion` raised on each change, which the heartbeat answer
 * carries; `git-credentials` mints a real installation token from OPS-01's fake GitHub (an App JWT signed with its
 * key, `POST /app/installations/<id>/access_tokens`) and answers it in PLT-15's shape, with `expiresAt` at most
 * `tokenTtlSeconds` away (`onToken` lets a test expire the token at the fake GitHub then too). Without `github`,
 * `register` lists no repository and `git-credentials` answers `{ credentials: [] }`.
 *
 * RUN-19's default, with `gitHosts` set (beside `github` or alone): `register` lists their repositories too, with
 * `provider`, and `git-credentials` answers each host's fixed token in PLT-06's shape (`baseUrl`, `scopes`), or the
 * host in `unavailable` when it is `invalid`, as PLT-15 does since RUN-19; `setGitHosts()` replaces them (a token
 * replaced in PLT-06) without touching the repository list.
 *
 * RUN-05's default: `events` judges each event as PLT-15 does (`runnerEventRejection`, since RUN-08), answers
 * `{ accepted, rejected }` and records the accepted ones in `runnerEvents()`, so RUN-08 and RUN-12 reuse it; a test
 * that wants other refusals routes its own answer.
 *
 * RUN-04's defaults: `register` takes the bootstrap token once (a second use answers 401 `token_used`)
 * and gives a session token (`nrs_`) every other route needs (401 otherwise); `protector-key` answers
 * the data keys (`TEST_DATA_KEY` until `rotateDataKey()` or `setDataKeys()`); `secrets` answers
 * `setSecrets()`'s set (empty, version `1` at first); `heartbeat` answers both versions and
 * `desiredState: 'running'`.
 *
 * RUN-08's defaults: `register`'s `settings.idleStopMinutes` is `idleStopMinutes` (30); `heartbeat` records each
 * body (`heartbeats()`) and adds `setHeartbeatAnswer()`'s fields to its answer (`desiredState: 'stopped'` with
 * `stopBy` for a drain, `disabledFeatures` and `enabledFeatures` for OPS-16's switches); `setHeartbeatAnswer(null)` takes them off.
 *
 * WEB-16's default: `source-sign-ins` takes a body `SourceSignInRecordRequest` parses (400 `invalid_request` otherwise),
 * records it in `sourceSignIns()` and answers 201 `{ recorded: true }`; a test that wants a refusal (429, 403) routes its
 * own answer.
 *
 * WEB-17's default: `ai-settings` answers `setAiSettings()`'s answer (`emptyRunnerAiSettings()`, version 0, at first) and
 * the heartbeat answer carries its version as `aiSettingsVersion`; a test that wants the platform down for it routes
 * its own answer (503).
 *
 * SAG-03's defaults: `library-skills` answers `setLibrarySkills()`'s skills (none at first) in PLT-15's shape
 * (`RunnerLibrarySkillList`: the revision is the SHA-256 of the sorted `name:sha256` lines, as platform-api's, or
 * `disabled` with no skill; the organisation is `Fake organisation` at `/o/fake-org/specs/skills-library` unless set), and
 * `library-skills/:name/versions/:version/bundle` streams a listed version's tar (`application/x-tar`, its
 * `X-Content-Sha256`), 404 `not_found` for any other; a test that wants a failure routes that exact path.
 *
 * `scripts/dev-platform.ts` starts it for manual checks; `test-tokens.ts` wraps its signing code.
 */
import { createHash, createPrivateKey, createSign, randomBytes, randomUUID } from 'node:crypto'
import { CONTENT_SHA256_HEADER, SystemOpen, SYSTEMS_TUNNEL_PATH, type RunnerSystems, emptyRunnerAiSettings, RUNNER_LIBRARY_BUNDLE_CONTENT_TYPE, runnerEventRejection, SourceSignInRecordRequest, type RunnerAiSettingsResponse, type RunnerHeartbeat, type RunnerHeartbeatResponse, type RunnerLibrarySkillList, type RunnerRepository } from '@nexgile/platform-client/internal'
import { chmodSync, writeFileSync } from 'node:fs'
import type { Duplex } from 'node:stream'
import { TunnelFailed, TunnelStream } from '@nexgile/tunnel'
import { exportJWK, generateKeyPair, importJWK, SignJWT, type JWK, type JWTPayload } from 'jose'

type SigningSecret = Awaited<ReturnType<typeof importJWK>>
import { PLATFORM_CALL_TOKEN_TYP, RUNNER_ACCESS_TOKEN_TYP } from '../../token-claims.ts'

export const JWKS_PATH = '/internal/v1/jwks.json'

type Handler = (req: Request) => Response | Promise<Response>

/** SAG-03: a version the fake library lists, with its tar. */
export interface FakeLibrarySkill {
  name: string
  version: number
  tar: Uint8Array
  skillId?: string
}

/** The organisation the fake library names when a test sets none. */
export const FAKE_LIBRARY_ORGANISATION = { name: 'Fake organisation', path: '/o/fake-org/specs/skills-library' } as const

const LIBRARY_BUNDLE_PATH = /^\/internal\/v1\/runner\/library-skills\/([^/]+)\/versions\/([^/]+)\/bundle$/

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
  /** More of the protected header, such as the rights of the person (CTL-3). */
  header?: Record<string, unknown>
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
  /** What `secrets` answers (`platformEnv`: the platform's own values, for the engine only); the heartbeat answer carries its version. */
  setSecrets(env: Record<string, string>, version: string, platformEnv?: Record<string, string>): void
  /** Every heartbeat body received, oldest first. */
  heartbeats(): RunnerHeartbeat[]
  /** WEB-17: what `ai-settings` answers from now on; the heartbeat answer carries its `version`. */
  setAiSettings(answer: RunnerAiSettingsResponse): void
  /**
   * SAG-03: what `library-skills` lists from now on, and the tars its bundle route streams (`disabled`: the kill
   * switch, no skill and revision `disabled`; `organisation`: the name and page it answers).
   */
  setLibrarySkills(skills: FakeLibrarySkill[], opts?: { disabled?: boolean; organisation?: { name: string; path: string } }): void
  /** SAG-03: the list `library-skills` answers now. */
  librarySkillList(): RunnerLibrarySkillList
  /** RUN-08: fields added to every heartbeat answer from now on (null: none). */
  setHeartbeatAnswer(extra: Partial<Pick<RunnerHeartbeatResponse, 'desiredState' | 'stopBy' | 'disabledFeatures' | 'enabledFeatures' | 'containers' | 'phones'>> | null): void
  /** MCH-12: the systems of the company's network, from the next heartbeat on; `open` connects to one of them or throws `TunnelFailed`. */
  setSystems(list: RunnerSystems, open: (open: SystemOpen) => Promise<Duplex>): void
  /** RUN-03: the connected repositories (`owner/name`, or full entries); raises `repositoriesVersion`. */
  setRepositories(repositories: Array<string | RunnerRepository>): void
  /** RUN-19: the GitLab and generic connections `git-credentials` answers from now on (the repositories stay as they are). */
  setGitHosts(hosts: FakePlatformGitHost[]): void
  /** RUN-03: the repositories `register` and `workspace` answer now. */
  repositories(): RunnerRepository[]
  repositoriesVersion(): string
  /** RUN-03: the tokens `git-credentials` handed out, oldest first (tests check they never appear in logs). */
  gitTokens(): Array<{ token: string; mintedAt: number; expiresAt: number }>
  /** The session tokens `register` and `refresh` gave (tests check they never appear in logs). */
  sessionTokens(): string[]
  /** WEB-16: every sign-in `source-sign-ins` recorded, oldest first. */
  sourceSignIns(): SourceSignInRecordRequest[]
  /** RUN-05: every event `events` received, in order (a repeated id appears again, as the runner sent it). */
  runnerEvents(): Array<{ id: string; type: string; at: string; userId?: string | null; data: Record<string, unknown> } & Record<string, unknown>>
  requests: Array<{ method: string; path: string; body: unknown }>   // every call received, with the Authorization header removed
  stop(): Promise<void>
}

export interface FakePlatformOptions {
  port?: number
  /** The address to listen on (default 127.0.0.1; RUN-16's break-out suite runs it in a container on 0.0.0.0). */
  hostname?: string
  /**
   * RUN-08's wake bench: the address a runner in a container reaches this server at (a relay on the Docker
   * network's gateway, `infra/dev/relay.ts`). The issuer and `register`'s JWKS URL use it; the server still
   * listens on `hostname`. Default `url`.
   */
  publicUrl?: string
  orgId?: string
  workspaceId?: string
  /** `register`'s kind of the workspace (default `standard`; MCH-3's `environment_build`). */
  workspaceKind?: string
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
  /** CTL-7: the organisation has sets of rules, and this is their version; a test routes `GET …/rules` itself. */
  rulesVersion?: string
  /** RUN-08: `register`'s `settings.idleStopMinutes` (default 30, PLT-07's). */
  idleStopMinutes?: number
  /** `register`'s session token lifetime (default 24 hours, PLT-15's). */
  sessionTtlSeconds?: number
  /**
   * After each accepted `register`, make a new bootstrap token and hand it over, as PLT-07 does for each
   * start (dev-platform.ts writes it to the credential file, so the runner can be started again).
   */
  onBootstrapReissued?: (token: string) => void
  /** RUN-03: the fake GitHub that `git-credentials` mints tokens from, and what `register` lists. */
  github?: FakePlatformGitHub
  /** RUN-19: GitLab and generic connections, beside `github` or alone. */
  gitHosts?: FakePlatformGitHost[]
}

/** A GitLab, generic, Azure DevOps or Bitbucket connection as PLT-15's `git-credentials` hands it out (PLT-06's part, faked). */
export interface FakePlatformGitHost {
  provider: 'gitlab' | 'generic' | 'azure_devops' | 'bitbucket'
  /** The connection's URL, with the server's sub-path when it has one (`http://127.0.0.1:<port>/gitlab`), or Azure DevOps' organisation; of Bitbucket a Data Center server's. */
  baseUrl: string
  /** Its connected repositories (`group/sub/project`; `organisation/project/repository` at Azure DevOps, `PROJECT/repository` at Bitbucket). */
  repositories: string[]
  token: string
  /** RPO-3.3: how the REST API takes the token, for Azure DevOps and Bitbucket. */
  authScheme?: 'basic' | 'bearer'
  /** Default `nexgile` (GitLab takes any non-blank user name with a token). */
  username?: string
  /** Milliseconds since the epoch; default null (never expires). */
  expiresAt?: number | null
  /** Default GitLab's `api`, `read_repository`, `write_repository`; none for a generic server. */
  scopes?: string[]
  /** PLT-06 marked it invalid: answered in `unavailable`, with PLT-06's message. */
  invalid?: boolean
  /** Where `mountPath` points (default `/data/workspace`). */
  mountRoot?: string
}

/** OPS-01's fake GitHub, as the fake platform's `git-credentials` uses it (PLT-05's part, faked). */
export interface FakePlatformGitHub {
  /** `GITHUB_API_URL` (where `access_tokens` is posted). */
  apiUrl: string
  /** `GITHUB_WEB_URL` (clone URLs and the credential's `host`). */
  webUrl: string
  appId: string
  appSlug: string
  /** The fake App's bot user id (fixtures: 100001001). */
  botUserId?: number
  privateKeyPem: string
  /** The installation whose tokens it mints (fixtures: 1001 for acme-dev). */
  installationId: number
  /** The connected repositories at first (`owner/name`). */
  repositories: string[]
  /** Where `mountPath` points (default `/data/workspace`): `<root>/<owner>/<repo>`. */
  mountRoot?: string
  /** `expiresAt` at most this far after minting (default: the fake GitHub's own hour). */
  tokenTtlSeconds?: number
  /** After each minted token (a test can expire it at the fake GitHub at `expiresAt`). */
  onToken?: (token: string, expiresAt: number) => void
}

/** An App JWT (RS256, `iss` the App id) as PLT-05 signs one. */
export function signAppJwt(privateKeyPem: string, appId: string, nowSeconds = Math.floor(Date.now() / 1000)): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const body = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: nowSeconds - 60, exp: nowSeconds + 540, iss: appId })}`
  const signer = createSign('RSA-SHA256')
  signer.update(body)
  return `${body}.${signer.sign(createPrivateKey(privateKeyPem)).toString('base64url')}`
}

/** A repository entry as PLT-15's `register` lists it. */
export function repositoryEntry(fullName: string, github: Pick<FakePlatformGitHub, 'webUrl' | 'mountRoot'>, id = fullName): RunnerRepository {
  const web = github.webUrl.replace(/\/+$/, '')
  return {
    id: `repo-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`.slice(0, 100),
    fullName,
    cloneUrl: `${web}/${fullName}.git`,
    defaultBranch: 'main',
    mountPath: `${(github.mountRoot ?? '/data/workspace').replace(/\/+$/, '')}/${fullName}`,
  }
}

/** The entry of a repository that is not GitHub's as PLT-15's `register` lists it (RUN-19, RPO-3.3, RPO-4). */
export function gitHostRepositoryEntry(fullName: string, host: Pick<FakePlatformGitHost, 'provider' | 'baseUrl' | 'mountRoot'>, id = `${host.provider}-${fullName}`): RunnerRepository {
  const web = host.baseUrl.replace(/\/+$/, '')
  const [first = '', project = '', name = ''] = fullName.split('/')
  const address = { azure_devops: `${encodeURIComponent(project)}/_git/${encodeURIComponent(name)}`, bitbucket: `scm/${first.toLowerCase()}/${project}.git`, gitlab: `${fullName}.git`, generic: `${fullName}.git` }
  return {
    id: `repo-${id.replace(/[^A-Za-z0-9_-]/g, '-')}`.slice(0, 100),
    fullName,
    cloneUrl: `${web}/${address[host.provider]}`,
    defaultBranch: 'main',
    mountPath: `${(host.mountRoot ?? '/data/workspace').replace(/\/+$/, '')}/${fullName}`,
    provider: host.provider,
  }
}

/** PLT-06's text for a connection it marked invalid (`GitTokenUnavailableError`). */
export const fakeInvalidConnectionMessage = (host: string) => `The access token of the Git connection to ${host} is not valid: an owner or admin must replace it.`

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
    .setProtectedHeader({ ...opts.header, alg: 'EdDSA', typ: opts.typ ?? RUNNER_ACCESS_TOKEN_TYP, kid: opts.kid ?? key.kid })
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
  let secrets = { env: {} as Record<string, string>, platformEnv: {} as Record<string, string>, version: '1' }
  let aiSettings: RunnerAiSettingsResponse = emptyRunnerAiSettings()
  let library: { skills: Array<FakeLibrarySkill & { skillId: string; sha256: string }>; disabled: boolean; organisation: { name: string; path: string } } = { skills: [], disabled: false, organisation: { ...FAKE_LIBRARY_ORGANISATION } }
  let bootstrapUsed = false
  const sessions = new Set<string>()
  const issuedSessions: string[] = []
  const heartbeats: RunnerHeartbeat[] = []
  let systems: { list: RunnerSystems; open: (open: SystemOpen) => Promise<Duplex> } | null = null
  let heartbeatExtra: Partial<Pick<RunnerHeartbeatResponse, 'desiredState' | 'stopBy' | 'disabledFeatures' | 'enabledFeatures' | 'containers' | 'phones'>> = {}
  const runnerEvents: ReturnType<FakePlatform['runnerEvents']> = []
  const sourceSignIns: SourceSignInRecordRequest[] = []
  const github = opts.github
  let gitHosts: FakePlatformGitHost[] = [...(opts.gitHosts ?? [])]
  let repositories: RunnerRepository[] = [
    ...(github ? github.repositories.map(name => repositoryEntry(name, github)) : []),
    ...gitHosts.flatMap(h => h.repositories.map(name => gitHostRepositoryEntry(name, h))),
  ]
  let repositoriesVersion = 1
  const gitTokens: Array<{ token: string; mintedAt: number; expiresAt: number }> = []
  const workspaceInfo = () => ({ id: workspaceId, orgId, name: 'Fake workspace', kind: opts.workspaceKind ?? 'standard', repositories, repositoriesVersion: String(repositoriesVersion) })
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


  const server = Bun.serve<{ stream: TunnelStream | null }>({
    hostname: opts.hostname ?? '127.0.0.1',
    port: opts.port ?? 0,
    // One connection of a program to a system of the company's network, and the relay's part of it
    websocket: {
      message(socket, message) {
        const { data } = socket
        if (data.stream) return data.stream.heard(typeof message === 'string' ? message : new Uint8Array(message))
        const asked = SystemOpen.parse(JSON.parse(String(message)))
        const stream = new TunnelStream({ send: (part) => { socket.send(part) }, close: () => socket.close() })
        data.stream = stream
        stream.on('error', () => undefined)
        systems!.open(asked).then((to) => {
          stream.say({ t: 'ready' })
          to.on('error', () => stream.destroy())
          stream.pipe(to).pipe(stream)
        }, (error: unknown) => {
          stream.say({ t: 'failed', code: error instanceof TunnelFailed ? error.code : 'failed', ...(error instanceof TunnelFailed && error.note ? { note: error.note } : {}) })
          stream.destroy()
        })
      },
      close(socket) {
        socket.data.stream?.lost()
      },
    },
    async fetch(req, server) {
      const url = new URL(req.url)
      if (systems && url.pathname === SYSTEMS_TUNNEL_PATH) {
        if (!sessions.has(bearer(req))) return unauthorized('token_invalid')
        return server.upgrade(req, { data: { stream: null } }) ? undefined : new Response(null, { status: 426 })
      }
      const text = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text()
      let body: unknown = undefined
      if (text) {
        try { body = JSON.parse(text) } catch { body = text }
      }
      const entry = { method: req.method, path: url.pathname, body }
      requests.push(entry)
      opts.onRequest?.(entry)
      const handler = routes.get(`${req.method} ${url.pathname}`) ?? defaults.get(`${req.method} ${url.pathname}`)
        ?? (req.method === 'GET' && LIBRARY_BUNDLE_PATH.test(url.pathname) ? libraryBundle : undefined)
      if (handler) return handler(new Request(req.url, { method: req.method, headers: req.headers, ...(text ? { body: text } : {}) }))
      if (req.method === 'GET' && url.pathname === JWKS_PATH) {
        return Response.json({ keys: keys.map(k => k.publicJwk) }, { headers: { 'cache-control': 'max-age=300' } })
      }
      if (url.pathname.startsWith('/internal/v1/runner/')) return Response.json({ error: 'not_faked' }, { status: 404 })
      return Response.json({ error: 'not_found' }, { status: 404 })
    },
  })
  const url = opts.publicUrl?.replace(/\/+$/, '') ?? `http://127.0.0.1:${server.port}`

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
      workspace: workspaceInfo(),
      platform: { issuer: url, jwksUrl: `${url}${JWKS_PATH}`, audience: `nexgile-runner:${workspaceId}` },
      settings: { heartbeatSeconds: opts.heartbeatSeconds ?? 30, idleStopMinutes: opts.idleStopMinutes ?? 30 },
      ...(opts.rulesVersion === undefined ? {} : { rulesVersion: opts.rulesVersion }),
      ...(heartbeatExtra.containers ? { containers: heartbeatExtra.containers } : {}),
    }, noStore)
  })
  defaults.set('POST /internal/v1/runner/refresh', withSession(() => Response.json(newSession(), noStore)))
  defaults.set('GET /internal/v1/runner/protector-key', withSession(() => Response.json({ keyId: dataKey.keyId, key: dataKey.key, previous: previousKeys }, noStore)))
  defaults.set('GET /internal/v1/runner/secrets', withSession(() => Response.json({ env: secrets.env, platformEnv: secrets.platformEnv, version: secrets.version }, noStore)))
  defaults.set('POST /internal/v1/runner/heartbeat', withSession(async req => {
    heartbeats.push(await req.json() as RunnerHeartbeat)
    return Response.json({ desiredState: 'running', secretsVersion: secrets.version, repositoriesVersion: String(repositoriesVersion), protectorKeyId: dataKey.keyId, aiSettingsVersion: aiSettings.version, ...(systems ? { systemsVersion: systems.list.version } : {}), ...heartbeatExtra })
  }))
  defaults.set('GET /internal/v1/runner/systems', withSession(() => (systems ? Response.json(systems.list, noStore) : Response.json({ error: 'not_found' }, { status: 404 }))))
  // WEB-17's default answer, in PLT-15's shape (`RunnerAiSettingsResponse`)
  defaults.set('GET /internal/v1/runner/ai-settings', withSession(() => Response.json(aiSettings, noStore)))
  // SAG-03's defaults, in PLT-15's shapes
  const librarySkillList = (): RunnerLibrarySkillList => {
    const skills = library.disabled ? [] : library.skills.map(({ skillId, name, version, sha256, tar }) => ({ skillId, name, version, sha256, sizeBytes: tar.length }))
    const lines = skills.map(skill => `${skill.name}:${skill.sha256}`).sort()
    return { revision: library.disabled ? 'disabled' : createHash('sha256').update(lines.join('\n')).digest('hex'), skills, organisation: { ...library.organisation } }
  }
  defaults.set('GET /internal/v1/runner/library-skills', withSession(() => Response.json(librarySkillList(), noStore)))
  const libraryBundle: Handler = withSession(req => {
    const [, name, version] = LIBRARY_BUNDLE_PATH.exec(new URL(req.url).pathname) ?? []
    const found = library.disabled ? undefined : library.skills.find(skill => skill.name === decodeURIComponent(name ?? '') && String(skill.version) === version)
    if (!found) return Response.json({ error: 'not_found' }, { status: 404 })
    return new Response(new Uint8Array(found.tar), {
      headers: { 'content-type': RUNNER_LIBRARY_BUNDLE_CONTENT_TYPE, 'content-length': String(found.tar.length), [CONTENT_SHA256_HEADER]: found.sha256, 'cache-control': 'no-store' },
    })
  })
  // RUN-05's default answer, in PLT-15's shape: each event is judged as PLT-15 judges it (`runnerEventRejection`), so a
  // runner event that drifts from its schema is answered in `rejected` here too, and never stored.
  defaults.set('POST /internal/v1/runner/events', withSession(async req => {
    const body = await req.json().catch(() => ({})) as { events?: unknown }
    const events = Array.isArray(body.events) ? body.events as ReturnType<FakePlatform['runnerEvents']> : []
    const rejected: Array<{ id: string; reason: string }> = []
    for (const event of events) {
      const reason = runnerEventRejection(event)
      if (reason) rejected.push({ id: String((event as { id?: unknown })?.id ?? ''), reason })
      else runnerEvents.push(event)
    }
    return Response.json({ accepted: events.length - rejected.length, rejected })
  }))
  // WEB-16's default answer: the record is parsed as platform-api parses it, so a runner body that drifts is refused here too.
  defaults.set('POST /internal/v1/runner/source-sign-ins', withSession(async req => {
    const parsed = SourceSignInRecordRequest.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return Response.json({ error: 'invalid_request' }, { status: 400 })
    sourceSignIns.push(parsed.data)
    return Response.json({ recorded: true }, { status: 201 })
  }))
  /** RUN-19: the entries that are not GitHub's for these repositories, as PLT-15 answers them. */
  const gitHostAnswer = (wanted: RunnerRepository[]) => {
    const credentials: Array<Record<string, unknown>> = []
    const unavailable: Array<Record<string, unknown>> = []
    for (const h of gitHosts) {
      const base = h.baseUrl.replace(/\/+$/, '')
      const names = wanted.filter(r => r.provider === h.provider && r.cloneUrl.startsWith(`${base}/`) && h.repositories.some(n => n.toLowerCase() === r.fullName.toLowerCase())).map(r => r.fullName)
      if (names.length === 0) continue
      const host = new URL(base).host
      if (h.invalid) {
        unavailable.push({ provider: h.provider, host, repositories: names, reason: 'credential_invalid', message: fakeInvalidConnectionMessage(host) })
        continue
      }
      credentials.push({
        provider: h.provider,
        host,
        username: h.username ?? 'nexgile',
        token: h.token,
        expiresAt: h.expiresAt == null ? null : new Date(h.expiresAt).toISOString(),
        repositories: names,
        baseUrl: base,
        ...(h.authScheme ? { authScheme: h.authScheme } : {}),
        scopes: h.scopes ?? (h.provider === 'gitlab' ? ['api', 'read_repository', 'write_repository'] : []),
      })
    }
    return { credentials, unavailable }
  }
  // RUN-03's default answers, in PLT-15's shapes.
  defaults.set('GET /internal/v1/runner/workspace', withSession(() => Response.json(workspaceInfo(), noStore)))
  defaults.set('POST /internal/v1/runner/git-credentials', withSession(async req => {
    const body = await req.json().catch(() => ({})) as { repositoryIds?: string[] }
    if (!github && gitHosts.length === 0) return Response.json({ credentials: [] }, noStore)
    const all = body.repositoryIds ? repositories.filter(r => body.repositoryIds!.includes(r.id)) : repositories
    if (body.repositoryIds && all.length !== body.repositoryIds.length) return Response.json({ error: 'repository_not_in_workspace' }, { status: 403 })
    const others = gitHostAnswer(all)
    const wanted = all.filter(r => (r.provider ?? 'github') === 'github')
    if (!github || wanted.length === 0) return Response.json({ credentials: others.credentials, ...(others.unavailable.length ? { unavailable: others.unavailable } : {}) }, noStore)
    const minted = await fetch(`${github.apiUrl.replace(/\/+$/, '')}/app/installations/${github.installationId}/access_tokens`, {
      method: 'POST',
      headers: { authorization: `Bearer ${signAppJwt(github.privateKeyPem, github.appId)}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
      body: JSON.stringify({ repositories: wanted.map(r => r.fullName.split('/')[1]) }),
    })
    if (!minted.ok) return Response.json({ error: 'github_unavailable', status: minted.status }, { status: 502 })
    const answer = await minted.json() as { token: string; expires_at: string }
    const mintedAt = Date.now()
    const expiresAt = Math.min(Date.parse(answer.expires_at), github.tokenTtlSeconds ? mintedAt + github.tokenTtlSeconds * 1000 : Number.POSITIVE_INFINITY)
    gitTokens.push({ token: answer.token, mintedAt, expiresAt })
    github.onToken?.(answer.token, expiresAt)
    const botLogin = `${github.appSlug}[bot]`
    const botId = github.botUserId ?? 100001001
    return Response.json({
      credentials: [{
        provider: 'github',
        host: new URL(github.webUrl).host,
        apiUrl: github.apiUrl.replace(/\/+$/, ''),
        username: 'x-access-token',
        token: answer.token,
        expiresAt: new Date(expiresAt).toISOString(),
        repositories: wanted.map(r => r.fullName),
        botLogin,
        commitIdentity: { name: botLogin, email: `${botId}+${botLogin}@users.noreply.github.com` },
      }, ...others.credentials],
      ...(others.unavailable.length ? { unavailable: others.unavailable } : {}),
    }, noStore)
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
    setSecrets(env, version, platformEnv = {}) {
      secrets = { env: { ...env }, platformEnv: { ...platformEnv }, version }
    },
    heartbeats: () => [...heartbeats],
    setAiSettings(answer) {
      aiSettings = structuredClone(answer)
    },
    setLibrarySkills(skills, o = {}) {
      library = {
        skills: skills.map(skill => ({ ...skill, tar: new Uint8Array(skill.tar), skillId: skill.skillId ?? randomUUID(), sha256: createHash('sha256').update(skill.tar).digest('hex') })),
        disabled: o.disabled === true,
        organisation: { ...(o.organisation ?? FAKE_LIBRARY_ORGANISATION) },
      }
    },
    librarySkillList: () => librarySkillList(),
    setHeartbeatAnswer(extra) {
      heartbeatExtra = { ...(extra ?? {}) }
    },
    setSystems(list, open) {
      systems = { list, open }
    },
    runnerEvents: () => [...runnerEvents],
    sourceSignIns: () => [...sourceSignIns],
    setRepositories(next) {
      repositories = next.map(r => (typeof r === 'string' ? repositoryEntry(r, github ?? { webUrl: 'https://github.com' }) : r))
      repositoriesVersion++
    },
    setGitHosts(next) {
      gitHosts = [...next]
    },
    repositories: () => [...repositories],
    repositoriesVersion: () => String(repositoriesVersion),
    gitTokens: () => [...gitTokens],
    sessionTokens: () => [...issuedSessions],
    async stop() {
      server.stop(true)
    },
  }
  return platform
}
