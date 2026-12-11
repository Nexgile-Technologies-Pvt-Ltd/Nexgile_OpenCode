#!/usr/bin/env bun
/**
 * What the deploy job applies to an environment's collector and observability backend after the smoke tests (OPS-04
 * step 2; D10: Grafana Cloud, one stack per environment, so staging's deploy never touches production's rules):
 *
 *   collector        the collector's ConfigMap (collector/<env>.yaml), DaemonSet, Service and NetworkPolicy
 *                    (collector/kubernetes.ts) with `kubectl apply --server-side`, then waits for the rollout; the
 *                    namespace and what needs more than the deploy's rights are OpenTofu's otel-collector module.
 *   rules            the rules of alerts/*.yaml into the metrics ruler (Mimir) and of alerts/logs/*.yaml into the log
 *                    ruler (Loki), as rules.ts loads them (rules that are off left out). One namespace per file,
 *                    `nexgile-<file>`; a group no longer in its file and the namespace of a file that is gone are
 *                    deleted, other namespaces are left alone (what `mimirtool rules sync` does, through the same API).
 *                    Each `runbook_url` becomes a link to the runbook at the deployed commit.
 *   alertmanager     alertmanager/alertmanager.yaml with the Grafana IRM webhook addresses, into Mimir's Alertmanager.
 *   dashboards       dashboards/*.json into the folder `nexgile`, each overwriting its earlier version; a `nexgile-`
 *                    dashboard in that folder that is no longer in the repository is deleted.
 *   statuspage       production only (the one status page, D10): the page's components (statuspage/components.js),
 *                    email subscriptions on, and the incident templates of docs/runbooks/comms-templates.md; a missing
 *                    component or template is made, a component's description kept current, nothing deleted.
 *   synthetics       the synthetic checks of synthetics/checks.ts into Synthetic Monitoring, each script with the
 *                    environment's web origin (`appUrl` of infra/deploy/environments/<env>.json); a check that differs
 *                    is updated, a `nexgile-` check no longer in the repository deleted, other checks left alone. In
 *                    production also the status page updater (statuspage/updater.js, bundled with its settings).
 *   annotate-deploy  the deploy marker: a Grafana annotation tagged `deploy` and the environment, which every dashboard
 *                    shows on every graph.
 *   all              the seven above, in that order (staging has no `statuspage`).
 *   runner-alerts    exit 0 when no runner alert (the rules of alerts/runners.yaml and alerts/slo-runners.yaml that are
 *                    on) fired in the last `--since` (default 24h), exit 1 naming the ones that did: the gate of
 *                    deploy.ts runner-promote (OPS-03 step 4.6).
 *
 *   bun infra/observability/apply.ts <command> --env staging|production [--manifest <file>] [--since 24h] [--dry-run]
 *
 * `--dry-run` reads what the backend has and prints what would change, and writes nothing (the collector's objects go
 * to `kubectl apply --dry-run=server`). `--manifest` (the release
 * manifest, deploy/manifests/<sha>.json) names the release; without it the commit is GITHUB_SHA.
 *
 * Settings come from the environment: cloud-deploy.yml passes the GitHub environment's secrets and variables (#580 D;
 * docs/cloud/observability.md "Applying"). Nothing here is stored in the repository.
 *   NEXGILE_OBS_OTLP_URL, NEXGILE_OBS_OTLP_USER      the stack's OTLP gateway and its instance id (the collector's
 *                                                    token is a file the cluster mounts, never a setting here)
 *   NEXGILE_OBS_MIMIR_URL, NEXGILE_OBS_MIMIR_USER    the stack's Prometheus endpoint and its instance id (also the
 *                                                    tenant of its Alertmanager)
 *   NEXGILE_OBS_LOKI_URL, NEXGILE_OBS_LOKI_USER      the stack's Loki endpoint and its instance id
 *   NEXGILE_OBS_ALERTMANAGER_URL                     the stack's Alertmanager endpoint
 *   NEXGILE_OBS_TOKEN                                an access policy token: metrics:read, rules:read, rules:write,
 *                                                    alerts:read, alerts:write
 *   NEXGILE_OBS_GRAFANA_URL, NEXGILE_OBS_GRAFANA_TOKEN  the stack's Grafana and a service account token (Editor)
 *   NEXGILE_OBS_SM_URL, NEXGILE_OBS_SM_TOKEN         the stack's Synthetic Monitoring API and its access token
 *   NEXGILE_STAGING_DOMAIN, NEXGILE_PRODUCTION_DOMAIN  the environment's domain (its web origin, for the checks)
 *   NEXGILE_STATUSPAGE_PAGE_ID, NEXGILE_STATUSPAGE_TOKEN  production: the Statuspage page and an API key of it
 *   NEXGILE_STATUSPAGE_URL                           Statuspage's API, https://api.statuspage.io/v1 when unset
 *   NEXGILE_ALERTS_PAGE_WEBHOOK_URL, NEXGILE_ALERTS_TICKET_WEBHOOK_URL  the Grafana IRM integrations (alertmanager/)
 *
 * No token or webhook address is ever printed: the Alertmanager configuration is compared, never shown, and an error
 * body from the backend is printed with every secret value cut out.
 *
 * Exit codes: 0 applied (or nothing to change), 1 the backend refused or a runner alert fired, 2 usage or settings.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { renderAlertmanagerConfig } from './alertmanager/config.ts'
import { COLLECTOR, collectorManifest, type CollectorSettings } from './collector/kubernetes.ts'
import { DASHBOARDS, DASHBOARDS_DIR, fileOf } from './dashboards/build.ts'
import { deployableRuleFiles, durationSeconds, type DeployableRuleFile, type RuleGroup } from './rules.ts'
import { appUrlOf, CHECKS, framesUrlOf, JOB_PREFIX, PROBES, smCheck, tlsChecks, type SmCheck, type SyntheticCheck } from './synthetics/checks.ts'
import { bundleUpdater, STATUSPAGE_API, updaterCheck, type UpdaterSettings } from './statuspage/bundle.ts'
import { COMPONENTS, type StatusComponent } from './statuspage/components.js'
import { incidentTemplates, type IncidentTemplate } from './statuspage/templates.ts'

const ROOT = resolve(import.meta.dir, '..', '..')
export const ENVIRONMENTS = ['staging', 'production'] as const
export type ObsEnvironment = (typeof ENVIRONMENTS)[number]
export const COMMANDS = ['collector', 'rules', 'alertmanager', 'dashboards', 'statuspage', 'synthetics', 'annotate-deploy', 'all', 'runner-alerts'] as const
export type Command = (typeof COMMANDS)[number]
/** The prefix of every ruler namespace this script owns; any other namespace is someone else's. */
export const NAMESPACE_PREFIX = 'nexgile-'
export const FOLDER = { uid: 'nexgile', title: 'Nexgile' } as const
/** The runner alerts: the rules of these files (some measured by the runner, some by platform-api). */
export const RUNNER_ALERT_FILES = ['runners.yaml', 'slo-runners.yaml']

export interface Endpoint {
  url: string
  user?: string
  token: string
  /** `basic` (user and token: Mimir, Loki, Alertmanager), `bearer` (Grafana's tokens) or `oauth` (Statuspage's key). */
  auth: 'basic' | 'bearer' | 'oauth'
}

/** Which settings each command needs. */
const NEEDS: Record<Command, string[]> = {
  collector: ['NEXGILE_OBS_OTLP_URL', 'NEXGILE_OBS_OTLP_USER'],
  rules: ['NEXGILE_OBS_MIMIR_URL', 'NEXGILE_OBS_MIMIR_USER', 'NEXGILE_OBS_LOKI_URL', 'NEXGILE_OBS_LOKI_USER', 'NEXGILE_OBS_TOKEN'],
  alertmanager: ['NEXGILE_OBS_ALERTMANAGER_URL', 'NEXGILE_OBS_MIMIR_USER', 'NEXGILE_OBS_TOKEN', 'NEXGILE_ALERTS_PAGE_WEBHOOK_URL', 'NEXGILE_ALERTS_TICKET_WEBHOOK_URL'],
  dashboards: ['NEXGILE_OBS_GRAFANA_URL', 'NEXGILE_OBS_GRAFANA_TOKEN'],
  statuspage: ['NEXGILE_STATUSPAGE_PAGE_ID', 'NEXGILE_STATUSPAGE_TOKEN'],
  synthetics: ['NEXGILE_OBS_SM_URL', 'NEXGILE_OBS_SM_TOKEN'],
  'annotate-deploy': ['NEXGILE_OBS_GRAFANA_URL', 'NEXGILE_OBS_GRAFANA_TOKEN'],
  all: [],
  'runner-alerts': ['NEXGILE_OBS_MIMIR_URL', 'NEXGILE_OBS_MIMIR_USER', 'NEXGILE_OBS_TOKEN'],
}
NEEDS.all = [...new Set([...NEEDS.collector, ...NEEDS.rules, ...NEEDS.alertmanager, ...NEEDS.dashboards, ...NEEDS.synthetics])]

/** Production's synthetic checks also upload the status page updater, which reads production's Alertmanager. */
const PRODUCTION_SYNTHETICS = ['NEXGILE_STATUSPAGE_PAGE_ID', 'NEXGILE_OBS_ALERTMANAGER_URL', 'NEXGILE_OBS_MIMIR_USER']

/** The settings `command` needs in `obsEnv` that are missing or empty. */
export function missingSettings(command: Command, env: Record<string, string | undefined>, obsEnv: ObsEnvironment = 'staging'): string[] {
  const needs = [...NEEDS[command]]
  if (obsEnv === 'production' && (command === 'synthetics' || command === 'all')) needs.push(...PRODUCTION_SYNTHETICS)
  if (obsEnv === 'production' && command === 'all') needs.push(...NEEDS.statuspage)
  return [...new Set(needs)].filter((name) => !env[name]?.trim())
}

/** The values never to print: every token and webhook address in the settings. */
export function secretValues(env: Record<string, string | undefined>): string[] {
  return ['NEXGILE_OBS_TOKEN', 'NEXGILE_OBS_GRAFANA_TOKEN', 'NEXGILE_OBS_SM_TOKEN', 'NEXGILE_STATUSPAGE_TOKEN', 'NEXGILE_ALERTS_PAGE_WEBHOOK_URL', 'NEXGILE_ALERTS_TICKET_WEBHOOK_URL']
    .map((name) => env[name]?.trim() ?? '')
    .filter((v) => v.length >= 4)
}

export class BackendError extends Error {
  override readonly name = 'BackendError'
}

export interface Http {
  /** Sends one request; retries a network failure, 429 and 5xx (three tries). */
  send(endpoint: Endpoint, method: string, path: string, body?: { type: string; text: string }): Promise<{ status: number; text: string }>
  /** Write requests made (the dry run's check that it made none). */
  writes: number
}

export interface HttpOptions {
  fetch?: typeof fetch
  secrets?: string[]
  /** Milliseconds before each retry (default 1 s, 2 s). */
  backoffMs?: number[]
  timeoutMs?: number
  dryRun?: boolean
}

/** Cuts every secret value out of text that is about to be printed. */
export function redact(text: string, secrets: string[]): string {
  let out = text
  for (const s of secrets) out = out.split(s).join('[redacted]')
  return out
}

export function createHttp(options: HttpOptions = {}): Http {
  const doFetch = options.fetch ?? fetch
  const backoff = options.backoffMs ?? [1000, 2000]
  const secrets = options.secrets ?? []
  const http: Http = {
    writes: 0,
    async send(endpoint, method, path, body) {
      const write = method !== 'GET'
      if (write && options.dryRun) throw new Error(`dry run: ${method} ${path} would be sent`)
      if (write) http.writes++
      const headers: Record<string, string> = {
        authorization:
          endpoint.auth === 'bearer' ? `Bearer ${endpoint.token}` : endpoint.auth === 'oauth' ? `OAuth ${endpoint.token}` : `Basic ${Buffer.from(`${endpoint.user ?? ''}:${endpoint.token}`).toString('base64')}`,
        accept: 'application/json, application/yaml;q=0.9, */*;q=0.5',
      }
      if (body) headers['content-type'] = body.type
      const url = `${endpoint.url.replace(/\/+$/, '')}${path}`
      let last = ''
      for (let attempt = 0; attempt <= backoff.length; attempt++) {
        if (attempt > 0) await Bun.sleep(backoff[attempt - 1]!)
        try {
          const response = await doFetch(url, { method, headers, body: body?.text, signal: AbortSignal.timeout(options.timeoutMs ?? 30_000), redirect: 'error' })
          const text = await response.text()
          // 420 and 429: Statuspage's rate limit (1 request a second per key)
          if (response.status === 420 || response.status === 429 || response.status >= 500) {
            last = `${response.status} ${text.slice(0, 300)}`
            continue
          }
          return { status: response.status, text }
        } catch (err) {
          last = err instanceof Error ? err.message : String(err)
        }
      }
      throw new BackendError(redact(`${method} ${path}: ${last}`, secrets))
    },
  }
  return http
}

function expectOk(method: string, path: string, response: { status: number; text: string }, secrets: string[], ok: number[] = [200, 201, 202, 204]): void {
  if (!ok.includes(response.status)) throw new BackendError(redact(`${method} ${path} answered ${response.status}: ${response.text.slice(0, 300)}`, secrets))
}

/** Object keys sorted at every level, undefined left out: two groups are the same when these strings are. */
export function canonical(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort)
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => x !== undefined && x !== null).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sort(x)]))
    }
    return v
  }
  return JSON.stringify(sort(value))
}

/** The ruler namespace of a rule file: `slo-api.yaml` → `nexgile-slo-api`, `logs/platform-logs.yaml` → `nexgile-platform-logs`. */
export function namespaceOf(file: DeployableRuleFile): string {
  return `${NAMESPACE_PREFIX}${file.name.replace(/^logs\//, '').replace(/\.ya?ml$/, '')}`
}

/** The runbook link of the deployed commit: `docs/runbooks/x.md` → `https://github.com/<repo>/blob/<sha>/docs/runbooks/x.md`. */
export function withRunbookLinks(groups: RuleGroup[], base: string | null): RuleGroup[] {
  if (!base) return groups
  return groups.map((g) => ({
    ...g,
    rules: g.rules.map((rule) => {
      const annotations = rule.annotations as Record<string, string> | undefined
      if (!annotations?.runbook_url || /^https?:/.test(annotations.runbook_url)) return rule
      return { ...rule, annotations: { ...annotations, runbook_url: `${base.replace(/\/+$/, '')}/${annotations.runbook_url}` } }
    }),
  }))
}

export interface RulerApi {
  kind: 'prometheus' | 'loki'
  endpoint: Endpoint
  /** `/prometheus/config/v1/rules` (Mimir) or `/loki/api/v1/rules` (Loki). */
  base: string
}

export const mimirRuler = (endpoint: Endpoint): RulerApi => ({ kind: 'prometheus', endpoint, base: '/prometheus/config/v1/rules' })
export const lokiRuler = (endpoint: Endpoint): RulerApi => ({ kind: 'loki', endpoint, base: '/loki/api/v1/rules' })

export interface SyncSummary {
  created: string[]
  changed: string[]
  unchanged: string[]
  deleted: string[]
}

/** What the ruler holds now: namespace → groups (an empty ruler answers 404 "no rule groups found"). */
async function rulerState(http: Http, api: RulerApi, secrets: string[]): Promise<Record<string, RuleGroup[]>> {
  const response = await http.send(api.endpoint, 'GET', api.base)
  if (response.status === 404) return {}
  expectOk('GET', api.base, response, secrets, [200])
  const parsed = response.text.trim() === '' ? {} : (Bun.YAML.parse(response.text) as Record<string, RuleGroup[]> | null)
  return parsed ?? {}
}

/** Makes the ruler hold exactly `files` in the namespaces this script owns. */
export async function syncRules(http: Http, api: RulerApi, files: DeployableRuleFile[], options: { secrets?: string[]; dryRun?: boolean; log?: (line: string) => void } = {}): Promise<SyncSummary> {
  const secrets = options.secrets ?? []
  const log = options.log ?? (() => {})
  const summary: SyncSummary = { created: [], changed: [], unchanged: [], deleted: [] }
  const current = await rulerState(http, api, secrets)
  const wanted = new Map(files.filter((f) => f.kind === api.kind).map((f) => [namespaceOf(f), f.groups]))
  for (const [ns, groups] of wanted) {
    for (const group of groups) {
      const id = `${ns}/${group.name}`
      const now = (current[ns] ?? []).find((g) => g.name === group.name)
      if (now && canonical(now) === canonical(group)) {
        summary.unchanged.push(id)
        continue
      }
      ;(now ? summary.changed : summary.created).push(id)
      log(`  ${now ? 'change' : 'create'} ${id}`)
      if (options.dryRun) continue
      const path = `${api.base}/${encodeURIComponent(ns)}`
      expectOk('POST', path, await http.send(api.endpoint, 'POST', path, { type: 'application/yaml', text: Bun.YAML.stringify(group, null, 2) }), secrets)
    }
  }
  // Deletions after every upsert: a rule moved between groups is never missing in between
  for (const [ns, groups] of Object.entries(current)) {
    if (!ns.startsWith(NAMESPACE_PREFIX)) continue
    const keep = wanted.get(ns)
    if (!keep) {
      summary.deleted.push(`${ns}/*`)
      log(`  delete ${ns} (its file is gone)`)
      if (options.dryRun) continue
      const path = `${api.base}/${encodeURIComponent(ns)}`
      expectOk('DELETE', path, await http.send(api.endpoint, 'DELETE', path), secrets)
      continue
    }
    for (const group of groups ?? []) {
      if (keep.some((g) => g.name === group.name)) continue
      summary.deleted.push(`${ns}/${group.name}`)
      log(`  delete ${ns}/${group.name} (no longer in its file)`)
      if (options.dryRun) continue
      const path = `${api.base}/${encodeURIComponent(ns)}/${encodeURIComponent(group.name)}`
      expectOk('DELETE', path, await http.send(api.endpoint, 'DELETE', path), secrets)
    }
  }
  return summary
}

/** Sets Mimir's Alertmanager configuration to `config`; returns whether it changed. */
export async function applyAlertmanager(http: Http, endpoint: Endpoint, config: string, options: { secrets?: string[]; dryRun?: boolean } = {}): Promise<'changed' | 'unchanged'> {
  const secrets = options.secrets ?? []
  const path = '/api/v1/alerts'
  const now = await http.send(endpoint, 'GET', path)
  if (now.status !== 404) expectOk('GET', path, now, secrets, [200])
  if (now.status === 200) {
    const current = Bun.YAML.parse(now.text) as { alertmanager_config?: string } | null
    if (current?.alertmanager_config !== undefined && canonical(Bun.YAML.parse(current.alertmanager_config)) === canonical(Bun.YAML.parse(config))) return 'unchanged'
  }
  if (options.dryRun) return 'changed'
  // JSON is YAML: the configuration travels as one string value whatever characters it holds
  expectOk('POST', path, await http.send(endpoint, 'POST', path, { type: 'application/yaml', text: JSON.stringify({ alertmanager_config: config, template_files: {} }) }), secrets)
  return 'changed'
}

export interface DashboardSummary {
  folder: 'created' | 'exists'
  applied: string[]
  deleted: string[]
}

/** The repository's dashboards as Grafana's import takes them. */
export function dashboardFiles(dir = DASHBOARDS_DIR): Array<{ uid: string; json: Record<string, unknown> }> {
  return DASHBOARDS.map((def) => ({ uid: def.uid, json: JSON.parse(readFileSync(join(dir, fileOf(def)), 'utf8')) as Record<string, unknown> }))
}

export async function applyDashboards(http: Http, grafana: Endpoint, dashboards: Array<{ uid: string; json: Record<string, unknown> }>, options: { message: string; secrets?: string[]; dryRun?: boolean; log?: (line: string) => void }): Promise<DashboardSummary> {
  const secrets = options.secrets ?? []
  const log = options.log ?? (() => {})
  const summary: DashboardSummary = { folder: 'exists', applied: [], deleted: [] }
  // The folders this token can see (an Editor gets 403, not 404, for a folder that does not exist yet)
  const folders = await http.send(grafana, 'GET', '/api/folders?limit=1000')
  expectOk('GET', '/api/folders', folders, secrets, [200])
  if (!(JSON.parse(folders.text) as Array<{ uid: string }>).some((f) => f.uid === FOLDER.uid)) {
    summary.folder = 'created'
    log(`  create folder ${FOLDER.uid}`)
    if (!options.dryRun) {
      const created = await http.send(grafana, 'POST', '/api/folders', { type: 'application/json', text: JSON.stringify(FOLDER) })
      if (created.status === 409 || created.status === 412) throw new BackendError(`the folder ${FOLDER.uid} exists but this token cannot see it: give the deploy's service account access to it`)
      expectOk('POST', '/api/folders', created, secrets)
    }
  }
  for (const d of dashboards) {
    summary.applied.push(d.uid)
    log(`  dashboard ${d.uid}`)
    if (options.dryRun) continue
    const body = { dashboard: { ...d.json, id: null }, folderUid: FOLDER.uid, overwrite: true, message: options.message }
    expectOk('POST', '/api/dashboards/db', await http.send(grafana, 'POST', '/api/dashboards/db', { type: 'application/json', text: JSON.stringify(body) }), secrets)
  }
  if (summary.folder === 'exists') {
    const searchPath = `/api/search?type=dash-db&folderUIDs=${FOLDER.uid}&limit=5000`
    const found = await http.send(grafana, 'GET', searchPath)
    expectOk('GET', searchPath, found, secrets, [200])
    const wanted = new Set(dashboards.map((d) => d.uid))
    for (const hit of JSON.parse(found.text) as Array<{ uid: string; folderUid?: string }>) {
      if (!hit.uid.startsWith(NAMESPACE_PREFIX) || wanted.has(hit.uid) || (hit.folderUid !== undefined && hit.folderUid !== FOLDER.uid)) continue
      summary.deleted.push(hit.uid)
      log(`  delete dashboard ${hit.uid} (no longer in the repository)`)
      if (options.dryRun) continue
      const path = `/api/dashboards/uid/${encodeURIComponent(hit.uid)}`
      expectOk('DELETE', path, await http.send(grafana, 'DELETE', path), secrets)
    }
  }
  return summary
}

export interface SyntheticsSummary {
  added: string[]
  updated: string[]
  unchanged: string[]
  deleted: string[]
}

/** A check as Synthetic Monitoring answers it (what `smCheck` sends, with its ids and timestamps). */
interface SmStoredCheck extends Partial<SmCheck> {
  id: number
  tenantId: number
  job: string
}

/**
 * The parts of a check that `apply.ts` owns, in one comparable form: the order of probes and labels left out, and of
 * the settings only each kind's script, or an HTTP check's `HTTP_SETTINGS` fields (fields Synthetic Monitoring adds to
 * a stored check do not count as a change; it leaves out a false flag).
 */
function checkShape(c: Partial<SmCheck>): string {
  return canonical({
    target: c.target,
    frequency: c.frequency,
    timeout: c.timeout,
    enabled: c.enabled,
    alertSensitivity: c.alertSensitivity,
    basicMetricsOnly: c.basicMetricsOnly,
    probes: [...(c.probes ?? [])].sort((a, b) => a - b),
    labels: [...(c.labels ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    settings: Object.fromEntries(
      Object.entries(c.settings ?? {}).map(([kind, v]) => {
        const s = (v ?? {}) as Record<string, unknown>
        if (kind !== 'http') return [kind, { script: s.script ?? null }]
        return [kind, { method: s.method ?? null, ipVersion: s.ipVersion ?? null, noFollowRedirects: s.noFollowRedirects === true, failIfNotSSL: s.failIfNotSSL === true }]
      }),
    ),
  })
}

/**
 * The synthetic checks into Synthetic Monitoring: the probes resolved by name (an unknown name stops the run before any
 * write), each check added or, when it differs, updated with its ids; a check whose job starts with `nexgile-` and is
 * no longer in the repository (or a second check of one job) deleted. Checks of other jobs are never touched.
 */
export async function applySynthetics(
  http: Http,
  sm: Endpoint,
  wanted: { checks: SyntheticCheck[]; probes: readonly string[]; baseUrl: string; env: ObsEnvironment; dir?: string },
  options: { secrets?: string[]; dryRun?: boolean; log?: (line: string) => void } = {},
): Promise<SyntheticsSummary> {
  const secrets = options.secrets ?? []
  const log = options.log ?? (() => {})
  const summary: SyntheticsSummary = { added: [], updated: [], unchanged: [], deleted: [] }
  const probeList = await http.send(sm, 'GET', '/api/v1/probe/list')
  expectOk('GET', '/api/v1/probe/list', probeList, secrets, [200])
  const probes = JSON.parse(probeList.text) as Array<{ id: number; name: string }>
  const unknown = wanted.probes.filter((name) => !probes.some((p) => p.name === name))
  if (unknown.length > 0) throw new BackendError(`Synthetic Monitoring has no probe named ${unknown.join(', ')} (it has ${probes.map((p) => p.name).sort().join(', ') || 'none'}): fix PROBES in synthetics/checks.ts`)
  const probeIds = wanted.probes.map((name) => probes.find((p) => p.name === name)!.id)

  const listed = await http.send(sm, 'GET', '/api/v1/check/list')
  expectOk('GET', '/api/v1/check/list', listed, secrets, [200])
  const existing = JSON.parse(listed.text) as SmStoredCheck[]
  const kept = new Set<number>()
  for (const check of wanted.checks) {
    const body = smCheck(check, { baseUrl: wanted.baseUrl, env: wanted.env, probeIds, ...(wanted.dir ? { dir: wanted.dir } : {}) })
    const current = existing.find((c) => c.job === check.job)
    if (current) kept.add(current.id)
    if (current && checkShape(current) === checkShape(body)) {
      summary.unchanged.push(check.job)
      continue
    }
    const [path, list] = current ? (['/api/v1/check/update', summary.updated] as const) : (['/api/v1/check/add', summary.added] as const)
    list.push(check.job)
    log(`  ${current ? 'update' : 'add'} check ${check.job} (${check.kind}, every ${check.frequencyMs / 1000} s from ${wanted.probes.join(', ')})`)
    if (options.dryRun) continue
    const payload = current ? { ...body, id: current.id, tenantId: current.tenantId } : body
    expectOk('POST', path, await http.send(sm, 'POST', path, { type: 'application/json', text: JSON.stringify(payload) }), secrets)
  }
  for (const c of existing) {
    if (!c.job.startsWith(JOB_PREFIX) || kept.has(c.id)) continue
    summary.deleted.push(c.job)
    log(`  delete check ${c.job} (${wanted.checks.some((w) => w.job === c.job) ? 'a second check of the job' : 'no longer in the repository'})`)
    if (options.dryRun) continue
    const path = `/api/v1/check/delete/${c.id}`
    expectOk('DELETE', path, await http.send(sm, 'DELETE', path), secrets)
  }
  return summary
}

export interface StatuspageSummary {
  /** `changed` when email subscriptions had to be turned on. */
  subscriptions: 'changed' | 'unchanged'
  created: string[]
  described: string[]
  unchanged: string[]
  /** Components on the page that components.js does not name: a person's, never deleted. */
  others: string[]
  templatesCreated: string[]
  /** Templates that differ from the runbook: the API cannot change one, so a person edits or deletes it there. */
  templatesDiffer: string[]
}

interface PageComponentAnswer {
  id: string
  name: string
  description: string | null
  status: string
  group?: boolean
}

/**
 * The status page as the repository says (production's only): email subscriptions on, every component of
 * components.js (made when missing, its description kept), and the incident templates of comms-templates.md (made
 * when missing). Nothing is deleted, and no component's status is touched: statuses are the updater's and people's.
 */
export async function applyStatuspage(
  http: Http,
  api: Endpoint,
  wanted: { pageId: string; components: StatusComponent[]; templates: IncidentTemplate[] },
  options: { secrets?: string[]; dryRun?: boolean; log?: (line: string) => void } = {},
): Promise<StatuspageSummary> {
  const secrets = options.secrets ?? []
  const log = options.log ?? (() => {})
  const page = `/pages/${encodeURIComponent(wanted.pageId)}`
  const summary: StatuspageSummary = { subscriptions: 'unchanged', created: [], described: [], unchanged: [], others: [], templatesCreated: [], templatesDiffer: [] }
  const read = async <T>(path: string): Promise<T> => {
    const r = await http.send(api, 'GET', path)
    expectOk('GET', path, r, secrets, [200])
    return JSON.parse(r.text) as T
  }
  const write = async (method: 'POST' | 'PATCH', path: string, body: unknown) => {
    if (options.dryRun) return
    expectOk(method, path, await http.send(api, method, path, { type: 'application/json', text: JSON.stringify(body) }), secrets, [200, 201])
  }

  // Everything is read before anything is written, so a page this cannot sort out is left as it was
  const settings = await read<{ allow_page_subscribers?: boolean; allow_email_subscribers?: boolean }>(page)
  const onPage = (await read<PageComponentAnswer[]>(`${page}/components`)).filter((c) => !c.group)
  const templates = await read<Array<{ name: string; title: string; body: string; update_status?: string }>>(`${page}/incident_templates`)
  for (const c of wanted.components) {
    const same = onPage.filter((p) => p.name === c.name).length
    if (same > 1) throw new BackendError(`the page has ${same} components named "${c.name}": delete all but one in Statuspage`)
  }

  if (settings.allow_page_subscribers !== true || settings.allow_email_subscribers !== true) {
    summary.subscriptions = 'changed'
    log('  turn email subscriptions on')
    await write('PATCH', page, { page: { allow_page_subscribers: true, allow_email_subscribers: true } })
  }
  for (const c of wanted.components) {
    const current = onPage.find((p) => p.name === c.name)
    if (!current) {
      summary.created.push(c.name)
      log(`  add component ${c.name}`)
      await write('POST', `${page}/components`, { component: { name: c.name, description: c.description, status: 'operational', showcase: true, only_show_if_degraded: false } })
    } else if ((current.description ?? '') !== c.description) {
      summary.described.push(c.name)
      log(`  describe component ${c.name}`)
      await write('PATCH', `${page}/components/${encodeURIComponent(current.id)}`, { component: { description: c.description } })
    } else summary.unchanged.push(c.name)
  }
  summary.others = onPage.filter((p) => !wanted.components.some((c) => c.name === p.name)).map((p) => p.name)

  for (const t of wanted.templates) {
    const current = templates.find((x) => x.name === t.name)
    if (!current) {
      summary.templatesCreated.push(t.name)
      log(`  add incident template ${t.name}`)
      await write('POST', `${page}/incident_templates`, { template: { ...t, should_tweet: false, should_send_notifications: true, component_ids: [] } })
    } else if (current.title !== t.title || current.body !== t.body || (current.update_status ?? t.update_status) !== t.update_status) {
      summary.templatesDiffer.push(t.name)
      log(`  incident template ${t.name} differs from docs/runbooks/comms-templates.md: edit it in Statuspage, or delete it there and run this again`)
    }
  }
  return summary
}

/** The deploy marker every dashboard shows (their annotation query: tag `deploy`). */
export async function annotateDeploy(http: Http, grafana: Endpoint, marker: { env: ObsEnvironment; sha: string; time: number }, options: { secrets?: string[]; dryRun?: boolean } = {}): Promise<{ tags: string[]; text: string }> {
  const tags = ['deploy', marker.env]
  const text = `Deploy of ${marker.sha.slice(0, 12)} to ${marker.env}`
  if (!options.dryRun) {
    expectOk('POST', '/api/annotations', await http.send(grafana, 'POST', '/api/annotations', { type: 'application/json', text: JSON.stringify({ time: marker.time, tags, text }) }), options.secrets ?? [])
  }
  return { tags, text }
}

/** The names of the runner alerts the ruler loads. */
export function runnerAlertNames(files: DeployableRuleFile[]): string[] {
  const names = files
    .filter((f) => f.kind === 'prometheus' && RUNNER_ALERT_FILES.includes(f.name))
    .flatMap((f) => f.groups.flatMap((g) => g.rules.map((r) => r.alert)))
    .filter((name): name is string => typeof name === 'string')
  for (const name of names) if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) throw new Error(`alert name ${name} cannot go in a query`)
  return [...new Set(names)].sort()
}

/** Which of `names` fired at any time in the last `since` (Mimir's ruler writes the `ALERTS` series). */
export async function firedAlerts(http: Http, mimir: Endpoint, names: string[], since: string, options: { secrets?: string[]; now?: number } = {}): Promise<string[]> {
  durationSeconds(since)
  if (names.length === 0) throw new Error('no alert names to ask about')
  const query = `max by (alertname) (max_over_time(ALERTS{alertstate="firing", alertname=~"${names.join('|')}"}[${since}]))`
  const time = Math.floor((options.now ?? Date.now()) / 1000)
  const path = `/prometheus/api/v1/query?query=${encodeURIComponent(query)}&time=${time}`
  const response = await http.send(mimir, 'GET', path)
  expectOk('GET', '/prometheus/api/v1/query', response, options.secrets ?? [], [200])
  const parsed = JSON.parse(response.text) as { status: string; data?: { resultType: string; result: Array<{ metric: Record<string, string> }> } }
  if (parsed.status !== 'success' || !parsed.data) throw new BackendError(`the query answered ${parsed.status}`)
  return parsed.data.result.map((r) => r.metric.alertname ?? '(no name)').sort()
}

/** What a command run needs: argv in, exit status and output out (kubectl in the deploy job). */
export type CommandRunner = (argv: string[], stdin?: string) => { status: number; output: string }

export const spawnCommand: CommandRunner = (argv, stdin) => {
  const r = spawnSync(argv[0]!, argv.slice(1), { input: stdin, encoding: 'utf8', timeout: 15 * 60_000 })
  return { status: r.status ?? 1, output: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() }
}

/** The collector's settings for `env`: the region and platform-api's internal name from infra/deploy/environments/. */
export function collectorSettings(env: ObsEnvironment, settings: Record<string, string | undefined>, repoRoot = ROOT): CollectorSettings {
  const environment = JSON.parse(readFileSync(join(repoRoot, 'infra', 'deploy', 'environments', `${env}.json`), 'utf8')) as { region: string; namespace: string; deployment: string }
  return {
    env,
    region: environment.region,
    config: readFileSync(join(repoRoot, 'infra', 'observability', 'collector', `${env}.yaml`), 'utf8'),
    otlpEndpoint: settings.NEXGILE_OBS_OTLP_URL!.trim(),
    otlpInstanceId: settings.NEXGILE_OBS_OTLP_USER!.trim(),
    // api-service's internal address, which the internal listener's certificate names
    internalTlsName: `${environment.deployment}.${environment.namespace}.svc.cluster.local`,
  }
}

/** Applies the collector's objects and waits for every node's pod to run the new ones. */
export function applyCollector(settings: CollectorSettings, run: CommandRunner, options: { dryRun?: boolean; log?: (line: string) => void } = {}): void {
  const log = options.log ?? (() => {})
  const manifest = collectorManifest(settings)
  const apply = ['kubectl', 'apply', '--server-side', '--field-manager=nexgile-deploy', '--force-conflicts', ...(options.dryRun ? ['--dry-run=server'] : []), '-f', '-']
  const applied = run(apply, manifest)
  if (applied.status !== 0) throw new BackendError(`kubectl apply exited ${applied.status}: ${applied.output.slice(0, 500)}`)
  for (const line of applied.output.split('\n').filter(Boolean)) log(`  ${line}`)
  if (options.dryRun) return
  const rollout = run(['kubectl', 'rollout', 'status', `daemonset/${COLLECTOR.name}`, '--namespace', COLLECTOR.namespace, '--timeout=10m'])
  if (rollout.status !== 0) throw new BackendError(`the collector's rollout did not finish: ${rollout.output.slice(0, 500)}`)
  for (const line of rollout.output.split('\n').filter(Boolean)) log(`  ${line}`)
}

export interface Args {
  command: Command
  env: ObsEnvironment
  manifest?: string
  since: string
  dryRun: boolean
}

export function parseArgs(argv: string[]): Args | string {
  const [command, ...rest] = argv
  if (!command || !(COMMANDS as readonly string[]).includes(command)) return `the command is one of ${COMMANDS.join(', ')}`
  const args: Partial<Args> = { command: command as Command, since: '24h', dryRun: false }
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i]!
    const value = rest[i + 1]
    if (flag === '--dry-run') args.dryRun = true
    else if (flag === '--env' && value) (args.env = value as ObsEnvironment), i++
    else if (flag === '--manifest' && value) (args.manifest = value), i++
    else if (flag === '--since' && value) (args.since = value), i++
    else return `unknown argument ${flag}`
  }
  if (!args.env || !(ENVIRONMENTS as readonly string[]).includes(args.env)) return '--env staging|production is required'
  try {
    durationSeconds(args.since!)
  } catch {
    return `--since ${args.since} is not a duration such as 24h`
  }
  return args as Args
}

/** The release's commit: the manifest's `sha`, else GITHUB_SHA. */
export function releaseSha(args: Args, env: Record<string, string | undefined>): string | null {
  if (args.manifest) {
    const manifest = JSON.parse(readFileSync(args.manifest, 'utf8')) as { sha?: unknown }
    if (typeof manifest.sha === 'string' && /^[0-9a-f]{40}$/.test(manifest.sha)) return manifest.sha
    throw new Error(`${args.manifest} has no 40-character sha`)
  }
  const sha = env.GITHUB_SHA?.trim()
  return sha && /^[0-9a-f]{40}$/.test(sha) ? sha : null
}

export interface MainOptions {
  env?: Record<string, string | undefined>
  /** Runs kubectl (the collector). */
  run?: CommandRunner
  fetch?: typeof fetch
  log?: (line: string) => void
  error?: (line: string) => void
  now?: () => number
  backoffMs?: number[]
  repoRoot?: string
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export async function main(argv: string[], options: MainOptions = {}): Promise<number> {
  const env = options.env ?? process.env
  const log = options.log ?? ((line: string) => console.log(line))
  const error = options.error ?? ((line: string) => console.error(line))
  const args = parseArgs(argv)
  if (typeof args === 'string') {
    error(`apply.ts: ${args}\nusage: bun infra/observability/apply.ts <${COMMANDS.join('|')}> --env staging|production [--manifest <file>] [--since 24h] [--dry-run]`)
    return 2
  }
  if (args.command === 'statuspage' && args.env !== 'production') {
    error('apply.ts statuspage: only production has a status page (D10: status.cloud.nexgile.com)')
    return 2
  }
  const missing = missingSettings(args.command, env, args.env)
  if (missing.length) {
    error(`apply.ts ${args.command}: needs ${missing.join(', ')} (the GitHub environment's secrets and variables, #580 D; docs/cloud/observability.md "Applying")`)
    return 2
  }
  let sha: string | null
  try {
    sha = releaseSha(args, env)
  } catch (err) {
    error(`apply.ts: ${err instanceof Error ? err.message : String(err)}`)
    return 2
  }
  if ((args.command === 'annotate-deploy' || args.command === 'all') && !sha) {
    error('apply.ts: the deploy marker needs the release: --manifest <file> or GITHUB_SHA')
    return 2
  }
  const secrets = secretValues(env)
  const http = createHttp({ fetch: options.fetch, secrets, dryRun: args.dryRun, backoffMs: options.backoffMs })
  const get = (name: string) => env[name]!.trim()
  const mimir = (): Endpoint => ({ url: get('NEXGILE_OBS_MIMIR_URL'), user: get('NEXGILE_OBS_MIMIR_USER'), token: get('NEXGILE_OBS_TOKEN'), auth: 'basic' })
  const loki = (): Endpoint => ({ url: get('NEXGILE_OBS_LOKI_URL'), user: get('NEXGILE_OBS_LOKI_USER'), token: get('NEXGILE_OBS_TOKEN'), auth: 'basic' })
  const alertmanager = (): Endpoint => ({ url: get('NEXGILE_OBS_ALERTMANAGER_URL'), user: get('NEXGILE_OBS_MIMIR_USER'), token: get('NEXGILE_OBS_TOKEN'), auth: 'basic' })
  const grafana = (): Endpoint => ({ url: get('NEXGILE_OBS_GRAFANA_URL'), token: get('NEXGILE_OBS_GRAFANA_TOKEN'), auth: 'bearer' })
  const sm = (): Endpoint => ({ url: get('NEXGILE_OBS_SM_URL'), token: get('NEXGILE_OBS_SM_TOKEN'), auth: 'bearer' })
  const statuspageUrl = (env.NEXGILE_STATUSPAGE_URL?.trim() || STATUSPAGE_API).replace(/\/+$/, '')
  if (args.command === 'statuspage' || (args.env === 'production' && (args.command === 'synthetics' || args.command === 'all'))) {
    if (!/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)[:/])/.test(`${statuspageUrl}/`)) {
      error('apply.ts: NEXGILE_STATUSPAGE_URL must be an https URL')
      return 2
    }
  }
  const statuspage = (): Endpoint => ({ url: statuspageUrl, token: get('NEXGILE_STATUSPAGE_TOKEN'), auth: 'oauth' })
  const prefix = args.dryRun ? '[dry run] ' : ''
  const repository = env.GITHUB_REPOSITORY?.trim()
  const runbookBase = repository && sha ? `https://github.com/${repository}/blob/${sha}` : null
  try {
    if (args.command === 'runner-alerts') {
      const names = runnerAlertNames(deployableRuleFiles(options.repoRoot ?? ROOT))
      const fired = await firedAlerts(http, mimir(), names, args.since, { secrets, now: options.now?.() })
      if (fired.length) {
        log(`${plural(fired.length, 'runner alert')} fired in ${args.env} in the last ${args.since}: ${fired.join(', ')}`)
        return 1
      }
      log(`None of the ${names.length} runner alerts fired in ${args.env} in the last ${args.since}.`)
      return 0
    }
    const steps: Command[] =
      args.command === 'all'
        ? ['collector', 'rules', 'alertmanager', 'dashboards', ...(args.env === 'production' ? (['statuspage'] as const) : []), 'synthetics', 'annotate-deploy']
        : [args.command]
    // The checks' web origin and production's updater script, before any step writes anything
    let syntheticsBase = ''
    const syntheticChecks: SyntheticCheck[] = [...CHECKS]
    if (steps.includes('synthetics')) {
      try {
        const environments = options.repoRoot ? join(options.repoRoot, 'infra', 'deploy', 'environments') : undefined
        syntheticsBase = appUrlOf(args.env, env, environments)
        syntheticChecks.push(...tlsChecks({ app: syntheticsBase, frames: framesUrlOf(args.env, env, environments) }))
        if (args.env === 'production') {
          const updater: UpdaterSettings = {
            api: statuspageUrl,
            pageId: get('NEXGILE_STATUSPAGE_PAGE_ID'),
            alertsUrl: `${get('NEXGILE_OBS_ALERTMANAGER_URL').replace(/\/+$/, '')}/alertmanager/api/v2/alerts`,
            alertsUser: get('NEXGILE_OBS_MIMIR_USER'),
          }
          syntheticChecks.push(updaterCheck(await bundleUpdater(updater), updater))
        }
      } catch (err) {
        error(`apply.ts synthetics: ${err instanceof Error ? err.message : String(err)}`)
        return 2
      }
    }
    for (const step of steps) {
      if (step === 'collector') {
        let settings: CollectorSettings
        try {
          settings = collectorSettings(args.env, env, options.repoRoot ?? ROOT)
          collectorManifest(settings)
        } catch (err) {
          error(`apply.ts collector: ${err instanceof Error ? err.message : String(err)}`)
          return 2
        }
        log(`${prefix}collector → ${COLLECTOR.namespace}`)
        applyCollector(settings, options.run ?? spawnCommand, { dryRun: args.dryRun, log })
        log(`${prefix}  collector: ${args.dryRun ? 'the cluster accepts the objects' : 'every node runs the new configuration'}`)
      } else if (step === 'rules') {
        const files = deployableRuleFiles(options.repoRoot ?? ROOT).map((f) => ({ ...f, groups: withRunbookLinks(f.groups, runbookBase) }))
        for (const [api, what] of [[mimirRuler(mimir()), 'metrics ruler'], [lokiRuler(loki()), 'log ruler']] as const) {
          log(`${prefix}rules → ${what}`)
          const s = await syncRules(http, api, files, { secrets, dryRun: args.dryRun, log })
          log(`${prefix}  ${what}: ${s.created.length} created, ${s.changed.length} changed, ${s.unchanged.length} unchanged, ${s.deleted.length} deleted`)
        }
      } else if (step === 'alertmanager') {
        let config: string
        try {
          config = renderAlertmanagerConfig({ pageUrl: get('NEXGILE_ALERTS_PAGE_WEBHOOK_URL'), ticketUrl: get('NEXGILE_ALERTS_TICKET_WEBHOOK_URL') })
        } catch (err) {
          // receiverUrlProblem names what is wrong with an address, never the address itself
          error(`apply.ts alertmanager: ${err instanceof Error ? err.message : String(err)}`)
          return 2
        }
        const result = await applyAlertmanager(http, alertmanager(), config, { secrets, dryRun: args.dryRun })
        log(`${prefix}alertmanager: configuration ${result}`)
      } else if (step === 'dashboards') {
        log(`${prefix}dashboards → folder ${FOLDER.uid}`)
        const s = await applyDashboards(http, grafana(), dashboardFiles(), { message: `OPS-04 deploy of ${sha?.slice(0, 12) ?? 'a local tree'} to ${args.env}`, secrets, dryRun: args.dryRun, log })
        log(`${prefix}  dashboards: folder ${s.folder}, ${s.applied.length} applied, ${s.deleted.length} deleted`)
      } else if (step === 'statuspage') {
        log(`${prefix}statuspage → page ${get('NEXGILE_STATUSPAGE_PAGE_ID')}`)
        const s = await applyStatuspage(http, statuspage(), { pageId: get('NEXGILE_STATUSPAGE_PAGE_ID'), components: COMPONENTS, templates: incidentTemplates() }, { secrets, dryRun: args.dryRun, log })
        log(
          `${prefix}  statuspage: email subscriptions ${s.subscriptions}; components ${s.created.length} added, ${s.described.length} described, ${s.unchanged.length} unchanged${s.others.length ? `, ${s.others.length} of people's left (${s.others.join(', ')})` : ''}; templates ${s.templatesCreated.length} added, ${s.templatesDiffer.length} differ`,
        )
      } else if (step === 'synthetics') {
        log(`${prefix}synthetics → ${syntheticsBase}`)
        const s = await applySynthetics(http, sm(), { checks: syntheticChecks, probes: PROBES, baseUrl: syntheticsBase, env: args.env }, { secrets, dryRun: args.dryRun, log })
        log(`${prefix}  synthetics: ${s.added.length} added, ${s.updated.length} updated, ${s.unchanged.length} unchanged, ${s.deleted.length} deleted`)
      } else if (step === 'annotate-deploy') {
        const marker = await annotateDeploy(http, grafana(), { env: args.env, sha: sha!, time: options.now?.() ?? Date.now() }, { secrets, dryRun: args.dryRun })
        log(`${prefix}deploy marker: "${marker.text}" tagged ${marker.tags.join(', ')}`)
      }
    }
  } catch (err) {
    error(`apply.ts ${args.command}: ${redact(err instanceof Error ? err.message : String(err), secrets)}`)
    return 1
  }
  if (args.dryRun && http.writes !== 0) {
    error(`apply.ts: the dry run sent ${http.writes} writes`)
    return 1
  }
  return 0
}

if (import.meta.main) {
  if (!existsSync(join(ROOT, 'infra', 'observability', 'alerts'))) throw new Error('run from the repository')
  process.exit(await main(process.argv.slice(2)))
}
