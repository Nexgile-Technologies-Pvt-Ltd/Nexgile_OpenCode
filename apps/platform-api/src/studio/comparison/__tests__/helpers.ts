import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { StudioChange } from '@nexgile/platform-client'
import { compareVersions, type Compared, type Texts } from '../compare.ts'
import type { FileHistory } from '../who.ts'

const REFUND = resolve(import.meta.dir, '../../../../../../packages/agent-spec/fixtures/v1/refund')
export type Files = Record<string, string>

/** The example package that all parts of Studio use. */
export const refund: Files = Object.fromEntries(
  (readdirSync(REFUND, { recursive: true }) as string[]).filter((path) => statSync(join(REFUND, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), readFileSync(join(REFUND, path), 'utf8')] as const),
)

export const ACTION = 'ontology/actions/book-refund.yaml'
export const AGENT = 'agents/letter-reader.yaml'
export const WORKFLOW = 'workflows/refund.yaml'
export const RULE = 'ontology/rules/refund-allowed.yaml'

/** The files with one text for another in one of them. Fails when the text is not there. */
export function edit(files: Files, path: string, from: string, to: string): Files {
  if (!files[path]?.includes(from)) throw new Error(`${path} has no "${from}"`)
  return { ...files, [path]: files[path].replace(from, () => to) }
}
export const without = (files: Files, path: string): Files => Object.fromEntries(Object.entries(files).filter(([name]) => name !== path))
export const texts = (files: Files): Texts => Object.entries(files)

/** What the service gives to the comparison, for the versions of a project: `versions[0]` is version 1. */
export function between(versions: readonly Files[], from: number | null, to: number, known = true): Compared {
  const at = (version: number): Files => (version === 0 ? {} : versions[version - 1]!)
  const [first, last] = [Math.min(from ?? 0, to), Math.max(from ?? 0, to)]
  const [before, after] = [at(from ?? 0), at(to)]
  const histories: FileHistory[] = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((path) => before[path] !== after[path])
    .map((path) => {
      const steps: FileHistory['steps'] = []
      for (let version = first + 1; version <= last; version++) if (at(version)[path] !== at(version - 1)[path]) steps.push({ version, content: known ? (at(version)[path] ?? null) : null })
      return { path, known, start: known ? (at(first)[path] ?? null) : null, steps }
    })
  return compareVersions({ before: from === null ? null : texts(before), after: texts(after), histories, backwards: from !== null && from > to })
}

export const only = (compared: Compared, key: string): StudioChange => {
  const found = compared.changes.filter((change) => change.key === key)
  if (found.length !== 1) throw new Error(`${found.length} changes of ${key}: ${JSON.stringify(compared.changes, null, 2)}`)
  return found[0]!
}
export const keysOf = (compared: Compared) => compared.changes.map(({ key, kind, risk }) => `${risk} ${key} ${kind}`)
