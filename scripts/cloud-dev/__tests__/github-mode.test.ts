/**
 * `--github=fake` and `--github=app` (OPS-01 steps 5 and 6), and the test App's manifest against
 * PLT-05 step 1's permissions and events (the fake App has the same ones).
 */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { generateKeyPairSync } from 'node:crypto'
import { parseEnvFile } from '../env.ts'
import { GITHUB_APP_KEYS, applyGitHubMode, fakeGitHubValues } from '../github-mode.ts'

const ROOT = resolve(import.meta.dir, '..', '..', '..')
const example = parseEnvFile(readFileSync(join(ROOT, 'infra', '.env.example'), 'utf8'))
const local = parseEnvFile('NEXGILE_DEV_GITHUB_WEBHOOK_SECRET=generated-webhook-secret\nGITHUB_APP_CLIENT_SECRET=generated-client-secret\n')
const fake = fakeGitHubValues(example, local, {}, '/repo')

function withKey<T>(pem: string, fn: (file: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'github-mode-'))
  try {
    const file = join(dir, 'app.pem')
    writeFileSync(file, pem)
    return fn(file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const ownApp = (keyFile: string) => ({
  ...fake,
  GITHUB_APP_ID: '424242', GITHUB_APP_SLUG: 'nexgile-dev-someone', GITHUB_APP_CLIENT_ID: 'Iv23liSomeone', GITHUB_APP_PRIVATE_KEY_FILE: keyFile,
  GITHUB_APP_WEBHOOK_SECRET: 'my-own-secret', GITHUB_APP_CLIENT_SECRET: 'my-client-secret',
})

describe('the fake App values', () => {
  it('are the fixture App\'s, with the run\'s ports and generated secret', () => {
    expect(fake).toMatchObject({
      GITHUB_API_URL: 'http://127.0.0.1:4110', GITHUB_WEB_URL: 'http://127.0.0.1:4110', GITHUB_APP_ID: '100001', GITHUB_APP_SLUG: 'nexgile-dev',
      GITHUB_APP_CLIENT_ID: 'Iv1.nexgiledev0001', GITHUB_APP_PRIVATE_KEY_FILE: '/repo/infra/.data/fake-github/app-key.pem',
      GITHUB_APP_WEBHOOK_SECRET: 'generated-webhook-secret', NEXGILE_DEV_GH_HOST: 'localhost:4112', NEXGILE_DEV_GH_CA_FILE: '/repo/infra/.data/fake-github/tls/cert.pem',
    })
    const moved = fakeGitHubValues(example, parseEnvFile('NEXGILE_DEV_GITHUB_PORT=5110\n'), { NEXGILE_DEV_GITHUB_TLS_PORT: '5112' }, '/repo')
    expect(moved.GITHUB_API_URL).toBe('http://127.0.0.1:5110')
    expect(moved.NEXGILE_DEV_GH_HOST).toBe('localhost:5112')
  })
})

describe('--github=fake', () => {
  it('keeps the fake values and says nothing when they are unchanged', () => {
    const mode = applyGitHubMode({ ...fake }, 'fake', fake)
    expect(mode.problems).toEqual([])
    expect(mode.notes).toEqual([])
    expect(mode.env.GITHUB_APP_ID).toBe('100001')
  })

  it('uses the fake App even when infra/.env.local holds your own App, and says so', () => {
    withKey('x', (file) => {
      const mode = applyGitHubMode(ownApp(file), 'fake', fake)
      expect(mode.problems).toEqual([])
      expect(mode.env).toMatchObject({ GITHUB_APP_ID: '100001', GITHUB_APP_SLUG: 'nexgile-dev', GITHUB_APP_CLIENT_ID: 'Iv1.nexgiledev0001', GITHUB_APP_PRIVATE_KEY_FILE: fake.GITHUB_APP_PRIVATE_KEY_FILE, GITHUB_APP_WEBHOOK_SECRET: 'generated-webhook-secret', GITHUB_API_URL: 'http://127.0.0.1:4110' })
      // The client secret is the run's: the fake reads the same variable.
      expect(mode.env.GITHUB_APP_CLIENT_SECRET).toBe('my-client-secret')
      expect(mode.notes.join('\n')).toContain('--github=fake uses the fake App\'s GITHUB_APP_ID, GITHUB_APP_SLUG, GITHUB_APP_PRIVATE_KEY_FILE, GITHUB_APP_WEBHOOK_SECRET, GITHUB_APP_CLIENT_ID')
    })
  })
})

describe('--github=app', () => {
  const pem = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()

  it('refuses while the values are still the fake App\'s, naming each one', () => {
    const mode = applyGitHubMode({ ...fake, GITHUB_APP_CLIENT_SECRET: 'x' }, 'app', fake)
    expect(mode.problems.map(p => p.split(' ')[0])).toEqual(['GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'GITHUB_APP_CLIENT_ID', 'GITHUB_APP_PRIVATE_KEY_FILE'])
  })

  it('refuses a key file that is missing or not a PEM key, and empty secrets', () => {
    expect(applyGitHubMode(ownApp('/nonexistent/app.pem'), 'app', fake).problems).toEqual(['GITHUB_APP_PRIVATE_KEY_FILE names /nonexistent/app.pem, which does not exist'])
    withKey('not a key', (file) => {
      expect(applyGitHubMode(ownApp(file), 'app', fake).problems[0]).toContain('which is not a PEM private key')
    })
    withKey(pem, (file) => {
      const { GITHUB_APP_WEBHOOK_SECRET: _w, GITHUB_APP_CLIENT_SECRET: _c, ...rest } = ownApp(file)
      expect(applyGitHubMode(rest, 'app', fake).problems.map(p => p.split(' ')[0])).toEqual(['GITHUB_APP_WEBHOOK_SECRET', 'GITHUB_APP_CLIENT_SECRET'])
    })
  })

  it('points PLT-05 and RUN-03 at github.com and drops the fake\'s gh settings', () => {
    withKey(pem, (file) => {
      const mode = applyGitHubMode({ ...ownApp(file), NEXGILE_DEV_WEBHOOK_PROXY_URL: 'https://smee.io/abc' }, 'app', fake)
      expect(mode.problems).toEqual([])
      expect(mode.notes).toEqual([])
      expect(mode.env).toMatchObject({ GITHUB_API_URL: 'https://api.github.com', GITHUB_WEB_URL: 'https://github.com', GITHUB_APP_ID: '424242', GITHUB_APP_PRIVATE_KEY_FILE: file })
      expect(mode.env.NEXGILE_DEV_GH_HOST).toBeUndefined()
      expect(mode.env.NEXGILE_DEV_GH_CA_FILE).toBeUndefined()
    })
  })

  it('keeps a GitHub Enterprise address, and notes a missing webhook forwarder', () => {
    withKey(pem, (file) => {
      const mode = applyGitHubMode({ ...ownApp(file), GITHUB_API_URL: 'https://ghe.example.test/api/v3', GITHUB_WEB_URL: 'https://ghe.example.test' }, 'app', fake)
      expect(mode.env.GITHUB_API_URL).toBe('https://ghe.example.test/api/v3')
      expect(mode.notes[0]).toContain('NEXGILE_DEV_WEBHOOK_PROXY_URL is not set')
    })
  })

  it('lists PLT-05\'s six App settings', () => {
    expect([...GITHUB_APP_KEYS]).toEqual(['GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'GITHUB_APP_PRIVATE_KEY_FILE', 'GITHUB_APP_WEBHOOK_SECRET', 'GITHUB_APP_CLIENT_ID', 'GITHUB_APP_CLIENT_SECRET'])
  })
})

describe('infra/dev/github-app-manifest.json', () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'infra', 'dev', 'github-app-manifest.json'), 'utf8'))
  const fixtures = JSON.parse(readFileSync(join(ROOT, 'infra', 'dev', 'fake-github', 'fixtures.json'), 'utf8'))

  it('has PLT-05 step 1\'s permissions and events, SYNC-6\'s issue_comment, and no workflows permission', () => {
    expect(manifest.default_permissions).toEqual({ metadata: 'read', contents: 'write', pull_requests: 'write', issues: 'write', checks: 'write', statuses: 'read', actions: 'read' })
    // SYNC-6: "/nexgile drift" in a pull request comment re-runs the drift check (docs/cloud/github-app.md)
    // AUT-3: issues, releases and workflow runs start tasks at once (docs/cloud/start-a-task.md)
    expect([...manifest.default_events].sort()).toEqual(['check_run', 'check_suite', 'issue_comment', 'issues', 'pull_request', 'pull_request_review', 'pull_request_review_comment', 'push', 'release', 'repository', 'status', 'workflow_run'])
    expect(manifest.default_permissions.workflows).toBeUndefined()
  })

  it('does not list the events every App receives and none can subscribe to', () => {
    expect(manifest.default_events).not.toContain('installation')
    expect(manifest.default_events).not.toContain('installation_repositories')
  })

  it('is a valid manifest with placeholder URLs, private', () => {
    for (const key of ['name', 'url', 'hook_attributes', 'redirect_url', 'callback_urls', 'request_oauth_on_install', 'public', 'default_permissions', 'default_events']) expect(manifest).toHaveProperty(key)
    expect(manifest.public).toBe(false)
    expect(manifest.name).toContain('REPLACE-WITH')
    expect(manifest.hook_attributes.url).toContain('REPLACE-WITH')
    expect(manifest.callback_urls).toEqual(['http://localhost:5180/api/v1/git/github/callback'])
  })

  it('asks for the user authorization during installation (PLT-05 step 1), so GitHub sends the person to the callback URL', () => {
    // GitHub Docs, "Registering a GitHub App": with "Request user authorization (OAuth) during installation" no setup
    // URL can be entered; users are redirected to the callback URL instead.
    expect(manifest.request_oauth_on_install).toBe(true)
    expect(manifest.setup_url).toBeUndefined()
    expect(manifest.setup_on_update).toBeUndefined()
  })

  it('matches the fake App, so the fake behaves like a registered App', () => {
    // two of the permissions that an App works without: docs/cloud/github-app.md, "Optional permissions" (BLD-8, AUT-3)
    expect(fixtures.app.permissions).toEqual({ ...manifest.default_permissions, repository_creation: 'write', deployments: 'read' })
    expect([...fixtures.app.events].sort()).toEqual([...manifest.default_events].sort())
  })
})
