/**
 * Extensions installed in a local VS Code (or VS Code Insiders / VSCodium), so they can be copied
 * into the app (#67). VS Code keeps them unpacked in ~/.vscode/extensions/<publisher.name>-<version>.
 */

import { existsSync, readdirSync, statSync } from 'fs'
import { join } from 'path'
import { readManifestFromFolder } from './storage.ts'

export interface VsCodeExtensionFolder {
  id: string
  version: string
  displayName: string
  description: string
  /** Absolute folder path. */
  path: string
  /** Which editor it is from ("VS Code", "VS Code Insiders", "VSCodium"). */
  editor: string
}

export function vscodeExtensionDirs(home: string): Array<{ editor: string; path: string }> {
  return [
    { editor: 'VS Code', path: join(home, '.vscode', 'extensions') },
    { editor: 'VS Code Insiders', path: join(home, '.vscode-insiders', 'extensions') },
    { editor: 'VSCodium', path: join(home, '.vscode-oss', 'extensions') },
  ]
}

/** Every extension folder with a readable manifest, newest version of each id per editor. */
export function findVsCodeExtensions(home: string): VsCodeExtensionFolder[] {
  const out: VsCodeExtensionFolder[] = []
  for (const { editor, path } of vscodeExtensionDirs(home)) {
    if (!existsSync(path)) continue
    const byId = new Map<string, VsCodeExtensionFolder>()
    let names: string[] = []
    try {
      names = readdirSync(path)
    } catch {
      continue
    }
    for (const name of names) {
      if (name.startsWith('.')) continue
      const folder = join(path, name)
      try {
        if (!statSync(folder).isDirectory()) continue
      } catch {
        continue
      }
      const read = readManifestFromFolder(folder)
      if (!read.ok) continue
      const { manifest } = read
      const existing = byId.get(manifest.id)
      if (existing && compareVersions(existing.version, manifest.version) >= 0) continue
      byId.set(manifest.id, { id: manifest.id, version: manifest.version, displayName: manifest.displayName, description: manifest.description, path: folder, editor })
    }
    out.push(...[...byId.values()].sort((a, b) => a.id.localeCompare(b.id)))
  }
  return out
}

/** Compares dotted versions numerically ("1.10.0" > "1.9.3"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map(part => Number.parseInt(part, 10))
  const pb = b.split(/[.-]/).map(part => Number.parseInt(part, 10))
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number.isFinite(pa[i]) ? pa[i]! : 0
    const y = Number.isFinite(pb[i]) ? pb[i]! : 0
    if (x !== y) return x - y
  }
  return 0
}
