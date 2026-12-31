/**
 * What the look through the notes (WIS-7) reads of the repository: whether a file, a command, a setting or a link that a note names is there. Nothing that a note names is
 * run, and nothing is said about a name that nobody can be sure of: a file that the history never had may be one that is still to come.
 */

import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { refsOf, type Ref, type RepositoryFacts, type TidyNote } from '@nexgile/shared/memory/tidy'
import { git } from '../services/source-control/git-exec'

/** So many names of one memory are looked up; the rest counts as there. */
const MOST_NAMES = 2_000
/** For so many missing files the day is looked up on which they were deleted: this reads the history. */
const MOST_IN_HISTORY = 60
/** The same for settings, where the history is read for a word in every file. */
const MOST_SETTINGS = 12
const MOST_PACKAGES = 300
const MOST_BYTES = 1024 * 1024
const TIMEOUT_MS = 20_000
const LOCK_FILES = ['package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb']

const chunks = <T>(list: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size))
const anywhere = (name: string): string => `:(top,glob)**/${name}`
const isThere = (path: string): Promise<boolean> => lstat(path).then(() => true, () => false)

async function smallFile(path: string): Promise<string | null> {
  const about = await lstat(path).catch(() => null)
  return about?.isFile() && about.size <= MOST_BYTES ? readFile(path, 'utf-8').catch(() => null) : null
}

interface Scripts {
  names: Set<string>
  /** One could not be read: then no command is said to be gone. */
  isWhole: boolean
}

export interface Looked extends RepositoryFacts {
  /** False: there is no repository to look into, so files and commands were not checked. */
  isRepository: boolean
}

/** `folder`: the folder of the workstream; `beside`: where the notes lie, for the links of an index. */
export async function lookAtRepository(folder: string | undefined, beside: string, notes: readonly TidyNote[]): Promise<Looked> {
  const refs = new Map<string, Ref>()
  for (const { text } of notes) for (const ref of refsOf(text)) if (refs.size < MOST_NAMES) refs.set(ref.name, ref)
  const missing = new Map<string, { at?: string }>()
  const run = async (args: string[]): Promise<string | null> => {
    const { ok, stdout } = await git(root!, args, { timeoutMs: TIMEOUT_MS })
    return ok ? stdout : null
  }
  const top = folder ? await git(folder, ['rev-parse', '--show-toplevel'], { timeoutMs: TIMEOUT_MS }).then(({ ok, stdout }) => (ok ? stdout.trim() : ''), () => '') : ''
  const root = top || undefined

  const links = [...refs.values()].filter(({ what }) => what === 'link')
  const files = [...refs.values()].filter(({ what }) => what === 'file')
  const tracked = new Set<string>()
  if (root) {
    for (const part of chunks([...files, ...links].map(({ name }) => name), 100)) {
      const list = await run(['ls-files', '-z', '--full-name', '--', ...part.map(anywhere)])
      // Git gave no answer: nobody can say what is missing
      if (list === null) return { missing, files: new Set(), isRepository: false }
      for (const file of list.split('\0')) if (file) tracked.add(file)
    }
  }
  const known = [...tracked]
  const isTracked = (name: string) => tracked.has(name) || known.some(file => file.endsWith(`/${name}`))

  for (const { name } of links) if (!isTracked(name) && !(await isThere(join(beside, name))) && !(root && await isThere(join(root, name)))) missing.set(name, {})
  if (!root) return { missing, files: new Set(), isRepository: false }

  const away: string[] = []
  for (const { name } of files) if (!isTracked(name) && !(await isThere(join(root, name))) && !(await isThere(join(folder!, name)))) away.push(name)
  for (const part of chunks(away.slice(0, MOST_IN_HISTORY), 12)) {
    await Promise.all(part.map(async (name) => {
      const last = await run(['log', '-1', '--no-renames', '--diff-filter=D', '--format=%cI', '--', anywhere(name)])
      if (last?.trim()) missing.set(name, { at: last.trim().slice(0, 10) })
    }))
  }

  // A setting that the repository never named comes from somewhere else, such as the secrets of the host: nothing is said about it
  const settings = [...refs.values()].flatMap(({ what, name }) => (what === 'setting' ? [name] : [])).slice(0, MOST_NAMES)
  if (settings.length > 0) {
    // Exit code 1 without a word: none of them is there
    const { ok, stdout, stderr } = await git(root, ['grep', '-I', '-h', '-o', '-w', '-F', ...settings.flatMap(name => ['-e', name])], { timeoutMs: TIMEOUT_MS })
    const there = new Set(stdout.split('\n'))
    const gone = ok || (!stdout && !stderr) ? settings.filter(name => !there.has(name)).slice(0, MOST_SETTINGS) : []
    for (const part of chunks(gone, 4)) {
      await Promise.all(part.map(async (name) => {
        const last = await run(['log', '-1', '--no-renames', '--format=%cI', '-S', name])
        if (last?.trim()) missing.set(name, { at: last.trim().slice(0, 10) })
      }))
    }
  }

  const [packages, scripts] = await packagesOf(root, run)
  const targets = [...refs.values()].some(({ script }) => script?.of === 'make') ? await targetsOf(root, run) : null
  for (const { name, script } of refs.values()) {
    if (!script) continue
    const from = script.of === 'make' ? targets : scripts
    // `bun run eslint` starts the program of a package, where no script has this name
    if (from?.isWhole && !from.names.has(script.name) && !(script.of === 'package' && (packages.has(script.name) || script.name === 'start' || script.name.startsWith('-')))) missing.set(name, {})
  }

  const lockFiles = await Promise.all(LOCK_FILES.map(async file => (await isThere(join(root, file)) ? [file] : [])))
  return { missing, packages: { file: 'package.json', names: packages }, files: new Set(lockFiles.flat()), isRepository: true }
}

type Run = (args: string[]) => Promise<string | null>

/** The packages and the scripts of every `package.json`. */
async function packagesOf(root: string, run: Run): Promise<[Set<string>, Scripts | null]> {
  const list = (await run(['ls-files', '-z', '--full-name', '--', anywhere('package.json')]))?.split('\0').filter(Boolean) ?? []
  const names = new Set<string>()
  const scripts: Scripts = { names: new Set(), isWhole: list.length <= MOST_PACKAGES }
  for (const file of list.slice(0, MOST_PACKAGES)) {
    try {
      const read = JSON.parse(await smallFile(join(root, file)) ?? '') as Record<string, unknown>
      for (const key of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'catalog']) for (const name of Object.keys(read[key] ?? {})) names.add(name)
      for (const name of Object.keys(read.scripts ?? {})) scripts.names.add(name)
    } catch {
      scripts.isWhole = false
    }
  }
  return [names, list.length ? scripts : null]
}

/** The targets of every Makefile; one that takes others in, or makes its targets by a pattern, may have more than can be read here. */
async function targetsOf(root: string, run: Run): Promise<Scripts> {
  const list = (await run(['ls-files', '-z', '--full-name', '--', ...['Makefile', 'makefile', 'GNUmakefile'].map(anywhere)]))?.split('\0').filter(Boolean) ?? []
  const targets: Scripts = { names: new Set(), isWhole: true }
  for (const file of list.slice(0, MOST_PACKAGES)) {
    const text = await smallFile(join(root, file))
    if (text === null || /^\s*-?include\s|^[^\t#:=]*%[^:=]*:|^\s*\$\(/m.test(text)) targets.isWhole = false
    for (const [, names] of (text ?? '').matchAll(/^([\w./ -]+?)\s*::?(?!=)/gm)) for (const name of names!.split(/\s+/)) targets.names.add(name)
  }
  return targets
}
