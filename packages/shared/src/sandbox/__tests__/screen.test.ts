/**
 * The workspace's screen in a command's sandbox (MCH-7), for real under bubblewrap: a command reaches the screen's socket
 * through a folder that it cannot change, knows of it only while there is a socket, and a chat that is kept apart from the
 * others gets neither.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import net from 'node:net'
import { join } from 'node:path'
import { detectSandboxBackend } from '../backends.ts'
import { SessionSandbox, type SessionSandboxOptions } from '../session-sandbox.ts'
import { normalizeSandboxSettings, SANDBOX_SCREEN_ENV, screenCommandEnv } from '../settings.ts'

describe('screenCommandEnv', () => {
  it('names the display, and a place for the settings of programs with windows', () => {
    expect(screenCommandEnv('/data/home')).toEqual({ DISPLAY: ':0', ELECTRON_DISABLE_SANDBOX: '1', NO_AT_BRIDGE: '1', XLOCALEDIR: '/usr/share/X11/locale', XDG_CONFIG_HOME: '/data/home/.local/config' })
    expect(screenCommandEnv(undefined)).not.toHaveProperty('XDG_CONFIG_HOME')
  })
})

const backend = process.platform === 'linux' ? await detectSandboxBackend('linux') : { kind: null }

describe.if(backend.kind === 'bwrap')('the workspace\'s screen in the sandbox (bubblewrap)', () => {
  let root: string
  let cwd: string
  let sockets: string
  let server: net.Server | null = null
  const before = process.env[SANDBOX_SCREEN_ENV]

  beforeAll(() => {
    // Not under /tmp: the sandbox replaces /tmp with its own private folder
    root = mkdtempSync('/var/tmp/nx-screen-sandbox-')
    cwd = join(root, 'workspace')
    sockets = join(root, 'sockets')
    mkdirSync(cwd)
    mkdirSync(sockets)
  })
  beforeEach(() => { process.env[SANDBOX_SCREEN_ENV] = sockets })
  afterEach(async () => {
    if (before === undefined) delete process.env[SANDBOX_SCREEN_ENV]
    else process.env[SANDBOX_SCREEN_ENV] = before
    await new Promise<void>(resolve => (server ? server.close(() => resolve()) : resolve()))
    server = null
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const offer = () => new Promise<void>((resolve) => {
    server = net.createServer(socket => socket.end('a screen'))
    server.listen(join(sockets, 'X0'), resolve)
  })

  async function look(options: Partial<SessionSandboxOptions> = {}): Promise<Record<string, string>> {
    const sandbox = new SessionSandbox({ sessionId: 'screen', workspaceRootPath: root, homeDir: join(root, 'home'), configDir: join(root, 'config'), loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'blocked' }), ...options })
    try {
      const script = [
        'echo "display=${DISPLAY:-none}"',
        `echo "socket=$([ -S ${sockets}/X0 ] && echo there || echo none)"`,
        `echo "answer=$(perl -MIO::Socket::UNIX -e 'my $s = IO::Socket::UNIX->new(Peer => shift) or do { print "none"; exit }; print <$s>' ${sockets}/X0)"`,
        `echo "change=$(touch ${sockets}/x 2>/dev/null && echo made || echo refused)"`,
        `echo "remove=$(rm -f ${sockets}/X0 2>/dev/null && [ ! -S ${sockets}/X0 ] && echo gone || echo refused)"`,
      ].join('; ')
      const { file, args, env } = await sandbox.wrapSpawn('bash', ['-c', script], cwd)
      const { DISPLAY: _mine, ...own } = process.env
      const out = await new Promise<string>((resolve) => {
        const child = spawn(file, args, { cwd, env: { ...own, ...env } })
        let text = ''
        child.stdout.on('data', part => { text += part })
        child.on('exit', () => resolve(text))
      })
      return Object.fromEntries(out.trim().split('\n').map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    } finally {
      await sandbox.dispose()
    }
  }

  it('a command reaches it, and cannot take it away', async () => {
    await offer()
    expect(await look()).toEqual({ display: ':0', socket: 'there', answer: 'a screen', change: 'refused', remove: 'refused' })
  })

  it('without a socket a command does not look for a screen: Java draws without one only when it knows of none', async () => {
    expect(await look()).toMatchObject({ display: 'none', socket: 'none', change: 'refused' })
  })

  it('a chat that is kept apart, and a script of the runner, get none', async () => {
    await offer()
    expect(await look({ workspaceRootPath: undefined, screen: undefined })).toMatchObject({ display: 'none', answer: 'none' })
    expect((await look({ screen: () => null })).display).toBe('none')
  })
})
