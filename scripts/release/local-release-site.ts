#!/usr/bin/env bun
/**
 * The local stack's release site without Docker (DSK-05, DSK-16), for a CI job on Windows, where the stack's containers
 * do not run: SeaweedFS 4.55, the stack's S3 server (infra/compose.yaml `s3`), from its release binary, with the stack's
 * credentials (infra/dev/s3/s3.json) and the release bucket the `release-site` seed makes (nexgile-dev-releases: anyone
 * reads its files, only the stack's key lists or writes). On Linux and macOS the stack's own `s3` service is the same
 * site (docs/release.md "Rehearsing a release on the local stack").
 *
 *   bun scripts/release/local-release-site.ts start --data <dir> [--port 9500] [--github-env <file>]
 *   bun scripts/release/local-release-site.ts stop --data <dir>
 *
 * `start` downloads weed for this machine into <data> (checked against the SHA-256 below; Arm Windows runs the x64
 * build), starts `weed mini` in the background (pid in <data>/weed.pid, log in <data>/weed.log), waits for /healthz,
 * then creates the bucket and checks its reads, listing and writes as the seed does. It prints the settings publish.ts
 * and rollout.ts read, and appends them to --github-env:
 *
 *   NEXGILE_RELEASES_S3_ENDPOINT, NEXGILE_RELEASES_S3_BUCKET, NEXGILE_RELEASES_S3_ACCESS_KEY_ID,
 *   NEXGILE_RELEASES_S3_SECRET_ACCESS_KEY, NEXGILE_SITE_URL (the bucket's URL: what an installed app updates from)
 *
 * The key is the stack's fixed development key; nothing here is a secret.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { applyReleaseSite, DEFAULT_RELEASES_BUCKET, type ReleaseSiteSettings } from '../../infra/dev/seed/release-site.ts'
import { objectStorageClient } from '../../infra/dev/seed/object-storage-buckets.ts'

const REPO_ROOT = resolve(import.meta.dir, '..', '..')
export const SEAWEEDFS_VERSION = '4.55'

/** The release binaries this runs, by archive name, with their SHA-256 (from the 4.55 release, checked 2026-12-10). */
export const WEED_ARCHIVES: Record<string, { archive: string; sha256: string; binary: string }> = {
  'win32-x64': { archive: 'windows_amd64.zip', sha256: '12dac2e97997aafb423e9cca3e4d6c9420eacac0291470c7a8b720b6c621f3f2', binary: 'weed.exe' },
  // Windows on Arm runs the x64 build (SeaweedFS publishes no Windows Arm build)
  'win32-arm64': { archive: 'windows_amd64.zip', sha256: '12dac2e97997aafb423e9cca3e4d6c9420eacac0291470c7a8b720b6c621f3f2', binary: 'weed.exe' },
  'linux-x64': { archive: 'linux_amd64.tar.gz', sha256: 'f156c609eeaf9e5fcfeea33fd70411222005f83760aa95893c9d58eff006b45c', binary: 'weed' },
}

export const ACCESS_KEY_ID = 'nexgile'
export const SECRET_ACCESS_KEY = 'nexgile-dev-s3'

export function weedArchiveFor(platform: string, arch: string): { archive: string; sha256: string; binary: string; url: string } {
  const entry = WEED_ARCHIVES[`${platform}-${arch}`]
  if (!entry) throw new Error(`No pinned SeaweedFS ${SEAWEEDFS_VERSION} build for ${platform}-${arch}; use the local stack's s3 service (bun run cloud-dev:up)`)
  return { ...entry, url: `https://github.com/seaweedfs/seaweedfs/releases/download/${SEAWEEDFS_VERSION}/${entry.archive}` }
}

/** `weed mini`'s arguments: the stack's s3 service's, with the S3 API on `port` and the data in `data`. */
export function weedArgs(data: string, port: number, config: string): string[] {
  return ['mini', `-dir=${join(data, 'store')}`, `-s3.port=${port}`, `-s3.config=${config}`, '-ip=127.0.0.1', '-ip.bind=127.0.0.1', '-master.telemetry=false']
}

/** The settings publish.ts and rollout.ts read for this site, as KEY=value lines. */
export function siteEnv(port: number, bucket = DEFAULT_RELEASES_BUCKET): Record<string, string> {
  const endpoint = `http://127.0.0.1:${port}`
  return {
    NEXGILE_RELEASES_S3_ENDPOINT: endpoint,
    NEXGILE_RELEASES_S3_BUCKET: bucket,
    NEXGILE_RELEASES_S3_ACCESS_KEY_ID: ACCESS_KEY_ID,
    NEXGILE_RELEASES_S3_SECRET_ACCESS_KEY: SECRET_ACCESS_KEY,
    NEXGILE_SITE_URL: `${endpoint}/${encodeURIComponent(bucket)}`,
  }
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

/** Download and unpack weed into `data` (once), checked against its pinned SHA-256. Returns the binary's path. */
async function fetchWeed(data: string): Promise<string> {
  const want = weedArchiveFor(process.platform, process.arch)
  const binary = join(data, want.binary)
  if (existsSync(binary)) return binary
  const archive = join(data, want.archive)
  if (!existsSync(archive) || sha256(archive) !== want.sha256) {
    const response = await fetch(want.url)
    if (!response.ok) throw new Error(`Downloading ${want.url} failed: HTTP ${response.status}`)
    writeFileSync(archive, Buffer.from(await response.arrayBuffer()))
  }
  const got = sha256(archive)
  if (got !== want.sha256) throw new Error(`${want.archive} has SHA-256 ${got}, expected ${want.sha256}`)
  // Windows 10 and later have tar (bsdtar), which unpacks a zip too. Named by its path there: in a workflow's bash
  // step Git for Windows' GNU tar comes first on PATH and reads "D:\..." as a host ("Cannot connect to D:").
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar'
  const unpack = spawnSync(tar, ['-xf', archive, '-C', data], { encoding: 'utf-8' })
  if (unpack.status !== 0) throw new Error(`Unpacking ${archive} failed:\n${unpack.stderr}`)
  if (!existsSync(binary)) throw new Error(`${want.archive} has no ${want.binary}`)
  return binary
}

async function waitForHealth(port: number, log: string, timeoutMs = 120_000): Promise<void> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    const ok = await fetch(`http://127.0.0.1:${port}/healthz`, { signal: AbortSignal.timeout(2_000) }).then(r => r.ok).catch(() => false)
    if (ok) return
    await Bun.sleep(1_000)
  }
  const tail = existsSync(log) ? readFileSync(log, 'utf-8').split('\n').slice(-30).join('\n') : '(no log)'
  throw new Error(`SeaweedFS did not answer on http://127.0.0.1:${port}/healthz within ${timeoutMs / 1000} s. Its log ends:\n${tail}`)
}

export async function start(data: string, port: number, out: (line: string) => void): Promise<Record<string, string>> {
  mkdirSync(data, { recursive: true })
  const weed = await fetchWeed(data)
  const config = join(data, 's3.json')
  copyFileSync(join(REPO_ROOT, 'infra', 'dev', 's3', 's3.json'), config)
  mkdirSync(join(data, 'store'), { recursive: true })
  const log = join(data, 'weed.log')
  const fd = openSync(log, 'a')
  const child = spawn(weed, weedArgs(data, port, config), { detached: true, stdio: ['ignore', fd, fd], windowsHide: true })
  child.unref()
  writeFileSync(join(data, 'weed.pid'), String(child.pid))
  out(`SeaweedFS ${SEAWEEDFS_VERSION} (pid ${child.pid}) starting on http://127.0.0.1:${port}, log ${log}`)
  await waitForHealth(port, log)

  const env = siteEnv(port)
  const settings: ReleaseSiteSettings = { endpoint: env.NEXGILE_RELEASES_S3_ENDPOINT!, bucket: env.NEXGILE_RELEASES_S3_BUCKET!, siteUrl: env.NEXGILE_SITE_URL! }
  const client = objectStorageClient({ OBJECT_STORAGE_ENDPOINT: settings.endpoint, OBJECT_STORAGE_ACCESS_KEY_ID: ACCESS_KEY_ID, OBJECT_STORAGE_SECRET_ACCESS_KEY: SECRET_ACCESS_KEY })
  // The S3 gateway can answer /healthz a moment before it takes requests
  for (let attempt = 1; ; attempt++) {
    try {
      await applyReleaseSite(client, settings, out)
      break
    } catch (error) {
      if (attempt >= 10) throw error
      await Bun.sleep(2_000)
    }
  }
  return env
}

export function stop(data: string, out: (line: string) => void): void {
  const pidFile = join(data, 'weed.pid')
  if (!existsSync(pidFile)) {
    out(`No SeaweedFS started from ${data}`)
    return
  }
  const pid = Number(readFileSync(pidFile, 'utf-8').trim())
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore' })
    else process.kill(-pid, 'SIGTERM')
  } catch {
    // gone already
  }
  rmSync(pidFile, { force: true })
  out(`Stopped SeaweedFS (pid ${pid})`)
}

export async function main(argv: string[], out: (line: string) => void = console.log): Promise<number> {
  const [command, ...rest] = argv
  const valueOf = (flag: string) => {
    const i = rest.indexOf(flag)
    return i >= 0 ? rest[i + 1] : undefined
  }
  try {
    const data = valueOf('--data')
    if (!data || (command !== 'start' && command !== 'stop')) {
      throw new Error('Usage: bun scripts/release/local-release-site.ts start --data <dir> [--port 9500] [--github-env <file>] | stop --data <dir>')
    }
    if (command === 'stop') {
      stop(resolve(data), out)
      return 0
    }
    const port = Number(valueOf('--port') ?? '9500')
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Not a port: ${valueOf('--port')}`)
    const env = await start(resolve(data), port, out)
    const lines = Object.entries(env).map(([k, v]) => `${k}=${v}`)
    for (const line of lines) out(line)
    const githubEnv = valueOf('--github-env')
    if (githubEnv) appendFileSync(githubEnv, `${lines.join('\n')}\n`)
    return 0
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    return 1
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
