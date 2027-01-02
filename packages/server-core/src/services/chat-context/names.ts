/**
 * The names of a project's files, functions and packages, for dictation (EVR-3): a model that listens is told the first ones, and the window
 * writes the rest right in what it heard (`@nexgile/shared/dictation`). Those that people worked on last come first.
 *
 * Names only, never a line of code, and none of a file that the agent ignore files keep from models.
 */
import { basename, join, resolve } from 'node:path'
import { DICTATION_NAME_MAX_LENGTH, DICTATION_NAMES_MAX } from '@nexgile/shared/dictation'
import { git, listFiles } from './files'
import type { ContextIgnore } from './ignore'
import { readProjectFile } from '@nexgile/shared/agent/project-files'

const FILES_MAX = 20_000
/** Commits whose files count as worked on last. */
const RECENT_COMMITS = 40
/** For so long an answer stands: one dictates several times in a row. */
const KEPT_MS = 5 * 60 * 1000
const KEPT_PROJECTS = 20

/** What declares a name in the usual languages. A name of fewer than five letters is a word that one says anyway. */
const DECLARED = '(function|class|interface|type|struct|enum|trait|def|func|fn|const)[[:space:]]+[A-Za-z_][A-Za-z0-9_]{4,}'
/** Of one file, so that a generated one does not fill the list. */
const DECLARED_PER_FILE = 40

/** Files of a build or a tool, whose names nobody says. */
const UNSAID = /(?:^|\/)(?:node_modules|vendor|dist|build|\.git)\/|\.(?:lock|map|snap|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|pdf|zip)$|\.min\./i

const kept = new Map<string, { until: number; names: Promise<string[]> }>()

/** The names of the project in `dir`, at most `DICTATION_NAMES_MAX`. */
export function projectNames(dir: string, ignore?: ContextIgnore, now = Date.now()): Promise<string[]> {
  const root = resolve(dir)
  const known = kept.get(root)
  // Ignore files may have changed since, and say what never leaves
  if (known && known.until > now && !ignore?.active) return known.names
  const names = read(root, ignore)
  if (!ignore?.active) {
    if (kept.size >= KEPT_PROJECTS) kept.delete(kept.keys().next().value!)
    kept.set(root, { until: now + KEPT_MS, names })
    names.catch(() => kept.delete(root))
  }
  return names
}

async function read(root: string, ignore: ContextIgnore | undefined): Promise<string[]> {
  const isIgnored = (path: string) => ignore?.check(join(root, path), false) != null
  const [listed, changed, log, packages] = await Promise.all([
    listFiles(root, FILES_MAX, ignore?.active ? (path, isDir) => ignore.check(path, isDir) !== null : undefined),
    git(root, ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--', '.']),
    git(root, ['log', `-${RECENT_COMMITS}`, '--format=', '--name-only', '--relative', '-z', '--', '.']),
    packageNames(root),
  ])
  const files = new Set(listed.files.filter(path => !UNSAID.test(path)))
  const recent = [...changed.stdout.split('\0').map(line => line.slice(3)), ...log.stdout.split(/[\0\n]/)].filter(path => files.has(path))
  const names = new Set<string>()
  const add = (name: string) => {
    if (names.size < DICTATION_NAMES_MAX && name.length <= DICTATION_NAME_MAX_LENGTH) names.add(name)
  }
  const recentFiles = [...new Set(recent)]
  // Only the first few are told to the model: each file with the first function of it that is no usual word
  const declaredIn = listed.gitAware && recentFiles.length > 0 ? await declared(root, recentFiles.slice(0, 200), isIgnored) : new Map<string, string[]>()
  for (const path of recentFiles) {
    add(basename(path))
    const told = declaredIn.get(path)?.find(name => /[\p{Ll}\d]\p{Lu}|_/u.test(name))
    if (told) add(told)
  }
  for (const found of declaredIn.values()) found.forEach(add)
  for (const name of packages) add(name)
  for (const path of files) add(basename(path))
  if (listed.gitAware && names.size < DICTATION_NAMES_MAX) for (const found of (await declared(root, ['.'], isIgnored)).values()) found.forEach(add)
  return [...names]
}

/** The functions, classes and types that these files declare, or the files of these folders, by file. */
async function declared(root: string, paths: readonly string[], isIgnored: (path: string) => boolean): Promise<Map<string, string[]>> {
  const found = await git(root, ['grep', '-I', '-z', '-o', '-w', '-E', '-m', String(DECLARED_PER_FILE), '-e', DECLARED, '--', ...paths.map(path => `:(literal)${path}`)])
  const names = new Map<string, string[]>()
  let count = 0
  let file = ''
  let isLeftOut = false
  // `<path>\0<words>` on each line
  for (const line of found.stdout.split('\n')) {
    const [path, words] = line.split('\0')
    if (!path || !words) continue
    if (path !== file) [file, isLeftOut] = [path, UNSAID.test(path) || isIgnored(path)]
    if (isLeftOut) continue
    const name = words.split(/\s+/).at(-1)!
    const known = names.get(path)
    if (known) known.push(name)
    else names.set(path, [name])
    if (++count >= DICTATION_NAMES_MAX) break
  }
  return names
}

/** The packages that the project's own list names. */
async function packageNames(root: string): Promise<string[]> {
  const text = (name: string) => readProjectFile(join(root, name)).then((bytes) => bytes.toString('utf8'), () => '')
  const [npm, python, go] = await Promise.all([text('package.json'), text('requirements.txt'), text('go.mod')])
  const names: string[] = []
  try {
    const { dependencies, devDependencies } = JSON.parse(npm || '{}') as Record<string, unknown>
    for (const group of [dependencies, devDependencies]) if (typeof group === 'object' && group !== null) names.push(...Object.keys(group))
  } catch {
    // Somebody is writing it
  }
  for (const [, name] of python.matchAll(/^([A-Za-z][\w.-]*)/gm)) names.push(name!)
  for (const [, name] of go.matchAll(/^\s*(?:require\s+)?[\w.-]+\.\w+\/\S*?([\w.-]+)\s+v\d/gm)) names.push(name!)
  return names
}
