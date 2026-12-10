/**
 * OPS-09 step 6: the Help menu's "Report a problem" draft (`report-problem.ts`), the tab's last request id
 * (`last-request-id.ts`) and the platform client's error handler that keeps it (`platform.ts`).
 *
 * - The draft goes to the support address only and has two fields, `subject` and `body`. The body holds the
 *   organisation id and workspace id of the current page, the last request id, the browser and the build's version,
 *   each on its own line under a label, and nothing else: no page address, no message text.
 * - Hostile values (`&`, `?`, `=`, `#`, `%`, line breaks, a `bcc` or `Bcc:` header, unicode line separators) stay
 *   inside the body, on their own line: they never add a recipient, a field or a header, or a line of their own.
 * - The platform client keeps the request id of every answer of 400 or more except a 401: from the error body, else the
 *   `X-Request-Id` header (a proxy's HTML error page).
 *
 * The menu in a browser (the item, its draft after a forced error, keyboard and axe) is apps/web/e2e/help-menu.e2e.ts.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { forgetRequestId, lastRequestId, MAX_REQUEST_ID_LENGTH, rememberRequestId } from '../last-request-id'
import { createWebPlatformClient } from '../platform'
import { draftValue, MAX_VALUE_LENGTH, REPORT_KEYS, reportBody, reportProblemHref, routeIds, type ReportContext } from '../report-problem'
import { ACME, errorAnswer, fakeFetch, IDS, meBody, type Answer } from './fake-fetch'

const SUPPORT = 'support@nexgile.com'
const WORKSPACE = '00000000-0000-4000-8000-0000000000d4'
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'
const REQUEST = 'req_01JF3Z8Q5V3M7K2N4P6R8T0W2Y'

const strings = en as Record<string, string>
/** i18next's `t` over en.json, with `{{name}}` interpolation. */
function t(key: string, values: Record<string, string> = {}): string {
  const text = strings[key]
  if (text === undefined) throw new Error(`no en.json key ${key}`)
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name] ?? '')
}

const FULL: ReportContext = { orgId: IDS.acme, workspaceId: WORKSPACE, requestId: REQUEST, userAgent: UA, release: '3f2a1c9' }

/** The draft's parts: recipient, its fields (in order) and the body's lines. */
function parse(href: string) {
  expect(href.startsWith('mailto:')).toBe(true)
  const query = href.indexOf('?')
  const to = href.slice('mailto:'.length, query)
  const fields = href.slice(query + 1).split('&').map((pair) => {
    const [name, value, ...rest] = pair.split('=')
    expect(rest).toEqual([])
    return [name!, decodeURIComponent(value!)] as const
  })
  const body = fields.find(([name]) => name === 'body')?.[1] ?? ''
  return { to, names: fields.map(([name]) => name), subject: fields.find(([name]) => name === 'subject')?.[1], lines: body.split('\r\n') }
}

const label = (key: keyof typeof REPORT_KEYS) => t(REPORT_KEYS[key])

afterEach(() => forgetRequestId())

describe('the draft', () => {
  test('to the support address, with a subject and a body that holds the ids, the browser and the version, and nothing else', () => {
    const href = reportProblemHref(SUPPORT, FULL, t)!
    const { to, names, subject, lines } = parse(href)
    expect(to).toBe(SUPPORT)
    expect(names).toEqual(['subject', 'body'])
    expect(subject).toBe('A problem with Nexgile Code')
    expect(lines).toEqual([
      en['web.help.report.intro'],
      '',
      '',
      '',
      '--',
      en['web.help.report.details'],
      `Organisation id: ${IDS.acme}`,
      `Workspace id: ${WORKSPACE}`,
      `Reference of the last error: ${REQUEST}`,
      `Browser: ${UA}`,
      'App version: 3f2a1c9',
    ])
    // RFC 6068: spaces are %20 (never +), line breaks %0D%0A, and nothing outside the unreserved set is left as is
    const raw = href.slice(href.indexOf('?') + 1)
    expect(raw).not.toContain('+')
    expect(raw).toContain('%0D%0A')
    expect(/^subject=[A-Za-z0-9%\-_.!~*'()]+&body=[A-Za-z0-9%\-_.!~*'()]+$/.test(raw)).toBe(true)
  })

  test('a value it does not have leaves its line out', () => {
    const { lines } = parse(reportProblemHref(SUPPORT, { userAgent: UA, release: 'dev' }, t)!)
    expect(lines.slice(6)).toEqual([`Browser: ${UA}`, 'App version: dev'])
    expect(lines.join('\n')).not.toContain(label('orgId'))
    expect(lines.join('\n')).not.toContain(label('requestId'))
    expect(parse(reportProblemHref(SUPPORT, {}, t)!).lines).toHaveLength(6)
    expect(parse(reportProblemHref(SUPPORT, { orgId: '', workspaceId: '   ', requestId: null }, t)!).lines).toHaveLength(6)
  })

  test('a hostile request id stays inside the body, on its own line: no recipient, field or header is added', () => {
    const hostile = [
      'req_1&cc=attacker@evil.example',
      'req_1?bcc=attacker@evil.example',
      'req_1&body=replaced',
      'req_1\r\nBcc: attacker@evil.example',
      'req_1\nTo: attacker@evil.example\n\nInjected line',
      'req_1%0D%0ABcc:%20attacker@evil.example',
      'req_1%26cc%3Dattacker%40evil.example',
      'req_1#fragment=1',
      'req_1 = \u2028Cc: attacker@evil.example\u2029',
      'req_1\u0000\u0007\u001b[31m\u007f\u0085',
      '"><script>alert(1)</script>',
    ]
    for (const requestId of hostile) {
      const href = reportProblemHref(SUPPORT, { ...FULL, requestId }, t)!
      const { to, names, lines } = parse(href)
      expect([requestId, to]).toEqual([requestId, SUPPORT])
      expect([requestId, names]).toEqual([requestId, ['subject', 'body']])
      expect([requestId, href.split('?').length]).toEqual([requestId, 2])
      expect([requestId, href.split('&').length]).toEqual([requestId, 2])
      expect([requestId, /[\r\n\u2028\u2029]/.test(href)]).toEqual([requestId, false])
      // The same 11 lines, with the id on the one line that starts with its label
      expect([requestId, lines.length]).toEqual([requestId, 11])
      const line = lines.find(item => item.startsWith(`${label('requestId')}: `))!
      expect([requestId, line]).toEqual([requestId, `${label('requestId')}: ${draftValue(requestId)}`])
      expect([requestId, lines.filter(item => /^(to|cc|bcc|subject|body):/i.test(item.trim()))]).toEqual([requestId, []])
      expect([requestId, lines.filter(item => item.includes('Injected line') && !item.startsWith(label('requestId')))]).toEqual([requestId, []])
    }
  })

  test('hostile values in every other field stay inside the body too', () => {
    const evil = 'x&cc=attacker@evil.example?bcc=a@evil.example\r\nBcc: attacker@evil.example'
    const href = reportProblemHref(SUPPORT, { orgId: evil, workspaceId: evil, requestId: evil, userAgent: evil, release: evil }, t)!
    const { to, names, lines } = parse(href)
    expect(to).toBe(SUPPORT)
    expect(names).toEqual(['subject', 'body'])
    expect(lines).toHaveLength(11)
    expect(lines.slice(6).every(item => item.endsWith(`: ${draftValue(evil)}`))).toBe(true)
  })

  test('each value is cut to 256 characters, so the address stays short enough for mail clients', () => {
    const long = 'a'.repeat(5000)
    const { lines } = parse(reportProblemHref(SUPPORT, { requestId: long, userAgent: long }, t)!)
    expect(lines[6]).toBe(`${label('requestId')}: ${'a'.repeat(MAX_VALUE_LENGTH)}`)
    expect(reportProblemHref(SUPPORT, { ...FULL, userAgent: long, requestId: long, orgId: long, workspaceId: long, release: long }, t)!.length).toBeLessThan(2000)
  })

  test('only to one plain support address: anything else gives no draft', () => {
    expect(parse(reportProblemHref(`mailto:${SUPPORT}`, FULL, t)!).to).toBe(SUPPORT)
    for (const address of ['', 'support', `${SUPPORT}?bcc=a@evil.example`, `${SUPPORT},a@evil.example`, `${SUPPORT}\r\nBcc: a@evil.example`, 'javascript:alert(1)']) {
      expect([address, reportProblemHref(address, FULL, t)]).toEqual([address, null])
    }
  })

  test('the body names no page address or message text: only the labelled values', () => {
    const body = reportBody(FULL, t)
    for (const value of Object.values(FULL)) expect(body).toContain(value!)
    expect(body).not.toContain('/o/')
    expect(body).not.toContain('http')
    expect(body.split('\r\n').slice(6).map(line => line.slice(0, line.indexOf(':')))).toEqual(['Organisation id', 'Workspace id', 'Reference of the last error', 'Browser', 'App version'])
  })
})

describe('the ids of the current page', () => {
  const orgIdOf = (slug: string) => (slug === ACME.slug ? ACME.orgId : undefined)

  test('a workspace page gives the organisation and the workspace; its creation tab too', () => {
    expect(routeIds(`/o/${ACME.slug}/agents/w/${WORKSPACE}`, orgIdOf)).toEqual({ orgId: ACME.orgId, workspaceId: WORKSPACE })
    expect(routeIds(`/o/${ACME.slug}/agents/w/${WORKSPACE}/creation`, orgIdOf)).toEqual({ orgId: ACME.orgId, workspaceId: WORKSPACE })
    expect(routeIds(`/o/${ACME.slug}/agents/w/${WORKSPACE}/`, orgIdOf)).toEqual({ orgId: ACME.orgId, workspaceId: WORKSPACE })
  })

  test('another organisation page gives the organisation only, never the rest of the address', () => {
    for (const path of [`/o/${ACME.slug}`, `/o/${ACME.slug}/agents`, `/o/${ACME.slug}/settings/members`, `/o/${ACME.slug}/specs/p/secret-launch/documents/plan`]) {
      expect([path, routeIds(path, orgIdOf)]).toEqual([path, { orgId: ACME.orgId }])
    }
  })

  test('an organisation the person is not a member of, or a page of no organisation, gives none', () => {
    for (const path of ['/o/someone-else/agents', `/o/someone-else/agents/w/${WORKSPACE}`, '/', '/account', '/inbox', '/sign-in', '/legal/terms', `/o/%E0%A4%A/agents`]) {
      const ids = routeIds(path, orgIdOf)
      expect([path, ids.orgId]).toEqual([path, undefined])
    }
    // The workspace's id is the page's own: kept with an unknown organisation, so support can still find it
    expect(routeIds(`/o/someone-else/agents/w/${WORKSPACE}`, orgIdOf)).toEqual({ workspaceId: WORKSPACE })
  })
})

describe('the last request id', () => {
  test('keeps the latest string, trimmed; ignores blanks, non-strings and values too long for an id', () => {
    expect(lastRequestId()).toBeNull()
    rememberRequestId('req_a')
    rememberRequestId('  req_b  ')
    expect(lastRequestId()).toBe('req_b')
    for (const ignored of [undefined, null, 42, {}, '', '   ', 'x'.repeat(MAX_REQUEST_ID_LENGTH + 1)]) rememberRequestId(ignored)
    expect(lastRequestId()).toBe('req_b')
    rememberRequestId('y'.repeat(MAX_REQUEST_ID_LENGTH))
    expect(lastRequestId()).toBe('y'.repeat(MAX_REQUEST_ID_LENGTH))
    forgetRequestId()
    expect(lastRequestId()).toBeNull()
  })

  test('the platform client keeps the id of every failed answer except a 401, from the body or else the header', async () => {
    let next: Answer = { status: 200, body: meBody() }
    const { fetch, requests } = fakeFetch(() => next)
    const unauthorized: Array<string | null> = []
    let suspended = 0
    const client = createWebPlatformClient({ onUnauthorized: url => void unauthorized.push(url), onOrgSuspended: () => void (suspended += 1), fetch })
    const answer = async (given: Answer): Promise<string | null> => {
      next = given
      await client.call('me.get', {}).catch(() => {})
      return lastRequestId()
    }

    expect(await answer({ status: 200, body: meBody() })).toBeNull()
    expect(await answer({ status: 404, body: { error: { code: 'not_found', message: 'nope', requestId: 'req_body_404' } } })).toBe('req_body_404')
    // A 401 is the session's: it keeps the id of the error before it
    expect(await answer({ status: 401, body: { error: { code: 'unauthenticated', message: 'signed out', requestId: 'req_401' } } })).toBe('req_body_404')
    expect(unauthorized).toEqual([null])
    // The body's id wins over the header's, as PlatformApiError reads it
    expect(await answer({ ...errorAnswer(500, 'internal'), headers: { 'x-request-id': 'req_header_500' } })).toBe('req_test_1')
    // A proxy's HTML page: the header's
    expect(await answer({ status: 409, body: '<html>Conflict</html>', headers: { 'content-type': 'text/html', 'x-request-id': 'req_proxy_409' } })).toBe('req_proxy_409')
    // An error with neither keeps the one before it
    expect(await answer({ status: 400, body: '<html>Bad request</html>', headers: { 'content-type': 'text/html' } })).toBe('req_proxy_409')
    // An answer the session handles (403 org_suspended) still names the request
    expect(await answer({ status: 403, body: { error: { code: 'org_suspended', message: 'suspended', requestId: 'req_403' } } })).toBe('req_403')
    expect(suspended).toBe(1)
    // A hostile id is kept as it came (the draft encodes it); a success changes nothing
    expect(await answer({ status: 422, body: { error: { code: 'validation_failed', message: 'x', requestId: 'req&cc=a@evil.example' } } })).toBe('req&cc=a@evil.example')
    expect(await answer({ status: 200, body: meBody() })).toBe('req&cc=a@evil.example')
    // One request each: 500, 4xx and 403 are not retried
    expect(requests.length).toBe(9)
  })
})
