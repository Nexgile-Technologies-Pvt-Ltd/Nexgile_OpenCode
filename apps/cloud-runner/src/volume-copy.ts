/**
 * The volume of a thread's machine (MCH-1): a copy of its workspace's, which this runner makes its own on the first start,
 * before anything else runs on it.
 *
 * platform-api names the workspace that the copy is of (`NEXGILE_RUNNER_COPY_OF`). While the volume still carries that
 * workspace's identity, the runner removes what a thread may not have, and writes its own identity last. So a start that is
 * cut off begins again, and no start serves a volume from which only a part was removed. What stays is a list
 * (`THREAD_COPY_KEEPS`): the checkouts with all that was installed for them, the caches and the programs of the home folder.
 * What goes: the engine's folder with the chats, the other threads and their worktrees, the encrypted credentials, the saved
 * sign-ins and the databases; the terminal's history; the files in which package managers keep a sign-in. In the
 * repositories themselves go the other threads' branches, whose worktrees were in the engine's folder, and every
 * credential that somebody wrote into a remote's address or into Git's settings.
 *
 * The files are removed, not overwritten: on Fly.io and Kubernetes their blocks stay on the encrypted disk until something
 * else is written there, as those of every file that anybody deletes. No command in a container reads blocks.
 */
import { type Dirent, existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { removeFolderNow } from '@nexgile/shared/utils/remove-folder'
import { THREAD_COPY_KEEPS, THREAD_COPY_LEAVES } from '@nexgile/platform-client/internal'

/** Says that this machine has begun to make the copy its own: the lease beside it is one of its own runners', not the workspace's. */
export const COPY_MARKER_FILE = '.nexgile-copy.json'

export interface CleanedCopy {
  /** Files and folders that were removed, relative to the volume (the top one of each). */
  removed: string[]
  /** Branches of other threads. */
  branches: number
  /** Git settings in which a credential was. */
  settings: number
}

/** Removes from a copied volume what a thread may not have. `own` are the files at the top that the caller keeps. */
export function cleanCopy(dataDir: string, own: readonly string[]): CleanedCopy {
  // Before the engine's folder goes: the worktrees of the other threads are named by their paths in it
  const git = cleanRepositories(join(dataDir, 'workspace'))
  const removed: string[] = []
  const remove = (path: string) => {
    if (!present(join(dataDir, path))) return
    removeFolderNow(join(dataDir, path))
    removed.push(path)
  }
  const walk = (folder: string) => {
    for (const name of readdirSync(join(dataDir, folder))) {
      const path = folder ? `${folder}/${name}` : name
      if (THREAD_COPY_KEEPS.includes(path) && isFolder(join(dataDir, path))) continue
      if (THREAD_COPY_KEEPS.some(keep => keep.startsWith(`${path}/`)) && isFolder(join(dataDir, path))) walk(path)
      // `lost+found` is the file system's own and root's
      else if (!own.includes(path) && path !== 'lost+found') remove(path)
    }
  }
  walk('')
  for (const leave of THREAD_COPY_LEAVES) remove(leave)
  return { removed: removed.sort(), ...git }
}

function present(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

function isFolder(path: string): boolean {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Checkouts are at most this deep below the workspace root (`<organisation>/<project>/<repository>`). */
const CHECKOUT_DEPTH = 4

function cleanRepositories(root: string): { branches: number; settings: number } {
  const all = { branches: 0, settings: 0 }
  const folders = (dir: string): Dirent[] => {
    try {
      return readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory())
    } catch {
      return []
    }
  }
  const walk = (dir: string, depth: number) => {
    const inside = folders(dir)
    if (inside.some(entry => entry.name === '.git')) {
      const gitDir = join(dir, '.git')
      all.branches += removeOutsideWorktrees(gitDir, root)
      all.settings += cleanSettings(gitDir)
      return
    }
    if (depth < CHECKOUT_DEPTH) for (const entry of inside) walk(join(dir, entry.name), depth + 1)
  }
  walk(root, 0)
  return all
}

/**
 * The worktrees of a repository that lie outside the workspace root are those of the workspace's threads: their records go,
 * and the branch that each one had checked out. Git itself is not asked: nothing of the copy has been checked yet, and a
 * repository's settings can name programs that Git runs.
 */
function removeOutsideWorktrees(gitDir: string, root: string): number {
  const worktrees = join(gitDir, 'worktrees')
  const gone: string[] = []
  // What lies in them goes, so not behind a link that somebody put in their place
  const names = isFolder(worktrees) ? readdirSync(worktrees) : []
  for (const name of names) {
    const own = join(worktrees, name)
    const place = read(join(own, 'gitdir')).trim()
    if (place && `${resolve(own, place)}${sep}`.startsWith(`${resolve(root)}${sep}`)) continue
    // In the middle of a rebase the head names no branch, but Git keeps the name for the end of it
    for (const file of ['HEAD', 'rebase-merge/head-name', 'rebase-apply/head-name']) {
      const branch = /^(?:ref: )?(refs\/heads\/.+)$/m.exec(read(join(own, file)))?.[1]?.trim()
      if (branch) gone.push(branch)
    }
    rmSync(own, { recursive: true, force: true })
  }
  const current = /^ref: (.+)$/m.exec(read(join(gitDir, 'HEAD')))?.[1]?.trim()
  const branches = [...new Set(gone)].filter(ref => ref !== current && !ref.split('/').includes('..'))
  for (const ref of branches) for (const file of [join(gitDir, ref), join(gitDir, 'logs', ref)]) rmSync(file, { force: true })
  const packed = join(gitDir, 'packed-refs')
  if (branches.length && existsSync(packed)) {
    const lines = read(packed).split('\n')
    const kept = lines.filter((line, i) => {
      const ref = line.startsWith('^') ? lines[i - 1]?.split(' ')[1] : line.split(' ')[1]
      return !ref || !branches.includes(ref)
    })
    if (kept.length !== lines.length) replace(packed, kept.join('\n'))
  }
  return branches.length
}

/** Takes what signs in out of the settings of a repository and of its submodules. */
function cleanSettings(gitDir: string): number {
  let cleaned = 0
  const walk = (dir: string, depth: number) => {
    const file = join(dir, 'config')
    if (existsSync(file) && statSync(file).isFile()) {
      const before = read(file)
      const after = withoutCredentials(before)
      if (after !== before) {
        replace(file, after)
        cleaned++
      }
    }
    // Where the address of the last fetch stands
    rmSync(join(dir, 'FETCH_HEAD'), { force: true })
    if (depth > 8) return
    const modules = join(dir, 'modules')
    for (const name of isFolder(modules) ? readdirSync(modules) : []) walk(join(modules, name), depth + 1)
  }
  walk(gitDir, 0)
  return cleaned
}

/** A Git settings file without the user and the password in an address, extra headers and credential helpers. */
export function withoutCredentials(text: string): string {
  let inCredential = false
  return text.split('\n').filter((line) => {
    const section = /^\s*\[\s*([A-Za-z0-9.-]+)/.exec(line)?.[1]?.toLowerCase()
    if (section !== undefined) inCredential = section === 'credential'
    if (inCredential) return false
    return !/^\s*(extraheader|cookiefile|password|token|sslkey|sslcert)\s*=/i.test(line)
  }).map(line => line.replace(/((?:url|pushurl|proxy|insteadof|pushinsteadof)\s*=\s*"?[a-z][a-z0-9+.-]*:\/\/)[^/@\s"]*@/gi, '$1').replace(/(\[\s*url\s+"[a-z][a-z0-9+.-]*:\/\/)[^/@\s"]*@/gi, '$1')).join('\n')
}

function read(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

function replace(file: string, text: string): void {
  const next = `${file}.nexgile`
  // The workspace that it was copied from wrote in this folder: nothing that it left under this name is followed
  rmSync(next, { recursive: true, force: true })
  writeFileSync(next, text, { mode: statSync(file).mode & 0o777, flag: 'wx' })
  renameSync(next, file)
}
