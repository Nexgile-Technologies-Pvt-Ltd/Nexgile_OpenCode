/**
 * RUN-03's workspace bootstrap and `~/.gitconfig`: one workspace under the config folder whose default working
 * directory is its only checkout, or `NEXGILE_WORKSPACE_ROOT` with several, one project per connected repository, nothing
 * new on a second start; and the gitconfig as Git reads it, never written over a file the runner did not write.
 *
 * The bootstrap runs in a child process: the engine reads `NEXGILE_CONFIG_DIR` once, when its modules load.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setLogWriters } from '../../log.ts'
import { credentialHelperValue, GITCONFIG_MARKER, renderGitConfig, writeRunnerGitConfig } from '../gitconfig.ts'
import { runnerGitTransportArgs } from '../checkouts.ts'
import { readGitHubHost } from '../host.ts'

const dir = mkdtempSync(join(tmpdir(), 'bootstrap-ws-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const MODULE = resolve(import.meta.dir, '../bootstrap-workspace.ts')

function bootstrap(configDir: string, workspaceRoot: string, repositories: Array<{ nameWithOwner: string; path: string }>, name = 'Acme cloud', deletedAfter = '') {
  const script = `
    const { bootstrapCloudWorkspace } = await import(${JSON.stringify(MODULE)})
    const out = await bootstrapCloudWorkspace(${JSON.stringify({ name, configDir, workspaceRoot, repositories })})
    const { loadWorkspaceProjects } = await import('@nexgile/shared/projects')
    const { loadWorkspaceConfig } = await import('@nexgile/shared/workspaces')
    const { getWorkspaces, loadStoredConfig } = await import('@nexgile/shared/config')
    const { deleteProject } = await import('@nexgile/shared/projects')
    for (const p of loadWorkspaceProjects(out.rootPath)) if (p.config.name === ${JSON.stringify(deletedAfter)}) deleteProject(out.rootPath, p.config.slug)
    const projects = loadWorkspaceProjects(out.rootPath).map(p => ({ name: p.config.name, workingDirectory: p.config.workingDirectory, threadsOpenPullRequests: p.config.threadsOpenPullRequests ?? null }))
    const stored = loadStoredConfig()
    console.log('RESULT ' + JSON.stringify({ ...out, projects, defaults: loadWorkspaceConfig(out.rootPath)?.defaults ?? null, workspaces: stored.workspaces.length, active: stored.activeWorkspaceId, wsName: getWorkspaces()[0].name, settingsName: loadWorkspaceConfig(out.rootPath)?.name }))
  `
  const r = spawnSync(process.execPath, ['-e', script], { cwd: resolve(import.meta.dir, '../../..'), env: { ...process.env, NEXGILE_CONFIG_DIR: configDir }, encoding: 'utf8' })
  const line = r.stdout.split('\n').find(l => l.startsWith('RESULT '))
  if (!line) throw new Error(`bootstrap failed: ${r.stderr}\n${r.stdout}`)
  return JSON.parse(line.slice(7))
}

describe('bootstrapCloudWorkspace', () => {
  test('creates the workspace and one project per repository once; a second start creates nothing', () => {
    const configDir = join(dir, 'a', 'config')
    const workspaceRoot = join(dir, 'a', 'workspace')
    const repos = [
      { nameWithOwner: 'acme-dev/hello-world', path: join(workspaceRoot, 'acme-dev', 'hello-world') },
      { nameWithOwner: 'acme-dev/specs-demo', path: join(workspaceRoot, 'acme-dev', 'specs-demo') },
      { nameWithOwner: 'acme-sandbox/hello-world', path: join(workspaceRoot, 'acme-sandbox', 'hello-world') },
    ]
    const first = bootstrap(configDir, workspaceRoot, repos)
    expect(first.created).toBe(true)
    expect(first.rootPath.startsWith(join(configDir, 'workspaces', 'cloud'))).toBe(true)
    expect(first.workspaces).toBe(1)
    expect(first.active).toBe(first.workspaceId)
    expect(first.wsName).toBe('Acme cloud')
    expect(first.defaults.workingDirectory).toBe(workspaceRoot)
    expect(first.projectsCreated).toEqual(repos.map(r => r.nameWithOwner))
    expect(first.projects.map((p: { name: string }) => p.name).sort()).toEqual(['acme-sandbox/hello-world', 'hello-world', 'specs-demo'])
    expect(first.projects.find((p: { name: string }) => p.name === 'hello-world')).toEqual({ name: 'hello-world', workingDirectory: repos[0]!.path, threadsOpenPullRequests: null })

    const second = bootstrap(configDir, workspaceRoot, repos)
    expect(second.created).toBe(false)
    expect(second.workspaceId).toBe(first.workspaceId)
    expect(second.projectsCreated).toEqual([])
    expect(second.projects).toHaveLength(3)
    expect(second.workspaces).toBe(1)

    // A repository connected later gets its project; the others are left alone.
    const more = bootstrap(configDir, workspaceRoot, [...repos, { nameWithOwner: 'acme-dev/new-one', path: join(workspaceRoot, 'acme-dev', 'new-one') }])
    expect(more.projectsCreated).toEqual(['acme-dev/new-one'])
    expect(more.projects).toHaveLength(4)

    // Renamed on the platform meanwhile: the engine takes the new name, and keeps its own settings.
    const renamed = bootstrap(configDir, workspaceRoot, repos, 'Acme tickets & delays')
    expect(renamed).toMatchObject({ created: false, workspaceId: first.workspaceId, wsName: 'Acme tickets & delays', settingsName: 'Acme tickets & delays' })
    expect(renamed.defaults).toEqual(first.defaults)
  }, 60_000)

  test('a workstream the person deleted does not come back at the next start', () => {
    const configDir = join(dir, 'd', 'config')
    const workspaceRoot = join(dir, 'd', 'workspace')
    const repos = ['hello-world', 'specs-demo'].map(name => ({ nameWithOwner: `acme-dev/${name}`, path: join(workspaceRoot, 'acme-dev', name) }))
    expect(bootstrap(configDir, workspaceRoot, repos, 'Acme cloud', 'specs-demo').projectsCreated).toHaveLength(2)
    const again = bootstrap(configDir, workspaceRoot, repos)
    expect(again.projectsCreated).toEqual([])
    expect(again.projects.map((p: { name: string }) => p.name)).toEqual(['hello-world'])
  }, 60_000)

  test('keeps a workspace an earlier runner made at NEXGILE_WORKSPACE_ROOT, and gives it the default working directory', () => {
    const configDir = join(dir, 'b', 'config')
    const workspaceRoot = join(dir, 'b', 'workspace')
    mkdirSync(workspaceRoot, { recursive: true })
    const seeded = spawnSync(process.execPath, [resolve(import.meta.dir, '../../../scripts/dev-workspace.ts'), '--config', configDir, '--root', workspaceRoot], { encoding: 'utf8' })
    const before = JSON.parse(seeded.stdout.trim().split('\n').pop()!)
    const out = bootstrap(configDir, workspaceRoot, [{ nameWithOwner: 'acme-dev/hello-world', path: join(workspaceRoot, 'acme-dev', 'hello-world') }])
    expect(out.created).toBe(false)
    expect(out.workspaceId).toBe(before.id)
    expect(out.rootPath).toBe(before.rootPath)
    expect(out.defaults.workingDirectory).toBe(join(workspaceRoot, 'acme-dev', 'hello-world'))
    expect(out.projectsCreated).toEqual(['acme-dev/hello-world'])
  }, 60_000)

  test('new sessions of a workspace with one repository start in its checkout, also once another one is connected', () => {
    const configDir = join(dir, 'c', 'config')
    const workspaceRoot = join(dir, 'c', 'workspace')
    const only = { nameWithOwner: 'acme-dev/hello-world', path: join(workspaceRoot, 'acme-dev', 'hello-world') }
    expect(bootstrap(configDir, workspaceRoot, [only]).defaults.workingDirectory).toBe(only.path)
    const more = bootstrap(configDir, workspaceRoot, [only, { nameWithOwner: 'acme-dev/specs-demo', path: join(workspaceRoot, 'acme-dev', 'specs-demo') }])
    expect(more.defaults.workingDirectory).toBe(only.path)
  }, 60_000)
})

describe('~/.gitconfig', () => {
  const fakeHost = readGitHubHost(n => ({ GITHUB_API_URL: 'http://127.0.0.1:4110', GITHUB_WEB_URL: 'http://127.0.0.1:4110' } as Record<string, string>)[n], 'test', []).github
  const dotCom = readGitHubHost(() => undefined, 'production', []).github
  const get = (file: string, ...args: string[]) => execFileSync('git', ['config', '--file', file, ...args], { encoding: 'utf8' }).replace(/\n$/, '')

  test('Git reads the helper, the host section, the SSH rewrite, the transport rules and the identity', () => {
    const home = join(dir, 'home1')
    mkdirSync(home)
    const restore = setLogWriters({ info: () => {}, warn: () => {} })
    try {
      expect(writeRunnerGitConfig({ homeDir: home, host: fakeHost, helpersDir: '/opt/nexgile/bin', allowHttp: true, identity: { name: 'nexgile-dev[bot]', email: '100001001+nexgile-dev[bot]@users.noreply.github.com' } })).toBe('written')
    } finally {
      restore()
    }
    const file = join(home, '.gitconfig')
    // The helper's path, joined with the OS's separator (the runner itself runs on Linux). On Windows its backslashes
    // put it in the shell's quotes, as a path with a space is (credentialHelperValue)
    const helper = credentialHelperValue('/opt/nexgile/bin')
    expect(readFileSync(file, 'utf8').startsWith(GITCONFIG_MARKER)).toBe(true)
    expect(get(file, '--get-all', 'credential.helper').split('\n')).toEqual(['', helper])
    expect(get(file, '--get-all', 'credential.http://127.0.0.1:4110.helper').split('\n')).toEqual(['', helper])
    expect(get(file, '--get', 'credential.useHttpPath')).toBe('true')
    expect(get(file, '--get-all', 'url.http://127.0.0.1:4110/.insteadOf').split('\n')).toEqual(['git@127.0.0.1:', 'ssh://git@127.0.0.1/'])
    expect(get(file, '--get', 'protocol.allow')).toBe('never')
    // `git status` of a file 订单.md, in the terminal and for the agent, shows its name and not a row of numbers
    expect(get(file, '--get', 'core.quotePath')).toBe('false')
    expect(get(file, '--get', 'protocol.https.allow')).toBe('always')
    expect(get(file, '--get', 'protocol.http.allow')).toBe('always')
    expect(get(file, '--get', 'user.name')).toBe('nexgile-dev[bot]')
    expect(get(file, '--get', 'user.email')).toBe('100001001+nexgile-dev[bot]@users.noreply.github.com')
    expect(readFileSync(file, 'utf8')).toContain('127.0.0.1:4110')
  })

  test("RPO-9: the own address of a server behind a relay becomes the platform's, for what a submodule or a person names", () => {
    const home = join(dir, 'home-relay')
    mkdirSync(home)
    const restore = setLogWriters({ info: () => {}, warn: () => {} })
    const at = (id: string) => `https://app.nexgile.test/api/v1/git-relay/${id}`
    try {
      writeRunnerGitConfig({
        homeDir: home, host: fakeHost, helpersDir: '/opt/nexgile/bin', allowHttp: true,
        extraHosts: [
          { webBase: at('one'), insteadOf: 'https://git.plant.internal:8443', sshHost: 'git.plant.internal' },
          { webBase: at('two'), insteadOf: 'https://git.office.internal/gitlab/', sshHost: 'git.office.internal' },
          { webBase: at('three'), insteadOf: 'https://evil.example/"]\n[core]\n\tsshCommand = x', sshHost: null },
          // two connections to one server: the one that was made first has its address (the ids of connections are in that order)
          { webBase: at('zero'), insteadOf: 'https://git.plant.internal:8443', sshHost: null },
        ],
      })
    } finally {
      restore()
    }
    const file = join(home, '.gitconfig')
    const became = (url: string) => {
      const r = spawnSync('git', ['ls-remote', '--get-url', url], { cwd: home, env: { ...process.env, GIT_CONFIG_GLOBAL: file, GIT_CONFIG_NOSYSTEM: '1' }, encoding: 'utf8' })
      return r.stdout.trim()
    }
    expect(became('https://git.plant.internal:8443/plant/control.git')).toBe(`${at('one')}/plant/control.git`)
    expect(became('git@git.plant.internal:plant/control.git')).toBe(`${at('one')}/plant/control.git`)
    expect(became('https://git.office.internal/gitlab/plant/control.git')).toBe(`${at('two')}/plant/control.git`)
    // another port, and another path of the same host, are other servers
    for (const other of ['https://git.plant.internal/plant/control.git', 'https://git.office.internal/gitlab2/a.git']) expect(became(other)).toBe(other)
    expect(readFileSync(file, 'utf8')).not.toContain('sshCommand')
    expect(get(file, '--get', `credential.${at('two')}.useHttpPath`)).toBe('true')
  })

  test('RUN-19: each GitLab or generic host gets the helper and an SSH rewrite to its URL (with its sub-path); odd or repeated ones are left out', () => {
    const home = join(dir, 'home-gl')
    mkdirSync(home)
    const lines: string[] = []
    const restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l) })
    try {
      expect(writeRunnerGitConfig({
        homeDir: home, host: fakeHost, helpersDir: '/opt/nexgile/bin', allowHttp: true,
        extraHosts: [
          { webBase: 'https://git.example.com/gitlab', sshHost: 'git.example.com' },
          { webBase: 'https://gitlab.com/', sshHost: 'gitlab.com' },
          { webBase: 'https://gitlab.com', sshHost: 'gitlab.com' },
          { webBase: 'https://git.example.com/other', sshHost: 'git.example.com' },
          { webBase: 'http://127.0.0.1:4110', sshHost: '127.0.0.1' },
          { webBase: 'https://evil.example/"]\n[core]\n\tsshCommand = x', sshHost: 'evil.example' },
          { webBase: 'https://ok.example', sshHost: 'bad host' },
        ],
      })).toBe('written')
    } finally {
      restore()
    }
    const file = join(home, '.gitconfig')
    const helper = credentialHelperValue('/opt/nexgile/bin')
    for (const web of ['https://git.example.com/gitlab', 'https://gitlab.com', 'https://git.example.com/other', 'https://ok.example']) {
      expect(get(file, '--get-all', `credential.${web}.helper`).split('\n')).toEqual(['', helper])
      expect(get(file, '--get', `credential.${web}.useHttpPath`)).toBe('true')
    }
    // Git picks the sub-path's section for a URL under it
    expect(get(file, '--get-urlmatch', 'credential.useHttpPath', 'https://git.example.com/gitlab/acme/platform/api.git')).toBe('true')
    expect(get(file, '--get-all', 'url.https://git.example.com/gitlab/.insteadOf').split('\n')).toEqual(['git@git.example.com:', 'ssh://git@git.example.com/'])
    expect(get(file, '--get-all', 'url.https://gitlab.com/.insteadOf').split('\n')).toEqual(['git@gitlab.com:', 'ssh://git@gitlab.com/'])
    // One SSH rewrite per host name; GitHub's host keeps its own; nothing for an odd URL or host name
    const text = readFileSync(file, 'utf8')
    expect(text.match(/insteadOf = "git@git\.example\.com:"/g)).toHaveLength(1)
    expect(text.match(/\[credential "http:\/\/127\.0\.0\.1:4110"\]/g)).toHaveLength(1)
    expect(text).not.toContain('evil.example')
    expect(text).not.toContain('sshCommand')
    expect(text).not.toContain('git@bad host')
    expect(() => get(file, '--get', 'core.sshCommand')).toThrow()
    expect(lines.some(l => l.includes('"extraHosts":["https://git.example.com/gitlab"'))).toBe(true)
  })

  test('RPO-4: an SSH address names what follows the host: without the workspace of Bitbucket Cloud before it, and on a server below `scm/`, also with its port', () => {
    const file = join(dir, 'bitbucket.gitconfig')
    const render = (extraHosts: Parameters<typeof renderGitConfig>[0]['extraHosts']) => renderGitConfig({ homeDir: '/x', host: dotCom, helpersDir: '/opt/nexgile/bin', allowHttp: false, extraHosts })
    writeFileSync(file, render([
      { webBase: 'https://bitbucket.org/contoso', sshHost: 'bitbucket.org', sshBase: 'https://bitbucket.org' },
      { webBase: 'https://bitbucket.org/fabrikam', sshHost: 'bitbucket.org', sshBase: 'https://bitbucket.org' },
      { webBase: 'https://code.example.com/bitbucket', sshHost: 'code.example.com', sshBase: 'https://code.example.com/bitbucket/scm', sshPort: 7999 },
    ]))
    const address = (url: string) => execFileSync('git', ['ls-remote', '--get-url', url], { encoding: 'utf8', cwd: dir, env: { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: file, GIT_CONFIG_NOSYSTEM: '1' } }).trim()
    expect(['git@bitbucket.org:contoso/shop.git', 'ssh://git@bitbucket.org/fabrikam/x.git', 'ssh://git@code.example.com:7999/team/shop.git', 'git@code.example.com:team/shop.git'].map(address)).toEqual([
      'https://bitbucket.org/contoso/shop.git', 'https://bitbucket.org/fabrikam/x.git', 'https://code.example.com/bitbucket/scm/team/shop.git', 'https://code.example.com/bitbucket/scm/team/shop.git',
    ])
    for (const web of ['https://bitbucket.org/contoso', 'https://code.example.com/bitbucket']) expect(get(file, '--get', `credential.${web}.useHttpPath`)).toBe('true')
    // an address that would break out of its line is left out
    expect(render([{ webBase: 'https://ok.example', sshHost: 'ok.example', sshBase: 'https://ok.example/"]\n[core]\n\tsshCommand = x' }])).not.toContain('sshCommand')
  })

  test('outside development and test there is no plain HTTP; github.com gets its own rewrite', () => {
    const text = renderGitConfig({ homeDir: '/x', host: dotCom, helpersDir: '/opt/nexgile/bin', allowHttp: false })
    expect(text).not.toContain('protocol "http"')
    expect(text).toContain('[credential "https://github.com"]')
    expect(text).toContain('insteadOf = "git@github.com:"')
    expect(text).not.toContain('[user]')
  })

  test('a .gitconfig the runner did not write is left alone; its own is rewritten only when it changes', () => {
    const home = join(dir, 'home2')
    mkdirSync(home)
    const lines: string[] = []
    const restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l) })
    try {
      writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Me\n')
      expect(writeRunnerGitConfig({ homeDir: home, host: fakeHost, helpersDir: '/h', allowHttp: true })).toBe('skipped')
      expect(readFileSync(join(home, '.gitconfig'), 'utf8')).toBe('[user]\n\tname = Me\n')
      expect(lines.some(l => l.includes('"result":"skipped"'))).toBe(true)
      rmSync(join(home, '.gitconfig'))
      expect(writeRunnerGitConfig({ homeDir: home, host: fakeHost, helpersDir: '/h', allowHttp: true })).toBe('written')
      expect(writeRunnerGitConfig({ homeDir: home, host: fakeHost, helpersDir: '/h', allowHttp: true })).toBe('unchanged')
      expect(writeRunnerGitConfig({ homeDir: home, host: fakeHost, helpersDir: '/h', allowHttp: true, identity: { name: 'a', email: 'b@c' } })).toBe('written')
      expect(readdirSync(home)).toEqual(['.gitconfig'])
    } finally {
      restore()
    }
  })

  test('Git runs the helper from a folder whose path has a space and a quote, through the file and the command line (DSK-06 step 6)', () => {
    const helpers = join(dir, "git helpers' folder")
    mkdirSync(helpers)
    // A stand-in for git-credential-nexgile that answers any host. On Windows Bun runs the helper, and not its first line
    const standIn = process.platform === 'win32'
      ? "if (process.argv[2] === 'get') console.log('username=x-access-token\\npassword=from-the-helper')\n"
      : '#!/bin/sh\n[ "$1" = get ] && printf "username=x-access-token\\npassword=from-the-helper\\n"\n'
    writeFileSync(join(helpers, 'git-credential-nexgile'), standIn, { mode: 0o755 })
    const home = join(dir, 'home-spaced')
    mkdirSync(home)
    const restore = setLogWriters({ info: () => {}, warn: () => {} })
    try {
      expect(writeRunnerGitConfig({ homeDir: home, host: fakeHost, helpersDir: helpers, allowHttp: true })).toBe('written')
    } finally {
      restore()
    }
    const fill = (args: string[], env: Record<string, string>) => execFileSync('git', [...args, 'credential', 'fill'], {
      input: 'protocol=https\nhost=example.com\npath=acme/app.git\n\n',
      env: { PATH: process.env.PATH ?? '', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', ...env },
      encoding: 'utf8',
    })
    expect(fill([], { HOME: home })).toContain('password=from-the-helper')
    expect(fill(runnerGitTransportArgs({ helpersDir: helpers, allowHttp: false }), { HOME: join(dir, 'no-home') })).toContain('password=from-the-helper')
    // A plain path stays as it was written before
    if (process.platform !== 'win32') expect(credentialHelperValue('/opt/nexgile/bin')).toBe('/opt/nexgile/bin/git-credential-nexgile')
    // On Windows Bun is named, and no backslash is left: the shell of Git reads one as an escape
    const onWindows = credentialHelperValue("C:\\Nexgile's\\bin", 'win32', "C:\\Program Files\\it's\\bun.exe")
    expect(onWindows).toBe(`!'C:/Program Files/it'\\''s/bun.exe' '--no-env-file' '--config=NUL' 'C:/Nexgile'\\''s/bin/git-credential-nexgile'`)
  })

  test("the image's /etc/gitconfig names no host and has the same transport rules", () => {
    const file = resolve(import.meta.dir, '../../../../../infra/runner/gitconfig')
    expect(readFileSync(file, 'utf8')).not.toMatch(/github\.com/i)
    expect(get(file, '--get-all', 'credential.helper').split('\n')).toEqual(['', '/opt/nexgile/bin/git-credential-nexgile'])
    expect(get(file, '--get', 'protocol.allow')).toBe('never')
    expect(get(file, '--get', 'protocol.https.allow')).toBe('always')
    expect(spawnSync('git', ['config', '--file', file, '--get', 'protocol.http.allow']).status).toBe(1)
    // #2305: a file of Git LFS that is added goes there, and a checkout brings no content
    expect(get(file, '--get', 'filter.lfs.clean')).toBe('git-lfs clean -- %f')
    for (const way of ['process', 'smudge']) expect(get(file, '--get', `filter.lfs.${way}`)).toContain(' --skip')
    expect(readFileSync(resolve(import.meta.dir, '../../../../../infra/Dockerfile.runner'), 'utf8')).toMatch(/apt-get install [^;]* git-lfs /)
  })

  test('a fetch tidies the checkout up before it ends: what it leaves running is killed with it, and its HEAD.lock stays', () => {
    const home = mkdtempSync(join(dir, 'tidy-'))
    const git = (cwd: string, ...args: string[]) => {
      const run = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...args], {
        cwd, encoding: 'utf8', timeout: 60_000,
        env: { ...process.env, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: resolve(import.meta.dir, '../../../../../infra/runner/gitconfig'), GIT_ALLOW_PROTOCOL: 'file' },
      })
      expect(run.stderr + run.status).toEndWith('0')
      return run.stdout
    }
    git(home, 'init', '-q', '-b', 'main', 'origin')
    const origin = join(home, 'origin')
    git(origin, 'commit', '-q', '--allow-empty', '-m', 'first')
    git(home, 'clone', '-q', `file://${origin}`, 'copy')
    const copy = join(home, 'copy')
    const packs = () => Number(/^packs: (\d+)$/m.exec(git(copy, 'count-objects', '-v'))?.[1])
    for (const [i, tidy] of [false, false, false, true].entries()) {
      writeFileSync(join(origin, `${i}.txt`), `${i}`)
      git(origin, 'add', '-A')
      git(origin, 'commit', '-q', '-m', `change ${i}`)
      // each fetch keeps its pack, as a large one does
      git(copy, '-c', 'fetch.unpackLimit=1', '-c', `gc.autoPackLimit=${tidy ? 3 : 0}`, 'fetch', '-q')
    }
    expect(packs()).toBe(1)
    expect(existsSync(join(copy, '.git', 'gc.pid'))).toBe(false)
  })
})
