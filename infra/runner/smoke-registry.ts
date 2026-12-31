/**
 * A company's own registry for `docker-smoke.ts`: HTTPS with a certificate that only the company's authority vouches for, a
 * sign-in, and one image with one file. The runner knows the authority from `NODE_EXTRA_CA_CERTS`, as on a customer's machine.
 */
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

export const REGISTRY = 'registry.company.test'

export async function startCompanyRegistry() {
  const work = mkdtempSync(join(tmpdir(), 'company-registry-'))
  const at = (name: string) => join(work, name)
  const openssl = (...args: string[]) => execFileSync('openssl', args, { cwd: work, stdio: 'pipe' })
  const key = ['-newkey', 'rsa:2048', '-nodes', '-sha256']
  openssl('req', '-x509', ...key, '-days', '2', '-keyout', 'ca.key', '-out', 'ca.pem', '-subj', '/CN=Company test authority')
  openssl('req', ...key, '-keyout', 'server.key', '-out', 'server.csr', '-subj', `/CN=${REGISTRY}`)
  writeFileSync(at('names'), `subjectAltName=DNS:${REGISTRY}\n`)
  openssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-sha256', '-extfile', 'names', '-out', 'server.pem')

  mkdirSync(at('files'))
  writeFileSync(at('files/from-the-company'), 'hello\n', { mode: 0o644 })
  execFileSync('tar', ['-czf', 'layer.tgz', '--owner=0', '--group=0', '-C', 'files', 'from-the-company'], { cwd: work })
  const digest = (data: Buffer) => `sha256:${createHash('sha256').update(data).digest('hex')}`
  const kind = (name: string) => `application/vnd.oci.image.${name}`
  const layer = readFileSync(at('layer.tgz'))
  const config = Buffer.from(JSON.stringify({ architecture: process.arch === 'arm64' ? 'arm64' : 'amd64', os: 'linux', config: {}, rootfs: { type: 'layers', diff_ids: [digest(gunzipSync(layer))] } }))
  const manifest = Buffer.from(JSON.stringify({
    schemaVersion: 2, mediaType: kind('manifest.v1+json'),
    config: { mediaType: kind('config.v1+json'), digest: digest(config), size: config.length },
    layers: [{ mediaType: kind('layer.v1.tar+gzip'), digest: digest(layer), size: layer.length }],
  }))
  const parts = new Map([['manifests/1', manifest], [`manifests/${digest(manifest)}`, manifest], [`blobs/${digest(config)}`, config], [`blobs/${digest(layer)}`, layer]])

  const [user, password] = ['reader', randomBytes(12).toString('hex')]
  const signedIn = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
  const server = createServer({ key: readFileSync(at('server.key')), cert: readFileSync(at('server.pem')) }, (req, res) => {
    if (req.headers.authorization !== signedIn) {
      res.writeHead(401, { 'www-authenticate': 'Basic realm="company"' }).end()
      return
    }
    const path = new URL(req.url ?? '/', 'https://registry').pathname
    if (path === '/v2/') {
      res.writeHead(200).end()
      return
    }
    const name = path.replace('/v2/team/base/', '')
    const part = parts.get(name)
    if (!part) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': name.startsWith('manifests/') ? kind('manifest.v1+json') : 'application/octet-stream', 'content-length': part.length, 'docker-content-digest': digest(part) })
    res.end(req.method === 'HEAD' ? undefined : part)
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  return {
    port: (server.address() as AddressInfo).port,
    image: `${REGISTRY}/team/base:1`,
    user, password,
    /** The company's authority, a file. */
    authority: at('ca.pem'),
    close(): void {
      server.closeAllConnections()
      server.close()
      rmSync(work, { recursive: true, force: true })
    },
  }
}
