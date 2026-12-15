/**
 * The synthetic checks (OPS-04 step 6) as Grafana Synthetic Monitoring holds them: one entry per script of this
 * folder, every 60 s from each of `PROBES`. `apply.ts synthetics` writes them into the environment's stack (the
 * script with the environment's web origin in place of `{{BASE_URL}}`); `run-local.ts` runs the same scripts against
 * the local stack with k6.
 *
 * What the checks measure (alerts/synthetics.yaml):
 * - `probe_success{job, instance, probe}`: 1 when a run of the check passed at that location, 0 when it failed;
 * - `nexgile_synthetic_web_up`: 1 when most locations' last run of `nexgile-web` passed, the "Web app availability"
 *   SLI (docs/cloud/slo.md; OPS-10's launch gate averages it over its window), with its error-budget alerts;
 * - `SyntheticCheckFailing` pages on 3 failed runs of one check in 5 minutes seen from at least 2 locations.
 *
 * Production also runs the status page updater as a check of its own (`nexgile-statuspage`, statuspage/updater.js,
 * added by apply.ts): it is not a customer check, so its failures open a ticket instead.
 *
 * The Specs co-editing probe and the MCP `initialize` check wait for SPC-02 and HND-01 to run in staging; until then
 * they are items of the Specs launch checklist (OPS-10, docs/launch/specs.md), as the issue says.
 *
 * The certificate checks (`tlsChecks`, step 4's "TLS certificate" row) are Synthetic Monitoring HTTP checks of each
 * https origin people's browsers open, every 5 minutes: `probe_ssl_earliest_cert_expiry{job, instance, probe}` is when
 * the first certificate of the chain it was served expires (Unix time), read by the `Tls*` rules of synthetics.yaml.
 * They are not k6 scripts, so `run-local.ts` does not run them.
 */
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export const SYNTHETICS_DIR = import.meta.dir
const ENVIRONMENTS_DIR = resolve(import.meta.dir, '..', '..', 'deploy', 'environments')

/**
 * The environment's web origin: `appUrl` of infra/deploy/environments/<env>.json (OPS-03), its `{VARIABLE}`s filled
 * from `vars` (the GitHub environment's NEXGILE_STAGING_DOMAIN or NEXGILE_PRODUCTION_DOMAIN). Throws naming what is
 * missing.
 */
export function appUrlOf(env: string, vars: Record<string, string | undefined>, dir = ENVIRONMENTS_DIR): string {
  return originOf(env, 'appUrl', vars, dir)
}

/** The environment's frames origin (WEB-13's separate site): `framesUrl` of the same file, filled as `appUrlOf`. */
export function framesUrlOf(env: string, vars: Record<string, string | undefined>, dir = ENVIRONMENTS_DIR): string {
  return originOf(env, 'framesUrl', vars, dir)
}

function originOf(env: string, key: 'appUrl' | 'framesUrl', vars: Record<string, string | undefined>, dir: string): string {
  const file = join(dir, `${env}.json`)
  if (!existsSync(file)) throw new Error(`${file} not found`)
  const template = (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>)[key]
  if (typeof template !== 'string') throw new Error(`${env}.json has no ${key}`)
  const missing: string[] = []
  const url = template.replace(/\{([A-Z][A-Z0-9_]*)\}/g, (_, name: string) => {
    const value = vars[name]?.trim()
    if (!value) missing.push(name)
    return value ?? ''
  })
  const what = key === 'appUrl' ? 'web' : 'frames'
  if (missing.length > 0) throw new Error(`the ${env} ${what} origin needs ${missing.join(', ')} (the environment's GitHub variables)`)
  if (!/^https:\/\/[a-z0-9.-]+$/.test(url)) throw new Error(`the ${env} ${what} origin ${JSON.stringify(url)} is not an https origin`)
  return url
}

export interface SyntheticCheck {
  /** The check's job (the `job` label); every job of ours starts with `nexgile-`. */
  job: string
  /** The script in this folder. */
  script: string
  /** `scripted` (k6), `browser` (k6 browser) or `http` (Synthetic Monitoring's HTTP check: no script, `HTTP_SETTINGS`). */
  kind: 'scripted' | 'browser' | 'http'
  /** The path the check starts from; with the web origin it is the check's target (the `instance` label). */
  path: string
  frequencyMs: number
  timeoutMs: number
  /** A script already made (the status page updater's bundle), sent as it is instead of the file of `script`. */
  source?: string
  /** The target when it is not the web origin and `path`. */
  target?: string
}

/** The k6 checks, every 60 s: what people do, in the order they do it. */
export const CHECKS: SyntheticCheck[] = [
  { job: 'nexgile-web', script: 'web.js', kind: 'scripted', path: '/', frequencyMs: 60_000, timeoutMs: 20_000 },
  { job: 'nexgile-api', script: 'api.js', kind: 'scripted', path: '/api/v1/orgs', frequencyMs: 60_000, timeoutMs: 20_000 },
  { job: 'nexgile-workspace', script: 'workspace.js', kind: 'browser', path: '/api/v1/auth/sign-in', frequencyMs: 60_000, timeoutMs: 60_000 },
]

/**
 * The certificate checks of an environment's two https origins: the app (web app, API, gateway and MCP endpoint share
 * it) and the frames site (`frame.html`, which deploy.ts already checks the headers of). Every 5 minutes is plenty for a
 * date weeks away, and cheap: they never count toward `SyntheticCheckFailing` (3 failures in 5 minutes).
 */
export function tlsChecks(origins: { app: string; frames: string }): SyntheticCheck[] {
  return [
    { job: 'nexgile-tls-app', script: '', kind: 'http', path: '/', target: `${origins.app}/`, frequencyMs: 300_000, timeoutMs: 10_000 },
    { job: 'nexgile-tls-frames', script: '', kind: 'http', path: '/frame.html', target: `${origins.frames}/frame.html`, frequencyMs: 300_000, timeoutMs: 10_000 },
  ]
}

/**
 * What an `http` check asks of Synthetic Monitoring: a GET over IPv4 that fails unless it is https, and does not follow
 * a redirect, so the certificate measured is the target's own (both targets answer 200).
 */
export const HTTP_SETTINGS = { method: 'GET', ipVersion: 'V4', noFollowRedirects: true, failIfNotSSL: true } as const

/**
 * The public probes every check runs from, by Synthetic Monitoring's names: three, so the 2-location page still works
 * while one probe is down, and none in the production provider's region (us-east-2). Which provider hosts each probe
 * is Grafana's to say: whoever sets the stack up (#580 D) confirms none shares production's provider, else swaps it.
 */
export const PROBES = ['Frankfurt', 'London', 'Mumbai'] as const

/** The job prefix of every check this repository owns; any other check is someone else's. */
export const JOB_PREFIX = 'nexgile-'

/** The placeholder each script holds once, where the environment's web origin goes. */
export const BASE_URL_PLACEHOLDER = '{{BASE_URL}}'

/** A script with the environment's web origin written in (it must hold the placeholder exactly once). */
export function renderScript(check: SyntheticCheck, baseUrl: string, dir = SYNTHETICS_DIR): string {
  if (!/^https?:\/\/[a-z0-9.-]+(?::\d{1,5})?$/i.test(baseUrl)) throw new Error(`the web origin ${JSON.stringify(baseUrl)} is not an origin (scheme and host, no path)`)
  const source = readFileSync(join(dir, check.script), 'utf8')
  const count = source.split(BASE_URL_PLACEHOLDER).length - 1
  if (count !== 1) throw new Error(`${check.script} holds ${BASE_URL_PLACEHOLDER} ${count} times (exactly once)`)
  return source.replace(BASE_URL_PLACEHOLDER, baseUrl)
}

/** What Synthetic Monitoring's API takes for one check (without `id` and `tenantId`). */
export interface SmCheck {
  job: string
  target: string
  frequency: number
  timeout: number
  enabled: boolean
  alertSensitivity: string
  basicMetricsOnly: boolean
  probes: number[]
  labels: Array<{ name: string; value: string }>
  settings: { scripted: { script: string } } | { browser: { script: string } } | { http: typeof HTTP_SETTINGS }
}

/** The check as the API takes it: the script base64 (the API's bytes), the probes by id, the environment as a label. */
export function smCheck(check: SyntheticCheck, options: { baseUrl: string; env: string; probeIds: number[]; dir?: string }): SmCheck {
  const script = check.kind === 'http' ? '' : Buffer.from(check.source ?? renderScript(check, options.baseUrl, options.dir), 'utf8').toString('base64')
  return {
    job: check.job,
    target: check.target ?? `${options.baseUrl}${check.path}`,
    frequency: check.frequencyMs,
    timeout: check.timeoutMs,
    enabled: true,
    // Our own rules alert (alerts/synthetics.yaml), not Synthetic Monitoring's
    alertSensitivity: 'none',
    basicMetricsOnly: true,
    probes: [...options.probeIds].sort((a, b) => a - b),
    labels: [
      { name: 'env', value: options.env },
      { name: 'owner', value: 'OPS-04' },
    ],
    settings: check.kind === 'http' ? { http: HTTP_SETTINGS } : check.kind === 'browser' ? { browser: { script } } : { scripted: { script } },
  }
}
