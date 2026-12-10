/**
 * Synthetic check `nexgile-api` (OPS-04 step 6): platform-api answers through the CDN. The CDN routes only `/api/*`,
 * `/mcp` and `/.well-known/*` to it (docs/cloud/deploy.md), so the liveness probe `/healthz` cannot be asked from
 * outside: the check asks `GET /api/v1/orgs` without a session, which only platform-api answers, with 401
 * `unauthenticated` and its request id, as `deploy.ts check-api` does after a deploy. The signed-in path (the session
 * store, the database) is the `nexgile-workspace` check's.
 *
 * A Grafana Synthetic Monitoring scripted check (k6), every 60 s from each location of checks.ts; BASE_URL as in web.js.
 */
import http from 'k6/http'
import { check, fail } from 'k6'

const BASE_URL = (__ENV.NEXGILE_BASE_URL || '{{BASE_URL}}').replace(/\/+$/, '')

export const options = { iterations: 1, thresholds: { checks: ['rate==1'] } }

// An error stops the run as failed in Synthetic Monitoring; locally it also fails the `checks` threshold (k6 exit 99)
export default function () {
  try {
    probe()
  } catch (err) {
    check(null, { 'the check ran without an error': () => false })
    throw err
  }
}

function probe() {
  const res = http.get(`${BASE_URL}/api/v1/orgs`, { headers: { accept: 'application/json' }, tags: { name: 'orgs without a session' }, timeout: '15s' })
  let code = null
  try {
    code = res.json('error.code')
  } catch (_) {
    code = null
  }
  const ok = check(res, {
    'the API answers 401': (r) => r.status === 401,
    'the answer is unauthenticated': () => code === 'unauthenticated',
    'the answer carries a request id': (r) => /^[0-9a-f-]{36}$/.test(String(r.headers['X-Request-Id'] || '')),
  })
  if (!ok) fail(`GET /api/v1/orgs: status ${res.status}, code ${code}`)
}
