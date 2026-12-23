/**
 * OPS-07 step 9: a pull request that adds a provider's SDK to apps/platform-api, apps/cloud-runner or apps/web updates
 * docs/privacy/subprocessors.md. This test fails when one of those apps depends on a package that sends data to a known
 * kind of provider (cloud storage, email, error tracking, payments, analytics, paging, messaging) and the register does
 * not name that package.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..', '..')
const REGISTER = 'docs/privacy/subprocessors.md'
const APPS = ['apps/platform-api', 'apps/cloud-runner', 'apps/web'] as const

/** Package names of provider clients: each that an app depends on must be named in the register. */
const PROVIDER_PACKAGES: readonly RegExp[] = [
  /^@aws-sdk\//, /^aws-sdk$/, /^@google-cloud\//, /^@azure\//, /^@cloudflare\//, /^@vercel\//,
  /^nodemailer$/, /^@sendgrid\//, /^postmark$/, /^resend$/, /^mailgun/, /^@mailchimp\//,
  /^@sentry\//, /^@datadog\//, /^dd-trace$/, /^newrelic$/, /^@honeycombio\//, /^@bugsnag\//, /^rollbar$/,
  /^stripe$/, /^@stripe\//, /^@paddle\//, /^@lemonsqueezy\//,
  /^posthog/, /^@segment\//, /^mixpanel/, /^@amplitude\//,
  /^@pagerduty\//, /^@opsgenie\//, /^twilio$/, /^@slack\//,
]

function providerDependencies(pkg: { dependencies?: Record<string, string> }): string[] {
  return Object.keys(pkg.dependencies ?? {}).filter((name) => PROVIDER_PACKAGES.some((p) => p.test(name))).sort()
}

/** The provider packages of the apps that the register does not name (in backticks). */
function unnamedProviders(packages: Array<{ app: string; dependencies?: Record<string, string> }>, register: string): string[] {
  return packages.flatMap((p) => providerDependencies(p).filter((name) => !register.includes(`\`${name}\``)).map((name) => `${p.app}: ${name}`))
}

const register = readFileSync(join(ROOT, REGISTER), 'utf8')
const packages = APPS.map((app) => ({ app, ...(JSON.parse(readFileSync(join(ROOT, app, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }) }))

describe(REGISTER, () => {
  test('names every provider package apps/platform-api, apps/cloud-runner and apps/web depend on', () => {
    expect(packages.flatMap((p) => providerDependencies(p)).length).toBeGreaterThan(0)
    expect(unnamedProviders(packages, register)).toEqual([])
  })

  test('a provider SDK added to an app without a row fails, naming the app and the package', () => {
    const added = packages.map((p) => (p.app === 'apps/cloud-runner' ? { ...p, dependencies: { ...p.dependencies, stripe: '1.0.0', zod: '4.0.0' } } : p))
    expect(unnamedProviders(added, register)).toEqual(['apps/cloud-runner: stripe'])
  })

  test('lists each role the issue names, the providers the owner chose (#383), and every row says where it waits when no provider is chosen', () => {
    for (const role of ['Hosting', 'Email delivery', 'Incoming email', 'Telemetry', 'Error tracking, servers', 'Error tracking, web app', 'Status page', 'Paging', 'Git hosting', 'Payments']) expect({ role, listed: register.includes(`| ${role}`) }).toEqual({ role, listed: true })
    const rows = register.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| Role') && !l.startsWith('|---'))
    expect(rows.length).toBe(10)
    for (const row of rows) expect(row.split('|').length - 2).toBe(7)
    const provider = (role: string) => rows.find((r) => r.startsWith(`| ${role}`))!.split('|')[2]!.trim()
    expect(provider('Hosting')).toStartWith('AWS (Amazon Web Services)')
    expect(provider('Email delivery')).toStartWith('AWS: Amazon SES')
    expect(provider('Telemetry')).toStartWith('Grafana Labs: Grafana Cloud')
    expect(provider('Error tracking, servers')).toStartWith('Functional Software: Sentry')
    expect(provider('Status page')).toStartWith('Atlassian: Statuspage')
    expect(provider('Paging')).toStartWith('Grafana Labs: Grafana IRM')
    expect(provider('Git hosting')).toStartWith('GitHub')
    for (const row of rows.filter((r) => r.split('|')[2]!.includes('not chosen yet'))) expect(row.split('|')[2]).toMatch(/decision D\d+/)
  })
})
