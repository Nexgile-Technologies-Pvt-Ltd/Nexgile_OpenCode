/**
 * The OAuth probe's own parts (scripts/oauth-probe.ts, HND-06's manual check): arguments, masking, the callback's
 * checks and the browser command. oauth.integration.ts runs the whole probe against the authorization server, and this
 * file runs it against servers that refuse or never answer.
 */
import { describe, expect, test } from 'bun:test'
import { maskToken, maskTokenResponse, openCommand, parseOAuthProbeArgs, readCallback, runOAuthProbe, UsageError } from '../scripts/oauth-probe.ts'

const TOKEN = (prefix: string) => `${prefix}${'A'.repeat(43)}`

describe('parseOAuthProbeArgs', () => {
  test("the local stack's MCP endpoint, both scopes, any free port, the browser and 300 s by default", () => {
    expect(parseOAuthProbeArgs([])).toEqual({ base: 'http://localhost:5180', resource: 'http://localhost:5180/mcp', scope: 'specs:read specs:write', port: 0, open: true, timeoutMs: 300_000 })
  })

  test('--resource gives the base its origin unless --base is set; --no-open only prints the address', () => {
    expect(parseOAuthProbeArgs(['--resource', 'https://specs.example.com/mcp'])).toMatchObject({ base: 'https://specs.example.com', resource: 'https://specs.example.com/mcp' })
    expect(parseOAuthProbeArgs(['--resource', 'https://specs.example.com/mcp', '--base', 'https://auth.example.com/'])).toMatchObject({ base: 'https://auth.example.com' })
    expect(parseOAuthProbeArgs(['--no-open', '--scope', 'specs:read', '--port', '8765', '--timeout-seconds', '10'])).toMatchObject({ open: false, scope: 'specs:read', port: 8765, timeoutMs: 10_000 })
  })

  test('an unknown flag, a flag without a value, a non-http address or a value out of range is a usage error', () => {
    for (const argv of [
      ['--verbose'],
      ['--resource'],
      ['--resource', '--no-open'],
      ['--resource', 'ftp://example.com/mcp'],
      ['--resource', 'not a url'],
      ['--base', 'http://localhost:5180/?x=1'],
      ['--scope', 'specs:read  specs:write'],
      ['--scope', 'specs"read'],
      ['--port', '65536'],
      ['--port', '-1'],
      ['--timeout-seconds', '9'],
      ['--timeout-seconds', '3601'],
      ['--timeout-seconds', '1.5'],
    ]) expect(() => parseOAuthProbeArgs(argv), argv.join(' ')).toThrow(UsageError)
  })
})

describe('masking', () => {
  test('a token is its prefix and length, never its value', () => {
    expect(maskToken(TOKEN('ngat_'))).toBe('ngat_… (48 characters)')
    expect(maskToken('opaque-without-prefix')).toBe('… (21 characters)')
    expect(maskToken('averyveryverylongprefix_value')).toBe('… (29 characters)')
  })

  test("every *_token field and any string shaped like one of ours is masked; the rest is kept", () => {
    const masked = maskTokenResponse({ access_token: TOKEN('ngat_'), refresh_token: TOKEN('ngrt_'), id_token: 'x.y.z', token_type: 'Bearer', expires_in: 3600, scope: 'specs:read', note: TOKEN('ngac_') })
    expect(masked).toEqual({ access_token: 'ngat_… (48 characters)', refresh_token: 'ngrt_… (48 characters)', id_token: '… (5 characters)', token_type: 'Bearer', expires_in: 3600, scope: 'specs:read', note: 'ngac_… (48 characters)' })
    expect(JSON.stringify(masked)).not.toContain('A'.repeat(20))
  })
})

describe('readCallback', () => {
  const expected = { state: 's1', issuer: 'http://localhost:5180', issRequired: true }
  const q = (fields: Record<string, string>) => new URLSearchParams(fields)

  test('the code, when state and iss are the ones expected', () => {
    expect(readCallback(q({ code: 'ngac_x', state: 's1', iss: 'http://localhost:5180' }), expected)).toEqual({ kind: 'code', code: 'ngac_x' })
    expect(readCallback(q({ code: 'ngac_x', state: 's1' }), { ...expected, issRequired: false })).toEqual({ kind: 'code', code: 'ngac_x' })
  })

  test("Cancel (access_denied), another state, another or a missing iss, or no code is refused, and the reason holds no code", () => {
    expect(readCallback(q({ error: 'access_denied', error_description: 'The person did not allow it', state: 's1' }), expected)).toEqual({ kind: 'refused', reason: 'the server answered access_denied: The person did not allow it' })
    const callbacks: Array<Record<string, string>> = [
      { code: 'ngac_secret', state: 's2', iss: 'http://localhost:5180' },
      { code: 'ngac_secret', state: 's1', iss: 'https://evil.example' },
      { code: 'ngac_secret', state: 's1' },
      { state: 's1', iss: 'http://localhost:5180' },
    ]
    for (const fields of callbacks) {
      const result = readCallback(q(fields), expected)
      expect(result.kind).toBe('refused')
      expect(result.reason).not.toContain('ngac_secret')
    }
  })
})

test("the browser is opened with each system's own opener", () => {
  expect(openCommand('http://x/', 'darwin')).toEqual(['open', 'http://x/'])
  expect(openCommand('http://x/', 'linux')).toEqual(['xdg-open', 'http://x/'])
  expect(openCommand('http://x/', 'win32')).toEqual(['rundll32', 'url.dll,FileProtocolHandler', 'http://x/'])
})

describe('runOAuthProbe against servers that refuse or never answer', () => {
  const base = 'http://as.example.test'
  const options = { base, resource: `${base}/mcp`, scope: 'specs:read', port: 0, open: true, timeoutMs: 10_000 }
  const metadata = { issuer: base, authorization_endpoint: `${base}/authorize`, token_endpoint: `${base}/token`, registration_endpoint: `${base}/register`, authorization_response_iss_parameter_supported: true }
  const server = (answers: Record<string, () => Response>) =>
    (async (input: string | URL | Request) => {
      const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).pathname
      return (answers[path] ?? (() => new Response('{}', { status: 404 })))()
    }) as unknown as typeof fetch
  const ok = (body: unknown, status = 200) => () => Response.json(body, { status })
  const run = async (answers: Record<string, () => Response>, open: (url: string) => Promise<void>, over: Partial<typeof options> = {}) => {
    const lines: string[] = []
    const code = await runOAuthProbe({ ...options, ...over }, { out: line => lines.push(line), fetch: server(answers), open })
    return { code, text: lines.join('\n') }
  }
  const never = async () => {}

  test('no metadata, another issuer, or no registration endpoint: exit 1 before anything is registered', async () => {
    expect(await run({}, never)).toMatchObject({ code: 1, text: expect.stringContaining('without the metadata of an authorization server') })
    expect(await run({ '/.well-known/oauth-authorization-server': ok({ ...metadata, issuer: 'http://other.test' }) }, never)).toMatchObject({ code: 1, text: expect.stringContaining('names the issuer http://other.test') })
    expect(await run({ '/.well-known/oauth-authorization-server': ok({ ...metadata, registration_endpoint: undefined }) }, never)).toMatchObject({ code: 1, text: expect.stringContaining('no client registration') })
  })

  test('registration turned off (503 temporarily_unavailable): exit 1 with the error', async () => {
    const result = await run({ '/.well-known/oauth-authorization-server': ok(metadata), '/register': ok({ error: 'temporarily_unavailable', error_description: 'Client registration is turned off for now' }, 503) }, never)
    expect(result).toEqual({ code: 1, text: expect.stringContaining('registration answered 503 temporarily_unavailable: Client registration is turned off for now') })
  })

  const registered = { '/.well-known/oauth-authorization-server': ok(metadata), '/register': ok({ client_id: 'ngc_probe' }, 201) }
  /** A browser step that answers the probe's callback with `fields` (plus the state the probe sent). */
  const browser = (fields: (asked: URL) => Record<string, string>) => async (url: string) => {
    const asked = new URL(url)
    await fetch(`${asked.searchParams.get('redirect_uri')}?${new URLSearchParams(fields(asked))}`)
  }

  test('Cancel on the consent page (access_denied): exit 1, and the authorize address asks for PKCE S256 and the resource', async () => {
    let asked: URL | null = null
    const result = await run(registered, browser(a => ((asked = a), { error: 'access_denied', state: a.searchParams.get('state')!, iss: base })))
    expect(result.code).toBe(1)
    expect(result.text).toContain('the server answered access_denied')
    expect([asked!.searchParams.get('code_challenge_method'), asked!.searchParams.get('resource'), asked!.searchParams.get('client_id'), asked!.searchParams.get('scope')]).toEqual(['S256', `${base}/mcp`, 'ngc_probe', 'specs:read'])
    expect(asked!.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
  })

  test('a callback with another iss is refused before the code is exchanged', async () => {
    let exchanged = false
    const answers = { ...registered, '/token': () => ((exchanged = true), Response.json({})) }
    const result = await run(answers, browser(a => ({ code: TOKEN('ngac_'), state: a.searchParams.get('state')!, iss: 'https://evil.example' })))
    expect([result.code, exchanged]).toEqual([1, false])
    expect(result.text).not.toContain(TOKEN('ngac_'))
  })

  test('a refused exchange: exit 1 with the error; nothing printed holds the code', async () => {
    const answers = { ...registered, '/token': ok({ error: 'invalid_grant', error_description: 'The code was used or expired' }, 400) }
    const result = await run(answers, browser(a => ({ code: TOKEN('ngac_'), state: a.searchParams.get('state')!, iss: base })))
    expect(result.code).toBe(1)
    expect(result.text).toContain('the token endpoint answered 400 invalid_grant: The code was used or expired')
    expect(result.text).not.toContain(TOKEN('ngac_'))
  })

  test('no answer from the browser within the timeout: exit 2', async () => {
    const result = await run(registered, never, { timeoutMs: 50 })
    expect(result.code).toBe(2)
    expect(result.text).toContain('no answer from the browser within 0.05 s')
  })

  test('--no-open never calls the browser step', async () => {
    let opened = false
    const result = await run(registered, async () => void (opened = true), { open: false, timeoutMs: 50 })
    expect([result.code, opened]).toEqual([2, false])
  })
})
