/**
 * PLT-15: `WsRpcClient`'s `tlsCa` option. A `wss://` server whose certificate comes from a private authority (a
 * cloud runner behind RUNNER_TLS_CA_FILE) is reached when the client is given that authority, and refused without
 * it or with another one; the check stays on, also after NODE_TLS_REJECT_UNAUTHORIZED=0 was used in the process. The certificates are EC P-256 ones made with openssl for the test
 * (Bun 1.3.10's WebSocket client does not take Ed25519 server certificates); without openssl the test is skipped.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WsRpcClient, type TransportConnectionState } from '../client'
import { WsRpcServer } from '../server'

const openssl = Bun.which('openssl')

function run(dir: string, args: string[]): void {
  const r = Bun.spawnSync([openssl!, ...args], { cwd: dir, stdout: 'ignore', stderr: 'pipe' })
  if (r.exitCode !== 0) throw new Error(`openssl ${args[0]} failed: ${r.stderr.toString().slice(0, 300)}`)
}

/**
 * The test's own openssl configuration: every extension comes from here and SHA-256 is named, so every openssl makes
 * the same certificates. With the system's configuration and `-addext`, the Intel macOS runner's `openssl` (OpenSSL
 * 1.1.1) wrote basicConstraints into the authority twice, its configuration's `v3_ca` one and ours (OpenSSL 3 replaces
 * it), and Bun refuses a certificate with an extension twice (DSK-12, #560).
 */
const OPENSSL_CONFIG = [
  '[req]',
  'distinguished_name = dn',
  '[dn]',
  '[authority]',
  'basicConstraints = critical,CA:TRUE',
  'keyUsage = critical,keyCertSign,cRLSign',
  'subjectKeyIdentifier = hash',
  '[server]',
  'subjectAltName = DNS:localhost,IP:127.0.0.1',
  'basicConstraints = CA:FALSE',
  'extendedKeyUsage = serverAuth',
  'authorityKeyIdentifier = keyid',
  '',
].join('\n')

/** A test authority and a server certificate for 127.0.0.1 signed by it, in `dir`. */
function makeAuthority(dir: string, name: string): { ca: string; cert: string; key: string } {
  const config = join(dir, `${name}.cnf`)
  writeFileSync(config, OPENSSL_CONFIG)
  run(dir, ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', `${name}-ca.key`])
  run(dir, ['req', '-config', config, '-x509', '-new', '-sha256', '-key', `${name}-ca.key`, '-subj', `/CN=${name} test authority`, '-days', '2', '-extensions', 'authority', '-out', `${name}-ca.pem`])
  run(dir, ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', `${name}-srv.key`])
  run(dir, ['req', '-config', config, '-new', '-sha256', '-key', `${name}-srv.key`, '-subj', '/CN=127.0.0.1', '-out', `${name}-srv.csr`])
  run(dir, ['x509', '-req', '-sha256', '-in', `${name}-srv.csr`, '-CA', `${name}-ca.pem`, '-CAkey', `${name}-ca.key`, '-CAcreateserial', '-days', '2', '-extfile', config, '-extensions', 'server', '-out', `${name}-srv.pem`])
  const read = (f: string) => readFileSync(join(dir, f), 'utf8')
  return { ca: read(`${name}-ca.pem`), cert: read(`${name}-srv.pem`), key: read(`${name}-srv.key`) }
}

describe.skipIf(!openssl)('WsRpcClient tlsCa (PLT-15)', () => {
  let dir: string
  let server: WsRpcServer
  let good: { ca: string; cert: string; key: string }
  let other: { ca: string }
  const clients: WsRpcClient[] = []

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wsrpc-tls-'))
    good = makeAuthority(dir, 'good')
    other = makeAuthority(dir, 'other')
    server = new WsRpcServer({ host: '127.0.0.1', port: 0, requireAuth: true, validateToken: async (t) => t === 'tls-test-token', serverId: 'tls-test', tls: { cert: good.cert, key: good.key } })
    server.handle('test:echo', (_ctx, ...args: unknown[]) => args)
    await server.listen()
  })

  afterAll(() => {
    for (const c of clients) c.destroy()
    server?.close()
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  /** Connects and resolves with the first settled state (connected or failed). */
  function settle(options: { tlsCa?: string }): Promise<{ client: WsRpcClient; state: TransportConnectionState }> {
    const client = new WsRpcClient(`wss://127.0.0.1:${server.port}`, { token: 'tls-test-token', mode: 'remote', autoReconnect: false, connectTimeout: 5_000, ...options })
    clients.push(client)
    return new Promise((resolve) => {
      client.onConnectionStateChanged((state) => {
        if (state.status === 'connected' || state.status === 'failed') resolve({ client, state })
      })
      client.connect()
    })
  }

  it('connects with the authority given in tlsCa and answers a call', async () => {
    const { client, state } = await settle({ tlsCa: good.ca })
    expect(state.status).toBe('connected')
    expect(await client.invoke('test:echo', 'over', 'tls')).toEqual(['over', 'tls'])
  })

  it('is refused without tlsCa (the system authorities do not know the test one)', async () => {
    const { state } = await settle({})
    expect(state.status).toBe('failed')
  })

  it('is refused with another authority', async () => {
    const { state } = await settle({ tlsCa: other.ca })
    expect(state.status).toBe('failed')
  })

  it('is refused with the server certificate itself in place of its authority', async () => {
    const { state } = await settle({ tlsCa: good.cert })
    expect(state.status).toBe('failed')
  })

  it('keeps the check after NODE_TLS_REJECT_UNAUTHORIZED=0 was used and unset in the process (Bun keeps it)', async () => {
    // In a process of its own: Bun 1.3.10 then accepts any certificate for the rest of the process, so every later
    // test file's "an unknown authority is refused" would pass or fail with it (platform-api's server.test, DSK-13)
    const child = Bun.spawn([process.execPath, '-e', `
      const { readFileSync } = await import('node:fs')
      const { WsRpcClient } = await import(${JSON.stringify(join(import.meta.dir, '..', 'client.ts'))})
      const read = (f) => readFileSync(${JSON.stringify(dir)} + '/' + f, 'utf8')
      process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
      // Bun reads the variable on a TLS connection; this one turns the process-wide check off.
      const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, tls: { cert: read('good-srv.pem'), key: read('good-srv.key') }, fetch: () => new Response('ok') })
      const probed = await (await fetch('https://127.0.0.1:' + probe.port + '/')).text()
      probe.stop(true)
      delete process.env.NODE_TLS_REJECT_UNAUTHORIZED
      const settle = (options) => new Promise((resolve) => {
        const client = new WsRpcClient(${JSON.stringify(`wss://127.0.0.1:${server.port}`)}, { token: 'tls-test-token', mode: 'remote', autoReconnect: false, connectTimeout: 5000, ...options })
        client.onConnectionStateChanged((state) => {
          if (state.status === 'connected' || state.status === 'failed') { client.destroy(); resolve(state.status) }
        })
        client.connect()
      })
      const statuses = { none: await settle({}), other: await settle({ tlsCa: read('other-ca.pem') }), good: await settle({ tlsCa: read('good-ca.pem') }) }
      console.log(JSON.stringify({ probed, statuses }))
      process.exit(0)
    `], { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    expect({ code, err: code === 0 ? '' : err }).toEqual({ code: 0, err: '' })
    expect(JSON.parse(out.trim().split('\n').at(-1)!)).toEqual({ probed: 'ok', statuses: { none: 'failed', other: 'failed', good: 'connected' } })
  }, 30_000)
})
