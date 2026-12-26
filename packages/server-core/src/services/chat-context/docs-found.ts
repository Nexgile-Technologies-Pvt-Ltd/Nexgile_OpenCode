/** What every place that `#docs` looks in shares (see docs.ts): what it finds, a package's README, and its versions. */

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { readTextFile } from './files'

export interface FoundDocs {
  name: string
  version?: string
  source: 'installed' | 'npm' | 'pypi' | 'nuget'
  summary?: string
  homepage?: string
  text: string
  /** Where it came from (file path or URL) */
  location: string
}

/** The README beside a package's files. */
export async function findReadme(pkgDir: string): Promise<string | null> {
  let entries: string[]
  try {
    entries = await readdir(pkgDir)
  } catch {
    return null
  }
  const name = entries.find(e => /^readme(\.(md|markdown|txt|rst))?$/i.test(e))
  if (!name) return null
  const read = await readTextFile(join(pkgDir, name), 512 * 1024)
  return read?.text.trim() ? read.text : null
}

/** Does `installed` satisfy a typed version (`18`, `18.2`, `18.2.0`, `v18`)? Every version does when none was typed. */
export function versionMatches(installed: string, wanted: string): boolean {
  const want = wanted.replace(/^[v=^~]+/, '')
  return want === '' || installed === want || installed.startsWith(`${want}.`)
}

/** Highest version among `versions` that matches a typed prefix (`18` → `18.3.1`). */
export function pickVersion(versions: string[], wanted: string): string | undefined {
  const matching = versions.filter(v => versionMatches(v, wanted) && !v.includes('-'))
  const pool = matching.length > 0 ? matching : versions.filter(v => versionMatches(v, wanted))
  return pool.sort(compareVersions).pop()
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map(p => (/^\d+$/.test(p) ? Number(p) : p))
  const pb = b.split(/[.-]/).map(p => (/^\d+$/.test(p) ? Number(p) : p))
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x === y) continue
    if (typeof x === 'number' && typeof y === 'number') return x - y
    return String(x).localeCompare(String(y))
  }
  return 0
}
