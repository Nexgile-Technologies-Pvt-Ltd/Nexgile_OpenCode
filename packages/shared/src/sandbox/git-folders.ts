/**
 * The folders outside a working directory that `git commit` there writes (RUN-16): a command in the cloud's sandbox
 * may write only its working directory, so a thread's worktree (in the config folder, which the sandbox hides) or a
 * subfolder of a checkout could not commit without them.
 *
 * - A linked worktree's `.git` is a file naming its own git folder (`<common>/worktrees/<name>`, HEAD and index) whose
 *   `commondir` names the repository's git folder (objects, refs, config): both.
 * - A working directory below the repository's top: the top's `.git` folder.
 * - A submodule's `.git` file names its folder under the superproject's `.git/modules`: that folder.
 *
 * Only what exists is returned, resolved; nothing when the folder is in no repository or `.git` is unreadable.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

function real(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** The `.git` entry that governs `cwd` (its own or an ancestor's), or null. */
function findDotGit(cwd: string): string | null {
  let dir = real(cwd)
  for (let i = 0; i < 64; i++) {
    const candidate = join(dir, '.git')
    if (existsSync(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
  return null
}

/** `gitdir: <path>` of a `.git` file, resolved against the file's folder. */
function gitdirOf(dotGitFile: string): string | null {
  try {
    const line = readFileSync(dotGitFile, 'utf8').split(/\r?\n/).find(l => l.startsWith('gitdir:'))
    if (!line) return null
    const target = line.slice('gitdir:'.length).trim()
    if (!target) return null
    return real(isAbsolute(target) ? target : resolve(dirname(dotGitFile), target))
  } catch {
    return null
  }
}

/** A git folder's `commondir` (the repository's own git folder for a linked worktree), or null. */
function commonDirOf(gitDir: string): string | null {
  try {
    const target = readFileSync(join(gitDir, 'commondir'), 'utf8').trim()
    if (!target) return null
    return real(isAbsolute(target) ? target : resolve(gitDir, target))
  } catch {
    return null
  }
}

/** The git folder of the checkout at `top` alone, with its HEAD and its index: `.git`, or where its `.git` file leads. */
export function ownGitDir(top: string): string | null {
  const dotGit = join(top, '.git')
  return isDirectory(dotGit) ? dotGit : gitdirOf(dotGit)
}

/** The git folders a commit in `cwd` writes that are not inside `cwd` itself. */
export function gitWriteFolders(cwd: string): string[] {
  const top = real(cwd)
  const dotGit = findDotGit(top)
  if (!dotGit) return []
  const folders: string[] = []
  if (isDirectory(dotGit)) {
    folders.push(real(dotGit))
  } else {
    const gitDir = gitdirOf(dotGit)
    if (!gitDir || !isDirectory(gitDir)) return []
    folders.push(gitDir)
    const common = commonDirOf(gitDir)
    if (common && isDirectory(common)) folders.push(common)
  }
  const within = (path: string) => path === top || path.startsWith(`${top}${sep}`)
  return [...new Set(folders)].filter(path => !within(path))
}

/**
 * The top of the thread worktree that `cwd` is a folder of (`<config>/worktrees/<name>` for `<name>/services/orders`,
 * where a workstream in a repository's subfolder works), or null when `cwd` is the top itself or no worktree's folder.
 * The sandbox hides the config folder, so without the top a command would find no repository around its folder.
 */
export function threadWorktreeTop(cwd: string, configDir: string): string | null {
  const base = resolve(configDir, 'worktrees')
  const [name, ...below] = relative(base, resolve(cwd)).split(sep)
  if (!name || name === '..' || isAbsolute(name) || below.length === 0) return null
  const top = join(base, name)
  return isDirectory(top) ? top : null
}

/**
 * The repository's git folder for `cwd` (`.git` of a checkout, or the `commondir` of a linked worktree's git folder),
 * or null. RUN-21 lists the repository's linked worktrees from it.
 */
export function commonGitDir(cwd: string): string | null {
  const dotGit = findDotGit(real(cwd))
  if (!dotGit) return null
  if (isDirectory(dotGit)) return real(dotGit)
  const gitDir = gitdirOf(dotGit)
  if (!gitDir || !isDirectory(gitDir)) return null
  const common = commonDirOf(gitDir)
  return common && isDirectory(common) ? common : gitDir
}

/**
 * The folders of a repository's linked worktrees, as `<common>/worktrees/<name>/gitdir` names them (each names the
 * worktree's `.git` file), resolved; at most `max`, only those that exist. Nothing is checked here: the names are the
 * repository's own to write, so a caller binds them only after its own checks (RUN-21).
 */
export function linkedWorktreeFolders(commonDir: string, max = 256): string[] {
  const out: string[] = []
  let names: string[] = []
  try {
    names = readdirSync(join(commonDir, 'worktrees'))
  } catch {
    return out
  }
  for (const name of names.slice(0, max)) {
    try {
      const target = readFileSync(join(commonDir, 'worktrees', name, 'gitdir'), 'utf8').trim()
      if (!target) continue
      const folder = dirname(isAbsolute(target) ? target : resolve(commonDir, 'worktrees', name, target))
      if (isDirectory(folder)) out.push(real(folder))
    } catch { /* an unreadable entry: git skips it too */ }
  }
  return [...new Set(out)]
}
