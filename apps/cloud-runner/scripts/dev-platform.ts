#!/usr/bin/env bun
/**
 * The fake platform for manual checks (RUN-01 step 12), the same one the tests use
 * (`src/__tests__/helpers/fake-platform.ts`).
 *
 *   bun run apps/cloud-runner/scripts/dev-platform.ts serve --dir /tmp/fake-platform [--port 4190]
 *     Starts the fake on 127.0.0.1, keeps its signing key in <dir>/key.json (mode 0600) and its ids in
 *     <dir>/platform.json (both reused on the next start, so tokens and the runner config stay valid),
 *     writes a fresh single-use credential to <dir>/runner-credential and the runner's variables to
 *     <dir>/runner.env, then prints one line per request (method and path; the body for heartbeat
 *     and events). Ctrl+C stops it. It answers RUN-04's `register`, `refresh`, `protector-key`,
 *     `secrets` and `heartbeat`; after each `register` it writes a new credential, as PLT-07 does for
 *     each start, so the runner can be started again.
 *
 *   bun run apps/cloud-runner/scripts/dev-platform.ts mint --dir /tmp/fake-platform --role viewer [--sub <id>] [--name Alice]
 *     [--workspace <uuid>] [--ttl 60] [--service test --act <id>]
 *     Prints one token valid for 60 s, signed with <dir>/key.json: a person's client token, or with
 *     --service a platform-call token. PLT-09's claims need a UUID `sub`: a --sub that is not one (for
 *     example `alice`) is turned into the same UUID every time, and the mapping goes to stderr.
 *     --workspace mints a token for another workspace (the runner refuses it: `audience`).
 *
 * Start the runner against it (platform mode keeps every folder on the volume, RUN-04):
 *   set -a; . /tmp/fake-platform/runner.env; set +a
 *   NEXGILE_RUNNER_MODE=platform NEXGILE_ENV=development NEXGILE_RUNNER_DATA_DIR=/tmp/runner-data \
 *     NEXGILE_CONFIG_DIR=/tmp/runner-data/config HOME=/tmp/runner-data/home \
 *     NEXGILE_WORKSPACE_ROOT=/tmp/runner-data/workspace bun run --cwd apps/cloud-runner start
 */
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  clientTokenClaims,
  generateSigningKey,
  JWKS_PATH,
  platformCallTokenClaims,
  signToken,
  startFakePlatform,
  type FakePlatformIds,
  type SigningKey,
} from '../src/__tests__/helpers/fake-platform.ts'
import { PLATFORM_CALL_TOKEN_TYP } from '../src/token-claims.ts'

interface PlatformFile {
  orgId: string
  workspaceId: string
  runnerId: string
  port: number
  url: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ROLES = ['owner', 'editor', 'viewer'] as const

function usage(message?: string): never {
  if (message) console.error(`dev-platform: ${message}`)
  console.error('usage: dev-platform.ts serve --dir <folder> [--port <n>]')
  console.error('       dev-platform.ts mint --dir <folder> --role owner|editor|viewer [--sub <id>] [--name <text>] [--workspace <uuid>] [--ttl <s>]')
  console.error('       dev-platform.ts mint --dir <folder> --service <name> --act <id>')
  process.exit(2)
}

const [command, ...rest] = process.argv.slice(2)
const { values } = (() => {
  try {
    return parseArgs({
      args: rest,
      options: {
        dir: { type: 'string' },
        port: { type: 'string' },
        role: { type: 'string' },
        sub: { type: 'string' },
        name: { type: 'string' },
        workspace: { type: 'string' },
        ttl: { type: 'string' },
        service: { type: 'string' },
        act: { type: 'string' },
      },
      strict: true,
    })
  } catch (error) {
    usage(error instanceof Error ? error.message : String(error))
  }
})()

if (!values.dir) usage('--dir is required')
const dir = resolve(values.dir)
const keyFile = join(dir, 'key.json')
const platformFile = join(dir, 'platform.json')

if (command === 'serve') await serve()
else if (command === 'mint') await mint()
else usage(command ? `unknown command ${command}` : 'a command is required')

async function serve(): Promise<void> {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const key = loadKey() ?? await saveKey()
  const previous = loadPlatform()
  const port = values.port !== undefined ? Number(values.port) : previous?.port ?? 0
  if (!Number.isInteger(port) || port < 0 || port > 65535) usage('--port must be a port number')

  const credentialFile = join(dir, 'runner-credential')
  const platform = await startFakePlatform({
    port,
    key,
    onBootstrapReissued: token => {
      writeFileSync(credentialFile, `${token}\n`, { mode: 0o600 })
      console.log(`${new Date().toISOString()} a new single-use credential is in ${credentialFile}`)
    },
    ...(previous ? { orgId: previous.orgId, workspaceId: previous.workspaceId, runnerId: previous.runnerId } : {}),
    onRequest: entry => {
      const showBody = /\/internal\/v1\/runner\/(heartbeat|events)$/.test(entry.path)
      console.log(`${new Date().toISOString()} ${entry.method} ${entry.path}${showBody && entry.body !== undefined ? ` ${JSON.stringify(entry.body)}` : ''}`)
    },
  })
  const saved: PlatformFile = { orgId: platform.orgId, workspaceId: platform.workspaceId, runnerId: platform.runnerId, port: Number(new URL(platform.url).port), url: platform.url }
  writeFileSync(platformFile, `${JSON.stringify(saved, null, 2)}\n`, { mode: 0o600 })

  platform.writeCredentialFile(credentialFile)
  const env = [
    `NEXGILE_PLATFORM_URL=${platform.url}`,
    `NEXGILE_RUNNER_TOKEN_ISSUER=${platform.issuer}`,
    `NEXGILE_RUNNER_JWKS_URL=${platform.jwksUrl}`,
    `NEXGILE_WORKSPACE_ID=${platform.workspaceId}`,
    `NEXGILE_RUNNER_ID=${platform.runnerId}`,
    `NEXGILE_RUNNER_CREDENTIAL_FILE=${credentialFile}`,
  ]
  writeFileSync(join(dir, 'runner.env'), `${env.join('\n')}\n`, { mode: 0o600 })

  console.log(`fake platform listening on ${platform.url} (JWKS ${JWKS_PATH})`)
  console.log(`workspace ${platform.workspaceId}, runner ${platform.runnerId}`)
  console.log(`runner variables: ${join(dir, 'runner.env')}; a fresh credential: ${credentialFile}`)
  console.log('requests:')

  const stop = async () => {
    await platform.stop()
    process.exit(0)
  }
  process.on('SIGINT', () => { void stop() })
  process.on('SIGTERM', () => { void stop() })
}

async function mint(): Promise<void> {
  const key = loadKey()
  const saved = loadPlatform()
  if (!key || !saved) usage(`no fake platform in ${dir}: run "dev-platform.ts serve --dir ${dir}" first`)
  const ids: FakePlatformIds = { issuer: saved.url, orgId: saved.orgId, workspaceId: saved.workspaceId, runnerId: saved.runnerId }

  if (values.service !== undefined) {
    if (!/^[a-z][a-z0-9-]{0,40}$/.test(values.service)) usage('--service must be a short lower-case name')
    const act = values.act ?? randomUUID()
    console.log(await signToken(key, platformCallTokenClaims(ids, { service: values.service, actSub: act }), { typ: PLATFORM_CALL_TOKEN_TYP }))
    return
  }

  const role = values.role
  if (!role || !(ROLES as readonly string[]).includes(role)) usage('--role must be owner, editor or viewer')
  if (values.workspace !== undefined && !UUID.test(values.workspace)) usage('--workspace must be a UUID')
  const ttl = values.ttl === undefined ? 60 : Number(values.ttl)
  if (!Number.isInteger(ttl) || ttl < 1) usage('--ttl must be a whole number of seconds')

  let sub = values.sub ?? randomUUID()
  let name = values.name
  if (!UUID.test(sub)) {
    const label = sub
    sub = nameToUuid(label)
    name ??= label.charAt(0).toUpperCase() + label.slice(1)
    console.error(`dev-platform: --sub ${label} is ${sub} (PLT-09's claims need a UUID)`)
  }
  console.log(await signToken(key, clientTokenClaims(ids, {
    sub,
    role: role as (typeof ROLES)[number],
    name: name ?? 'Dev Person',
    ttlSeconds: ttl,
    ...(values.workspace ? { workspaceId: values.workspace } : {}),
  })))
}

/** The same UUID for the same name every time (version 8, from SHA-256 of the name). */
function nameToUuid(label: string): string {
  const h = createHash('sha256').update(`nexgile-dev-platform:${label}`).digest()
  h[6] = (h[6]! & 0x0f) | 0x80
  h[8] = (h[8]! & 0x3f) | 0x80
  const hex = h.subarray(0, 16).toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

function loadKey(): SigningKey | null {
  if (!existsSync(keyFile)) return null
  return JSON.parse(readFileSync(keyFile, 'utf8')) as SigningKey
}

async function saveKey(): Promise<SigningKey> {
  const key = await generateSigningKey()
  writeFileSync(keyFile, `${JSON.stringify(key)}\n`, { mode: 0o600 })
  chmodSync(keyFile, 0o600)
  return key
}

function loadPlatform(): PlatformFile | null {
  if (!existsSync(platformFile)) return null
  return JSON.parse(readFileSync(platformFile, 'utf8')) as PlatformFile
}
