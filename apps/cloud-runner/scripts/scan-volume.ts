#!/usr/bin/env bun
/**
 * Looks for secrets in the clear on a runner's volume (RUN-04 step 8; RUN-18 and the epic's "no secret
 * in the clear" check reuse it).
 *
 * Walks every file under the folder (links are not followed), skips `credentials.enc` (the encrypted
 * store) and files over 10 MB (it lists them), and checks each file with the artifact secret rules
 * (`findSecretsInContent`, packages/shared/src/artifacts/secret-check.ts: AWS keys, private key blocks,
 * OpenAI/Anthropic/Stripe/GitHub/Slack/Google tokens, JWTs, bearer tokens, URL passwords, what `data:`
 * URIs hold) and for each literal `--value` (the test key). A binary file is checked too (an SQLite
 * file holds its text as written) and marked `(binary)`.
 *
 * Files in package folders (`PACKAGE_FOLDERS`: `site-packages`, `node_modules` and the uv, pip, npm and
 * Bun caches) are searched for the literal values only: they hold other projects' code, whose examples
 * and tests match the rules (the image's document tools seed `home/.cache/uv` with cryptography's
 * `ssh.py`, which names a private key header, and pandas' tests, which hold a URL with a password).
 * `--all-rules` applies the rules there too.
 *
 * Prints `<path>: <rule>` for each hit, never the matched text (a `--value` hit says `value <n>`, by the
 * order the values were given), then a summary on stderr. Exit 0 when nothing is found, 1 when something
 * is, 2 for a usage error.
 *
 * Usage: bun run apps/cloud-runner/scripts/scan-volume.ts <folder> [--value <text>]... [--max-bytes <n>] [--all-rules]
 */
import { closeSync, lstatSync, openSync, readdirSync, readFileSync, readSync } from 'node:fs'
import { basename, join, relative, sep } from 'node:path'
import { findSecretsInContent } from '../../../packages/shared/src/artifacts/secret-check.ts'

export const SKIPPED_FILE_NAMES: readonly string[] = ['credentials.enc']
export const DEFAULT_MAX_BYTES = 10 * 1024 * 1024
/** Folders of other projects' code, as path segments: only the literal values are searched there (unless `allRules`). */
export const PACKAGE_FOLDERS: ReadonlyArray<readonly string[]> = [
  ['site-packages'],
  ['node_modules'],
  ['.cache', 'uv'],
  ['.cache', 'pip'],
  ['.npm'],
  ['.bun', 'install', 'cache'],
]

/** Whether a path (relative, `/`-separated) lies in one of the package folders. */
export function inPackageFolder(rel: string): boolean {
  const parts = rel.split(/[\\/]/).slice(0, -1)
  return PACKAGE_FOLDERS.some(folder => parts.some((_, i) => folder.every((name, j) => parts[i + j] === name)))
}

export interface VolumeHit {
  /** Relative to the scanned folder. */
  path: string
  /** A secret rule's id, or `value <n>` for the n-th `--value` (1-based). */
  rule: string
  line?: number
  binary: boolean
}

export interface VolumeScan {
  hits: VolumeHit[]
  files: number
  bytes: number
  /** Skipped by name (`credentials.enc`). */
  skipped: string[]
  /** Over the size limit, not read. */
  tooLarge: Array<{ path: string; bytes: number }>
  /** Could not be read (permissions, gone meanwhile). */
  unreadable: string[]
  /** Files in package folders, searched for the literal values only. */
  valuesOnly: number
}

/** Whether the first 8 KB of a file hold a NUL byte. */
function looksBinary(data: Buffer): boolean {
  return data.subarray(0, 8192).includes(0)
}

/** A path below the volume as the report names it: with `/` on every OS (DSK-06) */
function volumePath(root: string, path: string): string {
  return relative(root, path).split(sep).join('/')
}

export function scanVolume(root: string, values: readonly string[] = [], opts: { maxBytes?: number; allRules?: boolean } = {}): VolumeScan {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES
  const scan: VolumeScan = { hits: [], files: 0, bytes: 0, skipped: [], tooLarge: [], unreadable: [], valuesOnly: 0 }
  const needles = values.filter(v => v.length > 0).map(v => Buffer.from(v))
  const visit = (dir: string) => {
    let names: string[]
    try {
      names = readdirSync(dir).sort()
    } catch {
      scan.unreadable.push(volumePath(root, dir) || '.')
      return
    }
    for (const name of names) {
      const path = join(dir, name)
      const rel = volumePath(root, path)
      let st: ReturnType<typeof lstatSync>
      try {
        st = lstatSync(path)
      } catch {
        scan.unreadable.push(rel)
        continue
      }
      if (st.isDirectory()) {
        visit(path)
        continue
      }
      if (!st.isFile()) continue
      if (SKIPPED_FILE_NAMES.includes(basename(path))) {
        scan.skipped.push(rel)
        continue
      }
      if (st.size > maxBytes) {
        scan.tooLarge.push({ path: rel, bytes: st.size })
        continue
      }
      let data: Buffer
      try {
        data = readFileSync(path)
      } catch {
        scan.unreadable.push(rel)
        continue
      }
      scan.files++
      scan.bytes += data.length
      const binary = looksBinary(data)
      if (!opts.allRules && inPackageFolder(rel)) {
        scan.valuesOnly++
      } else {
        for (const finding of findSecretsInContent(data.toString(binary ? 'latin1' : 'utf8'))) {
          scan.hits.push({ path: rel, rule: finding.rule, ...(finding.line !== undefined && !binary ? { line: finding.line } : {}), binary })
        }
      }
      needles.forEach((needle, index) => {
        if (data.includes(needle)) scan.hits.push({ path: rel, rule: `value ${index + 1}`, binary })
      })
    }
  }
  visit(root)
  return scan
}

export function formatHit(hit: VolumeHit): string {
  return `${hit.path}: ${hit.rule}${hit.line !== undefined ? ` (line ${hit.line})` : ''}${hit.binary ? ' (binary)' : ''}`
}

function usage(message: string): never {
  console.error(`${message}\nusage: bun run apps/cloud-runner/scripts/scan-volume.ts <folder> [--value <text>]... [--max-bytes <n>] [--all-rules]`)
  process.exit(2)
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const values: string[] = []
  let folder: string | undefined
  let maxBytes = DEFAULT_MAX_BYTES
  let allRules = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '--value') {
      const value = args[++i]
      if (value === undefined) usage('--value needs a text')
      values.push(value)
    } else if (arg === '--max-bytes') {
      maxBytes = Number(args[++i])
      if (!Number.isInteger(maxBytes) || maxBytes <= 0) usage('--max-bytes needs a whole number of bytes')
    } else if (arg === '--all-rules') {
      allRules = true
    } else if (arg.startsWith('--')) {
      usage(`unknown option ${arg}`)
    } else if (folder === undefined) {
      folder = arg
    } else {
      usage('one folder only')
    }
  }
  if (!folder) usage('name the folder to scan')
  try {
    if (!lstatSync(folder).isDirectory()) usage(`${folder} is not a folder`)
  } catch {
    usage(`${folder} does not exist`)
  }
  const scan = scanVolume(folder, values, { maxBytes, allRules })
  for (const hit of scan.hits) console.log(formatHit(hit))
  const lines = [
    `scanned ${scan.files} files (${scan.bytes} bytes) under ${folder}; ${scan.hits.length} hit${scan.hits.length === 1 ? '' : 's'}${values.length ? `; ${values.length} literal value${values.length === 1 ? '' : 's'} searched` : ''}`,
    ...(scan.valuesOnly ? [`${scan.valuesOnly} file${scan.valuesOnly === 1 ? '' : 's'} in package folders searched for the literal values only (--all-rules applies the rules there too)`] : []),
    ...(scan.skipped.length ? [`skipped (encrypted store): ${scan.skipped.join(', ')}`] : []),
    ...scan.tooLarge.map(f => `not scanned, over ${maxBytes} bytes: ${f.path} (${f.bytes} bytes)`),
    ...scan.unreadable.map(p => `not readable: ${p}`),
  ]
  for (const line of lines) console.error(line)
  process.exit(scan.hits.length > 0 ? 1 : 0)
}
