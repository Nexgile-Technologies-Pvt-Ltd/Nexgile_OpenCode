/**
 * DSK-15: tampered copies of a test build B's release folder, which an installed build A must download and refuse
 * (`.github/workflows/linux-packages.yml` job `update-refusals`, docs/release.md "How updates are checked").
 *
 *   bun scripts/ci/update-variants.ts changed-byte <B folder> <out folder> [--formats deb,rpm]
 *       B's installers with one byte changed each, and B's feed rewritten to their new SHA-512 and size: what someone
 *       who can change the release host's files (but holds no update key) can serve. electron-updater accepts the
 *       download; B's signed SHA256SUMS still lists the original files, so the app's check gives `hash-mismatch`.
 *
 *   bun scripts/ci/update-variants.ts copied-list <A folder> <B folder> <out folder> [--formats deb,rpm]
 *       Release A's installers with release A's own signed SHA256SUMS and SHA256SUMS.sig, served as release B (B's
 *       feed, rewritten to A's files): a genuine list copied from another release folder, the replay that would
 *       install an older package under a newer version. Every hash matches; only the signed version does not, so the
 *       app's check gives `signature-invalid`. Signs A's list with NEXGILE_UPDATE_SIGNING_KEY (a throwaway key in CI).
 *
 * Each folder holds the Nexgile-Code-<arch>.<ext> installers and a VERSION file (as the workflow's build job keeps
 * them); B also holds its latest-linux*.yml, SHA256SUMS and SHA256SUMS.sig. The out folder must not exist. `--formats`
 * keeps only those installers (the job tests the .deb). Feeds keep every entry, so a format left out is listed but
 * not served.
 */
import { createHash } from 'crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import { parseFeed, PUBLISHED_EXTENSIONS, stringifyFeed } from '../release/feed'
import { signFolder } from '../release/update-key'
import { UPDATE_SIGNATURE_FILE, UPDATE_SUMS_FILE } from '../../packages/shared/src/version/update-signature'

const INSTALLER_EXTENSIONS = PUBLISHED_EXTENSIONS.filter(ext => ext !== '.blockmap')
const FEED = /^latest-linux(?:-[a-z0-9]+)?\.yml$/

export interface VariantOptions {
  /** Keep only installers with these extensions (without the dot: deb, rpm, pacman, AppImage). Default: all. */
  formats?: string[]
}

function isInstaller(name: string, formats: string[] | undefined): boolean {
  const ext = INSTALLER_EXTENSIONS.find(e => name.endsWith(e))
  if (!ext) return false
  return !formats || formats.includes(ext.slice(1))
}

function installers(dir: string, formats: string[] | undefined): string[] {
  return readdirSync(dir).filter(name => isInstaller(name, formats) && statSync(join(dir, name)).isFile()).sort()
}

function feeds(dir: string): string[] {
  return readdirSync(dir).filter(name => FEED.test(name)).sort()
}

function makeOut(out: string): void {
  if (existsSync(out)) throw new Error(`${out} already exists`)
  mkdirSync(out, { recursive: true })
}

/** Rewrite each feed of `dir` so that every entry whose file is in `dir` names that file's SHA-512 and size. */
function rewriteFeeds(dir: string, version: string): void {
  for (const name of feeds(dir)) {
    const feed = parseFeed(readFileSync(join(dir, name), 'utf-8'), name)
    const facts = (url: string) => {
      const file = join(dir, url)
      if (!existsSync(file)) return null
      const data = readFileSync(file)
      return { sha512: createHash('sha512').update(data).digest('base64'), size: data.length }
    }
    feed.version = version
    feed.files = feed.files.map(entry => ({ ...entry, ...(facts(entry.url) ?? {}) }))
    const top = typeof feed.path === 'string' ? facts(feed.path) : null
    if (top) feed.sha512 = top.sha512
    writeFileSync(join(dir, name), stringifyFeed(feed))
  }
}

function readVersion(dir: string): string {
  const file = join(dir, 'VERSION')
  if (!existsSync(file)) throw new Error(`${dir} has no VERSION file`)
  return readFileSync(file, 'utf-8').trim()
}

/** The byte `changedByte` flips: two bytes before the end, as the e2e tests' corrupted downloads. */
export function changedByteOffset(size: number): number {
  if (size < 2) throw new Error('a file of fewer than 2 bytes cannot be changed by one byte here')
  return size - 2
}

/** B's folder with every kept installer changed by one byte and its feeds rewritten to match. Returns the changed files. */
export function changedByteFolder(b: string, out: string, options: VariantOptions = {}): string[] {
  const version = readVersion(b)
  const changed = installers(b, options.formats)
  if (changed.length === 0) throw new Error(`${b} holds no installer to change`)
  makeOut(out)
  for (const name of [...changed, ...feeds(b), 'VERSION', UPDATE_SUMS_FILE, UPDATE_SIGNATURE_FILE, 'signing-key.asc']) {
    if (existsSync(join(b, name))) copyFileSync(join(b, name), join(out, name))
  }
  if (!existsSync(join(out, UPDATE_SUMS_FILE)) || !existsSync(join(out, UPDATE_SIGNATURE_FILE))) {
    throw new Error(`${b} has no signed ${UPDATE_SUMS_FILE} (sign it with update-key.ts first)`)
  }
  for (const name of changed) {
    const data = readFileSync(join(out, name))
    const at = changedByteOffset(data.length)
    data[at] = data[at]! ^ 0x01
    writeFileSync(join(out, name), data)
  }
  rewriteFeeds(out, version)
  return changed
}

/**
 * Release A's installers, A's own SHA256SUMS signed for A's version, and B's feeds rewritten to A's files, as B's folder.
 * Returns A's version and the key id the list was signed with.
 */
export function copiedListFolder(a: string, b: string, out: string, privatePem: string, options: VariantOptions = {}): { versionA: string; versionB: string; keyId: string } {
  const versionA = readVersion(a)
  const versionB = readVersion(b)
  if (versionA === versionB) throw new Error(`A and B are both ${versionA}: a copied list needs another release`)
  const fromA = installers(a, options.formats)
  if (fromA.length === 0) throw new Error(`${a} holds no installer to serve`)
  if (feeds(b).length === 0) throw new Error(`${b} holds no latest-linux*.yml`)
  makeOut(out)
  for (const name of fromA) copyFileSync(join(a, name), join(out, name))
  for (const name of [...feeds(b), 'signing-key.asc']) {
    if (existsSync(join(b, name))) copyFileSync(join(b, name), join(out, name))
  }
  writeFileSync(join(out, 'VERSION'), `${versionB}\n`)
  rewriteFeeds(out, versionB)
  // What release A's own folder holds: the list of A's installers, signed for A
  const { keyId } = signFolder(out, versionA, privatePem)
  return { versionA, versionB, keyId }
}

const USAGE = [
  'Usage: bun scripts/ci/update-variants.ts changed-byte <B folder> <out folder> [--formats deb,rpm]',
  '       bun scripts/ci/update-variants.ts copied-list <A folder> <B folder> <out folder> [--formats deb,rpm]   (NEXGILE_UPDATE_SIGNING_KEY)',
].join('\n')

export function main(argv: string[], out: (line: string) => void = console.log, env: Record<string, string | undefined> = process.env): number {
  const args = [...argv]
  let formats: string[] | undefined
  const at = args.indexOf('--formats')
  if (at !== -1) {
    const value = args[at + 1]
    if (!value) {
      out(USAGE)
      return 2
    }
    formats = value.split(',').map(f => f.trim()).filter(Boolean)
    args.splice(at, 2)
  }
  const [command, ...rest] = args
  try {
    if (command === 'changed-byte' && rest.length === 2) {
      const changed = changedByteFolder(rest[0]!, rest[1]!, { formats })
      out(`${rest[1]}: ${changed.join(', ')} changed by one byte; the feeds name their new SHA-512 and size; the signed ${UPDATE_SUMS_FILE} is B's`)
      return 0
    }
    if (command === 'copied-list' && rest.length === 3) {
      const pem = env.NEXGILE_UPDATE_SIGNING_KEY
      if (!pem?.trim()) {
        out('NEXGILE_UPDATE_SIGNING_KEY is not set')
        return 1
      }
      const { versionA, versionB, keyId } = copiedListFolder(rest[0]!, rest[1]!, rest[2]!, pem, { formats })
      out(`${rest[2]}: release ${versionA}'s installers and its ${UPDATE_SUMS_FILE} signed for ${versionA} (key ${keyId}), served as ${versionB}`)
      return 0
    }
    out(USAGE)
    return 2
  } catch (error) {
    out(error instanceof Error ? error.message : String(error))
    return 1
  }
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
