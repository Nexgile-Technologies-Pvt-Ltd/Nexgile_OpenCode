#!/usr/bin/env bun
/**
 * Staged rollout and the way back (DSK-05; docs/release.md "Staged rollout" and "A bad release").
 *
 *   bun run release:rollout <version> --percent <0-100> [--channel stable|beta] [--edition standard|taa]
 *       [--dry-run <dir>] [--summary <file>]
 *   bun run release:rollout <version> --point-latest-to <previous> [--channel stable|beta] [--edition standard|taa]
 *       [--dry-run <dir>] [--summary <file>]
 *
 * --percent          Sets `stagingPercentage` in the channel's feeds (latest-mac.yml, latest.yml, latest-linux.yml and
 *                    latest-linux-arm64.yml in releases/latest/ for stable, releases/beta/ for beta, under
 *                    releases/taa/ for --edition taa): electron-updater offers <version> only to that share of
 *                    installs (by the random ID in <userData>/.updaterId). 100 removes the field (every install),
 *                    0 halts the release (no install starts a new download). Refused unless every feed of the
 *                    channel serves <version>. releases/<version>/ is never changed, so Settings > install a
 *                    different version is never held back.
 * --point-latest-to  The way back: copies the installers, feeds, manifest.json, SHA256SUMS and its signature of the
 *                    published releases/<previous>/ into the channel folder (server-side copies, installers first),
 *                    so new installs and installs older than <previous> get <previous>. Installs already on
 *                    <version> stay on it: electron-updater never downgrades by itself (allowDowngrade is false);
 *                    their users can go back in Settings > install a different version. <version> is the release
 *                    taken back: every feed of the channel must serve it (or, on a re-run, <previous> already).
 *
 * On the stable channel a change also applies to releases/beta/ while its feeds serve the same version: a stable
 * release that is the newest of all is published to both (publish.ts), so a halt stops beta installs too.
 *
 * Before and after values are printed, and written as a Markdown table to --summary (default $GITHUB_STEP_SUMMARY).
 * --dry-run <dir> works on a local folder laid out like the bucket (a publish.ts --dry-run folder); without it the
 * bucket of NEXGILE_RELEASES_S3_* is changed, as .github/workflows/rollout.yml does.
 */
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { FEED_FILES, parseFeed, SEMVER, setStagingPercentage, stagingPercentageOf, stringifyFeed, type UpdateFeed } from './feed'
import { parseSha256Sums } from './github-release'
import { CACHE_NONE, CACHE_SHORT, contentTypeFor, parseRolloutPercent, RELEASE_KEY_FILE, type ReleaseChannel } from './publish'
import { DirectoryStore, S3Store, s3ConfigFromEnv, type ReleaseStore } from './store'
import { editionReleasesFolder } from '../../packages/shared/src/nexgile-services'
import type { NexgileEdition } from '../../packages/shared/src/config/taa'
import { parseVersionsIndex } from '../../packages/shared/src/version/manifest'

/** The feed files a channel folder serves, one per platform (and Linux architecture). */
export const CHANNEL_FEEDS = Object.keys(FEED_FILES)

/**
 * The signature files published next to SHA256SUMS: publish.ts addChecksumSignature (OpenPGP, for people) and
 * addUpdateSignature (Ed25519, for the app, DSK-15). The app reads the one of releases/<version>/, but the channel
 * folder keeps a matching copy.
 */
const SIGNATURE_FILES = ['SHA256SUMS.asc', RELEASE_KEY_FILE, 'SHA256SUMS.sig']

/** The folder the installs of a channel read: releases/latest/ (stable) or releases/beta/, under releases/taa/ for TAA. */
export function channelFolder(edition: NexgileEdition, channel: ReleaseChannel): string {
  return `${editionReleasesFolder(edition)}/${channel === 'stable' ? 'latest' : 'beta'}`
}

export interface ChannelFeed {
  /** The object key, e.g. releases/latest/latest.yml. */
  key: string
  /** The feed file name, e.g. latest.yml. */
  name: string
  feed: UpdateFeed
}

/** The feeds of a folder; those not published are left out. A feed that is not a valid feed is an error. */
export async function readFeeds(store: ReleaseStore, folder: string): Promise<ChannelFeed[]> {
  const feeds: ChannelFeed[] = []
  for (const name of CHANNEL_FEEDS) {
    const key = `${folder}/${name}`
    const text = await store.read(key)
    if (text === null) continue
    feeds.push({ key, name, feed: parseFeed(text, key) })
  }
  return feeds
}

/** A share as people read it: `25%`, or `100% (no field)` for a feed every install is offered. */
export function percentLabel(percent: number | null): string {
  return percent === null ? '100% (no field)' : `${percent}%`
}

export interface FeedChange {
  key: string
  before: number | null
  after: number | null
  /** False when the feed already had the share asked for (nothing was written). */
  written: boolean
}

export interface RolloutResult {
  version: string
  channel: ReleaseChannel
  edition: NexgileEdition
  percent: number
  changes: FeedChange[]
  /** What was left alone, and why (a platform with no feed, releases/beta/ serving another version). */
  notes: string[]
}

export interface RolloutOptions {
  version: string
  percent: number
  channel?: ReleaseChannel
  edition?: NexgileEdition
  log?: (line: string) => void
}

/** What a folder's feeds serve: `releases/latest/ serves 1.2.0`, or each feed when they disagree. */
function servesText(folder: string, feeds: readonly ChannelFeed[], all: readonly ChannelFeed[]): string {
  const versions = [...new Set(feeds.map(f => f.feed.version))]
  if (versions.length === 1 && feeds.length === all.length) return `${folder}/ serves ${versions[0]}`
  return feeds.map(f => `${f.key} serves ${f.feed.version}`).join(', ')
}

function channelName(channel: ReleaseChannel, edition: NexgileEdition): string {
  return `the ${channel} channel${edition === 'taa' ? ' of the TAA edition' : ''}`
}

/** The feeds of beta/ that follow a change of the stable channel: those serving one of `versions`. */
async function betaFollowers(store: ReleaseStore, edition: NexgileEdition, versions: readonly string[], notes: string[]): Promise<ChannelFeed[]> {
  const folder = channelFolder(edition, 'beta')
  const feeds = await readFeeds(store, folder)
  const following = feeds.filter(f => versions.includes(f.feed.version))
  const others = [...new Set(feeds.filter(f => !versions.includes(f.feed.version)).map(f => f.feed.version))]
  if (others.length) notes.push(`${folder}/ serves ${others.join(', ')}${following.length ? ' in some feeds' : ''}; those feeds are left as they are`)
  return following
}

/** Set the share of installs the channel offers `version` to (step 1 of DSK-05). See the file header. */
export async function setRollout(store: ReleaseStore, options: RolloutOptions): Promise<RolloutResult> {
  const { version, percent } = options
  const channel = options.channel ?? 'stable'
  const edition = options.edition ?? 'standard'
  const log = options.log ?? (() => {})
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new Error(`The share must be a whole number from 0 to 100 (got ${percent})`)

  const folder = channelFolder(edition, channel)
  const feeds = await readFeeds(store, folder)
  if (feeds.length === 0) throw new Error(`${folder}/ has no update feed: nothing is published to ${channelName(channel, edition)}`)
  const other = feeds.filter(f => f.feed.version !== version)
  if (other.length) {
    throw new Error(`A rollout applies only to the version ${channelName(channel, edition)} serves: ${servesText(folder, other, feeds)}, not ${version}`)
  }

  const notes: string[] = []
  for (const name of CHANNEL_FEEDS) {
    if (!feeds.some(f => f.name === name)) notes.push(`${folder}/${name} is not published (no ${FEED_FILES[name]!.platform}${FEED_FILES[name]!.arch ? ` ${FEED_FILES[name]!.arch}` : ''} build), so there is nothing to change`)
  }
  const targets = [...feeds, ...(channel === 'stable' ? await betaFollowers(store, edition, [version], notes) : [])]

  const after = percent >= 100 ? null : percent
  const changes: FeedChange[] = []
  for (const { key, name, feed } of targets) {
    const before = stagingPercentageOf(feed)
    // A field electron-updater cannot read counts as no field; it is rewritten either way
    const written = before !== after || (after === null && feed.stagingPercentage !== undefined)
    if (written) {
      await store.putText(key, stringifyFeed(setStagingPercentage(feed, after)), { contentType: contentTypeFor(name), cacheControl: CACHE_NONE })
    }
    changes.push({ key, before, after, written })
    log(`${key} (${version}): ${percentLabel(before)} -> ${percentLabel(after)}${written ? '' : ' (unchanged)'}`)
  }
  for (const note of notes) log(note)
  return { version, channel, edition, percent, changes, notes }
}

export interface PointResult {
  /** The release taken back. */
  version: string
  /** The release the channel serves now. */
  target: string
  channel: ReleaseChannel
  edition: NexgileEdition
  /** The folders changed: the channel's, and releases/beta/ when it followed. */
  folders: string[]
  /** Keys written from releases/<target>/, in the order they were copied. */
  copied: string[]
  /** Feeds <target> has no counterpart of, left serving <version> at 0%. */
  halted: string[]
  /** Signature files removed because <target> has none (they signed another SHA256SUMS). */
  removed: string[]
  notes: string[]
}

export interface PointOptions {
  version: string
  target: string
  channel?: ReleaseChannel
  edition?: NexgileEdition
  log?: (line: string) => void
}

/** Point the channel at an earlier published release (step 4 of DSK-05). See the file header. */
export async function pointChannelTo(store: ReleaseStore, options: PointOptions): Promise<PointResult> {
  const { version, target } = options
  const channel = options.channel ?? 'stable'
  const edition = options.edition ?? 'standard'
  const log = options.log ?? (() => {})
  const root = editionReleasesFolder(edition)
  if (target === version) throw new Error(`--point-latest-to names ${version} itself: name the earlier release the channel should serve instead`)

  // The target must be a whole, listed release of the channel
  const indexText = await store.read(`${root}/versions.json`)
  let index: unknown = { versions: [] }
  if (indexText) {
    try {
      index = JSON.parse(indexText)
    } catch {
      throw new Error(`${root}/versions.json is not valid JSON; fix it first`)
    }
  }
  const entry = parseVersionsIndex(index).find(v => v.version === target)
  if (!entry) throw new Error(`${target} is not listed in ${root}/versions.json: only a published release can be pointed at`)
  if (channel === 'stable' && entry.channel === 'beta') throw new Error(`${target} is a beta release: the stable channel cannot serve it`)

  const source = `${root}/${target}`
  const manifestText = await store.read(`${source}/manifest.json`)
  if (manifestText === null) throw new Error(`${source}/manifest.json does not exist`)
  let manifestVersion: unknown
  try {
    manifestVersion = (JSON.parse(manifestText) as { version?: unknown }).version
  } catch {
    throw new Error(`${source}/manifest.json is not valid JSON`)
  }
  if (manifestVersion !== target) throw new Error(`${source}/manifest.json is for version ${String(manifestVersion)}, not ${target}`)
  const sumsText = await store.read(`${source}/SHA256SUMS`)
  if (sumsText === null) throw new Error(`${source}/SHA256SUMS does not exist`)
  const binaries = parseSha256Sums(sumsText).map(entry => entry.name)
  const sourceFeeds = await readFeeds(store, source)
  if (sourceFeeds.length === 0) throw new Error(`${source}/ has no update feed`)
  const problems: string[] = []
  for (const { key, feed } of sourceFeeds) {
    if (feed.version !== target) problems.push(`${key} is for version ${feed.version}`)
    for (const file of feed.files) if (!binaries.includes(file.url)) problems.push(`${key} lists ${file.url}, which ${source}/SHA256SUMS does not`)
  }
  for (const name of binaries) if (!(await store.exists(`${source}/${name}`))) problems.push(`${source}/${name} is missing`)
  if (problems.length) throw new Error(`${source}/ is not a whole release:\n  ${problems.join('\n  ')}`)
  const signatures: string[] = []
  for (const name of SIGNATURE_FILES) if (await store.exists(`${source}/${name}`)) signatures.push(name)

  // The channel must serve the release taken back (or already the target, when a run is repeated)
  const folder = channelFolder(edition, channel)
  const channelFeeds = await readFeeds(store, folder)
  if (channelFeeds.length === 0) throw new Error(`${folder}/ has no update feed: nothing is published to ${channelName(channel, edition)}`)
  const strangers = channelFeeds.filter(f => f.feed.version !== version && f.feed.version !== target)
  if (strangers.length) {
    throw new Error(`${channelName(channel, edition)} does not serve ${version}: ${servesText(folder, strangers, channelFeeds)}`)
  }

  const notes: string[] = []
  const folders: Array<{ folder: string; feeds: ChannelFeed[] }> = [{ folder, feeds: channelFeeds }]
  if (channel === 'stable') {
    const following = await betaFollowers(store, edition, [version, target], notes)
    if (following.length) folders.push({ folder: channelFolder(edition, 'beta'), feeds: following })
  }

  const copied: string[] = []
  const halted: string[] = []
  const removed: string[] = []
  const copy = async (name: string, to: string, cacheControl: string) => {
    await store.copy(`${source}/${name}`, `${to}/${name}`, { contentType: contentTypeFor(name), cacheControl })
    copied.push(`${to}/${name}`)
  }
  for (const { folder: to, feeds } of folders) {
    log(`Pointing ${to}/ at ${target} (was ${version})`)
    // A platform the earlier release has no build for keeps the feed of <version>, halted
    for (const { key, name, feed } of feeds) {
      if (sourceFeeds.some(f => f.name === name) || feed.version !== version) continue
      await store.putText(key, stringifyFeed(setStagingPercentage(feed, 0)), { contentType: contentTypeFor(name), cacheControl: CACHE_NONE })
      halted.push(key)
      log(`  ${key}: ${target} has no such feed; it keeps ${version}, halted at 0%`)
    }
    // Installers before the feeds that point at them, as publish.ts does
    for (const name of binaries) await copy(name, to, CACHE_SHORT)
    for (const { name } of sourceFeeds) await copy(name, to, CACHE_NONE)
    await copy('manifest.json', to, CACHE_NONE)
    await copy('SHA256SUMS', to, CACHE_NONE)
    for (const name of SIGNATURE_FILES) {
      if (signatures.includes(name)) await copy(name, to, CACHE_NONE)
      else if ((name === 'SHA256SUMS.asc' || name === 'SHA256SUMS.sig') && (await store.exists(`${to}/${name}`))) {
        await store.remove(`${to}/${name}`)
        removed.push(`${to}/${name}`)
        log(`  ${to}/${name} removed: ${target} is not signed, and it signed the SHA256SUMS of another release`)
      }
    }
    log(`  ${binaries.length} installers and blockmaps, ${sourceFeeds.length} feeds, manifest.json, SHA256SUMS${signatures.length ? ` and ${signatures.join(', ')}` : ''} copied from ${source}/`)
  }
  for (const note of notes) log(note)
  return { version, target, channel, edition, folders: folders.map(f => f.folder), copied, halted, removed, notes }
}

/** The job summary of a rollout change. */
export function rolloutSummary(result: RolloutResult, dryRun: boolean): string {
  return [
    `### ${dryRun ? 'Dry run: ' : ''}Nexgile Code ${result.version} offered to ${percentLabel(result.percent >= 100 ? null : result.percent)} of installs on ${channelName(result.channel, result.edition)}`,
    '',
    '| Feed | Before | After |',
    '|---|---|---|',
    ...result.changes.map(c => `| \`${c.key}\` | ${percentLabel(c.before)} | ${percentLabel(c.after)}${c.written ? '' : ' (unchanged)'} |`),
    '',
    ...result.notes.map(note => `- ${note}`),
    ...(result.notes.length ? [''] : []),
  ].join('\n')
}

/** The job summary of pointing a channel at an earlier release. */
export function pointSummary(result: PointResult, dryRun: boolean): string {
  return [
    `### ${dryRun ? 'Dry run: the' : 'The'} ${channelName(result.channel, result.edition).slice('the '.length)} serves Nexgile Code ${result.target} instead of ${result.version}`,
    '',
    '| Folder | Files copied from the earlier release |',
    '|---|---|',
    ...result.folders.map(folder => `| \`${folder}/\` | ${result.copied.filter(key => key.startsWith(`${folder}/`)).length} |`),
    '',
    ...result.halted.map(key => `- \`${key}\` still names ${result.version} (${result.target} has no such feed), halted at 0%`),
    ...result.removed.map(key => `- \`${key}\` removed (${result.target} is not signed)`),
    ...result.notes.map(note => `- ${note}`),
    `- Installs already on ${result.version} stay on it; their users can go back in Settings > install a different version. Publish a fix with a higher version to reach them.`,
    '',
  ].join('\n')
}

export interface RolloutArgs {
  version: string
  percent?: number
  pointLatestTo?: string
  channel: ReleaseChannel
  edition: NexgileEdition
  dryRun?: string
  summary?: string
}

function releaseVersion(value: string, what: string): string {
  const version = value.trim().replace(/^v/, '')
  if (!SEMVER.test(version)) throw new Error(`${what} must be a version such as 0.16.0 (got ${JSON.stringify(value)})`)
  return version
}

export function parseRolloutArgs(argv: string[]): RolloutArgs {
  let version: string | undefined
  const args: Partial<RolloutArgs> = { channel: 'stable', edition: 'standard' }
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i]!
    const [flag, inline] = raw.startsWith('--') && raw.includes('=') ? [raw.slice(0, raw.indexOf('=')), raw.slice(raw.indexOf('=') + 1)] : [raw, undefined]
    const value = () => {
      const v = inline ?? argv[++i]
      if (v === undefined || v === '') throw new Error(`${flag} needs a value`)
      return v
    }
    switch (flag) {
      case '--percent': args.percent = parseRolloutPercent(value(), '--percent'); break
      case '--point-latest-to': args.pointLatestTo = releaseVersion(value(), '--point-latest-to'); break
      case '--dry-run': args.dryRun = value(); break
      case '--summary': args.summary = value(); break
      case '--channel': {
        const channel = value()
        if (channel !== 'stable' && channel !== 'beta') throw new Error('--channel must be stable or beta')
        args.channel = channel
        break
      }
      case '--edition': {
        const edition = value()
        if (edition !== 'standard' && edition !== 'taa') throw new Error('--edition must be standard or taa')
        args.edition = edition
        break
      }
      default:
        if (flag.startsWith('-') || version !== undefined) throw new Error(`Unknown option ${raw}`)
        version = releaseVersion(flag, 'The version')
    }
  }
  if (!version) throw new Error('Name the version the channel serves, for example: release:rollout 0.16.0 --percent 25')
  if ((args.percent === undefined) === (args.pointLatestTo === undefined)) throw new Error('Pass either --percent <0-100> or --point-latest-to <version>')
  return { ...args, version } as RolloutArgs
}

const USAGE = 'usage: bun run release:rollout <version> (--percent <0-100> | --point-latest-to <version>) [--channel stable|beta] [--edition standard|taa] [--dry-run <dir>] [--summary <file>]'

export async function main(
  argv: string[],
  env: Record<string, string | undefined> = process.env,
  deps: { store?: ReleaseStore; out?: (line: string) => void; err?: (line: string) => void } = {},
): Promise<number> {
  const out = deps.out ?? (line => console.log(line))
  const err = deps.err ?? (line => console.error(line))
  let args: RolloutArgs
  try {
    args = parseRolloutArgs(argv)
  } catch (error) {
    err(`release:rollout: ${error instanceof Error ? error.message : String(error)}`)
    err(USAGE)
    return 2
  }
  try {
    const store = deps.store ?? (args.dryRun ? new DirectoryStore(resolve(args.dryRun)) : new S3Store(s3ConfigFromEnv(env)))
    out(`${args.dryRun ? 'Dry run: changing' : 'Changing'} ${store.describe()}`)
    const summaryFile = args.summary ?? env.GITHUB_STEP_SUMMARY
    let summary: string
    if (args.percent !== undefined) {
      const result = await setRollout(store, { version: args.version, percent: args.percent, channel: args.channel, edition: args.edition, log: out })
      summary = rolloutSummary(result, !!args.dryRun)
    } else {
      const result = await pointChannelTo(store, { version: args.version, target: args.pointLatestTo!, channel: args.channel, edition: args.edition, log: out })
      summary = pointSummary(result, !!args.dryRun)
    }
    if (summaryFile) appendFileSync(summaryFile, summary)
    return 0
  } catch (error) {
    err(`release:rollout refused: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
}

if (import.meta.main) void main(process.argv.slice(2)).then(code => process.exit(code))
