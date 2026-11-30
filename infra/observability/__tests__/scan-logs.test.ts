/**
 * OPS-04: infra/observability/scan-logs.ts finds every shape OPS-04 lists in JSON lines, text, gzip, binary and very long
 * lines, never flags the services' redaction markers or look-alikes, never prints a match, honours --since, and exits 1
 * with findings, 0 without, 2 on a usage error or an environment whose log store is not there yet.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { parseDuration, scanPaths } from '../scan-logs.ts'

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

  test('exit 2: an environment whose log store comes with M2, a bad option or duration, a missing path', () => {
    const staging = run('--env', 'staging', '--since', '24h')
    expect([staging.exitCode, staging.stderr.toString()]).toEqual([2, expect.stringContaining('comes with OPS-04 M2')])
    expect(run('--env', 'qa').exitCode).toBe(2)
    expect(run('--since', 'yesterday').exitCode).toBe(2)
    expect(run('--frobnicate').exitCode).toBe(2)
    expect(run(join(root, 'no-such-file.log')).exitCode).toBe(2)
  })
})
