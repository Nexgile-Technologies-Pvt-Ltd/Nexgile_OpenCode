import { describe, expect, test } from 'bun:test'
import { ROUTES } from '../src/index.ts'
import { ContractName } from '../src/schemas/specs-contracts.ts'

interface Schema {
  safeParse(value: unknown): { success: boolean }
  _zod: { def: Record<string, unknown> & { type: string } }
}

/** Every object inside a schema, with its path. */
function objectsOf(schema: Schema, path: string, seen: Set<Schema>): Array<{ path: string; shape: Record<string, Schema> }> {
  if (seen.has(schema)) return []
  seen.add(schema)
  const { def } = schema._zod
  const inner = [def.innerType, def.element, def.valueType, def.in, def.out, def.left, def.right, ...((def.options as unknown[] | undefined) ?? [])].filter((s) => s && typeof s === 'object') as Schema[]
  const found = inner.flatMap((s) => objectsOf(s, path, seen))
  if (def.type !== 'object') return found
  const shape = def.shape as Record<string, Schema>
  return [...found, { path, shape }, ...Object.entries(shape).flatMap(([key, s]) => objectsOf(s, `${path}.${key}`, seen))]
}

describe('the file name of an API contract', () => {
  test('is a file name of one folder that every system can check out', () => {
    for (const name of ['orders.openapi.yaml', 'a.yml', 'contracts.json', 'com10.yaml']) expect(ContractName.safeParse(name).success).toBe(true)
    for (const name of ['', 'a.txt', 'a/b.yaml', 'a..yaml', 'con.yaml', 'CON.yaml', 'aux.openapi.yaml', 'Lpt1.json']) expect(ContractName.safeParse(name).success).toBe(false)
  })

  // An answer that names a contract and takes only the 64 characters of a project document's name is a 500 for the whole page.
  test('fits, at its longest, in every answer that names a document of any kind', () => {
    const longest = `${'n'.repeat(94)}.yaml`
    expect([ContractName.safeParse(longest).success, ContractName.safeParse(`n${longest}`).success]).toEqual([true, false])
    const seen = new Set<Schema>()
    const names = Object.entries(ROUTES).flatMap(([id, route]) => {
      const response = (route as { response?: unknown }).response as Schema | null | undefined
      return !response || !('_zod' in response) ? [] : objectsOf(response, id, seen)
    }).flatMap(({ path, shape }) =>
      [['kind', 'name'], ['documentKind', 'documentName']].flatMap(([kind, name]) => (shape[kind!]?.safeParse('contract').success && shape[name!] ? [{ at: `${path}.${name}`, fits: shape[name!]!.safeParse(longest).success }] : [])),
    )
    expect(names.length).toBeGreaterThan(10)
    expect(names.filter((n) => !n.fits)).toEqual([])
  })
})
