#!/usr/bin/env bun
/**
 * Checks the modules the runner can load (RUN-02): follows the imports of the given entry files through the
 * repository's own code (never into node_modules) and reports each import of a package that
 *
 *   - does not resolve from the importing file (`--mode resolve`, the default: the runner image's build runs
 *     it against the production install, so a runtime import that only a devDependency provides fails the
 *     build instead of the first start or a rarely used code path), or
 *   - is declared in no production dependency list (`--mode declared`: `dependencies`, `optionalDependencies`
 *     or `peerDependencies` of the importing file's package.json or of the repository's root package.json,
 *     the two places the image's filtered production install takes packages from; the unit tests run this
 *     one on the repository, so the same mistake fails `bun test` too).
 *
 *   bun apps/cloud-runner/scripts/check-imports.ts [--mode resolve|declared] [--ignore <package>]... [<entry>...]
 *
 * Without entries it checks what the runner loads (`runnerEntries`). Type-only imports (`import type`,
 * `export type`) are not followed: they are gone at run time. Builtins (`node:*`, `bun:*`, `bun` and Node's own
 * module names) are skipped, and so are the packages in `OPTIONAL_IMPORTS`, each loaded only behind a guard;
 * `--ignore` adds one. Prints one line per problem and exits 1 when there is any.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'

export type CheckMode = 'resolve' | 'declared'

export interface ImportProblem {
  /** The importing file, absolute. */
  file: string
  /** The specifier as written. */
  specifier: string
  reason: string
}

export interface ImportCheckResult {
  problems: ImportProblem[]
  /** How many of the repository's own files were read. */
  filesChecked: number
}

export interface ImportCheckOptions {
  mode?: CheckMode
  /** Packages whose imports are known to be optional; never reported. */
  ignore?: string[]
  /** The repository root, for `declared`: its package.json counts for every file. Default: found upwards from the first entry. */
  rootDir?: string
}

/**
 * Packages the runner's code imports only behind a guard (a try/catch or a desktop-only branch), so they are not
 * installed in the image. A new entry needs the reason it can be missing.
 */
export const OPTIONAL_IMPORTS: Readonly<Record<string, string>> = {
  electron: 'desktop only: open-url.ts and the others load it inside try/catch when running in Electron',
  kerberos: "the Pi agent server's Negotiate proxy authentication; without it that one proxy scheme reports that it needs the package",
}

/**
 * What the runner loads, from the repository root: its entry and the network interceptor its sessions preload
 * (runtime-resolver.ts), and for `resolve` also the Pi agent server's bundle (packages/pi-agent-server/dist,
 * built by its build.ts with its dependencies inside, so only its own few external imports have to resolve; its source
 * needs no production install, so `declared` leaves it out). The threads and processes that look at messages (CTL-13) are started by the address of their file,
 * so no import leads to them; the packages of the Runtime that they load are links in the image and no dependencies (infra/Dockerfile.runner says why).
 */
export function runnerEntries(rootDir: string, mode: CheckMode): string[] {
  const entries = [
    join(rootDir, 'apps/cloud-runner/src/index.ts'),
    // The egress gateway is a mode of the same image (RUN-09, infra/runner/security/README.md "Network")
    join(rootDir, 'apps/cloud-runner/src/egress-gateway.ts'),
    join(rootDir, 'packages/shared/src/unified-network-interceptor.ts'),
  ]
  if (mode === 'resolve') entries.push(join(rootDir, 'packages/pi-agent-server/dist/index.js'), ...MESSAGE_CHECKS.map(file => join(rootDir, file)))
  return entries
}

const MESSAGE_CHECKS = ['apps/cloud-runner/src/message-rules/worker.ts', 'packages/agent-runtime/src/content-checks/meaning/worker.ts']

const BUILTINS = new Set(builtinModules)
const LOADERS: Record<string, 'ts' | 'tsx' | 'js' | 'jsx'> = {
  '.ts': 'ts', '.mts': 'ts', '.cts': 'ts', '.tsx': 'tsx', '.js': 'js', '.mjs': 'js', '.cjs': 'js', '.jsx': 'jsx',
}
const PRODUCTION_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'] as const

export function isBuiltin(specifier: string): boolean {
  if (specifier === 'bun' || specifier.startsWith('bun:') || specifier.startsWith('node:')) return true
  return BUILTINS.has(specifier) || BUILTINS.has(specifier.split('/')[0]!)
}

/** `@scope/name/sub/path` → `@scope/name`; `name/sub` → `name`; a relative or absolute path → undefined. */
export function packageName(specifier: string): string | undefined {
  if (specifier.startsWith('.') || specifier.startsWith('/')) return undefined
  const parts = specifier.split('/')
  if (specifier.startsWith('@')) return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : undefined
  return parts[0]
}

function insideNodeModules(path: string): boolean {
  return path.split(sep).includes('node_modules')
}

interface Manifest { dir: string; name?: string; declared: Set<string> }

function readManifest(path: string): Manifest {
  const json = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  const declared = new Set<string>()
  for (const field of PRODUCTION_FIELDS) {
    const deps = json[field]
    if (deps && typeof deps === 'object') for (const name of Object.keys(deps)) declared.add(name)
  }
  return { dir: dirname(path), name: typeof json.name === 'string' ? json.name : undefined, declared }
}

function findUp(start: string, file: string): string | undefined {
  let dir = start
  for (;;) {
    const candidate = join(dir, file)
    if (existsSync(candidate)) return candidate
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

/** The repository root: the nearest folder upwards whose package.json has `workspaces`. */
function findRoot(start: string): string | undefined {
  let dir = start
  for (;;) {
    const candidate = join(dir, 'package.json')
    if (existsSync(candidate)) {
      try {
        if ((JSON.parse(readFileSync(candidate, 'utf8')) as { workspaces?: unknown }).workspaces) return dir
      } catch { /* not JSON: keep looking */ }
    }
    const parent = dirname(dir)
    if (parent === dir) return undefined
    dir = parent
  }
}

export function checkImports(entries: string[], options: ImportCheckOptions = {}): ImportCheckResult {
  const mode = options.mode ?? 'resolve'
  const ignore = new Set([...Object.keys(OPTIONAL_IMPORTS), ...(options.ignore ?? [])])
  const problems: ImportProblem[] = []
  const manifests = new Map<string, Manifest>()
  const manifestFor = (path: string) => {
    let manifest = manifests.get(path)
    if (!manifest) manifests.set(path, manifest = readManifest(path))
    return manifest
  }
  const absoluteEntries = entries.map(entry => realpathSync(resolve(entry)))
  const rootDir = options.rootDir ?? (absoluteEntries[0] ? findRoot(dirname(absoluteEntries[0])) : undefined)
  const root = rootDir && existsSync(join(rootDir, 'package.json')) ? manifestFor(join(rootDir, 'package.json')) : undefined

  const seen = new Set<string>()
  const queue = [...absoluteEntries]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const loader = LOADERS[extname(file)]
    if (!loader) continue
    let imports: Array<{ path: string }>
    try {
      // scanImports does not take a `#!` line, which an entry file can start with.
      imports = new Bun.Transpiler({ loader }).scanImports(readFileSync(file, 'utf8').replace(/^#![^\n]*/, ''))
    } catch (error) {
      problems.push({ file, specifier: '', reason: `cannot be read or parsed: ${error instanceof Error ? error.message : String(error)}` })
      continue
    }
    const manifestPath = findUp(dirname(file), 'package.json')
    const own = manifestPath ? manifestFor(manifestPath) : undefined
    for (const { path: specifier } of imports) {
      if (isBuiltin(specifier)) continue
      const name = packageName(specifier)
      if (name && ignore.has(name)) continue
      if (mode === 'declared' && name && name !== own?.name && !own?.declared.has(name) && !root?.declared.has(name)) {
        problems.push({ file, specifier, reason: `${name === specifier ? 'is' : `(package "${name}") is`} in no production dependency list of ${own ? join(own.dir, 'package.json') : 'a package.json'}${root && root !== own ? ' or the root package.json' : ''}` })
      }
      let target: string
      try {
        target = Bun.resolveSync(specifier, dirname(file))
        // Bun answers some packages with its own module (node-fetch, for one): nothing on disk to follow.
        if (!isAbsolute(target)) continue
        target = realpathSync(target)
      } catch (error) {
        if (mode === 'resolve' || !name) {
          problems.push({ file, specifier, reason: `does not resolve: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}` })
        }
        continue
      }
      if (!insideNodeModules(target) && LOADERS[extname(target)]) queue.push(target)
    }
  }
  return { problems, filesChecked: seen.size }
}

function main(argv: string[]): number {
  let mode: CheckMode = 'resolve'
  const ignore: string[] = []
  const entries: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (arg === '--mode') {
      const value = argv[++i]
      if (value !== 'resolve' && value !== 'declared') { console.error('--mode is resolve or declared'); return 2 }
      mode = value
    } else if (arg === '--ignore') {
      const value = argv[++i]
      if (!value) { console.error('--ignore needs a package name'); return 2 }
      ignore.push(value)
    } else if (arg.startsWith('-')) {
      console.error('usage: bun apps/cloud-runner/scripts/check-imports.ts [--mode resolve|declared] [--ignore <package>]... [<entry>...]')
      return 2
    } else {
      entries.push(arg)
    }
  }
  if (entries.length === 0) entries.push(...runnerEntries(resolve(import.meta.dir, '../../..'), mode))
  const { problems, filesChecked } = checkImports(entries, { mode, ignore })
  for (const problem of problems) console.error(`${problem.file}: ${problem.specifier ? `"${problem.specifier}" ` : ''}${problem.reason}`)
  console.log(problems.length === 0
    ? `check-imports (${mode}): ${filesChecked} files, every import resolves${mode === 'declared' ? ' and is declared' : ''}`
    : `check-imports (${mode}): ${problems.length} problems in ${filesChecked} files`)
  return problems.length === 0 ? 0 : 1
}

if (import.meta.main) process.exit(main(process.argv.slice(2)))
