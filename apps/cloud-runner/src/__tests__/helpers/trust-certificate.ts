/**
 * MCH-11: `gh` asks Windows and macOS which certificates to trust, and reads no file for it as on Linux. So the certificate of the made-up GitHub goes among those of
 * the computer: only on one of GitHub's, which is thrown away after the run (`NEXGILE_TEST_THIS_MACHINE=1`, apps/own-machine/scripts/ci.ts).
 */
import { spawnSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { win32 } from 'node:path'

const KEYCHAIN = '/Library/Keychains/System.keychain'

function run(file: string, ...args: string[]): void {
  const { status, stdout, stderr, error } = spawnSync(file, args, { encoding: 'utf8', timeout: 60_000, windowsHide: true })
  if (status !== 0) throw new Error(`${file} ${args[0]} ${args[1]}: ${error?.message ?? `exit ${status}`} ${stdout ?? ''} ${stderr ?? ''}`.slice(0, 1_000))
}

/** Returns how to take it back. */
export function trustCertificate(file: string): () => void {
  if (process.env.NEXGILE_TEST_THIS_MACHINE !== '1') return () => {}
  const print = new X509Certificate(readFileSync(file)).fingerprint.replaceAll(':', '')
  if (process.platform === 'win32') {
    const certutil = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'certutil.exe')
    run(certutil, '-addstore', '-f', 'Root', file)
    return () => run(certutil, '-delstore', 'Root', print)
  }
  if (process.platform === 'darwin') {
    // root may do it for the whole computer without a window that asks somebody. Since macOS 26 nobody may change the rule for that window, and taking the
    // trust back (`-t`, `remove-trusted-cert`) opens it: the certificate alone goes, and what trusts it then trusts nothing
    run('sudo', '-n', 'security', 'add-trusted-cert', '-d', '-r', 'trustRoot', '-k', KEYCHAIN, file)
    return () => run('sudo', '-n', 'security', 'delete-certificate', '-Z', print, KEYCHAIN)
  }
  return () => {}
}
