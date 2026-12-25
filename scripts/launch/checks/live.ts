/**
 * OPS-10: the parts of the launch gate read from the running environment: the launch status (step 2), OPS-04's metrics
 * and the public web app. A source that cannot be reached answers "unknown"; a query without data is "unknown" too,
 * naming the issue whose metric it waits for, so nothing passes without a measurement.
 */
import { ACCEPTED_DOCUMENTS, currentLegalVersion } from '../../../packages/platform-client/src/legal'
import { FLAGS } from '../../../apps/platform-api/src/flags/registry'
import { allOf, fail, pass, unknown, type GateContext, type GateResult } from '../types'
import type { LaunchStatus, PublicAnswer } from '../sources'

function unreachable(res: PublicAnswer): GateResult {
  return unknown(`${res.url} cannot be reached: ${res.error}`)
}

function withStatus(ctx: GateContext, read: (status: LaunchStatus) => GateResult): GateResult {
  if (!ctx.status.ok) return unknown(`launch status: ${ctx.status.reason}`)
  return read(ctx.status.value)
}

/** A timestamp of the status not older than `maxMinutes`. */
export function ranWithin(ctx: GateContext, key: 'abuseDetectorLastRunAt' | 'retentionJobLastRunAt', label: string, maxMinutes: number): GateResult {
  return withStatus(ctx, (s) => {
    const at = s[key]
    if (!at) return fail(`${label} has never run`)
    const minutes = (ctx.now.getTime() - Date.parse(at)) / 60_000
    if (!Number.isFinite(minutes)) return fail(`${label}: "${at}" is not a time`)
    return minutes <= maxMinutes ? pass(`${label} ran ${Math.max(0, Math.round(minutes))} min ago`) : fail(`${label} last ran ${Math.round(minutes)} min ago (at most ${maxMinutes})`)
  })
}

/** G10: the environment's runner cap is set (and within the closed beta's 20). */
export function runnerCap(ctx: GateContext): GateResult {
  return withStatus(ctx, (s) => {
    if (s.maxRunningRunners === null || s.maxRunningRunners <= 0) return fail('PLATFORM_MAX_RUNNING_RUNNERS is not set (OPS-13)')
    if (ctx.stage === 'closed-beta' && s.maxRunningRunners > 20) return fail(`the runner cap is ${s.maxRunningRunners}; the closed beta allows 20 or less`)
    return pass(`runner cap ${s.maxRunningRunners}`)
  })
}

/** G18: every kill switch of OPS-16's registry exists in the environment; the beta allow-list is on in beta stages. */
export function killSwitches(ctx: GateContext): GateResult {
  return withStatus(ctx, (s) => {
    const expected = FLAGS.filter((f) => f.killSwitch).map((f) => f.key)
    const present = new Set(s.flags.filter((f) => f.killSwitch).map((f) => f.key))
    const missing = expected.filter((k) => !present.has(k))
    const parts: GateResult[] = [missing.length === 0 ? pass(`${expected.length} kill switches present`) : fail(`kill switches missing: ${missing.join(', ')}`)]
    if (ctx.stage === 'closed-beta' || ctx.stage === 'open-beta') parts.push(s.betaAllowlist ? pass('the beta allow-list is on') : fail('the beta allow-list (cloud.beta_allowlist) is off'))
    return allOf(parts)
  })
}

/** G22: production sends email through a real provider. */
export function emailProvider(ctx: GateContext): GateResult {
  return withStatus(ctx, (s) => (['log', 'memory', ''].includes(s.emailProvider) ? fail(`email provider is "${s.emailProvider || 'none'}" (PLT-12, OPS-02)`) : pass(`email provider ${s.emailProvider}`)))
}

/** G16: the running service publishes the legal versions this commit asks for. */
export function legalVersions(ctx: GateContext): GateResult {
  return withStatus(ctx, (s) => {
    const expected = ACCEPTED_DOCUMENTS.map((doc) => [doc, currentLegalVersion(doc).version] as const)
    const differ = expected.filter(([doc, version]) => s.legalVersions[doc] !== version).map(([doc, version]) => `${doc} ${s.legalVersions[doc] ?? 'none'} (this commit asks for ${version})`)
    return differ.length === 0 ? pass(`the service asks for ${expected.map(([d, v]) => `${d} ${v}`).join(', ')}`) : fail(`legal versions differ: ${differ.join(', ')}`)
  })
}

/** G16: every /legal/* page of the web app answers 200 (the app shell; the texts are in its bundle). */
export async function legalPages(ctx: GateContext): Promise<GateResult> {
  if (!ctx.web.available) return unknown(`web: ${ctx.web.missing}`)
  const pages = ['terms', 'acceptable-use', 'privacy', 'subprocessors', 'cookies', 'dpa', 'notices']
  const bad: string[] = []
  for (const page of pages) {
    const res = await ctx.web.get(`/legal/${page}`)
    if (res.status === 0) return unreachable(res)
    if (res.status !== 200 || !/text\/html/.test(res.contentType)) bad.push(`/legal/${page} ${res.status}`)
  }
  const notices = await ctx.web.get('/NOTICE.txt')
  if (notices.status !== 200 || !/Craft Agents/.test(notices.text)) bad.push(`/NOTICE.txt ${notices.status}`)
  return bad.length === 0 ? pass(`the ${pages.length} legal pages and /NOTICE.txt answer 200`, `${ctx.web.webUrl}/legal/terms`) : fail(bad.join(', '))
}

/** G06: /.well-known/security.txt is served with a Contact and an Expires in the future. */
export async function securityTxt(ctx: GateContext): Promise<GateResult> {
  if (!ctx.web.available) return unknown(`web: ${ctx.web.missing}`)
  const res = await ctx.web.get('/.well-known/security.txt')
  if (res.status === 0) return unreachable(res)
  if (res.status !== 200) return fail(`/.well-known/security.txt answered ${res.status} (OPS-05)`)
  const contact = /^Contact:\s*\S+/m.test(res.text)
  const expires = /^Expires:\s*(\S+)/m.exec(res.text)?.[1]
  if (!contact) return fail('/.well-known/security.txt has no Contact')
  if (!expires || !(Date.parse(expires) > ctx.now.getTime())) return fail(`/.well-known/security.txt Expires is ${expires ?? 'missing'}`)
  return pass(`security.txt expires ${expires.slice(0, 10)}`, res.url)
}

/** G13: the status page the web build links (NEXGILE_WEB_PUBLIC_STATUS_URL) answers 200 and lists OPS-04's components. */
export async function statusPage(ctx: GateContext, url: string | null, components: string[]): Promise<GateResult> {
  if (!url) return fail(`the ${ctx.env} web build has no NEXGILE_WEB_PUBLIC_STATUS_URL, so the Help menu links no status page (OPS-04)`)
  if (!/^https:\/\//.test(url)) return fail(`the status URL ${url} is not https`)
  const res = await ctx.web.get(url)
  if (res.status === 0) return unreachable(res)
  if (res.status !== 200) return fail(`${url} answered ${res.status}`)
  const missing = components.filter((c) => !res.text.toLowerCase().includes(c.toLowerCase()))
  return missing.length === 0 ? pass(`status page lists ${components.length} components`, url) : fail(`the status page does not list ${missing.join(', ')}`)
}

export interface Slo {
  label: string
  /** PromQL over the window `$W` (e.g. 14d) */
  query: string
  /** The measurement must be at most (`max`) or at least (`min`) this */
  max?: number
  min?: number
  unit: string
  /** The issue that adds the metric when it is not on main yet */
  owner: string
}

const API = 'job="nexgile-platform-api",route!~"metrics\\\\.scrape|health\\\\..*|git\\\\.relay"'
const API_NO_WS = 'job="nexgile-platform-api",route!~"metrics\\\\.scrape|health\\\\..*|git\\\\.relay|workspaces\\\\.rpc"'

/** The API's error ratio over the window: 5xx, or slower than 10 s, among answers that are not 4xx (docs/cloud/slo.md). */
export const API_ERROR_RATIO = `((sum(increase(http_requests_total{${API},status=~"5.."}[$W])) or vector(0)) + (clamp_min(sum(increase(http_request_duration_seconds_count{${API}}[$W])) - sum(increase(http_request_duration_seconds_bucket{${API},le="10"}[$W])), 0) or vector(0))) / sum(increase(http_requests_total{${API},status!~"4.."}[$W]))`

const p = (q: number, metric: string, selector = '') => `histogram_quantile(${q}, sum by (le) (rate(${metric}_bucket${selector ? `{${selector}}` : ''}[$W])))`

/** docs/cloud/slo.md, the SLIs with a metric; `beta` and `ga` targets. */
export function slos(product: 'cloud' | 'specs', level: 'beta' | 'ga'): Slo[] {
  const ga = level === 'ga'
  if (product === 'specs') {
    return [
      { label: 'Specs edit propagation p95', query: p(0.95, 'specs_collab_propagation_seconds'), max: ga ? 0.3 : 0.5, unit: 's', owner: 'SPC-02' },
      { label: 'Specs MCP availability', query: '1 - (sum(increase(http_requests_total{job="nexgile-platform-api",route=~"mcp\\\\..*",status=~"5.."}[$W])) / sum(increase(http_requests_total{job="nexgile-platform-api",route=~"mcp\\\\..*"}[$W])))', min: ga ? 0.999 : 0.995, unit: '', owner: 'HND-01' },
      { label: 'Specs co-editing availability', query: 'avg_over_time(nexgile_synthetic_specs_collab_up[$W])', min: ga ? 0.999 : 0.995, unit: '', owner: 'OPS-10' },
    ]
  }
  return [
    { label: 'API availability', query: `1 - (${API_ERROR_RATIO})`, min: ga ? 0.999 : 0.995, unit: '', owner: 'OPS-04' },
    { label: 'API latency p95', query: p(0.95, 'http_request_duration_seconds', API_NO_WS), max: 0.3, unit: 's', owner: 'OPS-04' },
    { label: 'API latency p99', query: p(0.99, 'http_request_duration_seconds', API_NO_WS), max: 1, unit: 's', owner: 'OPS-04' },
    { label: 'Gateway connect success', query: 'sum(increase(gateway_upgrades_total{outcome="accepted"}[$W])) / sum(increase(gateway_upgrades_total{outcome!~"unauthenticated|forbidden|legal_not_accepted"}[$W]))', min: ga ? 0.999 : 0.995, unit: '', owner: 'PLT-08' },
    { label: 'Gateway added latency p95', query: p(0.95, 'gateway_relay_latency_seconds'), max: 0.05, unit: 's', owner: 'PLT-08' },
    { label: 'Runner wake p95', query: p(0.95, 'runner_wake_seconds'), max: ga ? 30 : 45, unit: 's', owner: 'PLT-07' },
    { label: 'Runner create p95', query: p(0.95, 'runner_start_seconds'), max: ga ? 60 : 90, unit: 's', owner: 'PLT-07' },
    { label: 'Web app availability', query: 'avg_over_time(nexgile_synthetic_web_up[$W])', min: ga ? 0.9995 : 0.999, unit: '', owner: 'OPS-04 M3' },
  ]
}

function shown(value: number, unit: string): string {
  if (unit === 's') return value < 1 ? `${Math.round(value * 1000)} ms` : `${value.toFixed(1)} s`
  return `${(value * 100).toFixed(2)}%`
}

/** G11, S02, GA01: every SLO met its target over the window. */
export async function slosMet(ctx: GateContext, level: 'beta' | 'ga', days: number): Promise<GateResult> {
  if (!ctx.metrics.available) return unknown(`metrics: ${ctx.metrics.missing}`)
  const parts: GateResult[] = []
  for (const slo of slos(ctx.product, level)) {
    let value: number | null
    try {
      value = await ctx.metrics.query(slo.query.replaceAll('$W', `${days}d`), ctx.now)
    } catch (err) {
      parts.push(unknown(`${slo.label}: ${(err as Error).message}`))
      continue
    }
    if (value === null || Number.isNaN(value)) {
      parts.push(unknown(`${slo.label}: no data over ${days} days (${slo.owner})`))
      continue
    }
    const ok = (slo.max === undefined || value <= slo.max) && (slo.min === undefined || value >= slo.min)
    const target = slo.max !== undefined ? `≤ ${shown(slo.max, slo.unit)}` : `≥ ${shown(slo.min!, slo.unit)}`
    parts.push(ok ? pass(`${slo.label} ${shown(value, slo.unit)}`) : fail(`${slo.label} ${shown(value, slo.unit)} (target ${target})`))
  }
  return allOf(parts)
}

/** G14: the newest database dump is under 26 h old and no running workspace lacks a snapshot of the last 7 h. */
export async function backupsFresh(ctx: GateContext): Promise<GateResult> {
  if (!ctx.metrics.available) return unknown(`metrics: ${ctx.metrics.missing}`)
  const parts: GateResult[] = []
  try {
    const dump = await ctx.metrics.query('time() - max(backup_last_success_timestamp{kind="dump"})', ctx.now)
    parts.push(dump === null ? unknown('no database dump metric yet (OPS-06 M2)') : dump <= 26 * 3600 ? pass(`last dump ${(dump / 3600).toFixed(1)} h ago`) : fail(`last dump ${(dump / 3600).toFixed(1)} h ago (at most 26)`))
    const overdue = await ctx.metrics.query('max(backup_volumes_overdue)', ctx.now)
    parts.push(overdue === null ? unknown('no volume snapshot metric (OPS-06)') : overdue === 0 ? pass('every running workspace has a snapshot of the last 7 h') : fail(`${overdue} running workspaces without a snapshot in 7 h`))
  } catch (err) {
    parts.push(unknown(`metrics: ${(err as Error).message}`))
  }
  return allOf(parts)
}

/** A stage's limit on organisations and people (OPS-10 step 6), from the status counts. */
export function stageCounts(ctx: GateContext, maxOrgs: number, maxUsers: number): GateResult {
  return withStatus(ctx, (s) =>
    s.externalOrgs <= maxOrgs && s.externalUsers <= maxUsers
      ? pass(`${s.externalOrgs} external organisations and ${s.externalUsers} people (limits ${maxOrgs} and ${maxUsers})`)
      : fail(`${s.externalOrgs} external organisations and ${s.externalUsers} people, over the limits ${maxOrgs} and ${maxUsers}`),
  )
}

