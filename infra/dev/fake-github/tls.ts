/**
 * The certificate of the fake GitHub's HTTPS listener (OPS-01 step 5), for the `gh` CLI, which
 * talks HTTPS only to a host other than github.com. Made on first start with `openssl req -x509`
 * in `<data>/fake-github/tls/` for `localhost`, `127.0.0.1` and `host.docker.internal`. Without
 * `openssl` the listener stays off.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface TlsFiles { certFile: string; keyFile: string }

export const TLS_NAMES = 'DNS:localhost,IP:127.0.0.1,DNS:host.docker.internal'

export function opensslAvailable(): boolean {
  const r = spawnSync('openssl', ['version'], { encoding: 'utf8' })
  return !r.error && r.status === 0
}

/** The certificate and key for `names`, made when missing; the reason when openssl is not installed or fails. */
export function ensureTlsCert(dir: string, names = TLS_NAMES): TlsFiles | { error: string } {
  const certFile = join(dir, 'cert.pem')
  const keyFile = join(dir, 'key.pem')
  if (existsSync(certFile) && existsSync(keyFile)) return { certFile, keyFile }
  if (!opensslAvailable()) return { error: 'openssl is not installed' }
  mkdirSync(dir, { recursive: true })
  // A configuration of its own, so every openssl makes the same certificate: with the system's and `-addext`, OpenSSL
  // 1.1.1 (the Intel macOS runner's) wrote basicConstraints twice, its configuration's and the one asked for, and Bun,
  // Git and curl refused the certificate (DSK-12, #560; run 48818417211)
  const configFile = join(dir, 'cert.cnf')
  writeFileSync(configFile, [
    '[req]', 'distinguished_name = dn', '[dn]', '[cert]',
    `subjectAltName = ${names}`,
    'basicConstraints = critical,CA:TRUE',
    'keyUsage = critical,digitalSignature,keyEncipherment,keyCertSign',
    'extendedKeyUsage = serverAuth',
    'subjectKeyIdentifier = hash',
    'authorityKeyIdentifier = keyid:always',
    '',
  ].join('\n'))
  const r = spawnSync('openssl', [
    'req', '-config', configFile, '-extensions', 'cert',
    '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '825',
    '-keyout', keyFile, '-out', certFile,
    '-subj', '/CN=localhost/O=Nexgile local stack (development only)',
  ], { encoding: 'utf8' })
  rmSync(configFile, { force: true })
  if (r.error || r.status !== 0) return { error: `openssl failed: ${(r.stderr || String(r.error ?? '')).trim()}` }
  chmodSync(keyFile, 0o600)
  return { certFile, keyFile }
}
