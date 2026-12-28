/** The workflow of a run as its picture gets it (#2048): every step of every example, in its place, and nothing of what the steps do. */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { pictureOfWorkflow } from '../picture.ts'

const FIXTURES = resolve(import.meta.dir, '../../../../../packages/agent-spec/fixtures/v1')
function example(name: string): AgentPackage {
  const folder = join(FIXTURES, name)
  const files = new Map(readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter((path) => statSync(join(folder, path)).isFile()).map((path) => [path.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, path)))]))
  const read = readPackage(files)
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}

/** Where each step stands: in which list of which step. */
function places(value: unknown, at = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((one) => places(one, at))
  if (typeof value !== 'object' || value === null) return []
  const { id, kind, title } = value as Record<string, unknown>
  const here = typeof kind === 'string' && typeof id === 'string' ? `${at}/${id}` : at
  const own = here === at ? [] : [`${here} ${String(kind)} ${String(title)}`]
  const inside = ['steps', 'branches', 'otherwise', 'on_failure'].flatMap((name) => places((value as Record<string, unknown>)[name], `${here}${name === 'steps' ? '' : `.${name}`}`))
  return [...own, ...inside]
}
/** The names of all fields, whatever they stand in. */
const fields = (value: unknown): string[] => (typeof value !== 'object' || value === null ? [] : Array.isArray(value) ? value.flatMap(fields) : Object.entries(value).flatMap(([name, one]) => [name, ...fields(one)]))

const NAMES = readdirSync(FIXTURES).sort()
describe('the picture of a workflow', () => {
  test.each(NAMES)('%s: has every step in its place, and nothing of what it does', (name) => {
    const pkg = example(name)
    for (const [id, workflow] of Object.entries(pkg.workflows)) {
      const picture = pictureOfWorkflow(pkg, id, true)!
      expect(places(picture)).toEqual(places(workflow))
      expect(new Set(fields(picture))).toEqual(new Set(fields(picture).filter((field) => ['id', 'title', 'kind', 'uses', 'after', 'when', 'branches', 'otherwise', 'steps', 'on_failure', 'then'].includes(field))))
    }
  })

  test('has the conditions only for whoever sees all runs of the area', () => {
    const pkg = example('refund')
    expect(fields(pictureOfWorkflow(pkg, 'refund', true))).toContain('when')
    expect(fields(pictureOfWorkflow(pkg, 'refund', false))).not.toContain('when')
  })

  test('is not there for a workflow that the package does not have', () => {
    expect(pictureOfWorkflow(example('refund'), 'constructor', true)).toBeNull()
  })
})
