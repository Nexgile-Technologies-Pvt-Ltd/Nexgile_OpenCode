/**
 * Synthetic check `nexgile-workspace` (OPS-04 step 6): a person can sign in and reach a workspace through the gateway.
 * A Grafana Synthetic Monitoring browser check (k6 browser), every 60 s from each location of checks.ts; locally
 * `bun infra/observability/synthetics/run-local.ts`.
 *
 * 1. Signs in as the environment's synthetic person through the real sign-in page (there are no API tokens for the
 *    gateway: `workspaces.rpc` takes a session only). The email and password are the secrets
 *    `nexgile-synthetic-email` and `nexgile-synthetic-password` of Synthetic Monitoring's secret store (#580 D), never
 *    in this file; a local run reads them from a file secret source. The sign-in page is filled generically (an email
 *    or user name field, a password field, Enter in the last one, up to four pages), so the account server's own page
 *    and the development provider's both work.
 * 2. In the signed-in page, as the web app would: accepts the current legal documents if they changed (OPS-14; else
 *    every route answers 403 and the check would page on a terms update), reads `/api/v1/me`, finds the organisation
 *    `nexgile-synthetic` and its workspace `synthetic-ping` (scripts/ops/synthetic-setup.ts made them), opens the
 *    workspace's WebSocket, handshakes and makes one round trip (`server:getStatus`). A stopped workspace closes
 *    4101 `workspace_starting` while it wakes: the check tries again every 3 s for up to 45 s (the wake SLO's p95),
 *    and never past 50 s from the run's start, so the sign-out still fits Synthetic Monitoring's 60 s timeout.
 * 3. Signs out, so the person's sessions do not pile up. A 401 on the way signs in again and tries once more.
 *
 * BASE_URL as in web.js. Nothing it reports holds the cookie, the CSRF token or a secret.
 */
import { browser } from 'k6/browser'
import secrets from 'k6/secrets'
import { check, fail } from 'k6'

const BASE_URL = (__ENV.NEXGILE_BASE_URL || '{{BASE_URL}}').replace(/\/+$/, '')
export const ORG_SLUG = 'nexgile-synthetic'
export const WORKSPACE_NAME = 'synthetic-ping'
/** packages/protocol's PROTOCOL_VERSION (a test keeps them equal). */
export const PROTOCOL_VERSION = '1.0'
/** How long the wake may take, and the run before its sign-out (checks.ts gives the check a 60 s timeout). */
export const WAKE_MS = 45000
export const RUN_BUDGET_MS = 50000

export const options = {
  scenarios: { probe: { executor: 'shared-iterations', iterations: 1, options: { browser: { type: 'chromium' } } } },
  thresholds: { checks: ['rate==1'] },
}

export default async function () {
  const context = await browser.newContext()
  const page = await context.newPage()
  try {
    await probe(page)
  } catch (err) {
    check(null, { 'the check ran without an error': () => false })
    throw err
  } finally {
    await page.close()
    await context.close()
  }
}

async function probe(page) {
  const deadline = Date.now() + RUN_BUDGET_MS
  const email = await secrets.get('nexgile-synthetic-email')
  const password = await secrets.get('nexgile-synthetic-password')
  await signIn(page, email, password)
  const args = { orgSlug: ORG_SLUG, workspaceName: WORKSPACE_NAME, protocolVersion: PROTOCOL_VERSION, wakeMs: WAKE_MS, deadline, stepMs: 15000 }
  let result = await page.evaluate(inPage, args)
  if (result.status === 401) {
    // The session ended on the way (a deploy, an idle limit): sign in again through the real page, once
    await signIn(page, email, password)
    result = await page.evaluate(inPage, args)
  }
  const ok = check(result, {
    'signed in': (r) => r.signedIn === true,
    'the synthetic workspace is listed': (r) => r.workspaceFound === true,
    'the gateway handshakes': (r) => r.handshake === true,
    'a round trip through the gateway': (r) => r.roundTrip === true,
    'signed out': (r) => r.signedOut === true,
  })
  if (!ok) fail(`workspace check failed at ${result.step}: ${result.reason}`)
}

/** Follows the sign-in through up to four pages of the identity provider, back to the app. */
async function signIn(page, email, password) {
  await page.goto(`${BASE_URL}/api/v1/auth/sign-in?returnTo=%2F`, { waitUntil: 'load', timeout: 30000 })
  for (let step = 0; step < 4; step++) {
    if (inApp(page.url())) return
    const user = page.locator('input[type="email"], input[name="email"], input[name="username"], input[autocomplete="username"]').first()
    const secret = page.locator('input[type="password"]').first()
    let last = null
    if (await user.isVisible()) {
      await user.fill(email)
      last = user
    }
    if (await secret.isVisible()) {
      await secret.fill(password)
      last = secret
    }
    if (!last) fail(`the sign-in page ${originOf(page.url())} shows no email, user name or password field`)
    // Enter in the field submits the field's own form (a page may hold other forms, such as the development
    // provider's buttons that sign in as its preset people)
    await Promise.all([page.waitForNavigation({ waitUntil: 'load', timeout: 30000 }), last.press('Enter')])
  }
  if (!inApp(page.url())) fail(`the sign-in did not come back to the app (it stopped at ${originOf(page.url())})`)
}

const inApp = (url) => url.startsWith(`${BASE_URL}/`) && !url.startsWith(`${BASE_URL}/api/`)
const originOf = (url) => (/^[a-z]+:\/\/[^/]+/i.exec(url) || ['an unknown page'])[0]

/**
 * Runs in the signed-in page (the browser's fetch and WebSocket, so the session cookie and the web app's Origin go
 * along as they do for a person). Answers what it reached; never the cookie or the CSRF token.
 */
async function inPage({ orgSlug, workspaceName, protocolVersion, wakeMs, deadline, stepMs }) {
  const out = { signedIn: false, workspaceFound: false, handshake: false, roundTrip: false, signedOut: false, step: 'start', reason: '', status: 0 }
  const stop = (step, reason, status) => Object.assign(out, { step, reason, status: status || 0 })
  const call = async (method, path, body, csrf) => {
    const headers = { accept: 'application/json' }
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (csrf) headers['x-csrf-token'] = csrf
    const signal = AbortSignal.timeout(stepMs)
    const res = await fetch(path, { method, headers, credentials: 'same-origin', signal, body: body === undefined ? undefined : JSON.stringify(body) })
    let json = null
    try {
      json = await res.json()
    } catch (_) {
      json = null
    }
    return { status: res.status, json, code: (json && json.error && json.error.code) || '' }
  }
  try {
    const legal = await call('GET', '/api/v1/legal/required')
    if (legal.status !== 200) return stop('legal', `GET /api/v1/legal/required answered ${legal.status} ${legal.code}`, legal.status)
    if (legal.json.required.length > 0) {
      const accepted = await call('POST', '/api/v1/legal/accept', legal.json.required.map((d) => ({ document: d.document, version: d.version })), legal.json.csrfToken)
      if (accepted.status >= 300) return stop('legal', `accepting the current legal documents answered ${accepted.status} ${accepted.code}`, accepted.status)
    }
    const me = await call('GET', '/api/v1/me')
    if (me.status !== 200) return stop('me', `GET /api/v1/me answered ${me.status} ${me.code}`, me.status)
    out.signedIn = true
    const csrf = me.json.csrfToken
    try {

      // `paged`: the list takes `limit` and `cursor` (the workspaces); the organisations come in one answer
      const find = async (path, match, paged) => {
        let cursor = null
        for (let n = 0; n < 20; n++) {
          const page = await call('GET', paged ? `${path}?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}` : path)
          if (page.status !== 200) return { status: page.status, code: page.code }
          const hit = page.json.items.find(match)
          if (hit) return { hit }
          cursor = paged ? page.json.nextCursor : null
          if (!cursor) return {}
        }
        return {}
      }
      const org = await find('/api/v1/orgs', (o) => o.slug === orgSlug, false)
      if (!org.hit) return stop('orgs', org.status ? `GET /api/v1/orgs answered ${org.status} ${org.code}` : `no organisation ${orgSlug} (run scripts/ops/synthetic-setup.ts)`, org.status)
      const ws = await find(`/api/v1/orgs/${org.hit.id}/workspaces`, (w) => w.name === workspaceName, true)
      if (!ws.hit) return stop('workspaces', ws.status ? `listing the workspaces answered ${ws.status} ${ws.code}` : `no workspace ${workspaceName} (run scripts/ops/synthetic-setup.ts)`, ws.status)
      out.workspaceFound = true

      const url = `${location.origin.replace(/^http/, 'ws')}/api/v1/orgs/${org.hit.id}/workspaces/${ws.hit.id}/rpc`
      // One attempt, answered within `ms`
      const once = (ms) =>
        new Promise((resolve) => {
          const sock = new WebSocket(url)
          let settled = false
          const done = (r) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            try {
              sock.close(1000)
            } catch (_) {}
            resolve(r)
          }
          const timer = setTimeout(() => done({ closed: 0, reason: `no answer within ${ms} ms` }), ms)
          sock.onopen = () => sock.send(JSON.stringify({ id: 'synthetic-handshake', type: 'handshake', protocolVersion, clientCapabilities: [] }))
          sock.onmessage = (ev) => {
            let msg = null
            try {
              msg = JSON.parse(ev.data)
            } catch (_) {
              return done({ closed: 0, reason: 'a frame that is not JSON' })
            }
            if (msg.type === 'handshake_ack') {
              out.handshake = true
              sock.send(JSON.stringify({ id: 'synthetic-status', type: 'request', channel: 'server:getStatus', args: [] }))
            } else if (msg.id === 'synthetic-handshake' && msg.type === 'error') {
              done({ closed: 0, reason: `handshake refused: ${(msg.error && msg.error.code) || 'error'}` })
            } else if (msg.id === 'synthetic-status' && (msg.type === 'response' || msg.type === 'error')) {
              // An `error` answer is still a round trip through the gateway and the runner (as gateway-probe.ts counts it)
              done({ ok: true })
            }
          }
          sock.onclose = (ev) => done({ closed: ev.code, reason: `closed ${ev.code}${ev.reason ? ` ${ev.reason}` : ''}` })
        })
      const until = Math.min(Date.now() + wakeMs, deadline)
      const left = () => Math.max(1000, Math.min(stepMs, until - Date.now()))
      let rpc = await once(stepMs)
      while (!rpc.ok && rpc.closed === 4101 && Date.now() + 3000 < until) {
        await new Promise((r) => setTimeout(r, 3000))
        rpc = await once(left())
      }
      if (!rpc.ok) return stop('gateway', rpc.closed === 4106 ? 'the gateway ended the session (4106)' : rpc.reason, rpc.closed === 4106 ? 401 : 0)
      out.roundTrip = true
      out.step = 'done'
    } finally {
      // Always, also after a failure, so the person's sessions never pile up
      const signedOut = await call('POST', '/api/v1/auth/sign-out', undefined, csrf)
      out.signedOut = signedOut.status < 300
      if (!out.signedOut && out.step === 'done') stop('sign-out', `POST /api/v1/auth/sign-out answered ${signedOut.status} ${signedOut.code}`, signedOut.status)
    }
    return out
  } catch (err) {
    return stop(out.step, `${(err && err.name) || 'Error'}: ${(err && err.message) || err}`)
  }
}
