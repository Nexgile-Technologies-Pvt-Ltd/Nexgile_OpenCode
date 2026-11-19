/**
 * The kit as the source tree holds it (apps/electron/resources/artifact-kit) plus the files the build
 * copies from node_modules (`copiedFrom`), so tests read the real kit without a build.
 */
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { ArtifactKitManifest, ArtifactKitManifestEntry } from '../kit-catalog.ts'
import type { KitReader } from '../kit.ts'

export const REPO = path.join(import.meta.dir, '..', '..', '..', '..', '..')
export const SOURCE_KIT = path.join(REPO, 'apps', 'electron', 'resources', 'artifact-kit')

export function readSourceManifest(): ArtifactKitManifest {
  return JSON.parse(fs.readFileSync(path.join(SOURCE_KIT, 'manifest.json'), 'utf8')) as ArtifactKitManifest
}

/** Where an entry's bytes are before the build: the kit folder, or node_modules for a copied file. */
export function sourcePathOf(entry: ArtifactKitManifestEntry): string {
  return entry.copiedFrom ? path.join(REPO, 'node_modules', ...entry.copiedFrom.split('/')) : path.join(SOURCE_KIT, ...entry.file.split('/'))
}

export function builtKitReader(): KitReader {
  const byName = new Map(readSourceManifest().files.map(entry => [entry.file.toLowerCase(), entry]))
  return async file => {
    const entry = byName.get(file.toLowerCase())
    if (!entry) return undefined
    try {
      return { file: entry.file, bytes: fs.readFileSync(sourcePathOf(entry)) }
    } catch {
      return undefined
    }
  }
}
