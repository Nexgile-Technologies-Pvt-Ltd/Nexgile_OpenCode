/**
 * What the status page updater changes (OPS-04 step 9), as pure functions: updater.js runs them in Synthetic
 * Monitoring with what it read, and the Bun tests run them with fixtures. Plain JavaScript for both.
 *
 * Rules:
 * - A component is wanted "degraded_performance" while an alert of its list (components.js) fires, and "operational"
 *   when none does. Only alerts Alertmanager has processed count, and never a silenced or inhibited one: a silence is
 *   a person's decision. An alert held for business hours (`mutedBy`) still counts, as customers feel it either way.
 * - Only a component that is "operational" or "degraded_performance" is changed. Partial or major outage and
 *   maintenance are set by people, and the updater leaves them.
 * - A component named by an unresolved incident or an active maintenance is left to the people running it.
 * - A component with no alert in components.js is left to people (it must still be on the page).
 * - A component of components.js that the page does not have is a problem (run `apply.ts statuspage`), never created
 *   here: the updater only changes statuses.
 */

/** The statuses the updater sets; the page's other statuses are people's. */
export const AUTOMATED = ['operational', 'degraded_performance']

/**
 * @typedef {{ labels: Record<string, string>, status?: { state?: string, silencedBy?: string[], inhibitedBy?: string[] } }} AmAlert
 * @typedef {{ id: string, name: string, status: string, group?: boolean }} PageComponent
 * @typedef {{ components?: Array<{ id: string }> }} PageIncident
 * @typedef {import('./components.js').StatusComponent} StatusComponent
 * @typedef {import('./components.js').AlertRule} AlertRule
 */

/** @param {AmAlert} alert */
export function counts(alert) {
  const s = alert.status || {}
  if (s.state === 'unprocessed') return false
  return (s.silencedBy || []).length === 0 && (s.inhibitedBy || []).length === 0
}

/** @param {AmAlert} alert @param {AlertRule} rule */
export function matches(alert, rule) {
  const labels = alert.labels || {}
  if (labels.alertname !== rule.alertname) return false
  return Object.entries(rule.labels || {}).every(([k, v]) => labels[k] === v)
}

/**
 * The alerts behind each component's wanted status.
 * @param {StatusComponent[]} components
 * @param {AmAlert[]} alerts
 * @returns {Map<string, string[]>} component name to the names of its firing alerts (empty: operational)
 */
export function firingByComponent(components, alerts) {
  const live = alerts.filter(counts)
  const out = new Map()
  for (const c of components) {
    const names = [...new Set(live.filter((a) => c.alerts.some((r) => matches(a, r))).map((a) => a.labels.alertname))].sort()
    out.set(c.name, names)
  }
  return out
}

/**
 * The changes to make.
 * @param {{ components: StatusComponent[], alerts: AmAlert[], page: PageComponent[], held: PageIncident[] }} input
 * @returns {{ updates: Array<{ id: string, name: string, from: string, to: string, because: string[] }>, left: Array<{ name: string, status: string, why: string }>, missing: string[] }}
 */
export function plan({ components, alerts, page, held }) {
  const firing = firingByComponent(components, alerts)
  const heldIds = new Set(held.flatMap((i) => (i.components || []).map((c) => c.id)))
  const updates = []
  const left = []
  const missing = []
  for (const c of components) {
    const onPage = page.filter((p) => !p.group && p.name === c.name)
    if (onPage.length !== 1) {
      missing.push(c.name)
      continue
    }
    if (c.alerts.length === 0) continue
    const current = onPage[0]
    const because = firing.get(c.name) || []
    const to = because.length > 0 ? 'degraded_performance' : 'operational'
    if (current.status === to) continue
    if (!AUTOMATED.includes(current.status)) {
      left.push({ name: c.name, status: current.status, why: 'set by a person' })
      continue
    }
    if (heldIds.has(current.id)) {
      left.push({ name: c.name, status: current.status, why: 'named by an open incident or maintenance' })
      continue
    }
    updates.push({ id: current.id, name: c.name, from: current.status, to, because })
  }
  return { updates, left, missing }
}
