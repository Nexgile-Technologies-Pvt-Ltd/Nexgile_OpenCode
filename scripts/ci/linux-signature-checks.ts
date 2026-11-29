/**
 * Tamper and wrong-key checks for the Linux release signatures (DSK-03 step 3,
 * the `signatures` job of .github/workflows/linux-packages.yml).
 *
 *   bun scripts/ci/linux-signature-checks.ts <folder with Nexgile-Code-<arch>.rpm and the other packages>
 *
 * Makes two throwaway keys in private GnuPG homes (never the release key, and
 * never the machine's own keyrings) and checks that what users run catches a
 * bad file:
 *   (a) an .rpm signed with key 1, then one byte changed near its end: rpm -K NOT OK
 *   (b) an .rpm signed with key 2, checked with only key 1 imported: NOKEY / NOT OK
 *   (c) SHA256SUMS signed with key 1, then one line changed: gpg --verify BAD signature
 *   (d) sha256sum -c SHA256SUMS passes on the real files and fails after one changes
 * plus the control cases (the untouched .rpm verifies, the untouched SHA256SUMS
 * verifies), so a check cannot pass because nothing works at all.
 *
 * Prints one line per check and exits 1 if any check did not behave as expected.
 * Needs gpg, rpm (rpmsign, rpmkeys) and sha256sum.
 */

import { spawnSync } from 'child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import { checkRpmSignature, detachedSignature, exportPublicKey, openGpgSession, signLinuxPackages } from '../release/linux-signing'

export interface CheckResult {
  name: string
  ok: boolean
  detail: string
}

interface Output { status: number | null; output: string }

function exec(cmd: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; input?: string } = {}): Output {
  const result = spawnSync(cmd, args, { encoding: 'utf-8', ...options })
  if (result.error) return { status: null, output: String(result.error) }
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

/** An ASCII-armored secret key without a passphrase, made in a home that is removed afterwards. */
export function makeThrowawayKey(name: string): string {
  const home = mkdtempSync(join(tmpdir(), 'nexgile-throwaway-gpg-'))
  try {
    const env = { ...process.env, GNUPGHOME: home }
    const made = exec('gpg', ['--batch', '--passphrase', '', '--quick-gen-key', `${name} <${name.toLowerCase().replace(/\W+/g, '-')}@example.invalid>`, 'rsa3072', 'sign', '1d'], { env })
    if (made.status !== 0) throw new Error(`gpg --quick-gen-key failed:\n${made.output.trim()}`)
    const exported = exec('gpg', ['--batch', '--armor', '--export-secret-keys'], { env })
    if (exported.status !== 0 || !exported.output.includes('BEGIN PGP PRIVATE KEY BLOCK')) throw new Error(`gpg --export-secret-keys failed:\n${exported.output.trim()}`)
    return exported.output.slice(exported.output.indexOf('-----BEGIN'))
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

/** Flip the lowest bit of the byte `fromEnd` bytes before the end of a copy of `file`. */
export function changeOneByte(file: string, copy: string, fromEnd = 100): void {
  const bytes = readFileSync(file)
  const at = Math.max(0, bytes.length - fromEnd)
  bytes[at] = bytes[at]! ^ 1
  writeFileSync(copy, bytes)
}

/**
 * `rpm -K` (rpmkeys --checksig) of `rpm` in a throwaway rpm database holding only
 * `publicKey`: its one-line verdict (what users see, e.g. "digests SIGNATURES NOT
 * OK") followed by the verbose listing.
 */
function checksig(rpm: string, publicKey: string): Output {
  const db = mkdtempSync(join(tmpdir(), 'nexgile-rpmdb-'))
  try {
    writeFileSync(join(db, 'key.asc'), publicKey)
    const imported = exec('rpmkeys', ['--dbpath', db, '--import', join(db, 'key.asc')])
    if (imported.status !== 0) return imported
    const verdict = exec('rpmkeys', ['--dbpath', db, '--checksig', rpm])
    const verbose = exec('rpmkeys', ['--dbpath', db, '--checksig', '-v', rpm])
    return { status: verdict.status, output: `${verdict.output.trim()}\n${verbose.output.trim()}` }
  } finally {
    rmSync(db, { recursive: true, force: true })
  }
}

export async function runSignatureChecks(dir: string): Promise<CheckResult[]> {
  const results: CheckResult[] = []
  const check = (name: string, ok: boolean, detail: string) => results.push({ name, ok, detail: detail.trim() })
  const rpm = readdirSync(dir).find(name => /^Nexgile-Code-(x64|arm64)\.rpm$/.test(name))
  if (!rpm) throw new Error(`No Nexgile-Code-<arch>.rpm in ${dir}`)
  const arch = /-(x64|arm64)\.rpm$/.exec(rpm)![1]!
  const work = mkdtempSync(join(tmpdir(), 'nexgile-signature-checks-'))
  const key1 = { NEXGILE_LINUX_GPG_PRIVATE_KEY: makeThrowawayKey('Nexgile Signature Check One') }
  const key2 = { NEXGILE_LINUX_GPG_PRIVATE_KEY: makeThrowawayKey('Nexgile Signature Check Two') }
  const session1 = openGpgSession(key1)
  try {
    const publicKey1 = exportPublicKey(session1)
    const signed1 = join(work, 'one')
    const signed2 = join(work, 'two')
    for (const folder of [signed1, signed2]) {
      mkdirSync(folder, { recursive: true })
      copyFileSync(join(dir, rpm), join(folder, rpm))
    }
    await signLinuxPackages(signed1, arch, key1)
    await signLinuxPackages(signed2, arch, key2)

    const control = checkRpmSignature(join(signed1, rpm), publicKey1)
    check('control: the .rpm signed with key 1 verifies with key 1', control.length === 0, control.join('\n') || 'rpm -K: OK')

    const tampered = join(work, `tampered-${rpm}`)
    changeOneByte(join(signed1, rpm), tampered)
    const a = checksig(tampered, publicKey1)
    check('(a) one byte changed in the signed .rpm: rpm -K fails', a.status !== 0 && /NOT OK/.test(a.output), `exit ${a.status}: ${a.output}`)

    const b = checksig(join(signed2, rpm), publicKey1)
    check('(b) .rpm signed with another key, only key 1 imported: rpm -K fails', b.status !== 0 && /NOKEY|NOT OK/.test(b.output), `exit ${b.status}: ${b.output}`)

    // SHA256SUMS over the real packages, signed with key 1
    const packages = readdirSync(dir).filter(name => /\.(AppImage|deb|rpm|pacman)$/.test(name)).sort()
    const sums = join(work, 'sums')
    mkdirSync(sums, { recursive: true })
    for (const name of packages) copyFileSync(join(dir, name), join(sums, name))
    const listing = exec('sha256sum', packages, { cwd: sums })
    writeFileSync(join(sums, 'SHA256SUMS'), listing.output)
    writeFileSync(join(sums, 'SHA256SUMS.asc'), detachedSignature(session1, listing.output))
    const verifyEnv = { ...process.env, GNUPGHOME: mkdtempSync(join(tmpdir(), 'nexgile-verify-gpg-')) }
    try {
      exec('gpg', ['--batch', '--import'], { env: verifyEnv, input: publicKey1 })
      const good = exec('gpg', ['--batch', '--verify', 'SHA256SUMS.asc', 'SHA256SUMS'], { cwd: sums, env: verifyEnv })
      check('control: gpg --verify SHA256SUMS.asc SHA256SUMS passes', good.status === 0 && /Good signature/.test(good.output), `exit ${good.status}: ${good.output}`)
      const lines = listing.output.split('\n')
      lines[0] = lines[0]!.replace(/^([0-9a-f])/, digit => (digit === '0' ? '1' : '0'))
      writeFileSync(join(sums, 'SHA256SUMS'), lines.join('\n'))
      const bad = exec('gpg', ['--batch', '--verify', 'SHA256SUMS.asc', 'SHA256SUMS'], { cwd: sums, env: verifyEnv })
      check('(c) one line of SHA256SUMS changed: gpg --verify says BAD signature', bad.status !== 0 && /BAD signature/.test(bad.output), `exit ${bad.status}: ${bad.output}`)
      writeFileSync(join(sums, 'SHA256SUMS'), listing.output)
    } finally {
      rmSync(verifyEnv.GNUPGHOME!, { recursive: true, force: true })
    }

    const real = exec('sha256sum', ['-c', 'SHA256SUMS'], { cwd: sums })
    check('(d) sha256sum -c SHA256SUMS passes on the real files', real.status === 0, `exit ${real.status}: ${real.output}`)
    const changed = packages.find(name => name.endsWith('.deb')) ?? packages[0]!
    changeOneByte(join(sums, changed), join(sums, changed))
    const after = exec('sha256sum', ['-c', 'SHA256SUMS'], { cwd: sums })
    check(`(d) sha256sum -c SHA256SUMS fails after ${basename(changed)} changed`, after.status !== 0 && /FAILED/.test(after.output), `exit ${after.status}: ${after.output}`)
  } finally {
    session1.close()
    rmSync(work, { recursive: true, force: true })
  }
  return results
}

if (import.meta.main) {
  const dir = process.argv[2]
  if (!dir) {
    console.error('Usage: bun scripts/ci/linux-signature-checks.ts <release folder>')
    process.exit(2)
  }
  const results = await runSignatureChecks(dir)
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}\n    ${r.detail.split('\n').join('\n    ')}`)
  process.exit(results.every(r => r.ok) ? 0 : 1)
}
