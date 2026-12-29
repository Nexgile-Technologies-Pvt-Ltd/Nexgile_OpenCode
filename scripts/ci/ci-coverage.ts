/**
 * Every workspace package is type-checked and linted in CI (FND-02, docs/ci.md).
 *
 *   bun scripts/ci/ci-coverage.ts       # prints the gaps, exits 1 if there are any
 *
 * CI runs the root scripts `typecheck:all` (Validate) and `lint` (the lint job).
 * This follows those scripts the way the shell would (`cd`, `&&`, `bun run
 * <script>` in the root or in a package, `tsc`, `eslint`) and reports:
 *
 * - a package in `apps/*` or `packages/*` that `typecheck:all` never
 *   type-checks, unless it is on NO_TYPESCRIPT (packages with no TypeScript);
 * - a package with a `lint` script that `lint` never runs;
 * - a `bun run <name>` in those scripts that names no script;
 * - a NO_TYPESCRIPT entry that is gone or has a tsconfig.json.
 *
 * scripts/__tests__/ci-coverage.test.ts runs it on the repository and on fixtures.
 */

import { existsSync, readdirSync, readFileSync } from 'fs'
import { join, posix, resolve } from 'path'

export interface RootPackageJson {
  scripts?: Record<string, string>
  workspaces?: string[] | { packages?: string[] }
}

export interface WorkspacePackage {
  /** Folder relative to the repository root, with `/`: `apps/web`. */
  dir: string
  scripts: Record<string, string>
  /** It has a tsconfig.json or .ts/.tsx sources under src/. */
  hasTypeScript: boolean
}

/** Packages with no TypeScript, so `typecheck:all` has nothing to check (folder → why). */
export const NO_TYPESCRIPT: Record<string, string> = {}

/** What a command line does, from the folder it runs in. */
type Effect =
  | { kind: 'cd'; dir: string }
  | { kind: 'typecheck'; dir: string }
  | { kind: 'lint'; dir: string }
  | { kind: 'run'; dir: string; script: string }
  | { kind: 'other' }

const SHELL_SEPARATORS = /&&|\|\||;/

function normalizeDir(dir: string): string {
  const normalized = posix.normalize(dir.split('\\').join('/')).replace(/\/$/, '')
  return normalized === '' ? '.' : normalized
}

function tokenize(command: string): string[] {
  return (command.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map(t => t.replace(/^["']|["']$/g, ''))
}

/** The effect of one command (no `&&` inside) run in `cwd`. */
export function interpretCommand(command: string, cwd: string): Effect {
  let tokens = tokenize(command)
  while (tokens[0] && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0])) tokens = tokens.slice(1) // FOO=bar cmd
  if (tokens.length === 0) return { kind: 'other' }
  if (tokens[0] === 'cd') return { kind: 'cd', dir: normalizeDir(posix.join(cwd, tokens[1] ?? '.')) }

  // `bun --cwd <dir> run x`, `bun run --cwd=<dir> x`: the folder for this command only
  let dir = cwd
  const rest: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!
    if (token === '--cwd' && tokens[i + 1]) {
      dir = normalizeDir(posix.join(cwd, tokens[++i]!))
    } else if (token.startsWith('--cwd=')) {
      dir = normalizeDir(posix.join(cwd, token.slice('--cwd='.length)))
    } else {
      rest.push(token)
    }
  }

  let [program, ...args] = rest as [string, ...string[]]
  if ((program === 'bun' && args[0] === 'x') || program === 'bunx' || program === 'npx') {
    program = (program === 'bun' ? args[1] : args[0]) ?? ''
    args = program === 'bun' ? args.slice(2) : args.slice(1)
    while (program.startsWith('-')) [program = '', ...args] = args // npx --yes eslint
  }
  // the file of a package's own `tsc`: `bun ../../node_modules/typescript-7/bin/tsc --noEmit`
  if ((program === 'bun' || program === 'node') && /(^|\/)node_modules\/typescript[\w-]*\/bin\/tsc$/.test(args[0] ?? '')) return typecheckEffect(dir, args.slice(1))
  if (program === 'bun' && args[0] === 'run') {
    const target = args.slice(1).find(a => !a.startsWith('-'))
    if (!target) return { kind: 'other' }
    if (target === 'tsc') return typecheckEffect(dir, args.slice(2))
    if (target === 'eslint') return { kind: 'lint', dir }
    if (/\.(ts|tsx|js|mjs|cjs)$/.test(target)) return { kind: 'other' }
    return { kind: 'run', dir, script: target }
  }
  if (program === 'tsc') return typecheckEffect(dir, args)
  if (program === 'eslint') return { kind: 'lint', dir }
  return { kind: 'other' }
}

function typecheckEffect(dir: string, args: string[]): Effect {
  const index = args.findIndex(a => a === '-p' || a === '--project')
  const project = index >= 0 ? args[index + 1] : args.find(a => a.startsWith('--project='))?.slice('--project='.length)
  if (!project) return { kind: 'typecheck', dir }
  const target = normalizeDir(posix.join(dir, project))
  return { kind: 'typecheck', dir: target.endsWith('.json') ? normalizeDir(posix.dirname(target)) : target }
}

export interface Reach {
  typechecked: Set<string>
  linted: Set<string>
  /** `bun run <name>` calls that name no script, as `<where>: <name>`. */
  missingScripts: string[]
  /** Every script run on the way, as `{ dir, name, script }`. */
  scripts: { dir: string; name: string; script: string }[]
}

/** Follow root script `entry` and record which folders it type-checks and lints. */
export function followScript(root: RootPackageJson, packages: WorkspacePackage[], entry: string): Reach {
  const reach: Reach = { typechecked: new Set(), linted: new Set(), missingScripts: [], scripts: [] }
  const byDir = new Map(packages.map(p => [p.dir, p]))
  const scriptsAt = (dir: string): Record<string, string> | undefined => (dir === '.' ? root.scripts ?? {} : byDir.get(dir)?.scripts)
  const visiting = new Set<string>()

  const walk = (dir: string, name: string): void => {
    const key = `${dir}#${name}`
    if (visiting.has(key)) return
    const script = scriptsAt(dir)?.[name]
    if (script === undefined) {
      reach.missingScripts.push(`${dir === '.' ? 'root' : dir}: ${name}`)
      return
    }
    visiting.add(key)
    if (!reach.scripts.some(s => s.dir === dir && s.name === name)) reach.scripts.push({ dir, name, script })
    let cwd = dir
    for (const command of script.split(SHELL_SEPARATORS)) {
      const effect = interpretCommand(command, cwd)
      if (effect.kind === 'cd') cwd = effect.dir
      else if (effect.kind === 'typecheck') reach.typechecked.add(effect.dir)
      else if (effect.kind === 'lint') reach.linted.add(effect.dir)
      else if (effect.kind === 'run') {
        // `bun run x` in a folder without a package.json runs the nearest one's script; here that is the root's.
        const owner = effect.dir === '.' || byDir.has(effect.dir) ? effect.dir : '.'
        walk(owner, effect.script)
      }
    }
    visiting.delete(key)
  }
  walk('.', entry)
  return reach
}

export interface CoverageOptions {
  noTypeScript?: Record<string, string>
  typecheckEntry?: string
  lintEntry?: string
}

/** Every gap, one line each; empty when CI type-checks and lints every package. */
export function findCoverageGaps(root: RootPackageJson, packages: WorkspacePackage[], options: CoverageOptions = {}): string[] {
  const noTypeScript = options.noTypeScript ?? NO_TYPESCRIPT
  const typecheckEntry = options.typecheckEntry ?? 'typecheck:all'
  const lintEntry = options.lintEntry ?? 'lint'
  const typecheck = followScript(root, packages, typecheckEntry)
  const lint = followScript(root, packages, lintEntry)
  const gaps: string[] = []

  for (const missing of [...typecheck.missingScripts, ...lint.missingScripts]) {
    gaps.push(`${missing}: \`bun run\` names a script that does not exist`)
  }
  for (const pkg of packages) {
    if (!typecheck.typechecked.has(pkg.dir) && !(pkg.dir in noTypeScript)) {
      gaps.push(
        pkg.scripts.typecheck !== undefined
          ? `${pkg.dir}: has a \`typecheck\` script that \`${typecheckEntry}\` does not reach`
          : `${pkg.dir}: \`${typecheckEntry}\` does not type-check it (add a \`typecheck\` script and run it from \`${typecheckEntry}\`, or list it in NO_TYPESCRIPT if it has no TypeScript)`,
      )
    }
    if (pkg.scripts.lint !== undefined && !lint.linted.has(pkg.dir)) {
      gaps.push(`${pkg.dir}: has a \`lint\` script that \`${lintEntry}\` does not reach`)
    }
  }
  const dirs = new Set(packages.map(p => p.dir))
  for (const dir of Object.keys(noTypeScript)) {
    const pkg = packages.find(p => p.dir === dir)
    if (!dirs.has(dir)) gaps.push(`${dir}: listed in NO_TYPESCRIPT but is not a workspace package`)
    else if (pkg?.hasTypeScript) gaps.push(`${dir}: listed in NO_TYPESCRIPT but has TypeScript`)
  }
  return gaps
}

/**
 * Root scripts that CI also runs on Windows, where `bun run` uses Bun Shell
 * (https://bun.com/docs/runtime/shell): no `for`/`if`/`[`, no `$(…)`.
 */
export const WINDOWS_ENTRIES = ['test', 'typecheck:all', 'test:doc-tools', 'lint', 'electron:build', 'test:e2e']

const POSIX_ONLY: { pattern: RegExp; what: string }[] = [
  { pattern: /(^|[\s;&|])for\s+\w+\s+in\s/, what: '`for … in` loop' },
  { pattern: /(^|[\s;&|])if\s/, what: '`if` statement' },
  { pattern: /(^|[\s;&|])\[\s/, what: '`[ … ]` test' },
  { pattern: /\$\(/, what: '`$(…)` command substitution' },
  { pattern: /`/, what: 'backtick command substitution' },
]

/** POSIX-shell constructs in a script that Bun Shell does not run on Windows. */
export function posixOnlySyntax(script: string): string[] {
  // Quoted strings are arguments, not shell syntax
  const unquoted = script.replace(/'[^']*'|"[^"]*"/g, '""')
  return POSIX_ONLY.filter(({ pattern }) => pattern.test(unquoted)).map(({ what }) => what)
}

/** Scripts reached from WINDOWS_ENTRIES that use POSIX-only syntax, one line each. */
export function findWindowsShellProblems(root: RootPackageJson, packages: WorkspacePackage[], entries: string[] = WINDOWS_ENTRIES): string[] {
  const problems: string[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    for (const { dir, name, script } of followScript(root, packages, entry).scripts) {
      const key = `${dir}#${name}`
      if (seen.has(key)) continue
      seen.add(key)
      const found = posixOnlySyntax(script)
      if (found.length > 0) problems.push(`${dir === '.' ? 'root' : dir} script \`${name}\` (run by \`bun run ${entry}\`): ${found.join(', ')}`)
    }
  }
  return problems
}

function workspacePatterns(root: RootPackageJson): string[] {
  const workspaces = root.workspaces
  if (Array.isArray(workspaces)) return workspaces
  return workspaces?.packages ?? []
}

function hasTypeScriptSources(dir: string): boolean {
  if (existsSync(join(dir, 'tsconfig.json'))) return true
  const src = join(dir, 'src')
  if (!existsSync(src)) return false
  const stack = [src]
  while (stack.length > 0) {
    const current = stack.pop()!
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue
      if (entry.isDirectory()) stack.push(join(current, entry.name))
      else if (/\.tsx?$/.test(entry.name)) return true
    }
  }
  return false
}

/** The workspace packages under `rootDir` (patterns of the form `group/*`). */
export function listWorkspacePackages(rootDir: string, root: RootPackageJson): WorkspacePackage[] {
  const packages: WorkspacePackage[] = []
  for (const pattern of workspacePatterns(root)) {
    const match = pattern.match(/^([\w.-]+)\/\*$/)
    if (!match) throw new Error(`Unsupported workspace pattern ${pattern} (only "<folder>/*" is supported)`)
    const group = join(rootDir, match[1]!)
    if (!existsSync(group)) continue
    for (const entry of readdirSync(group, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const file = join(group, entry.name, 'package.json')
      if (!entry.isDirectory() || !existsSync(file)) continue
      const json = JSON.parse(readFileSync(file, 'utf-8')) as { scripts?: Record<string, string> }
      packages.push({ dir: `${match[1]}/${entry.name}`, scripts: json.scripts ?? {}, hasTypeScript: hasTypeScriptSources(join(group, entry.name)) })
    }
  }
  return packages
}

export function repositoryCoverageGaps(rootDir: string = resolve(import.meta.dir, '..', '..')): string[] {
  const root = JSON.parse(readFileSync(join(rootDir, 'package.json'), 'utf-8')) as RootPackageJson
  const packages = listWorkspacePackages(rootDir, root)
  return [...findCoverageGaps(root, packages), ...findWindowsShellProblems(root, packages)]
}

if (import.meta.main) {
  const gaps = repositoryCoverageGaps()
  for (const gap of gaps) console.error(gap)
  if (gaps.length > 0) process.exit(1)
  console.log('CI coverage: every package is type-checked, and every package with a lint script is linted.')
}
