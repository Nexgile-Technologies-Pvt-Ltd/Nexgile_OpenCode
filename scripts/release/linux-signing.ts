/**
 * Linux package signing (issue #88).
 *
 * Linux has no OS-level code signing like Authenticode or Developer ID. What the
 * distributions do check is an OpenPGP signature:
 *
 *   .rpm   signed inside the package (rpm --addsign). `rpm -K`, dnf and zypper
 *          verify it once the Nexgile key is imported (rpm --import).
 *   all    SHA256SUMS.asc, a detached signature of the release's SHA256SUMS,
 *          covers the AppImage, .deb and .pacman too (and the macOS/Windows files):
 *          gpg --verify SHA256SUMS.asc SHA256SUMS && sha256sum -c SHA256SUMS
 *
 * The key comes from the environment, never from the repository:
 *
 *   NEXGILE_LINUX_GPG_PRIVATE_KEY   ASCII-armored secret key (gpg --armor --export-secret-keys)
 *   NEXGILE_LINUX_GPG_PASSPHRASE    its passphrase, if it has one
 *
 * Every gpg call runs in a throwaway GNUPGHOME, so the build machine's own
 * keyrings are never touched.
 */

import { spawnSync, type SpawnSyncOptions } from 'child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { Env } from './signing'

export interface GpgSession {
  home: string
  fingerprint: string
  /** gpg arguments that supply the passphrase without a prompt. */
  passphraseArgs: string[]
  /** Path of a file holding the passphrase ('' when there is none). */
  passphraseFile: string
  close(): void
}

function run(cmd: string, args: string[], options: SpawnSyncOptions = {}): string {
  const result = spawnSync(cmd, args, { encoding: 'utf-8', ...options })
  if (result.error) throw new Error(`${cmd} failed: ${result.error.message}`)
  if (result.status !== 0) throw new Error(`${cmd} ${args[0] ?? ''} failed (exit ${result.status}):\n${`${result.stdout ?? ''}${result.stderr ?? ''}`.trim()}`)
  return String(result.stdout ?? '')
}

export function hasLinuxSigningKey(env: Env): boolean {
  return Boolean(env.NEXGILE_LINUX_GPG_PRIVATE_KEY?.trim())
}

/** Fingerprint of the first secret key in `gpg --with-colons --list-secret-keys` output. */
export function parseSecretKeyFingerprint(colons: string): string | null {
  const lines = colons.split('\n')
  const sec = lines.findIndex(line => line.startsWith('sec:'))
  if (sec < 0) return null
  const fpr = lines.slice(sec + 1).find(line => line.startsWith('fpr:'))
  return fpr?.split(':')[9] || null
}

/** Import the signing key into a private, temporary GnuPG home. */
export function openGpgSession(env: Env): GpgSession {
  const key = env.NEXGILE_LINUX_GPG_PRIVATE_KEY?.trim()
  if (!key) throw new Error('NEXGILE_LINUX_GPG_PRIVATE_KEY is not set')
  const home = mkdtempSync(join(tmpdir(), 'nexgile-gpg-'))
  const close = () => rmSync(home, { recursive: true, force: true })
  try {
    const passphrase = env.NEXGILE_LINUX_GPG_PASSPHRASE ?? ''
    const passphraseFile = passphrase ? join(home, 'passphrase') : ''
    if (passphraseFile) writeFileSync(passphraseFile, passphrase, { mode: 0o600 })
    const passphraseArgs = ['--pinentry-mode', 'loopback', ...(passphraseFile ? ['--passphrase-file', passphraseFile] : ['--passphrase', ''])]
    const gpgEnv = { ...process.env, GNUPGHOME: home }
    run('gpg', ['--batch', '--yes', ...passphraseArgs, '--import'], { input: key + '\n', env: gpgEnv })
    const fingerprint = parseSecretKeyFingerprint(run('gpg', ['--batch', '--with-colons', '--list-secret-keys'], { env: gpgEnv }))
    if (!fingerprint) throw new Error('NEXGILE_LINUX_GPG_PRIVATE_KEY does not contain a secret key')
    return { home, fingerprint, passphraseArgs, passphraseFile, close }
  } catch (error) {
    close()
    throw error
  }
}

function gpgEnv(session: GpgSession): NodeJS.ProcessEnv {
  return { ...process.env, GNUPGHOME: session.home }
}

/** ASCII-armored public key of the session's signing key (published next to the releases). */
export function exportPublicKey(session: GpgSession): string {
  return run('gpg', ['--batch', '--armor', '--export', session.fingerprint], { env: gpgEnv(session) })
}

/** Detached, ASCII-armored signature of `content` (for SHA256SUMS.asc). */
export function detachedSignature(session: GpgSession, content: string): string {
  return run('gpg', ['--batch', '--yes', ...session.passphraseArgs, '--local-user', session.fingerprint, '--armor', '--detach-sign', '--output', '-'], {
    input: content,
    env: gpgEnv(session),
  })
}

/** rpm macros that make rpmsign use the session's key without a prompt. */
export function rpmSignMacros(session: GpgSession): string[] {
  const extra = `--pinentry-mode loopback ${session.passphraseFile ? `--passphrase-file ${session.passphraseFile}` : '--passphrase ""'}`
  return [
    '--define', `_gpg_name ${session.fingerprint}`,
    '--define', `_gpg_path ${session.home}`,
    '--define', `_gpg_sign_cmd_extra_args ${extra}`,
  ]
}

/**
 * Sign the .rpm of one Linux build in place. Returns the names of the files that
 * changed (their feed checksums must be recomputed). Does nothing without a key.
 */
export async function signLinuxPackages(releaseDir: string, arch: string, env: Env): Promise<string[]> {
  if (!hasLinuxSigningKey(env)) {
    console.log('  Linux packages are not signed (NEXGILE_LINUX_GPG_PRIVATE_KEY is not set)')
    return []
  }
  const rpm = `Nexgile-Code-${arch}.rpm`
  const rpmPath = join(releaseDir, rpm)
  if (!existsSync(rpmPath)) throw new Error(`${rpmPath} not found`)
  const session = openGpgSession(env)
  try {
    console.log(`  Signing ${rpm} with key ${session.fingerprint}...`)
    // --resign: rpm 6's --addsign adds a signature next to any already there, rpm 4's replaces it (as --resign does in both)
    const signed = spawnSync('rpmsign', ['--resign', '-v', ...rpmSignMacros(session), rpmPath], { encoding: 'utf-8', env: gpgEnv(session), stdio: ['ignore', 'pipe', 'pipe'] })
    const said = `${signed.stdout ?? ''}${signed.stderr ?? ''}`.trim()
    if (signed.error) throw new Error(`rpmsign failed: ${signed.error.message}`)
    if (signed.status !== 0) throw new Error(`rpmsign --resign failed (exit ${signed.status}):\n${said}`)
    const problems = checkRpmSignature(rpmPath, exportPublicKey(session))
    // rpmsign can end with 0 and leave the package as it was (GitHub's Linux runners): say what it said
    if (problems.length) throw new Error([...problems, `rpmsign said: ${said || '(nothing)'}`].join('\n'))
    console.log(`  ${rpm} signed and verified`)
    return [rpm]
  } finally {
    session.close()
  }
}

/**
 * rpmbuild's --define that makes rpm 6 build an RPM v4 package (electron-builder.yml passes it through fpm). rpm 6
 * (Ubuntu 26.04, GitHub's `ubuntu-latest`) builds v6 packages, and signs them only in the OPENPGP tag, which rpm 4
 * does not read: RHEL 9 (rpm 4.16) and openSUSE Leap 16 (4.20) then found the .rpm unsigned, and zypper refused
 * it ("Package header is not signed!", Linux packages run 46677222642). rpm 4 ignores the macro.
 */
export const RPM_V4_FORMAT_DEFINE = '_rpmformat 4'

/** The signature tags rpm 4 reads */
const RPM_V4_SIGNATURE_TAGS = ['RSAHEADER', 'DSAHEADER'] as const

/** The rpm header tags that hold signatures, in the order they are read */
const RPM_SIGNATURE_TAGS = ['RSAHEADER', 'DSAHEADER', 'SIGPGP', 'SIGGPG', 'OPENPGP'] as const

/**
 * The signature tags `rpm --querytags` names. rpm 6 (Ubuntu 26.04, GitHub's `ubuntu-latest` since 2026-11) keeps
 * OpenPGP signatures in OPENPGP and leaves the older tags empty; rpm 4 has no OPENPGP tag and refuses a query
 * format that names one.
 */
export function rpmSignatureTagsFrom(querytags: string): string[] {
  const known = new Set(querytags.split('\n').map(tag => tag.trim()))
  return RPM_SIGNATURE_TAGS.filter(tag => known.has(tag))
}

/**
 * The signatures in `rpm -qp --qf` output, one per line: the key ID of an older tag's `pgpsig` text, else the
 * line itself (an OPENPGP signature is base64). Empty and `(none)` lines are no signature.
 */
export function rpmSignatureKeyIdsFrom(output: string): string[] {
  return output.split('\n').map(part => part.trim()).filter(part => part && part !== '(none)')
    .map(part => /Key ID ([0-9a-f]+)/i.exec(part)?.[1]?.toLowerCase() ?? part)
}

let signatureTags: string[] | null = null

/** Key IDs of the signatures in an rpm (empty when unsigned). */
export function rpmSignatureKeyIds(rpmPath: string): string[] {
  signatureTags ??= rpmSignatureTagsFrom(run('rpm', ['--querytags']))
  // OPENPGP holds one signature per array entry; the older tags hold one each
  const format = signatureTags.map(tag => (tag === 'OPENPGP' ? '[%{OPENPGP}\\n]' : `%{${tag}:pgpsig}\\n`)).join('')
  return rpmSignatureKeyIdsFrom(run('rpm', ['-qp', '--nosignature', '--qf', format, rpmPath]))
}

/** Key IDs of the signatures rpm 4 can see (RSAHEADER, DSAHEADER): empty for an .rpm signed only in OPENPGP. */
export function rpmV4SignatureKeyIds(rpmPath: string): string[] {
  const format = RPM_V4_SIGNATURE_TAGS.map(tag => `%{${tag}:pgpsig}\\n`).join('')
  return rpmSignatureKeyIdsFrom(run('rpm', ['-qp', '--nosignature', '--qf', format, rpmPath]))
}

/**
 * Whether `rpmkeys --checksig -v` failed: a non-zero exit, or one of rpm's failure verdicts as a whole upper-case
 * word. rpm 6 prints the signing key's whole fingerprint in lower-case hex, which can hold "bad" (8d19...bcbadf0da2...
 * in Linux packages run 46691527955), so the verdicts are matched by case and word.
 */
export function rpmChecksigFailed(status: number | null, output: string): boolean {
  return status !== 0 || /\b(NOKEY|BAD|NOT OK|NOTTRUSTED|NOTFOUND)\b/.test(output)
}

/**
 * Problems with an rpm's signature (empty = good): unsigned, or signed where rpm 4 does not look. With a public
 * key, checks the signature verifies against it in a throwaway rpm database.
 */
export function checkRpmSignature(rpmPath: string, publicKey?: string): string[] {
  const keyIds = rpmSignatureKeyIds(rpmPath)
  if (keyIds.length === 0) return [`${rpmPath}: not signed`]
  if (rpmV4SignatureKeyIds(rpmPath).length === 0) {
    return [`${rpmPath}: signed only in rpm 6's OPENPGP tag, which rpm 4 (RHEL 9, openSUSE Leap 16) does not read, so it looks unsigned there: build it as an RPM v4 package (rpmbuild --define '${RPM_V4_FORMAT_DEFINE}')`]
  }
  if (!publicKey) return []
  const db = mkdtempSync(join(tmpdir(), 'nexgile-rpmdb-'))
  try {
    const keyFile = join(db, 'key.asc')
    writeFileSync(keyFile, publicKey)
    run('rpmkeys', ['--dbpath', db, '--import', keyFile])
    const result = spawnSync('rpmkeys', ['--dbpath', db, '--checksig', '-v', rpmPath], { encoding: 'utf-8' })
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
    if (rpmChecksigFailed(result.status, output)) return [`${rpmPath}: signature does not verify:\n${output.trim()}`]
    return []
  } finally {
    rmSync(db, { recursive: true, force: true })
  }
}
