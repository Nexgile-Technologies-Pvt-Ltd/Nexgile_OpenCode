/**
 * The single sign-on benchmark of PLT-18 ("Non-functional"). It prints two numbers with the machine they ran on and
 * exits 1 when one is over its limit:
 * 1. routing: `--starts` (default 1,000) sign-in starts `GET /api/v1/auth/sign-in?loginHint=<email>` through the app
 *    against PostgreSQL, interleaved: without a login hint (no lookup), with an email of a domain no organisation
 *    verified (the lookup finds nothing: the default provider), and with an email of a verified domain whose
 *    organisation has an active SAML provider (the lookup, then that provider's AuthnRequest). The added p95 of each
 *    is its p95 minus the p95 without a hint, and the larger must be at most 5 ms;
 * 2. SAML: `--responses` (default 1,000) signed test responses (the test identity provider of saml-idp.ts, RSA-SHA256
 *    with a 2,048-bit key) checked by `OrgSamlProvider.verifyResponse`, every check of the chosen library and of
 *    saml.ts but the replay row; the p95 must be at most 50 ms. Signing is not measured.
 *
 *   TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun apps/platform-api/test/load/sso-bench.ts
 *
 * It creates a database of its own (dropped at the end); the DNS of the verified domain is a stub, and the default
 * provider is the fake OpenID Connect server of the integration suites, on this machine.
 */
import { cpus, release, totalmem } from 'node:os'
import { SsoProvider } from '@nexgile/platform-client'
import { testDatabaseReachable } from '@nexgile/db/src/testing.ts'
import { createAuditSink } from '../../src/audit/sink.ts'
import type { DomainTxtResolver } from '../../src/modules/sso/dns.ts'
import { createSsoMetrics } from '../../src/modules/sso/metrics.ts'
import { OrgSamlProvider, requestIdOf, samlEndpoints } from '../../src/modules/sso/saml.ts'
import { createTestIdp, readAuthnRequest } from '../../src/modules/sso/__tests__/saml-idp.ts'
import { PlansFile } from '../../src/modules/usage/limits.ts'
import { assignPlan, upsertPlans } from '../../src/modules/usage/plans.ts'
import { MetricsRegistry } from '../../src/observability/metrics.ts'
import devPlans from '../fixtures/plans/dev-plans.json'
import { setCookies } from '../helpers/sign-in.ts'
import { BASE, createOrg, orgsWorld, uniqueEmail } from '../helpers/two-orgs.ts'

const ROUTING_ADDED_P95_LIMIT_MS = 5
const SAML_P95_LIMIT_MS = 50

function option(name: string, fallback: number): number {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && process.argv[i + 1] ? Number.parseInt(process.argv[i + 1]!, 10) : fallback
}
const starts = option('starts', 1000)
const responses = option('responses', 1000)
if (!(starts >= 10 && starts <= 100_000) || !(responses >= 10 && responses <= 100_000)) {
  console.error('usage: bun apps/platform-api/test/load/sso-bench.ts [--starts 10..100000] [--responses 10..100000] (TEST_DATABASE_URL)')
  process.exit(2)
}
if (!(await testDatabaseReachable())) {
  console.error('TEST_DATABASE_URL must name a reachable PostgreSQL 16 server (an admin URL; docs/cloud/database.md)')
  process.exit(2)
}

const percentile = (values: number[], p: number) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!
}
const ms = (n: number) => `${n.toFixed(2)} ms`

console.info(`machine: ${cpus().length} × ${cpus()[0]?.model ?? 'unknown CPU'}, ${Math.round(totalmem() / 2 ** 30)} GiB, ${process.platform} ${release()}, Bun ${Bun.version}`)

const idp = createTestIdp({ entityId: 'https://idp.bench.test/saml', ssoUrl: 'https://idp.bench.test/saml/sso' })
let failed = false

// ---- 1. routing ----
{
  const w = await orgsWorld()
  try {
    const zone = new Map<string, string[][]>()
    const dns: DomainTxtResolver = { resolveTxt: async (name) => zone.get(name) ?? [] }
    const app = w.app({ deps: { sso: { dns, metrics: createSsoMetrics(new MetricsRegistry()), providers: new Map() } } })
    await upsertPlans(w.t.db, PlansFile.parse(devPlans))

    // an organisation with a verified domain and an active SAML provider, set up through its routes
    const tag = `bench-${Date.now().toString(36)}`
    const owner = await app.signIn(uniqueEmail(`owner-${tag}`))
    const org = await createOrg(app, owner, `Bench ${tag}`, tag)
    await assignPlan({ db: w.t.db, auditSink: createAuditSink({ db: w.t.db, env: 'test' }) }, { org: org.id, planId: 'sso-test', overrides: {}, operator: 'sso-bench' })
    const domain = `${tag}.test`
    const record = await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/domains`, { domain })
    zone.set(record.body.record.name, [[record.body.record.value]])
    const verified = await app.call(owner, 'POST', `/api/v1/orgs/${org.id}/domains/${record.body.id}/verify`, undefined)
    if (verified.body.domain?.state !== 'verified') throw new Error(`the domain was not verified: ${verified.text}`)
    const providers = `/api/v1/orgs/${org.id}/sso/providers`
    const created = await app.call(owner, 'POST', providers, { kind: 'saml', displayName: 'Bench SAML', samlMetadataXml: idp.metadata(), attributeMap: { email: 'email', name: 'name' } })
    if (created.status !== 201) throw new Error(`the provider was not created: ${created.text}`)
    const p = SsoProvider.parse(created.body)
    const sp = { entityId: p.saml!.spEntityId, acsUrl: p.saml!.acsUrl }
    const test = await app.call(owner, 'POST', `${providers}/${p.id}/test`, undefined)
    const request = readAuthnRequest(test.body.url)
    const binding = Object.entries(setCookies({ headers: test.headers } as Response))
      .filter(([n]) => n.endsWith('nexgile_signin'))
      .map(([n, v]) => `${n}=${v}`)
      .join('; ')
    const back = await app.fetch(`${BASE}/api/v1/auth/sso/saml/acs/continue`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: binding, origin: new URL(BASE).origin },
      body: new URLSearchParams({ SAMLResponse: idp.response(sp, { inResponseTo: request.id, attributes: { email: owner.email, name: 'Owner' } }), RelayState: request.relayState ?? '' }).toString(),
    })
    if (!back.headers.get('location')?.endsWith('?test=succeeded')) throw new Error(`the provider's test failed: ${back.headers.get('location')}`)
    const activated = await app.call(owner, 'POST', `${providers}/${p.id}/activate`, undefined)
    if (activated.body.state !== 'active') throw new Error(`the provider was not activated: ${activated.text}`)

    const start = async (loginHint: string | null): Promise<number> => {
      const query = loginHint ? `loginHint=${encodeURIComponent(loginHint)}&returnTo=%2F` : 'returnTo=%2F'
      const t0 = performance.now()
      const res = await app.fetch(`${BASE}/api/v1/auth/sign-in?${query}`, { redirect: 'manual' })
      const took = performance.now() - t0
      const location = res.headers.get('location') ?? ''
      const toIdp = location.startsWith(idp.ssoUrl)
      if (res.status !== 302 || toIdp !== Boolean(loginHint?.endsWith(`@${domain}`))) throw new Error(`a start went to the wrong place: ${res.status} ${location.slice(0, 80)}`)
      return took
    }
    // warm up each path (discovery of the default provider, prepared statements), then interleave
    for (let i = 0; i < 20; i++) {
      await start(null)
      await start(`warm${i}@elsewhere.test`)
      await start(`warm${i}@${domain}`)
    }
    const none: number[] = []
    const unrouted: number[] = []
    const routed: number[] = []
    for (let i = 0; i < starts; i++) {
      none.push(await start(null))
      unrouted.push(await start(`person${i}@elsewhere.test`))
      routed.push(await start(`person${i}@${domain}`))
    }
    const base = percentile(none, 95)
    const addedUnrouted = percentile(unrouted, 95) - base
    const addedRouted = percentile(routed, 95) - base
    const added = Math.max(addedUnrouted, addedRouted)
    console.info(`routing: ${starts} starts each; p95 without a hint ${ms(base)}, another domain ${ms(percentile(unrouted, 95))}, a verified domain ${ms(percentile(routed, 95))}`)
    console.info(`routing: added p95 ${ms(addedUnrouted)} (lookup, default provider), ${ms(addedRouted)} (lookup and the organisation's provider); limit ${ROUTING_ADDED_P95_LIMIT_MS} ms`)
    if (added > ROUTING_ADDED_P95_LIMIT_MS) {
      console.error(`routing: the added p95 ${ms(added)} is over ${ROUTING_ADDED_P95_LIMIT_MS} ms`)
      failed = true
    }
  } finally {
    await w.close()
  }
}

// ---- 2. SAML response checks ----
{
  const providerId = crypto.randomUUID()
  const endpoints = samlEndpoints('https://app.bench.test', providerId)
  const provider = new OrgSamlProvider({ providerId, idpEntityId: idp.entityId, ssoUrl: idp.ssoUrl, certificates: [idp.keys.cert], attributeMap: { email: 'email', name: 'name' }, endpoints })
  const sp = { entityId: endpoints.spEntityId, acsUrl: endpoints.acsUrl }
  const state = 'bench-state'
  const signed = Array.from({ length: responses + 20 }, (_, i) => idp.response(sp, { inResponseTo: requestIdOf(state), attributes: { email: `person${i}@bench.test`, name: `Person ${i}` } }))
  for (const r of signed.slice(0, 20)) await provider.verifyResponse(r, state)
  const times: number[] = []
  for (const r of signed.slice(20)) {
    const t0 = performance.now()
    await provider.verifyResponse(r, state)
    times.push(performance.now() - t0)
  }
  const p95 = percentile(times, 95)
  console.info(`saml: ${responses} signed responses checked; p50 ${ms(percentile(times, 50))}, p95 ${ms(p95)}, max ${ms(Math.max(...times))}; limit ${SAML_P95_LIMIT_MS} ms`)
  if (p95 > SAML_P95_LIMIT_MS) {
    console.error(`saml: the p95 ${ms(p95)} is over ${SAML_P95_LIMIT_MS} ms`)
    failed = true
  }
}

process.exit(failed ? 1 : 0)
