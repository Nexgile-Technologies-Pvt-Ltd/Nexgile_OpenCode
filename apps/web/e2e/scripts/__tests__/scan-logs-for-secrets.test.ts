/**
 * WEB-11: the log secret scan fails with exit 1 naming the file and the variable, never the value,
 * when a fixture log holds a secret value as written, base64-encoded or URL-encoded, and passes on
 * the same fixture without it. The values here are random and made for the test.
 */
import { afterAll, describe, expect, it } from 'bun:test'
import { gzipSync, strToU8, zipSync } from 'fflate'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  base64Forms,
  looksSecret,
  MIN_SECRET_LENGTH,
  needlesFor,
  parseArgs,
  parseDotenv,
  scanBytes,
  scanPaths,
  secretsFromDotenv,
  usableSecrets,
} from '../scan-logs-for-secrets.ts'

const SCRIPT = join(import.meta.dir, '..', 'scan-logs-for-secrets.ts')
const temp = mkdtempSync(join(tmpdir(), 'web-e2e-secret-scan-'))
afterAll(() => rmSync(temp, { recursive: true, force: true }))

// A value with characters that URL encoding and JSON change
const SECRET = `sk-test_${randomBytes(12).toString('hex')}/+= "x"`
const secret = { name: 'NEXGILE_E2E_MODEL_API_KEY', value: SECRET }
const LOG = '2026-11-30T01:00:00Z platform-api info request finished {"path":"/api/v1/me","status":200}\n'

let n = 0
function fixture(contents: string | Uint8Array, name = 'stack.log'): string {
  const dir = join(temp, `case-${++n}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), contents)
  return dir
}

function cli(args: string[], env: Record<string, string> = {}) {
  const r = spawnSync('bun', [SCRIPT, ...args], { encoding: 'utf-8', env: { ...process.env, GITHUB_ACTIONS: '', ...env } })
  return { code: r.status, out: r.stdout, err: r.stderr, all: `${r.stdout}${r.stderr}` }
}

describe('the forms of a secret', () => {
  it('finds the value as written, base64, URL-encoded and JSON-escaped', () => {
    const forms = (log: string) => scanBytes('x.log', Buffer.from(log), needlesFor(secret)).map(f => f.form)
    expect(forms(`${LOG}key=${SECRET}\n`)).toContain('as written')
    expect(forms(`${LOG}x-auth: ${Buffer.from(SECRET).toString('base64')}\n`)).toContain('base64')
    // URL-safe base64 differs from the standard form only where that holds + or / ("base64" otherwise)
    expect(forms(`${LOG}x-auth: ${Buffer.from(SECRET).toString('base64url')}\n`).filter(f => f.startsWith('base64')).length).toBeGreaterThan(0)
    expect(forms(`${LOG}x-auth: ${Buffer.from('>>>?>>>?>>>?').toString('base64url')}\n`)).toEqual([])
    expect(scanBytes('x.log', Buffer.from(Buffer.from('>>>?>>>?>>>?').toString('base64url')), needlesFor({ name: 'S', value: '>>>?>>>?>>>?' })).map(f => f.form)).toEqual(['base64 (URL-safe)'])
    expect(forms(`${LOG}GET /cb?key=${encodeURIComponent(SECRET)} 200\n`)).toContain('URL-encoded')
    expect(forms(`${LOG}GET /cb?key=${encodeURIComponent(SECRET).replace(/%[0-9A-F]{2}/g, m => m.toLowerCase())}\n`)).toContain('URL-encoded')
    expect(forms(`${LOG}body=${encodeURIComponent(SECRET).replace(/%20/g, '+')}\n`)).toContain('URL-encoded')
    expect(forms(`${LOG}${JSON.stringify({ apiKey: SECRET })}\n`)).toContain('JSON-escaped')
    expect(forms(LOG)).toEqual([])
  })

  it('finds a base64 value inside a longer base64 text, at each of the three alignments', () => {
    for (const prefix of ['', 'u', 'us', 'use', 'user:']) {
      const header = `authorization: Basic ${Buffer.from(`${prefix}${SECRET}`).toString('base64')}`
      expect(scanBytes('h.log', Buffer.from(header), needlesFor(secret)).map(f => f.form), `prefix "${prefix}"`).toContain('base64')
    }
    expect(base64Forms(Buffer.from(SECRET))).toHaveLength(3)
  })

  it('finds each long line of a multi-line value (a private key printed with other line endings)', () => {
    const body = randomBytes(96).toString('base64')
    const pem = { name: 'NEXGILE_E2E_GITHUB_APP_PRIVATE_KEY', value: `-----BEGIN RSA PRIVATE KEY-----\n${body.slice(0, 64)}\n${body.slice(64)}\n-----END RSA PRIVATE KEY-----` } // gitleaks:allow: a test value, not a secret (OPS-05)
    const crlf = pem.value.replace(/\n/g, '\r\n')
    const found = scanBytes('k.log', Buffer.from(`key loaded: ${crlf}`), needlesFor(pem)).map(f => f.form)
    expect(found).toContain('line 2')
    expect(found).not.toContain('as written')
  })

  it('looks for no form twice, and never for an empty text', () => {
    const plain = needlesFor({ name: 'T', value: 'abcdefghijklmnop' })
    const keys = plain.map(n => n.bytes.toString('latin1'))
    expect(new Set(keys).size).toBe(keys.length)
    // URL encoding and JSON leave this value as it is: only the base64 forms are added
    expect(plain.map(n => n.form).filter(f => f !== 'base64' && f !== 'base64 (URL-safe)')).toEqual(['as written'])
  })

  it('skips a value shorter than 8 characters and names it', () => {
    expect(MIN_SECRET_LENGTH).toBe(8)
    expect(usableSecrets([{ name: 'SHORT', value: 'abc1234' }, { name: 'LONG', value: 'abc12345' }])).toEqual({ usable: [{ name: 'LONG', value: 'abc12345' }], tooShort: ['SHORT'] })
  })
})

describe('files and archives', () => {
  it('opens a Playwright trace zip, a gzip log and the zip the HTML report embeds', () => {
    const traceZip = zipSync({ 'trace.network': strToU8(`{"request":{"headers":[{"name":"x-api-key","value":"${SECRET.replace(/"/g, '\\"')}"}]}}`), 'resources/a.txt': strToU8('nothing') })
    const report = `<html><script>window.playwrightReportBase64 = "data:application/zip;base64,${Buffer.from(zipSync({ 'report.json': strToU8(`{"stdout":"${encodeURIComponent(SECRET)}"}`) })).toString('base64')}";</script></html>`
    const dir = join(temp, 'archives')
    mkdirSync(join(dir, 'report', 'data'), { recursive: true })
    writeFileSync(join(dir, 'report', 'data', 'abc.zip'), traceZip)
    writeFileSync(join(dir, 'report', 'index.html'), report)
    writeFileSync(join(dir, 'runner.log.gz'), gzipSync(strToU8(`${LOG}token ${SECRET}\n`)))
    writeFileSync(join(dir, 'clean.log'), LOG)
    const { findings, scannedFiles } = scanPaths([dir], [secret], temp)
    expect(scannedFiles).toBe(4)
    // Files are named by their path with the OS's separator; what follows ! is a name inside the archive
    expect(findings.map(f => `${f.file} ${f.form}`).sort()).toEqual([
      `${join('archives', 'report', 'data', 'abc.zip')}!trace.network JSON-escaped`,
      `${join('archives', 'report', 'index.html')}!(embedded zip 1)!report.json URL-encoded`,
      `${join('archives', 'runner.log.gz')}!(gunzipped) as written`,
    ].sort())
  })

  it('a broken zip is scanned as bytes and named, and a symbolic link is not followed', () => {
    const dir = fixture(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(`garbage ${SECRET}`)]), 'broken.zip')
    const outside = fixture(`${SECRET}\n`, 'outside.log')
    symlinkSync(join(outside, 'outside.log'), join(dir, 'link.log'))
    const { findings, skipped } = scanPaths([dir, join(temp, 'missing')], [secret], temp)
    expect(findings.map(f => f.file)).toEqual([join(`case-${n - 1}`, 'broken.zip')])
    expect(skipped.some(s => s.includes('broken.zip: not a readable zip file'))).toBe(true)
    expect(skipped.some(s => s.includes('link.log: a symbolic link, not followed'))).toBe(true)
    expect(skipped.some(s => s.includes('missing: does not exist'))).toBe(true)
  })

  it('a file or folder removed between its listing and its reading is named, and the scan goes on (a cancelled run still deleting its traces)', () => {
    const dir = join(temp, 'removing')
    mkdirSync(join(dir, '.playwright-artifacts-7', 'traces'), { recursive: true })
    writeFileSync(join(dir, '.playwright-artifacts-7', 'traces', 'page.jpeg'), 'frame')
    writeFileSync(join(dir, 'stack.log'), `${LOG}token ${SECRET}\n`)
    writeFileSync(join(dir, 'zz.log'), LOG)
    const enoent = (path: string) => Object.assign(new Error(`ENOENT: no such file or directory, open '${path}'`), { code: 'ENOENT' })
    const files = {
      lstatSync,
      readdirSync: (path: string) => {
        if (path.endsWith('traces')) throw enoent(path)
        return readdirSync(path)
      },
      readFileSync: (path: string) => {
        if (path.endsWith('zz.log')) throw enoent(path)
        return readFileSync(path)
      },
    }
    const { findings, scannedFiles, skipped } = scanPaths([dir], [secret], temp, files)
    expect(findings.map(f => f.file)).toEqual([join('removing', 'stack.log')])
    expect(scannedFiles).toBe(1)
    expect(skipped.filter(s => s.endsWith('removed while scanning')).sort()).toEqual([
      `${join('removing', '.playwright-artifacts-7', 'traces')}: removed while scanning`,
      `${join('removing', 'zz.log')}: removed while scanning`,
    ])
    // any other failure to read still stops the scan
    expect(() => scanPaths([dir], [secret], temp, { ...files, readFileSync: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }) } })).toThrow('EACCES')
  })
})

describe('dotenv secrets', () => {
  const generated = randomBytes(32).toString('base64')
  const local = [
    '# generated by cloud:dev',
    `PLATFORM_MASTER_KEY=${generated}`,
    'PLATFORM_OIDC_CLIENT_SECRET=dev-only',
    'export GITHUB_APP_CLIENT_SECRET="quoted-secret-value-123"',
    'GITHUB_APP_PRIVATE_KEY_FILE=/abs/app-key.pem',
    'OBJECT_STORAGE_ACCESS_KEY_ID=nexgile',
    'PLATFORM_PUBLIC_URL=http://localhost:5180',
    'NEXGILE_DEV_GITHUB_WEBHOOK_SECRET=  spaced-value-0001  # comment',
  ].join('\n')
  const example = 'PLATFORM_OIDC_CLIENT_SECRET=dev-only\nPLATFORM_MASTER_KEY=\n'

  it('reads names that look secret, and skips values the example file publishes', () => {
    expect(parseDotenv(local).get('NEXGILE_DEV_GITHUB_WEBHOOK_SECRET')).toBe('spaced-value-0001')
    expect(secretsFromDotenv('infra/.env.local', local, example).map(s => s.name)).toEqual([
      'infra/.env.local:PLATFORM_MASTER_KEY',
      'infra/.env.local:GITHUB_APP_CLIENT_SECRET',
      'infra/.env.local:NEXGILE_DEV_GITHUB_WEBHOOK_SECRET',
    ])
    expect(secretsFromDotenv('f', local).map(s => s.name)).toContain('f:PLATFORM_OIDC_CLIENT_SECRET')
    expect(secretsFromDotenv('f', local).find(s => s.name === 'f:GITHUB_APP_CLIENT_SECRET')!.value).toBe('quoted-secret-value-123')
  })

  it('a name looks secret by SECRET, TOKEN, PASSWORD, PRIVATE or a KEY ending; a file, path, URL or id does not', () => {
    for (const name of ['GITHUB_TOKEN', 'PLATFORM_MASTER_KEY', 'DB_PASSWORD', 'NEXGILE_E2E_GITHUB_APP_PRIVATE_KEY', 'X_SECRET_ACCESS_KEY', 'KEY']) expect(looksSecret(name), name).toBe(true)
    for (const name of ['GITHUB_APP_PRIVATE_KEY_FILE', 'PLATFORM_PUBLIC_URL', 'OBJECT_STORAGE_ACCESS_KEY_ID', 'KEYBOARD_LAYOUT', 'NEXGILE_DEV_LLM_PORT']) expect(looksSecret(name), name).toBe(false)
  })
})

describe('the command', () => {
  for (const [form, log] of [
    ['as written', `${LOG}model key ${SECRET}\n`],
    ['base64', `${LOG}authorization: Basic ${Buffer.from(`user:${SECRET}`).toString('base64')}\n`],
    ['URL-encoded', `${LOG}GET /callback?key=${encodeURIComponent(SECRET)}\n`],
  ] as const) {
    it(`exits 1 naming the file and the variable, never the value, for the value ${form}`, () => {
      const dir = fixture(log)
      const r = cli(['--env', 'NEXGILE_E2E_MODEL_API_KEY', dir], { NEXGILE_E2E_MODEL_API_KEY: SECRET })
      expect(r.code).toBe(1)
      expect(r.err).toContain(`stack.log: contains NEXGILE_E2E_MODEL_API_KEY (${form})`)
      for (const shown of [SECRET, encodeURIComponent(SECRET), Buffer.from(SECRET).toString('base64'), SECRET.slice(0, 12)]) expect(r.all).not.toContain(shown)
    })
  }

  it('exits 0 on the same fixture without the secret', () => {
    const r = cli(['--env', 'NEXGILE_E2E_MODEL_API_KEY', fixture(LOG)], { NEXGILE_E2E_MODEL_API_KEY: SECRET })
    expect(r.code).toBe(0)
    expect(r.out).toContain('No secret found: 1 value(s) in 1 file(s).')
  })

  it('writes an error annotation in GitHub Actions', () => {
    const r = cli(['--env', 'K', fixture(`${SECRET}`)], { K: SECRET, GITHUB_ACTIONS: 'true' })
    expect(r.code).toBe(1)
    expect(r.err).toContain('::error title=Secret in the artifacts::')
  })

  it('names an unset variable and a short one, and exits 0 with nothing to look for', () => {
    const r = cli(['--env', 'NEXGILE_E2E_NOT_SET_ANYWHERE', '--env', 'SHORT_ONE', fixture(LOG)], { SHORT_ONE: 'abc' })
    expect(r.code).toBe(0)
    expect(r.out).toContain('Not set, not looked for: NEXGILE_E2E_NOT_SET_ANYWHERE')
    expect(r.out).toContain('Shorter than 8 characters, not looked for: SHORT_ONE')
    expect(r.out).toContain('No secret value to look for.')
  })

  it('reads an env file with --public-from and finds its generated value', () => {
    const value = randomBytes(32).toString('base64')
    const envDir = fixture(`PLATFORM_MASTER_KEY=${value}\nPLATFORM_OIDC_CLIENT_SECRET=dev-only-value\n`, '.env.local')
    writeFileSync(join(envDir, '.env.example'), 'PLATFORM_OIDC_CLIENT_SECRET=dev-only-value\n')
    const logs = fixture(`${LOG}client dev-only-value\nmaster ${value}\n`)
    const r = cli(['--env-file', join(envDir, '.env.local'), '--public-from', join(envDir, '.env.example'), logs])
    expect(r.code).toBe(1)
    expect(r.err).toContain('.env.local:PLATFORM_MASTER_KEY (as written)')
    expect(r.err).not.toContain('PLATFORM_OIDC_CLIENT_SECRET')
    expect(r.all).not.toContain(value)
  })

  it('exits 2 on a usage error', () => {
    expect(parseArgs([])).toBe('name the files or folders to scan')
    expect(parseArgs(['logs'])).toContain('name the secrets to look for')
    expect(parseArgs(['--env'])).toBe('--env needs a value')
    expect(parseArgs(['--what', 'x'])).toBe('unknown option --what')
    expect(cli(['--env', 'X']).code).toBe(2)
    expect(cli(['--env-file', 'a', '--public-from', join(temp, 'no-such-file'), temp]).code).toBe(2)
  })
})
