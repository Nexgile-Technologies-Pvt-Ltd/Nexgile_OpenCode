/**
 * RUN-01 step 6: the token files are read once, the platform credential is deleted (or left on a
 * read-only mount with one log line), and no token variable stays in the environment.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readRunnerConfig } from '../config.ts'
import { setLogWriters } from '../log.ts'
import { readRunnerSecrets, RunnerSecretError, scrubSecretEnv } from '../secrets.ts'
import { newBootstrapToken } from './helpers/fake-platform.ts'
import { NOBODY, unprivilegedBun } from './helpers/run-as.ts'

const WS = '11111111-2222-4333-8444-555555555555'
const RID = '66666666-7777-4888-8999-aaaaaaaaaaaa'
const DEV_TOKEN = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4' // gitleaks:allow: a test value, not a secret (OPS-05)

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restoreLog())
beforeEach(() => { lines = [] })

function devConfig(tokenFile: string, extra: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'secrets-dev-'))
  return readRunnerConfig({
    NEXGILE_RUNNER_MODE: 'dev',
    NEXGILE_RUNNER_DEV_TOKEN_FILE: tokenFile,
    NEXGILE_CONFIG_DIR: join(root, 'config'),
    NEXGILE_WORKSPACE_ROOT: join(root, 'ws'),
    HOME: join(root, 'home'),
    ...extra,
  })
}

function platformConfig(credentialFile: string) {
  return readRunnerConfig({
    NEXGILE_RUNNER_MODE: 'platform',
    NEXGILE_ENV: 'test',
    NEXGILE_WORKSPACE_ID: WS,
    NEXGILE_RUNNER_ID: RID,
    NEXGILE_PLATFORM_URL: 'http://127.0.0.1:4101',
    NEXGILE_RUNNER_TOKEN_ISSUER: 'http://127.0.0.1:4101',
    NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFile,
    HOME: '/data/home',
  })
}

function file(content: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'secret-')), 'token')
  writeFileSync(path, content, { mode: 0o600 })
  return path
}

function secretError(fn: () => unknown): RunnerSecretError {
  try {
    fn()
  } catch (error) {
    if (error instanceof RunnerSecretError) return error
    throw error
  }
  throw new Error('expected a RunnerSecretError')
}

describe('dev token file', () => {
  it('reads the token (trimmed) and leaves the file in place', () => {
    const path = file(`${DEV_TOKEN}\n`)
    expect(readRunnerSecrets(devConfig(path))).toEqual({ devToken: DEV_TOKEN })
    expect(existsSync(path)).toBe(true)
  })

  it('refuses a token shorter than 32 characters, naming the variable but never the value', () => {
    const short = 'abcdef0123456789'
    const error = secretError(() => readRunnerSecrets(devConfig(file(short))))
    expect(error.variable).toBe('NEXGILE_RUNNER_DEV_TOKEN_FILE')
    expect(error.message).toContain('32')
    expect(error.message).not.toContain(short)
  })

  it('refuses a token with too few different characters', () => {
    expect(secretError(() => readRunnerSecrets(devConfig(file('a'.repeat(40))))).message).toContain('different characters')
  })

  it('refuses a missing, empty, folder or two-line file', () => {
    const missing = join(mkdtempSync(join(tmpdir(), 'nofile-')), 'token')
    expect(secretError(() => readRunnerSecrets(devConfig(missing))).message).toContain('cannot read')
    expect(secretError(() => readRunnerSecrets(devConfig(file('  \n')))).message).toContain('empty')
    expect(secretError(() => readRunnerSecrets(devConfig(mkdtempSync(join(tmpdir(), 'folder-'))))).message).toContain('cannot read')
    expect(secretError(() => readRunnerSecrets(devConfig(file(`${DEV_TOKEN}\n${DEV_TOKEN}`)))).message).toContain('one line')
  })

  it('reads the credential too, without deleting it, when a dev runner talks to a platform', () => {
    const cred = file(newBootstrapToken())
    const secrets = readRunnerSecrets(devConfig(file(DEV_TOKEN), { NEXGILE_PLATFORM_URL: 'http://127.0.0.1:4101', NEXGILE_RUNNER_CREDENTIAL_FILE: cred }))
    expect(secrets.bootstrapToken).toMatch(/^nrb_/)
    expect(existsSync(cred)).toBe(true)
  })
})

describe('platform credential file', () => {
  it('reads the bootstrap token and deletes the file', () => {
    const token = newBootstrapToken()
    const path = file(`${token}\n`)
    expect(readRunnerSecrets(platformConfig(path))).toEqual({ bootstrapToken: token })
    expect(existsSync(path)).toBe(false)
    expect(lines.some(l => l.includes('runner.credential') && l.includes('"result":"deleted"'))).toBe(true)
    expect(lines.join('\n')).not.toContain(token.slice(4))
  })

  it('refuses a file that does not hold an nrb_ token, without echoing it', () => {
    const value = 'eyJhbGciOiJFZERTQSJ9.not-a-runner-credential'
    const error = secretError(() => readRunnerSecrets(platformConfig(file(value))))
    expect(error.variable).toBe('NEXGILE_RUNNER_CREDENTIAL_FILE')
    expect(error.message).not.toContain(value)
  })

  it('refuses a missing credential file in platform mode', () => {
    expect(secretError(() => readRunnerSecrets(platformConfig('/nonexistent/runner-credential'))).variable).toBe('NEXGILE_RUNNER_CREDENTIAL_FILE')
  })

  it('leaves a credential on a read-only mount in place and says so once', () => {
    const runAs = readOnlySetup()
    if (!runAs) {
      console.log('[secrets] read-only credential check skipped: needs POSIX permission bits, and root with mount or a non-root user')
      return
    }
    const { credential, cleanup, uid } = runAs
    try {
      // Run the check in a child process so it runs as the unprivileged user when this test runs as root
      const script = `
        import { readRunnerConfig } from ${JSON.stringify(join(import.meta.dir, '..', 'config.ts'))}
        import { readRunnerSecrets } from ${JSON.stringify(join(import.meta.dir, '..', 'secrets.ts'))}
        const cfg = readRunnerConfig({ NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'test', NEXGILE_WORKSPACE_ID: ${JSON.stringify(WS)}, NEXGILE_RUNNER_ID: ${JSON.stringify(RID)}, NEXGILE_PLATFORM_URL: 'http://127.0.0.1:1', NEXGILE_RUNNER_TOKEN_ISSUER: 'http://127.0.0.1:1', NEXGILE_RUNNER_CREDENTIAL_FILE: ${JSON.stringify(credential)}, HOME: '/data/home' })
        const s = readRunnerSecrets(cfg)
        console.log('TOKEN_READ=' + (s.bootstrapToken?.startsWith('nrb_') ? 'yes' : 'no'))
      `
      const scriptPath = join(mkdtempSync(join(tmpdir(), 'ro-script-')), 'check.ts')
      writeFileSync(scriptPath, script)
      chmodSync(join(scriptPath, '..'), 0o755)
      chmodSync(scriptPath, 0o644)
      const bun = uid === null ? process.execPath : unprivilegedBun()
      const cmd = uid === null ? [bun, scriptPath] : ['setpriv', `--reuid=${uid}`, `--regid=${uid}`, '--clear-groups', bun, scriptPath]
      const out = spawnSync(cmd[0]!, cmd.slice(1), { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: '/tmp' }, cwd: '/tmp' })
      const text = `${out.stdout}\n${out.stderr}`
      expect(out.status).toBe(0)
      expect(text).toContain('TOKEN_READ=yes')
      expect(text.match(/credential file is read-only; left in place/g)).toHaveLength(1)
      expect(existsSync(credential)).toBe(true)
    } finally {
      cleanup()
    }
  })
})

describe('the browse listener secret (RUN-06)', () => {
  const SECRET = 'b7Q2xK9mVn4Lp8Rt3Ws6Yz1Ac5De0FgHj' // gitleaks:allow: a test value, not a secret (OPS-05)
  it("is read for the Specs agent's web reader too (AGT-8), the agent's own browser staying on the allow-list", () => {
    const tokenFile = file(DEV_TOKEN)
    const webCfg = devConfig(tokenFile, { NEXGILE_SPECS_WEB_SEARCH: 'on', NEXGILE_EGRESS_BROWSE_APPROVED: 'D12', HTTPS_PROXY: 'http://egress:3128', NEXGILE_EGRESS_BROWSE_SECRET: SECRET })
    expect(webCfg.browser.mode).toBe('allowlist')
    expect(readRunnerSecrets(webCfg, { NEXGILE_EGRESS_BROWSE_SECRET: SECRET }).browseSecret).toBe(SECRET)
    expect(lines.join('\n')).not.toContain(SECRET)
  })

  it('is read in public mode only', () => {
    const tokenFile = file(DEV_TOKEN)
    const publicCfg = devConfig(tokenFile, { NEXGILE_EGRESS_BROWSE_MODE: 'public', NEXGILE_EGRESS_BROWSE_APPROVED: 'D12', HTTPS_PROXY: 'http://egress:3128', NEXGILE_EGRESS_BROWSE_SECRET: SECRET })
    expect(readRunnerSecrets(publicCfg, { NEXGILE_EGRESS_BROWSE_SECRET: ` ${SECRET}\n` }).browseSecret).toBe(SECRET)
    const allowlistCfg = devConfig(tokenFile)
    expect(readRunnerSecrets(allowlistCfg, { NEXGILE_EGRESS_BROWSE_SECRET: SECRET }).browseSecret).toBeUndefined()
    expect(lines.join('\n')).not.toContain(SECRET)
  })
})

describe('scrubSecretEnv', () => {
  it('removes every runner token and credential variable and the stand-in token, and nothing else', () => {
    const env: Record<string, string | undefined> = {
      NEXGILE_RUNNER_DEV_TOKEN_FILE: '/tmp/t',
      NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile/runner-credential',
      NEXGILE_RUNNER_SESSION_TOKEN: 'x',
      NEXGILE_SERVER_TOKEN: 'y',
      NEXGILE_RUNNER_MODE: 'dev',
      NEXGILE_RUNNER_TOKEN_ISSUER: 'http://issuer',
      NEXGILE_CONFIG_DIR: '/cfg',
      NEXGILE_EGRESS_BROWSE_SECRET: 'the gateway browse listener secret',
      NEXGILE_EGRESS_BROWSE_MODE: 'public',
      DEEPSEEK_API_KEY: 'kept for the LLM connection',
      PATH: '/usr/bin',
    }
    expect(scrubSecretEnv(env)).toEqual(['NEXGILE_EGRESS_BROWSE_SECRET', 'NEXGILE_RUNNER_CREDENTIAL_FILE', 'NEXGILE_RUNNER_DEV_TOKEN_FILE', 'NEXGILE_RUNNER_SESSION_TOKEN', 'NEXGILE_RUNNER_TOKEN_ISSUER', 'NEXGILE_SERVER_TOKEN'])
    expect(Object.keys(env).sort()).toEqual(['DEEPSEEK_API_KEY', 'NEXGILE_CONFIG_DIR', 'NEXGILE_EGRESS_BROWSE_MODE', 'NEXGILE_RUNNER_MODE', 'PATH'])
  })

  it('works on process.env, so a child process inherits none of them', () => {
    process.env.NEXGILE_RUNNER_DEV_TOKEN_FILE = '/tmp/x'
    scrubSecretEnv()
    expect(process.env.NEXGILE_RUNNER_DEV_TOKEN_FILE).toBeUndefined()
    const child = spawnSync('env', [], { encoding: 'utf8' })
    expect(child.stdout).not.toContain('NEXGILE_RUNNER_DEV_TOKEN_FILE')
  })
})

// --- read-only setup -------------------------------------------------------------------------------

/**
 * A credential file whose delete fails as it does on a read-only mount: as root, a tmpfs remounted
 * read-only (EROFS) read by uid 65534; as another user, a folder without write permission (EACCES).
 */
function readOnlySetup(): { credential: string; uid: number | null; cleanup: () => void } | null {
  // A read-only folder by its mode needs POSIX permission bits, which Windows does not have
  if (process.platform === 'win32') return null
  const isRoot = process.getuid?.() === 0
  const dir = mkdtempSync(join(tmpdir(), 'ro-cred-'))
  const credential = join(dir, 'runner-credential')
  if (!isRoot) {
    writeFileSync(credential, `${newBootstrapToken()}\n`, { mode: 0o600 })
    chmodSync(dir, 0o555)
    return { credential, uid: null, cleanup: () => chmodSync(dir, 0o755) }
  }
  if (spawnSync('which', ['setpriv']).status !== 0) return null
  if (spawnSync('mount', ['-t', 'tmpfs', '-o', 'size=1m,mode=0755', 'tmpfs', dir]).status !== 0) return null
  writeFileSync(credential, `${newBootstrapToken()}\n`, { mode: 0o644 })
  if (spawnSync('mount', ['-o', 'remount,ro', dir]).status !== 0) {
    spawnSync('umount', [dir])
    return null
  }
  return { credential, uid: NOBODY, cleanup: () => { spawnSync('umount', [dir]) } }
}
