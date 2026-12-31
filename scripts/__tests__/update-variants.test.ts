/**
 * DSK-15: the tampered release folders of scripts/ci/update-variants.ts, checked with the app's own update check
 * (packages/shared/src/version/update-verify.ts) as an installed build A runs it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHash, generateKeyPairSync } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { verifyDownloadedUpdate } from '../../packages/shared/src/version/update-verify'
import { parseFeed, stringifyFeed } from '../release/feed'
import { signFolder } from '../release/update-key'
import { changedByteFolder, changedByteOffset, copiedListFolder, main } from '../ci/update-variants'
import { updateKeyId, updatePublicKey, verifyUpdateSums } from '../../packages/shared/src/version/update-signature'

const VERSION_A = '0.15.11'
const VERSION_B = '0.15.12-rc.7'
const NAMES = ['Nexgile-Code-x64.AppImage', 'Nexgile-Code-x64.deb', 'Nexgile-Code-x64.rpm', 'Nexgile-Code-x64.pacman']

let root: string
let keysDir: string
let privatePem: string
let otherPem: string

function sha512(data: Buffer): string {
  return createHash('sha512').update(data).digest('base64')
}

/** A build folder as the workflow's build job keeps it: installers, VERSION, and for B its feed and signed list. */
function makeBuild(dir: string, version: string, withFeed: boolean): void {
  mkdirSync(dir, { recursive: true })
  const files = NAMES.map(name => ({ name, data: Buffer.from(`${name} of ${version}\n${'x'.repeat(4096)}`) }))
  for (const { name, data } of files) writeFileSync(join(dir, name), data)
  writeFileSync(join(dir, 'VERSION'), `${version}\n`)
  writeFileSync(join(dir, 'signing-key.asc'), 'public rpm key\n')
  if (!withFeed) return
  const feed = {
    version,
    files: files.map(({ name, data }) => ({ url: name, sha512: sha512(data), size: data.length })),
    path: files[0]!.name,
    sha512: sha512(files[0]!.data),
    releaseDate: '2026-12-10T00:00:00.000Z',
  }
  writeFileSync(join(dir, 'latest-linux.yml'), stringifyFeed(feed))
  signFolder(dir, version, privatePem)
}

/** The app's check of `fileName` from `served` (as releases/<version>/), the download being `downloaded`. */
function check(served: string, version: string, fileName: string, downloaded = join(served, fileName)) {
  const stub = (async (input: string | URL | Request) => {
    const url = String(input)
    const match = /\/releases\/([^/]+)\/(SHA256SUMS(?:\.sig)?)$/.exec(url)
    if (!match || decodeURIComponent(match[1]!) !== version || !existsSync(join(served, match[2]!))) return new Response('not found', { status: 404 })
    return new Response(readFileSync(join(served, match[2]!)))
  }) as typeof fetch
  return verifyDownloadedUpdate({ downloadedFile: downloaded, fileName, version, releasesUrl: 'https://code.nexgile.test/releases', keysDir, fetch: stub })
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'update-variants-'))
  const pair = generateKeyPairSync('ed25519')
  privatePem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  otherPem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  keysDir = join(root, 'keys')
  mkdirSync(keysDir)
  writeFileSync(join(keysDir, `${updateKeyId(pair.publicKey)}.pem`), pair.publicKey.export({ type: 'spki', format: 'pem' }).toString())
  makeBuild(join(root, 'a'), VERSION_A, false)
  makeBuild(join(root, 'b'), VERSION_B, true)
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('the control', () => {
  it('B as built passes the app\'s check for each installer', async () => {
    for (const name of NAMES) expect(await check(join(root, 'b'), VERSION_B, name)).toMatchObject({ ok: true })
  })
})

describe('changed-byte', () => {
  it('changes one byte of each installer, rewrites the feed to match, keeps B\'s signed list: hash-mismatch', async () => {
    const out = join(root, 'changed')
    expect(changedByteFolder(join(root, 'b'), out)).toEqual([...NAMES].sort())
    for (const name of NAMES) {
      const before = readFileSync(join(root, 'b', name))
      const after = readFileSync(join(out, name))
      expect(after.length).toBe(before.length)
      const differing = [...after.keys()].filter(i => after[i] !== before[i])
      expect(differing).toEqual([changedByteOffset(before.length)])
    }
    // electron-updater's own check passes: the feed names the changed files
    const feed = parseFeed(readFileSync(join(out, 'latest-linux.yml'), 'utf-8'), 'latest-linux.yml')
    expect(feed.version).toBe(VERSION_B)
    for (const entry of feed.files) {
      const data = readFileSync(join(out, entry.url))
      expect(entry).toMatchObject({ sha512: sha512(data), size: data.length })
    }
    expect(feed.sha512).toBe(sha512(readFileSync(join(out, feed.path!))))
    // The signed list is B's, byte for byte
    for (const name of ['SHA256SUMS', 'SHA256SUMS.sig', 'VERSION', 'signing-key.asc']) {
      expect(readFileSync(join(out, name)).equals(readFileSync(join(root, 'b', name)))).toBe(true)
    }
    for (const name of NAMES) expect(await check(out, VERSION_B, name)).toMatchObject({ ok: false, reason: 'hash-mismatch' })
  })

  it('--formats keeps only those installers, and the feed keeps every entry', () => {
    const out = join(root, 'changed-deb')
    expect(changedByteFolder(join(root, 'b'), out, { formats: ['deb'] })).toEqual(['Nexgile-Code-x64.deb'])
    expect(readdirSync(out).filter(n => n.startsWith('Nexgile-Code-'))).toEqual(['Nexgile-Code-x64.deb'])
    const feed = parseFeed(readFileSync(join(out, 'latest-linux.yml'), 'utf-8'), 'latest-linux.yml')
    expect(feed.files.map(f => f.url).sort()).toEqual([...NAMES].sort())
    const original = parseFeed(readFileSync(join(root, 'b', 'latest-linux.yml'), 'utf-8'), 'b')
    const rpm = (f: typeof feed) => f.files.find(e => e.url.endsWith('.rpm'))
    expect(rpm(feed)).toEqual(rpm(original))
  })

  it('refuses an out folder that exists, and a B without a signed list', () => {
    expect(() => changedByteFolder(join(root, 'b'), join(root, 'b'))).toThrow('already exists')
    const unsigned = join(root, 'unsigned')
    makeBuild(unsigned, VERSION_B, false)
    writeFileSync(join(unsigned, 'latest-linux.yml'), readFileSync(join(root, 'b', 'latest-linux.yml')))
    expect(() => changedByteFolder(unsigned, join(root, 'unsigned-out'))).toThrow('has no signed SHA256SUMS')
  })
})

describe('copied-list', () => {
  it('serves release A\'s installers and A\'s own signed list as B: every hash matches, the version does not', async () => {
    const out = join(root, 'copied')
    const result = copiedListFolder(join(root, 'a'), join(root, 'b'), out, privatePem)
    expect(result).toMatchObject({ versionA: VERSION_A, versionB: VERSION_B })
    expect(readFileSync(join(out, 'VERSION'), 'utf-8').trim()).toBe(VERSION_B)
    for (const name of NAMES) expect(readFileSync(join(out, name)).equals(readFileSync(join(root, 'a', name)))).toBe(true)
    // The feed says B and names A's files, so electron-updater downloads A's package as B
    const feed = parseFeed(readFileSync(join(out, 'latest-linux.yml'), 'utf-8'), 'latest-linux.yml')
    expect(feed.version).toBe(VERSION_B)
    for (const entry of feed.files) expect(entry.sha512).toBe(sha512(readFileSync(join(root, 'a', entry.url))))
    // The list is what release A publishes: A's hashes, a good signature for A
    const sums = readFileSync(join(out, 'SHA256SUMS'), 'utf-8')
    const signature = readFileSync(join(out, 'SHA256SUMS.sig'), 'utf-8')
    const keys = [updatePublicKey(readFileSync(join(keysDir, readdirSync(keysDir)[0]!), 'utf-8'))]
    expect(verifyUpdateSums(keys, VERSION_A, sums, signature)).toBe(result.keyId)
    expect(verifyUpdateSums(keys, VERSION_B, sums, signature)).toBeNull()
    // Served under A's own version the same files would pass: only the signed version stops them
    const asA = join(root, 'served-as-a')
    mkdirSync(asA)
    for (const name of ['SHA256SUMS', 'SHA256SUMS.sig']) writeFileSync(join(asA, name), readFileSync(join(out, name)))
    expect(await check(asA, VERSION_A, NAMES[1]!, join(out, NAMES[1]!))).toMatchObject({ ok: true })
    for (const name of NAMES) expect(await check(out, VERSION_B, name)).toMatchObject({ ok: false, reason: 'signature-invalid' })
  })

  it('a list signed with a key the app does not hold is refused the same way (control of the key check)', async () => {
    const out = join(root, 'copied-other-key')
    copiedListFolder(join(root, 'a'), join(root, 'b'), out, otherPem, { formats: ['deb'] })
    expect(readdirSync(out).filter(n => n.startsWith('Nexgile-Code-'))).toEqual(['Nexgile-Code-x64.deb'])
    expect(readFileSync(join(out, 'SHA256SUMS'), 'utf-8').trim().split('\n')).toHaveLength(1)
    expect(await check(out, VERSION_B, 'Nexgile-Code-x64.deb')).toMatchObject({ ok: false, reason: 'signature-invalid' })
  })

  it('refuses A and B of the same version', () => {
    expect(() => copiedListFolder(join(root, 'b'), join(root, 'b'), join(root, 'same'), privatePem)).toThrow('both')
  })
})

describe('the command line', () => {
  it('needs NEXGILE_UPDATE_SIGNING_KEY for copied-list and prints no key material', () => {
    const lines: string[] = []
    expect(main(['copied-list', join(root, 'a'), join(root, 'b'), join(root, 'cli-copied')], l => lines.push(l), {})).toBe(1)
    expect(lines).toEqual(['NEXGILE_UPDATE_SIGNING_KEY is not set'])
    lines.length = 0
    expect(main(['copied-list', join(root, 'a'), join(root, 'b'), join(root, 'cli-copied'), '--formats', 'deb'], l => lines.push(l), { NEXGILE_UPDATE_SIGNING_KEY: privatePem })).toBe(0)
    expect(lines.join('\n')).toContain(`signed for ${VERSION_A}`)
    expect(lines.join('\n')).not.toContain('PRIVATE KEY')
    expect(lines.join('\n')).not.toContain(privatePem.split('\n')[1]!)
    lines.length = 0
    expect(main(['changed-byte', join(root, 'b'), join(root, 'cli-changed'), '--formats', 'deb,rpm'], l => lines.push(l))).toBe(0)
    expect(lines[0]).toContain('Nexgile-Code-x64.deb, Nexgile-Code-x64.rpm changed by one byte')
  })

  it('prints the usage for a wrong command and an error for a missing folder', () => {
    const lines: string[] = []
    expect(main(['nothing'], l => lines.push(l))).toBe(2)
    expect(main(['changed-byte', join(root, 'b')], l => lines.push(l))).toBe(2)
    expect(main(['changed-byte', join(root, 'b'), join(root, 'x'), '--formats'], l => lines.push(l))).toBe(2)
    expect(lines.every(l => l.startsWith('Usage:'))).toBe(true)
    lines.length = 0
    expect(main(['changed-byte', join(root, 'missing'), join(root, 'y')], l => lines.push(l))).toBe(1)
    expect(lines[0]).toContain('has no VERSION file')
  })
})
