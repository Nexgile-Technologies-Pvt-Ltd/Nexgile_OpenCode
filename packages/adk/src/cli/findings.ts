/** What is wrong with a package, said as a compiler says it, so that an editor makes a link of each line. */
import { placeIn, readPackage, type FileProblem, type OpenPackage, type PackageFiles } from '@nexgile/agent-spec/files'
import { checkExpressions } from '@nexgile/agent-spec/places'
import { pathText, type AgentPackage } from '@nexgile/agent-spec/schema'
import { compareText } from './text.ts'

export interface Finding {
  /** The path from the folder in which somebody stands, with `/`. */
  file: string
  line?: number
  column?: number
  /** `wrong_value`, `WRITE_WITHOUT_LIMIT`: the same for ever. */
  code: string
  severity: 'error' | 'warning'
  /** The place in the file, such as `limit.max`. Empty for the whole file. */
  place: string
  message: string
}

/** `refund/actions/book.yaml:12:3 wrong_value limit.max: …`. A warning says so, because most of them are errors. */
export function sayFinding({ file, line, column, code, severity, place, message }: Finding): string {
  return `${file}${line === undefined ? '' : `:${line}:${column ?? 1}`} ${severity === 'warning' ? 'warning ' : ''}${code} ${place === '' ? '' : `${place}: `}${message}`
}

export function countFindings(findings: readonly Finding[]): string {
  const count = (severity: Finding['severity'], word: string) => {
    const n = findings.filter((finding) => finding.severity === severity).length
    return n === 0 ? [] : [`${n} ${word}${n === 1 ? '' : 's'}`]
  }
  return [...count('error', 'error'), ...count('warning', 'warning')].join(', ') || 'no findings'
}

/** A package that was read and checked. `package` and `open` are there when no finding is an error. */
export interface Checked {
  package: AgentPackage | null
  /** The same with its files, as `describeChanges` takes it. */
  open: OpenPackage | null
  findings: Finding[]
}

/** `show` makes the path that people see out of the path in the package. */
export const findingsOf = (problems: readonly FileProblem[], show: (file: string) => string, severity: Finding['severity'] = 'error'): Finding[] =>
  problems.map(({ file, line, column, code, path, message }) => ({ file: show(file), ...(line === undefined ? {} : { line, column: column ?? 1 }), code, severity, place: pathText(path), message }))

export function checkFiles(files: PackageFiles, show: (file: string) => string, before: readonly Finding[] = []): Checked {
  const read = readPackage(files)
  const findings = [...before, ...findingsOf(read.problems, show)]
  if (read.ok) {
    for (const problem of checkExpressions(read.package.model)) findings.push(...findingsOf([{ ...problem, code: 'wrong_value', ...placeIn(files, { ...problem, code: 'wrong_value' }) }], show, problem.severity))
  }
  findings.sort((a, b) => compareText(a.file, b.file) || (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0))
  const good = read.ok && findings.every(({ severity }) => severity === 'warning') ? read.package : null
  return { package: good?.model ?? null, open: good, findings }
}
