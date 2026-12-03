/**
 * The OAuth probe (HND-06's manual check): signs in to platform-api's authorization server as a new MCP client would,
 * through the browser, and prints the token response with every token masked. It reads no platform-api settings, so it
 * runs from any folder:
 *
 *   bun apps/platform-api/scripts/oauth-probe.ts [--resource <url>] [--base <url>] [--scope "<scopes>"] [--port <n>]
 *     [--no-open] [--timeout-seconds <s>]
 *
 * 1. Reads `<base>/.well-known/oauth-authorization-server` (RFC 8414). `--base` defaults to the origin of
 *    `--resource`, which defaults to `http://localhost:5180/mcp` (the local stack's MCP endpoint).
 * 2. Listens on `http://127.0.0.1:<port>/callback` (`--port`, default any free port) and registers itself there as
 *    "Nexgile OAuth probe" (RFC 7591, a public client: no secret).
 * 3. Opens the authorize address (PKCE S256, a random `state`, the resource) in the default browser, and prints it in
 *    case the browser did not open (`--no-open` only prints it). The person signs in and answers the consent page.
 * 4. Checks the callback's `state` and `iss` (RFC 9207), exchanges the code, and prints "Signed in" and the token
 *    response: each token as its prefix and length only, never its value.
 *
 * Exit codes: 0 signed in; 1 refused (Cancel on the consent page, an error answer, a wrong `state` or `iss`) or the
 * server could not be reached; 2 no answer from the browser within `--timeout-seconds` (default 300); 64 usage.
 * Nothing it prints holds a token, the code or the code verifier.
 */
import { createHash, randomBytes } from 'node:crypto'

export const OAUTH_PROBE_NAME = 'Nexgile OAuth probe'

export const OAUTH_PROBE_USAGE = `Usage:
  bun apps/platform-api/scripts/oauth-probe.ts [--resource <url>] [--base <url>] [--scope "<scopes>"] [--port <0..65535>]
    [--no-open] [--timeout-seconds <10..3600>]`

export interface OAuthProbeOptions {
  /** The authorization server's issuer, without a trailing slash. */
  base: string
  resource: string
  scope: string
  /** The callback server's port; 0 is any free port. */
  port: number
  open: boolean
  timeoutMs: number
}

export class UsageError extends Error {}

const DEFAULT_RESOURCE = 'http://localhost:5180/mcp'

function httpUrl(flag: string, value: string): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new UsageError(`${flag} must be an http or https address`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new UsageError(`${flag} must be an http or https address`)
  return url
}

function wholeNumber(flag: string, value: string, min: number, max: number): number {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) throw new UsageError(`${flag} must be a whole number from ${min} to ${max}`)
  return Number(value)
}

/** `--name value` pairs and `--no-open`; throws `UsageError` for an unknown flag, a missing value or a value out of range. */
export function parseOAuthProbeArgs(argv: readonly string[]): OAuthProbeOptions {
  const withValue = new Set(['--resource', '--base', '--scope', '--port', '--timeout-seconds'])
  const values = new Map<string, string>()
  let open = true
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!
    if (flag === '--no-open') {
      open = false
      continue
    }
    if (!withValue.has(flag)) throw new UsageError(`unknown argument ${flag}`)
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) throw new UsageError(`${flag} needs a value`)
    values.set(flag, value)
    i++
  }
  const resource = httpUrl('--resource', values.get('--resource') ?? DEFAULT_RESOURCE)
  const base = values.has('--base') ? httpUrl('--base', values.get('--base')!) : new URL(resource.origin)
  if (base.search || base.hash) throw new UsageError('--base must have no query or fragment')
  const scope = (values.get('--scope') ?? 'specs:read specs:write').trim()
  if (!/^[\x21\x23-\x5b\x5d-\x7e]+( [\x21\x23-\x5b\x5d-\x7e]+)*$/.test(scope)) throw new UsageError('--scope must be scopes separated by single spaces')
  return {
    base: base.href.replace(/\/+$/, ''),
    resource: resource.href,
    scope,
    port: values.has('--port') ? wholeNumber('--port', values.get('--port')!, 0, 65535) : 0,
    open,
    timeoutMs: (values.has('--timeout-seconds') ? wholeNumber('--timeout-seconds', values.get('--timeout-seconds')!, 10, 3600) : 300) * 1000,
  }
}

/** A token's prefix (up to its first `_`) and length, never its value: `ngat_… (48 characters)`. */
export function maskToken(value: string): string {
  const cut = value.indexOf('_')
  const prefix = cut > 0 && cut <= 8 ? value.slice(0, cut + 1) : ''
  return `${prefix}… (${value.length} characters)`
}

/** The token endpoint's answer with every `*_token` field masked (and any other string that looks like a token). */
export function maskTokenResponse(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(body).map(([key, value]) => [key, typeof value === 'string' && (key.endsWith('_token') || /^ng[a-z]{2}_[A-Za-z0-9_-]{20,}$/.test(value)) ? maskToken(value) : value]),
  )
}

export interface CallbackResult {
  kind: 'code' | 'refused'
  /** The authorization code (kind `code`); never printed. */
  code?: string
  /** Why the callback is refused: the server's `error` (and description), or a wrong `state` or `iss`. */
  reason?: string
}

/** Reads the callback's query: an `error` answer, then `state`, then `iss` (required when the server says it sends it). */
export function readCallback(query: URLSearchParams, expected: { state: string; issuer: string; issRequired: boolean }): CallbackResult {
  const error = query.get('error')
  if (error) {
    const description = query.get('error_description')
    return { kind: 'refused', reason: `the server answered ${error}${description ? `: ${description}` : ''}` }
  }
  if (query.get('state') !== expected.state) return { kind: 'refused', reason: 'the callback has another state than the one sent (a request this probe did not start)' }
  const iss = query.get('iss')
  if (iss !== null ? iss !== expected.issuer : expected.issRequired) return { kind: 'refused', reason: `the callback names another issuer (${iss ?? 'none'}) than ${expected.issuer}` }
  const code = query.get('code')
  if (!code) return { kind: 'refused', reason: 'the callback has no code' }
  return { kind: 'code', code }
}

/** The command that opens an address in the default browser on this operating system. */
export function openCommand(url: string, platform: NodeJS.Platform = process.platform): string[] {
  if (platform === 'darwin') return ['open', url]
  if (platform === 'win32') return ['rundll32', 'url.dll,FileProtocolHandler', url]
  return ['xdg-open', url]
}

async function openInBrowser(url: string): Promise<void> {
  try {
    const child = Bun.spawn(openCommand(url), { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' })
    await child.exited
  } catch {
    // No opener on this machine: the address is printed
  }
}

const CALLBACK_PAGE = (title: string, text: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1><p>${text}</p></body></html>`

export interface OAuthProbeIo {
  out: (line: string) => void
  /** Opens the authorize address (the default browser, or a test's browser step). */
  open?: (url: string) => Promise<void>
  fetch?: typeof fetch
}

interface ServerMetadata {
  issuer: string
  authorization_endpoint: string
  token_endpoint: string
  registration_endpoint?: string
  authorization_response_iss_parameter_supported?: boolean
}

class Refused extends Error {}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>
}

function refusal(what: string, res: Response, body: Record<string, unknown>): Refused {
  const error = typeof body.error === 'string' ? ` ${body.error}` : ''
  const description = typeof body.error_description === 'string' ? `: ${body.error_description}` : ''
  return new Refused(`${what} answered ${res.status}${error}${description}`)
}

/** Runs the probe; returns the exit code. */
export async function runOAuthProbe(o: OAuthProbeOptions, io: OAuthProbeIo): Promise<number> {
  const doFetch = io.fetch ?? fetch
  const open = io.open ?? openInBrowser
  let server: ReturnType<typeof Bun.serve> | null = null
  const timer: { id?: ReturnType<typeof setTimeout> } = {}
  try {
    io.out(OAUTH_PROBE_NAME)
    const metaRes = await doFetch(`${o.base}/.well-known/oauth-authorization-server`, { headers: { accept: 'application/json' } })
    const meta = (await json(metaRes)) as Partial<ServerMetadata>
    if (metaRes.status !== 200 || !meta.issuer || !meta.authorization_endpoint || !meta.token_endpoint) throw new Refused(`${o.base}/.well-known/oauth-authorization-server answered ${metaRes.status} without the metadata of an authorization server`)
    if (meta.issuer !== o.base) throw new Refused(`the metadata names the issuer ${meta.issuer}, not ${o.base}`)
    if (!meta.registration_endpoint) throw new Refused('the server offers no client registration (registration_endpoint)')
    io.out(`issuer: ${meta.issuer}`)

    let settle: (result: CallbackResult) => void = () => {}
    const answered = new Promise<CallbackResult>(resolve => (settle = resolve))
    const state = randomBytes(16).toString('base64url')
    const expected = { state, issuer: meta.issuer, issRequired: meta.authorization_response_iss_parameter_supported === true }
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: o.port,
      fetch(req) {
        const url = new URL(req.url)
        if (url.pathname !== '/callback') return new Response('Not found', { status: 404 })
        const result = readCallback(url.searchParams, expected)
        settle(result)
        return result.kind === 'code'
          ? new Response(CALLBACK_PAGE('Signed in', 'The probe got the answer. You can close this tab and go back to the terminal.'), { headers: { 'content-type': 'text/html; charset=utf-8' } })
          : new Response(CALLBACK_PAGE('Not signed in', 'The probe did not get a sign-in. The terminal says why.'), { status: 400, headers: { 'content-type': 'text/html; charset=utf-8' } })
      },
    })
    const redirectUri = `http://127.0.0.1:${server.port}/callback`

    const regRes = await doFetch(meta.registration_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ client_name: OAUTH_PROBE_NAME, software_id: 'nexgile-oauth-probe', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }),
    })
    const reg = await json(regRes)
    if (regRes.status !== 201 || typeof reg.client_id !== 'string') throw refusal('registration', regRes, reg)
    const clientId = reg.client_id
    io.out(`registered: client ${clientId}, callback ${redirectUri}`)

    const verifier = randomBytes(48).toString('base64url')
    const authorize = new URL(meta.authorization_endpoint)
    for (const [key, value] of Object.entries({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      state,
      scope: o.scope,
      resource: o.resource,
    })) authorize.searchParams.set(key, value)
    io.out(`sign in and answer the consent page in your browser${o.open ? ' (open this address if it did not open)' : ''}:`)
    io.out(`  ${authorize.href}`)
    io.out(`waiting for the browser (at most ${o.timeoutMs / 1000} s)…`)
    const timedOut = new Promise<'timeout'>(resolve => (timer.id = setTimeout(() => resolve('timeout'), o.timeoutMs)))
    if (o.open) void open(authorize.href).catch(() => {})
    const result = await Promise.race([answered, timedOut])
    if (result === 'timeout') {
      io.out(`no answer from the browser within ${o.timeoutMs / 1000} s`)
      return 2
    }
    if (result.kind !== 'code') throw new Refused(result.reason!)

    const tokenRes = await doFetch(meta.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: result.code!, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier, resource: o.resource }).toString(),
    })
    const tokens = await json(tokenRes)
    if (tokenRes.status !== 200) throw refusal('the token endpoint', tokenRes, tokens)
    io.out('Signed in')
    io.out(JSON.stringify(maskTokenResponse(tokens), null, 2))
    return 0
  } catch (err) {
    io.out(`probe failed: ${err instanceof Refused ? err.message : err instanceof Error ? err.message : String(err)}`)
    return 1
  } finally {
    clearTimeout(timer.id)
    server?.stop(true)
  }
}

if (import.meta.main) {
  let code: number
  try {
    code = await runOAuthProbe(parseOAuthProbeArgs(process.argv.slice(2)), { out: line => console.log(line) })
  } catch (err) {
    if (!(err instanceof UsageError)) throw err
    console.error(`${err.message}\n${OAUTH_PROBE_USAGE}`)
    code = 64
  }
  process.exit(code)
}
