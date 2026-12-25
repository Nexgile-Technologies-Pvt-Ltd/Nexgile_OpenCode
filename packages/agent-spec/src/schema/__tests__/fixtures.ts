/** Reads the example packages of fixtures/ for the tests of this folder. The reader of packages itself is src/files (PKG-2). */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parse } from 'yaml'
import { PACKAGE_PARTS, partOfPath, type AgentPackage } from '../index.ts'

const root = resolve(import.meta.dir, '../../../fixtures/v1')

function filesIn(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name)
    return statSync(path).isDirectory() ? filesIn(path) : [path]
  })
}

export const fixtureNames = readdirSync(root)

export function fixture(name: string): AgentPackage {
  const value: Record<string, unknown> = { agents: {}, workflows: {}, objects: {}, reads: {}, rules: {}, actions: {}, policies: {}, skills: {}, tests: {} }
  for (const file of filesIn(join(root, name))) {
    const path = relative(join(root, name), file).replaceAll('\\', '/')
    const place = partOfPath(path)
    if (!place) throw new Error(`${name}/${path} is no file of a package`)
    const text = readFileSync(file, 'utf8')
    const head = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text)
    const { format } = PACKAGE_PARTS[place.part]
    const content = format === 'yaml' ? parse(text) : format === 'text' ? text : { ...parse(head![1]!), body: head![2] }
    if (place.id === undefined) value[place.part] = content
    else (value[place.part] as Record<string, unknown>)[place.id] = content
  }
  return value as unknown as AgentPackage
}
