/**
 * Where plugins stand (CTL-14): a repository that the organisation has connected, read with its connection, or one that everybody can read. An administrator
 * who names an address allows it with that. Nothing of a repository is run: its files are listed and read over Git (studio/skills/place.ts).
 */
import { createHash } from 'node:crypto'
import { posix } from 'node:path'
import { ORG_PLUGIN_LIMITS as L } from '@nexgile/platform-client'
import { MARKETPLACE_MANIFEST_FILE, type MarketplaceManifest, type MarketplacePlugin, parseMarketplaceManifest } from '@nexgile/shared/marketplaces/manifest'
import { type PluginFile, PluginBundleError, pluginFolderIn } from '@nexgile/shared/plugins/bundle'
import { SKIPPED_PLUGIN_ENTRIES } from '@nexgile/shared/plugins/content'
import { ApiError } from '../../http/errors.ts'
import type { GitTreeEntry } from '../../specs/repo-sync/git-host.ts'
import { ConnectedPlace, connectedAt } from '../../studio/skills/connected-place.ts'
import { ADDRESS_MAX, type AddressProblem, type Behind, readAddress, type SkillAddress } from '../../studio/skills/from/address.ts'
import type { LookEnv } from '../../studio/skills/from/follow.ts'
import { OpenPlace } from '../../studio/skills/from/open-place.ts'
import { FilesTooLarge, type SkillPlace } from '../../studio/skills/place.ts'
import { PluginRefused } from './thread.ts'

const WRONG: Readonly<Record<AddressProblem, string>> = {
  no_address: 'This is no address of a repository, such as https://github.com/acme/plugins.',
  password: 'A password or a token stands in this address. Leave it out: a repository that needs one has to be connected.',
  no_repository: 'This address names a person or a company. Name one of their repositories.',
  other_page: 'This page is none of the files of a repository. Open the repository or the folder of the plugin, and copy that address.',
}

/** `acme/plugins` is a repository of GitHub, as everywhere else where somebody names a marketplace. */
export function addressOf(said: string): SkillAddress {
  const text = said.trim()
  const read = readAddress(/^[\w-][\w.-]*\/[\w.-]+$/.test(text) ? `https://github.com/${text}` : text.slice(0, ADDRESS_MAX))
  if (!read.ok) throw new ApiError('validation_failed', WRONG[read.why], { details: { reason: read.why, field: 'address' } })
  return read.address
}

/** A repository, a branch, a tag or a commit of it, and a folder in there. `ref` null: its default branch. */
export interface Spot {
  address: string
  ref: string | null
  path: string
}
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i
export function behindOf({ ref, path }: Pick<Spot, 'ref' | 'path'>): Behind {
  if (ref === null) return path === '' ? { is: 'nothing' } : { is: 'words', kind: null, words: `HEAD/${path}` }
  return COMMIT.test(ref) ? { is: 'ref', kind: 'commit', name: ref.toLowerCase(), path } : { is: 'words', kind: null, words: path === '' ? ref : `${ref}/${path}` }
}

/** A commit of a repository that is being read: its files are listed once, whoever asks. */
export class Reading {
  private readonly listed = new Map<string, Promise<readonly GitTreeEntry[]>>()
  private constructor(readonly place: SkillPlace, readonly spot: Spot, readonly commit: string) {}

  /** `userId`: who asks; null: the daily look. */
  static async open(env: LookEnv, orgId: string, userId: string | null, address: SkillAddress, behind: Behind = address.behind): Promise<Reading> {
    const repo = await env.db.withOrg(orgId, (tx) => connectedAt(tx, address.repository), { ...(userId && { userId }), name: 'org_plugins.connected' })
    const place: SkillPlace = repo ? new ConnectedPlace(env, { orgId, ...(userId && { userId }) }, repo) : new OpenPlace(env.open(), address)
    const { ref, commit, path } = await place.choose(behind)
    return new Reading(place, { address: repo?.htmlUrl ?? address.repository, ref: ref.kind === 'default' ? null : ref.name, path }, commit)
  }

  /** All that is below a folder, each with its whole path. */
  list(folder: string): Promise<readonly GitTreeEntry[]> {
    const known = this.listed.get('') ?? this.listed.get(folder)
    if (known) return known.then((all) => (folder === '' ? all : all.filter(({ path }) => path.startsWith(`${folder}/`))))
    const asked = this.place.tree(this.commit, folder).then(({ entries, isFile }) => {
      if (isFile) throw new PluginRefused({ reason: 'no_plugin', words: `"${folder}" is a file. Name the folder of the plugin.` })
      return entries
    })
    this.listed.set(folder, asked)
    return asked
  }
  /** Lists everything when that is possible; of a repository that is too large each folder is listed for itself. */
  async listAll(folder: string): Promise<void> {
    try {
      await this.list(folder)
    } catch (error) {
      if (!(error instanceof ApiError) || (error.details as { reason?: string } | undefined)?.reason !== 'repository_too_large') throw error
      this.listed.delete(folder)
    }
  }

  async text(path: string): Promise<string | null> {
    const folder = posix.dirname(path) === '.' ? '' : posix.dirname(path)
    const entry = (await this.list(folder)).find((one) => one.path === path && one.type === 'blob')
    if (!entry) return null
    const bytes = (await this.place.files(this.commit, [entry], { each: 5_000_000, all: 5_000_000 })).get(entry.sha)
    return bytes ? new TextDecoder().decode(bytes) : null
  }

  /** What a folder looks like, without reading a file of it: while this is the same, nothing in it is another one. */
  async lookOf(folder: string): Promise<string> {
    const lines = ownOf(await this.list(folder), folder).map(({ path, mode, sha }) => `${path}\0${mode}\0${sha}`)
    return createHash('sha256').update(lines.sort().join('\n')).digest('hex')
  }

  /** The files of a plugin's folder, or of the one plugin that is somewhere in it. */
  async plugin(folder: string, isExact: boolean): Promise<{ folder: string; files: PluginFile[] }> {
    const entries = await this.list(folder)
    const before = folder === '' ? '' : `${folder}/`
    const at = isExact ? folder : `${before}${pluginFolderIn(ownOf(entries, folder).filter(({ type }) => type === 'blob').map(({ path }) => path.slice(before.length)))}`.replace(/\/$/, '')
    return { folder: at, files: await this.files(ownOf(entries, at), at) }
  }

  private async files(entries: readonly GitTreeEntry[], folder: string): Promise<PluginFile[]> {
    const start = folder === '' ? 0 : folder.length + 1
    const own = new Map(entries.filter(({ type }) => type !== 'tree').map((entry) => [entry.path, entry]))
    const inner = [...own.values()].find(({ type }) => type === 'commit')
    if (inner) throw new PluginBundleError('link', `"${inner.path.slice(start)}" is another repository. A plugin has to bring all of its files itself.`, inner.path.slice(start))
    if (own.size > L.files) throw new PluginBundleError('too_many_files', `This plugin has more than ${L.files} files. Leave out what it does not need, such as its tests.`)
    const limits = { each: L.bytes, all: L.bytes }
    let read: Map<string, Uint8Array | null>
    try {
      read = await this.place.files(this.commit, [...own.values()], limits)
    } catch (error) {
      if (error instanceof FilesTooLarge) throw tooLarge()
      throw error
    }
    let all = 0
    return [...own.values()].map((entry) => {
      const target = entry.mode === '120000' ? followed(entry, own, read) : entry
      const bytes = read.get(target.sha)
      if (!bytes || (all += bytes.length) > L.bytes) throw tooLarge()
      return { path: entry.path.slice(start), bytes, executable: target.mode === '100755' }
    })
  }
}

const tooLarge = () => new PluginBundleError('too_large', `This plugin has more than ${L.bytes / 1024 / 1024} MB of files. Leave out what it does not need, or let it load large files when it runs.`)
const ownOf = (entries: readonly GitTreeEntry[], folder: string): GitTreeEntry[] =>
  entries.filter(({ path }) => (folder === '' || path.startsWith(`${folder}/`)) && !path.slice(folder === '' ? 0 : folder.length + 1).split('/').some((part) => SKIPPED_PLUGIN_ENTRIES.has(part)))

/** The file that a link names, when it is one of the plugin. */
function followed(link: GitTreeEntry, own: ReadonlyMap<string, GitTreeEntry>, read: ReadonlyMap<string, Uint8Array | null>): GitTreeEntry {
  const said = read.get(link.sha)
  const target = said && own.get(posix.normalize(posix.join(posix.dirname(link.path), new TextDecoder().decode(said))))
  if (!target || target.mode === '120000') throw new PluginBundleError('link', `"${link.path}" is a link that leads to no file of the plugin. Put the file itself there.`, link.path)
  return target
}

// ── marketplaces ─────────────────────────────────────────────────────────────

export const marketplaceFile = (path: string): string => (path === '' ? MARKETPLACE_MANIFEST_FILE : `${path}/${MARKETPLACE_MANIFEST_FILE}`)

export async function manifestOf(reading: Reading): Promise<MarketplaceManifest> {
  const { path } = reading.spot
  await reading.listAll(path)
  const text = await reading.text(marketplaceFile(path))
  const not = (words: string) => new ApiError('conflict', words, { details: { reason: 'no_marketplace' } })
  if (text === null) throw not(`There is no file ${marketplaceFile(path)} at this address, so it is no marketplace. A single plugin is added as a plugin.`)
  let said: unknown
  try {
    said = JSON.parse(text)
  } catch {
    throw not(`The file ${marketplaceFile(path)} of this marketplace is no valid JSON.`)
  }
  try {
    return parseMarketplaceManifest(said)
  } catch (error) {
    throw not((error as Error).message.slice(0, 600))
  }
}

/** Where a plugin of a marketplace stands: in a folder of it, or in a repository of its own. */
export async function placeOfEntry(env: LookEnv, orgId: string, userId: string | null, market: Reading, { source }: MarketplacePlugin, others: Map<string, Promise<Reading>>): Promise<{ reading: Reading; folder: string }> {
  if (source.type === 'relative') return { reading: market, folder: posix.join(market.spot.path, source.path).replace(/^\.$|\/$/g, '') }
  const { ref = null, path = '' } = source
  const key = JSON.stringify([source.url, ref])
  // many plugins of one repository ask it once
  if (!others.has(key)) others.set(key, Reading.open(env, orgId, userId, addressOf(source.url), behindOf({ ref, path: '' })))
  return { reading: await others.get(key)!, folder: path.replace(/^\/+|\/+$/g, '') }
}
