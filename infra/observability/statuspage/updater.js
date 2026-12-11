/**
 * The status page updater (OPS-04 step 9, D10: "components turn degraded from the synthetic checks' alerts through
 * Statuspage's component API, using a token from the secret store"). It runs as the Synthetic Monitoring check
 * `nexgile-statuspage` of production, every 60 s from each location of synthetics/checks.ts, so it runs outside the
 * hosting provider like the page itself: an outage of the platform does not stop it.
 *
 * Each run reads the alerts of production's Alertmanager, the page's components and its open incidents and
 * maintenances, and sets each component's status as plan.js says. Runs from several locations at once are harmless:
 * every change is the same `PATCH` of a status.
 *
 * apply.ts bundles it with plan.js and components.js into one script (bundle.ts) and writes in the settings below
 * (`__NEXGILE_STATUSPAGE__`); the two tokens are the secrets `nexgile-statuspage-token` (a Statuspage API key) and
 * `nexgile-alerts-read-token` (a Grafana Cloud access policy token with alerts:read) of Synthetic Monitoring's secret
 * store (#580 D). A failed read changes nothing and fails the run (`StatusPageUpdaterFailing`, a ticket).
 */
import http from 'k6/http'
import secrets from 'k6/secrets'
import { check, fail } from 'k6'
import encoding from 'k6/encoding'
import { COMPONENTS } from './components.js'
import { plan } from './plan.js'

/**
 * Written in by bundle.ts: the Statuspage API (`https://api.statuspage.io/v1`), the page id, Alertmanager's v2 alerts
 * URL and its basic-auth user (empty: none, as the local stand-in).
 * @type {{ api: string, pageId: string, alertsUrl: string, alertsUser: string }}
 */
const SETTINGS = __NEXGILE_STATUSPAGE__

export const options = { iterations: 1, thresholds: { checks: ['rate==1'] } }

export default async function () {
  try {
    await run()
  } catch (err) {
    check(null, { 'the updater ran without an error': () => false })
    throw err
  }
}

async function run() {
  const statuspageToken = await secrets.get('nexgile-statuspage-token')
  const alertsToken = SETTINGS.alertsUser ? await secrets.get('nexgile-alerts-read-token') : ''
  const json = (res, what) => {
    try {
      return JSON.parse(String(res.body))
    } catch (_) {
      fail(`${what}: the answer is not JSON`)
    }
  }

  // Alertmanager first: when it cannot be read, nothing on the page changes
  const amHeaders = { accept: 'application/json' }
  if (SETTINGS.alertsUser) amHeaders.authorization = `Basic ${encoding.b64encode(`${SETTINGS.alertsUser}:${alertsToken}`)}`
  const am = http.get(SETTINGS.alertsUrl, { headers: amHeaders, tags: { name: 'alertmanager alerts' }, timeout: '15s' })
  if (!check(am, { 'Alertmanager answered': (r) => r.status === 200 })) fail(`Alertmanager answered ${am.status}`)
  const alerts = json(am, 'Alertmanager')
  if (!Array.isArray(alerts)) fail('Alertmanager: the answer is not a list of alerts')

  const page = `${SETTINGS.api}/pages/${SETTINGS.pageId}`
  const headers = { authorization: `OAuth ${statuspageToken}`, accept: 'application/json' }
  const get = (path, name) => {
    const res = http.get(`${page}${path}`, { headers, tags: { name }, timeout: '15s' })
    if (res.status !== 200) fail(`Statuspage ${name} answered ${res.status}`)
    return json(res, `Statuspage ${name}`)
  }
  const components = get('/components', 'components')
  const unresolved = get('/incidents/unresolved', 'unresolved incidents')
  const maintenance = get('/incidents/active_maintenance', 'active maintenance')
  check(components, { 'the page answered': (c) => Array.isArray(c) })

  const result = plan({ components: COMPONENTS, alerts, page: components, held: [...unresolved, ...maintenance] })
  for (const l of result.left) console.log(`left ${l.name} ${l.status}: ${l.why}`)
  let accepted = 0
  for (const u of result.updates) {
    const res = http.patch(`${page}/components/${u.id}`, JSON.stringify({ component: { status: u.to } }), {
      headers: { ...headers, 'content-type': 'application/json' },
      tags: { name: 'component status' },
      timeout: '15s',
    })
    if (res.status === 200) {
      accepted++
      console.log(`${u.name}: ${u.from} -> ${u.to}${u.because.length ? ` (${u.because.join(', ')})` : ''}`)
    } else console.error(`${u.name}: Statuspage answered ${res.status} to ${u.to}`)
  }
  check(result, {
    'every component is on the page': (r) => r.missing.length === 0,
    'every change was accepted': () => accepted === result.updates.length,
  })
  if (result.missing.length > 0) fail(`the page has no component ${result.missing.join(', ')} (run apply.ts statuspage)`)
  if (accepted !== result.updates.length) fail(`${result.updates.length - accepted} of ${result.updates.length} changes refused`)
}
