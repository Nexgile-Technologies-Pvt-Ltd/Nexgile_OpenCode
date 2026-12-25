import { readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { filesOf } from '../../../scripts/check-folder.ts'
import { readPackage, type PackageFiles, type ReadResult } from '../index.ts'

const fixtures = resolve(import.meta.dir, '../../../fixtures')

export const bytes = (text: string) => new TextEncoder().encode(text)
export const textOf = (files: PackageFiles, path: string) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(files.get(path))

/** Every example package of every version: `v1/refund`. */
export const examples = readdirSync(fixtures, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && /^v\d+$/.test(entry.name))
  .flatMap((version) => readdirSync(join(fixtures, version.name)).map((name) => `${version.name}/${name}`))
export const example = (name: string): Map<string, Uint8Array> => filesOf(join(fixtures, name))

/** The smallest package with other files. `null` takes a file out. */
export function smallest(change: Record<string, string | Uint8Array | null> = {}): Map<string, Uint8Array> {
  const files = example('v1/smallest')
  for (const [path, content] of Object.entries(change)) {
    if (content === null) files.delete(path)
    else files.set(path, typeof content === 'string' ? bytes(content) : content)
  }
  return files
}

/** The problems as `file:line:column field code`. */
export const spots = (result: ReadResult) => result.problems.map(({ file, line, column, path, code }) => `${file}${line === undefined ? '' : `:${line}:${column}`}${path.length > 0 ? ` ${path.join('.')}` : ''} ${code}`)
export const spotsOf = (files: PackageFiles) => spots(readPackage(files))
export function onlyMessage(files: PackageFiles): string {
  const { problems } = readPackage(files)
  if (problems.length !== 1) throw new Error(`Not one problem but ${problems.length}: ${JSON.stringify(problems, null, 2)}`)
  return problems[0]!.message
}
