/**
 * DSK-15: the app's check of a downloaded update against the release's signed SHA256SUMS.
 * Keys are made here for each run (no key is stored in the repository); the release host is a stubbed fetch.
 */
import { afterAll, describe, expect, it, jest } from 'bun:test'
import { createHash, generateKeyPairSync, type KeyObject } from 'crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { loadUpdateKeys, verifyDownloadedUpdate, UPDATE_LIST_TIMEOUT_MS, type VerifyOptions } from '../update-verify'
import { signUpdateSums, updateKeyId } from '@nexgile/shared/version/update-signature'

const root = mkdtempSync(join(tmpdir(), 'nexgile-update-verify-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const RELEASES = 'https://code.nexgile.com/releases'
const FILE_NAME = 'Nexgile-Code-x64.deb'

function newKey(): { privateKey: KeyObject; publicPem: string; id: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  return { privateKey, publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), id: updateKeyId(publicKey) }
}

const keyA = newKey()
const keyB = newKey()
const outsider = newKey()

let folders = 0
/** A key folder holding these public keys (named by their id, as in resources/update-keys). */
function keysDir(...keys: Array<{ publicPem: string; id: string }>): string {
  const dir = join(root, `keys-${++folders}`)
  mkdirSync(dir, { recursive: true })
  for (const key of keys) writeFileSync(join(dir, `${key.id}.pem`), key.publicPem)
  return dir
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

/** A downloaded package and the release folder that lists it. */
function release(options: { version?: string; content?: string; key?: KeyObject } = {}) {
  const version = options.version ?? '0.16.1'
  const content = options.content ?? `package ${version}`
  const file = join(root, `download-${version}-${Math.random().toString(16).slice(2)}.deb`)
  writeFileSync(file, content)
  const sums = `${sha256('other')}  Nexgile-Code-arm64.deb\n${sha256(content)}  ${FILE_NAME}\n${sha256('x')}  Nexgile-Code-x64.AppImage\n`
  const sig = signUpdateSums(options.key ?? keyA.privateKey, version, sums)
  return { version, file, sums, sig }
}

type Served = Record<string, string | Buffer | number | (() => Promise<Response>)>

/** A fetch that answers each URL from `served` (a number is a status), 404 otherwise; it records the URLs. */
function host(served: Served): typeof fetch & { urls: string[] } {
  const urls: string[] = []
  const impl = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input)
    urls.push(url)
    const answer = served[url]
    if (answer === undefined) return new Response('not found', { status: 404 })
    if (typeof answer === 'number') return new Response('', { status: answer })
    if (typeof answer === 'function') return answer()
    return new Response(typeof answer === 'string' ? answer : new Uint8Array(answer), { status: 200 })
  }) as typeof fetch & { urls: string[] }
  impl.urls = urls
  return impl
}

function servedFor(version: string, sums: string | Buffer, sig: string): Served {
  return {
    [`${RELEASES}/${version}/SHA256SUMS`]: sums,
    [`${RELEASES}/${version}/SHA256SUMS.sig`]: sig,
  }
}

function options(r: { version: string; file: string }, fetchImpl: typeof fetch, keys: string, extra: Partial<VerifyOptions> = {}): VerifyOptions {
  return { downloadedFile: r.file, fileName: FILE_NAME, version: r.version, releasesUrl: RELEASES, keysDir: keys, fetch: fetchImpl, ...extra }
}

describe('verifyDownloadedUpdate (DSK-15)', () => {
  it('passes a download whose file is in the signed list with the same SHA-256', async () => {
    const r = release()
    const fetchImpl = host(servedFor(r.version, r.sums, r.sig))
    const result = await verifyDownloadedUpdate(options(r, fetchImpl, keysDir(keyA)))
    expect(result).toEqual({ ok: true, keyId: keyA.id, sha256: sha256(`package ${r.version}`) })
    // Only the version's own folder is asked, never latest/
    expect(fetchImpl.urls.sort()).toEqual([`${RELEASES}/0.16.1/SHA256SUMS`, `${RELEASES}/0.16.1/SHA256SUMS.sig`])
  })

  it('refuses a file the list does not name', async () => {
    const r = release()
    const result = await verifyDownloadedUpdate(options(r, host(servedFor(r.version, r.sums, r.sig)), keysDir(keyA), { fileName: 'Nexgile-Code-x64.rpm' }))
    expect(result).toMatchObject({ ok: false, reason: 'file-not-listed' })
  })

  it('refuses a changed file (one byte)', async () => {
    const r = release()
    writeFileSync(r.file, 'package 0.16.2')
    const result = await verifyDownloadedUpdate(options(r, host(servedFor(r.version, r.sums, r.sig)), keysDir(keyA)))
    expect(result).toMatchObject({ ok: false, reason: 'hash-mismatch' })
  })

  it('refuses a changed SHA256SUMS: the attacker lists the hash of their own package', async () => {
    const r = release()
    const evil = r.sums.replace(sha256(`package ${r.version}`), sha256('their package'))
    writeFileSync(r.file, 'their package')
    const result = await verifyDownloadedUpdate(options(r, host(servedFor(r.version, evil, r.sig)), keysDir(keyA)))
    expect(result).toMatchObject({ ok: false, reason: 'signature-invalid' })
  })

  it('refuses a signature from a key the app does not hold', async () => {
    const r = release({ key: outsider.privateKey })
    const result = await verifyDownloadedUpdate(options(r, host(servedFor(r.version, r.sums, r.sig)), keysDir(keyA, keyB)))
    expect(result).toMatchObject({ ok: false, reason: 'signature-invalid' })
  })

  it('refuses when SHA256SUMS.sig is missing (list-missing)', async () => {
    const r = release()
    const result = await verifyDownloadedUpdate(options(r, host({ [`${RELEASES}/${r.version}/SHA256SUMS`]: r.sums }), keysDir(keyA)))
    expect(result).toMatchObject({ ok: false, reason: 'list-missing' })
    expect((result as { detail: string }).detail).toContain('SHA256SUMS.sig: HTTP 404')
  })

  it('refuses when SHA256SUMS is missing or the server answers an error', async () => {
    const r = release()
    expect(await verifyDownloadedUpdate(options(r, host({ [`${RELEASES}/${r.version}/SHA256SUMS.sig`]: r.sig }), keysDir(keyA))))
      .toMatchObject({ ok: false, reason: 'list-missing' })
    expect(await verifyDownloadedUpdate(options(r, host({ ...servedFor(r.version, r.sums, r.sig), [`${RELEASES}/${r.version}/SHA256SUMS`]: 500 }), keysDir(keyA))))
      .toMatchObject({ ok: false, reason: 'list-missing' })
  })

  it('passes with two keys in the folder and the signature from the second (a key change)', async () => {
    const r = release({ key: keyB.privateKey })
    const result = await verifyDownloadedUpdate(options(r, host(servedFor(r.version, r.sums, r.sig)), keysDir(keyA, keyB)))
    expect(result).toMatchObject({ ok: true, keyId: keyB.id })
  })

  it('refuses the list and signature of 0.16.0 served for 0.16.1 (an older package under the same name)', async () => {
    const old = release({ version: '0.16.0' })
    // The host serves 0.16.0's files in 0.16.1's folder and the feed says 0.16.1
    const asNew = { ...old, version: '0.16.1' }
    const result = await verifyDownloadedUpdate(options(asNew, host(servedFor('0.16.1', old.sums, old.sig)), keysDir(keyA)))
    expect(result).toMatchObject({ ok: false, reason: 'signature-invalid' })
  })

  it('gives up on a server that never answers after 30 seconds (list-missing)', async () => {
    jest.useFakeTimers()
    try {
      const r = release()
      const never = () => new Promise<Response>(() => {})
      const fetchImpl = host({ [`${RELEASES}/${r.version}/SHA256SUMS`]: never, [`${RELEASES}/${r.version}/SHA256SUMS.sig`]: never })
      let settled = false
      const pending = verifyDownloadedUpdate(options(r, fetchImpl, keysDir(keyA))).finally(() => { settled = true })
      await Promise.resolve()
      jest.advanceTimersByTime(UPDATE_LIST_TIMEOUT_MS - 1)
      await Promise.resolve()
      expect(settled).toBe(false)
      jest.advanceTimersByTime(1)
      const result = await pending
      expect(result).toMatchObject({ ok: false, reason: 'list-missing' })
      expect((result as { detail: string }).detail).toContain('no answer within 30 seconds')
    } finally {
      jest.useRealTimers()
    }
  })

  it('gives up on a server that sends headers and then stalls the body', async () => {
    jest.useFakeTimers()
    try {
      const r = release()
      const stalled = async () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('ab')) } }), { status: 200 })
      const pending = verifyDownloadedUpdate(options(r, host({ ...servedFor(r.version, r.sums, r.sig), [`${RELEASES}/${r.version}/SHA256SUMS`]: stalled }), keysDir(keyA)))
      await Promise.resolve()
      jest.advanceTimersByTime(UPDATE_LIST_TIMEOUT_MS)
      expect(await pending).toMatchObject({ ok: false, reason: 'list-missing' })
    } finally {
      jest.useRealTimers()
    }
  })

  it('refuses a SHA256SUMS over 64 KB, whether or not the server says its length', async () => {
    const r = release()
    const huge = Buffer.concat([Buffer.from(r.sums), Buffer.alloc(64 * 1024, 0x20)])
    const declared = await verifyDownloadedUpdate(options(r, host(servedFor(r.version, huge, r.sig)), keysDir(keyA)))
    expect(declared).toMatchObject({ ok: false, reason: 'list-missing' })
    expect((declared as { detail: string }).detail).toContain('larger than 65536 bytes')
    // Streamed without a length: cut off once past the limit
    const streamed = async () => new Response(new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(16 * 1024)) },
    }), { status: 200 })
    const undeclared = await verifyDownloadedUpdate(options(r, host({ ...servedFor(r.version, r.sums, r.sig), [`${RELEASES}/${r.version}/SHA256SUMS`]: streamed }), keysDir(keyA)))
    expect(undeclared).toMatchObject({ ok: false, reason: 'list-missing' })
  })

  it('refuses a signature file over 1 KB, and one that is not a base64 Ed25519 signature', async () => {
    const r = release()
    expect(await verifyDownloadedUpdate(options(r, host(servedFor(r.version, r.sums, r.sig.trim().repeat(13))), keysDir(keyA))))
      .toMatchObject({ ok: false, reason: 'list-missing' })
    expect(await verifyDownloadedUpdate(options(r, host(servedFor(r.version, r.sums, 'not a signature')), keysDir(keyA))))
      .toMatchObject({ ok: false, reason: 'signature-invalid' })
  })

  it('refuses every update when the build holds no key, and says so', async () => {
    const r = release()
    const result = await verifyDownloadedUpdate(options(r, host(servedFor(r.version, r.sums, r.sig)), join(root, 'no-such-folder')))
    expect(result).toMatchObject({ ok: false, reason: 'signature-invalid' })
    expect((result as { detail: string }).detail).toContain('no update key')
  })

  it('accepts sha256sum\'s binary-mode lines and CRLF line ends', async () => {
    const r = release()
    const sums = r.sums.replace(`  ${FILE_NAME}`, ` *${FILE_NAME}`).replace(/\n/g, '\r\n')
    const sig = signUpdateSums(keyA.privateKey, r.version, sums)
    expect(await verifyDownloadedUpdate(options(r, host(servedFor(r.version, sums, sig)), keysDir(keyA)))).toMatchObject({ ok: true })
  })

  it('reads the TAA tree when given it, and a version with a leading v', async () => {
    const r = release()
    const taa = `${RELEASES}/taa`
    const result = await verifyDownloadedUpdate({ ...options(r, host({
      [`${taa}/0.16.1/SHA256SUMS`]: r.sums,
      [`${taa}/0.16.1/SHA256SUMS.sig`]: r.sig,
    }), keysDir(keyA)), releasesUrl: `${taa}/`, version: 'v0.16.1' })
    expect(result).toMatchObject({ ok: true })
  })

  it('a missing download is not verified', async () => {
    const r = release()
    rmSync(r.file)
    expect(await verifyDownloadedUpdate(options(r, host(servedFor(r.version, r.sums, r.sig)), keysDir(keyA)))).toMatchObject({ ok: false, reason: 'hash-mismatch' })
  })
})

describe('loadUpdateKeys (DSK-15)', () => {
  it('reads Ed25519 public keys and leaves out private keys, other algorithms and other files', () => {
    const dir = keysDir(keyA)
    writeFileSync(join(dir, 'README.md'), 'not a key')
    writeFileSync(join(dir, 'private.pem'), keyB.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'pem' }).toString()
    writeFileSync(join(dir, 'rsa.pem'), rsa)
    writeFileSync(join(dir, 'broken.pem'), 'garbage')
    const loaded = loadUpdateKeys(dir)
    expect(loaded.keys.map(k => k.id)).toEqual([keyA.id])
    expect(loaded.problems.map(p => p.split(':')[0]).sort()).toEqual(['broken.pem', 'private.pem', 'rsa.pem'])
    // The problems never quote a key
    expect(loaded.problems.join('\n')).not.toContain('BEGIN')
  })
})
