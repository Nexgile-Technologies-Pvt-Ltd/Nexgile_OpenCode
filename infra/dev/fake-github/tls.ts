/**
 * The certificate of the fake GitHub's HTTPS listener (OPS-01 step 5), for the `gh` CLI, which
 * talks HTTPS only to a host other than github.com. Made on first start with `openssl req -x509`
 * in `<data>/fake-github/tls/` for `localhost`, `127.0.0.1` and `host.docker.internal`. Without
 * `openssl` the listener stays off.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

export interface TlsFiles { certFile: string; keyFile: string }

export const TLS_NAMES = 'DNS:localhost,IP:127.0.0.1,DNS:host.docker.internal'

export function opensslAvailable(): boolean {
  const r = spawnSync('openssl', ['version'], { encoding: 'utf8' })
  return !r.error && r.status === 0
}

/** The certificate and key, made when missing; null (with the reason) when openssl is not installed or fails. */
export function ensureTlsCert(dir: string): TlsFiles | { error: string } {
  const certFile = join(dir, 'cert.pem')
  const keyFile = join(dir, 'key.pem')
  if (existsSync(certFile) && existsSync(keyFile)) return { certFile, keyFile }
  if (!opensslAvailable()) return { error: 'openssl is not installed' }
  mkdirSync(dir, { recursive: true })
  const r = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '825',
    '-keyout', keyFile, '-out', certFile,
    '-subj', '/CN=localhost/O=Nexgile local stack (development only)',
    '-addext', `subjectAltName=${TLS_NAMES}`,
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,digitalSignature,keyEncipherment,keyCertSign',
    '-addext', 'extendedKeyUsage=serverAuth',
  ], { encoding: 'utf8' })
  if (r.error || r.status !== 0) return { error: `openssl failed: ${(r.stderr || String(r.error ?? '')).trim()}` }
  chmodSync(keyFile, 0o600)
  return { certFile, keyFile }
}
