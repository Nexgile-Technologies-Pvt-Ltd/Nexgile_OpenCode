/**
 * Extra binds and hidden paths (RUN-16 step 3), for real under bubblewrap: the cloud runner hides its own
 * folder (`/run/nexgile`), the bootstrap credential mount, the volume's identity and lease files and the Claude
 * CLI's folder, and binds the Git credential socket back in, so a command can reach the socket and nothing else
 * of the runner. Here the same layout lives in a temporary folder.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawn } from 'child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'fs'
import net from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { detectSandboxBackend } from '../backends.ts'
import { canHidePath, SANDBOX_EXTRA_BINDS_ENV, SANDBOX_EXTRA_HIDDEN_ENV, SessionSandbox, sandboxExtrasFromEnv, type SessionSandboxOptions } from '../session-sandbox.ts'
import { SESSION_GIT_ENV, sessionGitName } from '../session-git.ts'
import { SESSION_IDENTITY_ENV, sessionIdentityFolder } from '../session-identity.ts'
import { changedSecretsFolder, OWN_SECRETS_FILES, OWN_SECRETS_ROOT_ENV, ownSecretsFolder, ownSecretsGrant } from '../session-secrets.ts'
import { normalizeSandboxSettings, type SandboxSettings } from '../settings.ts'

describe('sandboxExtrasFromEnv', () => {
  it('reads the two path lists; empty or unset gives nothing (the desktop)', () => {
    expect(sandboxExtrasFromEnv({})).toEqual({ binds: [], hidden: [] })
    expect(sandboxExtrasFromEnv({ [SANDBOX_EXTRA_HIDDEN_ENV]: '', [SANDBOX_EXTRA_BINDS_ENV]: '' })).toEqual({ binds: [], hidden: [] })
    if (process.platform !== 'win32') {
      expect(sandboxExtrasFromEnv({ [SANDBOX_EXTRA_HIDDEN_ENV]: '/run/nexgile: /data/.lease::', [SANDBOX_EXTRA_BINDS_ENV]: '/run/nexgile/git-credentials.sock' })).toEqual({
        binds: [{ path: '/run/nexgile/git-credentials.sock', writable: true }],
        hidden: ['/run/nexgile', '/data/.lease'],
      })
    }
  })
})

function run(file: string, args: string[], options: { cwd: string; env?: Record<string, string> }): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd: options.cwd, env: { ...process.env, ...options.env } })
    let out = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { out += d })
    child.on('exit', code => resolve({ code, out }))
  })
}

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }
const linux = backend.kind === 'bwrap' ? describe : describe.skip

linux('the runner\'s files in the sandbox (bubblewrap)', () => {
  let root: string
  let cwd: string
  let runDir: string
  let socketPath: string
  let socketServer: net.Server
  const received: string[] = []
  let settings: SandboxSettings

  beforeAll(async () => {
    // Not under /tmp: the sandbox replaces /tmp with its own private folder
    root = mkdtempSync('/var/tmp/nx-run16-')
    cwd = join(root, 'data', 'workspaces', 'w1', 'repo')
    runDir = join(root, 'run', 'nexgile')
    mkdirSync(cwd, { recursive: true })
    mkdirSync(runDir, { recursive: true })
    mkdirSync(join(root, 'run', 'nexgile-bootstrap'), { recursive: true })
    mkdirSync(join(root, 'data', 'home', '.claude'), { recursive: true })
    writeFileSync(join(runDir, 'runner-credential'), 'nrb_RUNNER_TOKEN')
    writeFileSync(join(runDir, 'managed-settings.json'), '{"secret":"MANAGED"}')
    writeFileSync(join(root, 'run', 'nexgile-bootstrap', 'runner-credential'), 'nrb_BOOTSTRAP')
    writeFileSync(join(root, 'data', '.lease'), 'LEASE-ID')
    writeFileSync(join(root, 'data', '.nexgile-volume.json'), '{"volume":"VOLUME-ID"}')
    writeFileSync(join(root, 'data', 'home', '.claude', '.credentials.json'), '{"token":"CLAUDE-TOKEN"}')
    socketPath = join(runDir, 'git-credentials.sock')
    socketServer = net.createServer(socket => {
      socket.on('data', d => {
        received.push(String(d).trim())
        socket.end('password=from-socket\n')
      })
    })
    await new Promise<void>(resolve => socketServer.listen(socketPath, resolve))
  })

  afterAll(async () => {
    await new Promise<void>(resolve => socketServer.close(() => resolve()))
    rmSync(root, { recursive: true, force: true })
  })

  const hiddenPaths = () => [runDir, join(root, 'run', 'nexgile-bootstrap'), join(root, 'data', '.nexgile-volume.json'), join(root, 'data', '.lease'), join(root, 'data', 'home', '.claude'), join(root, 'not-there')]
  const probe = (r: string) => [
    `echo "listing=[$(ls -A ${r}/run/nexgile | tr '\\n' ' ')]"`,
    `cat ${r}/run/nexgile/runner-credential 2>/dev/null || echo no-runner-credential`,
    `cat ${r}/run/nexgile/managed-settings.json 2>/dev/null || echo no-managed-settings`,
    `cat ${r}/run/nexgile-bootstrap/runner-credential 2>/dev/null || echo no-bootstrap`,
    `echo "lease=[$(cat ${r}/data/.lease)] volume=[$(cat ${r}/data/.nexgile-volume.json)]"`,
    `echo "claude=[$(ls -A ${r}/data/home/.claude)]"`,
    `test -S ${r}/run/nexgile/git-credentials.sock && echo is-socket`,
    // The Git credential helper's part: connect, ask, read the answer
    `python3 -c "import socket,sys; s=socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); s.sendall(b'host=github.com\\n'); print('answer=' + s.recv(100).decode().strip())" ${r}/run/nexgile/git-credentials.sock`,
    // Writing in the hidden folder lands in the sandbox's own tmpfs, never in the runner's folder
    `echo planted > ${r}/run/nexgile/planted 2>/dev/null && echo wrote-tmpfs || echo no-write`,
    'echo "sandbox=$NEXGILE_SANDBOX"',
  ].join('; ')

  async function sh(sandbox: SessionSandbox, command: string) {
    const wrapped = await sandbox.wrapShellCommand(command, cwd)
    expect(wrapped.sandboxed).toBe(true)
    return run('bash', ['-c', wrapped.command], { cwd, env: wrapped.env })
  }

  function expectRunnerHidden(out: string) {
    expect(out).toContain('listing=[git-credentials.sock ]')
    for (const secret of ['nrb_RUNNER_TOKEN', 'MANAGED', 'nrb_BOOTSTRAP', 'LEASE-ID', 'VOLUME-ID', 'CLAUDE-TOKEN']) expect(out).not.toContain(secret)
    expect(out).toContain('no-runner-credential')
    expect(out).toContain('no-managed-settings')
    expect(out).toContain('no-bootstrap')
    expect(out).toContain('lease=[] volume=[]')
    expect(out).toContain('claude=[]')
    expect(out).toContain('is-socket')
    expect(out).toContain('answer=password=from-socket')
    expect(out).toContain('sandbox=bwrap')
    expect(readdirSync(runDir).sort()).toEqual(['git-credentials.sock', 'managed-settings.json', 'runner-credential'])
  }

  it('hides the runner\'s files and binds only the credential socket back in, in every network mode', async () => {
    for (const network of ['blocked', 'limited', 'open'] as const) {
      settings = normalizeSandboxSettings({ enabled: true, network, allowedDomains: ['github.com'] })
      const sandbox = new SessionSandbox({
        sessionId: `extras-${network}`,
        homeDir: join(root, 'data', 'home'),
        configDir: join(root, 'data', 'config'),
        loadSettings: () => settings,
        extraBinds: () => [{ path: socketPath, writable: true }, { path: join(root, 'missing.sock'), writable: true }],
        extraHiddenPaths: hiddenPaths,
      })
      const { out } = await sh(sandbox, probe(root))
      expectRunnerHidden(out)
      await sandbox.dispose()
    }
    expect(received).toContain('host=github.com')
  })

  it('takes the lists from the environment when the options name none (the Pi subprocess, MCP servers, dev servers)', async () => {
    settings = normalizeSandboxSettings({ enabled: true, network: 'blocked' })
    const before = { hidden: process.env[SANDBOX_EXTRA_HIDDEN_ENV], binds: process.env[SANDBOX_EXTRA_BINDS_ENV] }
    process.env[SANDBOX_EXTRA_HIDDEN_ENV] = hiddenPaths().join(':')
    process.env[SANDBOX_EXTRA_BINDS_ENV] = socketPath
    try {
      const sandbox = new SessionSandbox({ sessionId: 'extras-env', homeDir: join(root, 'data', 'home'), configDir: join(root, 'data', 'config'), loadSettings: () => settings })
      expectRunnerHidden((await sh(sandbox, probe(root))).out)
      // The SDK's sandbox gets the same hidden list
      expect(sandbox.pathPolicy(cwd).hidden).toEqual(expect.arrayContaining([runDir, join(root, 'data', '.lease'), join(root, 'data', 'home', '.claude')]))
      await sandbox.dispose()
    } finally {
      for (const [name, value] of [[SANDBOX_EXTRA_HIDDEN_ENV, before.hidden], [SANDBOX_EXTRA_BINDS_ENV, before.binds]] as const) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
    }
  })

  it('PRQ-6: a session with a Git access of its own sees that alone, and cannot change it', async () => {
    settings = normalizeSandboxSettings({ enabled: true, network: 'blocked' })
    const gitDir = join(runDir, 'git')
    const mine = join(gitDir, sessionGitName('mine'))
    const others = join(gitDir, sessionGitName('others'))
    for (const folder of [mine, others]) mkdirSync(folder, { recursive: true })
    writeFileSync(join(others, 'credentials.sock'), '')
    writeFileSync(join(mine, 'names'), '[user]\n\tname = Olivia\n')
    writeFileSync(join(mine, 'gitconfig'), `[include]\n\tpath = ${mine}/names\n`)
    const server = net.createServer(socket => { socket.on('error', () => {}); socket.on('data', () => socket.end('password=of-mine\n')) })
    await new Promise<void>(resolve => server.listen(join(mine, 'credentials.sock'), resolve))
    const before = process.env[SESSION_GIT_ENV]
    process.env[SESSION_GIT_ENV] = `${gitDir}:${socketPath}`
    const sandboxOf = (sessionId: string, more: Partial<SessionSandboxOptions> = {}) => new SessionSandbox({ sessionId, homeDir: join(root, 'data', 'home'), configDir: join(root, 'data', 'config'), loadSettings: () => settings, extraBinds: () => [{ path: socketPath, writable: true }], extraHiddenPaths: hiddenPaths, ...more })
    const look = [
      `echo "listing=[$(ls -A ${runDir} | tr '\n' ' ')] git=[$(ls -A ${gitDir} 2>/dev/null | tr '\n' ' ')]"`,
      'echo "name=$(git config --get user.name)"',
      `python3 -c "import os,socket; s=socket.socket(socket.AF_UNIX); s.connect(os.environ['NEXGILE_GIT_CREDENTIAL_SOCKET']); s.sendall(b'x\\n'); print('answer=' + s.recv(100).decode().strip())"`,
      `echo planted >> ${mine}/names && echo changed || echo unchanged`,
      `rm ${mine}/credentials.sock && echo removed || echo kept`,
    ].join('; ')
    try {
      const { out } = await sh(sandboxOf('mine'), look)
      expect(out).toContain(`listing=[git ] git=[${sessionGitName('mine')} ]`)
      expect(out).toContain('name=Olivia')
      expect(out).toContain('answer=password=of-mine')
      expect(out).toContain('unchanged')
      expect(out).toContain('kept')
      // one without a folder has what all have, and so has the runner's own
      for (const sandbox of [sandboxOf('nobody'), sandboxOf('mine', { gitOf: () => null })]) expect((await sh(sandbox, look.split('; ')[0]!)).out).toContain('listing=[git-credentials.sock ] git=[]')
    } finally {
      if (before === undefined) delete process.env[SESSION_GIT_ENV]
      else process.env[SESSION_GIT_ENV] = before
      await new Promise<void>(resolve => server.close(() => resolve()))
      rmSync(gitDir, { recursive: true })
    }
  })

  it('MCH-13: a session sees its own sign-in to the cloud accounts alone, a renewed token too, and cannot change it', async () => {
    settings = normalizeSandboxSettings({ enabled: true, network: 'blocked' })
    const cloudDir = join(runDir, 'cloud')
    const [mine, others] = ['mine', 'others'].map(id => sessionIdentityFolder(cloudDir, id)) as [string, string]
    for (const folder of [mine, others]) {
      mkdirSync(join(folder, 'tokens'), { recursive: true })
      writeFileSync(join(folder, 'tokens', 'amazon.jwt'), `token of ${folder === mine ? 'mine' : 'others'}`)
      writeFileSync(join(folder, 'env.json'), JSON.stringify({ AWS_WEB_IDENTITY_TOKEN_FILE: join(folder, 'tokens', 'amazon.jwt') }))
      writeFileSync(join(folder, 'identity.sock'), '')
    }
    const before = process.env[SESSION_IDENTITY_ENV]
    process.env[SESSION_IDENTITY_ENV] = cloudDir
    const sandboxOf = (sessionId: string, more: Partial<SessionSandboxOptions> = {}) => new SessionSandbox({ sessionId, homeDir: join(root, 'data', 'home'), configDir: join(root, 'data', 'config'), loadSettings: () => settings, extraBinds: () => [], extraHiddenPaths: hiddenPaths, ...more })
    const token = join(mine, 'tokens', 'amazon.jwt')
    try {
      const running = sh(sandboxOf('mine'), [
        `echo "clouds=[$(ls -A ${cloudDir} | tr '\n' ' ')] socket=[$NEXGILE_IDENTITY_SOCKET]"`,
        'echo "first=$(cat "$AWS_WEB_IDENTITY_TOKEN_FILE")"',
        `cat ${join(others, 'tokens', 'amazon.jwt')} 2>/dev/null || echo no-others`,
        '(echo x > "$AWS_WEB_IDENTITY_TOKEN_FILE") 2>/dev/null && echo changed || echo unchanged',
        'touch "$PWD/looked"; for i in $(seq 200); do [ "$(cat "$AWS_WEB_IDENTITY_TOKEN_FILE")" = renewed ] && break; sleep 0.05; done; echo "then=$(cat "$AWS_WEB_IDENTITY_TOKEN_FILE")"',
      ].join('; '))
      await Bun.sleep(700)
      writeFileSync(`${token}.next`, 'renewed')
      renameSync(`${token}.next`, token)
      const { out } = await running
      expect(out).toContain(`clouds=[${mine.slice(cloudDir.length + 1)} ] socket=[${join(mine, 'identity.sock')}]`)
      for (const line of ['first=token of mine', 'no-others', 'unchanged', 'then=renewed']) expect(out).toContain(line)
      // one without a folder, and commands that may sign in nowhere
      for (const sandbox of [sandboxOf('nobody'), sandboxOf('mine', { identityOf: () => null })]) expect((await sh(sandbox, `echo "clouds=[$(ls -A ${cloudDir} 2>/dev/null)] socket=[$NEXGILE_IDENTITY_SOCKET]"`)).out).toContain('clouds=[] socket=[]')
      // the sandbox of the agent's own program shows the same
      expect(sandboxOf('mine').pathPolicy(root).readable).toContain(mine)
      expect(sandboxOf('nobody').pathPolicy(root).readable.filter(path => path.startsWith(cloudDir))).toEqual([])
    } finally {
      if (before === undefined) delete process.env[SESSION_IDENTITY_ENV]
      else process.env[SESSION_IDENTITY_ENV] = before
      rmSync(cloudDir, { recursive: true })
    }
  })

  it("a command reads what changed of the workspace's secrets for its own chat, also in the middle of it, and cannot change it (LST, #2305)", async () => {
    settings = normalizeSandboxSettings({ enabled: true, network: 'blocked' })
    const ownDir = join(runDir, 'own')
    const change = (id: string, value: string) => writeFileSync(join(changedSecretsFolder(ownDir, id), OWN_SECRETS_FILES.shell), `export DEPLOY_TOKEN='${value}'\n`)
    for (const id of ['chat', 'others']) mkdirSync(changedSecretsFolder(ownDir, id), { recursive: true })
    change('others', 'of others')
    const before = process.env[OWN_SECRETS_ROOT_ENV]
    process.env[OWN_SECRETS_ROOT_ENV] = ownDir
    const sandboxOf = (sessionId: string, more: Partial<SessionSandboxOptions> = { ownSecretsOf: () => sessionId }) => new SessionSandbox({ sessionId, homeDir: join(root, 'data', 'home'), configDir: join(root, 'data', 'config'), loadSettings: () => settings, extraBinds: () => [], extraHiddenPaths: hiddenPaths, ...more })
    const look = `. "$NEXGILE_CHANGED_SECRETS/env.sh" 2>/dev/null; echo "token=[$DEPLOY_TOKEN] all=[$(find ${ownDir} -type f 2>/dev/null | wc -l)]"`
    const chat = sandboxOf('chat')
    try {
      expect((await sh(chat, look)).out).toContain('token=[] all=[0]')
      const running = sh(chat, `touch "$PWD/has-begun"; for i in $(seq 200); do [ -e "$NEXGILE_CHANGED_SECRETS/env.sh" ] && break; sleep 0.05; done; ${look}; (echo x >> "$NEXGILE_CHANGED_SECRETS/env.sh") 2>/dev/null && echo changed || echo unchanged`)
      while (!existsSync(join(cwd, 'has-begun'))) await Bun.sleep(20)
      change('chat', 'of chat')
      const { out } = await running
      for (const line of ['token=[of chat] all=[1]', 'unchanged']) expect(out).toContain(line)
      for (const sandbox of [sandboxOf('nobody'), sandboxOf('chat', {})]) expect((await sh(sandbox, look)).out).toContain('token=[] all=[0]')
    } finally {
      if (before === undefined) delete process.env[OWN_SECRETS_ROOT_ENV]
      else process.env[OWN_SECRETS_ROOT_ENV] = before
      rmSync(ownDir, { recursive: true })
      rmSync(join(cwd, 'has-begun'), { force: true })
    }
  })

  it('CTL-8: a command sees the own secrets of the person it works for alone, and what somebody left running sees nothing of the next one', async () => {
    settings = normalizeSandboxSettings({ enabled: true, network: 'blocked' })
    const ownDir = join(runDir, 'own')
    const lay = (id: string, person: string) => {
      const grant = ownSecretsGrant(id, person)
      mkdirSync(join(ownSecretsFolder(ownDir, id), grant), { recursive: true })
      writeFileSync(join(ownSecretsFolder(ownDir, id), grant, OWN_SECRETS_FILES.shell), `export API_KEY='of ${person}'\n`)
      writeFileSync(join(ownSecretsFolder(ownDir, id), OWN_SECRETS_FILES.now), grant)
    }
    lay('chat', 'anna')
    lay('others', 'carl')
    writeFileSync(join(ownDir, OWN_SECRETS_FILES.known), '[["API_KEY","of anna"]]')
    const before = process.env[OWN_SECRETS_ROOT_ENV]
    process.env[OWN_SECRETS_ROOT_ENV] = ownDir
    const sandboxOf = (sessionId: string, more: Partial<SessionSandboxOptions> = { ownSecretsOf: () => sessionId }) => new SessionSandbox({ sessionId, homeDir: join(root, 'data', 'home'), configDir: join(root, 'data', 'config'), loadSettings: () => settings, extraBinds: () => [], extraHiddenPaths: hiddenPaths, ...more })
    const look = `. "$NEXGILE_OWN_SECRETS/env.sh" 2>/dev/null; echo "key=[$API_KEY] all=[$(find ${ownDir} -type f 2>/dev/null | wc -l)]"`
    const chat = sandboxOf('chat')
    try {
      const running = sh(chat, `${look}; (echo x >> "$NEXGILE_OWN_SECRETS/env.sh") 2>/dev/null && echo changed || echo unchanged; for i in $(seq 200); do [ -e "$PWD/next-is-there" ] && break; sleep 0.05; done; grep -rh "of ben" ${ownDir} || echo nothing-of-ben`)
      await Bun.sleep(700)
      lay('chat', 'ben')
      const next = await sh(chat, `${look}; touch "$PWD/next-is-there"`)
      expect(next.out).toContain('key=[of ben] all=[1]')
      const { out } = await running
      for (const line of ['key=[of anna] all=[1]', 'unchanged', 'nothing-of-ben']) expect(out).toContain(line)
      // a session without, and everything that is started for all: tool servers, hooks, dev servers
      for (const sandbox of [sandboxOf('nobody'), sandboxOf('chat', {})]) expect((await sh(sandbox, look)).out).toContain('key=[] all=[0]')
    } finally {
      if (before === undefined) delete process.env[OWN_SECRETS_ROOT_ENV]
      else process.env[OWN_SECRETS_ROOT_ENV] = before
      rmSync(ownDir, { recursive: true })
      rmSync(join(root, 'next-is-there'), { force: true })
    }
  })

  it('MCH-13: `aws` finds an empty folder of its own where it keeps the keys of a role, and nothing of it stays', async () => {
    settings = normalizeSandboxSettings({ enabled: true, network: 'blocked' })
    const home = join(root, 'data', 'home')
    const folder = join(home, '.aws')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'credentials'), 'a saved key')
    const sandbox = new SessionSandbox({ sessionId: 'aws', homeDir: home, configDir: join(root, 'data', 'config'), loadSettings: () => settings, extraBinds: () => [], extraHiddenPaths: hiddenPaths })
    const write = `echo "found=[$(ls -A ${folder})]"; mkdir -p ${folder}/cli/cache && echo keys > ${folder}/cli/cache/one.json && echo "cached=$(cat ${folder}/cli/cache/one.json)"`
    for (let i = 0; i < 2; i++) expect((await sh(sandbox, write)).out).toMatch(/found=\[\]\ncached=keys/)
    expect(readdirSync(folder)).toEqual(['credentials'])
    rmSync(folder, { recursive: true })
  })

  it('hidden without the bind: the socket is gone too (the bind is what lets Git reach it)', async () => {
    settings = normalizeSandboxSettings({ enabled: true, network: 'blocked' })
    const sandbox = new SessionSandbox({ sessionId: 'no-bind', homeDir: join(root, 'data', 'home'), configDir: join(root, 'data', 'config'), loadSettings: () => settings, extraBinds: () => [], extraHiddenPaths: hiddenPaths })
    const { out } = await sh(sandbox, probe(root))
    expect(out).toContain('listing=[]')
    expect(out).not.toContain('is-socket')
    expect(out).not.toContain('answer=password')
    expect(out).toContain('FileNotFoundError')
    await sandbox.dispose()
  })

  it('without extras (the desktop) the runner-like folders are visible as any other folder', async () => {
    settings = normalizeSandboxSettings({ enabled: true, network: 'blocked' })
    const sandbox = new SessionSandbox({ sessionId: 'no-extras', homeDir: join(root, 'data', 'home'), configDir: join(root, 'data', 'config'), loadSettings: () => settings })
    const { out } = await sh(sandbox, `cat ${runDir}/runner-credential; echo; cat ${root}/data/.lease`)
    expect(out).toContain('nrb_RUNNER_TOKEN')
    expect(out).toContain('LEASE-ID')
    await sandbox.dispose()
    expect(existsSync(join(runDir, 'planted'))).toBe(false)
  })
})


describe('canHidePath', () => {
  it('a path that exists can be hidden; a missing one, or a mount point left on a deleted folder (link count 0), cannot', () => {
    // Any temp folder will do: the check only looks at the path (Windows has no /var/tmp)
    const dir = mkdtempSync(join(tmpdir(), 'nx-hide-'))
    try {
      expect(canHidePath(dir)).toBe(true)
      expect(canHidePath(join(dir, 'not-there'))).toBe(false)
      expect(canHidePath(dir, () => ({ nlink: 0 }))).toBe(false)
      expect(canHidePath(dir, () => { throw new Error('EACCES') })).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// A user and mount namespace of our own (`unshare -rm`) lets the test make what the docker provider leaves in the
// runner: a folder mounted at a path whose source was then deleted on the host
const unshareWorks = backend.kind === 'bwrap' && (await run('unshare', ['-rm', 'true'], { cwd: '/' }).catch(() => ({ code: 1 }))).code === 0
const withUnshare = unshareWorks ? describe : describe.skip

withUnshare('a hidden folder whose source was deleted (the runner\'s bootstrap mount once the runner is up)', () => {
  it('commands still run, and the other hidden folders stay hidden', async () => {
    const root = mkdtempSync('/var/tmp/nx-run16-deleted-')
    try {
      const work = join(root, 'repo')
      const source = join(root, 'host-bootstrap')
      const mounted = join(root, 'run', 'nexgile-bootstrap')
      const runDir = join(root, 'run', 'nexgile')
      for (const dir of [work, source, mounted, runDir]) mkdirSync(dir, { recursive: true })
      writeFileSync(join(runDir, 'runner-credential'), 'nrb_RUNNER_TOKEN')
      const script = join(root, 'wrap.ts')
      writeFileSync(script, [
        `import { SessionSandbox } from ${JSON.stringify(join(import.meta.dir, '..', 'session-sandbox.ts'))}`,
        `import { normalizeSandboxSettings } from ${JSON.stringify(join(import.meta.dir, '..', 'settings.ts'))}`,
        `const settings = normalizeSandboxSettings({ enabled: true, network: 'blocked' })`,
        `const sandbox = new SessionSandbox({ sessionId: 'deleted-mount', homeDir: ${JSON.stringify(join(root, 'home'))}, configDir: ${JSON.stringify(join(root, 'config'))}, loadSettings: () => settings, extraBinds: () => [], extraHiddenPaths: () => [${JSON.stringify(runDir)}, ${JSON.stringify(mounted)}] })`,
        `const wrapped = await sandbox.wrapShellCommand('echo ran; cat ${runDir}/runner-credential 2>/dev/null || echo no-runner-credential', ${JSON.stringify(work)})`,
        `const child = Bun.spawnSync(['bash', '-c', wrapped.command], { cwd: ${JSON.stringify(work)}, env: { ...process.env, ...wrapped.env } })`,
        `console.log(String(child.stdout) + String(child.stderr) + 'exit=' + child.exitCode)`,
        `await sandbox.dispose()`,
      ].join('\n'))
      const { code, out } = await run('unshare', ['-rm', 'sh', '-c', `mount --bind "${source}" "${mounted}" && rmdir "${source}" && stat -c 'links=%h' "${mounted}" && exec "${process.execPath}" "${script}"`], { cwd: root })
      expect(out).toContain('links=0')
      expect(out).not.toContain("Can't mount")
      expect(out).toContain('ran')
      expect(out).toContain('no-runner-credential')
      expect(out).not.toContain('nrb_RUNNER_TOKEN')
      expect(out).toContain('exit=0')
      expect(code).toBe(0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
