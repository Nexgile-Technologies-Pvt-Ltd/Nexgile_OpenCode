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
 * - Still waiting (each skips while no route of its feature is in the route table, and fails once one is, so it gets
 *   written): automation webhooks SAG-04, an MCP source's OAuth discovery WEB-16, an organisation's OIDC discovery
 *   PLT-18.
 */
import { afterAll, beforeAll, expect } from 'bun:test'
import { recordRoutes, suiteCases, waitsForRoute } from './helpers/cases.ts'
import { call } from './helpers/http.ts'
import { listen, METADATA_URL, ssrfTargets, type Listener } from './helpers/ssrf.ts'
import { listAll, world } from './helpers/world.ts'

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

/** A GitLab-looking token; the check refuses the host before any token is sent. */
const FAKE_TOKEN = 'glpat-isolation-not-a-token'

it('a GitLab or Git server URL (PLT-06) refuses every internal target, and the listener records no connection', async () => {
  const w = await world()
  const org = w.globex
  const path = `/api/v1/orgs/${org.id}/git/connections`
  const before = listener.requests.length
  const installationsBefore = (await listAll<{ id: string }>(w.target, org.owner, `/api/v1/orgs/${org.id}/git/installations`)).length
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
  expect((await listAll<{ id: string }>(w.target, org.owner, `/api/v1/orgs/${org.id}/git/installations`)).length).toBe(installationsBefore)
  recordRoutes('ssrf', ['POST /api/v1/orgs/:orgId/git/connections'])
}, 120_000)

const FEATURES: Array<[string, RegExp, string, string]> = [
  ['an automation webhook URL', /\/automations\b/, 'SAG-04', 'automations'],
  ["an MCP source's OAuth discovery", /\/workspaces\/:workspaceId\/sources\b|\/oauth\/source-callback\b/, 'WEB-16', 'sources in the cloud'],
  ["an organisation's OIDC discovery", /\/auth\/sso\//, 'PLT-18', 'organisation single sign-on'],
]

for (const [what, pattern, id, feature] of FEATURES) {
  it(`${what} refuses every internal target, and the listener records no request`, async () => {
    const w = await world()
    waitsForRoute(w.routes, pattern, id, feature)
  })
}
