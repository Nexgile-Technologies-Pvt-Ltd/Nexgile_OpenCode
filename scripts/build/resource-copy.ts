/**
 * What the desktop build copies into apps/electron/dist/resources/ (FND-05, #440).
 *
 * Two source folders: apps/electron/resources/ (desktop packaging: icons, tray, bin wrappers, release
 * notes, ...) and packages/agent-resources/resources/ (what the agent reads: docs, themes, skills, the
 * artifact kit, document tools, ...). Each entry of either lands at dist/resources/<entry>, so the
 * packaged layout is the same as when everything lived in apps/electron/resources/. A name in both
 * folders stops the build: one would silently replace the other.
 *
 * Used by apps/electron/scripts/copy-assets.ts, scripts/electron-build-resources.ts and
 * scripts/electron-dev.ts; tested in scripts/__tests__/resource-copy.test.ts.
 */

import { cpSync, readdirSync, rmSync, statSync } from 'fs'
import * as path from 'path'
import { join } from 'path'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

export const REPO_ROOT = join(import.meta.dir, '..', '..')

/** Desktop packaging: icons, tray, bin wrappers, release notes, ... */
export const ELECTRON_RESOURCES_DIR = join(REPO_ROOT, 'apps', 'electron', 'resources')
/** What the agent reads (packages/agent-resources/resources) */
export const AGENT_RESOURCES_DIR = join(AGENT_RESOURCES_ROOT, 'resources')

/** The two folders whose entries make up dist/resources/, desktop packaging first. */
export const RESOURCE_SOURCE_DIRS: readonly string[] = [ELECTRON_RESOURCES_DIR, AGENT_RESOURCES_DIR]

export interface ResourceCopy {
  /** The entry in its source folder */
  from: string
  /** Its name under the destination folder (one path segment) */
  to: string
}

/**
 * A folder as the build's messages name it: relative to `root` with forward slashes, else as given.
 * `paths` is the platform's path module (`path.win32` in tests of Windows paths).
 */
export function shownFolder(dir: string, root: string, paths: Pick<typeof path, 'relative' | 'isAbsolute' | 'sep'> = path): string {
  const rel = paths.relative(root, dir)
  if (!rel || rel.startsWith('..') || paths.isAbsolute(rel)) return dir
  return rel.split(paths.sep).join('/')
}

/** Files git ignores that a folder keeps after its tracked files moved away (Python caches, Finder and Explorer files). */
function isLeftoverFile(name: string): boolean {
  const lower = name.toLowerCase()
  return lower === '.ds_store' || lower === 'thumbs.db' || lower === 'desktop.ini' || lower.endsWith('.pyc') || lower.endsWith('.pyo')
}

/**
 * True when `entry` is a folder that holds nothing but such files (or nothing at all), as a folder of
 * apps/electron/resources does in a checkout where `bun run test:doc-tools` or Finder ran before FND-05
 * moved it: git removes the tracked files and leaves the folder.
 */
export function holdsOnlyLeftovers(entry: string): boolean {
  let stat
  try {
    stat = statSync(entry)
  } catch {
    return false
  }
  if (!stat.isDirectory()) return false
  for (const name of readdirSync(entry)) {
    const child = join(entry, name)
    if (name === '__pycache__') continue
    if (isLeftoverFile(name)) continue
    if (!holdsOnlyLeftovers(child)) return false
  }
  return true
}

/**
 * The copies that make up the destination folder: one per entry of each source folder, in folder order
 * and sorted by name within a folder. Throws when a folder is missing, or when a name (compared without
 * case, as on macOS and Windows file systems) is in two folders:
 * `Resource "docs" exists in both apps/electron/resources and packages/agent-resources/resources`.
 * When one of the two holds only files git ignores (a folder left behind by the move), the message
 * names it and says to delete it. `root` is only used to name the folders in messages.
 */
export function planResourceCopy(sourceDirs: readonly string[], root: string = REPO_ROOT): ResourceCopy[] {
  const owner = new Map<string, { dir: string; name: string }>()
  const plan: ResourceCopy[] = []
  for (const dir of sourceDirs) {
    let isDir = false
    try {
      isDir = statSync(dir).isDirectory()
    } catch {
      isDir = false
    }
    if (!isDir) throw new Error(`Resource folder ${shownFolder(dir, root)} does not exist`)
    for (const name of readdirSync(dir).sort()) {
      const key = name.toLowerCase()
      const first = owner.get(key)
      if (first !== undefined) {
        let message = `Resource "${name}" exists in both ${shownFolder(first.dir, root)} and ${shownFolder(dir, root)}`
        const leftovers = [join(first.dir, first.name), join(dir, name)].filter(holdsOnlyLeftovers)
        if (leftovers.length === 1) {
          const shown = shownFolder(leftovers[0]!, root)
          message += `. ${shown} holds only files git ignores (__pycache__, .pyc, .DS_Store), left behind when its files moved: delete ${shown} and build again`
        }
        throw new Error(message)
      }
      owner.set(key, { dir, name })
      plan.push({ from: join(dir, name), to: name })
    }
  }
  return plan
}

/**
 * Copies every entry of `sourceDirs` into `destDir`, replacing each copied entry rather than merging it
 * (a file removed from a source folder must not stay in an earlier build's dist/ and ship again). Other
 * entries of `destDir` (axe-core, vendor, ...) stay. Nothing is copied when the plan throws.
 */
export function copyResources(destDir: string, sourceDirs: readonly string[] = RESOURCE_SOURCE_DIRS): ResourceCopy[] {
  const plan = planResourceCopy(sourceDirs)
  for (const { from, to } of plan) {
    const target = join(destDir, to)
    rmSync(target, { recursive: true, force: true })
    cpSync(from, target, { recursive: true })
  }
  return plan
}
