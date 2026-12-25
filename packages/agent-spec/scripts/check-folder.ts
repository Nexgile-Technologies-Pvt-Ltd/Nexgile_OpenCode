/**
 * Reads a package from a folder and says everything that is wrong with it (docs/agents/checks.md):
 *
 *   bun packages/agent-spec/scripts/check-folder.ts <folder>
 *
 * Exit code 0: nothing is an error. 1: something is. 2: wrong use. It is for trying out the format; the command for people is
 * `nexgile-agents check` (ADK-2).
 */
import * as cedar from '@cedar-policy/cedar-wasm/nodejs'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { checkPackage, type Finding } from '../src/check/index.ts'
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

const line = ({ file, line, column, code, severity, path, message, fix }: Finding) =>
  `${file}${line === undefined ? '' : `:${line}:${column}`} ${severity === 'warning' ? 'warning ' : ''}${code}${path.length > 0 ? ` ${pathText(path)}` : ''}: ${message}\n    ${fix}`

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
  const { ok, findings, rest, errors, warnings } = checkPackage(files, { cedar })
  for (const finding of findings) console.error(line(finding))
  if (rest > 0) console.error(`... and ${rest} more.`)
  if (!ok) {
    console.error(`\n${errors} ${errors === 1 ? 'error' : 'errors'}, ${warnings} ${warnings === 1 ? 'warning' : 'warnings'}.`)
    process.exit(1)
  }
  const digest = await digestPackage(files)
  console.log(`${files.size} files, ${warnings === 0 ? 'no findings' : `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`}.${digest.ok ? `\nDigest ${digest.digest}` : ''}`)
}
