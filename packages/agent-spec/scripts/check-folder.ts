/**
 * Reads a package from a folder and says what is wrong with each file:
 *
 *   bun packages/agent-spec/scripts/check-folder.ts <folder>
 *
 * The expressions, the texts with `${…}` and the decision tables are checked too, when every file has the right form.
 *
 * Exit code 0: every file is valid. 1: something is wrong. 2: wrong use. It is for trying out the format; the command for people is
 * `nexgile-agents check` (ADK-2).
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { placeIn, readPackage, type FileProblem } from '../src/files/index.ts'
import { checkExpressions } from '../src/places/index.ts'
import { digestPackage } from '../src/release/index.ts'
import { pathText } from '../src/schema/index.ts'

/** The files of a folder by their paths. Names that begin with a dot (`.git`) are no part of a package, and a link is not followed. */
export function filesOf(folder: string, before = ''): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>()
  for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name.startsWith('.')) continue
    const path = join(folder, entry.name)
    if (entry.isDirectory()) for (const [name, bytes] of filesOf(path, `${before}${entry.name}/`)) files.set(name, bytes)
    else if (entry.isFile()) files.set(`${before}${entry.name}`, new Uint8Array(readFileSync(path)))
    else throw new Error(`${before}${entry.name} is a link or no file. A package holds files only.`)
  }
  return files
}

const line = ({ file, line, column, path, message }: FileProblem) => `${file}${line === undefined ? '' : `:${line}:${column}`}${path.length > 0 ? ` ${pathText(path)}` : ''}${file === '' ? '' : ': '}${message}`

if (import.meta.main) {
  const folder = process.argv[2]
  if (folder === undefined || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    console.error('Use: bun packages/agent-spec/scripts/check-folder.ts <folder with agent-package.yaml>')
    process.exit(2)
  }
  let files: Map<string, Uint8Array>
  try {
    files = filesOf(resolve(folder))
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
  const read = readPackage(files)
  const inExpressions = read.ok ? checkExpressions(read.package.model).map((problem) => ({ ...problem, code: 'wrong_value' as const, ...placeIn(files, { ...problem, code: 'wrong_value' }) })) : []
  const problems: FileProblem[] = [...read.problems, ...inExpressions.filter(({ severity }) => severity === 'error')]
  for (const warning of inExpressions.filter(({ severity }) => severity === 'warning')) console.error(`Warning: ${line(warning)}`)
  for (const problem of problems) console.error(line(problem))
  if (problems.length > 0) {
    console.error(`\n${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}.`)
    process.exit(1)
  }
  const digest = await digestPackage(files)
  console.log(`${files.size} files, all valid.${digest.ok ? `\nDigest ${digest.digest}` : ''}`)
}
