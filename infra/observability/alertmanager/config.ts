/**
 * The Alertmanager configuration with its receivers' addresses filled in (OPS-04 M2). `alertmanager.yaml` beside this
 * file is the routing; `renderAlertmanagerConfig` puts the two webhook addresses in: the Grafana IRM integrations'
 * (`NEXGILE_ALERTS_PAGE_WEBHOOK_URL`, `NEXGILE_ALERTS_TICKET_WEBHOOK_URL`, read by apply.ts from the deploy's
 * environment, never stored here) or the drill's local receiver. It refuses an address that is not http(s), and plain
 * http anywhere but a loopback address, so a production page never travels unencrypted.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const ALERTMANAGER_TEMPLATE = join(import.meta.dir, 'alertmanager.yaml')

export interface Receivers {
  pageUrl: string
  ticketUrl: string
}

/** Why `url` cannot be a receiver's address, or null when it can. */
export function receiverUrlProblem(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'not a URL'
  }
  if (parsed.protocol === 'https:') return null
  if (parsed.protocol !== 'http:') return `${parsed.protocol} is not http(s)`
  return ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) ? null : 'plain http is only for a loopback address'
}

/** The configuration Alertmanager loads, as YAML text. */
export function renderAlertmanagerConfig(receivers: Receivers, template = readFileSync(ALERTMANAGER_TEMPLATE, 'utf8')): string {
  for (const [name, url] of [['page', receivers.pageUrl], ['ticket', receivers.ticketUrl]] as const) {
    const problem = receiverUrlProblem(url)
    if (problem) throw new Error(`the ${name} receiver's address: ${problem}`)
  }
  // JSON strings are valid YAML scalars, so an address with any character stays one value; a function replacement
  // keeps a `$&` or `$1` in an address as it is
  return template
    .replace('__PAGE_WEBHOOK_URL__', () => JSON.stringify(receivers.pageUrl))
    .replace('__TICKET_WEBHOOK_URL__', () => JSON.stringify(receivers.ticketUrl))
}
