/**
 * The decision on a ZAP baseline scan of the web app (WEB-10 step 12).
 *
 * `zap-baseline.py` exits 2 when any alert is a warning, which is every alert by default
 * (https://www.zaproxy.org/docs/docker/baseline-scan), so the CI job lets it finish and this script
 * decides. It reads the traditional JSON report (`-J zap-report.json`): `site[].alerts[]`, where
 * `riskcode` is a string, "0" informational to "3" High
 * (https://zaproxy.org/docs/desktop/addons/report-generation/report-traditional-json). It fails when
 * an alert of Medium ("2") or High ("3") risk is not accepted in `zap-accepted.json`.
 *
 * An accepted entry names the rule (`pluginId`: a rule id such as `10055`, which covers every alert of
 * that rule, or one kind of alert of it such as `10055-6`, the report's `alertRef`, which is all an
 * entry should accept when the rule has several kinds), the addresses it covers (`url`, where `*` stands
 * for any run of characters and the rest is literal), why it is accepted (`reason`) and until when
 * (`expires`, a date at most 90 days ahead). It covers an alert when the rule matches and every
 * address the alert names matches. An entry without a reason, past its date or more than 90 days
 * ahead fails the check too, so an exception is looked at again at least every 90 days.
 *
 *   bun apps/web/security/check-zap.ts <zap-report.json> [--accepted apps/web/security/zap-accepted.json]
 *
 * It prints every alert with its risk and the decision, appends the same to `GITHUB_STEP_SUMMARY`
 * when set, and exits 0 (passed), 1 (an alert or an accepted entry failed) or 2 (a usage error or a
 * file that is not a report).
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The longest an accepted alert may stay accepted. */
export const MAX_ACCEPT_DAYS = 90

const DAY_MS = 24 * 60 * 60 * 1000

export const RISK_NAMES = ['Informational', 'Low', 'Medium', 'High'] as const

/** An alert as this check reads it. */
export interface ZapAlert {
  pluginId: string
  /** The kind of alert within the rule (`10055-6`); the rule id when it has one kind. */
  alertRef: string
  name: string
  /** 0 informational … 3 High. */
  risk: number
  /** The addresses its instances name. */
  urls: string[]
}

export interface AcceptedAlert {
  pluginId: string
  url: string
  reason: string
  /** `YYYY-MM-DD`. */
  expires: string
}

export interface ZapDecision {
  alerts: Array<ZapAlert & { acceptedBy?: AcceptedAlert }>
  /** Medium and High alerts no entry covers. */
  failing: ZapAlert[]
  /** Entries that cannot be used, with why. */
  badEntries: Array<{ entry: AcceptedAlert; problem: string }>
  passed: boolean
}

export class ZapReportError extends Error {}

/** The alerts of a traditional JSON report (`site[].alerts[]`). */
export function readZapAlerts(report: unknown): ZapAlert[] {
  if (!report || typeof report !== 'object' || !Array.isArray((report as { site?: unknown }).site)) {
    throw new ZapReportError('Not a ZAP traditional JSON report: it has no site list')
  }
  const alerts: ZapAlert[] = []
  for (const site of (report as { site: unknown[] }).site) {
    const list = (site as { alerts?: unknown } | null)?.alerts
    if (list === undefined) continue
    if (!Array.isArray(list)) throw new ZapReportError('Not a ZAP traditional JSON report: a site\'s alerts is not a list')
    for (const raw of list as Array<Record<string, unknown>>) {
      const risk = Number(raw.riskcode)
      if (!Number.isInteger(risk) || risk < 0 || risk > 3) throw new ZapReportError(`An alert has the risk code ${JSON.stringify(raw.riskcode)}`)
      const instances = Array.isArray(raw.instances) ? (raw.instances as Array<{ uri?: unknown }>) : []
      const pluginId = String(raw.pluginid ?? String(raw.alertRef ?? '').split('-')[0])
      alerts.push({
        pluginId,
        alertRef: String(raw.alertRef ?? pluginId),
        name: String(raw.name ?? raw.alert ?? ''),
        risk,
        urls: [...new Set(instances.map(instance => (typeof instance?.uri === 'string' ? instance.uri : '')).filter(Boolean))],
      })
    }
  }
  return alerts
}

/** `*` is any run of characters, the rest literal, the whole address must match. */
export function urlPatternMatches(pattern: string, url: string): boolean {
  const source = pattern.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${source}$`).test(url)
}

/** Why an accepted entry cannot be used, or null. */
export function acceptedEntryProblem(entry: AcceptedAlert, now: Date): string | null {
  if (!entry || typeof entry !== 'object') return 'it is not an object'
  if (typeof entry.pluginId !== 'string' || !/^\d+(?:-\d+)?$/.test(entry.pluginId)) return 'pluginId is not a ZAP rule id'
  if (typeof entry.url !== 'string' || !entry.url.trim()) return 'url is empty'
  if (typeof entry.reason !== 'string' || entry.reason.trim().length < 10) return 'it gives no reason'
  if (typeof entry.expires !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.expires)) return 'expires is not a YYYY-MM-DD date'
  const expires = Date.parse(`${entry.expires}T23:59:59Z`)
  if (Number.isNaN(expires)) return 'expires is not a date'
  if (expires < now.getTime()) return `it expired on ${entry.expires}`
  if (expires - now.getTime() > (MAX_ACCEPT_DAYS + 1) * DAY_MS) return `it runs past ${MAX_ACCEPT_DAYS} days from today`
  return null
}

/** Whether an entry's rule names this alert: the whole rule (`10055`) or this kind of it (`10055-6`). */
function ruleMatches(entry: AcceptedAlert, alert: ZapAlert): boolean {
  return entry.pluginId.includes('-') ? entry.pluginId === alert.alertRef : entry.pluginId === alert.pluginId
}

/** The decision on these alerts with these accepted entries. */
export function decide(alerts: ZapAlert[], accepted: AcceptedAlert[], now: Date = new Date()): ZapDecision {
  const badEntries: ZapDecision['badEntries'] = []
  const usable: AcceptedAlert[] = []
  for (const entry of accepted) {
    const problem = acceptedEntryProblem(entry, now)
    if (problem) badEntries.push({ entry, problem })
    else usable.push(entry)
  }
  const decided: ZapDecision['alerts'] = alerts.map(alert => {
    const acceptedBy = usable.find(entry => ruleMatches(entry, alert) && alert.urls.every(url => urlPatternMatches(entry.url, url)))
    return acceptedBy ? { ...alert, acceptedBy } : { ...alert }
  })
  const failing = decided.filter(alert => alert.risk >= 2 && !alert.acceptedBy).map(({ acceptedBy: _, ...alert }) => alert)
  return { alerts: decided, failing, badEntries, passed: failing.length === 0 && badEntries.length === 0 }
}

/** The decision as Markdown. */
export function formatDecision(decision: ZapDecision): string {
  const lines = [`## ZAP baseline: ${decision.passed ? 'passed' : 'failed'}`, '']
  if (decision.alerts.length === 0) lines.push('No alerts.')
  else {
    lines.push('| Risk | Rule | Alert | Addresses | Decision |', '| --- | --- | --- | --- | --- |')
    for (const alert of [...decision.alerts].sort((a, b) => b.risk - a.risk || a.alertRef.localeCompare(b.alertRef))) {
      const verdict = alert.acceptedBy
        ? `accepted until ${alert.acceptedBy.expires}: ${alert.acceptedBy.reason}`
        : alert.risk >= 2 ? '**fails the check**' : 'reported'
      lines.push(`| ${RISK_NAMES[alert.risk]} | ${alert.alertRef} | ${alert.name.replace(/\|/g, '\\|')} | ${alert.urls.length} | ${verdict.replace(/\|/g, '\\|')} |`)
    }
  }
  for (const { entry, problem } of decision.badEntries) {
    lines.push('', `Accepted entry for rule ${String(entry?.pluginId)} (${String(entry?.url)}) cannot be used: ${problem}.`)
  }
  return lines.join('\n')
}

function main(argv: string[]): number {
  const args = [...argv]
  let acceptedPath = join(dirname(fileURLToPath(import.meta.url)), 'zap-accepted.json')
  const at = args.indexOf('--accepted')
  if (at >= 0) {
    acceptedPath = args[at + 1] ?? ''
    args.splice(at, 2)
  }
  const [reportPath] = args
  if (!reportPath || !acceptedPath || args.length !== 1) {
    console.error('Usage: bun apps/web/security/check-zap.ts <zap-report.json> [--accepted <zap-accepted.json>]')
    return 2
  }
  let alerts: ZapAlert[]
  let accepted: AcceptedAlert[]
  try {
    alerts = readZapAlerts(JSON.parse(readFileSync(reportPath, 'utf8')))
    const list = JSON.parse(readFileSync(acceptedPath, 'utf8')) as { accepted?: unknown }
    if (!Array.isArray(list.accepted)) throw new ZapReportError(`${acceptedPath} has no "accepted" list`)
    accepted = list.accepted as AcceptedAlert[]
  } catch (error) {
    console.error(`check-zap: ${error instanceof Error ? error.message : String(error)}`)
    return 2
  }
  const decision = decide(alerts, accepted)
  const summary = formatDecision(decision)
  console.log(summary)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`)
  return decision.passed ? 0 : 1
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
