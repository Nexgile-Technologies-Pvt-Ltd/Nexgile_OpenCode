/**
 * What the reader of the files has found (PKG-2), as findings of the check.
 *
 * A missing limit, a missing approval and a loop without an end are mistakes of one file, so the reader finds them. They have codes of
 * their own here, because they are about safety. A file that lacks nothing else is checked as if they were there, so that a second
 * mistake in it is not only found after the first one was repaired.
 */
import type { FileProblem, OpenPackage } from '../files/index.ts'
import { contentOf } from '../files/read.ts'
import { meantPath } from '../files/paths.ts'
import { decode } from '../files/text.ts'
import { filesOfTest } from '../places/index.ts'
import { filePath, PACKAGE_PARTS, partOfPath, pathText, readPart, startSchemaOf, TestFileSchema, type AgentPackage, type ProblemPath } from '../schema/index.ts'
import type { CheckCode } from './codes.ts'
import { askedIn, guessIn, type Finding } from './finding.ts'

interface Forgotten {
  code: CheckCode
  message: string
  fix: string
  /** What the other checks see in its place. */
  at: ProblemPath
  value: unknown
}

const LATER = 'It is not written yet.'

/** A problem of the reader that is a forgotten decision, or null. */
function forgotten({ file, path, code }: FileProblem, content: unknown): Forgotten | null {
  if (code !== 'missing') return null
  const part = partOfPath(file)?.part
  const [field, second] = path
  if (part === 'actions' && field === 'limit' && (path.length === 1 || (path.length === 2 && second === 'reason'))) {
    return {
      code: 'WRITE_WITHOUT_LIMIT',
      message: path.length === 1 ? 'This action does not say how much it may do.' : 'This action has no limit, and gives no reason for it.',
      fix: `Write "limit" into ${file}, such as { count_of: actions, max: 20, per: day, for: workflow }, or for an amount of money in its input { sum_of: "\${input.amount}", currency: EUR, max: "5000.00", per: day, for: agent }. Without a limit write { max: none, reason: "..." } with the true reason.`,
      at: ['limit'], value: { max: 'none', reason: LATER },
    }
  }
  if (part === 'actions' && field === 'approval' && (path.length === 1 || (path.length === 2 && second === 'reason'))) {
    return {
      code: 'WRITE_WITHOUT_APPROVAL_CHOICE',
      message: path.length === 1 ? 'This action does not say whether a person has to approve it.' : 'This action needs no approval, and gives no reason for it.',
      fix: `Write "approval" into ${file}, such as { when: always, by: role:finance-lead, deadline: 48h, stand_in: role:finance-head }. When no person has to approve it, write { when: never, reason: "..." } with the true reason.`,
      at: ['approval'], value: { when: 'never', reason: LATER },
    }
  }
  if (part === 'workflows' && path.at(-1) === 'max' && kindAt(content, path.slice(0, -1)) === 'repeat') {
    return {
      code: 'REPEAT_WITHOUT_MAX',
      message: 'This loop does not say after how many rounds it stops.',
      fix: `Write "max" at "${pathText(path.slice(0, -1))}" in ${file}, with the most rounds that make sense: from 1 to 50.`,
      at: path, value: 1,
    }
  }
  return null
}

function kindAt(content: unknown, path: ProblemPath): unknown {
  let value = content
  for (const key of path) value = typeof value === 'object' && value !== null ? (value as Record<string | number, unknown>)[key] : undefined
  return (value as { kind?: unknown } | undefined)?.kind
}

function setAt(content: unknown, path: ProblemPath, value: unknown): void {
  let parent = content as Record<string | number, unknown>
  for (const key of path.slice(0, -1)) parent = parent[key] as Record<string | number, unknown>
  parent[path.at(-1)!] = value
}

/** What repairs a problem of the reader. */
export function repairOf({ file, path, code, message }: FileProblem): string {
  const parent = path.length > 1 ? `"${pathText(path.slice(0, -1))}" in ${file}` : file
  const name = path.at(-1)
  if (file === '') return 'Make the package smaller, or divide it into two.'
  if (path.length === 0 && partOfPath(file) === null) {
    const meant = meantPath(file)
    if (meant !== null) return `Give ${file} the name "${meant}".`
    if (askedIn(message) === null) return `Take ${file} out of the package, or give it a name that a file of a package has.`
  }
  if (code === 'too_large') return `Make ${path.length === 0 ? file : `"${pathText(path)}" in ${file}`} smaller.`
  if (code === 'missing') return path.length === 0 ? `Write ${file}.` : typeof name === 'number' ? `Write a value at "${pathText(path)}" in ${file}.` : `Add the field "${name}" to ${parent}.`
  if (code === 'unknown_field' && path.length > 0) {
    const near = guessIn(message)
    return near === null ? `Take the field "${String(name)}" out of ${parent}, or give it the name that was meant.` : `Write "${near}" in place of "${String(name)}" in ${parent}.`
  }
  return `${path.length === 0 ? `In ${file}` : `At "${pathText(path)}" in ${file}`}: ${askedIn(message) ?? 'write another value'}.`
}

/** `dead_line` in place of `deadline` is one mistake, not a field too many and another one that is missing. */
function withoutMisspelt(problems: readonly FileProblem[]): FileProblem[] {
  const meant = new Set(problems.flatMap(({ code, path, message }) => (code === 'unknown_field' && guessIn(message) !== null ? [JSON.stringify([...path.slice(0, -1), guessIn(message)])] : [])))
  return problems.filter(({ code, path }) => code !== 'missing' || !meant.has(JSON.stringify(path)))
}

export interface Reading {
  findings: Finding[]
  /** The package without the files that nobody can use. It may lack its head. */
  pkg: AgentPackage
  /** The files with a problem. One in which only a decision was forgotten is in `pkg` too. */
  broken: ReadonlySet<string>
}

export function readingOf({ model, files, broken }: OpenPackage, problems: readonly FileProblem[]): Reading {
  const findings: Finding[] = []
  const pkg = Object.fromEntries(Object.entries(model).map(([part, value]) => [part, PACKAGE_PARTS[part as keyof AgentPackage].after === undefined ? value : { ...(value as object) }])) as unknown as AgentPackage
  const byFile = new Map<string, FileProblem[]>()
  for (const problem of problems) byFile.set(problem.file, [...(byFile.get(problem.file) ?? []), problem])

  for (const [file, all] of byFile) {
    const place = partOfPath(file)
    const bytes = files.get(file)
    const decoded = place && bytes ? decode(bytes) : null
    const read = decoded?.ok ? contentOf(PACKAGE_PARTS[place!.part], decoded.file.text) : null
    const content = read && !('message' in read) ? read.value : undefined
    const found = withoutMisspelt(all).map((problem) => ({ problem, forgotten: forgotten(problem, content) }))
    for (const { problem, forgotten: choice } of found) {
      const { line, column, path } = problem
      findings.push({
        code: choice?.code ?? problem.code, severity: 'error', file, ...(line !== undefined && { line, column: column ?? 1 }), path,
        message: choice?.message ?? problem.message, fix: choice?.fix ?? repairOf(problem),
      })
    }
    if (place?.id === undefined || !found.every(({ forgotten: choice }) => choice !== null)) continue
    for (const { forgotten: choice } of found) setAt(content, choice!.at, choice!.value)
    const whole = readPart(PACKAGE_PARTS[place.part].schema, content)
    if (!whole.ok) continue
    ;(pkg[place.part] as Record<string, unknown>)[place.id] = content
  }
    // a file in the wrong place is there all the same: nobody has to hear of each name in it that nothing is there
  const misplaced = problems.flatMap(({ file, path }) => (path.length === 0 && file !== '' && partOfPath(file) === null ? (meantPath(file) ?? []) : []))
  return { findings, pkg, broken: misplaced.length === 0 ? broken : new Set([...broken, ...misplaced]) }
}

/**
 * What is wrong with the documents with which a test begins. The form of a test leaves `start` open, because each system has a form of its
 * own, and only `connections.yaml` says which connection leads to documents or to files.
 */
export const documentProblems = ({ tests, connections }: Pick<AgentPackage, 'tests' | 'connections'>): FileProblem[] =>
  Object.entries(tests).flatMap(([id, { start = {} }]) =>
    Object.entries(start).flatMap(([connection, documents]) => {
      const known = connections?.connections ?? {}
      const kind = Object.hasOwn(known, connection) ? known[connection]!.kind : null
      const schema = startSchemaOf(kind, documents)
      if (!schema) return []
      const read = readPart<unknown>(schema, documents)
      return read.ok ? [] : withoutMisspelt(read.problems.map(({ path, ...problem }) => ({ ...problem, file: filePath('tests', id), path: ['start', connection, ...path] })))
    }),
  )

/**
 * What is wrong with the files that people give in a test. A workflow, a rule or an action may get a number alone in its input: it only hands it
 * on. An agent would hear that there is no such file, and a question takes nothing but a file.
 */
export const fileProblems = (pkg: AgentPackage): FileProblem[] =>
  Object.entries(pkg.tests).flatMap(([id, test]) =>
    filesOfTest(test, pkg).flatMap(({ path, file }) => {
      if (typeof file === 'string' && path[0] === 'input' && test.agent === undefined) return []
      const read = readPart(TestFileSchema, file)
      return read.ok ? [] : withoutMisspelt(read.problems.map((problem) => ({ ...problem, file: filePath('tests', id), path: [...path, ...problem.path] })))
    }),
  )
