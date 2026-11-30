/**
 * The kit as the source tree holds it (packages/agent-resources/resources/artifact-kit) plus the files the build
 * copies from node_modules (`copiedFrom`) and the app modules it builds from them (`builtFrom`, ART-66),
 * so tests read the real kit without a build. The app modules are built once, into a temporary folder.
 */
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { writeAppModules, type BuiltAppModule } from '../../../../../scripts/artifact-kit-app.ts'
import type { ArtifactKitManifest, ArtifactKitManifestEntry } from '../kit-catalog.ts'
import type { KitReader } from '../kit.ts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

export const REPO = path.join(import.meta.dir, '..', '..', '..', '..', '..')
export const SOURCE_KIT = path.join(AGENT_RESOURCES_ROOT, 'resources', 'artifact-kit')

/** Where the app modules were built for this test run (`<dir>/app/react.mjs` ...). */
export const BUILT_KIT = fs.mkdtempSync(path.join(os.tmpdir(), 'nexgile-kit-app-'))
export const BUILT_APP_MODULES: BuiltAppModule[] = await writeAppModules(BUILT_KIT)

export function readSourceManifest(): ArtifactKitManifest {
  return JSON.parse(fs.readFileSync(path.join(SOURCE_KIT, 'manifest.json'), 'utf8')) as ArtifactKitManifest
}

/** Where an entry's bytes are before the build: the kit folder, node_modules for a copied file, the test build for a built one. */
export function sourcePathOf(entry: ArtifactKitManifestEntry): string {
  if (entry.builtFrom) return path.join(BUILT_KIT, ...entry.file.split('/'))
  return entry.copiedFrom ? path.join(REPO, 'node_modules', ...entry.copiedFrom.split('/')) : path.join(SOURCE_KIT, ...entry.file.split('/'))
}

let builtKit: KitReader | null = null

/**
 * The kit read from the source tree. One reader for the run: the app compiler starts a worker per reader and keeps
 * each for the whole test process (`keepAppBuildWorkers`, DSK-13).
 */
export function builtKitReader(): KitReader {
  if (builtKit) return builtKit
  const byName = new Map(readSourceManifest().files.map(entry => [entry.file.toLowerCase(), entry]))
  return builtKit = async file => {
    const entry = byName.get(file.toLowerCase())
    if (!entry) return undefined
    try {
      return { file: entry.file, bytes: fs.readFileSync(sourcePathOf(entry)) }
    } catch {
      return undefined
    }
  }
}
