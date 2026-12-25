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
import { join, relative, resolve } from 'node:path'
import { parseDocument } from 'yaml'
import { checkExpressions } from '../src/places/index.ts'
import { PACKAGE_PARTS, emptyPackage, partOfPath, pathText, readPackageParts, type AgentPackage, type Manifest } from '../src/schema/index.ts'

export function filesIn(folder: string): string[] {
  return readdirSync(folder)
    .filter((name) => !name.startsWith('.'))
    .flatMap((name) => {
      const path = join(folder, name)
      return statSync(path).isDirectory() ? filesIn(path) : [path]
    })
    .sort()
}

function yaml(text: string): unknown {
  const document = parseDocument(text)
  if (document.errors.length > 0) throw new Error(document.errors[0]!.message.split('\n')[0])
  return document.toJS()
}

/** The package in a folder, and what cannot be read at all. */
export function readFolder(folder: string): { value: AgentPackage; unreadable: string[] } {
  const value = emptyPackage(undefined as unknown as Manifest) as unknown as Record<string, unknown>
  const unreadable: string[] = []
  for (const file of filesIn(folder)) {
    const path = relative(folder, file).replaceAll('\\', '/')
    const place = partOfPath(path)
    if (!place) {
      const possible = Object.values(PACKAGE_PARTS).map(({ before, after }) => (after === undefined ? before : `${before}<id>${after}`))
      unreadable.push(`${path}: no file of a package has this name.${unreadable.some((line) => line.includes('Possible are')) ? '' : ` Possible are ${possible.join(', ')}.`}`)
      continue
    }
    const text = readFileSync(file, 'utf8')
    let content: unknown = text
    try {
      const { format } = PACKAGE_PARTS[place.part]
      if (format === 'yaml') content = yaml(text)
      if (format === 'markdown') {
        const head = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text)
        if (!head) throw new Error('it begins with a head between two lines of "---", with "name" and "description"')
        content = { ...(yaml(head[1]!) as object), body: head[2] }
      }
    } catch (error) {
      unreadable.push(`${path}: ${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    if (place.id === undefined) value[place.part] = content
    else (value[place.part] as Record<string, unknown>)[place.id] = content
  }
  return { value: value as unknown as AgentPackage, unreadable }
}

if (import.meta.main) {
  const folder = process.argv[2]
  if (folder === undefined || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    console.error('Use: bun packages/agent-spec/scripts/check-folder.ts <folder with agent-package.yaml>')
    process.exit(2)
  }
  const { value, unreadable } = readFolder(resolve(folder))
  const result = readPackageParts(value)
  const line = ({ file, path, message }: { file: string; path: (string | number)[]; message: string }) => `${file}${path.length > 0 ? ` ${pathText(path)}` : ''}: ${message}`
  const inExpressions = result.ok ? checkExpressions(result.value) : []
  const problems = [...unreadable, ...(result.ok ? [] : result.problems).map(line), ...inExpressions.filter(({ severity }) => severity === 'error').map(line)]
  for (const warning of inExpressions.filter(({ severity }) => severity === 'warning')) console.error(`Warning: ${line(warning)}`)
  for (const problem of problems) console.error(problem)
  if (problems.length > 0) {
    console.error(`\n${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}.`)
    process.exit(1)
  }
  console.log(`${filesIn(resolve(folder)).length} files, all valid.`)
}
