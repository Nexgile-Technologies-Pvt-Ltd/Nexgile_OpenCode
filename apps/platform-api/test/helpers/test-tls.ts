/**
 * Test certificate authorities made with openssl: each with a server certificate for 127.0.0.1 (an IP SAN, so a
 * client connects to wss://127.0.0.1 and checks the name). Null when openssl is not installed: the caller skips.
 *
 * The test's own configuration, so every openssl makes the same certificates: with the system's and `-addext`, the
 * Intel macOS runner's OpenSSL 1.1.1 wrote basicConstraints twice, which Bun refuses (DSK-12, #560).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface TestAuthority {
  /** The CA certificate, PEM. */
  caPem: string
  /** A server certificate for 127.0.0.1 this CA signed, and its key, PEM. */
  serverCertPem: string
  serverKeyPem: string
}

const CONFIG =
  '[req]\ndistinguished_name = dn\n[dn]\n[authority]\nbasicConstraints = critical,CA:TRUE\nkeyUsage = critical,keyCertSign,cRLSign\nsubjectKeyIdentifier = hash\n' +
  '[server]\nsubjectAltName = IP:127.0.0.1\nbasicConstraints = CA:FALSE\nextendedKeyUsage = serverAuth\nauthorityKeyIdentifier = keyid\n'

/** Makes one authority per name in `dir` (which the caller removes). */
export function makeTestAuthorities(dir: string, names: readonly string[]): Record<string, TestAuthority> | null {
  const openssl = Bun.which('openssl')
  if (!openssl) return null
  const run = (args: string[]) => {
    const r = Bun.spawnSync([openssl, ...args], { cwd: dir, stdout: 'ignore', stderr: 'pipe' })
    if (r.exitCode !== 0) throw new Error(r.stderr.toString())
  }
  writeFileSync(join(dir, 'test.cnf'), CONFIG)
  const out: Record<string, TestAuthority> = {}
  for (const name of names) {
    run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', `${name}-ca.key`])
    run(['req', '-config', 'test.cnf', '-x509', '-new', '-sha256', '-key', `${name}-ca.key`, '-subj', `/CN=${name} test authority`, '-days', '2', '-extensions', 'authority', '-out', `${name}-ca.pem`])
    run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', `${name}-srv.key`])
    run(['req', '-config', 'test.cnf', '-new', '-sha256', '-key', `${name}-srv.key`, '-subj', '/CN=127.0.0.1', '-out', `${name}-srv.csr`])
    run(['x509', '-req', '-sha256', '-in', `${name}-srv.csr`, '-CA', `${name}-ca.pem`, '-CAkey', `${name}-ca.key`, '-CAcreateserial', '-days', '2', '-extfile', 'test.cnf', '-extensions', 'server', '-out', `${name}-srv.pem`])
    out[name] = {
      caPem: readFileSync(join(dir, `${name}-ca.pem`), 'utf8'),
      serverCertPem: readFileSync(join(dir, `${name}-srv.pem`), 'utf8'),
      serverKeyPem: readFileSync(join(dir, `${name}-srv.key`), 'utf8'),
    }
  }
  return out
}
