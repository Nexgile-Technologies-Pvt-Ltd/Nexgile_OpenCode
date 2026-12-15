/**
 * OPS-04 step 1: platform-api's metrics follow the conventions of docs/cloud/observability.md (ADR 0010):
 * - names in snake_case, counters end in `_total`, histograms are durations in seconds (`_seconds`, buckets in seconds),
 *   amounts in US dollars (`_usd`: SAG-01's `specs_agent_job_cost_usd`) or sizes in bytes (`_bytes`: SAG-03's
 *   `skills_library_bundle_bytes`);
 * - no label names a person, session, thread, repository, organisation, workspace, address or path;
 * - after a burst of requests to paths full of ids, email addresses and random words, no label value is an id, an
 *   email or a raw path: `route` holds route ids or `unmatched`, and the series stay few.
 */
import { describe, expect, test } from 'bun:test'
import { ROUTES } from '@nexgile/platform-client'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import { platformMetricCatalogue } from '../catalogue.ts'
import { MetricsRegistry } from '../metrics.ts'

/** Label names that would carry an id or a raw value (cardinality and privacy). */
const FORBIDDEN_LABELS = new Set([
  'user', 'user_id', 'person', 'person_id', 'account_id', 'email',
  'session', 'session_id', 'thread', 'thread_id', 'request_id', 'trace_id',
  'repo', 'repository', 'repository_id', 'org', 'org_id', 'organization_id', 'workspace', 'workspace_id', 'runner_id',
  'ip', 'client_ip', 'path', 'url', 'query',
])

const catalogue = platformMetricCatalogue()

describe('the catalogue', () => {
  test('has every series the SLOs and alerts of OPS-04 read from platform-api', () => {
    const names = new Set(catalogue.map((m) => m.name))
    for (const name of [
      'http_requests_total', 'http_request_duration_seconds',
      'gateway_connections_open', 'gateway_upgrades_total', 'gateway_closes_total', 'gateway_upstream_connect_seconds', 'gateway_wake_seconds', 'gateway_relay_latency_seconds',
      'runners_running', 'runner_start_seconds', 'runner_wake_seconds', 'runner_failures_total',
      'jobs_dead_total', 'jobs_queue_depth', 'db_pool_waiting',
      'auth_sign_in_total', 'secrets_decrypt_total', 'keys_rotation_last_success_timestamp',
      'audit_chain_verify_failures_total', 'audit_seal_lag_seconds', 'audit_unsealed_rows', 'audit_details_invalid_total',
      'github_webhooks_total', 'github_rate_limit_remaining',
      'runner_register_total', 'runner_credentials_refused_total', 'runner_events_rejected_total', 'runner_platform_calls_total', 'runner_heartbeat_age_seconds', 'runner_tls_ca_expiry_timestamp_seconds',
    ]) {
      expect([name, names.has(name)]).toEqual([name, true])
    }
  })

  test('names: snake_case; counters end in _total and nothing else does; histograms are _seconds, _usd or _bytes; help is a sentence', () => {
    for (const m of catalogue) {
      expect([m.name, /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(m.name)]).toEqual([m.name, true])
      expect([m.name, m.kind === 'counter', m.name.endsWith('_total')]).toEqual([m.name, m.kind === 'counter', m.kind === 'counter'])
      if (m.kind === 'histogram') expect([m.name, m.name.endsWith('_seconds') || m.name.endsWith('_usd') || m.name.endsWith('_bytes')]).toEqual([m.name, true])
      expect([m.name, /^[A-Z].*\.$/s.test(m.help)]).toEqual([m.name, true])
    }
  })

  test('durations in seconds: buckets ascending, positive, at most an hour, with one at a second or below', () => {
    for (const m of catalogue.filter((x) => x.kind === 'histogram')) {
      const b = m.buckets ?? []
      expect([m.name, b.length > 0]).toEqual([m.name, true])
      expect([m.name, b.every((v, i) => v > 0 && (i === 0 || v > b[i - 1]!))]).toEqual([m.name, true])
      // a size in bytes has buckets in bytes
      if (!m.name.endsWith('_bytes')) expect([m.name, b[b.length - 1]! <= 3600, b[0]! <= 1]).toEqual([m.name, true, true])
    }
    // Gauges named for time are seconds too (whole name parts: `storage_objects` is not about an age)
    for (const m of catalogue.filter((x) => x.kind === 'gauge' && /(^|_)(age|lag|duration|time|timestamp)(_|$)/.test(x.name))) {
      expect([m.name, /_(seconds|timestamp)$/.test(m.name)]).toEqual([m.name, true])
    }
  })

  test('no label names a person, session, thread, repository, organisation, workspace, address or path', () => {
    for (const m of catalogue) for (const label of m.labelNames) expect([m.name, label, FORBIDDEN_LABELS.has(label)]).toEqual([m.name, label, false])
  })

  test('describe() reports what was registered', () => {
    const r = new MetricsRegistry()
    r.counter('a_total', 'A.', ['x'])
    r.histogram('b_seconds', 'B.', [], [1, 0.5])
    expect(r.describe()).toEqual([
      { name: 'a_total', kind: 'counter', help: 'A.', labelNames: ['x'] },
      { name: 'b_seconds', kind: 'histogram', help: 'B.', labelNames: [], buckets: [0.5, 1] },
    ])
  })
})

const UUID = () => crypto.randomUUID()
const ID_SHAPED = [
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i, // UUID
  /[0-9a-f]{16,}/i, // long hex
  /\d{6,}/, // long number
  /@/, // email
  /\//, // a path
]

describe('a burst of requests with ids in their paths', () => {
  test('leaves no id, email or path in any label value, and few series', async () => {
    const t = buildTestApp()
    const email = ['dev', '@', 'example.org'].join('')
    const paths: string[] = []
    for (let i = 0; i < 60; i++) {
      paths.push(
        `/api/v1/orgs/${UUID()}/workspaces/${UUID()}`,
        `/api/v1/orgs/${UUID()}/members?email=${encodeURIComponent(email)}`,
        `/api/v1/${UUID()}/${1_000_000 + i}`,
        `/api/v1/users/${encodeURIComponent(email)}/x${i}`,
        `/${Math.random().toString(36).slice(2)}`,
      )
    }
    for (const path of paths) await (await t.request(path)).arrayBuffer()
    const text = await (await t.request('/metrics', { listener: 'internal' })).text()
    const values = [...text.matchAll(/[a-z_]+="((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!)
    expect(values.length).toBeGreaterThan(0)
    for (const value of values) {
      if (value === '+Inf' || /^[0-9.e+-]+$/.test(value)) continue // bucket bounds and numbers
      for (const shape of ID_SHAPED) expect([value, shape.test(value)]).toEqual([value, false])
    }
    const routes = new Set([...text.matchAll(/^http_requests_total\{route="([^"]+)"/gm)].map((m) => m[1]!))
    const known = new Set([...Object.keys(ROUTES), 'unmatched'])
    for (const route of routes) expect([route, known.has(route)]).toEqual([route, true])
    // 300 requests to 300 different paths: a handful of series, never one per path
    expect(text.match(/^http_requests_total\{/gm)!.length).toBeLessThanOrEqual(10)
  })
})
