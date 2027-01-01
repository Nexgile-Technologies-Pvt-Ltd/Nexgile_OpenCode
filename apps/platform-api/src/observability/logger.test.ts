import { describe, expect, test } from 'bun:test'
import { buildTestApp } from '../../test/helpers/test-app.ts'
import { createCapturingLogger, createLogger, redactText } from './logger.ts'

const OPS04_REQUEST_FIELDS = ['ts', 'level', 'service', 'env', 'version', 'msg', 'request_id', 'route', 'method', 'status', 'duration_ms']

const CLASSIC_GHS = `ghs_${'A1b2C3d4E5'.repeat(3)}abcdef`
const STATELESS_GHS = 'ghs_1234567_eyJhbGciOiJSUzI1NiJ9.eyJpc3MiOiIxMjM0NTY3IiwiZXhwIjoxNzAwMDAwMDAwfQ.c2lnbmF0dXJlLXZhbHVlLXNpZ25lZA'

describe('logger', () => {
  test('every log line of a request carries the OPS-04 fields', async () => {
    const t = buildTestApp()
    await t.request('/healthz')
    await t.request('/missing')
    const lines = t.logs().filter((l) => l.event === 'request')
    expect(lines.length).toBe(2)
    for (const line of lines) {
      for (const field of OPS04_REQUEST_FIELDS) expect([field, line[field] !== undefined]).toEqual([field, true])
      expect(line.service).toBe('nexgile-platform-api')
      expect(line.env).toBe('test')
      expect(line.version).toBe('dev')
      expect(typeof line.duration_ms).toBe('number')
      expect(typeof line.status).toBe('number')
      expect(Number.isNaN(Date.parse(line.ts as string))).toBe(false)
      expect(line.trace_id).toMatch(/^[0-9a-f]{32}$/)
      expect(line.span_id).toMatch(/^[0-9a-f]{16}$/)
    }
  })

  test('the standard fields come first, in OPS-04 order, as snake_case', () => {
    const { logger, lines } = createCapturingLogger()
    logger.info('hello', { zeta: 1, request_id: 'r1', event: 'x', status: 200, org_id: 'o1' })
    expect(Object.keys(JSON.parse(lines[0] as string))).toEqual(['ts', 'level', 'service', 'env', 'version', 'msg', 'event', 'request_id', 'status', 'org_id', 'zeta'])
  })

  test('levels below the configured level are dropped', () => {
    const lines: string[] = []
    const logger = createLogger({ env: 'test', version: 'v', level: 'warn', format: 'json', write: (l) => lines.push(l) })
    logger.info('no')
    logger.warn('yes')
    logger.child({ a: 1 }).error('yes too')
    expect(lines.length).toBe(2)
    expect(logger.isLevelEnabled('debug')).toBe(false)
  })

  test('headers, cookies, CSRF tokens and token shapes never reach the captured output', async () => {
    const { logger, lines } = createCapturingLogger()
    logger.info(`call failed with ${CLASSIC_GHS} and ${STATELESS_GHS}`, {
      headers: {
        Authorization: 'Bearer ngp_xSecretPersonalToken123',
        Cookie: 'nexgile_session=cookie-secret-value',
        'X-CSRF-Token': 'csrf-secret-value',
        'X-Hub-Signature-256': 'sha256=hub-secret-value',
        'X-Gitlab-Token': 'gitlab-secret-value',
        'X-Api-Key': 'api-secret-value',
        Accept: 'application/json',
      },
      note: 'runner token nrb_runnerSecretValue and nrs_sessionSecretValue and ngs_serviceSecretValue',
      nested: { password: 'p@ss-secret', list: [`Bearer ${CLASSIC_GHS}`] },
      err: new Error(`failed for ${STATELESS_GHS}`),
    })
    const out = lines.join('\n')
    for (const secret of [
      'ngp_xSecretPersonalToken123',
      'cookie-secret-value',
      'csrf-secret-value',
      'hub-secret-value',
      'gitlab-secret-value',
      'api-secret-value',
      CLASSIC_GHS.slice(4),
      STATELESS_GHS.slice(4),
      'eyJhbGciOiJSUzI1NiJ9',
      'runnerSecretValue',
      'sessionSecretValue',
      'serviceSecretValue',
      'p@ss-secret',
    ]) {
      expect([secret, out.includes(secret)]).toEqual([secret, false])
    }
    const entry = JSON.parse(lines[0] as string) as { headers: Record<string, string> }
    expect(entry.headers.Accept).toBe('application/json')
    expect(entry.headers.Authorization).toBe('[REDACTED]')
  })

  test('OAuth access and refresh tokens and the codes of a sign-in (HND-06, CLI-1) are redacted in free text, in a redirect URI too', () => {
    const { logger, lines } = createCapturingLogger()
    const access = `ngat_${'A1b2'.repeat(10)}xyz`
    const refresh = `ngrt_${'C3d4'.repeat(10)}x-_`
    const code = `ngac_${'E5f6'.repeat(10)}abc`
    const device = `ngdc_${'G7h8'.repeat(10)}-_x`
    logger.info(`token answer ${access}`, { note: `rotated ${refresh}`, target: `http://localhost:6477/callback?code=${code}&state=s`, err: new Error(`bad ${code}, ${device}`) })
    const out = lines.join('\n')
    for (const secret of [access.slice(5), refresh.slice(5), code.slice(5), device.slice(5)]) expect([secret, out.includes(secret)]).toEqual([secret, false])
    expect(out).toContain('ngat_[REDACTED]')
    expect(out).toContain('state=s')
  })

  test('a real request with Authorization, Cookie and X-CSRF-Token logs none of their values', async () => {
    const t = buildTestApp()
    await t.request(`/healthz?token=abc`, {
      headers: { Authorization: 'Bearer ngp_xAbcdefSecret', Cookie: 'sid=cookie-value-123', 'X-CSRF-Token': 'csrf-value-123' },
    })
    const out = t.lines.join('\n')
    for (const secret of ['ngp_xAbcdefSecret', 'cookie-value-123', 'csrf-value-123']) expect(out).not.toContain(secret)
  })

  test('the access line of GET /healthz?token=… contains neither the parameter nor its value', async () => {
    // Not a hex value: `abc` turned up inside the line's random trace_id or span_id now and then
    const value = 'qzsecretvalue'
    const t = buildTestApp()
    await t.request(`/healthz?token=${value}`)
    const line = t.lines.find((l) => l.includes('"event":"request"')) as string
    expect(line).toBeTruthy()
    expect(line).not.toContain('token=')
    expect(line).not.toContain(value)
  })

  test('the ids of keys and secrets are kept (PLT-09); any other field named like a credential is still replaced', () => {
    const { logger, entries } = createCapturingLogger()
    logger.error('A secret or key failed to decrypt', {
      event: 'secret_decrypt_failed',
      secret_id: '0190a000-0000-7000-8000-000000000001',
      key_version: 2,
      kek_id: '1a2b3c4d',
      kek_ids: ['1a2b3c4d', '5e6f7a8b'],
      master_key_id: '9c0d1e2f',
      key_provider: 'local',
      secret_value: 'must-not-appear',
      api_key: 'must-not-appear-either',
    })
    const [line] = entries()
    expect(line).toMatchObject({ secret_id: '0190a000-0000-7000-8000-000000000001', key_version: 2, kek_id: '1a2b3c4d', kek_ids: ['1a2b3c4d', '5e6f7a8b'], master_key_id: '9c0d1e2f', key_provider: 'local' })
    expect(line?.secret_value).toBe('[REDACTED]')
    expect(line?.api_key).toBe('[REDACTED]')
  })

  test('a flag or a number is kept whatever its name is, at any depth; a text is not', () => {
    const { logger, entries } = createCapturingLogger()
    logger.info('platform-api starting', { event: 'startup', token_count: 3, config: { edge_secret_rotation: true, oauth_refresh_idle_days: 30, api_key: 'must-not-appear', list: [{ secret_set: false, secret: 'must-not-appear' }] } })
    expect(entries()[0]).toMatchObject({ token_count: 3, config: { edge_secret_rotation: true, oauth_refresh_idle_days: 30, api_key: '[REDACTED]', list: [{ secret_set: false, secret: '[REDACTED]' }] } })
  })

  test('redactText keeps the prefixes readable', () => {
    expect(redactText(CLASSIC_GHS)).toBe('ghs_[REDACTED]')
    expect(redactText(STATELESS_GHS)).toBe('ghs_[REDACTED]')
    // PLT-06: GitLab's tokens, the classic and the routable (dotted) form
    expect(redactText(`token glpat-${'x1Y2z3'.repeat(4)} here`)).toBe('token glpat-[REDACTED] here')
    expect(redactText(`glpat-${'Ab12'.repeat(7)}.01.0w1b2c3d4`)).toBe('glpat-[REDACTED]')
    expect(redactText(`https://nexgile:gldt-${'q'.repeat(20)}@gitlab.example.com/a.git`)).not.toContain('q'.repeat(20))
    // RPO-4: Bitbucket's access tokens and Atlassian's API tokens
    expect(redactText(`token ATCTT3xFf${'x1Y2_-z3'.repeat(4)}=1A2B3C4D here`)).toBe('token ATCTT[REDACTED] here')
    expect(redactText(`ATATT3xFf${'x1Y2z3'.repeat(4)}`)).toBe('ATATT[REDACTED]')
    expect(redactText('id nrb_abcdef12')).toBe('id nrb_[REDACTED]')
  })

  test('the signature of a signed object storage URL is redacted; the rest of the URL stays readable (PLT-17, PLT-19)', () => {
    const s3 = 'https://s3.example.com/b/k?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=0a1b2c3d4e5f60718293a4b5c6d7e8f9&X-Amz-Expires=900'
    expect(redactText(`PUT ${s3} failed`)).toBe('PUT https://s3.example.com/b/k?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=[REDACTED]&X-Amz-Expires=900 failed')
    expect(redactText('https://storage.googleapis.com/b/k?X-Goog-Expires=300&X-Goog-Signature=9f8e7d6c5b4a')).toBe('https://storage.googleapis.com/b/k?X-Goog-Expires=300&X-Goog-Signature=[REDACTED]')
    const sas = 'https://acct.blob.core.windows.net/c/k?sv=2023-11-03&sr=b&sp=r&sig=AbC%2Bd%2F9%3D&rscd=attachment'
    expect(redactText(`"${sas}"`)).toBe('"https://acct.blob.core.windows.net/c/k?sv=2023-11-03&sr=b&sp=r&sig=[REDACTED]&rscd=attachment"')
    expect(redactText('sig=kept because it is not in a query string')).toBe('sig=kept because it is not in a query string')
  })

  test('an unserialisable field never breaks logging', () => {
    const { logger, lines } = createCapturingLogger()
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    logger.info('cyclic', { data: cyclic, big: 10n })
    expect(lines.length).toBe(1)
    expect(lines[0]).toContain('[Circular]')
  })

  test('pretty format is one readable line', () => {
    const lines: string[] = []
    const logger = createLogger({ env: 'development', version: 'dev', level: 'info', format: 'pretty', write: (l) => lines.push(l) })
    logger.info('hello', { event: 'x', status: 200 })
    expect(lines[0]).toMatch(/^\d\d:\d\d:\d\d\.\d{3} INFO  hello event=x status=200$/)
  })
})
