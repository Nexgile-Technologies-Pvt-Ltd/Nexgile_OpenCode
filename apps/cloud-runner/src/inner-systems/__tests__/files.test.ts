/** MCH-12 (#2337): what the runner writes for the sandboxes, the store for Java, and its connection to the platform. */
import { afterEach, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { type AddressInfo, connect, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { RunnerSystems } from '@nexgile/platform-client/internal'
import { systemsFiles, type SystemsBridge } from '@nexgile/shared/sandbox/systems'
import { describeSystemTree, SANDBOX_APART_ENV, systemTreeArgs } from '@nexgile/shared/sandbox/system-tree'
import { Authority } from '../../../../relay/src/systems/authority.ts'
import { localAddresses, SystemsFolder, whoOpens } from '../files.ts'
import { certificatesOf, javaTrustStore } from '../trust-store.ts'
import { openSystemTunnel } from '../tunnel.ts'

const cleanups: (() => unknown)[] = []
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()))
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'nx-files-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const authorityOf = (...names: string[]) => Authority.in(join(temp(), 'relay'), names).certificate

function setUp(extra?: string) {
  const dir = temp()
  const folder = join(dir, 'systems')
  const image = { bundle: join(dir, 'bundle.crt'), hosts: join(dir, 'hosts') }
  writeFileSync(image.bundle, authorityOf('image.example'))
  writeFileSync(image.hosts, '127.0.0.1 localhost\n10.0.0.9 runner-7\n')
  const systems = new SystemsFolder({ folder, image, runtime: '/usr/bin/node', extraCertificates: extra })
  systems.prepare()
  return { systems, folder, image, files: systemsFiles(folder), bridge: () => JSON.parse(readFileSync(systemsFiles(folder).bridge, 'utf8')) as SystemsBridge }
}
const LIST: RunnerSystems = {
  version: '1',
  open: [
    { hosts: ['api.acme.internal'], port: 443, kind: 'https' },
    { hosts: ['db.acme.internal', '10.4.0.7'], port: 5432, kind: 'postgres' },
    { hosts: ['db.acme.internal'], port: 6432, kind: 'postgres' },
  ],
  closed: [{ hosts: ['pay.acme.internal'], port: 5432, kind: 'postgres' }, { hosts: ['wiki.acme.internal'], port: 443, kind: 'https' }],
  authorities: [],
  openers: ['Adam Admin', 'Olivia\nOwner'],
}

describe('the files for the sandboxes', () => {
  test('without systems there is nothing but the wrapper, which is bubblewrap itself, and the bridge for the ports of containers', () => {
    const { systems, files, folder } = setUp()
    systems.write(null)
    systems.write({ ...LIST, open: [], closed: [] })
    expect([readdirSync(folder).sort(), readdirSync(files.shared), existsSync(files.list)]).toEqual([['bin', 'shared'], ['bridge.cjs'], false])
    expect(statSync(folder).mode & 0o777).toBe(process.platform === 'win32' ? 0o666 : 0o700)
  })

  // Bubblewrap is there on Linux alone, and what stands in for it here is a script
  test.skipIf(process.platform === 'win32')('the bwrap of the Claude CLI puts the devices of the workspace\'s graphics card into the new /dev (MCH-10), and for a session that is kept apart it does not', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nx-systems-'))
    const folder = join(dir, 'systems')
    const bwrap = join(dir, 'bwrap')
    writeFileSync(bwrap, '#!/bin/bash\nprintf "%s\\n" "$@"\n', { mode: 0o755 })
    new SystemsFolder({ folder, runtime: '/usr/bin/node', bwrap, card: ['/dev/nvidia0', '/dev/nvidiactl'] }).prepare()
    const cli = ['--new-session', '--ro-bind', '/', '/', '--dev', '/dev', '--unshare-net', '--', 'bash', '-c', 'x --dev /dev']
    const asked = (env: Record<string, string> = {}) => spawnSync(systemsFiles(folder).bwrap, cli, { env: { PATH: process.env.PATH!, ...env }, encoding: 'utf8' }).stdout.trimEnd().split('\n')
    expect(asked()).toEqual([...cli.slice(0, 6), '--dev-bind-try', '/dev/nvidia0', '/dev/nvidia0', '--dev-bind-try', '/dev/nvidiactl', '/dev/nvidiactl', ...cli.slice(6)])
    expect(asked({ [SANDBOX_APART_ENV]: '1' })).toEqual(cli)
    rmSync(dir, { recursive: true, force: true })
  })

  test.skipIf(process.platform === 'win32')('the bwrap of the Claude CLI leaves out --disable-userns where the container\'s profile refuses it, which no command would survive, and only there', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nx-userns-'))
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
    const cli = ['--unshare-user', '--disable-userns', '--unshare-pid', '--ro-bind', '/', '/', '--', '/bin/bash', '-c', 'echo "a  b"', '--disable-userns']
    const passed = (refuses: boolean, env: Record<string, string> = {}) => {
      const folder = join(dir, String(refuses))
      const bwrap = join(dir, `bwrap-${refuses}`)
      const refusal = `for a in "$@"; do [ "$a" = -- ] && break; [ "$a" = --disable-userns ] && { echo 'bwrap: cannot open /proc/sys/user/max_user_namespaces: Permission denied' >&2; exit 1; }; done\n`
      writeFileSync(bwrap, `#!/bin/bash\n${refuses ? refusal : ''}printf "%s\\n" "$@"\n`, { mode: 0o755 })
      new SystemsFolder({ folder, runtime: '/usr/bin/node', bwrap }).prepare()
      return spawnSync(systemsFiles(folder).bwrap, cli, { env: { PATH: process.env.PATH!, ...env }, encoding: 'utf8' }).stdout.trimEnd().split('\n')
    }
    expect(passed(false)).toEqual(cli)
    expect(passed(true)).toEqual(cli.toSpliced(1, 1))
    expect(passed(true, { [SANDBOX_APART_ENV]: '1' })).toEqual(cli.toSpliced(1, 1))
  })

  test.skipIf(process.platform === 'win32')('the bwrap of the Claude CLI puts the workspace\'s own system folders right after the image (MCH-5), and for a session that is kept apart it does not', () => {
    const dir = temp()
    const [folder, system] = [join(dir, 'systems'), join(dir, 'system')]
    mkdirSync(system)
    // Stands in for bubblewrap: it says what it was asked
    const bwrap = join(dir, 'bwrap')
    writeFileSync(bwrap, '#!/bin/bash\nprintf "%s\\n" "$@"\n', { mode: 0o755 })
    new SystemsFolder({ folder, runtime: '/usr/bin/node', bwrap, system }).prepare()
    const cli = ['--new-session', '--ro-bind', '/', '/', '--bind', '/data/workspace', '/data/workspace', '--dev', '/dev', '--', '/bin/bash', '-c', 'echo --ro-bind / /']
    const asked = (env: Record<string, string> = {}) => spawnSync(systemsFiles(folder).bwrap, cli, { env: { PATH: process.env.PATH!, ...env }, encoding: 'utf8' }).stdout.trimEnd().split('\n')
    expect(asked()).toEqual(cli)
    writeFileSync(join(system, 'ready'), '')
    const tree = systemTreeArgs(describeSystemTree(system))
    expect(asked()).toEqual(cli.toSpliced(4, 0, ...tree))
    expect(asked({ [SANDBOX_APART_ENV]: '1' })).toEqual(cli)
    rmSync(join(system, 'ready'))
    expect(asked()).toEqual(cli)
  })

  test('one name has one address for all its ports; web addresses and closed ones have none', () => {
    const { systems, files, bridge } = setUp()
    systems.write(LIST)
    const [first, second, ...more] = bridge().listeners
    expect(more).toEqual([])
    expect([first!.port, second!.port, first!.address === second!.address, first!.host]).toEqual([5432, 6432, true, 'db.acme.internal'])
    expect(readFileSync(files.hosts, 'utf8').split('\n')).toEqual([
      '127.0.0.1 localhost',
      '10.0.0.9 runner-7',
      "# Systems in your company's network. Nexgile's sandbox listens at these addresses and passes each connection on.",
      `${first!.address} db.acme.internal`,
      '# pay.acme.internal:5432 is not open for this workspace. Ask Adam Admin or Olivia Owner, who can open it under Settings, Network access.',
      '',
    ])
    expect(JSON.parse(readFileSync(files.list, 'utf8'))).toEqual({ systems: [...LIST.open, ...LIST.closed].map(({ hosts, port }) => ({ hosts, port })) })
  })

  test('without a certificate of a relay no program is told to trust anything', () => {
    const { systems, files, bridge } = setUp()
    systems.write(LIST)
    expect([bridge().env, bridge().java, existsSync(files.bundle), existsSync(files.java)]).toEqual([{}, '', false, false])
  })

  test('the certificates of the relays come behind those of the image and of the runner, and go again', () => {
    const extra = join(temp(), 'extra.pem')
    const [own, one, two] = [authorityOf('proxy.example'), authorityOf('a.acme.internal'), authorityOf('b.acme.internal')]
    writeFileSync(extra, own.trimEnd())
    const { systems, files, image, bridge } = setUp(extra)
    systems.write({ ...LIST, authorities: [one, two] })
    const inode = statSync(files.bundle).ino
    const of = (path: string) => certificatesOf(readFileSync(path, 'utf8')).length
    expect([of(files.bundle), of(files.authorities)]).toEqual([4, 3])
    expect(readFileSync(files.bundle, 'utf8')).toStartWith(readFileSync(image.bundle, 'utf8').trimEnd())
    expect(bridge().env).toMatchObject({ NODE_EXTRA_CA_CERTS: files.authorities, SSL_CERT_FILE: files.bundle, PIP_CERT: files.bundle })
    expect(bridge().inherited).toEqual({ NODE_EXTRA_CA_CERTS: extra })
    systems.write({ ...LIST, authorities: [two] })
    expect([of(files.bundle), statSync(files.bundle).ino]).toEqual([3, inode])
    systems.write(null)
    // a terminal that is open has these files still: they hold what the image holds
    expect([of(files.bundle), of(files.authorities), bridge().listeners, bridge().env]).toEqual([2, 1, [], {}])
    expect(readFileSync(files.hosts, 'utf8')).toBe('127.0.0.1 localhost\n10.0.0.9 runner-7\n')
  })

  test('a start of the runner takes away what the one before left', () => {
    const { systems, folder, files } = setUp()
    systems.write(LIST)
    systems.prepare()
    expect([readdirSync(folder).sort(), readdirSync(files.shared)]).toEqual([['bin', 'shared'], ['bridge.cjs']])
  })

  test('500 names have 500 addresses, the same in every order', () => {
    const names = Array.from({ length: 500 }, (_, i) => `db-${i}.acme.internal`)
    const got = localAddresses(names)
    expect(new Set(got.values()).size).toBe(500)
    expect([...got.values()].every((a) => /^127\.77\.\d+\.\d+$/.test(a) && !/\.(0|255)$/.test(a))).toBe(true)
    expect(localAddresses([...names].reverse())).toEqual(got)
  })

  test('whom to ask', () => {
    expect([whoOpens(null), whoOpens([]), whoOpens(['A', 'B', 'C'])]).toEqual([
      'You can open it under Settings, Network access.',
      'An Owner or Admin can open it under Settings, Network access.',
      'Ask A, B or C, who can open it under Settings, Network access.',
    ])
  })
})

describe('the store for Java', () => {
  test.if(Bun.which('keytool') !== null)('is read by Java itself, checksum and all', () => {
    const dir = temp()
    const pem = authorityOf('a.acme.internal') + authorityOf('b.acme.internal')
    writeFileSync(join(dir, 'one.jks'), javaTrustStore(certificatesOf(pem + pem)))
    const got = spawnSync('keytool', ['-list', '-keystore', join(dir, 'one.jks'), '-storepass', 'changeit'], { env: { PATH: process.env.PATH } })
    expect([got.status, String(got.stdout).match(/trustedCertEntry/g)?.length]).toEqual([0, 2])
    const broken = readFileSync(join(dir, 'one.jks'))
    broken[broken.length - 30]! ^= 1
    writeFileSync(join(dir, 'broken.jks'), broken)
    expect(spawnSync('keytool', ['-list', '-keystore', join(dir, 'broken.jks'), '-storepass', 'changeit'], { env: { PATH: process.env.PATH } }).status).toBe(1)
  }, 30_000)

  test('text around the certificates and Windows line ends do not matter', () => {
    const pem = authorityOf('a.acme.internal')
    expect(certificatesOf(`# mine\r\n${pem.replaceAll('\n', '\r\n')}junk\n-----BEGIN CERTIFICATE-----\n-----END CERTIFICATE-----`)).toHaveLength(1)
  })
})

describe('the connection to the platform', () => {
  const open = { host: 'db.acme.internal', port: 5432, person: null }
  type Data = { authorization: string | null }
  const serve = (onMessage: (ws: Bun.ServerWebSocket<Data>, text: string) => void, port = 0) => {
    const server = Bun.serve<Data>({
      hostname: '127.0.0.1',
      port,
      fetch: (req, server) => (server.upgrade(req, { data: { authorization: req.headers.get('authorization') } }) ? undefined : new Response('no', { status: 400 })),
      websocket: { message: (ws, message) => onMessage(ws, String(message)) },
    })
    cleanups.push(() => server.stop(true))
    return server
  }

  test('says who it is and what it wants, and hears why not', async () => {
    const heard: unknown[] = []
    const server = serve((ws, text) => {
      heard.push(ws.data.authorization, JSON.parse(text))
      ws.send(JSON.stringify({ t: 'failed', code: 'not_open', note: 'Ask Adam.' }))
    })
    const got = await openSystemTunnel({ baseUrl: `http://127.0.0.1:${server.port}/`, token: () => 'nrs_1' }, open).catch((e) => e)
    expect([got.code, got.note]).toEqual(['not_open', 'Ask Adam.'])
    expect(heard).toEqual(['Bearer nrs_1', { t: 'open', ...open }])
  })

  test('a platform that is not reached is tried again, with the token of that moment', async () => {
    const spare = serve(() => undefined)
    const port = spare.port!
    await spare.stop(true)
    let tokens = 0
    const tunnel = openSystemTunnel({ baseUrl: `http://127.0.0.1:${port}`, token: () => `nrs_${++tokens}`, retryMs: [50, 200, 400] }, open).catch((e) => e)
    await Bun.sleep(20)
    let last: string | null = null
    serve((ws) => {
      last = ws.data.authorization
      ws.send(JSON.stringify({ t: 'failed', code: 'relay_away' }))
    }, port)
    expect((await tunnel).code).toBe('relay_away')
    expect(tokens).toBeGreaterThan(1)
    expect(last!).toBe(`Bearer nrs_${tokens}`)
  })

  test('one that is never reached, and one that is silent, end', async () => {
    const gone = await openSystemTunnel({ baseUrl: 'http://127.0.0.1:1', token: () => 'x', retryMs: [1, 1] }, open).catch((e) => e)
    expect(gone).toBeInstanceOf(Error)
    const silent = serve(() => undefined)
    const got = await openSystemTunnel({ baseUrl: `http://127.0.0.1:${silent.port}`, token: () => 'x', openMs: 100 }, open).catch((e) => e)
    expect(got.code).toBe('silent')
  })

  test('a runner in its container takes the gateway, its only way out, except to a host that it reaches without', async () => {
    const server = serve((ws) => ws.send(JSON.stringify({ t: 'failed', code: 'not_open' })))
    const asked: string[] = []
    const gateway = createServer((client) =>
      client.once('data', (head) => {
        const line = head.toString().split('\r\n')[0]!
        asked.push(line)
        const way = connect(server.port!, '127.0.0.1', () => {
          client.write('HTTP/1.1 200 OK\r\n\r\n')
          way.pipe(client).pipe(way)
        })
      }),
    ).listen(0, '127.0.0.1')
    cleanups.push(() => gateway.close())
    await once(gateway, 'listening')
    const proxy = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`
    // its environment is what Bun reads when it starts
    const code = async (baseUrl: string, NO_PROXY: string) => {
      const script = `const { openSystemTunnel } = await import(${JSON.stringify(join(import.meta.dirname, '../tunnel.ts'))}); console.log(await openSystemTunnel({ baseUrl: '${baseUrl}', token: () => 'x', retryMs: [] }, { host: 'a', port: 1, person: null }).catch((e) => e.code)); process.exit(0)`
      const runner = Bun.spawn([process.execPath, '-e', script], { env: { PATH: process.env.PATH!, HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NO_PROXY, no_proxy: NO_PROXY }, stderr: 'inherit' })
      return (await new Response(runner.stdout).text()).trim()
    }
    // a name that only the gateway knows
    expect(await code('http://platform.acme.internal:4101', '')).toBe('not_open')
    expect(asked).toEqual(['CONNECT platform.acme.internal:4101 HTTP/1.1'])
    expect(await code(`http://localhost:${server.port}`, 'other.test,localhost')).toBe('not_open')
    expect(asked).toHaveLength(1)
  }, 30_000)
})
