/**
 * The files of a folder that belong to no project of a language server and may use a name.
 *
 * TypeScript's server learns from a `tsconfig.json` or `jsconfig.json` which files belong together. Where there is
 * none (Playwright tests beside a .NET solution, a plain JavaScript project) it knows the open files and what they
 * import, never a file that imports them: a list of uses would lack it, and a rename would leave it with the old name
 * without a word. Before both questions such files are opened in the server (lsp-manager.ts); this finds them.
 */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, dirname, extname, join, sep } from 'node:path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { readProjectFile } from '@nexgile/shared/agent/project-files'

/** More than anybody names alike in a folder without a project; those that import the file itself come first */
export const MAX_LOOSE_FILES = 300
/** Larger ones are bundles, which nobody renames in */
const MAX_FILE_BYTES = 1024 * 1024
const SEARCH_TIMEOUT_MS = 20_000

export interface LooseFile { path: string; text: string }

export interface LooseFilesQuery {
  root: string
  /** The file asked about */
  path: string
  /** The name asked about */
  name: string
  /** With the dot, lower case */
  extensions: readonly string[]
  /** The files that say what belongs together, such as `tsconfig.json` */
  projectFiles: readonly string[]
}

/** The name at a 0-based offset: the pointer stands in it or right behind it. Empty where there is none. */
export function nameAt(text: string, offset: number): string {
  const before = /[\p{ID_Continue}$\u200c\u200d]*$/u.exec(text.slice(Math.max(0, offset - 500), offset))![0]
  const after = /^[\p{ID_Continue}$\u200c\u200d]*/u.exec(text.slice(offset, offset + 500))![0]
  return before + after
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/**
 * `git grep` for files with one of the texts, or null when it cannot tell. In a repository it reads what Git tracks or
 * would add; `anywhere` reads any folder.
 */
function filesWith(root: string, texts: readonly string[], extensions: readonly string[], anywhere: boolean): Promise<string[] | null> {
  const args = [
    '-c', 'core.fsmonitor=false', 'grep', anywhere ? '--no-index' : '--untracked', '-lzIF',
    ...texts.flatMap(text => ['-e', text]),
    '--', ...extensions.map(extension => `:(icase)*${extension}`), ':(exclude,glob)**/node_modules/**',
  ]
  return new Promise((resolve) => {
    execFile(programOnPath('git'), args, { cwd: root, maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: SEARCH_TIMEOUT_MS }, (error, stdout) => {
      // It ends with 1 when nothing has the text
      if (error && error.code !== 1) resolve(null)
      else resolve(stdout.split('\0').filter(Boolean).map(name => join(root, name)))
    })
  })
}

/** Whether a project file stands in the folder of a file or in one above it, up to `root`. */
function projectLookup(root: string, projectFiles: readonly string[]): (path: string) => boolean {
  const known = new Map<string, boolean>()
  const hasProject = (folder: string): boolean => {
    const before = known.get(folder)
    if (before !== undefined) return before
    const found = projectFiles.some(name => existsSync(join(folder, name)))
      || (folder !== root && folder.startsWith(root) && dirname(folder) !== folder && hasProject(dirname(folder)))
    known.set(folder, found)
    return found
  }
  return path => hasProject(dirname(path))
}

/** The files that may use the name and that the server knows only when they are open, without the one asked about. */
export async function looseFilesWith({ root, path, name, extensions, projectFiles }: LooseFilesQuery): Promise<LooseFile[]> {
  const inProject = projectLookup(root, projectFiles)
  // A project file at the top speaks for the whole folder
  if (!name || projectFiles.some(file => existsSync(join(root, file)))) return []
  // An import of the file itself counts too: a default export has another name there
  const own = basename(path, extname(path))
  const found = await filesWith(root, [name, own], extensions, false) ?? await filesWith(root, [name, own], extensions, true) ?? []
  const loose = found.filter(each => each !== path && !each.includes(`${sep}node_modules${sep}`) && !inProject(each))

  const importsIt = new RegExp(`["'\`/]${escaped(own)}(?:\\.[cm]?[jt]sx?)?["'\`]`)
  const importers: LooseFile[] = []
  const others: LooseFile[] = []
  for (const each of loose) {
    if (importers.length >= MAX_LOOSE_FILES) break
    const info = await stat(each).catch(() => null)
    if (!info?.isFile() || info.size > MAX_FILE_BYTES) continue
    const text = await readProjectFile(each).then(bytes => bytes.toString('utf8'), () => null)
    if (text === null) continue
    if (importsIt.test(text)) importers.push({ path: each, text })
    else if (others.length < MAX_LOOSE_FILES && text.includes(name)) others.push({ path: each, text })
  }
  return [...importers, ...others].slice(0, MAX_LOOSE_FILES)
}
