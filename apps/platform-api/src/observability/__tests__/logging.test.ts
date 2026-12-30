/**
 * OPS-04 step 1: platform-api's JSON log line. PLT-01's logger writes it; these tests hold it to the shared schema
 * (`checkLogLine` of `@nexgile/shared/telemetry/log-schema`):
 * - a mix of requests (answered, 404, 405, HEAD, a CORS preflight, 413, 401, a handler that throws, an organisation
 *   path, a person's request, a handler that logs an email) writes lines that all pass, exactly one access line per
 *   request, with the path's organisation id and the person's account id, and no email, token, cookie or query string;
 * - the test-only capture that `bun run test:platform` turns on;
 * - with NEXGILE_LOG_CAPTURE_CHECK set to that capture (the integration runner does it after the suite), every line the
 *   integration suite wrote passes too, and no request has two access lines.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { defineRoute } from '@nexgile/platform-client'
import { checkLogLine, findLeaks } from '@nexgile/shared/telemetry/log-schema'
import { z } from 'zod'
import { testUserAuthenticator } from '../../../test/helpers/idempotency-routes.ts'
import { allow, orgThingsList, publicHandler, sessionWrite, thingsCreate } from '../../../test/helpers/routes.ts'
import { buildTestApp } from '../../../test/helpers/test-app.ts'
import type { HandlerDef } from '../../http/bind-routes.ts'
import { createLogger, EMAIL_MARKER, LOG_CAPTURE_FILE_VAR, redactText } from '../logger.ts'

const j = (...parts: string[]) => parts.join('')
/** A token and an email address put together at run time, so the repository holds neither. */
const GHS = j('gh', 's_', 'A1b2C3d4E5'.repeat(3), 'abcdef')
const EMAIL = j('jane.doe', '@', 'example.org')
const OTHER_EMAIL = j('bob', '@', 'example.com')

const ORG_ID = '0190a000-0000-7000-8000-0000000000aa'

const small = defineRoute({ ...thingsCreate, id: 'things.small', path: '/api/v1/small', maxBodyBytes: 32 })
const boom = defineRoute({ id: 'things.boom', method: 'GET', path: '/api/v1/boom', response: z.strictObject({ ok: z.boolean() }), auth: 'public', scope: 'none' })
const pii = defineRoute({ id: 'things.pii', method: 'GET', path: '/api/v1/pii', response: z.strictObject({ ok: z.boolean() }), auth: 'public', scope: 'none' })

function app() {
  return buildTestApp({
    routes: { 'things.create': thingsCreate, 'things.small': small, 'things.list': orgThingsList, 'things.update': sessionWrite, 'things.boom': boom, 'things.pii': pii },
    handlers: {
      'things.create': publicHandler({ handle: async () => ({ ok: true, name: 'x' }) }),
      'things.small': publicHandler({ handle: async () => ({ ok: true, name: 'x' }) }),
      'things.list': publicHandler({ audit: null, handle: async () => ({ items: ['a'] }) }),
      'things.update': { authz: allow, rateLimit: { key: 'user', limit: 10, windowSeconds: 60 }, audit: 'org.updated', handle: async () => ({ ok: true }) } as HandlerDef,
      'things.boom': publicHandler({
        audit: null,
        handle: async () => {
          throw new Error(`could not mail ${EMAIL} with ${GHS}`)
        },
      }),
      'things.pii': publicHandler({
        audit: null,
        handle: async (ctx) => {
          ctx.log.info(`Invitation sent to ${EMAIL}`, { event: 'invitation.sent', invitee: EMAIL, reason: `bounce from ${OTHER_EMAIL}`, nested: { to: [EMAIL] } })
          return { ok: true }
        },
      }),
    },
    deps: { authenticator: testUserAuthenticator },
  })
}

const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736'

describe('the lines of a mix of requests', () => {
  test('every line passes the schema; one access line per request, with ids and no personal data or secrets', async () => {
    const t = app()
    const json = { 'Content-Type': 'application/json' }
    const requests: Array<{ name: string; path: string; init?: RequestInit; status: number }> = [
      { name: 'create', path: '/api/v1/things', init: { method: 'POST', body: JSON.stringify({ name: 'ok' }), headers: json }, status: 201 },
      { name: 'unknown path, with an email and a token in the query string', path: `/api/v1/does-not-exist?email=${encodeURIComponent(EMAIL)}&token=${GHS}`, status: 404 },
      { name: 'wrong method', path: '/api/v1/boom', init: { method: 'DELETE' }, status: 405 },
      { name: 'HEAD', path: `/api/v1/orgs/${ORG_ID}/things`, init: { method: 'HEAD' }, status: 200 },
      { name: 'CORS preflight', path: '/api/v1/things', init: { method: 'OPTIONS', headers: { Origin: 'http://localhost:5180', 'Access-Control-Request-Method': 'POST' } }, status: 204 },
      { name: 'body too large', path: '/api/v1/small', init: { method: 'POST', body: JSON.stringify({ name: 'x'.repeat(40) }), headers: json }, status: 413 },
      { name: 'no session', path: '/api/v1/session-things', init: { method: 'POST', body: '{"value":"a"}', headers: json }, status: 401 },
      { name: 'a person', path: '/api/v1/session-things', init: { method: 'POST', body: '{"value":"a"}', headers: { ...json, 'x-test-user': 'user-1', Origin: 'http://localhost:5180' } }, status: 200 },
      { name: 'handler throws', path: '/api/v1/boom', init: { headers: { Authorization: `Bearer ${GHS}`, Cookie: 'nexgile_session=cookie-secret-value' } }, status: 500 },
      { name: 'organisation path', path: `/api/v1/orgs/${ORG_ID}/things`, init: { headers: { traceparent: `00-${TRACE_ID}-00f067aa0ba902b7-01` } }, status: 200 },
      { name: 'handler logs an email', path: '/api/v1/pii', status: 200 },
    ]
    for (const r of requests) {
      const res = await t.request(r.path, r.init)
      expect([r.name, res.status]).toEqual([r.name, r.status])
      await res.arrayBuffer()
    }

    const problems = t.lines.flatMap((line) => checkLogLine(line, { service: 'nexgile-platform-api' }).map((p) => `${p}: ${line.slice(0, 160)}`))
    expect(problems).toEqual([])

    const access = t.logs().filter((l) => l.event === 'request')
    expect(access.map((l) => l.status)).toEqual(requests.map((r) => r.status))
    expect(new Set(access.map((l) => l.request_id)).size).toBe(requests.length)
    expect(new Set(access.map((l) => l.span_id)).size).toBe(requests.length)
    // Every other line of a request carries its request id, and belongs to one of the requests
    const ids = new Set(access.map((l) => l.request_id))
    for (const line of t.logs().filter((l) => l.request_id !== undefined)) expect(ids.has(line.request_id)).toBe(true)

    const byName = (name: string) => access[requests.findIndex((r) => r.name === name)]!
    expect(byName('organisation path')).toMatchObject({ route: 'things.list', org_id: ORG_ID, trace_id: TRACE_ID })
    expect(byName('a person')).toMatchObject({ route: 'things.update', user_id: 'user-1', principal: 'user' })
    expect(byName('no session').user_id).toBeUndefined()
    expect(byName('unknown path, with an email and a token in the query string')).toMatchObject({ route: 'unmatched', method: 'GET' })
    expect(byName('handler throws').level).toBe('warn')
    expect(byName('HEAD').method).toBe('HEAD')
    expect(byName('CORS preflight').method).toBe('OPTIONS')

    const failed = t.logs().find((l) => l.event === 'request_failed') as { err: { message: string; stack: string } }
    expect(failed.err.message).toBe(`could not mail ${EMAIL_MARKER} with ghs_[REDACTED]`)
    expect(failed.err.stack).not.toContain(EMAIL)

    const invited = t.logs().find((l) => l.event === 'invitation.sent')!
    expect(invited).toMatchObject({ msg: `Invitation sent to ${EMAIL_MARKER}`, invitee: EMAIL_MARKER, reason: `bounce from ${EMAIL_MARKER}`, nested: { to: [EMAIL_MARKER] } })

    const out = t.lines.join('\n')
    for (const secret of [EMAIL, OTHER_EMAIL, encodeURIComponent(EMAIL), GHS.slice(4), 'cookie-secret-value', 'does-not-exist?', 'token=']) {
      expect([secret, out.includes(secret)]).toEqual([secret, false])
    }
    expect(findLeaks(out)).toEqual([])
  })
})

describe('the email rule', () => {
  test('every address in free text, never an SSH remote, a package version or an image digest', () => {
    expect(redactText(`to ${EMAIL}, cc ${OTHER_EMAIL}.`)).toBe(`to ${EMAIL_MARKER}, cc ${EMAIL_MARKER}.`)
    expect(redactText(`"${j('a.b+c', '@', 'sub.example.co.uk')}"`)).toBe(`"${EMAIL_MARKER}"`)
    for (const keep of ['git@github.com:acme/app.git', 'hono@4.11.4', 'postgres:16@sha256:ce8115', '@nexgile/shared', 'x@localhost']) {
      expect(redactText(keep)).toBe(keep)
    }
  })

  test('a marker is left as it is (idempotent)', () => {
    const once = redactText(`mail ${EMAIL} with ${GHS}`)
    expect(redactText(once)).toBe(once)
    expect(findLeaks(once)).toEqual([])
  })
})

describe('the capture for the integration suite', () => {
  const dirs: string[] = []
  const saved = process.env[LOG_CAPTURE_FILE_VAR]
  afterEach(() => {
    if (saved === undefined) delete process.env[LOG_CAPTURE_FILE_VAR]
    else process.env[LOG_CAPTURE_FILE_VAR] = saved
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })

  test('a test logger appends each JSON line; development, production and pretty loggers never do', () => {
    const dir = mkdtempSync(join(tmpdir(), 'log-capture-'))
    dirs.push(dir)
    const file = join(dir, 'lines.jsonl')
    process.env[LOG_CAPTURE_FILE_VAR] = file
    const sink: string[] = []
    createLogger({ env: 'test', version: 'v', level: 'info', format: 'json', write: (l) => sink.push(l) }).child({ request_id: 'r-1' }).info('one')
    createLogger({ env: 'development', version: 'v', level: 'info', format: 'json', write: (l) => sink.push(l) }).info('two')
    createLogger({ env: 'production', version: 'v', level: 'info', format: 'json', write: (l) => sink.push(l) }).info('three')
    createLogger({ env: 'test', version: 'v', level: 'info', format: 'pretty', write: (l) => sink.push(l) }).info('four')
    expect(sink).toHaveLength(4)
    const captured = readFileSync(file, 'utf8').trim().split('\n')
    expect(captured).toEqual([sink[0]!])
    expect(JSON.parse(captured[0]!)).toMatchObject({ msg: 'one', request_id: 'r-1', env: 'test' })
  })

  test('a capture file that cannot be written never fails the logger', () => {
    process.env[LOG_CAPTURE_FILE_VAR] = join(tmpdir(), 'no-such-folder-ops04', 'x', 'lines.jsonl')
    const sink: string[] = []
    createLogger({ env: 'test', version: 'v', level: 'info', format: 'json', write: (l) => sink.push(l) }).info('still written')
    expect(sink).toHaveLength(1)
  })
})

const CAPTURED = process.env.NEXGILE_LOG_CAPTURE_CHECK

describe.if(!!CAPTURED)('every line the integration suite wrote (NEXGILE_LOG_CAPTURE_CHECK)', () => {
  // one line after the other: a run of all files writes more than 3 GB, which fit into no text
  test('is JSON with the required fields and holds no email or secret; no request has two access lines', async () => {
    expect(existsSync(CAPTURED!)).toBe(true)
    let count = 0
    let wrong = 0
    const problems: string[] = []
    const problem = (text: string) => void (++wrong <= 30 && problems.push(text))
    const accessBySpan = new Map<string, number>()
    for await (const line of createInterface({ input: createReadStream(CAPTURED!), crlfDelay: Infinity })) {
      if (line.length === 0) continue
      count++
      for (const p of checkLogLine(line)) problem(`${p}: ${line.slice(0, 200)}`)
      try {
        const entry = JSON.parse(line) as { event?: string; span_id?: string }
        if (entry.event === 'request' && entry.span_id) accessBySpan.set(entry.span_id, (accessBySpan.get(entry.span_id) ?? 0) + 1)
      } catch {
        // reported above
      }
    }
    for (const [span, times] of accessBySpan) if (times > 1) problem(`${times} access lines for the request of span ${span}`)
    console.log(`[logging] ${count} captured lines, ${accessBySpan.size} requests, ${wrong} problems`)
    expect(count).toBeGreaterThan(0)
    expect(problems).toEqual([])
  }, 30_000 + (CAPTURED && existsSync(CAPTURED) ? statSync(CAPTURED).size / 5_000 : 0))
})
