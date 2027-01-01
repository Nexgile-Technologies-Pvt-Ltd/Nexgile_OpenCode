/**
 * What a plugin is, read from its files (CTL-14): its name and version, what it may do, what the scan of the desktop app finds in it, and the tar that is kept,
 * with its sums. It writes the files into a new folder, because a plugin is read there by the same functions that load it later, and removes the folder
 * whatever happens. Runs on a thread of its own (thread.ts): 50 MB take seconds.
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type LibraryScanReport, ORG_PLUGIN_LIMITS as L, type PluginBrings } from '@nexgile/platform-client'
import { findSecretsInContent } from '@nexgile/shared/artifacts/secret-check'
import { manifestFromEntry } from '@nexgile/shared/marketplaces/install'
import type { MarketplacePlugin } from '@nexgile/shared/marketplaces/manifest'
import { marksOf, whatPluginBrings } from '@nexgile/shared/plugins/brings'
import { filesOfArchive, packPluginBundle, PluginBundleError, type PluginFile, pluginIn, unpackPluginBundle } from '@nexgile/shared/plugins/bundle'
import { readPluginContent } from '@nexgile/shared/plugins/content'
import { readPluginManifest } from '@nexgile/shared/plugins/manifest'
import { PLUGIN_MANIFEST_FILES } from '@nexgile/shared/plugins/paths'
import { sha256Hex } from '@nexgile/shared/skills/library-bundle'
import { scanReportOf } from '../../skills-library/bundle.ts'

export interface CheckedPlugin {
  name: string
  description: string
  version: string | null
  /** The tar that is kept, and what the files in it hold. */
  tar: Uint8Array
  sha256: string
  contentHash: string
  bytes: number
  files: Record<string, string>
  marks: string[]
  brings: PluginBrings
  scan: LibraryScanReport
}
export type PluginGiven =
  /** A zip or a tar file that somebody hands over. */
  | { kind: 'archive'; bytes: Uint8Array; fileName: string }
  /** The files of its folder in a repository. `entry`: what a marketplace says of it. */
  | { kind: 'folder'; files: readonly PluginFile[]; fallback: string; entry: MarketplacePlugin | null }

export type PluginRefusal = { reason: PluginBundleError['reason'] | 'secret'; words: string; file?: string }

const text = new TextDecoder('utf-8', { fatal: true })

/** What somebody hands over goes to all of their workspaces, so a key in it is most likely a mistake. Of a repository the scan says it, and a person decides. */
function refuseSecrets(files: readonly PluginFile[]): void {
  for (const { path, bytes } of files) {
    if (bytes.includes(0)) continue
    let words: string
    try {
      words = text.decode(bytes)
    } catch {
      continue
    }
    const [found] = findSecretsInContent(words)
    if (found) throw new Refused({ reason: 'secret', words: `The file ${path}, line ${found.line ?? 1}, looks like ${found.label}. Remove it from the plugin, and hand it over again.`, file: path })
  }
}
class Refused extends Error {
  constructor(readonly refusal: PluginRefusal) {
    super(refusal.words)
  }
}

/** A plugin of a marketplace may have no manifest: then the entry is it. */
function withManifest(name: string, files: readonly PluginFile[], entry: MarketplacePlugin | null): readonly PluginFile[] {
  if (!entry || files.some(({ path }) => (PLUGIN_MANIFEST_FILES as readonly string[]).includes(path) || path === 'POWER.md')) return files
  return [...files, { path: PLUGIN_MANIFEST_FILES[0]!, bytes: new TextEncoder().encode(JSON.stringify(manifestFromEntry(entry, name), null, 2)), executable: false }]
}

export function checkPlugin(given: PluginGiven, tmpRoot: string = tmpdir()): CheckedPlugin {
  const isFile = given.kind === 'archive'
  const { name, files: own } = pluginIn(isFile ? filesOfArchive(given.bytes) : given.files, isFile ? given.fileName : given.fallback)
  const files = isFile ? own : withManifest(name, own, given.entry)
  if (isFile) refuseSecrets(files)
  const above = mkdtempSync(join(tmpRoot, 'nexgile-plugin-'))
  try {
    const dir = join(above, name)
    unpackPluginBundle(files, dir)
    const { manifest } = readPluginManifest(dir)
    const { hash, files: sums } = readPluginContent(dir)
    const tar = packPluginBundle(name, files)
    return {
      name,
      description: (manifest.description ?? (isFile ? undefined : given.entry?.description) ?? '').replace(/\s+/g, ' ').trim().slice(0, L.description),
      version: (manifest.version ?? (isFile ? undefined : given.entry?.version))?.trim().slice(0, 100) || null,
      tar,
      sha256: sha256Hex(tar),
      contentHash: hash,
      bytes: files.reduce((all, { bytes }) => all + bytes.length, 0),
      files: Object.fromEntries(sums),
      marks: marksOf(files, sums),
      brings: whatPluginBrings(dir, files),
      scan: scanReportOf(dir, { kind: 'plugin', name }, 'warn'),
    }
  } finally {
    rmSync(above, { recursive: true, force: true })
  }
}

export type PluginChecked = { plugin: CheckedPlugin } | { refused: PluginRefusal }

/** The same with a refusal as an answer, so that it gets from one thread to the other. */
export function checkedOrRefused(given: PluginGiven, tmpRoot?: string): PluginChecked {
  try {
    return { plugin: checkPlugin(given, tmpRoot) }
  } catch (error) {
    if (error instanceof Refused) return { refused: error.refusal }
    if (error instanceof PluginBundleError) return { refused: { reason: error.reason, words: error.message, ...(error.file !== undefined && { file: error.file }) } }
    throw error
  }
}
