#!/usr/bin/env bun
/**
 * The web app's and the frames' static files on their buckets (OPS-03 step 4.5 and step 7).
 *
 *   bun scripts/deploy/web-publish.ts stage --dist <dir> --prefix web/<sha>/<env>/ [--bucket <name>] [--dry-run]
 *       Uploads one build into its release folder (`web/<sha>/<env>/` on web-static, `frames/<sha>/<env>/` on
 *       web-frames). Nothing users load changes. The production build is staged in the staging run, so promotion
 *       and rollback copy it and never rebuild.
 *   bun scripts/deploy/web-publish.ts live --manifest <file> --env <env> --site web|frames [--bucket <name>] [--keep 10] [--dry-run]
 *       Puts that release's files at the bucket root, which the CDN serves: hashed assets first
 *       (`public, max-age=31536000, immutable`), then the other files, then the entry document (`index.html` or
 *       `frame.html`, `no-cache`) last, so a tab never loads an entry whose assets are not there yet. The entry is
 *       checked against the manifest's SHA-256 before it goes live. `releases.json` at the root lists the releases
 *       that went live, newest first; assets that none of the last --keep releases (10) uses are removed, so open
 *       tabs and rollbacks keep working.
 *   bun scripts/deploy/web-publish.ts check-headers --url <https://host> --dist <dir> [--entry index.html]
 *       Fetches the entry (and `/`) through the CDN and fails when a header of the build's `_headers.json` differs.
 *
 * A rollback is `live` with the earlier manifest: its assets are still at the root (it is one of the last ten), so
 * only the entry document changes. `--dry-run` prints what would be written and removed, and writes nothing.
 *
 * The bucket is reached with NEXGILE_DEPLOY_S3_ENDPOINT (empty for AWS), NEXGILE_DEPLOY_S3_REGION and, outside AWS,
 * NEXGILE_DEPLOY_S3_ACCESS_KEY_ID and NEXGILE_DEPLOY_S3_SECRET_ACCESS_KEY; on AWS the deploy role's credentials
 * (GitHub OIDC) come from the environment. --bucket or NEXGILE_DEPLOY_WEB_BUCKET / NEXGILE_DEPLOY_FRAMES_BUCKET
 * name the bucket.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { ASSET_CACHE_CONTROL, DOCUMENT_CACHE_CONTROL, headersForPath } from '../../apps/web/build/security-headers.ts'
import { contentTypeFor } from '../release/publish.ts'
import { S3Store, type ReleaseStore } from '../release/store.ts'
import { readManifest, type ReleaseManifest } from './manifest.ts'
import { ENVIRONMENTS, type Environment } from './web-env.ts'

export const KEEP_RELEASES = 10
export const RELEASES_INDEX = 'releases.json'
/** Build files the CDN never serves (apps/web/scripts/serve-dist.ts's NEVER_SERVED, and source maps). */
const NEVER_UPLOADED = new Set(['_headers.json', 'bundle-report.json'])

export type Site = 'web' | 'frames'
export const ENTRY: Record<Site, string> = { web: 'index.html', frames: 'frame.html' }

export interface UploadItem {
  /** Path inside the build, with `/`. */
  path: string
  contentType: string
  cacheControl: string
  kind: 'asset' | 'file' | 'entry'
}

/** The files of a build to upload, in upload order: hashed assets, other files, the entry document last. */
export function buildFiles(dist: string, site: Site): UploadItem[] {
  if (!existsSync(join(dist, ENTRY[site]))) throw new Error(`${join(dist, ENTRY[site])} not found: is ${dist} a ${site} build?`)
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else files.push(relative(dist, full).split(sep).join('/'))
    }
  }
  walk(dist)
  const items = files
    .filter(path => !NEVER_UPLOADED.has(path) && !path.endsWith('.map') && !path.startsWith('meta/'))
    .map((path): UploadItem => {
      const kind = path === ENTRY[site] ? 'entry' : path.startsWith('assets/') ? 'asset' : 'file'
      return {
        path,
        contentType: path.endsWith('.webmanifest') ? 'application/manifest+json' : path.endsWith('.woff2') ? 'font/woff2' : path.endsWith('.ico') ? 'image/x-icon' : path.endsWith('.wasm') ? 'application/wasm' : contentTypeFor(path),
        cacheControl: kind === 'asset' ? ASSET_CACHE_CONTROL : DOCUMENT_CACHE_CONTROL,
        kind,
      }
    })
  const order = { asset: 0, file: 1, entry: 2 }
  return items.sort((a, b) => order[a.kind] - order[b.kind] || a.path.localeCompare(b.path))
}

export interface LiveRelease {
  sha: string
  env: Environment
  at: string
  /** The asset paths this release uses (assets/…), which stay while it is one of the last KEEP_RELEASES. */
  assets: string[]
}

export interface PublishLog {
  write(line: string): void
}

/** Uploads a build into its release folder. */
export async function stage(store: ReleaseStore, dist: string, prefix: string, site: Site, options: { dryRun?: boolean; log: PublishLog }): Promise<UploadItem[]> {
  if (!/^(web|frames)\/[0-9a-f]{40}\/(staging|production)\/$/.test(prefix)) throw new Error(`--prefix must be web/<sha>/<env>/ or frames/<sha>/<env>/ (got ${prefix})`)
  const items = buildFiles(dist, site)
  for (const item of items) {
    if (!options.dryRun) await store.putFile(`${prefix}${item.path}`, join(dist, ...item.path.split('/')), item)
  }
  options.log.write(`${options.dryRun ? 'Would stage' : 'Staged'} ${items.length} files of ${dist} under ${prefix} on ${store.describe()}`)
  return items
}

function readIndex(text: string | null): LiveRelease[] {
  if (!text) return []
  const data = JSON.parse(text) as { releases?: LiveRelease[] }
  return Array.isArray(data.releases) ? data.releases : []
}

export interface LiveResult {
  written: string[]
  removed: string[]
  kept: LiveRelease[]
}

/**
 * Puts the release of `manifest` live for `env` on `site`: copies from its release folder to the root in upload
 * order, then updates releases.json and removes the assets no kept release uses.
 */
export async function goLive(store: ReleaseStore, manifest: ReleaseManifest, env: Environment, site: Site, options: { keep?: number; dryRun?: boolean; log: PublishLog; now?: () => Date }): Promise<LiveResult> {
  const keep = options.keep ?? KEEP_RELEASES
  const build = site === 'web' ? manifest.web[env] : manifest.frames?.[env]
  if (!build) throw new Error(`the manifest of ${manifest.sha} has no ${site} build for ${env}`)
  const files = await store.read(`${build.prefix}.files.json`)
  if (!files) throw new Error(`${build.prefix} was never staged (no .files.json): stage the build first`)
  const items = JSON.parse(files) as UploadItem[]
  const entry = items.find(item => item.kind === 'entry')
  if (!entry) throw new Error(`${build.prefix} has no ${ENTRY[site]}`)
  const entryText = await store.read(`${build.prefix}${entry.path}`)
  const entrySha = entryText === null ? null : createHash('sha256').update(entryText).digest('hex')
  if (entrySha !== build.indexSha256) throw new Error(`${build.prefix}${entry.path} is not the build the manifest names (SHA-256 ${entrySha ?? 'missing'}, manifest ${build.indexSha256})`)

  const written: string[] = []
  for (const item of items) {
    if (!options.dryRun) await store.copy(`${build.prefix}${item.path}`, item.path, item)
    written.push(item.path)
  }
  const before = readIndex(await store.read(RELEASES_INDEX))
  const release: LiveRelease = {
    sha: manifest.sha,
    env,
    at: (options.now?.() ?? new Date()).toISOString(),
    assets: items.filter(item => item.kind === 'asset').map(item => item.path),
  }
  const kept = [release, ...before.filter(r => r.sha !== manifest.sha)].slice(0, keep)
  const inUse = new Set(kept.flatMap(r => r.assets))
  const removed = [...new Set(before.flatMap(r => r.assets))].filter(path => !inUse.has(path)).sort()
  if (!options.dryRun) {
    await store.putText(RELEASES_INDEX, `${JSON.stringify({ releases: kept }, null, 2)}\n`, { contentType: 'application/json; charset=utf-8', cacheControl: DOCUMENT_CACHE_CONTROL })
    for (const path of removed) await store.remove(path)
  }
  options.log.write(`${options.dryRun ? 'Would put' : 'Put'} ${manifest.sha} live on ${store.describe()} for ${env}: ${written.length} files, ${ENTRY[site]} last; ${kept.length} releases kept, ${removed.length} old assets ${options.dryRun ? 'would be ' : ''}removed`)
  return { written, removed, kept }
}

/** Stages a build and records its file list, which `live` reads. */
export async function stageWithList(store: ReleaseStore, dist: string, prefix: string, site: Site, options: { dryRun?: boolean; log: PublishLog }): Promise<UploadItem[]> {
  const items = await stage(store, dist, prefix, site, options)
  if (!options.dryRun) await store.putText(`${prefix}.files.json`, `${JSON.stringify(items, null, 2)}\n`, { contentType: 'application/json; charset=utf-8', cacheControl: DOCUMENT_CACHE_CONTROL })
  return items
}

/** The headers `_headers.json` gives `path` that the response lacks or differs on. */
export function headerDifferences(table: Record<string, Record<string, string>>, path: string, got: Headers): string[] {
  const want = headersForPath(table, path)
  return Object.entries(want)
    .filter(([name, value]) => got.get(name) !== value)
    .map(([name, value]) => `${path}: ${name} is ${JSON.stringify(got.get(name))}, _headers.json says ${JSON.stringify(value)}`)
}

export async function checkHeaders(baseUrl: string, dist: string, entry: string, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const table = JSON.parse(readFileSync(join(dist, '_headers.json'), 'utf8')) as Record<string, Record<string, string>>
  const problems: string[] = []
  for (const path of ['/', `/${entry}`]) {
    const response = await fetchImpl(new URL(path, baseUrl), { redirect: 'manual', cache: 'no-store' })
    if (response.status !== 200) {
      problems.push(`${path}: status ${response.status}`)
      continue
    }
    await response.arrayBuffer()
    problems.push(...headerDifferences(table, path, response.headers))
  }
  return problems
}

/** The bucket store of NEXGILE_DEPLOY_S3_*; on AWS without keys the SDK's default chain (the OIDC role) is used. */
export function deployStore(bucket: string, env: Record<string, string | undefined> = process.env): S3Store {
  const endpoint = env.NEXGILE_DEPLOY_S3_ENDPOINT?.trim() || undefined
  return new S3Store({
    bucket,
    endpoint,
    region: env.NEXGILE_DEPLOY_S3_REGION?.trim() || (endpoint ? 'auto' : 'us-east-2'),
    accessKeyId: env.NEXGILE_DEPLOY_S3_ACCESS_KEY_ID?.trim() ?? '',
    secretAccessKey: env.NEXGILE_DEPLOY_S3_SECRET_ACCESS_KEY?.trim() ?? '',
    prefix: '',
  })
}

function flagsOf(argv: string[]): Record<string, string | true> {
  const flags: Record<string, string | true> = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument ${arg}`)
    if (arg === '--dry-run') {
      flags['dry-run'] = true
      continue
    }
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`)
    flags[arg.slice(2)] = value
    i++
  }
  return flags
}

export async function main(argv: string[], options: { env?: Record<string, string | undefined>; store?: (bucket: string) => ReleaseStore; out?: (line: string) => void } = {}): Promise<number> {
  const env = options.env ?? process.env
  const out = options.out ?? console.log
  const log = { write: out }
  const [command, ...rest] = argv
  try {
    const flags = flagsOf(rest)
    const need = (name: string): string => {
      const value = flags[name]
      if (typeof value !== 'string' || !value) throw new Error(`--${name} is required`)
      return value
    }
    const dryRun = flags['dry-run'] === true
    const siteOf = (value: string): Site => {
      if (value !== 'web' && value !== 'frames') throw new Error(`--site must be web or frames (got ${value})`)
      return value
    }
    const bucketFor = (site: Site): string => {
      const bucket = (typeof flags.bucket === 'string' && flags.bucket) || env[site === 'web' ? 'NEXGILE_DEPLOY_WEB_BUCKET' : 'NEXGILE_DEPLOY_FRAMES_BUCKET']
      if (!bucket) throw new Error(`no bucket: pass --bucket or set ${site === 'web' ? 'NEXGILE_DEPLOY_WEB_BUCKET' : 'NEXGILE_DEPLOY_FRAMES_BUCKET'}`)
      return bucket
    }
    const storeFor = (site: Site) => (options.store ?? (bucket => deployStore(bucket, env)))(bucketFor(site))
    switch (command) {
      case 'stage': {
        const prefix = need('prefix')
        const site: Site = prefix.startsWith('frames/') ? 'frames' : 'web'
        await stageWithList(storeFor(site), need('dist'), prefix, site, { dryRun, log })
        return 0
      }
      case 'live': {
        const site = siteOf(need('site'))
        const target = need('env')
        if (!(ENVIRONMENTS as readonly string[]).includes(target)) throw new Error(`--env must be staging or production (got ${target})`)
        const keep = typeof flags.keep === 'string' ? Number(flags.keep) : KEEP_RELEASES
        if (!Number.isInteger(keep) || keep < 1) throw new Error('--keep must be a whole number from 1')
        await goLive(storeFor(site), readManifest(need('manifest')), target as Environment, site, { keep, dryRun, log })
        return 0
      }
      case 'check-headers': {
        const entry = typeof flags.entry === 'string' ? flags.entry : 'index.html'
        const problems = await checkHeaders(need('url'), need('dist'), entry)
        for (const problem of problems) console.error(problem)
        out(problems.length ? `${problems.length} header differences on ${flags.url}` : `${flags.url}: every header of _headers.json is served`)
        return problems.length ? 1 : 0
      }
      default:
        throw new Error(`usage: web-publish.ts stage|live|check-headers … (got ${command ?? 'nothing'})`)
    }
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    return 2
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
