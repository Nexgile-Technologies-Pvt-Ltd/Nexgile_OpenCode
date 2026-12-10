/**
 * RUN-19 follow-up: the fake GitLab's certificate (`NEXGILE_DEV_GITLAB_HOST`, `NEXGILE_DEV_GITLAB_CA_FILE`), trusted
 * by the runner's Git for that address only. The last case runs real Git over HTTPS against the fake GitLab with a
 * certificate of its own.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createFakeGitLab, type FakeGitLab } from '../../../../platform-api/test/fakes/fake-gitlab.ts'
import { ensureTlsCert } from '../../../../../infra/dev/fake-github/tls.ts'
import { devGitLabCaArgs, readDevGitLabCa } from '../dev-ca.ts'
import { renderGitConfig } from '../../github/gitconfig.ts'
import { runnerGitTransportArgs } from '../../github/checkouts.ts'
import { readGitHubHost } from '../../github/host.ts'

const dir = mkdtempSync(join(tmpdir(), 'nexgile-dev-ca-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const read = (vars: Record<string, string>, environment: string | undefined) => {
  const problems: string[] = []
  const ca = readDevGitLabCa(name => vars[name], environment, problems)
  return { ca, problems }
}

describe('NEXGILE_DEV_GITLAB_HOST and NEXGILE_DEV_GITLAB_CA_FILE', () => {
  const both = { NEXGILE_DEV_GITLAB_HOST: 'Host.Docker.Internal:4111', NEXGILE_DEV_GITLAB_CA_FILE: '/etc/nexgile-dev/fake-gitlab-ca.pem' }

  test('neither: nothing, and no problem in any environment', () => {
    for (const environment of ['production', 'staging', 'development', 'test', undefined]) expect(read({}, environment)).toEqual({ ca: null, problems: [] })
  })

  test('both, in development and test: the URL Git matches (host lower-cased, port kept) and the file', () => {
    for (const environment of ['development', 'test']) {
      expect(read(both, environment)).toEqual({ ca: { url: 'https://host.docker.internal:4111/', caFile: '/etc/nexgile-dev/fake-gitlab-ca.pem' }, problems: [] })
    }
    expect(read({ ...both, NEXGILE_DEV_GITLAB_HOST: 'localhost' }, 'test').ca?.url).toBe('https://localhost/')
  })

  test('refused outside development and test, and one without the other, naming the variables', () => {
    for (const environment of ['production', 'staging', undefined]) {
      expect(read(both, environment)).toEqual({ ca: null, problems: ['NEXGILE_DEV_GITLAB_* is allowed only in development and test'] })
      expect(read({ NEXGILE_DEV_GITLAB_CA_FILE: '/x.pem' }, environment).problems).toEqual(['NEXGILE_DEV_GITLAB_* is allowed only in development and test'])
    }
    for (const one of [{ NEXGILE_DEV_GITLAB_HOST: 'localhost:4111' }, { NEXGILE_DEV_GITLAB_CA_FILE: '/x.pem' }] as Record<string, string>[]) {
      expect(read(one, 'development')).toEqual({ ca: null, problems: ['NEXGILE_DEV_GITLAB_HOST and NEXGILE_DEV_GITLAB_CA_FILE go together: set both or neither'] })
    }
  })

  test('a host that is not host[:port] or a file that is not an absolute path is refused; nothing is half-applied', () => {
    for (const host of ['a b', 'https://localhost:4111', 'localhost:4111/x', 'localhost:', 'user@localhost', 'localhost:4111"']) {
      expect(read({ ...both, NEXGILE_DEV_GITLAB_HOST: host }, 'development')).toEqual({ ca: null, problems: ['NEXGILE_DEV_GITLAB_HOST must be a host with an optional port (for example host.docker.internal:4111)'] })
    }
    for (const file of ['certs/ca.pem', '/etc/ca".pem', '/etc/ca\n[core]\n\tsshCommand = x', '/etc/ca\\.pem']) {
      expect(read({ ...both, NEXGILE_DEV_GITLAB_CA_FILE: file }, 'development')).toEqual({ ca: null, problems: ['NEXGILE_DEV_GITLAB_CA_FILE must be an absolute path'] })
    }
  })

  test("Git's settings: one -c on the runner's own commands and one [http] section in ~/.gitconfig, none without", () => {
    const ca = { url: 'https://host.docker.internal:4111/', caFile: '/etc/nexgile-dev/fake-gitlab-ca.pem' }
    expect(devGitLabCaArgs(ca)).toEqual(['-c', 'http.https://host.docker.internal:4111/.sslCAInfo=/etc/nexgile-dev/fake-gitlab-ca.pem'])
    expect(devGitLabCaArgs(null)).toEqual([])
    const args = runnerGitTransportArgs({ helpersDir: '/opt/nexgile/bin', allowHttp: true, devGitLabCa: ca })
    expect(args.slice(-2)).toEqual(['-c', 'http.https://host.docker.internal:4111/.sslCAInfo=/etc/nexgile-dev/fake-gitlab-ca.pem'])
    expect(runnerGitTransportArgs({ helpersDir: '/opt/nexgile/bin', allowHttp: true }).join(' ')).not.toContain('sslCAInfo')

    const problems: string[] = []
    const { github } = readGitHubHost(name => ({ GITHUB_WEB_URL: 'http://host.docker.internal:4110', GITHUB_API_URL: 'http://host.docker.internal:4110/api/v3' })[name], 'development', problems)
    expect(problems).toEqual([])
    const file = join(dir, 'gitconfig')
    writeFileSync(file, renderGitConfig({ homeDir: dir, host: github, helpersDir: '/opt/nexgile/bin', allowHttp: true, devGitLabCa: ca }))
    const urlmatch = (url: string) => spawnSync('git', ['config', '-f', file, '--get-urlmatch', 'http.sslCAInfo', url], { encoding: 'utf8' }).stdout.trim()
    expect(urlmatch('https://host.docker.internal:4111/acme/platform/api.git')).toBe(ca.caFile)
    // only that address: another port, another host and github.com keep the system's roots
    expect(urlmatch('https://host.docker.internal:4112/acme/api.git')).toBe('')
    expect(urlmatch('https://gitlab.com/acme/api.git')).toBe('')
    expect(urlmatch('https://github.com/acme/api.git')).toBe('')
    expect(renderGitConfig({ homeDir: dir, host: github, helpersDir: '/opt/nexgile/bin', allowHttp: true })).not.toContain('sslCAInfo')
  })
})

// The runner's Git runs in its Linux image only. Git for Windows on CI uses Windows' own TLS (schannel), which words
// the refusal its own way and takes no CA file unless told to: what it does says nothing about the runner.
describe.skipIf(process.platform === 'win32')('real Git against the fake GitLab over HTTPS with its own certificate', () => {
  let gl: FakeGitLab
  let certFile = ''
  let token = ''
  let skip: string | null = null

  beforeAll(async () => {
    const tls = ensureTlsCert(join(dir, 'tls'))
    if ('error' in tls) {
      skip = tls.error
      return
    }
    certFile = tls.certFile
    gl = createFakeGitLab({ port: 0, baseUrl: port => `https://localhost:${port}`, tls, gitRoot: join(dir, 'git') })
    gl.addGroup({ id: 10, fullPath: 'acme' })
    gl.addProject({ id: 101, path: 'api', groupId: 10, defaultBranch: 'main' })
    gl.seedRepository(101, { 'README.md': '# api\n' })
    token = `glpat-${randomBytes(15).toString('base64url')}`
    gl.addToken(token, { kind: 'project', targetId: 101, scopes: ['read_repository', 'write_repository'] })
  })
  afterAll(() => gl?.stop())

  test("git ls-remote: refused for the unknown certificate without the setting, works with the runner's argument", async () => {
    if (skip) {
      console.warn(`[dev-ca] skipped: no certificate could be made (${skip})`)
      return
    }
    const host = new URL(gl.baseUrl).host
    const ca = read({ NEXGILE_DEV_GITLAB_HOST: host, NEXGILE_DEV_GITLAB_CA_FILE: certFile }, 'test').ca!
    // the token goes in a header, as the credential helper's answer would; never in the URL or an argument a log keeps
    // as in a runner container: no CA variable from this machine (GIT_SSL_CAINFO would override any sslCAInfo setting)
    const env: Record<string, string | undefined> = { ...process.env, GIT_SSL_CAINFO: undefined, GIT_SSL_CAPATH: undefined, SSL_CERT_FILE: undefined, SSL_CERT_DIR: undefined, CURL_CA_BUNDLE: undefined, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`oauth2:${token}`).toString('base64')}` }
    // asynchronously: the fake answers from this process, so a synchronous spawn would never get its answer
    const lsRemote = async (extra: string[]) => {
      const p = Bun.spawn(['git', ...extra, 'ls-remote', `${gl.baseUrl}/acme/api.git`, 'refs/heads/main'], { env, stdout: 'pipe', stderr: 'pipe' })
      const [stdout, stderr, status] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
      return { stdout, stderr, status }
    }
    const without = await lsRemote([])
    expect(without.status).not.toBe(0)
    // OpenSSL's and GnuTLS's wording (newer GnuTLS builds: "SSL certificate verification failed: certificate signer not trusted")
    expect(without.stderr).toMatch(/SSL certificate problem|self[- ]signed|unable to get local issuer|certificate verification failed|signer not trusted/i)
    const withCa = await lsRemote(devGitLabCaArgs(ca))
    expect([withCa.status, withCa.stderr.trim()]).toEqual([0, ''])
    expect(withCa.stdout).toMatch(/^[0-9a-f]{40}\trefs\/heads\/main\n$/)
    // the same file for another port of the same host is not trusted
    const other = read({ NEXGILE_DEV_GITLAB_HOST: `${new URL(gl.baseUrl).hostname}:1`, NEXGILE_DEV_GITLAB_CA_FILE: certFile }, 'test').ca!
    expect((await lsRemote(devGitLabCaArgs(other))).status).not.toBe(0)
    expect(`${without.stdout}${without.stderr}${withCa.stdout}${withCa.stderr}`).not.toContain(token)
  }, 60_000)
})
