// Branch-only diagnostic (DSK-12, #560): what the runner's openssl makes the old way. Not for main.
import { expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('print the old-way certificates of the runner openssl', () => {
  const openssl = Bun.which('openssl')
  const out: string[] = [`which openssl: ${openssl}`]
  if (openssl) {
    const dir = mkdtempSync(join(tmpdir(), 'diag-ossl-'))
    const run = (args: string[]) => {
      const r = Bun.spawnSync([openssl, ...args], { cwd: dir, stdout: 'pipe', stderr: 'pipe' })
      return `${r.exitCode} ${r.stdout.toString()}${r.stderr.toString()}`
    }
    out.push(`version: ${run(['version', '-a'])}`)
    writeFileSync(join(dir, 'ext.cnf'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n')
    run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'ca.key'])
    out.push(`ca: ${run(['req', '-x509', '-new', '-key', 'ca.key', '-subj', '/CN=diag', '-days', '2', '-out', 'ca.pem', '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign'])}`)
    out.push(`ca text: ${run(['x509', '-in', 'ca.pem', '-noout', '-text'])}`)
    run(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', 'srv.key'])
    run(['req', '-new', '-key', 'srv.key', '-subj', '/CN=127.0.0.1', '-out', 'srv.csr'])
    out.push(`srv: ${run(['x509', '-req', '-in', 'srv.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-out', 'srv.pem', '-extfile', 'ext.cnf'])}`)
    out.push(`srv text: ${run(['x509', '-in', 'srv.pem', '-noout', '-text'])}`)
  }
  const { statfsSync } = require('node:fs')
  out.push(`statfs(tmpdir): ${JSON.stringify(statfsSync(tmpdir()), (_k, v) => (typeof v === 'bigint' ? String(v) : v))}`)
  console.log(`[dsk12-diag]\n${out.join('\n')}\n[/dsk12-diag]`)
  expect(true).toBe(true)
})
