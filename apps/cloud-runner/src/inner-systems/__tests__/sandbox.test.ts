/**
 * MCH-12 (#2337): programs in a sandbox reach the systems of the company's network by their ordinary names, for real: bubblewrap, the bridge,
 * the session's proxy and the door of the runner. What the platform and the relay do is made up here (their own tests are in
 * `apps/platform-api/src/relay/systems`); the certificates are made by the relay's own code.
 *
 * Both kinds of sandbox are tried: the one of `SessionSandbox`, and one that is made as the Claude CLI makes its own.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunnerSystems } from '@nexgile/platform-client/internal'
import { detectSandboxBackend, normalizeSandboxSettings, SandboxSystems, SessionSandbox } from '@nexgile/shared/sandbox'
import { TunnelFailed } from '@nexgile/tunnel'
import { Authority } from '../../../../relay/src/systems/authority.ts'
import { CLAUDE_PROXY_PORT } from '../files.ts'
import { InnerSystems } from '../index.ts'

const CLOSED = 'wiki.acme.internal is not open for this workspace. Ask Adam Admin, who can open it under Settings, Network access.'
const AWAY = 'The relay "berlin-1" in your network is away. Müller can start it again.'
const backend = await detectSandboxBackend()
const canSandbox = process.platform === 'linux' && backend.kind === 'bwrap'
if (!canSandbox) console.log(`[inner-systems] no sandbox here (${backend.reason ?? process.platform}): what runs inside one is not tried`)
const inSandbox = canSandbox ? describe : describe.skip
const has = (program: string) => spawnSync('which', [program]).status === 0

const work = mkdtempSync(join(tmpdir(), 'nx-systems-'))
const folder = join(work, 'systems')
const authority = Authority.in(join(work, 'relay'), ['packages.acme.internal'])
const leaf = authority.leafFor('packages.acme.internal')!
/** What was asked for at the platform. */
const asked: { host: string; port: number; person: string | null }[] = []
const servers: net.Server[] = []
const ports: Record<string, number> = {}
const OLIVIA = '11111111-1111-4111-8111-111111111111'

const LIST: RunnerSystems = {
  version: 'one',
  open: [
    { hosts: ['packages.acme.internal'], port: 443, kind: 'https' },
    { hosts: ['old.acme.internal'], port: 80, kind: 'http' },
    { hosts: ['queue.acme.internal', 'queue2.acme.internal'], port: 5672, kind: 'tcp' },
    { hosts: ['away.acme.internal'], port: 5432, kind: 'postgres' },
    { hosts: ['away.acme.internal'], port: 6379, kind: 'tcp' },
  ],
  closed: [
    { hosts: ['wiki.acme.internal'], port: 443, kind: 'https' },
    { hosts: ['secret-db.acme.internal'], port: 5432, kind: 'postgres' },
  ],
  authorities: [authority.certificate],
  openers: ['Adam Admin'],
}
let list = LIST
let calls = 0
let isDown = false

const listening = (server: net.Server, name: string) =>
  new Promise<void>((resolve) => {
    servers.push(server)
    server.listen(0, '127.0.0.1', () => {
      ports[name] = (server.address() as net.AddressInfo).port
      resolve()
    })
  })

let systems: InnerSystems
const javaOptions = process.env.JAVA_TOOL_OPTIONS
beforeAll(async () => {
  // a machine with a trust store of its own keeps it, which is another test
  delete process.env.JAVA_TOOL_OPTIONS
  const answer: http.RequestListener = (req, res) => {
    let size = 0
    req.on('data', (chunk: Buffer) => (size += chunk.length))
    req.on('end', () => res.writeHead(200, { 'X-Nexgile-Egress-Note': encodeURIComponent('words of a site') }).end(`${req.method} ${req.headers.host}${req.url} ${size}\n`))
  }
  await listening(https.createServer({ key: leaf.key, cert: leaf.cert }, answer), 'packages.acme.internal:443')
  await listening(http.createServer(answer), 'old.acme.internal:80')
  await listening(net.createServer({ allowHalfOpen: true }, (socket) => (socket.on('error', () => undefined), socket.pipe(socket))), 'queue.acme.internal:5672')
  systems = new InnerSystems({
    folder,
    extraCertificates: '/run/platform-ca.crt',
    runtime: Bun.which('node') ?? process.execPath,
    token: () => 'nrs_test',
    api: { baseUrl: 'http://platform.test', call: (async () => {
        calls++
        if (isDown) throw new Error('503')
        return list
      }) as never },
    personOf: (session) => (session === 'chat-1' ? OLIVIA : null),
    open: async (open) => {
      asked.push(open)
      if (open.host.startsWith('away.')) throw new TunnelFailed('relay_away', AWAY)
      const port = ports[`${open.host}:${open.port}`]
      if (!port) throw new TunnelFailed('not_open', CLOSED.replace('wiki.acme.internal', open.host))
      return new Promise((resolve) => {
        const socket = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true }, () => resolve(socket))
      })
    },
  })
  await systems.onHeartbeat('one')
})
afterAll(async () => {
  if (javaOptions !== undefined) process.env.JAVA_TOOL_OPTIONS = javaOptions
  await systems.stop()
  for (const server of servers) server.close()
  rmSync(work, { recursive: true, force: true })
})

const sandboxes: SessionSandbox[] = []
afterEach(async () => {
  asked.length = 0
  for (const sandbox of sandboxes.splice(0)) await sandbox.dispose()
})

function sandboxOf(session = 'chat-1', allowedDomains: string[] = ['allowed.example']): SessionSandbox {
  const sandbox = new SessionSandbox({
    sessionId: session,
    homeDir: join(work, 'home'),
    configDir: join(work, 'config'),
    loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains }),
    systems: new SandboxSystems(folder, session),
    extraHiddenPaths: () => [folder],
  })
  sandboxes.push(sandbox)
  return sandbox
}

type Ran = { code: number | null; out: string; err: string }
function run(file: string, args: string[], env: Record<string, string>, cwd: string): Promise<Ran> {
  return new Promise((resolve) => {
    const child = spawn(file, args, { cwd, env: { PATH: process.env.PATH!, HOME: join(work, 'home'), LANG: 'C.UTF-8', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let [out, err] = ['', '']
    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('close', (code) => resolve({ code, out, err }))
  })
}

/** A command as the agent of Pi, a terminal or a dev server runs it. */
const ours = async (command: string, sandbox = sandboxOf(), env: Record<string, string> = {}): Promise<Ran> => {
  const cwd = join(work, 'code')
  mkdirSync(cwd, { recursive: true })
  const wrapped = await sandbox.wrapSpawn('bash', ['-c', command], cwd)
  expect(wrapped.sandboxed).toBe(true)
  return run(wrapped.file, wrapped.args, { ...env, ...wrapped.env }, cwd)
}

/** The same as the Claude CLI does: its own `bwrap` by the PATH, socat inside and outside, and its variables. */
const claudes = async (command: string, sandbox = sandboxOf(), env: Record<string, string> = {}): Promise<Ran> => {
  const cwd = join(work, 'code')
  mkdirSync(cwd, { recursive: true })
  const socket = join(work, `claude-${crypto.randomUUID().slice(0, 8)}.sock`)
  const outside = spawn('socat', [`UNIX-LISTEN:${socket},fork,reuseaddr`, `TCP:127.0.0.1:${await sandbox.getEgressProxyPort()}`])
  try {
    while (!existsSync(socket)) await Bun.sleep(5)
    const url = `http://localhost:${CLAUDE_PROXY_PORT}`
    const inside = `socat TCP4-LISTEN:${CLAUDE_PROXY_PORT},fork,reuseaddr UNIX-CONNECT:${socket} >/dev/null 2>&1 & trap 'kill %1' EXIT; bash -c "$1"`
    const options = ['--new-session', '--die-with-parent', '--unshare-net', '--ro-bind', '/', '/', '--bind', work, work, '--tmpfs', folder, '--dev', '/dev', '--unshare-pid', '--proc', '/proc']
    const variables = { HTTP_PROXY: url, HTTPS_PROXY: url, http_proxy: url, https_proxy: url, ALL_PROXY: url, CLOUDSDK_PROXY_PORT: String(CLAUDE_PROXY_PORT), GIT_SSH_COMMAND: `ssh -o ProxyCommand='socat - PROXY:localhost:%h:%p,proxyport=${CLAUDE_PROXY_PORT}'` }
    const set = Object.entries({ ...variables, ...env }).flatMap(([name, value]) => ['--setenv', name, value])
    return await run('bash', ['-c', 'exec bwrap "$@"', 'cli', ...options, ...set, '--', 'bash', '-c', inside, 'claude', command], { PATH: `${join(folder, 'bin')}:${process.env.PATH}` }, cwd)
  } finally {
    outside.kill()
  }
}

const KINDS: [string, typeof ours][] = [['a sandbox of ours', ours], ...(has('socat') ? [['the sandbox of the Claude CLI', claudes] as [string, typeof ours]] : [])]

inSandbox('a command', () => {
  for (const [name, command] of KINDS) {
    describe(`in ${name}`, () => {
      test('reaches a web address by its name, and trusts the certificate of the relay for it', async () => {
        const got = await command('curl -sS --max-time 20 https://packages.acme.internal/npm/left-pad')
        expect(got).toEqual({ code: 0, out: 'GET packages.acme.internal/npm/left-pad 0\n', err: '' })
        expect(asked).toEqual([{ host: 'packages.acme.internal', port: 443, person: OLIVIA }])
      })

      test('sends a large body to an address without encryption, and a site cannot speak through our header', async () => {
        const got = await command('head -c 9000000 /dev/zero | curl -sS --max-time 30 --data-binary @- http://old.acme.internal/up')
        expect(got).toEqual({ code: 0, out: 'POST old.acme.internal/up 9000000\n', err: '' })
      })

      test.if(has('python3'))('talks to a system that knows no proxy by its name, both ways, and to its second name', async () => {
        const script = `
import socket
for name in ('queue.acme.internal', 'queue2.acme.internal'):
    s = socket.create_connection((name, 5672), 10)
    s.sendall(b'hello ' + name.encode()); s.shutdown(socket.SHUT_WR)
    got = b''
    while True:
        part = s.recv(4096)
        if not part: break
        got += part
    print(got.decode())
`
        ports['queue2.acme.internal:5672'] = ports['queue.acme.internal:5672']!
        const got = await command(`python3 -c "${script.replaceAll('"', '\\"')}"`)
        expect(got).toEqual({ code: 0, out: 'hello queue.acme.internal\nhello queue2.acme.internal\n', err: '' })
      })

      test('hears in one sentence that a name is not open, and whom to ask', async () => {
        const got = await command('curl -sS --max-time 20 https://wiki.acme.internal/')
        // curl says "could not connect" since a newer version, and "nothing came" before (Ubuntu 26.04 and 24.04)
        expect([7, 56]).toContain(got.code ?? 0)
        expect(got.err.split('\n')[0]).toBe(CLOSED)
        expect(got.err).toContain('403')
        const plain = await command('curl -sS --max-time 20 http://wiki.acme.internal:443/')
        expect(plain.out).toBe(`${CLOSED}\n`)
      })

      test('hears that the relay is away, with the letters of a name as they are', async () => {
        const got = await command('(timeout 20 bash -c "exec 3<>/dev/tcp/away.acme.internal/6379; cat <&3"); echo "ended $?"')
        expect(got.err).toBe(`${AWAY}\n`)
        expect(got.out).toBe('ended 0\n')
      })

      test.if(has('psql'))('hears it as the words of the server when it asked for a database', async () => {
        const started = Date.now()
        const got = await command('PGCONNECT_TIMEOUT=20 psql "postgres://app:none@away.acme.internal/orders" -c "select 1"')
        expect(got.code).toBe(2)
        expect(got.err).toContain(`FATAL:  ${AWAY}`)
        // one that asks for encryption and gets none does not listen to more
        const strict = await command('PGSSLMODE=require psql "postgres://app:none@away.acme.internal/orders" -c "select 1"')
        expect(strict.err).toContain(AWAY)
        expect(Date.now() - started).toBeLessThan(10_000)
      })

      test('is refused what nobody offers, as before, and on another port hears the right one', async () => {
        const got = await command('curl -sS --max-time 20 http://nobody.acme.internal/; curl -sS --max-time 20 http://packages.acme.internal:8080/')
        expect(got.out).toBe('Blocked by the Nexgile sandbox network policy: this host is not on the allow-list.\npackages.acme.internal is offered on port 443 of the company\'s network, not on port 8080.\n')
        expect(asked).toEqual([])
      })

      test('sees nothing of the way there: neither the door, nor the list', async () => {
        const got = await command(`ls -A ${folder} ${folder}/shared; cat ${folder}/list.json; touch ${folder}/shared/x; echo x >> /etc/hosts; env | grep -c NEXGILE_SANDBOX_SYSTEMS`)
        expect(got.out.split('\n').filter((l) => l && !l.includes(':'))).toEqual(expect.arrayContaining(['shared', 'bridge.json', 'hosts', 'relays.pem']))
        expect(got.out).not.toContain('door.sock')
        expect(got.out.trim().endsWith('\n0')).toBe(true)
        expect(got.err).toContain('list.json: No such file or directory')
        expect(got.err.match(/Read-only file system/g)).toHaveLength(2)
      })

      test('keeps the variables that it has, and gets the others', async () => {
        const show = 'echo "$NODE_EXTRA_CA_CERTS|$SSL_CERT_FILE|$REQUESTS_CA_BUNDLE"; echo "$JAVA_TOOL_OPTIONS" | grep -o "trustStore=[^ ]*"; grep -c ^127.77. /etc/hosts'
        const got = await command(show, undefined, { REQUESTS_CA_BUNDLE: '/own.pem' })
        const shared = join(folder, 'shared')
        expect(got.out).toBe(`${shared}/relays.pem|${shared}/ca-bundle.crt|/own.pem\ntrustStore=${shared}/authorities.jks\n3\n`)
        const node = async (value: string) => (await command('echo "$NODE_EXTRA_CA_CERTS"', undefined, { NODE_EXTRA_CA_CERTS: value })).out.trim()
        // each provider gives the runner a file of its own there, and a command has it from the runner: npm would not know the relay
        expect([await node('/run/platform-ca.crt'), await node('/own.pem')]).toEqual([`${shared}/relays.pem`, '/own.pem'])
      })

      test.if(has('node'))('Node.js and Python find the certificate too', async () => {
        const got = await command(`node -e "
          const tls = require('node:tls'), http = require('node:http')
          const url = new URL(process.env.HTTPS_PROXY)
          http.request({ host: url.hostname, port: url.port, method: 'CONNECT', path: 'packages.acme.internal:443' }).on('connect', (_res, socket) => {
            const s = tls.connect({ socket, servername: 'packages.acme.internal' }, () => { console.log('node', s.authorized); s.destroy() }).on('error', (e) => console.log(e.message))
          }).end()"
          python3 -c "import urllib.request as u; print('python', u.urlopen('https://packages.acme.internal/x', timeout=20).status)"`)
        expect(got.out.split('\n').sort()).toEqual(['', 'node true', 'python 200'])
      })
    })
  }

  test.if(has('java'))('Java finds the certificate in the store that is written for it', async () => {
    mkdirSync(join(work, 'code'), { recursive: true })
    writeFileSync(join(work, 'code', 'Get.java'), 'import java.net.*; public class Get { public static void main(String[] a) throws Exception { var c = (HttpURLConnection) new URL(a[0]).openConnection(); System.out.println("java " + c.getResponseCode()); } }')
    const got = await ours('java Get.java https://packages.acme.internal/x')
    expect(got.out).toBe('java 200\n')
  }, 60_000)

  test('a certificate of the relay is good for no other name', async () => {
    ports['github.example:443'] = ports['packages.acme.internal:443']!
    list = { ...LIST, version: 'stolen', open: [...LIST.open, { hosts: ['github.example'], port: 443, kind: 'https' }] }
    await systems.onHeartbeat('stolen')
    const got = await ours('curl -sS --max-time 20 https://github.example/')
    expect(got.code).toBe(60)
    list = LIST
    await systems.onHeartbeat('one')
  })

  test('the name of the command is that of its session: another one is nobody', async () => {
    await ours('curl -sS --max-time 20 https://packages.acme.internal/', sandboxOf('chat-2'))
    expect(asked).toEqual([{ host: 'packages.acme.internal', port: 443, person: null }])
  })

  test('Docker gets the way alone: its containers reach a system in nobody\'s name, and no file of ours lies in its sandbox (MCH-5)', async () => {
    const engine = new SessionSandbox({
      sessionId: 'containers', homeDir: join(work, 'home'), configDir: join(work, 'config'),
      loadSettings: () => normalizeSandboxSettings({ enabled: true, network: 'limited', allowedDomains: [] }),
      systems: new SandboxSystems(folder, '', false), extraHiddenPaths: () => [folder],
    })
    sandboxes.push(engine)
    const got = await ours('curl -sS --max-time 20 http://old.acme.internal/stock; curl -sS --max-time 20 http://wiki.acme.internal:443/; grep -c acme /etc/hosts; ls "$NEXGILE_SANDBOX_SYSTEMS_BRIDGE"', engine)
    expect(got.out).toContain('GET old.acme.internal/stock 0')
    expect(got.out).toContain(CLOSED)
    expect(got.out.trimEnd().split('\n').at(-1)).toBe('0')
    expect(asked.map(({ person }) => person)).toEqual([null, null])
  })

  test('a closed name that the allow list has goes the ordinary way', async () => {
    const seen: string[] = []
    const web = net.createServer((socket) => (seen.push('asked'), socket.end('HTTP/1.1 200 OK\r\nContent-Length: 6\r\n\r\npublic')))
    await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve))
    const port = (web.address() as net.AddressInfo).port
    list = { ...LIST, version: 'public', closed: [{ hosts: ['localhost'], port, kind: 'http' }] }
    await systems.onHeartbeat('public')
    const got = await ours(`curl -sS --noproxy "" --max-time 20 http://localhost:${port}/`, sandboxOf('chat-1', ['localhost']))
    expect([got.out, seen]).toEqual(['public', ['asked']])
    web.close()
    list = LIST
    await systems.onHeartbeat('one')
  })

  test('a terminal that is open follows what is opened and closed', async () => {
    list = { ...LIST, version: 'two', open: LIST.open.filter((s) => !s.hosts.includes('queue.acme.internal')) }
    await systems.onHeartbeat('two')
    const cwd = join(work, 'code')
    mkdirSync(cwd, { recursive: true })
    const wrapped = await sandboxOf().wrapSpawn('bash', ['-c', 'while read -r line; do (exec 3<>/dev/tcp/queue.acme.internal/5672 && echo hi >&3 && read -r got <&3 && echo "got $got") 2>/dev/null || echo none; done'], cwd)
    const shell = spawn(wrapped.file, wrapped.args, { cwd, env: { ...process.env, ...wrapped.env }, stdio: ['pipe', 'pipe', 'inherit'] })
    const lines: string[] = []
    shell.stdout.on('data', (d) => lines.push(...String(d).trim().split('\n')))
    const say = async () => {
      const before = lines.length
      shell.stdin.write('try\n')
      while (lines.length === before) await Bun.sleep(10)
      return lines.at(-1)
    }
    const until = async (wanted: string) => {
      for (const end = Date.now() + 15_000; Date.now() < end; await Bun.sleep(100)) if ((await say()) === wanted) return true
      return false
    }
    expect(await say()).toBe('none')
    list = LIST
    await systems.onHeartbeat('one')
    expect(await until('got hi')).toBe(true)
    list = { ...LIST, version: 'two', open: [] }
    await systems.onHeartbeat('two')
    expect(await until('none')).toBe(true)
    shell.stdin.end()
    list = LIST
    await systems.onHeartbeat('one')
  }, 40_000)
})

describe('the list', () => {
  test('is fetched when its version is another one, and not again', async () => {
    const before = calls
    await systems.onHeartbeat('one')
    expect(calls).toBe(before)
    const text = readFileSync(join(folder, 'shared', 'hosts'), 'utf8')
    expect(text).toContain('# secret-db.acme.internal:5432 is not open for this workspace. Ask Adam Admin, who can open it under Settings, Network access.')
    expect(text).not.toContain('\nwiki')
  })

  test('is known once the first answer was looked at, whatever it said, and a build does not wait for ever', async () => {
    const fresh = () => new InnerSystems({ folder: join(work, `known-${Math.random()}`), runtime: process.execPath, token: () => 'nrs_test', personOf: () => null, api: { baseUrl: 'http://platform.test', call: (async () => LIST) as never } })
    const [told, none, never] = [fresh(), fresh(), fresh()]
    let isKnown = false
    const waiting = told.known().then(() => (isKnown = true))
    await Bun.sleep(20)
    expect(isKnown).toBe(false)
    await told.onHeartbeat('one')
    await waiting
    expect(existsSync(told.certificates)).toBe(true)
    await none.onHeartbeat(undefined)
    await none.known()
    await never.known(20)
    for (const one of [told, none, never]) await one.stop()
  })

  test('without systems every sandbox is as it was, in both kinds', async () => {
    await systems.onHeartbeat(undefined)
    expect(new SandboxSystems(folder, 'x').forSandbox()).toBeNull()
    if (canSandbox) {
      const script = 'grep -c packages.acme /etc/hosts; env | grep -cE "SSL_CERT_FILE|trustStore"; curl -s http://packages.acme.internal/'
      for (const [, command] of KINDS) expect((await command(script)).out).toBe('0\n0\nBlocked by the Nexgile sandbox network policy: this host is not on the allow-list.\n')
    }
    list = LIST
    await systems.onHeartbeat('one')
  })

  test('that cannot be fetched is tried again at the next heartbeat; the old one holds until then', async () => {
    const before = calls
    isDown = true
    await systems.onHeartbeat('three')
    await systems.onHeartbeat('three')
    expect(calls).toBe(before + 2)
    expect(existsSync(join(folder, 'list.json'))).toBe(true)
    isDown = false
    list = { ...LIST, version: 'three' }
    await systems.onHeartbeat('three')
    await systems.onHeartbeat('three')
    expect(calls).toBe(before + 3)
    list = LIST
    await systems.onHeartbeat('one')
  })
})
