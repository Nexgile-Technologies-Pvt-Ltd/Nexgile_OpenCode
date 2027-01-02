/**
 * The host services of the local cloud stack (OPS-01 step 3): the code developers edit runs on
 * the host in watch mode. A service whose package has no `dev` script yet (or whose helper file
 * does not exist yet) is skipped with the issue that adds it; adding the script makes it start
 * with no change here beyond its registry entry. Compose services (postgres, mail, s3) are not
 * DevServices: `cloud:status` reads their health from `docker compose ps`.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Flags } from './flags.ts'
import type { StackPaths } from './paths.ts'
import { port } from './ports.ts'
import { containerPorts } from './runners-mode.ts'
import { otelProfileOn, platformApiOtelEnv, runnerOtelEnv } from './otel-profile.ts'

export type DevServiceId = 'fake-github' | 'fake-gitlab' | 'fake-llm' | 'fake-oauth-mcp' | 'fake-documents' | 'fake-azure-devops' | 'fake-bitbucket' | 'fake-open-git' | 'fake-chats' | 'fake-clouds' | 'dev-oidc' | 'platform-api' | 'web' | 'runner' | 'webhook-proxy' | 'container-gateway'

export const DEV_SERVICE_IDS: DevServiceId[] = ['fake-github', 'fake-gitlab', 'fake-llm', 'fake-oauth-mcp', 'fake-documents', 'fake-azure-devops', 'fake-bitbucket', 'fake-open-git', 'fake-chats', 'fake-clouds', 'dev-oidc', 'platform-api', 'web', 'runner', 'webhook-proxy', 'container-gateway']

export interface DevContext {
  paths: StackPaths
  /** The stack's environment (infra/.env.local, resolved). */
  env: Record<string, string>
  flags: Flags
  /** The host runner's token for this run (also in infra/.data/runner-1/token). */
  runnerToken: string
}

export interface Health { url: string; expectStatus: number; timeoutMs: number }

export interface StandIn {
  /** Started from the repository root. */
  command: string[]
  /** Commands run once before the stand-in starts (from the repository root). */
  prepare?: string[][]
  /** Shown in the ready table, e.g. "stand-in until RUN-01". */
  note: string
}

export interface DevService {
  id: DevServiceId
  /** Workspace package whose `dev` script starts it (from the package folder, so the root bunfig.toml preload is not loaded). */
  packageDir?: string
  /** Command for helpers that live in infra/dev (from the repository root). */
  command?(ctx: DevContext): string[]
  /** For `command` services: the file that must exist for the service to start. */
  requires?: string
  /** Started instead when `packageDir` has no `dev` script yet. */
  standIn?: StandIn
  /** The issue that adds the dev script or helper, e.g. 'PLT-01'. */
  addedBy: string
  /** Prefix of its lines in the terminal. */
  logPrefix: string
  /** The port it listens on 127.0.0.1, or null for a service that listens on none there (the webhook forwarder, container-gateway). */
  port(env: Record<string, string>): number | null
  /** Its other listeners (not a conflict for cloud:doctor while it runs). */
  otherPorts?(env: Record<string, string>): number[]
  /** The URL shown in the ready table. */
  url(env: Record<string, string>): string
  /** Null: healthy once it has run for a moment without exiting (a service with no port). */
  health(env: Record<string, string>): Health | null
  dependsOn: DevServiceId[]
  env(ctx: DevContext): Record<string, string>
  /** Why the service does not start for these flags (for example `--no-web`), or null. */
  disabledBy?(flags: Flags, env: Record<string, string>): string | null
  /** A remark for the ready table and cloud:status once it is healthy (for example a listener that stays off). */
  note?(env: Record<string, string>): Promise<string | null>
  /** Files whose content must never appear in its output (replaced by [redacted]). */
  secretFiles?(ctx: DevContext): string[]
  /** A different way to start for these flags (for example `--web=dist`), or null for the default. */
  variant?(ctx: DevContext): Plan | null
  /** Variables of the stack's environment not to pass it (with why), for a service that refuses unknown ones. */
  withheldEnv?(ctx: DevContext, env: Record<string, string>): { keys: string[]; reason: string }
}

/**
 * PLT-01's typo guard: platform-api stops at startup on a `PLATFORM_*` variable it does not read.
 * The stack's environment already lists the ones later issues read (PLT-03's OIDC client, PLT-12's
 * mail settings, ...), so platform-api gets only those its own `KNOWN_PLATFORM_VARIABLES` names;
 * each issue that adds one to that list gets it from the stack with no change here.
 */
export function platformApiWithheld(repoRoot: string, env: Record<string, string>): string[] {
  let known: unknown
  try {
    known = require(join(repoRoot, 'apps', 'platform-api', 'src', 'config.ts')).KNOWN_PLATFORM_VARIABLES
  } catch {
    return []
  }
  if (!Array.isArray(known)) return []
  return Object.keys(env).filter(key => key.startsWith('PLATFORM_') && !known.includes(key)).sort()
}

const localhost = (p: number, path = '') => `http://127.0.0.1:${p}${path}`

/** RUN-19: the fake GitLab's development certificate (made by `infra/dev/fake-gitlab/server.ts` on its first start). */
export const fakeGitLabCaFile = (ctx: Pick<DevContext, 'paths'>): string => join(ctx.paths.dataDir, 'fake-gitlab', 'tls', 'cert.pem')

/** Where `localhost` leads. It is `::1` too on many machines, such as GitHub's, and a host is refused when one of its addresses is. */
const THIS_MACHINE = '127.0.0.1/32,::1/128'

/**
 * RUN-19, `--gitlab=fake`: what platform-api needs to connect `https://localhost:<port>` (PLT-06 refuses a host on a
 * private address unless `PLATFORM_ALLOW_PRIVATE_GIT_HOSTS` names it, and must trust the fake's certificate).
 */
export function platformApiGitLabEnv(ctx: DevContext): Record<string, string> {
  if (ctx.flags.gitlab !== 'fake') return {}
  return {
    PLATFORM_ALLOW_PRIVATE_GIT_HOSTS: [ctx.env.PLATFORM_ALLOW_PRIVATE_GIT_HOSTS, THIS_MACHINE].filter(Boolean).join(','),
    NODE_EXTRA_CA_CERTS: ctx.env.NODE_EXTRA_CA_CERTS || fakeGitLabCaFile(ctx),
  }
}

/**
 * RUN-19, `--gitlab=fake`: the host runner trusts the fake's certificate for its GitLab calls (`NODE_EXTRA_CA_CERTS`)
 * and, for that address only, for Git (`NEXGILE_DEV_GITLAB_*`: its `~/.gitconfig` and its own Git commands), as
 * PLT-07's Docker provider tells a runner container.
 */
export function runnerGitLabEnv(ctx: DevContext): Record<string, string> {
  if (ctx.flags.gitlab !== 'fake') return {}
  const ca = fakeGitLabCaFile(ctx)
  return {
    NODE_EXTRA_CA_CERTS: ctx.env.NODE_EXTRA_CA_CERTS || ca,
    NEXGILE_DEV_GITLAB_HOST: `localhost:${port(ctx.env, 'NEXGILE_DEV_GITLAB_PORT')}`,
    NEXGILE_DEV_GITLAB_CA_FILE: ca,
  }
}

/** smee-client's command (root devDependency). */
export const SMEE_BIN = 'node_modules/smee-client/bin/smee.js'

/** The host runner `runner-1`'s environment (step 3): absolute paths, never the developer's own config folder. */
export function runnerEnv(ctx: DevContext): Record<string, string> {
  const root = ctx.paths.repoRoot
  const dir = ctx.paths.runnerDir
  return {
    NEXGILE_CONFIG_DIR: join(dir, 'config'),
    NEXGILE_RPC_HOST: '127.0.0.1',
    NEXGILE_HEALTH_HOST: '127.0.0.1',
    NEXGILE_RPC_PORT: String(port(ctx.env, 'NEXGILE_DEV_RUNNER_RPC_PORT')),
    NEXGILE_HEALTH_PORT: String(port(ctx.env, 'NEXGILE_DEV_RUNNER_HEALTH_PORT')),
    NEXGILE_BUNDLED_ASSETS_ROOT: join(root, 'packages', 'agent-resources'),
    NEXGILE_ENV: 'development',
    NEXGILE_DEBUG: 'true',
    // The stand-in (packages/server) reads its token here (16 characters or more).
    NEXGILE_SERVER_TOKEN: ctx.runnerToken,
    // RUN-01's runner reads the same token from the file and prints no token line.
    NEXGILE_RUNNER_DEV_TOKEN_FILE: ctx.paths.runnerTokenFile,
    HOME: join(dir, 'home'),
    NEXGILE_WORKSPACE_ROOT: join(dir, 'workspace'),
    NEXGILE_RUNNER_ALLOWED_ORIGINS: `http://localhost:${port(ctx.env, 'NEXGILE_DEV_WEB_PORT')}`,
    // RUN-11: the provider setup refuses local http: addresses except these (the fake model on its port)
    NEXGILE_DEV_ENDPOINT_HOSTS: `127.0.0.1:${port(ctx.env, 'NEXGILE_DEV_LLM_PORT')}`,
    // --profile=otel (OPS-04): operator metrics and spans to the local collector (RUN-12)
    ...(otelProfileOn(ctx.flags.profiles) ? runnerOtelEnv(ctx.env) : {}),
    ...runnerGitLabEnv(ctx),
  }
}

/** The ports container-gateway relays: the runners' list in provider mode, else platform-api's internal port (otel). */
export function relayPorts(env: Record<string, string>): number[] {
  return (env.NEXGILE_DEV_RUNNERS || 'host') === 'provider' ? containerPorts(env) : [port(env, 'NEXGILE_DEV_PLATFORM_INTERNAL_PORT')]
}

export const DEV_SERVICES: DevService[] = [
  {
    id: 'fake-github',
    command: ctx => [
      'bun', '--watch', 'infra/dev/fake-github/server.ts',
      '--port', String(port(ctx.env, 'NEXGILE_DEV_GITHUB_PORT')), '--tls-port', String(port(ctx.env, 'NEXGILE_DEV_GITHUB_TLS_PORT')),
      '--data-dir', ctx.paths.dataDir,
      '--webhook-target', `http://127.0.0.1:${port(ctx.env, 'NEXGILE_DEV_PLATFORM_PORT')}/api/v1/webhooks/github`,
    ],
    requires: 'infra/dev/fake-github/server.ts',
    addedBy: 'OPS-01',
    logPrefix: '[github]',
    port: env => port(env, 'NEXGILE_DEV_GITHUB_PORT'),
    otherPorts: env => [port(env, 'NEXGILE_DEV_GITHUB_TLS_PORT')],
    url: env => `${localhost(port(env, 'NEXGILE_DEV_GITHUB_PORT'))}, gh https://localhost:${port(env, 'NEXGILE_DEV_GITHUB_TLS_PORT')}`,
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_GITHUB_PORT'), '/healthz'), expectStatus: 200, timeoutMs: 30_000 }),
    dependsOn: [],
    env: () => ({}),
    disabledBy: flags => (flags.github === 'app' ? '--github=app' : null),
    // Without openssl the HTTPS listener for gh stays off (step 5); say so instead of a silent gap.
    note: async (env) => {
      const res = await fetch(localhost(port(env, 'NEXGILE_DEV_GITHUB_PORT'), '/healthz'), { signal: AbortSignal.timeout(2000) }).catch(() => null)
      const body = (await res?.json().catch(() => null)) as { tls?: boolean; tlsError?: string } | null
      return body && body.tls === false ? `no HTTPS listener for gh: ${body.tlsError ?? 'openssl is not installed'}` : null
    },
  },
  {
    // RUN-19 step 8: the fake GitLab, over HTTPS because PLT-06 connects https:// hosts only
    id: 'fake-gitlab',
    command: ctx => ['bun', '--watch', 'infra/dev/fake-gitlab/server.ts', '--port', String(port(ctx.env, 'NEXGILE_DEV_GITLAB_PORT')), '--data-dir', ctx.paths.dataDir],
    requires: 'infra/dev/fake-gitlab/server.ts',
    addedBy: 'RUN-19',
    logPrefix: '[gitlab]',
    port: env => port(env, 'NEXGILE_DEV_GITLAB_PORT'),
    url: env => `https://localhost:${port(env, 'NEXGILE_DEV_GITLAB_PORT')} (project acme/platform/api)`,
    // over TLS on 127.0.0.1 (probeStatus); it exits at once when it cannot make its certificate
    health: env => ({ url: `https://127.0.0.1:${port(env, 'NEXGILE_DEV_GITLAB_PORT')}/healthz`, expectStatus: 200, timeoutMs: 30_000 }),
    dependsOn: [],
    env: () => ({}),
    disabledBy: flags => (flags.gitlab !== 'fake' ? 'without --gitlab=fake' : null),
    secretFiles: ctx => [join(ctx.paths.dataDir, 'fake-gitlab', 'token')],
  },
  {
    id: 'fake-llm',
    command: ctx => ['bun', 'infra/dev/fake-llm.ts', '--port', String(port(ctx.env, 'NEXGILE_DEV_LLM_PORT'))],
    requires: 'infra/dev/fake-llm.ts',
    addedBy: 'OPS-01',
    logPrefix: '[llm]',
    port: env => port(env, 'NEXGILE_DEV_LLM_PORT'),
    url: env => localhost(port(env, 'NEXGILE_DEV_LLM_PORT'), '/v1'),
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_LLM_PORT'), '/v1/models'), expectStatus: 200, timeoutMs: 30_000 }),
    dependsOn: [],
    env: () => ({}),
  },
  {
    // WEB-16: an MCP server that signs in with OAuth (Approve/Deny page); runner containers reach it at
    // host.docker.internal:4130 through the relay, in development only, when their allow-list names it
    id: 'fake-oauth-mcp',
    command: ctx => ['bun', 'infra/dev/fake-oauth-mcp.ts', '--port', String(port(ctx.env, 'NEXGILE_DEV_OAUTH_MCP_PORT'))],
    requires: 'infra/dev/fake-oauth-mcp.ts',
    addedBy: 'WEB-16',
    logPrefix: '[oauth-mcp]',
    port: env => port(env, 'NEXGILE_DEV_OAUTH_MCP_PORT'),
    url: env => localhost(port(env, 'NEXGILE_DEV_OAUTH_MCP_PORT'), '/mcp'),
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_OAUTH_MCP_PORT'), '/healthz'), expectStatus: 200, timeoutMs: 30_000 }),
    dependsOn: [],
    env: () => ({}),
  },
  {
    id: 'fake-documents',
    command: ctx => ['bun', '--watch', 'infra/dev/fake-documents.ts', '--port', String(port(ctx.env, 'NEXGILE_DEV_DOCUMENTS_PORT'))],
    requires: 'infra/dev/fake-documents.ts',
    addedBy: 'SRC-2',
    logPrefix: '[documents]',
    port: env => port(env, 'NEXGILE_DEV_DOCUMENTS_PORT'),
    url: env => localhost(port(env, 'NEXGILE_DEV_DOCUMENTS_PORT'), '/_dev'),
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_DOCUMENTS_PORT'), '/healthz'), expectStatus: 200, timeoutMs: 30_000 }),
    dependsOn: [],
    env: () => ({}),
  },
  {
    id: 'fake-azure-devops',
    command: ctx => ['bun', '--watch', 'infra/dev/fake-azure-devops.ts', '--port', String(port(ctx.env, 'NEXGILE_DEV_AZURE_DEVOPS_PORT'))],
    requires: 'infra/dev/fake-azure-devops.ts',
    addedBy: 'RPO-3',
    logPrefix: '[azure]',
    port: env => port(env, 'NEXGILE_DEV_AZURE_DEVOPS_PORT'),
    url: env => localhost(port(env, 'NEXGILE_DEV_AZURE_DEVOPS_PORT'), '/_dev'),
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_AZURE_DEVOPS_PORT'), '/healthz'), expectStatus: 200, timeoutMs: 30_000 }),
    dependsOn: [],
    env: () => ({}),
  },
  {
    id: 'fake-bitbucket',
    command: ctx => ['bun', '--watch', 'infra/dev/fake-bitbucket.ts', '--port', String(port(ctx.env, 'NEXGILE_DEV_BITBUCKET_PORT'))],
    requires: 'infra/dev/fake-bitbucket.ts',
    addedBy: 'RPO-4',
    logPrefix: '[bitbucket]',
    port: env => port(env, 'NEXGILE_DEV_BITBUCKET_PORT'),
    url: env => localhost(port(env, 'NEXGILE_DEV_BITBUCKET_PORT'), '/_dev'),
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_BITBUCKET_PORT'), '/healthz'), expectStatus: 200, timeoutMs: 30_000 }),
    dependsOn: [],
    env: () => ({}),
  },
  {
    id: 'fake-open-git',
    command: ctx => ['bun', '--watch', 'infra/dev/fake-open-git.ts', '--port', String(port(ctx.env, 'NEXGILE_DEV_OPEN_GIT_PORT'))],
    requires: 'infra/dev/fake-open-git.ts',
    addedBy: 'BLD-7',
    logPrefix: '[open-git]',
    port: env => port(env, 'NEXGILE_DEV_OPEN_GIT_PORT'),
    url: env => localhost(port(env, 'NEXGILE_DEV_OPEN_GIT_PORT'), '/_dev'),
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_OPEN_GIT_PORT'), '/healthz'), expectStatus: 200, timeoutMs: 30_000 }),
    dependsOn: [],
    env: () => ({}),
  },
  {
    id: 'fake-chats',
    command: ctx => ['bun', '--watch', 'infra/dev/fake-apps.ts', '--port', String(port(ctx.env, 'NEXGILE_DEV_CHATS_PORT'))],
    requires: 'infra/dev/fake-apps.ts',
    addedBy: 'DOR-5',
    logPrefix: '[chats]',
    port: env => port(env, 'NEXGILE_DEV_CHATS_PORT'),
    url: env => localhost(port(env, 'NEXGILE_DEV_CHATS_PORT'), '/_dev'),
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_CHATS_PORT'), '/healthz'), expectStatus: 200, timeoutMs: 30_000 }),
    dependsOn: [],
    env: () => ({}),
  },
  {
    id: 'fake-clouds',
    command: ctx => ['bun', '--watch', 'infra/dev/fake-clouds.ts', '--port', String(port(ctx.env, 'NEXGILE_DEV_CLOUDS_PORT'))],
    requires: 'infra/dev/fake-clouds.ts',
    addedBy: 'MCH-13',
    logPrefix: '[clouds]',
    port: env => port(env, 'NEXGILE_DEV_CLOUDS_PORT'),
    url: env => localhost(port(env, 'NEXGILE_DEV_CLOUDS_PORT'), '/_dev'),
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_CLOUDS_PORT'), '/healthz'), expectStatus: 200, timeoutMs: 30_000 }),
    dependsOn: [],
    env: () => ({}),
  },
  {
    id: 'dev-oidc',
    command: ctx => ['bun', 'apps/platform-api/scripts/dev-oidc.ts', '--port', String(port(ctx.env, 'NEXGILE_DEV_OIDC_PORT')), '--users', 'infra/dev/seed/users.json'],
    requires: 'apps/platform-api/scripts/dev-oidc.ts',
    addedBy: 'PLT-03',
    logPrefix: '[oidc]',
    port: env => port(env, 'NEXGILE_DEV_OIDC_PORT'),
    url: env => localhost(port(env, 'NEXGILE_DEV_OIDC_PORT')),
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_OIDC_PORT'), '/.well-known/openid-configuration'), expectStatus: 200, timeoutMs: 30_000 }),
    dependsOn: [],
    env: () => ({}),
  },
  {
    id: 'platform-api',
    packageDir: 'apps/platform-api',
    addedBy: 'PLT-01',
    logPrefix: '[api]',
    port: env => port(env, 'NEXGILE_DEV_PLATFORM_PORT'),
    otherPorts: env => [port(env, 'NEXGILE_DEV_PLATFORM_INTERNAL_PORT')],
    url: env => `${localhost(port(env, 'NEXGILE_DEV_PLATFORM_PORT'))} (internal ${localhost(port(env, 'NEXGILE_DEV_PLATFORM_INTERNAL_PORT'))})`,
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_PLATFORM_PORT'), '/healthz'), expectStatus: 200, timeoutMs: 60_000 }),
    dependsOn: ['fake-github', 'dev-oidc'],
    env: ctx => ({
      PLATFORM_PORT: String(port(ctx.env, 'NEXGILE_DEV_PLATFORM_PORT')),
      PLATFORM_INTERNAL_PORT: String(port(ctx.env, 'NEXGILE_DEV_PLATFORM_INTERNAL_PORT')),
      // --profile=otel (OPS-04): request spans to the local collector, JSON lines for its file reader
      ...(otelProfileOn(ctx.flags.profiles) ? platformApiOtelEnv(ctx.env) : {}),
      ...platformApiGitLabEnv(ctx),
      // WIS-4: a chat can ask the stack's own PostgreSQL, or a made-up warehouse on this machine
      PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: [ctx.env.PLATFORM_ALLOW_PRIVATE_DATA_HOSTS, THIS_MACHINE].filter(Boolean).join(','),
      // EVR-1: messages for the browsers of tests go to the made-up push service, beside the real ones
      PLATFORM_PUSH_TEST_ORIGIN: localhost(port(ctx.env, 'NEXGILE_DEV_DOCUMENTS_PORT')),
    }),
    withheldEnv: (ctx, env) => ({ keys: platformApiWithheld(ctx.paths.repoRoot, env), reason: 'platform-api does not read them yet; the issue that adds one to KNOWN_PLATFORM_VARIABLES gets it' }),
  },
  {
    id: 'web',
    packageDir: 'apps/web',
    addedBy: 'WEB-01',
    logPrefix: '[web]',
    port: env => port(env, 'NEXGILE_DEV_WEB_PORT'),
    otherPorts: env => [port(env, 'NEXGILE_DEV_FRAMES_PORT')],
    url: env => `http://localhost:${port(env, 'NEXGILE_DEV_WEB_PORT')} (frames http://127.0.0.1:${port(env, 'NEXGILE_DEV_FRAMES_PORT')})`,
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_WEB_PORT'), '/'), expectStatus: 200, timeoutMs: 90_000 }),
    dependsOn: ['platform-api'],
    // The package's dev script also serves the frames origin (WEB-13) on its port. The frames origin and
    // the app origins it accepts are those apps/web/scripts/dev.ts would pick, so a `--web=dist` build
    // names the frames site web:serve serves (WEB-10). Vite listens on 127.0.0.1, the address of the
    // health check: its own default, `localhost`, is ::1 only where that name resolves to ::1 first
    // (GitHub's Linux runners).
    env: ctx => {
      const web = port(ctx.env, 'NEXGILE_DEV_WEB_PORT')
      const frames = port(ctx.env, 'NEXGILE_DEV_FRAMES_PORT')
      return {
        NEXGILE_WEB_PORT: String(web),
        NEXGILE_WEB_HOST: '127.0.0.1',
        NEXGILE_FRAMES_PORT: String(frames),
        NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: ctx.env.NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN || `http://127.0.0.1:${frames}`,
        NEXGILE_FRAMES_APP_ORIGINS: ctx.env.NEXGILE_FRAMES_APP_ORIGINS || `http://localhost:${web},http://127.0.0.1:${web}`,
      }
    },
    disabledBy: flags => (flags.noWeb ? '--no-web' : null),
    // --web=dist: the production build served by WEB-10's web:serve (apps/web/scripts/serve-dist.ts, the
    // app and the frames site, with the headers of their _headers.json), so security tests see what a
    // deployment sends. --web=tests: the same server with the development version of the app in a few files. The browser
    // tests take half of the time with it: every test opens a browser that has nothing yet, and Vite then gives it
    // thousands of files, one by one.
    variant: (ctx) => {
      if (ctx.flags.web === 'dev') return null
      const scripts = rootScripts(ctx.paths.repoRoot)
      if (!scripts['web:build'] || !scripts['web:serve']) return { kind: 'skip', reason: `skipped (--web=${ctx.flags.web} added by WEB-10)` }
      const command = ctx.flags.web === 'tests' ? 'bun run web:build:tests && exec bun run web:serve --tests' : 'bun run web:build && exec bun run web:serve'
      return { kind: 'command', cwd: ctx.paths.repoRoot, command: ['sh', '-c', command], startTimeoutMs: WEB_DIST_START_TIMEOUT_MS }
    },
  },
  {
    id: 'runner',
    packageDir: 'apps/cloud-runner',
    standIn: {
      command: ['bun', 'run', 'packages/server/src/index.ts'],
      prepare: [['bun', 'run', 'server:build:subprocess']],
      note: 'stand-in packages/server until RUN-01',
    },
    addedBy: 'RUN-01',
    logPrefix: '[runner]',
    port: env => port(env, 'NEXGILE_DEV_RUNNER_RPC_PORT'),
    otherPorts: env => [port(env, 'NEXGILE_DEV_RUNNER_HEALTH_PORT')],
    url: env => `ws://127.0.0.1:${port(env, 'NEXGILE_DEV_RUNNER_RPC_PORT')} (ready ${localhost(port(env, 'NEXGILE_DEV_RUNNER_HEALTH_PORT'), '/ready')})`,
    // `/ready`, not `/health`: the health listener answers /health from process start, seconds before the
    // engine's WebSocket listens (about 3.5 s since FND-07), and the seeds that follow (runner-fake-llm)
    // connect to that socket. /ready answers 200 only once bootstrap and the session manager are done.
    health: env => ({ url: localhost(port(env, 'NEXGILE_DEV_RUNNER_HEALTH_PORT'), '/ready'), expectStatus: 200, timeoutMs: 120_000 }),
    dependsOn: ['fake-llm'],
    env: runnerEnv,
    secretFiles: ctx => [ctx.paths.runnerTokenFile],
  },
  {
    // Step 6: a test App's webhooks reach the laptop through smee.io (NEXGILE_DEV_WEBHOOK_PROXY_URL).
    id: 'webhook-proxy',
    command: ctx => [
      'bun', SMEE_BIN, '--url', ctx.env.NEXGILE_DEV_WEBHOOK_PROXY_URL ?? '',
      '--target', `http://127.0.0.1:${port(ctx.env, 'NEXGILE_DEV_PLATFORM_PORT')}/api/v1/webhooks/github`,
    ],
    requires: SMEE_BIN,
    addedBy: 'OPS-01',
    logPrefix: '[smee]',
    port: () => null,
    url: env => `${env.NEXGILE_DEV_WEBHOOK_PROXY_URL ?? 'smee.io'} -> platform-api webhooks`,
    health: () => null,
    dependsOn: ['platform-api'],
    env: () => ({}),
    disabledBy: (flags, env) =>
      flags.github !== 'app' ? '--github=app only'
      : !env.NEXGILE_DEV_WEBHOOK_PROXY_URL ? 'NEXGILE_DEV_WEBHOOK_PROXY_URL is not set'
      : !/^https:\/\/\S+$/.test(env.NEXGILE_DEV_WEBHOOK_PROXY_URL) ? 'NEXGILE_DEV_WEBHOOK_PROXY_URL is not an https address'
      : null,
  },
  {
    // Provider mode on Docker Engine for Linux (step 3): runner containers reach the host at
    // host.docker.internal, the bridge gateway address, where nothing of the stack listens. With
    // --profile=otel (OPS-04) the collector's container scrapes platform-api's internal port there too.
    id: 'container-gateway',
    command: ctx => ['bun', 'infra/dev/relay.ts', '--host', ctx.env.NEXGILE_DEV_CONTAINER_HOST ?? '', '--ports', relayPorts(ctx.env).join(',')],
    requires: 'infra/dev/relay.ts',
    addedBy: 'OPS-01',
    logPrefix: '[gateway]',
    port: () => null,
    url: env => (env.NEXGILE_DEV_CONTAINER_HOST ? `${env.NEXGILE_DEV_CONTAINER_HOST} ports ${relayPorts(env).join(',')} -> 127.0.0.1` : 'host.docker.internal relay'),
    // platform-api through the relay: the address and the relay both work (the internal listener has no health route).
    health: env => (env.NEXGILE_DEV_CONTAINER_HOST && (env.NEXGILE_DEV_RUNNERS || 'host') === 'provider' ? { url: `http://${env.NEXGILE_DEV_CONTAINER_HOST}:${port(env, 'NEXGILE_DEV_PLATFORM_PORT')}/healthz`, expectStatus: 200, timeoutMs: 30_000 } : null),
    dependsOn: ['platform-api', 'fake-llm'],
    env: () => ({}),
    disabledBy: (flags, env) =>
      (env.NEXGILE_DEV_RUNNERS || 'host') !== 'provider' && !otelProfileOn(flags.profiles) ? 'NEXGILE_DEV_RUNNERS=host'
      : !env.NEXGILE_DEV_CONTAINER_HOST ? 'not needed: Docker forwards host.docker.internal'
      : null,
  },
]

export function serviceById(id: DevServiceId, services: DevService[] = DEV_SERVICES): DevService {
  const service = services.find(s => s.id === id)
  if (!service) throw new Error(`unknown service ${id}`)
  return service
}

export function rootScripts(repoRoot: string): Record<string, string> {
  return JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')).scripts ?? {}
}

/** The `dev` script of a package, or undefined. */
export function devScript(repoRoot: string, packageDir: string): string | undefined {
  const file = join(repoRoot, packageDir, 'package.json')
  if (!existsSync(file)) return undefined
  const pkg = JSON.parse(readFileSync(file, 'utf8'))
  return typeof pkg.scripts?.dev === 'string' ? pkg.scripts.dev : undefined
}

export type Plan =
  | { kind: 'package'; cwd: string; command: string[] }
  /** `startTimeoutMs`: how long its first health check may take, when not the service's own `timeoutMs`. */
  | { kind: 'command'; cwd: string; command: string[]; startTimeoutMs?: number }
  | { kind: 'stand-in'; cwd: string; command: string[]; prepare: string[][]; note: string }
  | { kind: 'skip'; reason: string }

/**
 * `--web=dist` builds the app before it serves it: `vite build` of about 7,900 modules plus the frames site
 * takes 90 to 115 s on a 4-core machine (GitHub's Linux runners, a cloud container), more than the dev
 * server's 90 s, which every Cloud CI security job ran into from 2026-12-02. Beside three workspaces that index
 * a repository of 21,567 files on such a machine it took more than 6 minutes (dev177, #1121). A failed build
 * ends the wait at once (the command exits), so only a build that hangs waits this long.
 */
export const WEB_DIST_START_TIMEOUT_MS = 900_000

/** The health check that ends a service's start: its own, with the plan's start timeout when it has one. */
export function startHealth(service: DevService, plan: Plan, env: Record<string, string>): Health | null {
  const health = service.health(env)
  if (!health || plan.kind !== 'command' || plan.startTimeoutMs === undefined) return health
  return { ...health, timeoutMs: plan.startTimeoutMs }
}

/** How a service starts on this checkout (or why it does not). */
export function planService(service: DevService, ctx: DevContext): Plan {
  const disabled = service.disabledBy?.(ctx.flags, ctx.env)
  if (disabled) return { kind: 'skip', reason: `not started (${disabled})` }
  const variant = service.variant?.(ctx)
  if (variant) return variant
  const root = ctx.paths.repoRoot
  if (service.packageDir) {
    if (devScript(root, service.packageDir)) return { kind: 'package', cwd: join(root, service.packageDir), command: ['bun', 'run', 'dev'] }
    if (service.standIn) return { kind: 'stand-in', cwd: root, command: service.standIn.command, prepare: service.standIn.prepare ?? [], note: service.standIn.note }
    return { kind: 'skip', reason: `skipped (added by ${service.addedBy})` }
  }
  if (service.command) {
    if (service.requires && !existsSync(join(root, service.requires))) return { kind: 'skip', reason: `skipped (added by ${service.addedBy})` }
    return { kind: 'command', cwd: root, command: service.command(ctx) }
  }
  return { kind: 'skip', reason: `skipped (added by ${service.addedBy})` }
}

/**
 * The services to start, in dependency order, grouped in waves that can start together.
 * With `only`, the named services and everything they depend on.
 */
export function startOrder(services: DevService[], only?: string[]): DevServiceId[][] {
  const known = new Set(services.map(s => s.id))
  for (const id of only ?? []) {
    if (!known.has(id as DevServiceId)) throw new Error(`unknown service "${id}" in --only (use ${[...known].join(', ')})`)
  }
  const wanted = new Set<DevServiceId>()
  const add = (id: DevServiceId, path: DevServiceId[]) => {
    if (path.includes(id)) throw new Error(`dependency cycle: ${[...path, id].join(' -> ')}`)
    if (wanted.has(id)) return
    for (const dep of serviceById(id, services).dependsOn) add(dep, [...path, id])
    wanted.add(id)
  }
  for (const id of (only as DevServiceId[] | undefined) ?? services.map(s => s.id)) add(id, [])
  const waves: DevServiceId[][] = []
  const placed = new Set<DevServiceId>()
  while (placed.size < wanted.size) {
    const wave = [...wanted].filter(id => !placed.has(id) && serviceById(id, services).dependsOn.every(d => placed.has(d) || !wanted.has(d)))
    if (wave.length === 0) throw new Error('dependency cycle among services')
    // Keep registry order inside a wave, so the output is stable.
    wave.sort((a, b) => services.findIndex(s => s.id === a) - services.findIndex(s => s.id === b))
    waves.push(wave)
    for (const id of wave) placed.add(id)
  }
  return waves
}
