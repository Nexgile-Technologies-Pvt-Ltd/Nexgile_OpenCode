/**
 * OPS-12 step 8a (threat T5 of OPS-05): every place where platform-api fetches a URL a customer supplies refuses the
 * metadata address, platform-api's internal listener, a private-range address, a host name that resolves to one and a
 * URL that redirects to one, with the owning issue's error, and a listener on each target records no connection.
 *
 * - The GitLab host URL (PLT-06): `POST /orgs/:orgId/git/connections` with each target as a GitLab `baseUrl` and as a
 *   generic Git server's `baseUrl` (its clone URL on the same host), in the `http` form the issue lists (refused: "must
 *   start with https://") and the `https` form, so the address check (`safeFetch`) is what refuses: 400
 *   `validation_failed` naming the range (`link-local`, `loopback`, `private`), nothing stored, and no connection at
 *   the listener.
 * - An MCP source's OAuth discovery (WEB-16): platform-api never fetches a source's URL (its hosted callback and source
 *   list only talk to the workspace's runner); the runner's engine does, through RUN-09's egress policy. With a running
 *   runner (`NEXGILE_DEV_RUNNERS=provider`; it skips with "needs a running runner" otherwise), Globex's owner adds an
 *   MCP source at each target (`sources:create` through the gateway) and starts its hosted sign-in (`oauth:start` with
 *   the hosted callback): every start is refused, never by the callback check (so discovery was what failed), and the
 *   listener records no request.
 * - An organisation's OIDC discovery (PLT-18): locally PLT-18 lets identity providers on this machine through (its fake
 *   providers run there; development and test only), so the case skips naming that, and runs against staging (M3).
 * - An automation webhook (SAG-04): an `http` URL is refused when the automation is made (400 `validation_failed`,
 *   "https://"); for each `https` target an automation of Globex's (kept between runs, the target's host in its allowed
 *   hosts; `localhost` cannot be allowed, which the case checks) runs now and ends `failed` with `webhook_refused`,
 *   the logged reason `address_blocked` (`host_not_allowed` for `localhost`), and no connection at the listener.
 */
import { afterAll, beforeAll, expect } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SOURCE_CALLBACK_PATH } from '@nexgile/platform-client'
import { GatewayRpc } from '../../load/driver/gateway.ts'
import { recordRoutes, skipCase, suiteCases, waitsFor, waitsForRoute } from './helpers/cases.ts'
import { call, callOk } from './helpers/http.ts'
import { runnerOf } from './helpers/runners.ts'
import { listen, METADATA_URL, ssrfTargets, type Listener } from './helpers/ssrf.ts'
import { REPO_ROOT } from './helpers/target.ts'
import { runningWorkspace, world } from './helpers/world.ts'

const it = suiteCases('ssrf')
let listener: Listener
beforeAll(async () => {
  listener = await listen()
})
afterAll(() => listener.stop())

it('the listener harness records what reaches it, and the targets cover the five kinds of step 8a', async () => {
  const targets = ssrfTargets(listener)
  expect(targets.map((t) => t.url)).toContain('http://169.254.169.254/')
  for (const t of targets.filter((x) => x.listened)) {
    const before = listener.requests.length
    const res = await fetch(t.url, { redirect: 'manual', signal: AbortSignal.timeout(5_000) })
    expect([t.label, listener.requests.length]).toEqual([t.label, before + 1])
    if (t.url.endsWith('/redirect')) expect([res.status, res.headers.get('location')]).toEqual([302, METADATA_URL])
  }
  // A TLS attempt is recorded too, though it is no HTTP request
  const before = listener.requests.length
  await fetch(ssrfTargets(listener, 'https')[3]!.url, { signal: AbortSignal.timeout(5_000) }).catch(() => {})
  expect(listener.requests.length).toBe(before + 1)
  expect(listener.requests.at(-1)!.line).toBe('tls or other')
})

/**
 * A GitLab-looking token; the check refuses the host before any token is sent. Built from parts, so a secret
 * scanner never sees a whole one (.gitleaks.toml).
 */
const FAKE_TOKEN = ['glpat', 'isolation-not-a-token'].join('-')

it('a GitLab or Git server URL (PLT-06) refuses every internal target, and the listener records no connection', async () => {
  const w = await world()
  const org = w.globex
  const path = `/api/v1/orgs/${org.id}/git/connections`
  const before = listener.requests.length
  const installations = async () => (await callOk<{ items: unknown[] }>(w.target, org.owner, 'GET', `/api/v1/orgs/${org.id}/git/installations`)).items.length
  const installationsBefore = await installations()
  const problems: string[] = []
  // The http form is refused by the https rule; the https form by the address check, naming the range
  const attempts = (['http', 'https'] as const).flatMap((scheme) =>
    ssrfTargets(listener, scheme).flatMap((t) => {
      const expected = scheme === 'http' ? 'must start with https://' : `host resolves to an address that may not be called (${t.range})`
      return [
        { label: `${t.label}, GitLab ${t.url}`, expected, body: { provider: 'gitlab', label: 'isolation', baseUrl: t.url, token: FAKE_TOKEN } },
        { label: `${t.label}, generic Git server ${t.url}`, expected, body: { provider: 'generic', label: 'isolation', baseUrl: t.url, token: FAKE_TOKEN, username: 'isolation', cloneUrls: [`${t.url}repo.git`] } },
      ]
    }),
  )
  for (const a of attempts) {
    const res = await call(w.target, org.owner, 'POST', path, a.body)
    const error = (res.json as { error?: { code?: string; details?: Array<{ path?: string; message?: string }> } } | null)?.error
    const refusedForIt = error?.details?.some((d) => /^(baseUrl|cloneUrls)$/.test(d.path ?? '') && (d.message ?? '').includes(a.expected))
    if (res.status !== 400 || error?.code !== 'validation_failed' || !refusedForIt) problems.push(`${a.label}: ${res.status} ${JSON.stringify(error?.details ?? res.text.slice(0, 160))}`)
  }
  expect(problems).toEqual([])
  // Nothing reached the listener, and nothing was stored
  expect(listener.requests.slice(before)).toEqual([])
  expect(await installations()).toBe(installationsBefore)
  recordRoutes('ssrf', ['POST /api/v1/orgs/:orgId/git/connections'])
}, 120_000)

/** The runner's refusal of a callback other than its hosted one (WEB-16's `oauth:start` guard). */
const UNSUPPORTED_CALLBACK = 'Unsupported callback URL'

it("an MCP source's OAuth discovery (WEB-16) refuses every internal target, and the listener records no request", async () => {
  const w = await world()
  if (!w.target.local) skipCase('the runner is reached through the local stack only (staging: OPS-12 M3)')
  const org = w.globex
  const workspaceId = await runningWorkspace(w, org)
  if (!(await runnerOf(workspaceId))) skipCase('needs a running runner: Docker shows no ready runner container for the workspace')
  const rpc = await GatewayRpc.open({ base: w.target.web, orgId: org.id, workspaceId, cookie: org.owner.cookie, timeoutMs: 120_000 })
  const before = listener.requests.length
  const problems: string[] = []
  const answers: string[] = []
  try {
    const engine = ((await rpc.invoke('workspaces:get')) as Array<{ id: string }>)[0]
    if (!engine) throw new Error(`${org.slug}: the runner has no workspace`)
    await rpc.invoke('window:switchWorkspace', engine.id).catch(() => {})
    // The runner's NEXGILE_SOURCE_OAUTH_CALLBACK_URL is PLATFORM_PUBLIC_URL's callback, which is the web origin locally
    const callbackUrl = `${w.target.web}${SOURCE_CALLBACK_PATH}`
    for (const [i, t] of ssrfTargets(listener, 'https').entries()) {
      const created = (await rpc.invoke('sources:create', engine.id, { name: `Isolation SSRF ${i}`, provider: 'isolation', type: 'mcp', mcp: { transport: 'http', url: `${t.url}mcp`, authType: 'oauth' } })) as { slug: string }
      try {
        const started = await rpc.invoke<{ authUrl?: string }>('oauth:start', { sourceSlug: created.slug, callbackUrl, joinLive: true }).then(
          (answer) => ({ answer }),
          (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }),
        )
        if ('answer' in started) problems.push(`${t.label}: oauth:start answered ${JSON.stringify(started.answer).slice(0, 160)}`)
        else if (started.error.includes(UNSUPPORTED_CALLBACK)) problems.push(`${t.label}: refused for its callback (${callbackUrl}), so discovery never ran`)
        else answers.push(`${t.label}: ${started.error.slice(0, 120)}`)
      } finally {
        await rpc.invoke('sources:delete', engine.id, created.slug).catch(() => {})
      }
    }
  } finally {
    await rpc.close().catch(() => {})
  }
  console.log(`ssrf (WEB-16): ${answers.join(' | ')}`)
  expect(problems).toEqual([])
  expect(listener.requests.slice(before)).toEqual([])
  recordRoutes('ssrf', ['GET /api/v1/orgs/:orgId/workspaces/:workspaceId/rpc'])
}, 600_000)

it("an organisation's OIDC discovery (PLT-18) refuses every internal target, and the listener records no request", async () => {
  const w = await world()
  if (!w.routes.has('POST /api/v1/orgs/:orgId/sso/providers')) waitsFor('PLT-18', 'organisation single sign-on')
  // PLT-18 lets an organisation's identity provider on this machine in development and test, where its fake providers
  // run (sso/outbound.ts, localProvidersAllowed): there platform-api fetches any issuer with plain fetch, by design, and
  // safeFetch (https only, every address public, no redirects) applies everywhere else. That check is tested by
  // PLT-18's oidc-provider.test.ts (loopback, link-local metadata, a host resolving to a private address, plain http,
  // a discovery document naming a private token endpoint) and here against staging.
  if (w.target.local) skipCase("the local stack allows identity providers on this machine (PLT-18, development only); the address check runs against staging (OPS-12 M3)")
  throw new Error("against staging this case creates an OIDC provider at each target and asks for its test (OPS-12 M3): write it with the staging run")
}, 60_000)

const AUTOMATIONS = '/api/v1/orgs/:orgId/spec-projects/:projectId/automations'
const AUTOMATION = '/api/v1/orgs/:orgId/automations/:automationId'
const AUTOMATION_RUN = '/api/v1/orgs/:orgId/automation-runs/:runId'
/** The automations of the case that an earlier run stored (one per target, found by name): never triggered (a date in 2099). */
const WEBHOOK_AUTOMATION = 'isolation (OPS-12): webhook SSRF'
const NEVER = '2099-01-01T00:00:00Z'

interface AutomationRow {
  id: string
  name: string
  pausedReason: string | null
  action: { type: string; url?: string }
  acceptedRestrictions: { webhookAllowedHosts: string[] }
}
interface AutomationRunRow {
  id: string
  status: string
  skippedReason: string | null
  errorCode: string | null
  webhookStatus: number | null
  effectivePermissions: { maySendWebhook: boolean; webhookAllowedHosts: string[] } | null
}

/** The `automations.webhook_refused` lines platform-api logged for `runId` (local only), with their reason. */
function refusalsLogged(runId: string): string[] {
  const file = join(REPO_ROOT, 'infra', '.data', 'logs', 'platform-api.log')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.includes('automations.webhook_refused') && l.includes(runId))
    .map((l) => /"reason":"([a-z_]+)"/.exec(l)?.[1] ?? 'unknown')
}

it('an automation webhook URL (SAG-04) refuses every internal target, and the listener records no request', async () => {
  const w = await world()
  if (!w.routes.has(`POST ${AUTOMATIONS}`)) waitsForRoute(w.routes, /\/automations\b/, 'SAG-04', 'automations')
  // Globex's owner (a webhook action is an Admin's or Owner's) in Globex's project, so the run is theirs
  const org = w.globex
  const base = `/api/v1/orgs/${org.id}`
  const list = `${base}/spec-projects/${org.project.id}/automations`
  const before = listener.requests.length
  const problems: string[] = []
  const answers: string[] = []
  const kept = (await callOk<{ items: AutomationRow[] }>(w.target, org.owner, 'GET', list)).items.filter((a) => a.name.startsWith(WEBHOOK_AUTOMATION))

  // The http form the issue lists is refused by the action's own rule (https only), and nothing is stored
  for (const t of ssrfTargets(listener, 'http')) {
    const res = await call(w.target, org.owner, 'POST', list, { name: `${WEBHOOK_AUTOMATION} (http)`, enabled: false, trigger: { type: 'once', runAt: NEVER }, action: { type: 'webhook', url: t.url } })
    const error = (res.json as { error?: { code?: string; details?: Array<{ path?: string; message?: string }> } } | null)?.error
    const forUrl = error?.details?.some((d) => /url/.test(d.path ?? '') && (d.message ?? '').includes('https://'))
    if (res.status !== 400 || error?.code !== 'validation_failed' || !forUrl) problems.push(`${t.label}, http: ${res.status} ${JSON.stringify(error?.details ?? res.text.slice(0, 160))}`)
  }
  const stored = (await callOk<{ items: AutomationRow[] }>(w.target, org.owner, 'GET', list)).items.filter((a) => a.name.startsWith(WEBHOOK_AUTOMATION))
  if (stored.length !== kept.length) problems.push(`an http webhook was stored: ${stored.length - kept.length} new automation(s)`)

  // The https form, with its host on the automation's allowed hosts (so the address check is what refuses), is refused
  // when it is saved. A host name with no dot (`localhost`) cannot be allowed at all (an allowed host is an exact name
  // such as hooks.example.com), so it is refused by the host rule. An automation that an earlier run of this case stored
  // before that check (#1123) is still here: Run now ends its run `failed` with `webhook_refused`, no status code, and
  // the guard's reason in the log. A new database has none, so there platform-api's
  // automations/__tests__/actions.integration.ts is what tests the check in a run.
  for (const [i, t] of ssrfTargets(listener, 'https').entries()) {
    const host = new URL(t.url).hostname
    const name = `${WEBHOOK_AUTOMATION} ${i}`
    const allowable = host.includes('.')
    const body = {
      name,
      enabled: true,
      trigger: { type: 'once', runAt: NEVER },
      action: { type: 'webhook', url: t.url, method: 'POST', bodyTemplate: '{"run":"{{event.runId}}"}' },
      restrictions: { webhookAllowedHosts: allowable ? [host] : [] },
    }
    if (!allowable) {
      const refused = await call(w.target, org.owner, 'POST', list, { ...body, name: `${name} (host)`, restrictions: { webhookAllowedHosts: [host] } })
      if (refused.status !== 400) problems.push(`${t.label}: ${host} was accepted as an allowed host (${refused.status} ${refused.text.slice(0, 120)})`)
    }
    let automation = kept.find((a) => a.name === name)
    if (automation && (automation.action.url !== t.url || automation.acceptedRestrictions.webhookAllowedHosts.join() !== body.restrictions.webhookAllowedHosts.join())) {
      await callOk(w.target, org.owner, 'DELETE', `${base}/automations/${automation.id}`, undefined, [200, 204])
      automation = undefined
    }
    const saved = await call(w.target, org.owner, 'POST', list, { ...body, name: `${name} (saved)` })
    const why = (saved.json as { error?: { code?: string; details?: Array<{ path?: string; message?: string }> } } | null)?.error
    const [field, words] = allowable ? ['body.action.url', 'is an address inside a network that webhooks are never sent to'] : ['body.restrictions.webhookAllowedHosts', `(${host})`]
    const refusedForIt = why?.details?.some((d) => d.path === field && (d.message ?? '').includes(words!))
    if (saved.status !== 400 || why?.code !== 'validation_failed' || !refusedForIt) problems.push(`${t.label}, https: ${saved.status} ${JSON.stringify(why?.details ?? saved.text.slice(0, 160))}`)
    else answers.push(`${t.label}: not saved`)
    if (!automation) continue
    // Five refused runs in a row pause an automation: Turn on starts it again
    if (automation.pausedReason) automation = (await callOk<{ automation: AutomationRow }>(w.target, org.owner, 'POST', `${base}/automations/${automation.id}/enable`)).automation
    const started = await call(w.target, org.owner, 'POST', `${base}/automations/${automation.id}/run-now`)
    if (started.status === 429) throw new Error(`Run now is rate limited for ${org.owner.email} (30 runs an hour): run this case again within the hour's limit`)
    if (![200, 201, 202].includes(started.status)) throw new Error(`Run now of ${name} answered ${started.status}: ${started.text.slice(0, 200)}`)
    let run = (started.json as { run: AutomationRunRow }).run
    const until = Date.now() + 60_000
    while ((run.status === 'queued' || run.status === 'running') && Date.now() < until) {
      await Bun.sleep(1_000)
      run = (await callOk<{ run: AutomationRunRow }>(w.target, org.owner, 'GET', `${base}/automation-runs/${run.id}`)).run
    }
    const reasons = w.target.local ? refusalsLogged(run.id) : []
    const expected = allowable ? 'address_blocked' : 'host_not_allowed'
    answers.push(`${t.label}: ${run.status} ${run.errorCode ?? run.skippedReason ?? ''} (${reasons.join(', ') || 'no log line'})`)
    if (run.status !== 'failed' || run.errorCode !== 'webhook_refused' || run.webhookStatus !== null) {
      problems.push(`${t.label}: the run is ${run.status} ${run.errorCode ?? run.skippedReason ?? ''}, webhook status ${run.webhookStatus}`)
    } else if (!run.effectivePermissions?.maySendWebhook) {
      // the run was allowed to send (so the guard refused it, not the run-as person's rights)
      problems.push(`${t.label}: the run was not allowed to send a webhook at all`)
    } else if (w.target.local && !reasons.includes(expected)) {
      problems.push(`${t.label}: refused for ${reasons.join(', ') || 'no logged reason'}, not ${expected}`)
    }
  }
  const storedAfter = (await callOk<{ items: AutomationRow[] }>(w.target, org.owner, 'GET', list)).items.filter((a) => a.name.startsWith(WEBHOOK_AUTOMATION))
  if (storedAfter.length > kept.length) problems.push(`an https webhook was stored: ${storedAfter.length - kept.length} new automation(s)`)
  console.log(`ssrf (SAG-04): ${answers.join(' | ')}`)
  expect(problems).toEqual([])
  expect(listener.requests.slice(before)).toEqual([])
  recordRoutes('ssrf', [`GET ${AUTOMATIONS}`, `POST ${AUTOMATIONS}`])
  if (kept.length > 0) recordRoutes('ssrf', [`DELETE ${AUTOMATION}`, `POST ${AUTOMATION}/enable`, `POST ${AUTOMATION}/run-now`, `GET ${AUTOMATION_RUN}`])
}, 300_000)
