/**
 * OPS-12 step 8a (threat T5 of OPS-05): every place where platform-api fetches a URL a customer supplies refuses the
 * metadata address, platform-api's internal listener, a private-range address, a host name that resolves to one and a
 * URL that redirects to one, with the owning issue's error, and a listener on each target records no request.
 *
 * None of those features exists yet: each case skips while no route of its feature is in the route table and fails
 * once one is (so it gets written): the GitLab host URL PLT-06, automation webhooks SAG-04, an MCP source's OAuth
 * discovery WEB-16 and an organisation's OIDC discovery PLT-18. The listener harness they will use is checked here.
 */
import { afterAll, expect } from 'bun:test'
import { suiteCases, waitsForRoute } from './helpers/cases.ts'
import { listen, METADATA_URL, ssrfTargets } from './helpers/ssrf.ts'
import { world } from './helpers/world.ts'

const it = suiteCases('ssrf')
const listener = listen()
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
})

const FEATURES: Array<[string, RegExp, string, string]> = [
  ['a GitLab host URL', /\/git\/connections\b|\/webhooks\/gitlab\b/, 'PLT-06', 'GitLab and other Git hosts'],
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
