/**
 * The network of a company: a proxy that asks for a login and opens TLS with a certificate of the company's own authority. It answers for
 * every host itself, so no request leaves the machine, whatever address a client takes.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const openssl = Bun.which('openssl')
export const hasOpenssl = openssl !== null

export interface Company {
  /** `ca.pem` in it is the certificate of the authority. */
  dir: string
  /** For a server behind the proxy. */
  server: { key: string; cert: string }
  /** `http://127.0.0.1:<port>`, without the login. */
  address: string
  /** What the proxy was asked to connect to, and whether the login was right. */
  asked: Array<{ host: string; allowed: boolean }>
  /** The port of the server on this machine that answers for every host. */
  leadTo(port: number): void
  close(): void
}

/** `names`: the hosts that the certificate is for. `login`: "name:password". `offers`: the ways to sign in at the proxy. Null on a machine without openssl. */
export async function openCompany({ names, login, offers = ['Basic realm="made-up"'] }: { names: readonly string[]; login: string; offers?: readonly string[] }): Promise<Company | null> {
  if (!openssl) return null
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-network-'))
  const server = certificates(openssl, dir, names)
  const asked: Company['asked'] = []
  let behind = 0
  const proxy = http.createServer((_request, response) => response.writeHead(400).end())
  proxy.on('connect', (request, socket) => {
    socket.on('error', () => {})
    const allowed = request.headers['proxy-authorization'] === `Basic ${Buffer.from(login).toString('base64')}`
    asked.push({ host: request.url ?? '', allowed })
    if (!allowed) return void socket.end(`HTTP/1.1 407 Proxy Authentication Required\r\n${offers.map((way) => `Proxy-Authenticate: ${way}\r\n`).join('')}Content-Length: 0\r\n\r\n`)
    const onwards = net.connect(behind, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection established\r\n\r\n')
      socket.pipe(onwards).pipe(socket)
    })
    onwards.on('error', () => socket.destroy())
    socket.on('close', () => onwards.destroy())
  })
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
  return {
    dir,
    server,
    address: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
    asked,
    leadTo: (port) => { behind = port },
    close() {
      proxy.closeAllConnections()
      proxy.close()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

function certificates(command: string, dir: string, names: readonly string[]): Company['server'] {
  const run = (...args: string[]) => {
    const result = Bun.spawnSync([command, ...args], { cwd: dir, stdout: 'ignore', stderr: 'pipe' })
    if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  }
  // The configuration of this test alone, so that every openssl makes the same certificates
  writeFileSync(
    join(dir, 'test.cnf'),
    '[req]\ndistinguished_name = dn\n[dn]\n[authority]\nbasicConstraints = critical,CA:TRUE\nkeyUsage = critical,keyCertSign,cRLSign\nsubjectKeyIdentifier = hash\n' +
      `[server]\nsubjectAltName = ${names.map((name) => `DNS:${name}`).join(',')},IP:127.0.0.1\nbasicConstraints = CA:FALSE\nextendedKeyUsage = serverAuth\nauthorityKeyIdentifier = keyid\n`,
  )
  run('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'ca.key')
  run('req', '-config', 'test.cnf', '-x509', '-new', '-sha256', '-key', 'ca.key', '-subj', '/CN=Made-up company authority', '-days', '2', '-extensions', 'authority', '-out', 'ca.pem')
  run('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'server.key')
  run('req', '-config', 'test.cnf', '-new', '-sha256', '-key', 'server.key', '-subj', `/CN=${names[0]}`, '-out', 'server.csr')
  run('x509', '-req', '-sha256', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'test.cnf', '-extensions', 'server', '-out', 'server.pem')
  return { key: readFileSync(join(dir, 'server.key'), 'utf8'), cert: readFileSync(join(dir, 'server.pem'), 'utf8') }
}
