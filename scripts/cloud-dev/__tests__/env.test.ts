/**
 * OPS-01 step 9: infra/.env.example is the one list of variables the local stack sets. Every key
 * is documented, no generated value is committed, `.env.local` is written once with generated
 * values and later runs keep what the developer changed.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildStackEnv, keepRepoRoot, loadStackEnv, parseEnvFile, resolveReferences, syncEnvLocal } from '../env.ts'
import { stackPaths } from '../paths.ts'
import { STACK_PORTS } from '../ports.ts'

const paths = stackPaths()
const exampleText = readFileSync(paths.envExample, 'utf8')
const example = parseEnvFile(exampleText)
const doc = readFileSync(join(paths.repoRoot, 'docs', 'cloud', 'local-stack.md'), 'utf8')

/** Step 9's table: every variable the local stack sets (the host runner's own variables are per process). */
const STEP_9 = [
  'NEXGILE_ENV', 'DATABASE_URL', 'TEST_DATABASE_URL', 'DATABASE_SYSTEM_URL', 'PLATFORM_PORT', 'PLATFORM_INTERNAL_PORT',
  'PLATFORM_PUBLIC_URL', 'PLATFORM_OIDC_ISSUER', 'PLATFORM_OIDC_CLIENT_ID', 'PLATFORM_OIDC_CLIENT_SECRET', 'PLATFORM_MASTER_KEY',
  'PLATFORM_UNSUBSCRIBE_KEY', 'PLATFORM_EMAIL_PROVIDER', 'PLATFORM_SMTP_URL', 'PLATFORM_METRICS_TOKEN', 'PLATFORM_OPERATOR_TOKEN',
  'GITHUB_API_URL', 'GITHUB_WEB_URL', 'GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'GITHUB_APP_PRIVATE_KEY_FILE', 'GITHUB_APP_WEBHOOK_SECRET',
  'GITHUB_APP_CLIENT_ID', 'GITHUB_APP_CLIENT_SECRET', 'RUNNER_PROVIDER', 'RUNNER_IMAGE', 'RUNNER_DOCKER_PLATFORM_URL',
  'RUNNER_DOCKER_NETWORK', 'PLATFORM_INTERNAL_HOST', 'PLATFORM_HOST', 'SPECS_AGENT_MCP_URL', 'NEXGILE_DEV_GH_HOST',
  'NEXGILE_DEV_GH_CA_FILE', 'NEXGILE_DEV_GITHUB_SETUP_URL', 'OBJECT_STORAGE_DRIVER', 'OBJECT_STORAGE_ENDPOINT',
  'OBJECT_STORAGE_PUBLIC_ENDPOINT', 'OBJECT_STORAGE_REGION', 'OBJECT_STORAGE_BUCKET', 'OBJECT_STORAGE_EXPORTS_BUCKET',
  'OBJECT_STORAGE_FORCE_PATH_STYLE', 'OBJECT_STORAGE_ACCESS_KEY_ID', 'OBJECT_STORAGE_SECRET_ACCESS_KEY', 'NEXGILE_WEB_PORT',
  'NEXGILE_WEB_PLATFORM_URL', 'NEXGILE_WEB_DEV_RUNNER_URL', 'NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS', 'NEXGILE_DEV_RUNNERS',
  'NEXGILE_DEV_CONTAINER_HOST', 'NEXGILE_DEV_GITHUB_WEBHOOK_SECRET', 'NEXGILE_DEV_WEBHOOK_PROXY_URL',
]

describe('infra/.env.example', () => {
  it('holds every variable of step 9, each once, and every stack port', () => {
    const keys = example.map(e => e.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const key of STEP_9) expect({ key, present: keys.includes(key) }).toEqual({ key, present: true })
    for (const p of STACK_PORTS) expect({ key: p.env, value: example.find(e => e.key === p.env)?.value }).toEqual({ key: p.env, value: String(p.default) })
  })

  it('every key appears in docs/cloud/local-stack.md', () => {
    for (const { key } of example) expect({ key, documented: doc.includes(`\`${key}\``) }).toEqual({ key, documented: true })
  })

  it('commits no generated value, and marks every secret the stack generates', () => {
    const generated = example.filter(e => e.generated)
    expect(generated.map(e => e.key).sort()).toEqual([
      'GITHUB_APP_CLIENT_SECRET', 'NEXGILE_DEV_GITHUB_WEBHOOK_SECRET', 'PLATFORM_BILLING_FAKE_SECRET', 'PLATFORM_HOSTED_MODEL_API_KEY', 'PLATFORM_INBOUND_MAIL_SECRET', 'PLATFORM_MASTER_KEY',
      'PLATFORM_METRICS_TOKEN', 'PLATFORM_OPERATOR_TOKEN', 'PLATFORM_UNSUBSCRIBE_KEY', 'STUDIO_TRIALS_MODEL_KEY',
    ])
    for (const entry of generated) expect({ key: entry.key, value: entry.value }).toEqual({ key: entry.key, value: '' })
    // Nothing that looks like a real secret (base64 of 24 bytes or more, or a token prefix).
    for (const entry of example) {
      expect({ key: entry.key, secretLike: /^[A-Za-z0-9+/]{32,}={0,2}$/.test(entry.value) || /^(ghs_|ghp_|sk-|xox)/.test(entry.value) }).toEqual({ key: entry.key, secretLike: false })
    }
  })

  it('resolves to the plan\'s values in the default stack', () => {
    const env = buildStackEnv({ file: example, shell: {}, repoRoot: '/repo' })
    expect(env.DATABASE_URL).toBe('postgres://nexgile:nexgile-dev@127.0.0.1:5442/nexgile')
    expect(env.TEST_DATABASE_URL).toBe('postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres')
    expect(env.PLATFORM_PUBLIC_URL).toBe('http://localhost:5180')
    expect(env.PLATFORM_PORT).toBe('4100')
    expect(env.PLATFORM_INTERNAL_PORT).toBe('4101')
    expect(env.PLATFORM_OIDC_ISSUER).toBe('http://127.0.0.1:9400')
    expect(env.PLATFORM_SMTP_URL).toBe('smtp://127.0.0.1:1025')
    expect(env.GITHUB_API_URL).toBe('http://127.0.0.1:4110')
    expect(env.GITHUB_APP_PRIVATE_KEY_FILE).toBe('/repo/infra/.data/fake-github/app-key.pem')
    expect(env.NEXGILE_DEV_GH_HOST).toBe('localhost:4112')
    expect(env.NEXGILE_DEV_GH_CA_FILE).toBe('/repo/infra/.data/fake-github/tls/cert.pem')
    expect(env.NEXGILE_DEV_GITHUB_SETUP_URL).toBe('http://localhost:5180/api/v1/git/github/callback')
    expect(env.OBJECT_STORAGE_ENDPOINT).toBe('http://127.0.0.1:9500')
    expect(env.NEXGILE_WEB_DEV_RUNNER_URL).toBe('ws://127.0.0.1:9100')
    expect(env.NEXGILE_WEB_PUBLIC_DEV_ENDPOINT_HOSTS).toBe('127.0.0.1:4120,host.docker.internal:4120')
    // Unset in host mode, and empty means unset.
    for (const key of ['RUNNER_PROVIDER', 'PLATFORM_HOST', 'PLATFORM_INTERNAL_HOST', 'SPECS_AGENT_MCP_URL', 'DATABASE_SYSTEM_URL']) expect(env[key]).toBeUndefined()
  })
})

describe('syncEnvLocal', () => {
  let dir: string
  let examplePath: string
  let localPath: string
  let counter: number
  const secret = () => `secret-${++counter}`

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-env-test-'))
    examplePath = join(dir, '.env.example')
    localPath = join(dir, '.env.local')
    counter = 0
    writeFileSync(examplePath, exampleText)
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('writes a fresh .env.local with every variable and the generated values filled, mode 0600', () => {
    const result = syncEnvLocal(examplePath, localPath)
    expect(result.created).toBe(true)
    const local = parseEnvFile(readFileSync(localPath, 'utf8'))
    expect(local.map(e => e.key)).toEqual(example.map(e => e.key))
    for (const entry of local.filter(e => example.find(x => x.key === e.key)?.generated)) {
      expect(Buffer.from(entry.value, 'base64').length).toBe(32)
    }
    if (process.platform !== 'win32') expect(statSync(localPath).mode & 0o777).toBe(0o600)
  })

  it('fills generated values once and keeps them on the next run', () => {
    syncEnvLocal(examplePath, localPath, secret)
    const first = readFileSync(localPath, 'utf8')
    const again = syncEnvLocal(examplePath, localPath, secret)
    expect(again).toEqual({ created: false, added: [], filled: [] })
    expect(readFileSync(localPath, 'utf8')).toBe(first)
  })

  it('keeps a value the developer edited, and their comments', () => {
    syncEnvLocal(examplePath, localPath, secret)
    const edited = readFileSync(localPath, 'utf8')
      .replace(/^NEXGILE_DEV_PG_PORT=.*$/m, 'NEXGILE_DEV_PG_PORT=15442')
      .replace(/^PLATFORM_MASTER_KEY=.*$/m, 'PLATFORM_MASTER_KEY=my-own-key')
      + '\n# my note\nMY_EXTRA=1\n'
    writeFileSync(localPath, edited)
    syncEnvLocal(examplePath, localPath, secret)
    const text = readFileSync(localPath, 'utf8')
    expect(text).toBe(edited)
    const env = buildStackEnv({ file: parseEnvFile(text), shell: {}, repoRoot: '/repo' })
    expect(env.DATABASE_URL).toBe('postgres://nexgile:nexgile-dev@127.0.0.1:15442/nexgile')
    expect(env.PLATFORM_MASTER_KEY).toBe('my-own-key')
  })

  it('appends variables a newer example adds, and fills a generated value left empty', () => {
    syncEnvLocal(examplePath, localPath, secret)
    writeFileSync(localPath, readFileSync(localPath, 'utf8').replace(/^PLATFORM_UNSUBSCRIBE_KEY=.*$/m, 'PLATFORM_UNSUBSCRIBE_KEY='))
    writeFileSync(examplePath, `${exampleText}\n## Added by a later issue\n# A new key.\nPLATFORM_NEW_THING=on\n# @generated\nPLATFORM_NEW_SECRET=\n`)
    const result = syncEnvLocal(examplePath, localPath, secret)
    expect(result.added).toEqual(['PLATFORM_NEW_THING', 'PLATFORM_NEW_SECRET'])
    expect(result.filled).toEqual(['PLATFORM_UNSUBSCRIBE_KEY'])
    const local = parseEnvFile(readFileSync(localPath, 'utf8'))
    expect(local.find(e => e.key === 'PLATFORM_NEW_THING')?.value).toBe('on')
    expect(local.find(e => e.key === 'PLATFORM_NEW_SECRET')?.value).toMatch(/^secret-\d+$/)
    expect(local.find(e => e.key === 'PLATFORM_UNSUBSCRIBE_KEY')?.value).toMatch(/^secret-\d+$/)
  })

  it.skipIf(process.platform === 'win32')('a shell reads the file without a complaint, also what a newer example added: the tests of file storage ask for that', () => {
    const PLACE = /^STUDIO_(?:TRIALS_PLACE|HOSTED_(?:HERE|PLACE_(?:ONE|TWO))_NAME)=/
    const readByAShell = () => {
      const run = Bun.spawnSync(['sh', '-c', 'set -a; . "$1"; printf "%s, %s, %s, %s" "$STUDIO_TRIALS_PLACE" "$STUDIO_HOSTED_HERE_NAME" "$STUDIO_HOSTED_PLACE_ONE_NAME" "$STUDIO_HOSTED_PLACE_TWO_NAME"', 'sh', localPath], { env: { PATH: process.env.PATH } })
      return [run.stdout.toString(), run.stderr.toString()]
    }
    syncEnvLocal(examplePath, localPath, secret)
    expect(readByAShell()).toEqual(['This computer, This computer, First place, Second place', ''])
    writeFileSync(localPath, exampleText.split('\n').filter(line => !PLACE.test(line)).join('\n'))
    expect(syncEnvLocal(examplePath, localPath, secret).added).toHaveLength(4)
    expect(readByAShell()).toEqual(['This computer, This computer, First place, Second place', ''])
  })
})

describe('the run\'s environment', () => {
  it('a NEXGILE_DEV_* variable of the shell wins over .env.local; other shell variables do not', () => {
    const env = buildStackEnv({
      file: example,
      shell: { NEXGILE_DEV_RUNNERS: 'provider', NEXGILE_DEV_PG_PORT: '6543', DATABASE_URL: 'postgres://prod.example.com/db', PATH: '/usr/bin' },
      repoRoot: '/repo',
    })
    expect(env.NEXGILE_DEV_RUNNERS).toBe('provider')
    expect(env.DATABASE_URL).toBe('postgres://nexgile:nexgile-dev@127.0.0.1:6543/nexgile')
    expect(env.PATH).toBeUndefined()
  })

  it('resolves references, defaults and cycles', () => {
    expect(resolveReferences({ A: 'x', B: '${A}-${C:-c}', C: '' })).toEqual({ A: 'x', B: 'x-c', C: '' })
    expect(resolveReferences({ A: '${B}', B: '${A}' })).toEqual({ A: '', B: '' })
    expect(resolveReferences({ P: '${ROOT}/p' }, { ROOT: '/r' })).toEqual({ P: '/r/p' })
    expect(resolveReferences({ U: '${UNKNOWN}' })).toEqual({ U: '' })
  })

  it('parses quotes, export prefixes, CRLF and comments', () => {
    const entries = parseEnvFile('# c\r\nexport A="quoted value"\r\nB=\'single\'\r\nC = spaced \r\n# @generated\r\nD=\r\nnot a line\r\n')
    expect(entries.map(e => [e.key, e.value, e.generated])).toEqual([['A', 'quoted value', false], ['B', 'single', false], ['C', 'spaced', false], ['D', '', true]])
  })

  it('names this checkout in .env.local, so a script that Bun starts with that file alone finds the files it names', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexgile-env-root-'))
    try {
      const examplePath = join(dir, 'example')
      const localPath = join(dir, 'local')
      writeFileSync(examplePath, 'KEY_FILE=${NEXGILE_REPO_ROOT}/key.pem\nOWN=1\n')
      const read = () => Bun.spawnSync([process.execPath, `--env-file=${localPath}`, '-e', 'console.log(process.env.KEY_FILE, process.env.OWN)'], { cwd: dir, env: { PATH: process.env.PATH } }).stdout.toString().trim()
      expect(loadStackEnv(examplePath, localPath, '/first folder', {}).env).toEqual({ KEY_FILE: '/first folder/key.pem', OWN: '1' })
      expect(read()).toBe('/first folder/key.pem 1')
      // The checkout was moved, and the developer changed a value of their own
      writeFileSync(localPath, readFileSync(localPath, 'utf8').replace('OWN=1', 'OWN=2'))
      keepRepoRoot(localPath, '/second')
      expect(read()).toBe('/second/key.pem 2')
      const written = readFileSync(localPath, 'utf8')
      keepRepoRoot(localPath, '/second')
      expect(readFileSync(localPath, 'utf8')).toBe(written)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
