/**
 * OPS-04: infra/observability/scan-logs.ts finds every shape OPS-04 lists in JSON lines, text, gzip, binary and very long
 * lines, never flags the services' redaction markers or look-alikes, never prints a match, honours --since, and exits 1
 * with findings, 0 without, 2 on a usage error or an environment whose log store is not there yet.
 *
 * OPS-07 step 6: redaction.ts's other secret shapes, the seeded chat content, the canary, and the seeded `@….test`
 * addresses allowed only in a local run's tool output; a seeded address a test logs in a service's output fails.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { FAKE_LLM_REPLY } from '../../dev/fake-llm-config.ts'
import { SEED_CONTENT, SEED_PROMPTS } from '../../dev/seed/seed-content.ts'
import { isSeedAddress, isServiceLine, lokiLines, parseDuration, scanLoki, scanPaths, SERVICE_OUTPUT } from '../scan-logs.ts'

const SCRIPT = resolve(import.meta.dir, '..', 'scan-logs.ts')
const j = (...parts: string[]) => parts.join('')
/** Built at run time, so the repository holds no token or address. */
const SECRETS = {
  email: j('jane.doe', '@', 'example.org'),
  ghs: j('gh', 's_', 'A1b2C3d4E5'.repeat(3), 'abcdef'),
  ghp: j('gh', 'p_', 'Z'.repeat(36)),
  gho: j('gh', 'o_', 'Y'.repeat(36)),
  pat: j('github', '_pat_', '11ABC', 'x'.repeat(30)),
  ant: j('sk', '-ant-', 'api03-', 'k'.repeat(40)),
  sk: j('sk', '-proj-', 'a1'.repeat(16)),
  bearer: j('Bear', 'er ', 'abcdefgh12345678'),
  jwt: j('ey', 'JhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0In0', '.', 'c2lnbmF0dXJl'),
}

const root = mkdtempSync(join(tmpdir(), 'scan-logs-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const clean = [
  JSON.stringify({ ts: new Date().toISOString(), level: 'info', msg: 'invited [REDACTED_EMAIL] with ghs_[REDACTED]', note: '[redacted:email] [redacted:github-token]' }),
  JSON.stringify({ ts: new Date().toISOString(), level: 'warn', msg: 'Authorization: Bearer [REDACTED] and Bearer [redacted:bearer]' }),
  'task-1234567890123456789 disk-usage-9999999999999999 0190a000-0000-7000-8000-000000000001',
  'git@github.com:acme/app.git react@18.3.1 nexgile/runner@sha256:ce81150802644ddfac1db4da9e63be6f2a3818aa6ee98a7a28838aeea65dc37a',
  'base64 blob QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo= eyJ alone',
  'set jwt.filer_signing.key to require an admin Bearer token; Bearer authentication and Bearer tokens in prose',
].join('\n')

describe('scanPaths', () => {
  const dir = join(root, 'logs')
  mkdirSync(join(dir, 'nested'), { recursive: true })
  writeFileSync(join(dir, 'clean.jsonl'), `${clean}\n`)
  writeFileSync(join(dir, 'leaky.log'), [
    'nothing here',
    `mail to ${SECRETS.email}`,
    `tokens ${SECRETS.ghs} ${SECRETS.ghp} ${SECRETS.gho} ${SECRETS.pat}`,
    `keys ${SECRETS.ant} ${SECRETS.sk}`,
    `header ${SECRETS.bearer}`,
    `jwt ${SECRETS.jwt}`,
  ].join('\n'))
  writeFileSync(join(dir, 'nested', 'old.log.gz'), gzipSync(Buffer.from(`fine\n${JSON.stringify({ ts: new Date().toISOString(), msg: `to ${SECRETS.email}` })}\n`)))
  writeFileSync(join(dir, 'nested', 'binary.bin'), Buffer.concat([Buffer.from([0xff, 0xfe, 0x00, 0xc3]), Buffer.from(` x ${SECRETS.email}\n`)]))
  writeFileSync(join(dir, 'long.log'), `${'a'.repeat(1_000_000)} ${SECRETS.ghp}\n`)

  test('finds every shape, in every kind of file, at its line, and names the rule', () => {
    const result = scanPaths([dir], { base: dir })
    expect(result.files).toBe(5)
    expect(result.findings.map((f) => `${f.file}:${f.line} ${f.rule}`)).toEqual([
      'leaky.log:2 email',
      'leaky.log:3 github-token',
      'leaky.log:3 github-token',
      'leaky.log:3 github-token',
      'leaky.log:3 github-token',
      'leaky.log:4 anthropic-key',
      'leaky.log:4 api-key',
      'leaky.log:5 bearer',
      'leaky.log:6 jwt',
      'long.log:1 github-token',
      'nested/binary.bin:1 email',
      'nested/old.log.gz:2 email',
    ])
  })

  test('a finding shows the first 4 characters and the length, never the value', () => {
    const result = scanPaths([join(dir, 'leaky.log')])
    const shown = JSON.stringify(result.findings)
    for (const secret of Object.values(SECRETS)) expect([secret.slice(0, 12), shown.includes(secret)]).toEqual([secret.slice(0, 12), false])
    expect(result.findings[0]!.masked).toBe(`jane… (${SECRETS.email.length} characters)`)
  })

  test('the redaction markers and look-alikes are not findings', () => {
    expect(scanPaths([join(dir, 'clean.jsonl')]).findings).toEqual([])
  })

  test('--since skips JSON lines that are older, and reads text lines whatever their age', () => {
    const file = join(root, 'since.jsonl')
    const old = new Date(Date.now() - 3 * 86_400_000).toISOString()
    writeFileSync(file, `${JSON.stringify({ ts: old, msg: `to ${SECRETS.email}` })}\nplain ${SECRETS.email}\n${JSON.stringify({ ts: new Date().toISOString(), msg: SECRETS.email })}\n`)
    const result = scanPaths([file], { since: Date.now() - 86_400_000 })
    expect(result).toMatchObject({ lines: 2, skipped: 1 })
    expect(result.findings.map((f) => f.line)).toEqual([2, 3])
  })

  test('parseDuration', () => {
    expect(parseDuration('24h')).toBe(86_400_000)
    expect(parseDuration('30m')).toBe(1_800_000)
    expect(parseDuration('7d')).toBe(604_800_000)
    for (const bad of ['', '24', 'h', '1w', '-1h']) expect(parseDuration(bad)).toBeNull()
  })
})

describe('the command', () => {
  const run = (...args: string[]) => Bun.spawnSync([process.execPath, 'run', SCRIPT, ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe' })

  test('exit 1 with findings (each printed as file:line rule masked), 0 without', () => {
    const leaky = join(root, 'cmd-leaky.log')
    writeFileSync(leaky, `mail ${SECRETS.email}\n`)
    const bad = run(leaky)
    const out = bad.stdout.toString()
    expect(bad.exitCode).toBe(1)
    expect(out).toContain(`cmd-leaky.log:1: email jane… (${SECRETS.email.length} characters)`)
    expect(out).toContain('1 files, 1 lines, 1 findings: email 1')
    expect(out).not.toContain(SECRETS.email)
    const okFile = join(root, 'cmd-clean.log')
    writeFileSync(okFile, `${clean}\n`)
    const ok = run(okFile)
    expect([ok.exitCode, ok.stdout.toString().trim()]).toEqual([0, '1 files, 6 lines, 0 findings'])
  })

  test('--json gives the result as JSON', () => {
    const file = join(root, 'cmd-json.log')
    writeFileSync(file, `${SECRETS.jwt}\n`)
    const r = run(file, '--json')
    expect(r.exitCode).toBe(1)
    expect(JSON.parse(r.stdout.toString())).toMatchObject({ files: 1, lines: 1, findings: [{ line: 1, rule: 'jwt' }] })
  })

  test('exit 2: an environment whose log store is not given, a bad option or duration, a missing path', () => {
    const staging = run('--env', 'staging', '--since', '24h')
    expect([staging.exitCode, staging.stderr.toString()]).toEqual([2, expect.stringContaining('needs NEXGILE_LOKI_URL')])
    expect(run('--loki', 'not a url').exitCode).toBe(2)
    expect(run('--env', 'qa').exitCode).toBe(2)
    expect(run('--since', 'yesterday').exitCode).toBe(2)
    expect(run('--frobnicate').exitCode).toBe(2)
    expect(run(join(root, 'no-such-file.log')).exitCode).toBe(2)
  })
})

describe('OPS-07 step 6: redaction.ts shapes, seed content, the canary and the seeded addresses', () => {
  const MORE = {
    password: j('pass', 'word=', 'hunter', '2', 'Zq9'),
    jsonToken: j('"tok', 'en": "', 'a1B2c3D4e5F6', '"'),
    apiKey: j('api', '_key: ', 'Qm9vT0tFeTEy', 'MzQ1'),
    basic: j('Author', 'ization: Basic ', 'dXNlcjpwYXNz', 'd29yZDEyMw=='),
    aws: j('AK', 'IA', 'IOSFODNN7EX', 'AMPLE'),
    slack: j('xo', 'xb-', '1234567890', '-abcdefghij'),
    url: j('postgres://', 'nexgile:', 'nexgile-dev', '@127.0.0.1:5432/app'),
  }
  const CANARY = j('canary-', '7f3a9c1e', '5b2d4f60')
  const dir = join(root, 'ops07')
  mkdirSync(dir, { recursive: true })
  const write = (name: string, lines: string[]) => {
    const file = join(dir, name)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, `${lines.join('\n')}\n`)
    return file
  }
  const rules = (file: string, options: Parameters<typeof scanPaths>[1] = {}) => scanPaths([file], { base: dir, ...options }).findings.map((f) => `${f.line} ${f.rule}`)
  const serviceLine = (fields: Record<string, unknown>) => JSON.stringify({ ts: new Date().toISOString(), level: 'info', service: 'nexgile-platform-api', env: 'test', version: 'test', ...fields })

  test('each secret shape of redaction.ts is found once, at its line', () => {
    const file = write('secrets.log', Object.values(MORE).map((v, i) => `line ${i} ${v}`))
    expect(rules(file)).toEqual(['1 secret-assignment', '2 secret-assignment', '3 secret-assignment', '4 authorization', '5 aws-key', '6 slack-token', '7 url-password'])
  })

  test('markers, ids and prose after a secret\'s name are not findings', () => {
    const file = write('not-secrets.log', [
      serviceLine({ msg: 'password: required', token: '[REDACTED]', secret: '[redacted:secret]', tokens: 5, password_set: true }),
      'token=0190a000-0000-7000-8000-000000000001 refresh_token: expired api_key=short1',
      'Authorization: Basic [REDACTED] and authorization: token ***',
      'postgres://nexgile:[REDACTED]@127.0.0.1:5432/app https://example.org/path?x=1 xoxb- AKIA1234',
      'the secret is out of scope; password reset sent; token rotated',
    ])
    expect(rules(file)).toEqual([])
  })

  test('a secret that is also a known shape is one finding, under OPS-04\'s rule', () => {
    const file = write('one.log', [`token: ${SECRETS.ghp}`, `password=${SECRETS.sk}`])
    expect(rules(file)).toEqual(['1 github-token', '2 api-key'])
  })

  test('the seeded chat content and the canary are findings; without a canary there is no canary rule', () => {
    const file = write('content.log', [
      serviceLine({ msg: `reply ${FAKE_LLM_REPLY}` }),
      ...SEED_PROMPTS.map((p) => `prompt was ${p.text}`),
      `found ${CANARY} in the clone`,
    ])
    const last = SEED_PROMPTS.length + 2
    expect(rules(file, { canary: CANARY })).toEqual([...Array.from({ length: SEED_PROMPTS.length + 1 }, (_, i) => `${i + 1} seed-content`), `${last} canary`])
    expect(rules(file)).toEqual(Array.from({ length: SEED_PROMPTS.length + 1 }, (_, i) => `${i + 1} seed-content`))
    expect(JSON.stringify(scanPaths([file], { canary: CANARY }).findings)).not.toContain(CANARY)
  })

  test('each seed prompt is still written in the test file that sends it', () => {
    const repo = resolve(import.meta.dir, '..', '..', '..')
    for (const p of SEED_PROMPTS) expect({ file: p.usedIn, sends: readFileSync(join(repo, p.usedIn), 'utf8').includes(p.text) }).toEqual({ file: p.usedIn, sends: true })
    expect(SEED_CONTENT).toContain(FAKE_LLM_REPLY)
  })

  test('local: a seeded address is allowed in the tools\' output, and is a finding in a service\'s line, span or own log file', () => {
    const seeded = j('owner', '@', 'acme.test')
    const tools = write('compose.log', [
      `postgres-1  | DETAIL:  Key (primary_email)=(${seeded}) already exists.`,
      `mail-1  | smtp: message to ${seeded} accepted`,
      JSON.stringify({ service: 'fake-github', msg: `commit by ${seeded}` }),
      `seed: added ${SECRETS.email}`,
    ])
    expect(rules(tools, { source: 'local' })).toEqual(['4 email'])
    // The same lines are findings anywhere else, and with no source given
    expect(rules(tools, { source: 'staging' })).toEqual(['1 email', '2 email', '3 email', '4 email'])
    expect(rules(tools)).toEqual(['1 email', '2 email', '3 email', '4 email'])
    const logs = write('logs-of-services.log', [
      serviceLine({ msg: `invited ${seeded}` }),
      JSON.stringify({ ts: new Date().toISOString(), service: 'nexgile-platform-api', trace_id: 'a'.repeat(32), name: 'POST', attributes: { 'user.email': seeded } }),
      JSON.stringify({ level: 'info', service: 'nexgile-runner', msg: `clone by ${seeded}` }),
    ])
    expect(rules(logs, { source: 'local' })).toEqual(['1 email', '2 email', '3 email'])
    // platform-api's own output file and test:platform's captures: every line is the service's, JSON or not
    const own = write('platform-api.log', [`plain line from a console.log: ${seeded}`])
    const kept = write(join('test-platform', 'platform-api.traces.jsonl'), [`{"broken json ${seeded}`])
    expect(rules(own, { source: 'local' })).toEqual(['1 email'])
    expect(rules(kept, { source: 'local' })).toEqual(['1 email'])
  })

  test('the helpers', () => {
    expect(isSeedAddress(j('a', '@', 'globex.test'))).toBe(true)
    expect(isSeedAddress(j('a', '@', 'test.example.org'))).toBe(false)
    expect(isServiceLine(JSON.stringify({ service: 'nexgile-coediting' }))).toBe(true)
    expect(isServiceLine(JSON.stringify({ service: 'fake-github' }))).toBe(false)
    expect(isServiceLine('{not json')).toBe(false)
    for (const f of ['platform-api.log', 'infra/.data/logs/runner.log', 'logs/web.log.gz', 'x/test-platform/anything.txt', 'platform-api.traces.jsonl']) expect([f, SERVICE_OUTPUT.test(f)]).toEqual([f, true])
    for (const f of ['compose.log', 'fake-github.log', 'migrate.log', 'webhook-proxy.log', 'runners.txt']) expect([f, SERVICE_OUTPUT.test(f)]).toEqual([f, false])
  })

  test('a finding of the new rules never shows the value', () => {
    const file = write('masked.log', [...Object.values(MORE), CANARY])
    const shown = JSON.stringify(scanPaths([file], { canary: CANARY }).findings)
    for (const v of [...Object.values(MORE), CANARY]) expect(shown.includes(v)).toBe(false)
  })
})

describe('the command, OPS-07', () => {
  const run = (...args: string[]) => Bun.spawnSync([process.execPath, 'run', SCRIPT, ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
  const seeded = j('editor', '@', 'acme.test')

  test('--source local fails when a test logs a seeded address in a service\'s output, and passes on the tools\' output alone', () => {
    const logs = join(root, 'run-logs')
    mkdirSync(join(logs, 'test-platform'), { recursive: true })
    writeFileSync(join(logs, 'compose.log'), `mail-1  | delivered to ${seeded}\n`)
    writeFileSync(join(logs, 'test-platform', 'platform-api.log'), `${JSON.stringify({ ts: new Date().toISOString(), level: 'info', service: 'nexgile-platform-api', env: 'test', version: 'test', msg: 'invited [REDACTED_EMAIL]' })}\n`)
    const ok = run(logs, '--source', 'local')
    expect([ok.exitCode, ok.stdout.toString().trim()]).toEqual([0, '2 files, 2 lines, 0 findings'])
    writeFileSync(join(logs, 'test-platform', 'platform-api.log'), `${JSON.stringify({ ts: new Date().toISOString(), level: 'info', service: 'nexgile-platform-api', env: 'test', version: 'test', msg: `invited ${seeded}` })}\n`, { flag: 'a' })
    const bad = run(logs, '--source=local')
    expect(bad.exitCode).toBe(1)
    expect(bad.stdout.toString()).toContain(`run-logs/test-platform/platform-api.log:2: email edit… (${seeded.length} characters)`)
    expect(bad.stdout.toString()).not.toContain(seeded)
  })

  test('--env is --source\'s older name; another source exits 2', () => {
    const file = join(root, 'cmd-env.log')
    writeFileSync(file, 'fine\n')
    expect(run(file, '--env', 'local').exitCode).toBe(0)
    expect(run(file, '--source', 'production').stderr.toString()).toContain('needs NEXGILE_LOKI_URL')
    expect(run(file, '--source', 'qa').exitCode).toBe(2)
  })
})

describe('--loki: a Loki log store (OPS-04 M2)', () => {
  /** A fake Loki: entries of two services, answered page by page as Loki does (forward, `limit` entries at most). */
  function fakeLoki(entries: Array<{ ts: bigint; service: string; message: string; metadata?: Record<string, string> }>) {
    const requests: URL[] = []
    const auth: Array<string | null> = []
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(req) {
        const url = new URL(req.url)
        requests.push(url)
        auth.push(req.headers.get('authorization'))
        if (url.pathname !== '/loki/api/v1/query_range') return new Response('not found', { status: 404 })
        const start = BigInt(url.searchParams.get('start')!)
        const end = BigInt(url.searchParams.get('end')!)
        const limit = Number(url.searchParams.get('limit'))
        const page = entries.filter((e) => e.ts >= start && e.ts <= end).sort((a, b) => (a.ts < b.ts ? -1 : 1)).slice(0, limit)
        const streams = new Map<string, { stream: Record<string, string>; values: Array<[string, string, Record<string, string>]> }>()
        for (const e of page) {
          const key = `${e.service}${JSON.stringify(e.metadata ?? {})}`
          if (!streams.has(key)) streams.set(key, { stream: { service_name: e.service, deployment_environment: 'staging' }, values: [] })
          streams.get(key)!.values.push([String(e.ts), e.message, e.metadata ?? {}])
        }
        return Response.json({ status: 'success', data: { resultType: 'streams', result: [...streams.values()] } })
      },
    })
    return { url: `http://127.0.0.1:${server.port}`, requests, auth, stop: () => server.stop(true) }
  }

  const ms = (n: number) => BigInt(n) * 1_000_000n
  const entries: Array<{ ts: bigint; service: string; message: string; metadata?: Record<string, string> }> = [
    { ts: ms(1000), service: 'nexgile-platform-api', message: 'GET /api/v1/orgs', metadata: { event: 'request', route: 'orgs.list' } },
    { ts: ms(1001), service: 'nexgile-runner', message: 'turn done', metadata: { event: 'turn_ended' } },
    // the leak is in a field the collector kept as structured metadata, not in the message
    { ts: ms(1002), service: 'nexgile-platform-api', message: 'invitation sent', metadata: { event: 'invitation.sent', invitee: SECRETS.email } },
    { ts: ms(1003), service: 'nexgile-runner', message: `token ${SECRETS.ghs}` },
    { ts: ms(1004), service: 'nexgile-platform-api', message: 'fine', metadata: { event: 'request', note: '[REDACTED_EMAIL]' } },
    // a seeded address is a finding in a service's own entries, even locally
    { ts: ms(1005), service: 'nexgile-platform-api', message: `seeded ${j('editor', '@', 'acme.test')}` },
  ]

  test('reads every entry page by page, as the JSON line its service wrote, with basic auth for Grafana Cloud', async () => {
    const loki = fakeLoki(entries)
    try {
      const lines: Array<{ service: string; line: string }> = []
      for await (const l of lokiLines({ url: `${loki.url}/`, user: '12345', token: 'glc-test', pageSize: 2 }, 1000, 2000)) lines.push(l)
      expect(lines.length).toBe(entries.length)
      expect(lines.map((l) => l.service)).toEqual(entries.map((e) => e.service))
      expect(JSON.parse(lines[0]!.line)).toEqual({ service_name: 'nexgile-platform-api', deployment_environment: 'staging', event: 'request', route: 'orgs.list', service: 'nexgile-platform-api', msg: 'GET /api/v1/orgs' })
      // 6 entries in pages of 2: 3 full pages and an empty one
      expect(loki.requests.length).toBe(4)
      expect(loki.requests[0]!.searchParams.get('query')).toBe('{service_name=~".+"}')
      expect(loki.requests[0]!.searchParams.get('direction')).toBe('forward')
      expect(loki.requests[1]!.searchParams.get('start')).toBe(String(ms(1001) + 1n))
      expect(loki.auth[0]).toBe(`Basic ${Buffer.from('12345:glc-test').toString('base64')}`)
    } finally {
      loki.stop()
    }
  })

  test('finds a leak in a message or a kept field, never a marker, and the seeded addresses in service entries', async () => {
    const loki = fakeLoki(entries)
    try {
      const result = await scanLoki({ url: loki.url, pageSize: 4 }, { since: 1000, until: 2000, source: 'local' })
      expect(result.files).toBe(2)
      expect(result.lines).toBe(6)
      expect(result.findings.map((f) => [f.file, f.line, f.rule])).toEqual([
        ['loki:nexgile-platform-api', 3, 'email'],
        ['loki:nexgile-runner', 4, 'github-token'],
        ['loki:nexgile-platform-api', 6, 'email'],
      ])
      expect(JSON.stringify(result)).not.toContain(SECRETS.email)
      expect(JSON.stringify(result)).not.toContain(SECRETS.ghs)
    } finally {
      loki.stop()
    }
  })

  test('a Loki that refuses is an error, not an empty scan', async () => {
    const refusing = (async () => new Response('denied', { status: 401 })) as unknown as typeof fetch
    await expect(scanLoki({ url: 'https://logs.example.test', fetch: refusing }, { since: 0, until: 1 })).rejects.toThrow('Loki answered 401 to query_range')
  })

  test('the command line: --loki reads the store, exit 1 with findings', async () => {
    const loki = fakeLoki(entries.map((e) => ({ ...e, ts: BigInt(Date.now() - 60_000) * 1_000_000n + e.ts % 1_000_000_000n })))
    try {
      const proc = Bun.spawn([process.execPath, 'run', SCRIPT, '--loki', loki.url, '--since', '1h'], { stdout: 'pipe', stderr: 'pipe', env: { ...process.env, NEXGILE_LOKI_URL: '' } })
      const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
      expect(code).toBe(1)
      expect(out).toContain('loki:nexgile-runner:4: github-token')
      expect(out).toMatch(/2 services, 6 entries since .*, 3 findings/)
      expect(out).not.toContain(SECRETS.ghs)
    } finally {
      loki.stop()
    }
  })
})
