/**
 * The build of an environment (MCH-3) against real clones and real commands, without the sandbox: that one is the
 * runner's, and test/environment-build.integration.test.ts tries both together.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { EnvironmentBuildRequest, EnvironmentBuildStatus } from '@nexgile/shared/protocol'
import { EnvironmentBuild, type BuildCheckout, type BuildHost } from '../build.ts'
import { EnvironmentBuilds } from '../channels.ts'
import { ENVIRONMENT_MARKER, readMarker } from '../marker.ts'
import { runCommand } from '../run-command.ts'

setDefaultTimeout(30_000)
const linux = process.platform === 'linux' ? describe : describe.skip
const SECRET = 'tK9-zQ4r+Lm7/xW2vB8nP5cY1hJ6sD3f'
const GIT_TOKEN = 'ghs_9fQ2mZ7xK4vN8bT1cR6wY3pL5jH0dG'
const BUILD = '0197a000-0000-7000-8000-000000000001'

let root: string
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'environment-build-'))
})
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

const git = (dir: string, ...args: string[]) => {
  const run = Bun.spawnSync(['git', '-C', dir, '-c', 'user.name=A', '-c', 'user.email=a@acme.test', '-c', 'commit.gpgsign=false', ...args], { env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
  if (run.exitCode !== 0) throw new Error(run.stderr.toString())
  return run.stdout.toString().trim()
}

interface Repo { fullName: string; files: Record<string, string> }

let n = 0
/** A volume with the clones of `repos`, as the first sync of the checkouts leaves it. */
function machine(repos: Repo[], over: Partial<BuildHost> = {}): { host: BuildHost; checkouts: BuildCheckout[]; request: EnvironmentBuildRequest; data: string; logged: string[] } {
  const base = join(root, String(n++))
  const data = join(base, 'data')
  const checkouts = repos.map((r, i): BuildCheckout => {
    const origin = join(base, 'origin', r.fullName)
    mkdirSync(origin, { recursive: true })
    git(origin, 'init', '-q', '-b', 'main')
    for (const [name, text] of Object.entries(r.files)) {
      mkdirSync(dirname(join(origin, name)), { recursive: true })
      writeFileSync(join(origin, name), text)
    }
    git(origin, 'add', '-A')
    git(origin, 'commit', '-q', '--allow-empty', '-m', 'first')
    const path = join(data, 'workspace', r.fullName)
    mkdirSync(dirname(path), { recursive: true })
    git(base, 'clone', '-q', origin, path)
    return { id: `0197a000-0000-7000-8000-0000000001${String(i).padStart(2, '0')}`, fullName: r.fullName, path, defaultBranch: 'main', missing: false }
  })
  for (const dir of ['config', 'home/.cache', 'home/.local/bin']) mkdirSync(join(data, dir), { recursive: true })
  const logged: string[] = []
  const host: BuildHost = {
    dataDir: data,
    configDir: join(data, 'config'),
    homeDir: join(data, 'home'),
    workspaceRoot: join(data, 'workspace'),
    synced: async () => {},
    checkouts: () => checkouts,
    env: () => ({ PATH: process.env.PATH!, HOME: join(data, 'home'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }),
    secrets: () => ({ NPM_TOKEN: SECRET, OTHER_KEY: 'nobody-asked-for-this-one', TINY: 'abc' }),
    gitTokens: () => [GIT_TOKEN],
    diskUsed: () => 0.2,
    log: (_event, fields) => { logged.push(JSON.stringify(fields)) },
    ...over,
  }
  return { host, checkouts, data, logged, request: { buildId: BUILD, number: 3, folder: '', repositories: checkouts.map(({ id, fullName }) => ({ id, fullName })) } }
}

async function build(m: { host: BuildHost; request: EnvironmentBuildRequest }, over: Partial<EnvironmentBuildRequest> = {}): Promise<EnvironmentBuildStatus> {
  const one = new EnvironmentBuild({ ...m.request, ...over }, m.host)
  await one.whenEnded()
  return one.status()
}
/** As the runner's launcher does it: what `secretEnv()` gives is added to the environment of each command. */
async function withSecrets(m: { host: BuildHost; request: EnvironmentBuildRequest }): Promise<EnvironmentBuildStatus> {
  let one: EnvironmentBuild | null = null
  m.host.run = (command, o) => runCommand(command, { ...o, env: { ...o.env, ...one!.secretEnv() } })
  one = new EnvironmentBuild(m.request, m.host)
  await one.whenEnded()
  // The search and what comes later do not get them
  expect(one.secretEnv()).toEqual({})
  return one.status()
}
/** A process that ended and that nobody asked about yet does not run. */
const runs = (pid: number): boolean => {
  try {
    return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'))
  } catch {
    return false
  }
}
const text = (s: EnvironmentBuildStatus) => s.lines.map((l) => l.text).join('\n')
const yaml = (body: string): Repo => ({ fullName: 'acme-dev/shop', files: { '.nexgile/environment.yaml': body, '.gitignore': 'node_modules\n.env\n', 'package.json': '{"name":"shop"}\n' } })

linux('the build of an environment', () => {
  test('runs the steps in order with the variables, then the check, and marks the disk', async () => {
    const m = machine([yaml(`name: Shop
variables:
  GREETING: hello
  DERIVED: "\${GREETING}-x"
steps:
  - name: Libraries
    run: |
      mkdir -p node_modules/lib
      echo "$GREETING $CI" > node_modules/lib/said
  - run: test -f node_modules/lib/said && echo second
check: grep hello node_modules/lib/said
`)])
    const s = await build(m)
    expect(s.error).toBeNull()
    expect(s.phase).toBe('good')
    expect(s.steps.map((x) => [x.kind, x.label, x.state, x.exitCode])).toEqual([['step', 'Libraries', 'done', 0], ['step', 'test -f node_modules/lib/said && echo second', 'done', 0], ['check', 'grep hello node_modules/lib/said', 'done', 0]])
    expect(s.reading!.files[0]!.text).toStartWith('name: Shop\n')
    expect(Object.keys(s.times)).toEqual(expect.arrayContaining(['cloning', 'reading', 'steps', 'check', 'searching', 'sealing']))
    expect(Object.values(s.times).every((ms) => Number.isInteger(ms) && ms! >= 0)).toBe(true)
    const checkout = m.checkouts[0]!.path
    expect(readFileSync(join(checkout, 'node_modules/lib/said'), 'utf8')).toBe('hello true\n')
    expect(s.commits).toEqual([{ repositoryId: m.checkouts[0]!.id, branch: 'main', commit: git(checkout, 'rev-parse', 'HEAD') }])
    expect(s.bytes).toBeGreaterThan(0)
    expect(text(s)).toContain('second')
    expect(text(s)).toContain('No secret in')
    expect(s.lines.map((l) => l.seq)).toEqual(s.lines.map((_, i) => i + 1))
    expect(readMarker(m.data)).toMatchObject({ buildId: BUILD, number: 3, name: 'Shop', variables: { GREETING: 'hello' }, repositories: [{ fullName: 'acme-dev/shop', path: checkout, commit: s.commits[0]!.commit }] })
    // Nothing of the build's own is left where a copy would have it
    expect(existsSync(join(m.data, 'config', 'environment-git', '0'))).toBe(false)
  })

  test('a repository without a description is a good build of the clone', async () => {
    const m = machine([{ fullName: 'acme-dev/empty', files: { 'README.md': 'x' } }])
    const s = await build(m)
    expect(s.phase).toBe('good')
    expect(s.steps).toEqual([])
    expect(text(s)).toContain('only the clone is kept')
  })

  test('a mistake in the description names its file, line and field, and nothing runs', async () => {
    const m = machine([yaml('steps:\n  - run: touch ran\n    minutes: 0\nchecks: x\n')])
    const s = await build(m)
    expect(s.phase).toBe('failed')
    expect(s.error!.code).toBe('description')
    expect(s.error!.message).toMatch(/^\.nexgile\/environment\.yaml, line \d+, /)
    expect(s.reading!.problems.length).toBeGreaterThan(0)
    expect(existsSync(join(m.checkouts[0]!.path, 'ran'))).toBe(false)
    expect(existsSync(join(m.data, ENVIRONMENT_MARKER))).toBe(false)
  })

  /** A machine with an `apt-get` that notes what it is asked and that the steps come after it (MCH-5). */
  const withPackages = (repo: Repo, over: { why?: string | null; apt?: string; disk?: string | null } = {}) => {
    const m = machine([repo])
    writeFileSync(join(m.data, 'home/.local/bin/apt-get'), `#!/bin/bash\necho "$*" >> ${join(m.data, 'home/.cache/asked')}\n${over.apt ?? ''}`, { mode: 0o755 })
    const env = m.host.env()
    m.host.env = () => ({ ...env, PATH: `${join(m.data, 'home/.local/bin')}:${env.PATH}` })
    let ends = 0
    m.host.machine = { whyNoPackages: async () => over.why ?? null, endDocker: async () => { ends++; return over.disk ?? null } }
    return { ...m, asked: () => readFileSync(join(m.data, 'home/.cache/asked'), 'utf8'), ends: () => ends }
  }

  test('packages of the system are installed before the first step, by the names of all descriptions', async () => {
    const m = withPackages(yaml('packages: [libvips42, ffmpeg=7:7.1-1, ffmpeg=7:7.1-1]\nsteps:\n  - run: cp ~/.cache/asked ./there\n'))
    const s = await build(m)
    expect(s.error).toBeNull()
    expect(s.steps.map((x) => [x.kind, x.label, x.state])).toEqual([['step', 'System packages', 'done'], ['step', 'cp ~/.cache/asked ./there', 'done']])
    expect(m.asked()).toBe('install -y libvips42 ffmpeg=7:7.1-1\n')
    expect(readFileSync(join(m.checkouts[0]!.path, 'there'), 'utf8')).toBe(m.asked())
    expect(text(s)).toContain('Step 1: System packages: apt-get install -y libvips42 ffmpeg=7:7.1-1')
  })

  test('a package that is not there ends the build with the words of apt', async () => {
    const m = withPackages(yaml('packages: [ffmpg]\nsteps:\n  - run: touch ran\n'), { apt: 'echo "E: Unable to locate package ffmpg" >&2; exit 100\n' })
    const s = await build(m)
    expect(s.error).toEqual({ code: 'step_failed', step: 0, message: 'The step "System packages" could not install what it asked for: Unable to locate package ffmpg.' })
    expect(existsSync(join(m.checkouts[0]!.path, 'ran'))).toBe(false)
  })

  test('packages without the switch, and features that the image does not have, end it before anything runs', async () => {
    for (const [body, why, says] of [
      ['packages: [ffmpeg]', 'Your organisation has not turned it on.', 'ffmpeg cannot be installed: Your organisation has not turned it on.'],
      ['packages: [ffmpeg]', undefined, 'ffmpeg cannot be installed: This runner has no system packages.'],
    ] as const) {
      const m = why ? withPackages(yaml(`${body}\nsteps:\n  - run: touch ran\n`), { why }) : machine([yaml(`${body}\nsteps:\n  - run: touch ran\n`)])
      const s = await build(m)
      expect(s.error).toEqual({ code: 'needs_admin', message: says })
      expect([s.steps, existsSync(join(m.checkouts[0]!.path, 'ran'))]).toEqual([[], false])
    }
    const m = withPackages({ fullName: 'acme-dev/shop', files: { '.devcontainer/devcontainer.json': '{"features":{"ghcr.io/acme/features/own:1":{}},"postCreateCommand":"touch ran"}' } })
    const s = await build(m)
    expect(s.error).toMatchObject({ code: 'needs_admin' })
    expect(s.error!.message).toContain('ghcr.io/acme/features/own:1')
  })

  test('Docker ends before the search, which looks at its disk too', async () => {
    const disk = join(root, `docker-${n}.img`)
    for (const [content, phase] of [['only layers', 'good'], [`ARG TOKEN=${SECRET}`, 'failed']] as const) {
      // More than one piece of the search before it
      writeFileSync(disk, Buffer.concat([Buffer.alloc(9 * 1024 * 1024), Buffer.from(content)]))
      const m = withPackages(yaml('secrets: [NPM_TOKEN]\nsteps:\n  - run: "true"\n'), { disk })
      const s = await withSecrets(m)
      expect([s.phase, m.ends()]).toEqual([phase, 1])
      // Its size counts, although no command sees it
      expect(s.bytes).toBeGreaterThan(9 * 1024 * 1024)
      if (phase === 'good') continue
      expect(s.error).toMatchObject({ code: 'secret_on_disk' })
      expect(s.error!.message).toStartWith('The secret NPM_TOKEN stayed on the disk of Docker')
      expect(text(s)).not.toContain(SECRET)
    }
    rmSync(disk)
    const m = withPackages(yaml('steps:\n  - run: "true"\n'), { disk })
    expect((await build(m)).error?.code).toBe('internal')
  })

  test('a step that fails stops the build: its last lines are in the log, the rest is skipped', async () => {
    const m = machine([yaml('steps:\n  - run: echo before; echo "no such library" >&2; exit 3\n  - run: touch after\ncheck: "true"\n')])
    const s = await build(m)
    expect(s.error).toMatchObject({ code: 'step_failed', step: 0 })
    expect(s.error!.message).toContain('exit code 3')
    expect(s.steps.map((x) => x.state)).toEqual(['failed', 'skipped', 'skipped'])
    expect(text(s)).toContain('no such library')
    expect(existsSync(join(m.checkouts[0]!.path, 'after'))).toBe(false)
    expect(readMarker(m.data)).toBeNull()
  })

  test('a mistake in the middle of a step of several lines counts', async () => {
    const m = machine([yaml('steps:\n  - run: |\n      false\n      echo went on\n')])
    const s = await build(m)
    expect(s.error).toMatchObject({ code: 'step_failed' })
    expect(text(s)).not.toContain('\nwent on')
  })

  test('a check that fails fails the build', async () => {
    const m = machine([yaml('steps:\n  - run: "true"\ncheck: "false"\n')])
    const s = await build(m)
    expect(s.error).toMatchObject({ code: 'check_failed', step: 1 })
    expect(s.steps.map((x) => x.state)).toEqual(['done', 'failed'])
  })

  test('a step without an end is stopped with everything that it started', async () => {
    const m = machine([yaml('steps:\n  - name: Waits\n    minutes: 1\n    run: (sleep 300 & echo $! > pid); sleep 300\n')], { timeScale: 0.01 })
    const s = await build(m)
    expect(s.error).toMatchObject({ code: 'step_timeout', step: 0 })
    expect(s.error!.message).toContain('did not end within 1 minute')
    const pid = Number(readFileSync(join(m.checkouts[0]!.path, 'pid'), 'utf8'))
    expect(pid).toBeGreaterThan(0)
    await Bun.sleep(100)
    expect(runs(pid)).toBe(false)
  })

  test('commands that run together all have to end well, and one that fails takes the others along', async () => {
    const m = machine([{ fullName: 'acme-dev/shop', files: { '.devcontainer/devcontainer.json': JSON.stringify({ postCreateCommand: { a: 'echo from-a; sleep 0.1; exit 4', b: 'sleep 300' } }) } }])
    const started = performance.now()
    const s = await build(m)
    expect(performance.now() - started).toBeLessThan(10_000)
    expect(s.error).toMatchObject({ code: 'step_failed' })
    expect(s.error!.message).toContain('exit code 4')
    expect(text(s)).toContain('from-a')
  })

  test('only the named secrets reach a command, and none reaches the log', async () => {
    const m = machine([yaml('secrets: [NPM_TOKEN]\nsteps:\n  - run: echo "got $NPM_TOKEN and ${OTHER_KEY:-nothing}"; echo -n "$NPM_TOKEN" | base64\n')])
    const s = await withSecrets(m)
    expect(s.error).toBeNull()
    expect(text(s)).toContain('got [secret NPM_TOKEN] and nothing')
    expect(JSON.stringify(s)).not.toContain(SECRET)
    expect(JSON.stringify(s)).not.toContain(Buffer.from(SECRET).toString('base64'))
  })

  test.each([['MISSING', 'secret_missing'], ['TINY', 'secret_too_short'], ['TO_STRING', 'secret_missing']] as const)('the secret %s ends the build before a step', async (name, code) => {
    const m = machine([yaml(`secrets: [${name}]\nsteps:\n  - run: touch ran\n`)])
    const s = await build(m)
    expect(s.error).toMatchObject({ code })
    expect(existsSync(join(m.checkouts[0]!.path, 'ran'))).toBe(false)
  })

  test('a secret that stayed on the disk fails the build and names the file, not the secret', async () => {
    const m = machine([yaml('secrets: [NPM_TOKEN]\nsteps:\n  - run: mkdir -p "$HOME/.npm" && echo "//registry/:_authToken=$NPM_TOKEN" > "$HOME/.npm/rc"\n')])
    const s = await withSecrets(m)
    expect(s.error).toMatchObject({ code: 'secret_on_disk' })
    expect(s.error!.message).toContain('home/.npm/rc')
    expect(JSON.stringify(s)).not.toContain(SECRET)
    expect(readMarker(m.data)).toBeNull()
  })

  test('so does a Git token, and one that was handed out only while a step ran', async () => {
    let tokens = [GIT_TOKEN]
    const later = 'ghs_LATERtokenLATERtoken1234567890ab'
    const m = machine([yaml(`steps:\n  - run: printf %s ${later} > "$HOME/.cache/kept"; sleep 0.4\n`)], { gitTokens: () => tokens, timeScale: 0.02 })
    const one = new EnvironmentBuild(m.request, m.host)
    setTimeout(() => { tokens = [later] }, 50)
    setTimeout(() => { tokens = [GIT_TOKEN] }, 250)
    await one.whenEnded()
    expect(one.status().error).toMatchObject({ code: 'secret_on_disk' })
    expect(one.status().error!.message).toContain('The token for Git')
  })

  test('a search that does not get through the disk fails the build', async () => {
    const m = machine([yaml('steps: []\n')], { search: async () => ({ hits: [], files: 1, bytes: 1, usedBytes: 1, unopened: [], complete: false, ms: 1 }) })
    expect((await build(m)).error).toMatchObject({ code: 'search_failed' })
    const broken = machine([yaml('steps: []\n')], { search: async () => { throw new Error('killed') } })
    expect((await build(broken)).error).toMatchObject({ code: 'search_failed' })
  })

  test('what the steps did to Git goes: commits, a changed file, settings; the hooks stay', async () => {
    const m = machine([yaml(`steps:
  - run: |
      echo changed >> package.json
      git -c user.name=x -c user.email=x@x commit -qam "of the build"
      git config user.name "Build machine"
      git config alias.evil '!touch /tmp/evil'
      git config core.hooksPath .husky/_
      git stash list
      printf '#!/bin/sh\\nexit 0\\n' > .git/hooks/pre-push
      mkdir -p node_modules && echo x > node_modules/a
      echo left > left-over.txt
`)])
    const path = m.checkouts[0]!.path
    const before = git(path, 'rev-parse', 'HEAD')
    const s = await build(m)
    expect(s.error).toBeNull()
    expect(git(path, 'rev-parse', 'HEAD')).toBe(before)
    expect(git(path, 'log', '--oneline', '--all').split('\n')).toHaveLength(1)
    expect(readFileSync(join(path, 'package.json'), 'utf8')).toBe('{"name":"shop"}\n')
    const config = readFileSync(join(path, '.git', 'config'), 'utf8')
    expect(config).not.toContain('Build machine')
    expect(config).not.toContain('evil')
    expect(git(path, 'config', 'core.hooksPath')).toBe('.husky/_')
    expect(lstatSync(join(path, '.git/hooks/pre-push')).mode & 0o111).toBeGreaterThan(0)
    expect(existsSync(join(path, 'node_modules/a'))).toBe(true)
    expect(text(s)).toContain('left-over.txt')
    expect(readdirSync(join(m.data, 'config', 'environment-git'))).toEqual([])
  })

  test('hooks that lead out of the repository are not taken over', async () => {
    const m = machine([yaml('steps:\n  - run: git config core.hooksPath /tmp/hooks\n')])
    expect((await build(m)).phase).toBe('good')
    expect(readFileSync(join(m.checkouts[0]!.path, '.git/config'), 'utf8')).not.toContain('hooksPath')
  })

  test('a step may delete .git or make a link of it', async () => {
    const m = machine([yaml('steps:\n  - run: rm -rf .git && ln -s /etc .git\n')])
    const s = await build(m)
    expect(s.error).toBeNull()
    expect(lstatSync(join(m.checkouts[0]!.path, '.git')).isDirectory()).toBe(true)
    expect(git(m.checkouts[0]!.path, 'status', '--porcelain')).toBe('')
  })

  test('a disk that runs full stops the step that fills it', async () => {
    let used = 0.5
    const m = machine([yaml('steps:\n  - run: sleep 300\n')], { diskUsed: () => used, timeScale: 0.02 })
    setTimeout(() => { used = 0.98 }, 100)
    expect((await build(m)).error).toMatchObject({ code: 'disk_full' })
  })

  test('the whole build has a limit of its own', async () => {
    const m = machine([yaml('steps:\n  - run: sleep 0.8\n    minutes: 60\n  - run: sleep 0.8\n    minutes: 60\n  - run: sleep 300\n    minutes: 60\n')], { timeScale: 2 / 7200 })
    const s = await build(m)
    expect(s.error).toMatchObject({ code: 'build_timeout', step: 2 })
  })

  test('stop ends the running step, and no other starts', async () => {
    const m = machine([yaml('steps:\n  - run: echo on; sleep 300\n  - run: touch after\n')])
    const one = new EnvironmentBuild(m.request, m.host)
    while (!text(one.status()).includes('\non')) await Bun.sleep(20)
    await one.stop()
    const s = one.status()
    expect(s.phase).toBe('stopped')
    expect(s.error).toBeNull()
    expect(existsSync(join(m.checkouts[0]!.path, 'after'))).toBe(false)
  })

  test('a repository that was not cloned ends the build with the reason', async () => {
    const m = machine([yaml('steps: []\n')])
    m.checkouts[0]!.missing = true
    m.checkouts[0]!.error = { code: 'auth_failed', message: 'Repository not found.' }
    expect((await build(m)).error).toMatchObject({ code: 'repository', message: 'acme-dev/shop could not be cloned: Repository not found.' })
    const gone = machine([yaml('steps: []\n')])
    expect((await build(gone, { repositories: [{ id: '0197a000-0000-7000-8000-000000000999', fullName: 'acme-dev/gone' }] })).error).toMatchObject({ code: 'repository' })
  })

  test('a described folder of a repository: its steps run there; one that is not there is said', async () => {
    const m = machine([{ fullName: 'acme-dev/mono', files: { 'apps/web/.nexgile/environment.yaml': 'steps:\n  - run: basename "$PWD" > here\n', '.gitignore': 'here\n' } }])
    const s = await build(m, { folder: 'apps/web' })
    expect(s.error).toBeNull()
    expect(readFileSync(join(m.checkouts[0]!.path, 'apps/web/here'), 'utf8')).toBe('web\n')
    expect(s.reading!.files).toEqual([{ repository: 'acme-dev/mono', path: 'apps/web/.nexgile/environment.yaml', text: 'steps:\n  - run: basename "$PWD" > here\n' }])
    const none = machine([yaml('steps: []\n')])
    expect((await build(none, { folder: 'apps/none' })).error).toMatchObject({ code: 'description' })
  })

  test('a description that is a link out of the repository is not read', async () => {
    const m = machine([{ fullName: 'acme-dev/shop', files: { 'README.md': 'x' } }])
    const path = m.checkouts[0]!.path
    mkdirSync(join(path, '.nexgile'))
    writeFileSync(join(m.data, 'config', 'secret.yaml'), 'steps:\n  - run: touch ran\n')
    Bun.spawnSync(['ln', '-s', join(m.data, 'config', 'secret.yaml'), join(path, '.nexgile', 'environment.yaml')])
    const s = await build(m)
    expect(s.reading!.files).toEqual([])
    expect(s.steps).toEqual([])
  })

  test('an organisation: each repository describes itself, then the steps that name two of them', async () => {
    const m = machine([
      { fullName: 'acme-dev/api', files: { '.nexgile/environment.yaml': 'variables:\n  API: one\nsteps:\n  - run: echo api > built\ncheck: test -f built\n', '.gitignore': 'built\nlinked\n' } },
      { fullName: 'acme-dev/web', files: { '.nexgile/environment.yaml': 'steps:\n  - run: echo web > built\n', '.gitignore': 'built\n' } },
    ])
    const s = await build(m, { description: 'name: Both\nrepositories: [acme-dev/api, acme-dev/web]\nsteps:\n  - name: Link\n    repository: acme-dev/api\n    run: cat ../web/built > linked\n' })
    expect(s.error).toBeNull()
    expect(s.steps.map((x) => [x.kind, x.repository, x.label])).toEqual([['step', 'acme-dev/api', 'echo api > built'], ['step', 'acme-dev/web', 'echo web > built'], ['step', 'acme-dev/api', 'Link'], ['check', 'acme-dev/api', 'test -f built']])
    expect(readFileSync(join(m.checkouts[0]!.path, 'linked'), 'utf8')).toBe('web\n')
    expect(readMarker(m.data)).toMatchObject({ name: 'Both', variables: { API: 'one' }, repositories: [{ fullName: 'acme-dev/api' }, { fullName: 'acme-dev/web' }] })
    const other = await build(machine([yaml('steps: []\n')]), { description: 'repositories: [acme-dev/shop]\nsteps:\n  - repository: acme-dev/none\n    run: "true"\n' })
    expect(other.error).toMatchObject({ code: 'description' })
  })

  test('the machine does one build, on a new disk, and says so afterwards', async () => {
    const m = machine([yaml('steps:\n  - run: sleep 0.2\n')])
    const builds = new EnvironmentBuilds({ host: m.host, newDisk: true })
    expect(builds.status(BUILD, 0).phase).toBe('unknown')
    expect(builds.good).toBe(false)
    const first = builds.start(m.request)
    expect(first.phase).toBe('cloning')
    expect(builds.busy).toBe(true)
    // The same request again: the answer to the first one was lost
    expect(builds.start(m.request).startedAt).toBe(first.startedAt)
    const another = '0197a000-0000-7000-8000-000000000002'
    expect(() => builds.start({ ...m.request, buildId: another })).toThrow('busy')
    while (builds.busy) await Bun.sleep(20)
    expect(builds.good).toBe(true)
    // The runner was started again: the build is still a good one, and no other begins on this disk
    const again = new EnvironmentBuilds({ host: m.host, newDisk: false })
    expect(again.status(BUILD, 0)).toMatchObject({ phase: 'good', commits: [{ branch: 'main' }] })
    expect(again.status(another, 0).phase).toBe('unknown')
    expect(() => again.start({ ...m.request, buildId: another })).toThrow('used_disk')
    expect(m.logged.join('\n')).not.toContain('sleep')
  })
})
