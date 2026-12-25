/** The network of a company: its own authority for certificates, and a proxy that wants a login, is the only way out and looks into everything. */
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import { join } from 'node:path'

export const hasOpenssl = spawnSync('openssl', ['version']).status === 0
/** The name of what is behind the proxy. No name service knows it. */
export const NAME = 'agents.company.test'

export interface CompanyNetwork {
  /** The certificate of the authority, as a file. */
  ca: string
  /** For every name, what looks into the traffic answers with a certificate of its own: this one. */
  certificate: { key: string; cert: string }
  /** Leads the proxy to this port. */
  to(port: number): void
  /** Names of hosts that somebody asked the proxy for. */
  asked: string[]
  /** The address of the proxy, with the login `ada:hidden-word` when none is given. */
  proxy(login?: string): string
  close(): void
}

const listen = async (server: Server): Promise<number> => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

/** Its files are written into `folder`. */
export async function companyNetwork(folder: string): Promise<CompanyNetwork> {
  const made = (...args: string[]) => {
    const { status, stderr } = spawnSync('openssl', args, { cwd: folder })
    if (status !== 0) throw new Error(String(stderr))
  }
  writeFileSync(join(folder, 'ca.cnf'), '[req]\ndistinguished_name=dn\nx509_extensions=ca\nprompt=no\n[dn]\nCN=Made-up company\n[ca]\nbasicConstraints=critical,CA:true\nkeyUsage=critical,keyCertSign\n')
  writeFileSync(join(folder, 'leaf.cnf'), `subjectAltName=DNS:${NAME}\n`)
  const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes']
  made('req', '-x509', '-config', 'ca.cnf', ...key, '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2')
  made('req', '-config', 'ca.cnf', ...key, '-keyout', 'leaf.key', '-out', 'leaf.csr', '-subj', `/CN=${NAME}`)
  made('x509', '-req', '-in', 'leaf.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-extfile', 'leaf.cnf', '-out', 'leaf.pem', '-days', '2')
  const asked: string[] = []
  let target = 0
  const server = createServer((_, response) => response.writeHead(400).end())
  server.on('connect', (request, socket) => {
    asked.push(request.url!)
    if (request.headers['proxy-authorization'] !== `Basic ${btoa('ada:hidden-word')}`) return void socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')
    const onward = connect(target, '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      onward.pipe(socket).pipe(onward)
    })
    onward.on('error', () => socket.destroy())
    socket.on('error', () => onward.destroy())
  })
  const port = await listen(server)
  return {
    ca: join(folder, 'ca.pem'),
    certificate: { key: readFileSync(join(folder, 'leaf.key'), 'utf8'), cert: readFileSync(join(folder, 'leaf.pem'), 'utf8') },
    to: (next) => (target = next),
    asked,
    proxy: (login = 'ada:hidden-word') => `http://${login}@127.0.0.1:${port}`,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
