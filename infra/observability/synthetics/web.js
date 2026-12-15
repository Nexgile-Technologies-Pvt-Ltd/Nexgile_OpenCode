/**
 * Synthetic check `nexgile-web` (OPS-04 step 6; the "Web app availability" SLI, docs/cloud/slo.md): the web app's
 * index.html as a browser first gets it, and the first module script it names, so a deploy that left index.html
 * pointing at assets the CDN does not have fails too. A Grafana Synthetic Monitoring scripted check (k6), every 60 s
 * from each location of checks.ts; locally `bun infra/observability/synthetics/run-local.ts`.
 *
 * BASE_URL's placeholder is the environment's web origin: apply.ts writes it in when it uploads the script; a local
 * run sets NEXGILE_BASE_URL instead. A failed check throws, so the run counts as failed (`probe_success` 0).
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
  const index = http.get(`${BASE_URL}/`, { headers: { accept: 'text/html' }, tags: { name: 'index.html' }, timeout: '15s' })
  const html = typeof index.body === 'string' ? index.body : ''
  const indexOk = check(index, {
    'index.html answers 200': (r) => r.status === 200,
    'index.html is HTML': (r) => String(r.headers['Content-Type'] || '').startsWith('text/html'),
    'index.html holds the app': () => html.includes('<div id="root">') && html.includes('<title>Nexgile Code</title>'),
  })
  if (!indexOk) fail(`index.html: status ${index.status}`)

  // The first module script of the page (the release's entry chunk; Vite's client in the local stack)
  const src = /<script[^>]*type="module"[^>]*src="([^"]+)"/.exec(html)
  if (!src) fail('index.html names no module script')
  const at = /^https?:\/\//.test(src[1]) ? src[1] : `${BASE_URL}/${src[1].replace(/^\/+/, '')}`
  const script = http.get(at, { tags: { name: 'entry script' }, timeout: '15s' })
  const scriptOk = check(script, {
    'the entry script answers 200': (r) => r.status === 200,
    'the entry script is JavaScript': (r) => /javascript/.test(String(r.headers['Content-Type'] || '')),
  })
  if (!scriptOk) fail(`entry script: status ${script.status}`)
}
