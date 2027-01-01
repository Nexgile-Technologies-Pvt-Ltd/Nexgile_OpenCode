/**
 * The archive of a data export (OPS-07 step 5): a zip file written part by part to a temporary file, so an export of
 * many sessions and large objects never sits in memory, then handed to PLT-17's `putFromServer` as a stream.
 *
 * Every JSON part goes through `redactExportValue`: a string is passed through redaction.ts's `redactSecretsInText`
 * (bearer tokens, `api_key=…`, `sk-…`, GitHub and Slack tokens, AWS keys, a password in a URL), and the value of a key
 * that names a credential (`password`, `secret`, `apiKey`, `accessToken`, `token_hash`, `credentials`, …) becomes
 * `[REDACTED]`. The rule is narrower than redaction.ts's `redactSensitiveValues`, which redacts any key containing
 * "key" or "auth" (`author`, `tokenUsage`) and stops at depth 8: that would break the session bundles the desktop app
 * imports. A session bundle's text files are redacted the same way; binary files are kept as they are.
 *
 * Entry names are relative, forward-slash paths of safe segments (`safeSegment`); a name given twice throws.
 */
import { closeSync, fstatSync, openSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { type FolderForNow, folderForNow } from '@nexgile/file-readers/folders'
import { REDACTED_VALUE, redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { Zip, ZipDeflate } from 'fflate'

/** Words that make a key name a credential whatever its value's type. */
const CREDENTIAL_WORDS = new Set(['password', 'passwd', 'passphrase', 'secret', 'secrets', 'credential', 'credentials', 'cookie', 'cookies', 'authorization', 'apikey', 'privatekey'])
/** `<word> key` names a credential (`apiKey`, `private_key`, `signingKey`). */
const KEY_QUALIFIERS = new Set(['api', 'private', 'secret', 'access', 'signing', 'encryption', 'master', 'client', 'session'])
const MAX_DEPTH = 100

function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * Whether a key names a credential. `strong`: whatever its value (an object under `credentials` goes whole); else only
 * a string value goes (`token: "…"`, `accessToken`, `token_hash`), so counts such as `maxTokens: 4000` stay.
 */
export function credentialKey(key: string): 'strong' | 'string' | null {
  const words = keyWords(key)
  if (words.length === 0) return null
  if (words.some((w) => CREDENTIAL_WORDS.has(w))) return 'strong'
  const last = words[words.length - 1]!
  const before = words[words.length - 2]
  if (last === 'key' && before !== undefined && KEY_QUALIFIERS.has(before)) return 'strong'
  if (last === 'token' || last === 'tokens' || last === 'jwt') return 'string'
  if ((last === 'hash' || last === 'digest') && words.includes('token')) return 'string'
  return null
}

/** A copy of a JSON value with credentials replaced by `[REDACTED]` (see the file's header). */
export function redactExportValue<T>(value: T): T {
  const walk = (node: unknown, depth: number): unknown => {
    if (typeof node === 'string') return redactSecretsInText(node)
    if (node === null || typeof node !== 'object') return node
    if (node instanceof Date) return node.toISOString()
    if (depth >= MAX_DEPTH) return '[MaxDepth]'
    if (Array.isArray(node)) return node.map((item) => walk(item, depth + 1))
    const out: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(node)) {
      const rule = credentialKey(key)
      if (rule === 'strong' && entry !== null && entry !== undefined && entry !== '') out[key] = REDACTED_VALUE
      else if (rule === 'string' && typeof entry === 'string' && entry !== '') out[key] = REDACTED_VALUE
      else out[key] = walk(entry, depth + 1)
    }
    return out
  }
  return walk(value, 0) as T
}

/** Whether bytes look like text (UTF-8 without NUL in the first 8 KiB). */
function looksLikeText(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, 8192)
  if (head.includes(0)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}

interface BundleFileLike {
  relativePath: string
  contentBase64: string
  size: number
}

/**
 * A session bundle (`sessions:export`, `SessionBundle` in @nexgile/shared) redacted for an export: its header and
 * messages as any JSON part, each text file of `files` redacted in its decoded text (with its new size), binary files
 * as they are. Anything that is not a bundle is redacted as plain JSON.
 */
export function redactSessionBundle(bundle: unknown): unknown {
  if (!bundle || typeof bundle !== 'object' || !Array.isArray((bundle as { files?: unknown }).files)) return redactExportValue(bundle)
  const { files, ...rest } = bundle as { files: unknown[] } & Record<string, unknown>
  const redacted = redactExportValue(rest)
  const outFiles = files.map((f) => {
    if (!f || typeof f !== 'object' || typeof (f as BundleFileLike).contentBase64 !== 'string') return redactExportValue(f)
    const file = f as BundleFileLike
    const bytes = Buffer.from(file.contentBase64, 'base64')
    if (!looksLikeText(bytes)) return { ...file, relativePath: redactSecretsInText(String(file.relativePath)) }
    const text = redactSecretsInText(bytes.toString('utf8'))
    const out = Buffer.from(text, 'utf8')
    return { ...file, relativePath: redactSecretsInText(String(file.relativePath)), contentBase64: out.toString('base64'), size: out.byteLength }
  })
  return { ...redacted, files: outFiles }
}

/** One path segment of an entry name: letters, digits, `.`, `_`, `-`; at most 120 characters; never `.` or `..`. */
export function safeSegment(s: string): string {
  let out = String(s)
    .normalize('NFKC')
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .slice(0, 120)
  if (out === '' || /^\.+$/.test(out)) out = `_${out}`
  if (out.startsWith('.')) out = `_${out.slice(1)}`
  return out
}

/** An entry name of safe segments; throws on an empty, absolute or `..` path. */
export function entryName(path: string): string {
  const parts = path.split('/')
  if (path.startsWith('/') || parts.some((p) => p === '' || p === '.' || p === '..' || p !== safeSegment(p))) {
    throw new TypeError(`export archive: ${JSON.stringify(path.slice(0, 200))} is not a safe entry name`)
  }
  return path
}

export interface FinishedArchive {
  /** The temporary file; `ExportArchive.dispose` deletes it. */
  path: string
  sizeBytes: number
  entries: number
}

/** A zip file written entry by entry to a temporary file (deflate, level 6). */
export class ExportArchive {
  readonly dir: string
  private readonly folder: FolderForNow
  readonly path: string
  private readonly fd: number
  private readonly zip: Zip
  private readonly names = new Set<string>()
  private readonly mtime: Date
  private failure: Error | null = null
  private ended = false
  private finished = false
  private disposed = false
  private ending: { resolve: () => void; reject: (e: Error) => void } | null = null

  constructor(opts: { tmpDir?: string; mtime?: Date } = {}) {
    this.folder = folderForNow('export', opts.tmpDir)
    this.dir = this.folder.path
    this.path = join(this.dir, 'export.zip')
    this.fd = openSync(this.path, 'w', 0o600)
    this.mtime = opts.mtime ?? new Date()
    this.zip = new Zip((err, chunk, final) => {
      if (err) {
        this.failure = err
        this.ending?.reject(err)
        return
      }
      try {
        let offset = 0
        while (offset < chunk.byteLength) offset += writeSync(this.fd, chunk, offset, chunk.byteLength - offset)
      } catch (e) {
        this.failure = e as Error
        this.ending?.reject(e as Error)
        return
      }
      if (final) {
        this.finished = true
        this.ending?.resolve()
      }
    })
  }

  /** The entry names so far, in order. */
  get entries(): string[] {
    return [...this.names]
  }

  private open(path: string): ZipDeflate {
    if (this.ended || this.disposed) throw new Error('export archive: already finished')
    if (this.failure) throw this.failure
    const name = entryName(path)
    if (this.names.has(name)) throw new Error(`export archive: ${name} added twice`)
    this.names.add(name)
    const file = new ZipDeflate(name, { level: 6 })
    file.mtime = this.mtime
    this.zip.add(file)
    return file
  }

  private check(): void {
    if (this.failure) throw this.failure
  }

  /** Bytes as one entry. */
  addBytes(path: string, bytes: Uint8Array): void {
    const file = this.open(path)
    file.push(bytes, true)
    this.check()
  }

  /** Text as one entry (not redacted: the caller's text is its own). */
  addText(path: string, text: string): void {
    this.addBytes(path, new TextEncoder().encode(text))
  }

  /** A JSON part, redacted (`redactExportValue`), indented with two spaces. */
  addJson(path: string, value: unknown): void {
    this.addText(path, `${JSON.stringify(redactExportValue(value), null, 2)}\n`)
  }

  /** A JSON part already redacted (a session bundle from `redactSessionBundle`). */
  addRedactedJson(path: string, value: unknown): void {
    this.addText(path, `${JSON.stringify(value, null, 2)}\n`)
  }

  /** A stream as one entry, chunk by chunk; returns its byte count. Not redacted (an audit log's sealed lines, an object). */
  async addStream(path: string, stream: ReadableStream<Uint8Array>, signal?: AbortSignal): Promise<number> {
    const file = this.open(path)
    const reader = stream.getReader()
    let bytes = 0
    try {
      for (;;) {
        if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new Error('export archive: aborted')
        const { done, value } = await reader.read()
        if (done) break
        bytes += value.byteLength
        file.push(value, false)
        this.check()
      }
      file.push(new Uint8Array(0), true)
      this.check()
      return bytes
    } catch (err) {
      await reader.cancel().catch(() => undefined)
      // The entry cannot be finished: the archive is unusable.
      this.failure ??= err as Error
      throw err
    } finally {
      reader.releaseLock()
    }
  }

  /** Writes the central directory and closes the file. */
  async finish(): Promise<FinishedArchive> {
    if (this.ended) throw new Error('export archive: already finished')
    this.check()
    this.ended = true
    await new Promise<void>((resolve, reject) => {
      this.ending = { resolve, reject }
      if (this.failure) {
        reject(this.failure)
        return
      }
      this.zip.end()
      if (this.finished) resolve()
    })
    const sizeBytes = fstatSync(this.fd).size
    closeSync(this.fd)
    return { path: this.path, sizeBytes, entries: this.names.size }
  }

  /** Deletes the temporary file and folder (safe to call twice, and after a failure). */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    try {
      if (!this.ended || !this.finished) closeSync(this.fd)
    } catch {
      // already closed
    }
    this.folder.awayNow()
  }
}
