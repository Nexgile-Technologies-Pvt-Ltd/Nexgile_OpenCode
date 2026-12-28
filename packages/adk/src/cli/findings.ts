/** What is wrong with a package, said as a compiler says it, so that an editor makes a link of each line. */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { ALL_FACTS } from '@nexgile/agent-connectors/all'
import { checkPackage } from '@nexgile/agent-spec/check'
import { PackageMemory, readPackage, type FileProblem, type OpenPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { pathText, type AgentPackage } from '@nexgile/agent-spec/schema'
import type { Project } from './project.ts'
import { compareText } from './text.ts'

export interface Finding {
  /** The path from the folder in which somebody stands, with `/`. */
  file: string
  line?: number
  column?: number
  /** `wrong_value`, `WRITE_WITHOUT_LIMIT`: the same for ever. */
  code: string
  severity: 'error' | 'warning'
  /** For a package in code: the file of the package that these lines write, such as `workflows/refund.yaml`. */
  written?: string
  /** The place in the file, such as `limit.max`. Empty for the whole file. */
  place: string
  message: string
  /** What to write, and where. */
  fix?: string
}

/** `refund/actions/book.yaml:12:3 wrong_value limit.max: …`, and below it what repairs it. A warning says so, because most of them are errors. */
export function sayFinding({ file, line, column, code, severity, written, place, message, fix }: Finding): string[] {
  const at = [written, place].filter(Boolean).join(' ')
  return [`${file}${line === undefined ? '' : `:${line}:${column ?? 1}`} ${severity === 'warning' ? 'warning ' : ''}${code} ${at === '' ? '' : `${at}: `}${message}`, ...(fix === undefined ? [] : [`    ${fix}`])]
}

/** Those that are not shown, because there are more than anybody reads. */
export interface Hidden {
  errors: number
  warnings: number
}
export const sayHidden = ({ errors, warnings }: Hidden): string[] => (errors + warnings === 0 ? [] : [`... and ${errors + warnings} more. Repair the first ones, and many of the others are gone.`])

export function countFindings(findings: readonly Finding[], hidden: Hidden = { errors: 0, warnings: 0 }): string {
  const count = (severity: Finding['severity'], more: number) => {
    const n = findings.filter((finding) => finding.severity === severity).length + more
    return n === 0 ? [] : [`${n} ${severity}${n === 1 ? '' : 's'}`]
  }
  return [...count('error', hidden.errors), ...count('warning', hidden.warnings)].join(', ') || 'no findings'
}

/** A package that was read and checked. */
export interface Checked {
  /** There when no finding is an error: then it can become a release. */
  package: AgentPackage | null
  /** With its files, as `describeChanges` takes it. There when every file has the right form, also when the check of the whole package finds an error. */
  open: OpenPackage | null
  findings: Finding[]
  hidden: Hidden
}

/** `show` makes the path that people see out of the path in the package. */
export const findingsOf = (problems: ReadonlyArray<FileProblem & { fix?: string }>, show: (file: string) => string, severity: Finding['severity'] = 'error'): Finding[] =>
  problems.map(({ file, line, column, code, path, message, fix }) => ({ file: show(file), ...(line === undefined ? {} : { line, column: column ?? 1 }), code, severity, place: pathText(path), message, ...(fix === undefined ? {} : { fix }) }))

/**
 * What this program knows of the files that it has read. "dev" gets all of them anew after each change, "diff" has two packages that are
 * nearly the same, and "sign" reads what it has checked. Whoever takes files from somewhere asks for `MEMORY.known(files)`.
 */
export const MEMORY = new PackageMemory()

/** `lineOf`: the line of the code that wrote a place, when the package is written in code. */
export function checkFiles(files: PackageFiles, show: (file: string) => string, before: readonly Finding[] = [], lineOf?: Project['lineOf']): Checked {
  const read = readPackage(files, MEMORY)
  const check = checkPackage(read, { cedar, apps: ALL_FACTS, memory: MEMORY })
  const shown = check.findings.map(({ severity, path, file, line, column, ...finding }): Finding => {
    // nobody sees the YAML that code writes. A line in a policy or a text is one of the code too
    const written = line === undefined || file.endsWith('.yaml') ? file : `${file}:${line}`
    const at = lineOf ? { ...lineOf(file, path), written } : { file: show(file), ...(line === undefined ? {} : { line, column: column ?? 1 }) }
    return { ...at, ...finding, severity, place: pathText(path) }
  })
  const findings = [...before, ...shown].sort((a, b) => compareText(a.file, b.file) || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0))
  const count = (severity: Finding['severity']) => shown.filter((finding) => finding.severity === severity).length
  const isRead = read.ok && before.every(({ severity }) => severity === 'warning')
  return {
    package: isRead && check.ok ? read.package.model : null,
    open: isRead ? read.package : null,
    findings,
    hidden: { errors: check.errors - count('error'), warnings: check.warnings - count('warning') },
  }
}
