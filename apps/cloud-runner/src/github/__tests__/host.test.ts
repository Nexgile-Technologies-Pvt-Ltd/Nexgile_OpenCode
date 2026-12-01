/**
 * RUN-03's GitHub host rules: `http:` only in development and test, no path on the web URL, the dev `gh`
 * variables only in development and test, and every refusal through the runner's configuration (exit 78).
 */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { readRunnerConfig, RunnerConfigError } from '../../config.ts'
import { readGitHubHost, repositoryOfPath } from '../host.ts'

const env = (vars: Record<string, string | undefined>) => (name: string) => {
  const v = vars[name]
  return v === undefined || v.trim() === '' ? undefined : v.trim()
}

function read(vars: Record<string, string | undefined>, environment: string) {
  const problems: string[] = []
  const out = readGitHubHost(env(vars), environment, problems)
  return { ...out, problems }
}

describe('readGitHubHost', () => {
  test('defaults to github.com', () => {
    const { github, problems } = read({}, 'production')
    expect(problems).toEqual([])
    expect(github).toMatchObject({ host: 'github.com', hostname: 'github.com', protocol: 'https:', isDotCom: true, apiBase: 'https://api.github.com', webBase: 'https://github.com' })
  })

  for (const url of ['http://host.docker.internal:4110', 'http://127.0.0.1:4110']) {
    for (const environment of ['development', 'test']) {
      test(`${url} is accepted with NEXGILE_ENV=${environment}`, () => {
        const { github, problems } = read({ GITHUB_API_URL: url, GITHUB_WEB_URL: url }, environment)
        expect(problems).toEqual([])
        expect(github.host).toBe(new URL(url).host)
        expect(github.hostname).toBe(new URL(url).hostname)
        expect(github.protocol).toBe('http:')
        expect(github.isDotCom).toBe(false)
      })
    }
    for (const environment of ['staging', 'production']) {
      test(`${url} is refused with NEXGILE_ENV=${environment}, naming the variables`, () => {
        const { problems } = read({ GITHUB_API_URL: url, GITHUB_WEB_URL: url }, environment)
        expect(problems).toEqual([
          'GITHUB_API_URL must be an https URL (http only when NEXGILE_ENV is development or test)',
          'GITHUB_WEB_URL must be an https URL (http only when NEXGILE_ENV is development or test)',
        ])
        expect(problems.join('\n')).not.toContain('127.0.0.1')
        expect(problems.join('\n')).not.toContain('docker')
      })
    }
  }

  for (const environment of ['development', 'test', 'staging', 'production']) {
    test(`a web URL with a path is refused with NEXGILE_ENV=${environment}`, () => {
      expect(read({ GITHUB_WEB_URL: 'https://ghe.example.com/github' }, environment).problems).toEqual(['GITHUB_WEB_URL must have no path (scheme, host and port only)'])
    })
  }

  test("GitHub Enterprise Server's /api/v3 path is allowed on the API URL", () => {
    const { github, problems } = read({ GITHUB_API_URL: 'https://ghe.example.com/api/v3/', GITHUB_WEB_URL: 'https://ghe.example.com' }, 'production')
    expect(problems).toEqual([])
    expect(github.apiBase).toBe('https://ghe.example.com/api/v3')
    expect(github.host).toBe('ghe.example.com')
  })

  test('a user, a query, a fragment, another scheme or a non-URL are refused', () => {
    expect(read({ GITHUB_WEB_URL: 'https://me:secret@github.com' }, 'production').problems).toEqual(['GITHUB_WEB_URL must not hold a user name or password'])
    expect(read({ GITHUB_WEB_URL: 'https://github.com?x=1' }, 'production').problems).toEqual(['GITHUB_WEB_URL must have no query or fragment'])
    expect(read({ GITHUB_API_URL: 'https://api.github.com#x' }, 'production').problems).toEqual(['GITHUB_API_URL must have no query or fragment'])
    expect(read({ GITHUB_WEB_URL: 'ftp://github.com' }, 'test').problems).toEqual(['GITHUB_WEB_URL must be an https URL (http only when NEXGILE_ENV is development or test)'])
    expect(read({ GITHUB_WEB_URL: 'not a url' }, 'test').problems).toEqual(['GITHUB_WEB_URL must be a URL'])
  })

  test('the host is lower-case and keeps a port', () => {
    const { github } = read({ GITHUB_WEB_URL: 'https://GHE.Example.com:8443' }, 'production')
    expect(github.host).toBe('ghe.example.com:8443')
    expect(github.hostname).toBe('ghe.example.com')
    expect(github.webBase).toBe('https://ghe.example.com:8443')
  })

  test('NEXGILE_DEV_GH_* is taken in development and test and refused in staging and production', () => {
    const vars = { NEXGILE_DEV_GH_HOST: 'host.docker.internal:4112', NEXGILE_DEV_GH_CA_FILE: '/etc/nexgile-dev/fake-github-ca.pem' }
    for (const environment of ['development', 'test']) {
      const { devGh, problems } = read(vars, environment)
      expect(problems).toEqual([])
      expect(devGh).toEqual({ host: 'host.docker.internal:4112', caFile: '/etc/nexgile-dev/fake-github-ca.pem' })
    }
    for (const environment of ['staging', 'production']) {
      expect(read({ NEXGILE_DEV_GH_HOST: 'localhost:4112' }, environment).problems).toEqual(['NEXGILE_DEV_GH_* is allowed only in development and test'])
      expect(read({ NEXGILE_DEV_GH_CA_FILE: '/x.pem' }, environment).problems).toEqual(['NEXGILE_DEV_GH_* is allowed only in development and test'])
    }
    expect(read({ NEXGILE_DEV_GH_HOST: 'a b' }, 'test').problems).toEqual(['NEXGILE_DEV_GH_HOST must be a host with an optional port (for example localhost:4112)'])
    expect(read({ NEXGILE_DEV_GH_CA_FILE: 'relative.pem' }, 'test').problems).toEqual(['NEXGILE_DEV_GH_CA_FILE must be an absolute path'])
  })
})

describe('through the runner configuration', () => {
  const platform = (extra: Record<string, string>) => ({
    NEXGILE_RUNNER_MODE: 'platform',
    NEXGILE_WORKSPACE_ID: '0190a000-0000-7000-8000-0000000000a1',
    NEXGILE_RUNNER_ID: '0190a000-0000-7000-8000-0000000000a2',
    NEXGILE_PLATFORM_URL: 'https://platform.internal',
    NEXGILE_RUNNER_TOKEN_ISSUER: 'https://app.nexgile.example',
    NEXGILE_RPC_TLS_CERT: import.meta.path,
    NEXGILE_RPC_TLS_KEY: import.meta.path,
    ...extra,
  })

  test('production with the fake GitHub or NEXGILE_DEV_GH_HOST is refused, naming the variable', () => {
    const problems = (vars: Record<string, string>) => {
      try {
        readRunnerConfig(platform(vars))
        return []
      } catch (error) {
        return (error as RunnerConfigError).problems
      }
    }
    expect(problems({ NEXGILE_ENV: 'production', GITHUB_WEB_URL: 'http://127.0.0.1:4110' })).toEqual(['GITHUB_WEB_URL must be an https URL (http only when NEXGILE_ENV is development or test)'])
    expect(problems({ NEXGILE_ENV: 'production', NEXGILE_DEV_GH_HOST: 'localhost:4112' })).toEqual(['NEXGILE_DEV_GH_* is allowed only in development and test'])
    expect(problems({ NEXGILE_ENV: 'production', GITHUB_WEB_URL: 'https://github.com/x' })).toEqual(['GITHUB_WEB_URL must have no path (scheme, host and port only)'])
    expect(problems({ NEXGILE_ENV: 'production', NEXGILE_GIT_CREDENTIAL_SOCKET: `/${'s'.repeat(120)}` })).toEqual(['NEXGILE_GIT_CREDENTIAL_SOCKET must be at most 100 bytes long (a Unix socket path)'])
    expect(problems({ NEXGILE_ENV: 'production' })).toEqual([])
  })

  test('the defaults: github.com, the helpers of this checkout, a 10 minute clone timeout', () => {
    const cfg = readRunnerConfig(platform({ NEXGILE_ENV: 'production' }))
    expect(cfg.github.host).toBe('github.com')
    expect(cfg.gitHelpersDir.endsWith(join('infra', 'runner', 'bin')) || cfg.gitHelpersDir === '/opt/nexgile/bin').toBe(true)
    expect(cfg.cloneTimeoutMs).toBe(600_000)
    expect(cfg.gitCredentialSocket).toBeUndefined()
  })
})

describe('repositoryOfPath', () => {
  test('reads Git paths as owner/name, lower-case', () => {
    expect(repositoryOfPath('acme-dev/hello-world.git')).toBe('acme-dev/hello-world')
    expect(repositoryOfPath('/Acme-Dev/Hello-World.git')).toBe('acme-dev/hello-world')
    expect(repositoryOfPath('acme-dev/hello-world/')).toBe('acme-dev/hello-world')
    expect(repositoryOfPath('acme-dev/hello.world')).toBe('acme-dev/hello.world')
  })

  test('refuses anything else', () => {
    for (const path of ['', 'acme-dev', '../config', 'acme-dev/../config', './x', 'a/b/c', 'evil.example/github.com/x', 'a b/c', '..', 'acme-dev/..', 'acme-dev/.git']) {
      expect(repositoryOfPath(path)).toBeNull()
    }
  })
})
