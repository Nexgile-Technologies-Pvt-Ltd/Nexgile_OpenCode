/**
 * Where the web suite finds the local stack (WEB-11 step 2): every address a test uses, read from
 * `NEXGILE_E2E_*` variables with OPS-01's defaults. No other file of the suite names a port.
 *
 * - `web` must use the host of platform-api's public URL (`localhost`, not `127.0.0.1`): PLT-03 sets
 *   the session cookie on the origin of its callback, and the two names are different origins.
 * - `fakeLlmForRunner` is the fake model as the runner reaches it: `127.0.0.1` while the runner runs
 *   on the host (`NEXGILE_DEV_RUNNERS=host`, the default), `host.docker.internal` for runner
 *   containers (`provider`), where RUN-09's gateway lets that name through on the stack's ports in
 *   development only.
 * - A moved port (`NEXGILE_DEV_*_PORT`, OPS-01) moves the default address with it.
 *
 * A plain module (no Playwright), so `bun test` checks it.
 */

export interface StackUrls {
  /** The web app, `http://localhost:5180`; it proxies `/api` to platform-api. */
  web: string
  /** platform-api itself, `http://127.0.0.1:4100` (health checks; tests go through `web`). */
  api: string
  /** The frames origin of WEB-13, `http://127.0.0.1:5181`. */
  frames: string
  /** The development sign-in (PLT-03's dev-oidc), `http://127.0.0.1:9400`. */
  oidc: string
  /** OPS-01's fake GitHub, `http://127.0.0.1:4110`. */
  fakeGithub: string
  /** The fake model's origin, `http://127.0.0.1:4120` (its `/_dev/*` routes). */
  fakeLlm: string
  /** The fake model's base URL as the runner reaches it, `http://127.0.0.1:4120/v1`. */
  fakeLlmForRunner: string
  /** Object storage's public endpoint (`OBJECT_STORAGE_PUBLIC_ENDPOINT`), `http://127.0.0.1:9500`. */
  objectStorage: string
  /** WEB-16's fake OAuth MCP server, `http://127.0.0.1:4130`. */
  fakeOauthMcp: string
  /** SRC-2's made-up Microsoft and Confluences, `http://127.0.0.1:4140` (its `/_dev/*` routes); tests call it, pages never do. */
  fakeDocuments: string
  /** RPO-3's made-up Azure DevOps and its Microsoft sign-in, `http://127.0.0.1:4141` (its `/_dev/*` routes); tests call it, pages never do. */
  fakeAzureDevOps: string
  /** RPO-4's made-up Bitbucket Cloud, `http://127.0.0.1:4142` (its `/_dev/*` routes); tests call it, pages never do. */
  fakeBitbucket: string
  /** BLD-7's made-up open repositories, `http://127.0.0.1:4143` (its `/_dev/*` routes); tests call it, pages never do. */
  fakeOpenGit: string
  /** Mailpit's web UI and API (the stack's email inbox, WEB-15), `http://127.0.0.1:8025`; tests read it, pages never do. */
  mail: string
  /**
   * RUN-19's fake GitLab (`cloud:dev --gitlab=fake`), `https://localhost:4111`, with a development certificate of its
   * own (`support/gitlab.ts`); tests read it, pages never do.
   */
  fakeGitlab: string
}

type Env = Record<string, string | undefined>

/** Each address, the variable that overrides it, and its default. */
export const STACK_VARIABLES: ReadonlyArray<{ key: keyof StackUrls; env: string; fallback: (env: Env) => string }> = [
  { key: 'web', env: 'NEXGILE_E2E_WEB_URL', fallback: e => `http://localhost:${port(e, 'NEXGILE_DEV_WEB_PORT', 5180)}` },
  { key: 'api', env: 'NEXGILE_E2E_API_URL', fallback: e => `http://127.0.0.1:${port(e, 'NEXGILE_DEV_PLATFORM_PORT', 4100)}` },
  { key: 'frames', env: 'NEXGILE_E2E_FRAMES_URL', fallback: e => e.NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN || `http://127.0.0.1:${port(e, 'NEXGILE_DEV_FRAMES_PORT', 5181)}` },
  { key: 'oidc', env: 'NEXGILE_E2E_OIDC_URL', fallback: e => `http://127.0.0.1:${port(e, 'NEXGILE_DEV_OIDC_PORT', 9400)}` },
  { key: 'fakeGithub', env: 'NEXGILE_E2E_FAKE_GITHUB_URL', fallback: e => `http://127.0.0.1:${port(e, 'NEXGILE_DEV_GITHUB_PORT', 4110)}` },
  { key: 'fakeLlm', env: 'NEXGILE_E2E_FAKE_LLM_URL', fallback: e => `http://127.0.0.1:${port(e, 'NEXGILE_DEV_LLM_PORT', 4120)}` },
  {
    key: 'fakeLlmForRunner',
    env: 'NEXGILE_E2E_FAKE_LLM_FOR_RUNNER_URL',
    fallback: e => `http://${(e.NEXGILE_DEV_RUNNERS || 'host') === 'provider' ? 'host.docker.internal' : '127.0.0.1'}:${port(e, 'NEXGILE_DEV_LLM_PORT', 4120)}/v1`,
  },
  { key: 'objectStorage', env: 'NEXGILE_E2E_OBJECT_STORAGE_URL', fallback: e => e.OBJECT_STORAGE_PUBLIC_ENDPOINT || `http://127.0.0.1:${port(e, 'NEXGILE_DEV_S3_PORT', 9500)}` },
  { key: 'fakeOauthMcp', env: 'NEXGILE_E2E_FAKE_OAUTH_MCP_URL', fallback: e => `http://127.0.0.1:${port(e, 'NEXGILE_DEV_OAUTH_MCP_PORT', 4130)}` },
  { key: 'fakeDocuments', env: 'NEXGILE_E2E_FAKE_DOCUMENTS_URL', fallback: e => `http://127.0.0.1:${port(e, 'NEXGILE_DEV_DOCUMENTS_PORT', 4140)}` },
  { key: 'fakeAzureDevOps', env: 'NEXGILE_E2E_FAKE_AZURE_DEVOPS_URL', fallback: e => `http://127.0.0.1:${port(e, 'NEXGILE_DEV_AZURE_DEVOPS_PORT', 4141)}` },
  { key: 'fakeBitbucket', env: 'NEXGILE_E2E_FAKE_BITBUCKET_URL', fallback: e => `http://127.0.0.1:${port(e, 'NEXGILE_DEV_BITBUCKET_PORT', 4142)}` },
  { key: 'fakeOpenGit', env: 'NEXGILE_E2E_FAKE_OPEN_GIT_URL', fallback: e => `http://127.0.0.1:${port(e, 'NEXGILE_DEV_OPEN_GIT_PORT', 4143)}` },
  { key: 'mail', env: 'NEXGILE_E2E_MAIL_URL', fallback: e => `http://127.0.0.1:${port(e, 'NEXGILE_DEV_MAIL_UI_PORT', 8025)}` },
  // `localhost`: the name the fake's certificate holds and the address platform-api's connection stores
  { key: 'fakeGitlab', env: 'NEXGILE_E2E_FAKE_GITLAB_URL', fallback: e => `https://localhost:${port(e, 'NEXGILE_DEV_GITLAB_PORT', 4111)}` },
]

function port(env: Env, name: string, fallback: number): number {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!/^\d{1,5}$/.test(raw) || value < 1 || value > 65_535) throw new Error(`${name} must be a port number, not "${raw.slice(0, 20)}"`)
  return value
}

/** An http(s) address without a trailing slash; a bad value throws naming the variable. */
function address(name: string, value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${name} must be an http or https address, not "${value.slice(0, 80)}"`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`${name} must be an http or https address, not "${value.slice(0, 80)}"`)
  if (url.username || url.password || url.search || url.hash) throw new Error(`${name} must not hold a user name, password, query or fragment`)
  return url.toString().replace(/\/+$/, '')
}

export function stackFromEnv(env: Env = process.env): StackUrls {
  const out = {} as StackUrls
  for (const v of STACK_VARIABLES) {
    const set = env[v.env]
    out[v.key] = address(set ? v.env : `the default of ${v.env}`, set || v.fallback(env))
  }
  // The session cookie belongs to platform-api's public origin (PLT-03), so the web origin must be that one
  const publicUrl = env.PLATFORM_PUBLIC_URL
  if (publicUrl && new URL(publicUrl).origin !== new URL(out.web).origin) {
    throw new Error(`NEXGILE_E2E_WEB_URL (${new URL(out.web).origin}) must be platform-api's PLATFORM_PUBLIC_URL (${new URL(publicUrl).origin}): the session cookie is set on that origin only`)
  }
  return out
}

/** The origin of an address (for comparing request URLs). */
export function originOf(url: string): string {
  const u = new URL(url)
  // A WebSocket to the web app (Vite's hot reload) belongs to the same site
  if (u.protocol === 'ws:') return `http://${u.host}`
  if (u.protocol === 'wss:') return `https://${u.host}`
  return u.origin
}

export const stack: StackUrls = stackFromEnv()
