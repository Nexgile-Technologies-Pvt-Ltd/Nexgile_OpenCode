/**
 * A certificate that has run out already. `openssl x509 -days -1` made one until openssl 3.5, which says "end date before start date"
 * and makes none; `openssl ca` takes both days as they are, in every version.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Paths of files. `asked`: what `openssl req` wrote. `ca`: who signs it; without one it signs itself. `more`: extensions, a line each. */
export interface EndedCertificate { asked: string; key: string; out: string; ca?: { certificate: string; key: string }; more?: string }

export function endedCertificate({ asked, key, out, ca, more }: EndedCertificate): void {
  const folder = mkdtempSync(join(tmpdir(), 'nexgile-ended-'))
  try {
    // openssl takes a "\" in its settings for the begin of another sign
    const own = folder.replaceAll('\\', '/')
    const at = (name: string) => `${own}/${name}`
    writeFileSync(at('index'), '')
    writeFileSync(at('settings'), [
      '[ca]', 'default_ca = own', '[own]', `database = ${at('index')}`, `new_certs_dir = ${own}`, 'rand_serial = yes', 'default_md = sha256', 'policy = any', 'unique_subject = no',
      '[any]', 'commonName = supplied', '[more]', more ?? 'basicConstraints = CA:FALSE', '',
    ].join('\n'))
    const signer = ca ? ['-cert', ca.certificate, '-keyfile', ca.key] : ['-selfsign', '-keyfile', key]
    execFileSync('openssl', ['ca', '-batch', '-notext', '-config', at('settings'), '-extensions', 'more', '-startdate', '20200101000000Z', '-enddate', '20200131000000Z', ...signer, '-in', asked, '-out', out], { stdio: 'pipe' })
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
