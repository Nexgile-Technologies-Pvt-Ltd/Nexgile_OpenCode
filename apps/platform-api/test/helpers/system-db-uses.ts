/** The scan behind src/__tests__/system-db-uses.test.ts: `db.system('<task>', …)` call sites against SYSTEM_DB_USES.md. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

export interface SystemCall {
  /** Path relative to the repository root. */
  file: string
  line: number
  /** The task literal, or null when the first argument is not a string literal. */
  task: string | null
}

export interface ListedUse {
  task: string
  file: string
  why: string
}

const CALL = /\.system\(\s*(?:'([^']*)'|"([^"]*)"|([^\s,)]))/g

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') out.push(...sourceFiles(path))
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) out.push(path)
  }
  return out
}

/** Every `.system(` call with an argument in the TypeScript files under `dirs` (tests excluded). */
export function findSystemCalls(root: string, dirs: string[]): SystemCall[] {
  const calls: SystemCall[] = []
  for (const dir of dirs) {
    for (const path of sourceFiles(join(root, dir))) {
      const text = readFileSync(path, 'utf8')
      for (const m of text.matchAll(CALL)) {
        const line = text.slice(0, m.index).split('\n').length
        // With `/` on every OS, as SYSTEM_DB_USES.md lists the files (DSK-06)
        calls.push({ file: relative(root, path).split(sep).join('/'), line, task: m[1] ?? m[2] ?? null })
      }
    }
  }
  return calls
}

/** The rows of the table in SYSTEM_DB_USES.md: | `task` | `file` | why |. */
export function readListedUses(markdown: string): ListedUse[] {
  const rows: ListedUse[] = []
  for (const line of markdown.split('\n')) {
    const m = /^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|\s*(.*?)\s*\|\s*$/.exec(line)
    if (m) rows.push({ task: m[1]!, file: m[2]!, why: m[3]! })
  }
  return rows
}

/** Problems: unlisted calls (with file and line), non-literal tasks, unknown tasks, rows without reason or call. */
export function systemUseProblems(calls: SystemCall[], listed: ListedUse[], knownTasks: readonly string[]): string[] {
  const problems: string[] = []
  for (const c of calls) {
    if (c.task === null) {
      problems.push(`${c.file}:${c.line}: db.system() must name its task as a string literal`)
      continue
    }
    if (!knownTasks.includes(c.task)) problems.push(`${c.file}:${c.line}: db.system('${c.task}') is not a SystemTask`)
    if (!listed.some((l) => l.task === c.task && l.file === c.file)) {
      problems.push(`${c.file}:${c.line}: db.system('${c.task}') is not listed in apps/platform-api/src/SYSTEM_DB_USES.md`)
    }
  }
  for (const l of listed) {
    if (!knownTasks.includes(l.task)) problems.push(`SYSTEM_DB_USES.md: ${l.task} is not a SystemTask`)
    if (l.why.length < 20) problems.push(`SYSTEM_DB_USES.md: the row for ${l.task} in ${l.file} needs a reason`)
    if (!calls.some((c) => c.task === l.task && c.file === l.file)) problems.push(`SYSTEM_DB_USES.md: ${l.file} no longer calls db.system('${l.task}'); remove the row`)
  }
  return problems
}
