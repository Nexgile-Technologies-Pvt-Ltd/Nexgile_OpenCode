/**
 * The log secret scan of the web end-to-end jobs (WEB-11, "Production readiness"): before the
 * report, traces and stack logs are uploaded as artifacts, this looks through them for each secret
 * value the job holds and exits 1 naming the file and the variable, never the value.
 *
 *   bun apps/web/e2e/scripts/scan-logs-for-secrets.ts [--env NAME]... [--env-file FILE [--public-from FILE]] <file | folder>...
 *
 * - `--env NAME` (repeatable): the value of that environment variable. An unset or empty one is
 *   listed as not set; the scan goes on.
 * - `--env-file FILE`: every value in that dotenv file whose name looks secret (it holds SECRET,
 *   TOKEN, PASSWORD or PRIVATE, or ends in KEY), such as the stack's generated `infra/.env.local`.
 *   With `--public-from FILE` (`infra/.env.example`), a value that file publishes is not a secret
 *   and is skipped (`PLATFORM_OIDC_CLIENT_SECRET=dev-only` is the development sign-in's own).
 *
 * Each value is looked for as written, base64-encoded (standard and URL-safe, at any of the three
 * byte alignments, so it is found inside a longer base64 text such as a Basic authorization
 * header), URL-encoded (both hex cases, and with `+` for spaces), JSON-escaped, and, for a value of
 * several lines (a private key), each line of 16 characters or more. Values shorter than 8
 * characters are skipped and named: too short to look for without matching unrelated text.
 *
 * Files are read as bytes. A zip file (a Playwright trace, a report's `data/*.zip`) and a gzip file
 * are opened and their entries scanned, as is the zip that the HTML report embeds in its
 * `index.html` as base64. Symbolic links are not followed.
 *
 * Exit codes: 0 nothing found, 1 a secret found (each hit on its own line), 2 a usage error.
 */
import { gunzipSync, unzipSync } from 'fflate'
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/** Shorter values are skipped (and named). */
export const MIN_SECRET_LENGTH = 8
/** A line of a multi-line value is looked for on its own from this length. */
export const MIN_LINE_LENGTH = 16
/** Files larger than this are named and skipped. */
export const MAX_FILE_BYTES = 512 * 1024 * 1024
const MAX_ARCHIVE_DEPTH = 3

export interface Secret {
  /** Where it came from (`GITHUB_TOKEN`, `infra/.env.local:PLATFORM_MASTER_KEY`): printed, never the value. */
  name: string
  value: string
}

export interface Needle {
  secret: string
  /** `as written`, `base64`, `base64 (URL-safe)`, `URL-encoded`, `JSON-escaped`, `line 3`. */
  form: string
  bytes: Buffer
}

export interface Finding {
  /** The file, with `!entry` for an entry of an archive. */
  file: string
  secret: string
  form: string
}

export interface ScanResult {
  findings: Finding[]
  scannedFiles: number
  skipped: string[]
}

const urlSafe = (b64: string) => b64.replace(/\+/g, '-').replace(/\//g, '_')

/**
 * The base64 texts that appear wherever `value` is encoded inside a longer stream: for each of
 * the three alignments, the characters that depend on the value's bits only.
 */
export function base64Forms(value: Buffer): string[] {
  const forms = new Set<string>()
  for (let k = 0; k < 3; k++) {
    const encoded = Buffer.concat([Buffer.alloc(k), value]).toString('base64').replace(/=+$/, '')
    // The first k bytes of zeros reach into the first ceil(8k / 6) characters; past the value's
    // end, the last character holds bits of whatever follows
    const start = Math.ceil((8 * k) / 6)
    const end = Math.floor((8 * (k + value.length)) / 6)
    const middle = encoded.slice(start, end)
    if (middle.length >= MIN_SECRET_LENGTH) forms.add(middle)
  }
  return [...forms]
}

/** Every form of a secret that is looked for, with no two the same. */
export function needlesFor(secret: Secret): Needle[] {
  const out: Needle[] = []
  const seen = new Set<string>()
  const add = (form: string, text: string | Buffer) => {
    const bytes = typeof text === 'string' ? Buffer.from(text, 'utf-8') : text
    const key = bytes.toString('latin1')
    if (bytes.length === 0 || seen.has(key)) return
    seen.add(key)
    out.push({ secret: secret.name, form, bytes })
  }
  const raw = Buffer.from(secret.value, 'utf-8')
  add('as written', raw)
  for (const b64 of base64Forms(raw)) {
    add('base64', b64)
    add('base64 (URL-safe)', urlSafe(b64))
  }
  const encoded = encodeURIComponent(secret.value)
  add('URL-encoded', encoded)
  add('URL-encoded', encoded.replace(/%[0-9A-F]{2}/g, m => m.toLowerCase()))
  add('URL-encoded', encoded.replace(/%20/g, '+'))
  add('JSON-escaped', JSON.stringify(secret.value).slice(1, -1))
  const lines = secret.value.split(/\r?\n/).map(l => l.trim())
  if (lines.length > 1) lines.forEach((line, i) => { if (line.length >= MIN_LINE_LENGTH) add(`line ${i + 1}`, line) })
  return out
}

/** The name looks like a secret's: it holds SECRET, TOKEN, PASSWORD or PRIVATE, or ends in KEY. */
export function looksSecret(name: string): boolean {
  return /SECRET|TOKEN|PASSWORD|PRIVATE|(^|_)KEY$/i.test(name) && !/_FILE$|_PATH$|_URL$|_ID$/i.test(name)
}

/** `NAME=value` lines of a dotenv file (comments, `export` and quotes handled). */
export function parseDotenv(text: string): Map<string, string> {
  const values = new Map<string, string>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!m) continue
    let value = m[2]!
    const quoted = /^(['"])([\s\S]*)\1$/.exec(value)
    if (quoted) value = quoted[1] === '"' ? quoted[2]!.replace(/\\n/g, '\n').replace(/\\"/g, '"') : quoted[2]!
    else value = value.replace(/\s+#.*$/, '').trim()
    values.set(m[1]!, value)
  }
  return values
}

/** The secrets of a dotenv file: names that look secret, values the public file does not publish. */
export function secretsFromDotenv(file: string, text: string, publicText?: string): Secret[] {
  const published = new Set(publicText === undefined ? [] : [...parseDotenv(publicText).values()].filter(Boolean))
  const out: Secret[] = []
  for (const [name, value] of parseDotenv(text)) {
    if (looksSecret(name) && value && !published.has(value)) out.push({ name: `${file}:${name}`, value })
  }
  return out
}

/** Splits secrets into those looked for and the names of those too short to look for. */
export function usableSecrets(secrets: readonly Secret[]): { usable: Secret[]; tooShort: string[] } {
  return {
    usable: secrets.filter(s => s.value.length >= MIN_SECRET_LENGTH),
    tooShort: secrets.filter(s => s.value.length < MIN_SECRET_LENGTH).map(s => s.name),
  }
}

const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04])
const EMPTY_ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x05, 0x06])
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b])
const EMBEDDED_ZIP = /data:application\/zip;base64,([A-Za-z0-9+/=]+)/g

/** The hits in one file's bytes, opening archives inside it. */
export function scanBytes(label: string, bytes: Buffer, needles: readonly Needle[], depth = 0, problems: string[] = []): Finding[] {
  const findings: Finding[] = []
  const seen = new Set<string>()
  const hit = (file: string, n: Needle) => {
    const key = `${file}\0${n.secret}\0${n.form}`
    if (seen.has(key)) return
    seen.add(key)
    findings.push({ file, secret: n.secret, form: n.form })
  }
  for (const n of needles) if (bytes.indexOf(n.bytes) !== -1) hit(label, n)
  if (depth >= MAX_ARCHIVE_DEPTH) return findings
  const inner = (name: string, data: Buffer) => findings.push(...scanBytes(`${label}!${name}`, data, needles, depth + 1, problems))
  if (bytes.subarray(0, 4).equals(ZIP_MAGIC) || bytes.subarray(0, 4).equals(EMPTY_ZIP_MAGIC)) {
    try {
      for (const [name, data] of Object.entries(unzipSync(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)))) inner(name, Buffer.from(data))
    } catch (error) {
      problems.push(`${label}: not a readable zip file (${(error as Error).message}); scanned as bytes only`)
    }
  } else if (bytes.subarray(0, 2).equals(GZIP_MAGIC)) {
    try {
      inner('(gunzipped)', Buffer.from(gunzipSync(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))))
    } catch (error) {
      problems.push(`${label}: not a readable gzip file (${(error as Error).message}); scanned as bytes only`)
    }
  } else if (bytes.length < 64 * 1024 * 1024 && bytes.includes('data:application/zip;base64,')) {
    // The HTML report keeps its data as a zip in base64 inside index.html
    let i = 0
    for (const m of bytes.toString('latin1').matchAll(EMBEDDED_ZIP)) inner(`(embedded zip ${++i})`, Buffer.from(m[1]!, 'base64'))
  }
  return findings
}

/** The file system calls of `scanPaths` (the tests stand in for them). */
export interface ScanFiles {
  lstatSync: typeof lstatSync
  readdirSync: (path: string) => string[]
  readFileSync: (path: string) => Buffer
}

const DISK: ScanFiles = { lstatSync, readdirSync: path => readdirSync(path), readFileSync: path => readFileSync(path) }

/** A file or folder that was there when it was listed and is gone now. */
const vanished = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'

/**
 * Scans every file under the paths. A path that does not exist is named in `skipped`, and so is one removed while the
 * scan runs (a cancelled run's Playwright still deletes its `.playwright-artifacts-*` folders as the scan starts).
 */
export function scanPaths(paths: readonly string[], secrets: readonly Secret[], cwd = process.cwd(), files: ScanFiles = DISK): ScanResult {
  const needles = secrets.flatMap(needlesFor)
  const findings: Finding[] = []
  const skipped: string[] = []
  let scannedFiles = 0
  const gone = (path: string) => skipped.push(`${relative(cwd, path) || path}: removed while scanning`)
  const visit = (path: string) => {
    let stat
    try {
      stat = files.lstatSync(path)
    } catch {
      skipped.push(`${relative(cwd, path) || path}: does not exist`)
      return
    }
    if (stat.isSymbolicLink()) { skipped.push(`${relative(cwd, path)}: a symbolic link, not followed`); return }
    if (stat.isDirectory()) {
      let entries: string[]
      try {
        entries = files.readdirSync(path)
      } catch (error) {
        if (!vanished(error)) throw error
        gone(path)
        return
      }
      for (const entry of entries.sort()) visit(join(path, entry))
      return
    }
    if (!stat.isFile()) return
    if (stat.size > MAX_FILE_BYTES) { skipped.push(`${relative(cwd, path)}: larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`); return }
    let bytes: Buffer
    try {
      bytes = files.readFileSync(path)
    } catch (error) {
      if (!vanished(error)) throw error
      gone(path)
      return
    }
    scannedFiles++
    findings.push(...scanBytes(relative(cwd, path) || path, bytes, needles, 0, skipped))
  }
  for (const p of paths) visit(p)
  return { findings, scannedFiles, skipped }
}

export function formatFindings(findings: readonly Finding[]): string[] {
  return findings.map(f => `${f.file}: contains ${f.secret} (${f.form})`)
}

interface Options {
  envNames: string[]
  envFiles: string[]
  publicFrom?: string
  paths: string[]
}

export function parseArgs(argv: readonly string[]): Options | string {
  const options: Options = { envNames: [], envFiles: [], paths: [] }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    const value = () => {
      const v = argv[++i]
      if (!v || v.startsWith('--')) throw new Error(`${a} needs a value`)
      return v
    }
    try {
      if (a === '--env') options.envNames.push(value())
      else if (a === '--env-file') options.envFiles.push(value())
      else if (a === '--public-from') options.publicFrom = value()
      else if (a.startsWith('--')) return `unknown option ${a}`
      else options.paths.push(a)
    } catch (error) {
      return (error as Error).message
    }
  }
  if (options.paths.length === 0) return 'name the files or folders to scan'
  if (options.envNames.length === 0 && options.envFiles.length === 0) return 'name the secrets to look for (--env NAME or --env-file FILE)'
  return options
}

function main(argv: string[]): number {
  const options = parseArgs(argv)
  if (typeof options === 'string') {
    console.error(`scan-logs-for-secrets: ${options}\nusage: bun apps/web/e2e/scripts/scan-logs-for-secrets.ts [--env NAME]... [--env-file FILE [--public-from FILE]] <file | folder>...`)
    return 2
  }
  const secrets: Secret[] = []
  const notSet: string[] = []
  for (const name of options.envNames) {
    const value = process.env[name]
    if (value) secrets.push({ name, value })
    else notSet.push(name)
  }
  let publicText: string | undefined
  if (options.publicFrom) {
    try { publicText = readFileSync(options.publicFrom, 'utf-8') } catch { console.error(`scan-logs-for-secrets: cannot read ${options.publicFrom}`); return 2 }
  }
  for (const file of options.envFiles) {
    let text: string
    try { text = readFileSync(file, 'utf-8') } catch { notSet.push(`${file} (missing)`); continue }
    secrets.push(...secretsFromDotenv(file, text, publicText))
  }
  const { usable, tooShort } = usableSecrets(secrets)
  if (notSet.length > 0) console.log(`Not set, not looked for: ${notSet.join(', ')}`)
  if (tooShort.length > 0) console.log(`Shorter than ${MIN_SECRET_LENGTH} characters, not looked for: ${tooShort.join(', ')}`)
  if (usable.length === 0) {
    console.log('No secret value to look for.')
    return 0
  }
  const result = scanPaths(options.paths, usable)
  for (const s of result.skipped) console.log(`Skipped ${s}`)
  if (result.findings.length > 0) {
    for (const line of formatFindings(result.findings)) console.error(process.env.GITHUB_ACTIONS ? `::error title=Secret in the artifacts::${line}` : line)
    console.error(`${result.findings.length} secret occurrence(s) in ${new Set(result.findings.map(f => f.file.split('!')[0])).size} file(s): these files must not be uploaded.`)
    return 1
  }
  console.log(`No secret found: ${usable.length} value(s) in ${result.scannedFiles} file(s).`)
  return 0
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
