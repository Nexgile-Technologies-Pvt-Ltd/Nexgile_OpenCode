#!/usr/bin/env bun
/**
 * The runner image's size record (RUN-02): measures the uncompressed size of each platform's image and
 * compares it with infra/runner/image-size.json, failing when an image is more than the budget (10%) larger.
 *
 *   bun infra/runner/check-image-size.ts linux/amd64=nexgile/cloud-runner:dev [linux/arm64=<image>]... [--write]
 *
 * The size is the sum of the image's layers as `docker history` reports them (uncompressed, the same with
 * Docker's classic store and with the containerd store, whose `docker image inspect` size also counts the
 * compressed blobs). Each image must be in the local store (`--load`) and be of the platform it is given for.
 * `--write` records the measured sizes instead of comparing (after a change that is meant to grow the
 * image, or when a platform has no record yet), with the date and the commit checked out.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const RECORD_PATH = join(import.meta.dir, 'image-size.json')

export interface PlatformSize {
  /** Uncompressed bytes: the sum of the image's layers. */
  bytes: number
  /** The day it was recorded, YYYY-MM-DD. */
  recorded: string
  /** `git rev-parse HEAD` when it was recorded: the commit the change that records it was made on. */
  revision: string
}

export interface SizeRecord {
  /** How much larger than the record an image may be, in percent. */
  budgetPercent: number
  platforms: Record<string, PlatformSize>
}

export interface Comparison {
  platform: string
  bytes: number
  recorded?: number
  /** Growth over the record, in percent (negative when smaller). */
  changePercent?: number
  ok: boolean
  message: string
}

/** Bytes from `docker history --human=false --format '{{.Size}}'`: one number per layer. */
export function sumLayerSizes(output: string): number {
  let total = 0
  for (const line of output.split('\n')) {
    const value = line.trim()
    if (!value) continue
    if (!/^\d+$/.test(value)) throw new Error(`docker history printed a size that is not a number of bytes: ${value}`)
    total += Number(value)
  }
  return total
}

export function formatBytes(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${(bytes / 1e6).toFixed(1)} MB`
}

export function compareSize(record: SizeRecord, platform: string, bytes: number): Comparison {
  const recorded = record.platforms[platform]?.bytes
  if (recorded === undefined) {
    return { platform, bytes, ok: false, message: `${platform}: ${formatBytes(bytes)}, but no size is recorded for it; run with --write to record it` }
  }
  const changePercent = ((bytes - recorded) / recorded) * 100
  const change = `${changePercent >= 0 ? '+' : ''}${changePercent.toFixed(1)}%`
  const allowed = Math.floor(recorded * (1 + record.budgetPercent / 100))
  const ok = bytes <= allowed
  const message = ok
    ? `${platform}: ${formatBytes(bytes)} (${bytes} bytes; recorded ${formatBytes(recorded)}, ${change}, budget +${record.budgetPercent}%)`
    : `${platform}: ${formatBytes(bytes)} (${bytes} bytes) is ${change} over the recorded ${formatBytes(recorded)}, ` +
      `${bytes - allowed} byte${bytes - allowed === 1 ? '' : 's'} more than the +${record.budgetPercent}% budget allows (${allowed} bytes). ` +
      'Make the image smaller, or if the growth is meant, record the new size with --write and say why in the commit.'
  return { platform, bytes, recorded, changePercent, ok, message }
}

export function updateRecord(record: SizeRecord, measured: Record<string, number>, revision: string, today: string): SizeRecord {
  const platforms = { ...record.platforms }
  for (const [platform, bytes] of Object.entries(measured)) platforms[platform] = { bytes, recorded: today, revision }
  const sorted = Object.fromEntries(Object.entries(platforms).sort(([a], [b]) => a.localeCompare(b)))
  return { budgetPercent: record.budgetPercent, platforms: sorted }
}

export function readRecord(path = RECORD_PATH): SizeRecord {
  if (!existsSync(path)) return { budgetPercent: 10, platforms: {} }
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as SizeRecord
  if (typeof parsed.budgetPercent !== 'number' || parsed.budgetPercent <= 0 || !parsed.platforms || typeof parsed.platforms !== 'object') {
    throw new Error(`${path}: needs a positive budgetPercent and a platforms object`)
  }
  return parsed
}

/** `linux/amd64=nexgile/cloud-runner:dev` → its platform and image. */
export function parseTarget(arg: string): { platform: string; image: string } {
  const at = arg.indexOf('=')
  const platform = at > 0 ? arg.slice(0, at) : ''
  const image = at > 0 ? arg.slice(at + 1) : ''
  if (!/^linux\/(amd64|arm64)$/.test(platform) || !image) throw new Error(`"${arg}" is not <platform>=<image> with platform linux/amd64 or linux/arm64`)
  return { platform, image }
}

/** `docker history`'s arguments for an image of the given platform. */
export function historyArgs(platform: string, image: string, withPlatform: boolean): string[] {
  return ['history', ...(withPlatform ? ['--platform', platform] : []), '--human=false', '--format', '{{.Size}}', image]
}

function run(args: string[]) {
  const result = spawnSync('docker', args, { encoding: 'utf8' })
  if (result.error) throw new Error(`docker ${args[0]}: ${result.error.message}`)
  return { status: result.status, stdout: result.stdout, stderr: (result.stderr || '').trim() }
}

function docker(args: string[]): string {
  const result = run(args)
  if (result.status !== 0) throw new Error(`docker ${args.join(' ')}: ${result.stderr.split('\n')[0]}`)
  return result.stdout
}

function measure(platform: string, image: string): number {
  const actual = docker(['image', 'inspect', '--format', '{{.Os}}/{{.Architecture}}', image]).trim()
  if (actual !== platform) throw new Error(`${image} is ${actual}, not ${platform}`)
  // With the containerd store, `docker history` reports a layer's size only once the image is unpacked, which
  // Docker does not always do for an image of another platform; creating a container (never started) unpacks it.
  const container = docker(['create', '--platform', platform, image]).trim()
  docker(['rm', container])
  // There, the history of an image that is not of this machine's platform also lists every layer as 0 bytes
  // unless the platform is named; Docker before 28 has no --platform here, and its classic store keeps one
  // platform per image, so it is left out there.
  let history = run(historyArgs(platform, image, true))
  if (history.status !== 0 && /unknown flag: --platform/.test(history.stderr)) history = run(historyArgs(platform, image, false))
  if (history.status !== 0) throw new Error(`docker history ${image}: ${history.stderr.split('\n')[0]}`)
  const bytes = sumLayerSizes(history.stdout)
  if (bytes === 0) throw new Error(`docker history reported no layer sizes for ${image} (${platform})`)
  return bytes
}

function main(argv: string[]): number {
  const write = argv.includes('--write')
  const targets = argv.filter(arg => arg !== '--write').map(parseTarget)
  if (targets.length === 0) {
    console.error('usage: bun infra/runner/check-image-size.ts linux/amd64=<image> [linux/arm64=<image>]... [--write]')
    return 2
  }
  const record = readRecord()
  const measured: Record<string, number> = {}
  for (const { platform, image } of targets) measured[platform] = measure(platform, image)

  if (write) {
    const revision = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim() || 'unknown'
    const next = updateRecord(record, measured, revision, new Date().toISOString().slice(0, 10))
    writeFileSync(RECORD_PATH, `${JSON.stringify(next, null, 2)}\n`)
    for (const [platform, bytes] of Object.entries(measured)) console.log(`recorded ${platform}: ${formatBytes(bytes)} (${bytes} bytes)`)
    return 0
  }
  let failed = 0
  for (const [platform, bytes] of Object.entries(measured)) {
    const result = compareSize(record, platform, bytes)
    console.log(`${result.ok ? 'OK  ' : 'FAIL'} ${result.message}`)
    if (!result.ok) failed++
  }
  return failed === 0 ? 0 : 1
}

if (import.meta.main) {
  try {
    process.exit(main(process.argv.slice(2)))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(2)
  }
}
