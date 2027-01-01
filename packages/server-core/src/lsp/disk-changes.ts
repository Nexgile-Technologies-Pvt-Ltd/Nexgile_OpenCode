/**
 * What changed on disk in a folder since the last look, for language servers that leave the watching to the editor
 * (gopls): the agent, a command or Git change files that no tab holds, and without a word the server goes on reporting
 * errors of a text that is gone.
 *
 * A look asks Git for the folder's files and their times. Watching every folder instead would cost a watch for each
 * folder of node_modules on Linux.
 */

import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'

/** The Language Server Protocol's FileChangeType */
export const FILE_CREATED = 1
export const FILE_CHANGED = 2
export const FILE_DELETED = 3

export interface DiskChange { path: string; type: number }

/** The files of a folder that Git tracks or would add; null when it is in no repository. */
function listFiles(root: string): Promise<string[] | null> {
  return new Promise((resolve) => {
    execFile(programOnPath('git'), ['-c', 'core.fsmonitor=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 20_000 }, (error, stdout) => {
      resolve(error ? null : [...new Set(stdout.split('\0'))].filter(Boolean).map(name => join(root, name)))
    })
  })
}

const AT_ONCE = 32

async function timesOf(paths: readonly string[]): Promise<Map<string, string>> {
  const times = new Map<string, string>()
  const left = paths.values()
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (const path of left) {
      const info = await stat(path).catch(() => null)
      if (info?.isFile()) times.set(path, `${info.mtimeMs} ${info.size}`)
    }
  }))
  return times
}

export class DiskChanges {
  private known: Map<string, string> | null = null

  /** `extensions` with the dot, lower case; none means every file */
  constructor(private readonly root: string, private readonly extensions: readonly string[]) {}

  /** What changed since the last look; the first one only takes the files in. */
  async look(): Promise<DiskChange[]> {
    const files = await listFiles(this.root)
    if (!files) return []
    const now = await timesOf(this.extensions.length === 0 ? files : files.filter(path => this.extensions.some(extension => path.toLowerCase().endsWith(extension))))
    const before = this.known
    this.known = now
    if (!before) return []
    const changes: DiskChange[] = []
    for (const [path, time] of now) if (before.get(path) !== time) changes.push({ path, type: before.has(path) ? FILE_CHANGED : FILE_CREATED })
    for (const path of before.keys()) if (!now.has(path)) changes.push({ path, type: FILE_DELETED })
    return changes
  }
}
