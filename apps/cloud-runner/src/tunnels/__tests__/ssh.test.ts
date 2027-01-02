/**
 * A person at the shells of a workspace (CLI-4) with the real programs: the `ssh`, `scp`, `sftp` and `rsync` of their computer, OpenSSH's server behind `door.mjs`, and
 * the sandbox of a terminal around it. In place of the line through the platform a socket leads to `PersonShells`. It needs bubblewrap and the server, as the runner's
 * image has them, and is left out elsewhere:
 *
 *     docker run --rm --privileged -v "$PWD:$PWD" -w "$PWD" --entrypoint bash nexgile/cloud-runner:dev -c 'bun test ./apps/cloud-runner/src/tunnels'
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { SSH_DOOR_PORT } from '@nexgile/platform-client/internal'
import { detectSandboxBackend } from '@nexgile/shared/sandbox/backends'
import { SANDBOX_BASH_ENV_ENV } from '@nexgile/shared/sandbox/settings'
import { createSandboxLauncher, type SandboxLauncher } from '../../sandbox-launcher.ts'
import { PersonShells, type Entered, type ShellLine } from '../shells.ts'

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }
const has = (program: string) => existsSync(program)
const isThere = backend.kind === 'bwrap' && ['/usr/sbin/sshd', '/usr/bin/ssh', '/usr/bin/tmux', '/usr/bin/rsync', '/usr/local/bin/node'].every(has)
if (!isThere) console.log('[ssh] no bubblewrap or no SSH server here: the real programs are not tried')

const EDDIE = { holder: '0b8f3f1e-1111-4111-8111-111111111111', person: '0b8f3f1e-1111-4111-8111-111111111111', host: 'shop-demo' }
const MIA = { holder: '0b8f3f1e-2222-4222-8222-222222222222', person: '0b8f3f1e-2222-4222-8222-222222222222', host: 'shop-demo' }

interface Ran { code: number | null; out: string; err: string }

describe.skipIf(!isThere)('a person with SSH', () => {
  let root: string
  let paths: { dataDir: string; configDir: string; homeDir: string; workspaceRoot: string; gitCredentialSocket: string; tokenFiles: string[] }
  let launcher: SandboxLauncher
  let shells: PersonShells
  let door: net.Server
  let project: string
  let computer: string
  const lines: ShellLine[] = []
  const saved = { ...process.env }

  const server = async (visitor: typeof EDDIE, key: () => string): Promise<string> => {
    const path = join(computer, `${visitor.holder.slice(9, 13)}.sock`)
    door = net.createServer({ allowHalfOpen: true, pauseOnConnect: true }, (socket) => {
      socket.on('error', () => socket.destroy())
      void shells.ssh(visitor, key()).then((entered: Entered) => {
        if ('no' in entered) return socket.destroy()
        lines.push(entered.line)
        // the key by which the program knows the workspace, before the first byte
        writeFileSync(join(computer, 'known_hosts'), `shop-demo ${entered.hostKey}\n`)
        socket.pipe(entered.stream).pipe(socket)
        socket.resume()
        entered.stream.once('close', () => { entered.line.over(); socket.destroy() })
        socket.once('close', () => entered.stream.destroy())
      })
    })
    await new Promise<void>((resolve) => door.listen(path, resolve))
    return path
  }

  const publicKey = (name: string) => readFileSync(join(computer, `${name}.pub`), 'utf8').trim()
  const run = (program: string, args: string[], { input, ms = 30_000 }: { input?: string | Buffer; ms?: number } = {}): Promise<Ran> => new Promise((resolve) => {
    const child = spawn(program, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: '/usr/bin:/bin:/usr/local/bin', HOME: computer, TERM: 'xterm-256color' } })
    let [out, err] = ['', '']
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { err += d })
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    const timer = setTimeout(() => child.kill('SIGKILL'), ms)
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }) })
  })
  const config = () => join(computer, 'config')
  const ssh = (command: string, args: string[] = [], more?: Parameters<typeof run>[2]) => run('ssh', ['-F', config(), ...args, 'shop-demo', command], more)
  const until = async (isSo: () => boolean | Promise<boolean>, what: string) => {
    for (const end = Date.now() + 10_000; !(await isSo());) {
      if (Date.now() > end) throw new Error(`${what} did not happen`)
      await Bun.sleep(50)
    }
  }

  beforeAll(async () => {
    process.env.NEXGILE_SANDBOX_REQUIRED = '1'
    root = mkdtempSync('/var/tmp/cli4-')
    // The image has it in /opt/nexgile/etc; a machine that only runs the tests has the repository's
    copyFileSync(join(import.meta.dir, '../../../../../infra/runner/etc/commands.sh'), join(root, 'commands.sh'))
    process.env[SANDBOX_BASH_ENV_ENV] = join(root, 'commands.sh')
    const data = join(root, 'data')
    paths = { dataDir: data, configDir: join(data, 'config'), homeDir: join(data, 'home'), workspaceRoot: join(data, 'workspace'), gitCredentialSocket: join(root, 'git.sock'), tokenFiles: [] }
    project = join(paths.workspaceRoot, 'shop-demo')
    computer = join(root, 'computer')
    for (const dir of [join(paths.configDir, 'worktrees'), paths.homeDir, project, computer]) mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(join(paths.configDir, 'config.json'), 'CONFIG-SECRET')
    writeFileSync(join(project, 'README.md'), 'the shop\n')
    for (const name of ['own', 'other']) spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', '', '-f', join(computer, name)])
    launcher = createSandboxLauncher({ paths, env: { dropped: new Set(), workspaceSecrets: () => ({ SHOP_KEY: 'it\'s "one" $HOME\nand two' }) }, limitRun: () => [] })
    shells = new PersonShells({
      launch: launcher.launch, ...paths, node: '/usr/local/bin/node', env: () => ({ PATH: process.env.PATH, LANG: 'C.UTF-8' }), startFolder: () => project, isOn: () => true,
      ports: { attempt: async () => ({ result: 'no_listener' }) }, timeScale: 1 / 60, processes: () => 1_000,
    })
    const path = await server(EDDIE, () => publicKey('own'))
    writeFileSync(join(computer, 'relay.mjs'), `import net from 'node:net'
const s = net.connect({ path: process.argv[2], allowHalfOpen: true })
process.stdin.pipe(s).pipe(process.stdout)
s.on('error', () => process.exit(1)); s.on('end', () => setTimeout(() => process.exit(0), 50))`)
    const { user } = (await import('../shells.ts')).usersFile(readFileSync('/etc/passwd', 'utf8'), paths.homeDir)
    writeFileSync(config(), `Host shop-demo
  ProxyCommand /usr/local/bin/node ${join(computer, 'relay.mjs')} ${path}
  User ${user}
  IdentityFile ${join(computer, 'own')}
  IdentitiesOnly yes
  UserKnownHostsFile ${join(computer, 'known_hosts')}
  StrictHostKeyChecking yes
  LogLevel ERROR
`)
  }, 60_000)
  afterAll(async () => {
    await shells?.shutdown()
    await launcher?.dispose()
    door?.close()
    process.env = saved
    if (root) rmSync(root, { recursive: true, force: true })
  })
  afterEach(() => { lines.length = 0 })

  it('runs a command in the project, with the workspace\'s variables, and gets its words and its exit code', async () => {
    const ran = await ssh('pwd; id -un; printf %s "$SHOP_KEY"; echo; cat README.md; echo wrong >&2; exit 7')
    const { user } = (await import('../shells.ts')).usersFile(readFileSync('/etc/passwd', 'utf8'), paths.homeDir)
    expect(ran).toEqual({ code: 7, err: 'wrong\n', out: `${project}\n${user}\nit's "one" $HOME\nand two\nthe shop\n` })
    expect(await ssh('cat', [], { input: 'a\0b\nc' })).toEqual({ code: 0, out: 'a\0b\nc', err: '' })
  }, 60_000)

  it('has a part of the processes that the workspace\'s commands may have', async () => {
    // the hard limit, too: only root, as whom the image's tests run, could give itself more
    expect(await ssh('ulimit -Su; ulimit -Hu')).toEqual({ code: 0, out: '744\n744\n', err: '' })
  }, 60_000)

  it('has a terminal with a prompt that names the workspace, and a history of its own', async () => {
    const ran = await run('ssh', ['-F', config(), '-tt', 'shop-demo'], { input: 'tty; echo "$TERM $((40+2))"\nexit 3\n' })
    expect(ran.code).toBe(3)
    expect(ran.out).toMatch(/@shop-demo:/)
    expect(ran.out).toMatch(/\/dev\/pts\/\d+/)
    expect(ran.out).toContain('xterm-256color 42')
    expect(readFileSync(join(paths.dataDir, '.nexgile-ssh', 'people', EDDIE.holder, 'own', 'bash_history'), 'utf8')).toContain('tty; echo')
  }, 60_000)

  it('starts a command as the commands of the workspace start: with its tools on the PATH, and then with the person\'s own ~/.bashrc', async () => {
    writeFileSync(join(paths.homeDir, '.bashrc'), 'export FROM_BASHRC="after $PIP_BREAK_SYSTEM_PACKAGES"\n')
    const tells = 'echo "$PATH"; echo "$FROM_BASHRC"; bash -c \'echo "$PATH"\''
    const [own, from, inner] = (await ssh(tells)).out.trim().split('\n')
    expect(own!.split(':')).toContain(join(paths.homeDir, '.local/bin'))
    expect(from).toBe('after 1')
    expect(inner).toBe(own!)
    expect((await ssh(`bash -lc 'echo "$PATH"'`)).out.split(':')).toContain(join(paths.homeDir, '.local/bin'))
    rmSync(join(paths.homeDir, '.bashrc'))
  }, 60_000)

  it('copies files both ways with scp, sftp and rsync', async () => {
    const bytes = randomBytes(50 << 20)
    const sum = createHash('sha256').update(bytes).digest('hex')
    writeFileSync(join(computer, 'big'), bytes)
    expect(await run('scp', ['-F', config(), '-q', join(computer, 'big'), 'shop-demo:big file'])).toEqual({ code: 0, out: '', err: '' })
    expect((await ssh('sha256sum "big file"')).out).toStartWith(sum)
    expect((await run('scp', ['-F', config(), '-q', 'shop-demo:big file', join(computer, 'back')])).code).toBe(0)
    expect(createHash('sha256').update(readFileSync(join(computer, 'back'))).digest('hex')).toBe(sum)
    expect((await run('sftp', ['-F', config(), '-q', '-b', '-', 'shop-demo'], { input: 'pwd\nls\nrm "big file"\n' })).out).toContain(`Remote working directory: ${project}`)
    const many = join(computer, 'many')
    mkdirSync(many)
    for (let i = 0; i < 500; i++) writeFileSync(join(many, `f${i}`), String(i))
    expect((await run('rsync', ['-a', '-e', `ssh -F ${config()}`, `${many}/`, 'shop-demo:many/'])).code).toBe(0)
    expect(readdirSync(join(project, 'many'))).toHaveLength(500)
    expect(existsSync(join(project, 'big file'))).toBe(false)
  }, 60_000)

  it('leaves a job in tmux and finds it again, and it ends when the person may not be there any more', async () => {
    expect(await ssh(`tmux new-session -d -s job 'i=0; while :; do echo $((i=i+1)) > ticks; sleep 0.1; done'`)).toEqual({ code: 0, out: '', err: '' })
    await until(() => existsSync(join(project, 'ticks')), 'the job')
    const ticks = () => Number(readFileSync(join(project, 'ticks'), 'utf8')) || 0
    const before = ticks()
    await until(() => ticks() > before + 3, 'the job goes on without a connection')
    expect((await ssh('tmux ls')).out).toStartWith('job: 1 windows')
    lines.length = 0
    const waiting = ssh('sleep 60')
    await until(() => lines.length === 1, 'a connection')
    lines[0]!.over(true)
    expect((await waiting).code).toBe(255)
    await until(() => shells.count().people === 0, 'the end')
    const last = ticks()
    await Bun.sleep(400)
    expect(ticks()).toBe(last)
    // back again, with the key by which the program knows the workspace, and without the job
    const known = readFileSync(join(computer, 'known_hosts'), 'utf8')
    expect((await ssh('tmux ls')).err).toMatch(/no server running|error connecting/)
    expect(readFileSync(join(computer, 'known_hosts'), 'utf8')).toBe(known)
  }, 60_000)

  it('signs in with the one key of the connection, and with nothing else', async () => {
    const text = readFileSync(config(), 'utf8')
    writeFileSync(join(computer, 'config-other'), text.replace(join(computer, 'own'), join(computer, 'other')))
    const refused = await run('ssh', ['-F', join(computer, 'config-other'), '-o', 'BatchMode=yes', 'shop-demo', 'true'])
    expect([refused.code, refused.err]).toEqual([255, expect.stringContaining('Permission denied (publickey)')])
    // a file of keys that somebody puts in there changes nothing
    await ssh(`mkdir -p /tmp/k; echo '${publicKey('other')}' > /tmp/k/authorized_keys; for f in /tmp/.nexgile-ssh/key-*; do echo '${publicKey('other')}' >> $f; done`)
    expect((await run('ssh', ['-F', join(computer, 'config-other'), '-o', 'BatchMode=yes', 'shop-demo', 'true'])).code).toBe(255)
  }, 60_000)

  it('brings a port of the sandbox to the computer, and none of the computer\'s into it', async () => {
    expect((await ssh('(setsid python3 -m http.server 8123 --bind 127.0.0.1 > /dev/null 2>&1 &); for i in $(seq 50); do curl -sf localhost:8123/README.md && break; sleep 0.1; done')).out).toBe('the shop\n')
    const forward = spawn('ssh', ['-F', config(), '-N', '-o', 'ExitOnForwardFailure=yes', '-L', `${join(computer, 'web.sock')}:localhost:8123`, 'shop-demo'], { stdio: 'ignore' })
    await until(() => existsSync(join(computer, 'web.sock')), 'the forwarded port')
    expect((await run('curl', ['-s', '--unix-socket', join(computer, 'web.sock'), 'http://x/README.md'])).out).toBe('the shop\n')
    forward.kill()
    // the port the way of `nexgile cloud forward`
    const entered = await shells.port(EDDIE, 8123)
    if ('no' in entered) throw new Error(entered.no)
    let page = ''
    entered.stream.on('data', (d) => { page += d })
    entered.stream.end('GET /README.md HTTP/1.0\r\n\r\n')
    await until(() => page.endsWith('the shop\n'), 'the page')
    entered.line.over()
    const back = await run('ssh', ['-F', config(), '-o', 'ExitOnForwardFailure=yes', '-R', '8124:localhost:1', 'shop-demo', 'echo in'])
    expect([back.code, back.out]).toEqual([255, ''])
  }, 60_000)

  it('does not reach what the runner listens on, the door of the shells or the way out of the sandbox', async () => {
    const runners = net.createServer((socket) => socket.end('THE RUNNER'))
    await new Promise<void>((resolve) => runners.listen(0, '127.0.0.1', resolve))
    const { port } = runners.address() as net.AddressInfo
    expect(await shells.port(EDDIE, port)).toEqual({ no: 'nothing_there' })
    expect(await shells.port(EDDIE, SSH_DOOR_PORT)).toEqual({ no: 'nothing_there' })
    // the sandbox's own proxy, which its programs use
    expect(await shells.port(EDDIE, 3128)).toEqual({ no: 'nothing_there' })
    expect((await ssh(`curl -s -m 3 --noproxy localhost localhost:${port}`)).code).toBe(7)
    runners.close()
  }, 60_000)

  it('sees nothing of the runner and of other people\'s shells, and cannot make its own folders lead there', async () => {
    const other = await shells.ssh(MIA, publicKey('own'))
    if ('no' in other) throw new Error(other.no)
    const folder = join(paths.dataDir, '.nexgile-ssh', 'people')
    writeFileSync(join(folder, MIA.holder, 'own', 'bash_history'), 'MIAS-COMMAND')
    const ran = await ssh(`cat ${paths.configDir}/config.json ${folder}/${MIA.holder}/own/bash_history; ls ${folder}; ls ${folder}/${EDDIE.holder}; ls -A ~; touch ~/x; echo mine > ~/.vscode-server/mine; echo x >> /etc/passwd`)
    expect(ran.out).not.toMatch(/SECRET|MIAS/)
    expect(ran.out.split('\n').slice(0, 2)).toEqual([EDDIE.holder, 'own'])
    expect(ran.err).toMatch(/touch: .*Read-only file system/)
    expect(ran.err).toMatch(/passwd: (?:Read-only file system|Permission denied)/)
    // the folder of their editors is their own: Mia has another one
    expect(readFileSync(join(folder, EDDIE.holder, 'editors', '.vscode-server', 'mine'), 'utf8')).toBe('mine\n')
    expect(readdirSync(join(folder, MIA.holder, 'editors', '.vscode-server'))).toEqual([])
    expect(readdirSync(join(paths.homeDir, '.vscode-server'))).toEqual([])
    // A link where the next start looks for a file: it is taken away, and what it led to stays as it is
    const before = readFileSync(join(computer, 'known_hosts'), 'utf8')
    const linked = ssh(`cd ${folder}/${EDDIE.holder}/own && rm -f host_ed25519 bash_history && ln -s ${paths.configDir}/config.json host_ed25519 && ln -s ${paths.configDir}/config.json bash_history; ln -s ${paths.configDir} ../editors; sleep 60`)
    await until(() => lstatSync(join(folder, EDDIE.holder, 'own', 'bash_history'), { throwIfNoEntry: false })?.isSymbolicLink() === true, 'the link')
    for (const line of lines) line.over(true)
    await linked
    expect((await ssh('echo here; cat bash_history $HISTFILE')).out).toBe('here\n')
    expect(readFileSync(join(computer, 'known_hosts'), 'utf8')).not.toBe(before)
    expect(readFileSync(join(paths.configDir, 'config.json'), 'utf8')).toBe('CONFIG-SECRET')
    expect(lstatSync(join(folder, EDDIE.holder, 'editors')).isDirectory()).toBe(true)
    other.stream.destroy()
    other.line.over()
  }, 60_000)

  it('ends the connection with the sandbox, and tells nothing of the key in its processes', async () => {
    const ps = await ssh('ps -eo args; cat /proc/[0-9]*/environ 2>/dev/null | tr "\\0" "\\n" | grep -c "^NEXGILE_RUNNER" ')
    expect(ps.out).toContain('sshd')
    expect(ps.out).not.toMatch(/AAAAC3/)
    lines.length = 0
    const waiting = ssh('sleep 60')
    await until(() => lines.length === 1, 'a connection')
    await shells.shutdown()
    expect((await waiting).code).toBe(255)
    await Bun.sleep(100)
    expect(shells.count()).toEqual({ people: 0, lines: 0 })
  }, 60_000)
})
