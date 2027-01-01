/**
 * The app's own check of a downloaded update (DSK-15), run before the update may be installed. `nexgile update`
 * (apps/terminal/src/update) uses it too, and asks for the signed list before it downloads anything.
 *
 * electron-updater compares a download with the sha512 in the channel feed, but the feed is not signed: anyone who can
 * change the files on the release host can change the package and its hash together. On Linux the package is then
 * installed as root (dpkg, dnf/zypper/rpm with their signature checks turned off, pacman), so this check is what stands
 * between the release host and root on every Linux install. macOS and Windows have their own signing checks; the app
 * runs this one there too.
 *
 * It downloads `<releases>/<version>/SHA256SUMS` and `SHA256SUMS.sig`, checks the signature over the version and the
 * list with each public key the app ships (`resources/update-keys/*.pem`, packages/shared version/update-signature.ts),
 * finds the downloaded file's name in the list and compares its SHA-256 with the file's. Each download has a 30-second
 * limit and a size limit; there is no retry inside the check (the next update check starts again).
 */
import { createReadStream, existsSync, readdirSync, readFileSync } from 'fs'
import { createHash } from 'crypto'
import { join } from 'path'
import {
  normalizeUpdateVersion,
  parseSha256Sums,
  updatePublicKey,
  verifyUpdateSums,
  UPDATE_SIGNATURE_FILE,
  UPDATE_SIGNATURE_MAX_BYTES,
  UPDATE_SUMS_FILE,
  UPDATE_SUMS_MAX_BYTES,
  type UpdateKey,
} from './update-signature.ts'

export type VerifyFailure = 'list-missing' | 'signature-invalid' | 'file-not-listed' | 'hash-mismatch'

export type VerifyResult =
  | { ok: true; keyId: string; sha256: string }
  | { ok: false; reason: VerifyFailure; detail: string }

/** Each of the two downloads must finish (headers and body) within this time. */
export const UPDATE_LIST_TIMEOUT_MS = 30_000

export interface VerifyOptions {
  /** The file electron-updater downloaded (and checked against the feed's sha512). */
  downloadedFile: string
  /** Its name in the release folder (the feed entry's file name). */
  fileName: string
  /** The version being installed: the release folder whose signed list is used. */
  version: string
  /** `<site>/releases` (`<site>/releases/taa` in a TAA build), without a trailing slash. */
  releasesUrl: string
  /** Folder of the public keys (`*.pem`). */
  keysDir: string
  /** The main process passes the updater session's fetch (system proxy, no cache); tests pass a stub. */
  fetch?: typeof fetch
  timeoutMs?: number
}

export interface LoadedKeys {
  keys: UpdateKey[]
  /** `<file>: <why>` for each `.pem` file that is not an Ed25519 public key (left out). */
  problems: string[]
}

/** Every Ed25519 public key in `dir` (`*.pem`, sorted by name). A missing folder has none. */
export function loadUpdateKeys(dir: string): LoadedKeys {
  const keys: UpdateKey[] = []
  const problems: string[] = []
  let names: string[] = []
  try {
    names = existsSync(dir) ? readdirSync(dir).filter(name => name.endsWith('.pem')).sort() : []
  } catch (error) {
    problems.push(`${dir}: ${error instanceof Error ? error.message : String(error)}`)
  }
  for (const name of names) {
    try {
      const key = updatePublicKey(readFileSync(join(dir, name), 'utf-8'))
      if (!keys.some(existing => existing.id === key.id)) keys.push(key)
    } catch (error) {
      problems.push(`${name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { keys, problems }
}

type Download = { ok: true; body: Buffer } | { ok: false; detail: string }

/** The body of a 200 answer of at most `maxBytes`, read in chunks so a larger one is cut off, not held. */
async function readLimited(response: Response, maxBytes: number): Promise<Buffer | null> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  if (!response.body) {
    const whole = Buffer.from(await response.arrayBuffer())
    return whole.length > maxBytes ? null : whole
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

/** One small file, within `timeoutMs` from the request to the last byte, whatever the fetch does with the signal. */
async function download(url: string, maxBytes: number, fetchImpl: typeof fetch, timeoutMs: number): Promise<Download> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<'timeout'>(resolve => {
    timer = setTimeout(() => {
      controller.abort()
      resolve('timeout')
    }, timeoutMs)
  })
  const name = url.slice(url.lastIndexOf('/') + 1)
  const work = (async (): Promise<Download> => {
    const response = await fetchImpl(url, { signal: controller.signal, redirect: 'follow' })
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {})
      return { ok: false, detail: `${name}: HTTP ${response.status}` }
    }
    const body = await readLimited(response, maxBytes)
    return body ? { ok: true, body } : { ok: false, detail: `${name} is larger than ${maxBytes} bytes` }
  })().catch((error: unknown): Download => ({
    ok: false,
    detail: `${name}: ${controller.signal.aborted ? 'no answer in time' : error instanceof Error ? error.message : String(error)}`,
  }))
  try {
    const result = await Promise.race([work, timedOut])
    return result === 'timeout' ? { ok: false, detail: `${name}: no answer within ${Math.round(timeoutMs / 1000)} seconds` } : result
  } finally {
    clearTimeout(timer)
  }
}

/** SHA-256 (hex) of a file, streamed. */
export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(file)
    stream.on('error', reject)
    stream.on('data', chunk => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

export type SignedList = { ok: true; keyId: string; sums: Map<string, string> } | { ok: false; reason: VerifyFailure; detail: string }

/** The signed SHA256SUMS of a release: file names and their SHA-256. Never throws. */
export async function fetchSignedList(options: Omit<VerifyOptions, 'downloadedFile' | 'fileName'>): Promise<SignedList> {
  const fetchImpl = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? UPDATE_LIST_TIMEOUT_MS
  const version = normalizeUpdateVersion(options.version)
  const folder = `${options.releasesUrl.replace(/\/+$/, '')}/${encodeURIComponent(version)}`

  const [list, signature] = await Promise.all([
    download(`${folder}/${UPDATE_SUMS_FILE}`, UPDATE_SUMS_MAX_BYTES, fetchImpl, timeoutMs),
    download(`${folder}/${UPDATE_SIGNATURE_FILE}`, UPDATE_SIGNATURE_MAX_BYTES, fetchImpl, timeoutMs),
  ])
  if (!list.ok) return { ok: false, reason: 'list-missing', detail: list.detail }
  if (!signature.ok) return { ok: false, reason: 'list-missing', detail: signature.detail }

  const { keys, problems } = loadUpdateKeys(options.keysDir)
  if (keys.length === 0) {
    return { ok: false, reason: 'signature-invalid', detail: `no update key in ${options.keysDir}${problems.length ? ` (${problems.join('; ')})` : ''}` }
  }
  const keyId = verifyUpdateSums(keys, version, list.body, signature.body.toString('utf-8'))
  if (!keyId) {
    return { ok: false, reason: 'signature-invalid', detail: `${UPDATE_SIGNATURE_FILE} of ${version} is not a signature of its ${UPDATE_SUMS_FILE} by any of the app's ${keys.length} update key(s)` }
  }

  return { ok: true, keyId, sums: parseSha256Sums(list.body.toString('utf-8')) }
}

/**
 * Check a downloaded update against its release's signed SHA256SUMS. Never throws: every failure is one of the four
 * reasons, with a detail for the log (no secrets, no query strings: the URLs are the release folder's).
 */
export async function verifyDownloadedUpdate(options: VerifyOptions): Promise<VerifyResult> {
  const version = normalizeUpdateVersion(options.version)
  const signed = await fetchSignedList(options)
  if (!signed.ok) return signed
  const expected = signed.sums.get(options.fileName)
  if (!expected) return { ok: false, reason: 'file-not-listed', detail: `${options.fileName} is not in the signed ${UPDATE_SUMS_FILE} of ${version}` }

  let actual: string
  try {
    actual = await sha256File(options.downloadedFile)
  } catch (error) {
    return { ok: false, reason: 'hash-mismatch', detail: `could not read the download: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (actual !== expected) {
    return { ok: false, reason: 'hash-mismatch', detail: `${options.fileName} has SHA-256 ${actual}, the signed ${UPDATE_SUMS_FILE} of ${version} lists ${expected}` }
  }
  return { ok: true, keyId: signed.keyId, sha256: actual }
}
