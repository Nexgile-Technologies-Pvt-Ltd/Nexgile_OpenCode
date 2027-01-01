/**
 * The databases beside the workspace in a command's sandbox (MCH-6), for real under bubblewrap: a command finds them at `localhost` and in its variables,
 * each folder its own database, and hears in the words of the server why one cannot be had.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { sideDatabaseName } from '@nexgile/protocol/side-services'
import { detectSandboxBackend, SessionSandbox, type SessionSandboxOptions } from '../index.ts'
import { normalizeSandboxSettings, SANDBOX_DOCKER_ENV, SANDBOX_SERVICES_ENV } from '../settings.ts'
import { databaseOf } from '../side-services.ts'

describe('databaseOf', () => {
  it('is the thread\'s in its folder and below it, and the main one everywhere else', () => {
    const mine = sideDatabaseName('th_1')
    expect(['/c/worktrees/th_1', '/c/worktrees/th_1/', '/c/worktrees/th_1/apps/web', '/c/x/../worktrees/th_1'].map(cwd => databaseOf(cwd, '/c'))).toEqual([mine, mine, mine, mine])
    expect(['/c', '/c/worktrees', '/c/worktrees-old/th_1', '/data/workspace/acme/shop', '/'].map(cwd => databaseOf(cwd, '/c'))).toEqual(['app', 'app', 'app', 'app', 'app'])
    expect(databaseOf('/c/worktrees/th_2', '/c')).not.toBe(mine)
  })
})

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }

describe.if(backend.kind === 'bwrap')('the databases beside the workspace in the sandbox (bubblewrap)', () => {
  let root: string
  let shared: string
  let asked: string[]
  let open: number
  let answer: (port: string, database: string) => string
  const servers: net.Server[] = []
  const before = { services: process.env[SANDBOX_SERVICES_ENV], docker: process.env[SANDBOX_DOCKER_ENV] }
  const put = (name: string, value: string | undefined) => { if (value === undefined) delete process.env[name]; else process.env[name] = value }

  beforeAll(() => {
    // Not under /tmp: the sandbox replaces /tmp with its own private folder
    root = mkdtempSync('/var/tmp/nx-services-')
    for (const folder of ['workspace', 'config/worktrees/th_1/src']) mkdirSync(join(root, folder), { recursive: true })
  })
  beforeEach(async () => {
    shared = join(root, 'shared')
    asked = []
    open = 0
    answer = () => `AT ${shared}/run/db.sock`
    mkdirSync(join(shared, 'ports'), { recursive: true })
    mkdirSync(join(shared, 'run'))
    process.env[SANDBOX_SERVICES_ENV] = shared
    await listen('ports/ports.sock', (socket) => {
      open++
      socket.on('close', () => { open-- })
      socket.once('data', (line) => {
        const [, port = '', database = ''] = /^PORT (\S+) (\S+)\n$/.exec(line.toString()) ?? []
        asked.push(`${port} ${database}`)
        socket.write(`${answer(port, database)}\n`)
      })
    })
    // The server itself: says at once who it is, then answers each line
    await listen('run/db.sock', (socket) => {
      socket.write('hello\n')
      socket.on('data', part => socket.write(`echo ${part.toString()}`))
      socket.on('end', () => socket.end('bye\n'))
    }, true)
  })
  afterEach(async () => {
    put(SANDBOX_SERVICES_ENV, before.services)
    put(SANDBOX_DOCKER_ENV, before.docker)
    for (const server of servers.splice(0)) await new Promise(resolve => server.close(resolve))
    rmSync(shared, { recursive: true, force: true })
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const listen = (name: string, serve: (socket: net.Socket) => void, allowHalfOpen = false) => new Promise<void>((resolve) => {
    const server = net.createServer({ allowHalfOpen }, (socket) => { socket.on('error', () => undefined); serve(socket) })
    servers.push(server)
    server.listen(join(shared, name), resolve)
  })
  const offer = (port: string) => writeFileSync(join(shared, 'ports', port), '')
  const variables = (all: Record<string, string>) => writeFileSync(join(shared, 'variables.json'), JSON.stringify(all))

  async function run(script: string, { cwd = 'workspace', env = {}, ...options }: Partial<SessionSandboxOptions> & { cwd?: string; env?: Record<string, string> } = {}): Promise<string> {
    const folder = join(root, cwd)
    const sandbox = new SessionSandbox({ sessionId: 'services', workspaceRootPath: root, homeDir: join(root, 'home'), configDir: join(root, 'config'), loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: [] }), ...options })
    try {
      const wrapped = await sandbox.wrapSpawn('bash', ['-c', script], folder)
      return await new Promise<string>((resolve) => {
        const child = spawn(wrapped.file, wrapped.args, { cwd: folder, env: { PATH: process.env.PATH!, ...env, ...wrapped.env } })
        let text = ''
        child.stdout.on('data', (part) => { text += part })
        child.stderr.on('data', (part) => { text += part })
        child.on('exit', () => resolve(text.trim()))
      })
    } finally {
      await sandbox.dispose()
    }
  }
  /** Sends `text` to the port (nothing without it), ends its side, and prints what comes back. */
  const ask = (port: number, text = '') => `perl -MIO::Socket::IP -e 'my $s = IO::Socket::IP->new(PeerHost => "127.0.0.1", PeerPort => ${port}) or do { print "closed"; exit }; print $s "${text}"; $s->shutdown(1); print <$s>'`

  it('a command connects, and finds the address in its variables: in the folder of a thread the thread\'s own', async () => {
    offer('5432')
    variables({ DATABASE_URL: 'postgresql://app:pw@127.0.0.1:5432/{database}', PGDATABASE: '{database}' })
    const script = `${ask(5432, 'x')}; echo "$DATABASE_URL $PGDATABASE \${NEXGILE_SANDBOX_SERVICES:-none} \${NEXGILE_SANDBOX_DATABASE:-none}"`
    expect(await run(script)).toBe('hello\necho xbye\npostgresql://app:pw@127.0.0.1:5432/app app none none')
    const thread = sideDatabaseName('th_1')
    expect(await run(script, { cwd: 'config/worktrees/th_1/src' })).toBe(`hello\necho xbye\npostgresql://app:pw@127.0.0.1:5432/${thread} ${thread} none none`)
    expect(asked).toEqual(['5432 app', `5432 ${thread}`])
    // The line that kept the server awake ended with the program
    for (let i = 0; i < 100 && open > 0; i++) await Bun.sleep(10)
    expect(open).toBe(0)
  })

  it('keeps a variable that the command has already', async () => {
    variables({ DATABASE_URL: 'ours', PGHOST: '127.0.0.1' })
    expect(await run('echo "$DATABASE_URL|$PGHOST"', { env: { DATABASE_URL: 'mine' } })).toBe('mine|127.0.0.1')
  })

  it('sees one that is turned on while it runs, and another that is turned off', async () => {
    offer('6379')
    const began = join(root, 'workspace', 'began')
    const running = run(`${ask(6379)}; touch began; for i in $(seq 200); do [ "$(${ask(5432)})" != closed ] && break; sleep 0.05; done; ${ask(5432)}; for i in $(seq 200); do [ "$(${ask(6379)})" = closed ] && break; sleep 0.05; done; ${ask(6379)}`)
    for (let i = 0; i < 300 && !await Bun.file(began).exists(); i++) await Bun.sleep(20)
    offer('5432')
    await Bun.sleep(300)
    rmSync(join(shared, 'ports', '6379'))
    expect(await running).toBe('hello\nbye\nhello\nbye\nclosed')
  }, 30_000)

  it('a refusal comes in the words of each server\'s protocol, and is said on the error output where nobody asked anything', async () => {
    for (const port of ['5432', '3306', '6379']) offer(port)
    answer = port => `NO ${{ 5432: 'postgres', 3306: 'mysql', 6379: 'redis' }[port]} The disk is full.`
    // PostgreSQL: an error after the start of the session (`\\x00\\x03\\x00\\x00`); MySQL: a packet of its own in place of the greeting; Redis: an error to the first command
    const start = String.raw`\\x00\\x00\\x00\\x08\\x00\\x03\\x00\\x00`.replaceAll('\\\\', '\\')
    expect(await run(ask(5432, start))).toContain('The disk is full.')
    expect(await run(ask(3306))).toContain('The disk is full.')
    expect(await run(ask(6379, 'PING\\r\\n'))).toContain('-ERR The disk is full.')
    expect(await run(`${ask(6379)}; exit 1`)).toContain('The disk is full.')
  })

  it('has the port before a container that opens the same one, which has it again when the database goes', async () => {
    const docker = join(root, 'docker')
    mkdirSync(join(docker, 'ports'), { recursive: true })
    writeFileSync(join(docker, 'ports', '5432'), '')
    const container = net.createServer(socket => socket.once('data', () => socket.end('OK\ncontainer')))
    servers.push(container)
    await new Promise<void>(resolve => container.listen(join(docker, 'ports/ports.sock'), resolve))
    process.env[SANDBOX_DOCKER_ENV] = docker
    offer('5432')
    expect(await run(ask(5432))).toBe('hello\nbye')
    renameSync(join(shared, 'ports', '5432'), join(root, 'gone'))
    expect(await run(ask(5432))).toBe('container')
    rmSync(docker, { recursive: true, force: true })
  })

  it('a chat that is kept apart, and a script of the runner, get none; no command can change what is offered', async () => {
    offer('5432')
    variables({ PGHOST: 'x' })
    const look = `${ask(5432)}; echo " \${PGHOST:-none}"`
    expect(await run(look, { workspaceRootPath: undefined })).toBe('closed none')
    expect(await run(look, { services: () => null })).toBe('closed none')
    expect(await run(`touch ${shared}/ports/9999 ${shared}/variables.json 2>/dev/null; rm -f ${shared}/ports/5432 2>/dev/null; ls ${shared}/ports | tr '\\n' ' '`)).toBe('5432 ports.sock')
  })
})
