/**
 * OPS-10 step 1: where the launch gate reads its facts. Every reader only reads: each request goes through `send`,
 * which refuses any method but GET (a GraphQL query would be the one POST allowed; none is used) and records it in the
 * run's request log, which `--json` keeps and read-only.test.ts checks. A reader without its credentials is not
 * "available", and the rows that need it answer "unknown" naming their issues, never "pass".
 *
 * - GitHub (`GITHUB_TOKEN` or `GH_TOKEN`, a read-only token): issues, workflow runs and jobs, deployments,
 *   environments and branch protection of the repository. Answers are cached for the run.
 * - Metrics (`NEXGILE_LAUNCH_METRICS_URL`, `NEXGILE_LAUNCH_METRICS_KEY`): OPS-04's Prometheus-compatible query API.
 * - The launch status (OPS-10 step 2): `--status-file`, or `NEXGILE_LAUNCH_STATUS_URL` with
 *   `NEXGILE_LAUNCH_OPERATOR_TOKEN`, or with `--env local` platform-api's internal listener and the operator token of
 *   `infra/.env.local`.
 * - The environment's public web app (`--web-url` or `NEXGILE_LAUNCH_WEB_URL`; `http://localhost:5180` locally).
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export interface RequestRecord {
  source: 'github' | 'metrics' | 'status' | 'public'
  method: string
  url: string
  status: number | null
}

/** Thrown for a write: the launch gate never changes anything. */
export class WriteRefused extends Error {}

const TIMEOUT_MS = 15_000

export async function send(source: RequestRecord['source'], fetchFn: Fetch, log: RequestRecord[], url: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase()
  if (method !== 'GET') throw new WriteRefused(`${source}: ${method} ${url} refused, the launch gate only reads`)
  const record: RequestRecord = { source, method, url: redactUrl(url), status: null }
  log.push(record)
  const res = await fetchFn(url, { ...init, method, redirect: 'manual', signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS) })
  record.status = res.status
  return res
}

/** A URL as the log keeps it: no query values that could be credentials. */
function redactUrl(url: string): string {
  try {
    const u = new URL(url)
    for (const key of [...u.searchParams.keys()]) if (/token|key|secret|password/i.test(key)) u.searchParams.set(key, 'redacted')
    u.username = ''
    u.password = ''
    return u.toString()
  } catch {
    return url
  }
}

export interface GitHubAnswer<T> {
  status: number
  body: T
}

export class GitHubReader {
  private readonly cache = new Map<string, Promise<GitHubAnswer<unknown>>>()
  readonly repo: string
  private readonly token: string | undefined
  private readonly fetchFn: Fetch
  private readonly apiUrl: string

  constructor(
    options: { repo: string; token?: string; fetch?: Fetch; apiUrl?: string },
    private readonly log: RequestRecord[],
  ) {
    this.repo = options.repo
    this.token = options.token || undefined
    this.fetchFn = options.fetch ?? fetch
    this.apiUrl = (options.apiUrl ?? 'https://api.github.com').replace(/\/$/, '')
  }

  get available(): boolean {
    return this.token !== undefined
  }

  /** Why the reader cannot answer, for an "unknown" row. */
  get missing(): string {
    return 'no GitHub token (set GITHUB_TOKEN to a read-only token for the repository)'
  }

  /** `GET <path>`, where `{repo}` stands for `owner/name`; 404 and 403 are answers, not errors. */
  get<T>(path: string): Promise<GitHubAnswer<T>> {
    const url = `${this.apiUrl}/${path.replace('{repo}', this.repo).replace(/^\//, '')}`
    let answer = this.cache.get(url)
    if (!answer) {
      answer = (async () => {
        let res: Response
        try {
          res = await send('github', this.fetchFn, this.log, url, {
            headers: { accept: 'application/vnd.github+json', authorization: `Bearer ${this.token}`, 'x-github-api-version': '2022-11-28', 'user-agent': 'nexgile-launch-check' },
          })
        } catch (err) {
          if (err instanceof WriteRefused) throw err
          return { status: 0, body: { message: (err as Error).message } }
        }
        const text = await res.text()
        let body: unknown = null
        try {
          body = text ? JSON.parse(text) : null
        } catch {
          body = text
        }
        return { status: res.status, body }
      })()
      this.cache.set(url, answer)
    }
    return answer as Promise<GitHubAnswer<T>>
  }

  /** Every page of a list (`per_page=100`), at most `maxPages`. `key` picks the list out of an object answer. */
  async list<T>(path: string, key?: string, maxPages = 10): Promise<GitHubAnswer<T[]>> {
    const items: T[] = []
    const sep = path.includes('?') ? '&' : '?'
    for (let page = 1; page <= maxPages; page++) {
      const answer = await this.get<unknown>(`${path}${sep}per_page=100&page=${page}`)
      if (answer.status !== 200) return { status: answer.status, body: items }
      const pageItems = (key ? (answer.body as Record<string, unknown>)[key] : answer.body) as T[]
      items.push(...pageItems)
      if (pageItems.length < 100) break
    }
    return { status: 200, body: items }
  }
}

export class MetricsReader {
  private readonly fetchFn: Fetch

  constructor(
    private readonly options: { url?: string; key?: string; fetch?: Fetch },
    private readonly log: RequestRecord[],
  ) {
    this.fetchFn = options.fetch ?? fetch
  }

  get available(): boolean {
    return Boolean(this.options.url && this.options.key)
  }

  get missing(): string {
    return 'no metrics access (set NEXGILE_LAUNCH_METRICS_URL and NEXGILE_LAUNCH_METRICS_KEY, OPS-04\'s read-only query key)'
  }

  /** One instant query; the first sample's value, or null when the answer has none. Throws on an error answer. */
  async query(promql: string, at: Date): Promise<number | null> {
    const base = this.options.url!.replace(/\/$/, '')
    const url = `${base}/api/v1/query?query=${encodeURIComponent(promql)}&time=${at.getTime() / 1000}`
    const res = await send('metrics', this.fetchFn, this.log, url, { headers: { authorization: `Bearer ${this.options.key}` } })
    if (res.status !== 200) throw new Error(`the metrics API answered ${res.status}`)
    const body = (await res.json()) as { status: string; data?: { resultType: string; result: Array<{ value: [number, string] }> | [number, string] } }
    if (body.status !== 'success' || !body.data) throw new Error('the metrics API answered an error')
    const result = body.data.result
    if (body.data.resultType === 'scalar') return Number((result as [number, string])[1])
    const first = (result as Array<{ value: [number, string] }>)[0]
    if (!first) return null
    const value = Number(first.value[1])
    return Number.isFinite(value) ? value : null
  }
}

export interface PublicAnswer {
  /** 0 when the address cannot be reached (`error` says why) */
  status: number
  text: string
  contentType: string
  url: string
  error?: string
}

export class PublicReader {
  private readonly fetchFn: Fetch
  private readonly cache = new Map<string, Promise<PublicAnswer>>()

  constructor(
    private readonly options: { webUrl?: string; fetch?: Fetch },
    private readonly log: RequestRecord[],
  ) {
    this.fetchFn = options.fetch ?? fetch
  }

  get available(): boolean {
    return Boolean(this.options.webUrl)
  }

  get missing(): string {
    return 'no web address (pass --web-url or set NEXGILE_LAUNCH_WEB_URL)'
  }

  get webUrl(): string {
    return this.options.webUrl!.replace(/\/$/, '')
  }

  /** GET a path of the web app, or an absolute https URL (the status page). */
  get(pathOrUrl: string): Promise<PublicAnswer> {
    const url = /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${this.webUrl}${pathOrUrl}`
    let answer = this.cache.get(url)
    if (!answer) {
      answer = (async () => {
        try {
          const res = await send('public', this.fetchFn, this.log, url, { headers: { 'user-agent': 'nexgile-launch-check' } })
          return { status: res.status, text: await res.text(), contentType: res.headers.get('content-type') ?? '', url }
        } catch (err) {
          if (err instanceof WriteRefused) throw err
          return { status: 0, text: '', contentType: '', url, error: (err as Error).message }
        }
      })()
      this.cache.set(url, answer)
    }
    return answer
  }
}

/**
 * The launch status (OPS-10 step 2, `GET /internal/v1/ops/launch-status`): facts only the running service knows. Counts,
 * never names or emails.
 */
export interface LaunchStatus {
  env: string
  release: string | null
  flags: Array<{ key: string; enabled: boolean; killSwitch: boolean }>
  betaAllowlist: boolean
  maxRunningRunners: number | null
  externalOrgs: number
  externalUsers: number
  abuseDetectorLastRunAt: string | null
  retentionJobLastRunAt: string | null
  legalVersions: Record<string, string>
  emailProvider: string
}

export type Loaded<T> = { ok: true; value: T; from: string } | { ok: false; reason: string }

const STATUS_KEYS: Array<keyof LaunchStatus> = ['env', 'release', 'flags', 'betaAllowlist', 'maxRunningRunners', 'externalOrgs', 'externalUsers', 'abuseDetectorLastRunAt', 'retentionJobLastRunAt', 'legalVersions', 'emailProvider']

/** Checks the shape, so a stale or hand-edited file cannot pass rows it does not answer. */
export function parseLaunchStatus(value: unknown): LaunchStatus {
  if (!value || typeof value !== 'object') throw new Error('not a JSON object')
  const o = value as Record<string, unknown>
  const missing = STATUS_KEYS.filter((k) => !(k in o))
  if (missing.length) throw new Error(`missing ${missing.join(', ')}`)
  if (!Array.isArray(o.flags) || !o.flags.every((f) => f && typeof f === 'object' && typeof (f as { key?: unknown }).key === 'string' && typeof (f as { enabled?: unknown }).enabled === 'boolean')) throw new Error('flags is not a list of { key, enabled, killSwitch }')
  if (typeof o.betaAllowlist !== 'boolean') throw new Error('betaAllowlist is not a boolean')
  if (o.maxRunningRunners !== null && typeof o.maxRunningRunners !== 'number') throw new Error('maxRunningRunners is not a number or null')
  if (typeof o.emailProvider !== 'string') throw new Error('emailProvider is not a string')
  if (!o.legalVersions || typeof o.legalVersions !== 'object') throw new Error('legalVersions is not an object')
  return o as unknown as LaunchStatus
}

/** `KEY=value` lines of an env file (no expansion beyond `${OTHER}` of the same file). */
export function readEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!existsSync(path)) return out
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (!m) continue
    out[m[1]!] = m[2]!.replace(/^(['"])(.*)\1$/, '$2').replace(/\$\{([A-Z0-9_]+)\}/g, (_, k: string) => out[k] ?? '')
  }
  return out
}

export interface StatusOptions {
  env: 'local' | 'staging' | 'production'
  repoRoot: string
  statusFile?: string
  statusUrl?: string
  operatorToken?: string
  operatorName?: string
  fetch?: Fetch
}

export const STATUS_PATH = '/internal/v1/ops/launch-status'
export const OPERATOR_NAME = 'launch-check'

/** Reads the launch status from the file, the URL or (local) the internal listener; never throws. */
export async function loadLaunchStatus(options: StatusOptions, log: RequestRecord[]): Promise<Loaded<LaunchStatus>> {
  if (options.statusFile) {
    try {
      return { ok: true, value: parseLaunchStatus(JSON.parse(readFileSync(options.statusFile, 'utf8'))), from: options.statusFile }
    } catch (err) {
      return { ok: false, reason: `the status file ${options.statusFile} cannot be read: ${(err as Error).message}` }
    }
  }
  let url = options.statusUrl
  let token = options.operatorToken
  if (!url && options.env === 'local') {
    const env = readEnvFile(join(options.repoRoot, 'infra', '.env.local'))
    const port = env.PLATFORM_INTERNAL_PORT || env.NEXGILE_DEV_PLATFORM_INTERNAL_PORT || '4101'
    url = `http://127.0.0.1:${port}${STATUS_PATH}`
    token = token || env.PLATFORM_OPERATOR_TOKEN
    if (!token) return { ok: false, reason: 'infra/.env.local has no PLATFORM_OPERATOR_TOKEN (bun run cloud:dev writes it)' }
  }
  if (!url) return { ok: false, reason: `no launch status (pass --status-file, the output of apps/platform-api/scripts/launch-status.ts, or set NEXGILE_LAUNCH_STATUS_URL inside the ${options.env} network)` }
  if (!token) return { ok: false, reason: 'NEXGILE_LAUNCH_STATUS_URL is set without NEXGILE_LAUNCH_OPERATOR_TOKEN' }
  try {
    const res = await send('status', options.fetch ?? fetch, log, url, { headers: { authorization: `Bearer ${token}`, 'x-nexgile-operator': options.operatorName ?? OPERATOR_NAME } })
    if (res.status !== 200) return { ok: false, reason: `${url} answered ${res.status}` }
    return { ok: true, value: parseLaunchStatus(await res.json()), from: url }
  } catch (err) {
    return { ok: false, reason: `${url} cannot be reached: ${(err as Error).message}` }
  }
}
