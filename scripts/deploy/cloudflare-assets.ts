/**
 * Makes a build folder ready to be uploaded as the static assets of the Cloudflare Worker of
 * infra/cloudflare/worker/site.ts (ADR 0015, docs/cloud/fly.md "The edge").
 *
 *   bun scripts/deploy/cloudflare-assets.ts keep --dist dist/web-staging --live https://<host>      # the code of the releases before (kept-assets.ts)
 *   bun scripts/deploy/cloudflare-assets.ts prepare --dist dist/web-staging
 *
 * Cloudflare takes no asset over 25 MiB, and the web build has one (the speech model's runtime, a .wasm of 26.9 MB
 * on 17 December 2026). So a file over the limit is cut into parts under `__parts/`, and `_parts.json` says which
 * parts make which path, with the file's size, SHA-256 and content type: the Worker reads that table and answers the
 * path with the parts one after another, byte for byte the file. The file itself, and what the Worker never serves
 * (source maps, the bundle report, Vite's manifest), are named in `.assetsignore` and never leave this machine.
 *
 * Running it again on the same folder gives the same result.
 */
import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { keepAssets, MAX_FILES } from './kept-assets.ts'

/** Cloudflare's limit for one static asset. */
export const ASSET_LIMIT_BYTES = 25 * 1024 * 1024
/** The size of each part of a file over the limit. */
export const PART_BYTES = 16 * 1024 * 1024
export const PARTS_FILE = '_parts.json'
export const PARTS_DIR = '__parts'
export const IGNORE_FILE = '.assetsignore'

/** One file served from parts: `_parts.json` maps its path (`/assets/x.wasm`) to this. */
export interface PartsEntry {
  size: number
  sha256: string
  type: string
  /** The parts' paths in the upload, in order. */
  parts: string[]
}
export type PartsTable = Record<string, PartsEntry>

/** What the Worker never serves from a build (its fileFor), so it is not uploaded at all. gitignore syntax. */
const NEVER_UPLOADED = ['*.map', '/bundle-report.json', '/.vite/']

const TYPES: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
}

function filesUnder(dir: string, prefix = ''): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const path = `${prefix}/${entry.name}`
    if (entry.isDirectory()) out.push(...filesUnder(join(dir, entry.name), path))
    else if (entry.isFile()) out.push(path)
  }
  return out
}

export interface PrepareOptions {
  limitBytes?: number
  partBytes?: number
}

/** Cuts the files over the limit, writes `_parts.json` (only if a file was cut) and `.assetsignore`. */
export function prepareAssets(dist: string, options: PrepareOptions = {}): { parts: PartsTable; ignored: string[] } {
  const root = resolve(dist)
  const limit = options.limitBytes ?? ASSET_LIMIT_BYTES
  const partBytes = options.partBytes ?? PART_BYTES
  if (partBytes < 1 || partBytes > limit) throw new Error('a part must be at least one byte and no larger than the limit')
  if (!existsSync(join(root, '_headers.json'))) throw new Error(`${dist} is not a build of the web app or the frames: it has no _headers.json`)

  rmSync(join(root, PARTS_DIR), { recursive: true, force: true })
  rmSync(join(root, PARTS_FILE), { force: true })
  rmSync(join(root, IGNORE_FILE), { force: true })

  const parts: PartsTable = {}
  const ignored = [...NEVER_UPLOADED]
  for (const path of filesUnder(root)) {
    // What is not uploaded needs no parts.
    if (path.endsWith('.map') || path === '/bundle-report.json' || path.startsWith('/.vite/')) continue
    const file = join(root, `.${path}`)
    const size = statSync(file).size
    if (size <= limit) continue
    const hash = createHash('sha256')
    const names: string[] = []
    const fd = openSync(file, 'r')
    try {
      const buffer = Buffer.alloc(partBytes)
      for (let offset = 0; offset < size; ) {
        const read = readSync(fd, buffer, 0, partBytes, offset)
        if (read <= 0) throw new Error(`${path} ended at ${offset} of ${size} bytes`)
        const chunk = buffer.subarray(0, read)
        hash.update(chunk)
        const name = `/${PARTS_DIR}${path}.${names.length}`
        mkdirSync(dirname(join(root, `.${name}`)), { recursive: true })
        writeFileSync(join(root, `.${name}`), chunk)
        names.push(name)
        offset += read
      }
    } finally {
      closeSync(fd)
    }
    parts[path] = { size, sha256: hash.digest('hex'), type: TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream', parts: names }
    ignored.push(path)
  }
  if (Object.keys(parts).length > 0) writeFileSync(join(root, PARTS_FILE), `${JSON.stringify(parts, null, 2)}\n`)
  writeFileSync(join(root, IGNORE_FILE), `${ignored.join('\n')}\n`)
  return { parts, ignored }
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2)
  const given = (name: string) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined)
  const [dist, live] = [given('--dist'), given('--live')]
  if (!dist || !(command === 'prepare' || (command === 'keep' && live))) {
    console.error('usage: bun scripts/deploy/cloudflare-assets.ts keep --dist <build folder> --live https://<host>\n       bun scripts/deploy/cloudflare-assets.ts prepare --dist <build folder>')
    process.exit(2)
  }
  if (command === 'keep') {
    const { kept, files, missing, isFirst } = await keepAssets(dist, live!)
    console.log(isFirst ? `${live} has no list of its releases yet: this build is the first one in it` : `${files} file(s) of ${kept} release(s) before are in ${dist} too (at most ${MAX_FILES} files in all)`)
    if (missing.length > 0) console.log(`${missing.length} file(s) are in the list and not on the host any more, such as ${missing[0]}`)
  } else {
    const { parts, ignored } = prepareAssets(dist)
    for (const [path, entry] of Object.entries(parts)) console.log(`${path}: ${entry.size} bytes in ${entry.parts.length} parts, sha256 ${entry.sha256}`)
    console.log(`${Object.keys(parts).length} file(s) over ${ASSET_LIMIT_BYTES} bytes cut into parts; ${IGNORE_FILE} names ${ignored.length} pattern(s)`)
  }
}
