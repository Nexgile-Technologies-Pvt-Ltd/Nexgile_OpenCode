/**
 * OPS-03 M1: scripts/deploy/production-releases.ts (the production release list for `migrate verify`) and
 * scripts/deploy/web-env.ts (the build-time values of each environment's web build). No network: the GitHub API is
 * a fake `get`.
 */
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { githubGet, main as releasesMain, productionReleases, type Get } from '../production-releases.ts'
import { ENVIRONMENTS, main as webEnvMain, readWebEnv, resolveWebEnv, WEB_ENV_DIR } from '../web-env.ts'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const C = 'c'.repeat(40)

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-deploy-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A fake GitHub: deployments of `production` and their statuses; records every path asked for. */
function fakeGithub(deployments: Array<{ id: number; sha: string; states: string[] }>, pageSize = 100): { get: Get; paths: string[] } {
  const paths: string[] = []
  const get: Get = async (path) => {
    paths.push(path)
    const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? '1')
    const slice = <T>(items: T[]) => items.slice((page - 1) * pageSize, page * pageSize)
    const status = /\/deployments\/(\d+)\/statuses/.exec(path)
    if (status) return slice((deployments.find((d) => d.id === Number(status[1]))?.states ?? []).map((state) => ({ state })))
    if (path.includes('/deployments?environment=production')) return slice(deployments.map(({ id, sha }) => ({ id, sha, environment: 'production' })))
    throw new Error(`unexpected ${path}`)
  }
  return { get, paths }
}

describe('production-releases.ts', () => {
  test('lists each SHA once that ever had a success status (superseded deployments are inactive, still deployed)', async () => {
    const { get, paths } = fakeGithub([
      { id: 3, sha: C, states: ['in_progress', 'failure'] },
      { id: 2, sha: B, states: ['inactive', 'success', 'in_progress'] },
      { id: 1, sha: A, states: ['success'] },
      { id: 0, sha: A, states: ['failure'] },
    ])
    expect(await productionReleases(get, 'Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode')).toEqual({ releases: [B, A], deployments: 4 })
    expect(paths[0]).toBe('/repos/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/deployments?environment=production&per_page=100&page=1')
    expect(paths.filter((p) => p.includes('/deployments/0/'))).toEqual([])
  })

  test('nothing deployed is an empty list, not an error', async () => {
    expect(await productionReleases(fakeGithub([]).get, 'o/r')).toEqual({ releases: [], deployments: 0 })
  })

  test('reads every page (150 deployments: two pages of deployments, then each one\'s statuses)', async () => {
    const full = fakeGithub(Array.from({ length: 150 }, (_, i) => ({ id: i, sha: (i.toString(16).padStart(2, '0') + 'a'.repeat(38)).slice(0, 40), states: ['success'] })))
    expect((await productionReleases(full.get, 'o/r')).releases).toHaveLength(150)
    expect(full.paths.filter((p) => p.includes('environment=production'))).toEqual([
      '/repos/o/r/deployments?environment=production&per_page=100&page=1',
      '/repos/o/r/deployments?environment=production&per_page=100&page=2',
    ])
  })

  test('an API error, a bad repository name or a bad sha fails (never an empty list)', async () => {
    const denied: Get = async () => {
      throw new Error('GET /repos/o/r/deployments answered 403: Resource not accessible by integration')
    }
    await expect(productionReleases(denied, 'o/r')).rejects.toThrow('403')
    await expect(productionReleases(fakeGithub([]).get, 'not a repo')).rejects.toThrow('owner/name')
    await expect(productionReleases(fakeGithub([{ id: 1, sha: 'abc', states: ['success'] }]).get, 'o/r')).rejects.toThrow('not a full git sha')
  })

  test('githubGet sends the token and names the status and message on failure, never the token', async () => {
    const seen: Array<{ url: string; auth: string | null }> = []
    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), auth: new Headers(init?.headers).get('authorization') })
      return new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 })
    }) as typeof fetch
    const get = githubGet('ghs_secret_value', 'https://api.example.test', fakeFetch)
    const err = await get('/repos/o/r/deployments').catch((e: Error) => e)
    expect((err as Error).message).toBe('GET /repos/o/r/deployments answered 401: Bad credentials')
    expect((err as Error).message).not.toContain('ghs_secret_value')
    expect(seen).toEqual([{ url: 'https://api.example.test/repos/o/r/deployments', auth: 'Bearer ghs_secret_value' }])
  })

  test('the command writes the file migrate verify reads, and exits 1 on an error', async () => {
    const dir = tempDir()
    const out = join(dir, 'releases.json')
    const log = spyOn(console, 'log').mockImplementation(() => {})
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await releasesMain(['--out', out], { GITHUB_REPOSITORY: 'o/r' }, fakeGithub([{ id: 1, sha: A, states: ['success'] }]).get)).toBe(0)
      expect(JSON.parse(readFileSync(out, 'utf8'))).toMatchObject({ environment: 'production', releases: [A], deployments: 1 })
      expect(await releasesMain(['--out', out], { GITHUB_REPOSITORY: 'o/r' })).toBe(1)
      expect(error.mock.calls.at(-1)?.[0]).toContain('GITHUB_TOKEN is not set')
      expect(await releasesMain([], {})).toBe(2)
    } finally {
      log.mockRestore()
      error.mockRestore()
    }
  })
})

describe('web-env.ts', () => {
  test('staging and production list the same keys, and both pass the rules', () => {
    const keys = ENVIRONMENTS.map((env) => Object.keys(readWebEnv(env)).sort())
    expect(keys[0]).toEqual(keys[1]!)
    expect(keys[0]).toContain('NEXGILE_WEB_PUBLIC_SENTRY_DSN')
  })

  test('every key apps/web reads at build time is in the files, or is the release the script sets', () => {
    const declared = readFileSync(join(WEB_ENV_DIR, '../../../apps/web/src/vite-env.d.ts'), 'utf8')
    const read = [...declared.matchAll(/readonly (NEXGILE_WEB_PUBLIC_[A-Z0-9_]+)/g)].map((m) => m[1]!)
    expect(read.length).toBeGreaterThan(0)
    const keys = Object.keys(readWebEnv('staging'))
    expect(read.filter((k) => k !== 'NEXGILE_WEB_PUBLIC_RELEASE' && !keys.includes(k))).toEqual([])
  })

  function write(json: unknown): string {
    const dir = tempDir()
    writeFileSync(join(dir, 'staging.json'), typeof json === 'string' ? json : JSON.stringify(json))
    return dir
  }

  test('refuses names outside the public prefix, secret names, the release key, non-strings and line breaks', () => {
    expect(() => readWebEnv('staging', write({ DATABASE_URL: 'x' }))).toThrow('is not a NEXGILE_WEB_PUBLIC_* name')
    expect(() => readWebEnv('staging', write({ NEXGILE_WEB_PUBLIC_API_KEY: 'x' }))).toThrow('names a secret')
    expect(() => readWebEnv('staging', write({ NEXGILE_WEB_PUBLIC_GITHUB_TOKEN: 'x' }))).toThrow('names a secret')
    expect(() => readWebEnv('staging', write({ NEXGILE_WEB_PUBLIC_RELEASE: 'x' }))).toThrow('set by this script')
    expect(() => readWebEnv('staging', write({ NEXGILE_WEB_PUBLIC_X: 1 }))).toThrow('must be a string')
    expect(() => readWebEnv('staging', write({ NEXGILE_WEB_PUBLIC_X: 'a\nNEXGILE_WEB_PUBLIC_Y=b' }))).toThrow('line break')
    expect(() => readWebEnv('staging', write('[1]'))).toThrow('must hold an object')
    expect(() => readWebEnv('staging', write('{'))).toThrow('is not JSON')
    expect(() => readWebEnv('preview')).toThrow('unknown environment')
    // A key that merely contains KEY inside a word is fine (KEYBOARD), and the frames build's key is allowed.
    expect(readWebEnv('staging', write({ NEXGILE_WEB_PUBLIC_KEYBOARD_HELP_URL: 'x', NEXGILE_FRAMES_APP_ORIGINS: 'https://app.{domain}' }))).toEqual({
      NEXGILE_WEB_PUBLIC_KEYBOARD_HELP_URL: 'x',
      NEXGILE_FRAMES_APP_ORIGINS: 'https://app.{domain}',
    })
  })

  test('fills {domain}, adds the release, and refuses a short sha or a missing domain', () => {
    expect(resolveWebEnv({ NEXGILE_WEB_PUBLIC_ACCOUNT_URL: 'https://account.{domain}/' }, { release: A, domain: 'staging.example.org' })).toEqual({
      NEXGILE_WEB_PUBLIC_ACCOUNT_URL: 'https://account.staging.example.org/',
      NEXGILE_WEB_PUBLIC_RELEASE: A,
    })
    expect(() => resolveWebEnv({}, { release: 'abc1234' })).toThrow('full git sha')
    expect(() => resolveWebEnv({ NEXGILE_WEB_PUBLIC_X: '{domain}' }, { release: A })).toThrow('no domain was given')
  })

  test('the command appends KEY=value lines to $GITHUB_ENV; without a domain it uses <env>.invalid and says so', () => {
    const dir = write({ NEXGILE_WEB_PUBLIC_ACCOUNT_URL: 'https://account.{domain}' })
    const githubEnv = join(dir, 'github-env')
    writeFileSync(githubEnv, 'EARLIER=1\n')
    const log = spyOn(console, 'log').mockImplementation(() => {})
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(webEnvMain(['staging', '--release', A, '--github-env', githubEnv], {}, dir)).toBe(0)
      expect(readFileSync(githubEnv, 'utf8')).toBe(`EARLIER=1\nNEXGILE_WEB_PUBLIC_ACCOUNT_URL=https://account.staging.invalid\nNEXGILE_WEB_PUBLIC_RELEASE=${A}\n`)
      expect(log.mock.calls[0]?.[0]).toContain('uses staging.invalid, which never resolves, and must not be deployed')
      expect(webEnvMain(['staging', '--release', A], { NEXGILE_STAGING_DOMAIN: 'staging.example.org' }, dir)).toBe(0)
      expect(log.mock.calls.map((c) => c[0])).toContain('NEXGILE_WEB_PUBLIC_ACCOUNT_URL=https://account.staging.example.org')
      expect(webEnvMain(['staging', '--release', A, '--domain', 'bad domain;rm'], {}, dir)).toBe(1)
      expect(webEnvMain(['staging'], {}, dir)).toBe(2)
    } finally {
      log.mockRestore()
      error.mockRestore()
    }
  })
  test("fills {frames_domain} from OPS-02's frames domain, which must be a separate site from the app's", () => {
    expect(resolveWebEnv({ NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.{frames_domain}', NEXGILE_FRAMES_APP_ORIGINS: 'https://app.{domain}' }, { release: A, domain: 'staging.example.org', frames_domain: 'staging.example-frames.org' })).toEqual({
      NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.staging.example-frames.org',
      NEXGILE_FRAMES_APP_ORIGINS: 'https://app.staging.example.org',
      NEXGILE_WEB_PUBLIC_RELEASE: A,
    })
    expect(() => resolveWebEnv({ NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.{frames_domain}' }, { release: A, domain: 'x.org' })).toThrow('no frames domain was given (--frames-domain or NEXGILE_<ENV>_FRAMES_DOMAIN)')
    const dir = write({ NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN: 'https://frames.{frames_domain}', NEXGILE_FRAMES_APP_ORIGINS: 'https://app.{domain}' })
    const log = spyOn(console, 'log').mockImplementation(() => {})
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      // No domains (a pull request build): both fall back to names that never resolve, each with its note.
      expect(webEnvMain(['staging', '--release', A], {}, dir)).toBe(0)
      const lines = log.mock.calls.map((c) => String(c[0]))
      expect(lines).toContain('NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN=https://frames.staging-frames.invalid')
      expect(lines).toContain('NEXGILE_FRAMES_APP_ORIGINS=https://app.staging.invalid')
      expect(lines.filter((l) => l.startsWith('note: '))).toEqual([
        'note: no domain for staging (NEXGILE_STAGING_DOMAIN is not set); this build uses staging.invalid, which never resolves, and must not be deployed',
        'note: no frames domain for staging (NEXGILE_STAGING_FRAMES_DOMAIN is not set); this build uses staging-frames.invalid, which never resolves, and must not be deployed',
      ])
      log.mockClear()
      const env = { NEXGILE_STAGING_DOMAIN: 'staging.example.org', NEXGILE_STAGING_FRAMES_DOMAIN: 'staging.example-frames.org' }
      expect(webEnvMain(['staging', '--release', A], env, dir)).toBe(0)
      expect(log.mock.calls.map((c) => c[0])).toContain('NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN=https://frames.staging.example-frames.org')
      // The option wins over the variable; the frames site may not be the app's domain or a name under it.
      expect(webEnvMain(['staging', '--release', A, '--frames-domain', 'staging.example.org'], env, dir)).toBe(1)
      expect(webEnvMain(['staging', '--release', A, '--frames-domain', 'frames.staging.example.org'], env, dir)).toBe(1)
      expect(String(error.mock.calls.at(-1)?.[0])).toContain('must be a separate site, not staging.example.org or a name under it')
      expect(webEnvMain(['staging', '--release', A, '--frames-domain', 'x/y'], env, dir)).toBe(1)
      expect(String(error.mock.calls.at(-1)?.[0])).toContain('the frames domain "x/y" is not a host name')
    } finally {
      log.mockRestore()
      error.mockRestore()
    }
  })
})
