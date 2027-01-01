/** Which repository a folder belongs to and which branch is open in it, read from Git's own files: no program is started for a list (CLI-8). */
import { readFileSync, statSync } from '@nexgile/shared/utils/guarded-fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { repositoryAddress } from '@nexgile/shared/chat-moves/addresses'

export interface FolderInGit {
  /** `owner/name`; null for a repository without a Git host. */
  repository: string | null
  branch: string | null
  /** Where the repository is fetched from: all its remotes, `origin` first. */
  addresses: readonly string[]
}

const NONE: FolderInGit = { repository: null, branch: null, addresses: [] }
/** So long a folder is what it was. A new branch shows this much later at most. */
const KEPT_MS = 15_000
const KEPT_FOLDERS = 5_000

const read = (path: string): string | null => {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** The folder with Git's files for `folder`, of a checkout and of a worktree; null outside of a repository. */
function gitFolder(folder: string): string | null {
  for (let at = resolve(folder); ; at = dirname(at)) {
    const path = join(at, '.git')
    try {
      if (statSync(path).isDirectory()) return path
      const other = /^gitdir:\s*(.+)$/m.exec(read(path) ?? '')?.[1]?.trim()
      return other ? resolve(at, other) : null
    } catch {
      // Not here: the folder above
    }
    if (dirname(at) === at) return null
  }
}

/** `Owner/Name` as the address writes it. */
export function repositoryName(address: string): string | null {
  const path = repositoryAddress(address)?.path
  if (!path) return null
  const at = address.toLowerCase().lastIndexOf(path)
  return at < 0 ? path : address.slice(at, at + path.length)
}

function addressesIn(config: string): string[] {
  let remote: string | null = null
  const urls = new Map<string, string>()
  for (const raw of config.split(/\r?\n/)) {
    const section = /^\s*\[(.*)\]\s*$/.exec(raw)?.[1]
    if (section !== undefined) remote = /^remote\s+"(.+)"$/.exec(section)?.[1] ?? null
    const url = remote && /^\s*url\s*=\s*"?([^"]+?)"?\s*$/.exec(raw)?.[1]
    if (remote && url && !urls.has(remote)) urls.set(remote, url)
  }
  const origin = urls.get('origin')
  return [...new Set([...(origin === undefined ? [] : [origin]), ...urls.values()])]
}

function look(folder: string): FolderInGit {
  const git = gitFolder(folder)
  if (!git) return NONE
  const common = read(join(git, 'commondir'))?.trim()
  const shared = common ? (isAbsolute(common) ? common : resolve(git, common)) : git
  const addresses = addressesIn(read(join(shared, 'config')) ?? '')
  return { repository: addresses[0] === undefined ? null : repositoryName(addresses[0]), addresses, branch: /^ref: refs\/heads\/(.+)$/m.exec(read(join(git, 'HEAD')) ?? '')?.[1]?.trim() ?? null }
}

export class FoldersInGit {
  private readonly kept = new Map<string, FolderInGit & { at: number }>()

  constructor(private readonly now: () => number = Date.now) {}

  of(folder: string | null | undefined): FolderInGit {
    if (!folder) return NONE
    const before = this.kept.get(folder)
    if (before && this.now() - before.at < KEPT_MS) return before
    if (this.kept.size >= KEPT_FOLDERS) this.kept.clear()
    const found = { ...look(folder), at: this.now() }
    this.kept.set(folder, found)
    return found
  }
}
