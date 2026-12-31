/**
 * The workspace's Docker in a command's sandbox (MCH-5), for real under bubblewrap: a command reaches the socket and the open
 * ports of containers as `localhost`, sees a port that is opened while it runs, and can change neither.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { detectSandboxBackend, SessionSandbox, type SessionSandboxOptions } from '../index.ts'
import { dockerCommandEnv, normalizeSandboxSettings, SANDBOX_DOCKER_ENV } from '../settings.ts'

describe('dockerCommandEnv', () => {
  it('keeps a sign-in to a registry where commands may write, and tells Testcontainers what this engine is', () => {
    expect(dockerCommandEnv('/data/home')).toEqual({
      DOCKER_CONFIG: '/data/home/.local/config/docker', TESTCONTAINERS_HOST_OVERRIDE: 'localhost', TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE: '/var/run/docker.sock', TESTCONTAINERS_RYUK_CONTAINER_PRIVILEGED: 'false', TESTCONTAINERS_RYUK_PRIVILEGED: 'false',
    })
    expect(dockerCommandEnv(undefined)).not.toHaveProperty('DOCKER_CONFIG')
  })
})

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }

describe.if(backend.kind === 'bwrap')('the workspace\'s Docker in the sandbox (bubblewrap)', () => {
  let root: string
  let cwd: string
  let shared: string
  const servers: net.Server[] = []
  const before = process.env[SANDBOX_DOCKER_ENV]

  beforeAll(() => {
    // Not under /tmp: the sandbox replaces /tmp with its own private folder
    root = mkdtempSync('/var/tmp/nx-docker-sandbox-')
    cwd = join(root, 'workspace')
    mkdirSync(cwd)
  })
  beforeEach(() => {
    shared = join(root, 'shared')
    mkdirSync(join(shared, 'ports'), { recursive: true })
    process.env[SANDBOX_DOCKER_ENV] = shared
  })
  afterEach(async () => {
    if (before === undefined) delete process.env[SANDBOX_DOCKER_ENV]
    else process.env[SANDBOX_DOCKER_ENV] = before
    for (const server of servers.splice(0)) await new Promise(resolve => server.close(resolve))
    rmSync(shared, { recursive: true, force: true })
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const listen = (name: string, answer: (socket: net.Socket) => void) => new Promise<void>((resolve) => {
    const server = net.createServer({ allowHalfOpen: true }, (socket) => { socket.on('error', () => undefined); answer(socket) })
    servers.push(server)
    server.listen(join(shared, name), resolve)
  })
  /** The way to the containers' ports: `echo` answers what it is sent, once the other side has ended. */
  const containers = () => listen('ports/ports.sock', socket => socket.once('data', (first) => {
    const [line = '', ...rest] = first.toString('latin1').split('\n')
    if (line !== 'PORT 18080') return socket.end('ERR\n')
    socket.write('OK\n')
    let sent = rest.join('\n')
    socket.on('data', (more) => { sent += more.toString('latin1') })
    const end = () => socket.end(`echo ${sent}`)
    if (socket.readableEnded) end()
    else socket.on('end', end)
  }))
  const port = (name: string) => writeFileSync(join(shared, 'ports', name), '')

  async function run(script: string, options: Partial<SessionSandboxOptions> = {}): Promise<string> {
    const sandbox = new SessionSandbox({ sessionId: 'docker', workspaceRootPath: root, homeDir: join(root, 'home'), configDir: join(root, 'config'), loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: [] }), ...options })
    try {
      const { file, args, env } = await sandbox.wrapSpawn('bash', ['-c', script], cwd)
      const { DOCKER_CONFIG: _mine, ...own } = process.env
      return await new Promise<string>((resolve) => {
        const child = spawn(file, args, { cwd, env: { ...own, ...env } })
        let text = ''
        child.stdout.on('data', (part) => { text += part })
        child.stderr.on('data', (part) => { text += part })
        child.on('exit', () => resolve(text.trim()))
      })
    } finally {
      await sandbox.dispose()
    }
  }
  /** Sends a line to the port, ends its side, and prints what comes back. */
  const ask = (host = '127.0.0.1') => `perl -MIO::Socket::IP -e 'my $s = IO::Socket::IP->new(PeerHost => "${host}", PeerPort => 18080) or do { print "closed"; exit }; print $s "hello"; $s->shutdown(1); print <$s>'`

  it('a command reaches the socket and an open port, and cannot take them away', async () => {
    await listen('docker.sock', socket => socket.end('the engine'))
    await containers()
    port('18080')
    const out = await run([
      `perl -MIO::Socket::UNIX -e 'print IO::Socket::UNIX->new(Peer => shift)->getlines' ${shared}/docker.sock; echo`,
      `${ask()}; echo`,
      `rm -f ${shared}/docker.sock 2>/dev/null; touch ${shared}/ports/9999 2>/dev/null; ls ${shared} ${shared}/ports | tr '\\n' ' '; echo`,
      'echo "$DOCKER_CONFIG ${NEXGILE_SANDBOX_DOCKER_PORTS:-none} ${NEXGILE_SANDBOX_DOCKER:-none}"',
    ].join('; '))
    expect(out.split('\n').map(line => line.trim())).toEqual([
      'the engine', 'echo hello', `${shared}: docker.sock ports  ${shared}/ports: 18080 ports.sock`, `${process.env.HOME}/.local/config/docker none none`,
    ])
  })

  it('sees a port that a container opens while the command runs, and one that closes', async () => {
    await containers()
    const running = run(`${ask()}; echo; touch began; for i in $(seq 100); do [ "$(${ask()})" = "echo hello" ] && break; sleep 0.05; done; ${ask()}; echo; touch opened; for i in $(seq 100); do [ "$(${ask()})" = closed ] && break; sleep 0.05; done; ${ask()}`)
    const there = async (name: string) => { for (let i = 0; i < 200 && !await Bun.file(join(cwd, name)).exists(); i++) await Bun.sleep(20) }
    await there('began')
    port('18080')
    await there('opened')
    rmSync(join(shared, 'ports/18080'))
    expect(await running).toBe('closed\necho hello\nclosed')
  }, 20_000)

  it('leaves a port to the program of the command that has it already', async () => {
    await containers()
    const out = run(`perl -MIO::Socket::INET -e 'my $l = IO::Socket::INET->new(Listen => 5, LocalAddr => "127.0.0.1", LocalPort => 18080, ReuseAddr => 1); open(F, ">had"); close F; while (my $c = $l->accept) { print $c "mine"; close $c }' & for i in $(seq 100); do [ -f had ] && break; sleep 0.02; done; sleep 0.5; ${ask()}; kill %1`)
    for (let i = 0; i < 200 && !await Bun.file(join(cwd, 'had')).exists(); i++) await Bun.sleep(10)
    port('18080')
    expect(await out).toContain('mine')
  }, 20_000)

  it('names that are no ports are nothing', async () => {
    await containers()
    for (const name of ['0', '70000', '18080x', '..data', '3128']) port(name)
    expect(await run(`${ask()}; echo; echo fine`)).toBe('closed\nfine')
  })

  it('a chat that is kept apart, and a script of the runner, get none', async () => {
    await listen('docker.sock', socket => socket.end('the engine'))
    await containers()
    port('18080')
    const look = `${ask()}; echo " ${'$'}{DOCKER_CONFIG:-none}"`
    expect(await run(look, { workspaceRootPath: undefined })).toBe('closed none')
    expect(await run(look, { docker: () => null })).toBe('closed none')
  })
})
